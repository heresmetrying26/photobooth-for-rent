import UIKit
import AVFoundation
import CoreImage

/// Universal (iPhone + iPad) post-spin quick share modal for Standalone 360 Mode.
/// Always supports offline local Wi-Fi QR + AirDrop/Save; enables Email & WhatsApp redirect when online with a cloud link.
final class SpinQuickShareViewController: UIViewController, UITextFieldDelegate {

    private let videoURL: URL
    private var localPageURL: String
    /// The links that work right now (booth Wi-Fi page, online page). Asked every second while this screen is open.
    var linksNow: (() -> (local: String, online: String))?
    private var linkTimer: Timer?
    private let stationURL: String
    private let eventTitle: String
    private let slug: String
    private let filename: String
    /// 360 Settings > Guest QR = whole event: the QR, the link and the messages are about the event's page (all its videos),
    /// not this one video, so a cloud link for this video arriving later must not replace them.
    private let wholeEvent: Bool
    var onDone: (() -> Void)?

    private var onlineShareURL: String?
    private var player: AVPlayer?
    private var playerLayer: AVPlayerLayer?
    private var endObserver: NSObjectProtocol?
    private var isMuted = true

    private let scrollView = UIScrollView()
    private let contentStack = UIStackView()
    private let mainRow = UIStackView()

    private let videoBox = UIView()
    private let muteBtn = UIButton(type: .system)

    private let shareCard = UIView()
    private let qrImageView = UIImageView()
    private let qrEmptyLabel = UILabel()        // in the QR's place when there is no link to show
    private let qrSubLabel = UILabel()
    private let linkCopyBtn = UIButton(type: .system)
    private let stationBadgeLabel = UILabel()
    private let airdropBtn = UIButton(type: .system)

    private let onlineStatusLabel = UILabel()
    private let onlineControlsStack = UIStackView()
    private let waField = UITextField()
    private let waBtn = UIButton(type: .system)
    private let mailField = UITextField()
    private let mailBtn = UIButton(type: .system)
    private let feedbackLabel = UILabel()
    private let doneBtn = UIButton(type: .system)

    init(
        videoURL: URL,
        localPageURL: String,
        stationURL: String,
        eventTitle: String,
        slug: String,
        filename: String,
        initialOnlineURL: String? = nil,
        wholeEvent: Bool = false
    ) {
        self.videoURL = videoURL
        self.localPageURL = localPageURL
        self.stationURL = stationURL
        self.eventTitle = eventTitle
        self.slug = slug
        self.filename = filename
        self.wholeEvent = wholeEvent
        self.onlineShareURL = initialOnlineURL
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .overFullScreen
        modalTransitionStyle = .crossDissolve
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        if let obs = endObserver { NotificationCenter.default.removeObserver(obs) }
        linkTimer?.invalidate()
        player?.pause()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.06, green: 0.055, blue: 0.075, alpha: 0.96)
        buildUI()
        setupPlayer()
        refreshShareState()
        linkTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.followLinks() }

        NotificationCenter.default.addObserver(self, selector: #selector(handleKeyboard(_:)), name: UIResponder.keyboardWillShowNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(handleKeyboard(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    override var prefersStatusBarHidden: Bool { true }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        playerLayer?.frame = videoBox.bounds
        let wide = view.bounds.width >= 700
        mainRow.axis = wide ? .horizontal : .vertical
        mainRow.distribution = wide ? .fillEqually : .fill
        mainRow.alignment = .fill
    }

    // MARK: - Cloud Status Updates

    func setCloudSyncStatus(_ text: String) {
        onlineStatusLabel.text = text
    }

    func setOnlineShareURL(_ url: String) {
        if wholeEvent { return }   // the QR is the event page: this video's own cloud link is not what guests scan
        onlineShareURL = url
        onlineStatusLabel.text = "☁️ Online: WhatsApp & Email ready"
        refreshShareState()
    }

    // MARK: - UI Construction

    private func buildUI() {
        let tapBg = UITapGestureRecognizer(target: self, action: #selector(dismissKeyboard))
        tapBg.cancelsTouchesInView = false
        view.addGestureRecognizer(tapBg)

        let topBar = UIView()
        topBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(topBar)

        let badge = UILabel()
        badge.text = "  360 READY TO SHARE  "
        badge.font = .systemFont(ofSize: 11, weight: .heavy)
        badge.textColor = .white
        badge.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        badge.layer.cornerRadius = 8
        badge.clipsToBounds = true
        badge.translatesAutoresizingMaskIntoConstraints = false

        let titleLbl = UILabel()
        titleLbl.text = eventTitle.isEmpty ? "360 Video Booth" : eventTitle
        titleLbl.font = .systemFont(ofSize: 17, weight: .bold)
        titleLbl.textColor = .white
        titleLbl.lineBreakMode = .byTruncatingTail
        titleLbl.translatesAutoresizingMaskIntoConstraints = false

        let closeBtn = UIButton(type: .system)
        closeBtn.setTitle("✕", for: .normal)
        closeBtn.titleLabel?.font = .systemFont(ofSize: 17, weight: .bold)
        closeBtn.setTitleColor(.white, for: .normal)
        closeBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        closeBtn.layer.cornerRadius = 17
        closeBtn.addTarget(self, action: #selector(didTapDone), for: .touchUpInside)
        closeBtn.translatesAutoresizingMaskIntoConstraints = false

        topBar.addSubview(badge)
        topBar.addSubview(titleLbl)
        topBar.addSubview(closeBtn)

        scrollView.alwaysBounceVertical = true
        scrollView.keyboardDismissMode = .interactive
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scrollView)

        contentStack.axis = .vertical
        contentStack.spacing = 14
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(contentStack)

        let wide = view.bounds.width >= 700
        mainRow.axis = wide ? .horizontal : .vertical
        mainRow.spacing = 16
        mainRow.distribution = wide ? .fillEqually : .fill
        mainRow.alignment = .fill
        contentStack.addArrangedSubview(mainRow)

        // Video Preview Box
        videoBox.backgroundColor = .black
        videoBox.layer.cornerRadius = 18
        videoBox.layer.borderWidth = 1
        videoBox.layer.borderColor = UIColor(white: 1, alpha: 0.12).cgColor
        videoBox.clipsToBounds = true
        videoBox.translatesAutoresizingMaskIntoConstraints = false
        videoBox.heightAnchor.constraint(greaterThanOrEqualToConstant: 260).isActive = true

        muteBtn.setTitle("🔇 Tap for Sound", for: .normal)
        muteBtn.titleLabel?.font = .systemFont(ofSize: 12, weight: .bold)
        muteBtn.setTitleColor(.white, for: .normal)
        muteBtn.backgroundColor = UIColor(white: 0.08, alpha: 0.78)
        muteBtn.layer.cornerRadius = 14
        muteBtn.contentEdgeInsets = UIEdgeInsets(top: 6, left: 12, bottom: 6, right: 12)
        muteBtn.addTarget(self, action: #selector(didTapMute), for: .touchUpInside)
        muteBtn.translatesAutoresizingMaskIntoConstraints = false
        videoBox.addSubview(muteBtn)

        NSLayoutConstraint.activate([
            muteBtn.trailingAnchor.constraint(equalTo: videoBox.trailingAnchor, constant: -12),
            muteBtn.bottomAnchor.constraint(equalTo: videoBox.bottomAnchor, constant: -12)
        ])

        // Right/Bottom Share Panel
        shareCard.backgroundColor = UIColor(white: 1, alpha: 0.05)
        shareCard.layer.cornerRadius = 18
        shareCard.layer.borderWidth = 1
        shareCard.layer.borderColor = UIColor(white: 1, alpha: 0.12).cgColor

        let cardStack = UIStackView()
        cardStack.axis = .vertical
        cardStack.alignment = .center
        cardStack.spacing = 10
        cardStack.translatesAutoresizingMaskIntoConstraints = false
        shareCard.addSubview(cardStack)

        let qrHeading = UILabel()
        qrHeading.text = "Scan to Save 360 Video"
        qrHeading.font = .systemFont(ofSize: 19, weight: .heavy)
        qrHeading.textColor = .white
        qrHeading.textAlignment = .center

        qrSubLabel.font = .systemFont(ofSize: 12.5, weight: .medium)
        qrSubLabel.textColor = UIColor(white: 0.72, alpha: 1)
        qrSubLabel.textAlignment = .center
        qrSubLabel.numberOfLines = 0

        let qrBg = UIView()
        qrBg.backgroundColor = .white
        qrBg.layer.cornerRadius = 16
        qrBg.translatesAutoresizingMaskIntoConstraints = false
        qrImageView.contentMode = .scaleAspectFit
        qrImageView.translatesAutoresizingMaskIntoConstraints = false
        qrBg.addSubview(qrImageView)
        qrEmptyLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        qrEmptyLabel.textColor = UIColor(white: 0.25, alpha: 1)
        qrEmptyLabel.textAlignment = .center
        qrEmptyLabel.numberOfLines = 0
        qrEmptyLabel.isHidden = true
        qrEmptyLabel.translatesAutoresizingMaskIntoConstraints = false
        qrBg.addSubview(qrEmptyLabel)
        NSLayoutConstraint.activate([
            qrEmptyLabel.centerYAnchor.constraint(equalTo: qrBg.centerYAnchor),
            qrEmptyLabel.leadingAnchor.constraint(equalTo: qrBg.leadingAnchor, constant: 12),
            qrEmptyLabel.trailingAnchor.constraint(equalTo: qrBg.trailingAnchor, constant: -12),
            qrImageView.topAnchor.constraint(equalTo: qrBg.topAnchor, constant: 10),
            qrImageView.bottomAnchor.constraint(equalTo: qrBg.bottomAnchor, constant: -10),
            qrImageView.leadingAnchor.constraint(equalTo: qrBg.leadingAnchor, constant: 10),
            qrImageView.trailingAnchor.constraint(equalTo: qrBg.trailingAnchor, constant: -10),
            qrImageView.widthAnchor.constraint(equalToConstant: 168),
            qrImageView.heightAnchor.constraint(equalToConstant: 168)
        ])

        linkCopyBtn.setTitle("", for: .normal)
        linkCopyBtn.titleLabel?.font = .monospacedSystemFont(ofSize: 11.5, weight: .semibold)
        linkCopyBtn.titleLabel?.lineBreakMode = .byTruncatingMiddle
        linkCopyBtn.setTitleColor(UIColor(red: 0.96, green: 0.945, blue: 0.918, alpha: 1), for: .normal)
        linkCopyBtn.backgroundColor = UIColor(white: 1, alpha: 0.08)
        linkCopyBtn.layer.cornerRadius = 10
        linkCopyBtn.layer.borderWidth = 1
        linkCopyBtn.layer.borderColor = UIColor(white: 1, alpha: 0.16).cgColor
        linkCopyBtn.contentEdgeInsets = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
        linkCopyBtn.addTarget(self, action: #selector(didTapCopyShareLink), for: .touchUpInside)

        airdropBtn.setTitle("📤 Save / AirDrop Video", for: .normal)
        airdropBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        airdropBtn.setTitleColor(.white, for: .normal)
        airdropBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        airdropBtn.layer.cornerRadius = 12
        airdropBtn.contentEdgeInsets = UIEdgeInsets(top: 12, left: 18, bottom: 12, right: 18)
        airdropBtn.addTarget(self, action: #selector(didTapAirDrop(_:)), for: .touchUpInside)

        onlineStatusLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        onlineStatusLabel.textColor = UIColor(red: 0.55, green: 0.85, blue: 0.68, alpha: 1)
        onlineStatusLabel.textAlignment = .center
        onlineStatusLabel.numberOfLines = 0

        onlineControlsStack.axis = .vertical
        onlineControlsStack.spacing = 8
        onlineControlsStack.alignment = .fill

        configureField(waField, placeholder: "WhatsApp number (e.g. 0917...)", keyboard: .phonePad)
        waBtn.setTitle("WhatsApp", for: .normal)
        waBtn.titleLabel?.font = .systemFont(ofSize: 13.5, weight: .bold)
        waBtn.setTitleColor(.white, for: .normal)
        waBtn.backgroundColor = UIColor(red: 0.12, green: 0.56, blue: 0.30, alpha: 1)
        waBtn.layer.cornerRadius = 10
        waBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 14, bottom: 10, right: 14)
        waBtn.setContentHuggingPriority(.required, for: .horizontal)
        waBtn.addTarget(self, action: #selector(didTapWhatsApp), for: .touchUpInside)

        let waRow = UIStackView(arrangedSubviews: [waField, waBtn])
        waRow.axis = .horizontal
        waRow.spacing = 8

        configureField(mailField, placeholder: "Guest email (optional)", keyboard: .emailAddress)
        mailBtn.setTitle("Send Email", for: .normal)
        mailBtn.titleLabel?.font = .systemFont(ofSize: 13.5, weight: .bold)
        mailBtn.setTitleColor(.white, for: .normal)
        mailBtn.backgroundColor = UIColor(white: 1, alpha: 0.18)
        mailBtn.layer.cornerRadius = 10
        mailBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 14, bottom: 10, right: 14)
        mailBtn.setContentHuggingPriority(.required, for: .horizontal)
        mailBtn.addTarget(self, action: #selector(didTapSendEmail), for: .touchUpInside)

        let mailRow = UIStackView(arrangedSubviews: [mailField, mailBtn])
        mailRow.axis = .horizontal
        mailRow.spacing = 8

        onlineControlsStack.addArrangedSubview(waRow)
        onlineControlsStack.addArrangedSubview(mailRow)

        feedbackLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        feedbackLabel.textColor = UIColor(white: 0.85, alpha: 1)
        feedbackLabel.textAlignment = .center
        feedbackLabel.numberOfLines = 0

        stationBadgeLabel.font = .monospacedSystemFont(ofSize: 11.5, weight: .medium)
        stationBadgeLabel.textColor = UIColor(white: 0.65, alpha: 1)
        stationBadgeLabel.textAlignment = .center
        stationBadgeLabel.numberOfLines = 0
        stationBadgeLabel.text = stationURL.isEmpty
            ? "Connect to Wi-Fi/Hotspot to open a separate Sharing Station"
            : "Sharing Station live at: \(stationURL)"

        doneBtn.setTitle("✓ Done — Next Spin", for: .normal)
        doneBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        doneBtn.setTitleColor(.white, for: .normal)
        doneBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        doneBtn.layer.cornerRadius = 12
        doneBtn.contentEdgeInsets = UIEdgeInsets(top: 12, left: 20, bottom: 12, right: 20)
        doneBtn.addTarget(self, action: #selector(didTapDone), for: .touchUpInside)

        [qrHeading, qrSubLabel, qrBg, linkCopyBtn, airdropBtn, onlineStatusLabel, onlineControlsStack, feedbackLabel, stationBadgeLabel, doneBtn].forEach {
            cardStack.addArrangedSubview($0)
        }
        linkCopyBtn.widthAnchor.constraint(equalTo: cardStack.widthAnchor).isActive = true
        airdropBtn.widthAnchor.constraint(equalTo: cardStack.widthAnchor).isActive = true
        onlineControlsStack.widthAnchor.constraint(equalTo: cardStack.widthAnchor).isActive = true
        doneBtn.widthAnchor.constraint(equalTo: cardStack.widthAnchor).isActive = true

        NSLayoutConstraint.activate([
            cardStack.topAnchor.constraint(equalTo: shareCard.topAnchor, constant: 18),
            cardStack.bottomAnchor.constraint(equalTo: shareCard.bottomAnchor, constant: -18),
            cardStack.leadingAnchor.constraint(equalTo: shareCard.leadingAnchor, constant: 18),
            cardStack.trailingAnchor.constraint(equalTo: shareCard.trailingAnchor, constant: -18)
        ])

        mainRow.addArrangedSubview(videoBox)
        mainRow.addArrangedSubview(shareCard)

        NSLayoutConstraint.activate([
            topBar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            topBar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            topBar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -14),
            topBar.heightAnchor.constraint(equalToConstant: 40),

            badge.leadingAnchor.constraint(equalTo: topBar.leadingAnchor),
            badge.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
            badge.heightAnchor.constraint(equalToConstant: 24),

            titleLbl.leadingAnchor.constraint(equalTo: badge.trailingAnchor, constant: 10),
            titleLbl.trailingAnchor.constraint(lessThanOrEqualTo: closeBtn.leadingAnchor, constant: -10),
            titleLbl.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),

            closeBtn.trailingAnchor.constraint(equalTo: topBar.trailingAnchor),
            closeBtn.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
            closeBtn.widthAnchor.constraint(equalToConstant: 34),
            closeBtn.heightAnchor.constraint(equalToConstant: 34),

            scrollView.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 10),
            scrollView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            scrollView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -14),
            scrollView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -10),

            contentStack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor),
            contentStack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor),
            contentStack.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
            contentStack.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
            contentStack.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor)
        ])
    }

    private func configureField(_ tf: UITextField, placeholder: String, keyboard: UIKeyboardType) {
        tf.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: UIColor(white: 0.6, alpha: 1)])
        tf.textColor = .white
        tf.font = .systemFont(ofSize: 14, weight: .medium)
        tf.backgroundColor = UIColor(white: 1, alpha: 0.08)
        tf.layer.cornerRadius = 10
        tf.layer.borderWidth = 1
        tf.layer.borderColor = UIColor(white: 1, alpha: 0.16).cgColor
        tf.keyboardType = keyboard
        tf.autocapitalizationType = .none
        tf.autocorrectionType = .no
        tf.returnKeyType = .done
        tf.delegate = self
        tf.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 10, height: 10))
        tf.leftViewMode = .always
        tf.heightAnchor.constraint(equalToConstant: 42).isActive = true
    }

    // MARK: - Video Playback

    private func setupPlayer() {
        let item = AVPlayerItem(url: videoURL)
        let p = AVPlayer(playerItem: item)
        p.isMuted = isMuted
        let layer = AVPlayerLayer(player: p)
        layer.videoGravity = .resizeAspect
        layer.frame = videoBox.bounds
        videoBox.layer.insertSublayer(layer, at: 0)
        self.player = p
        self.playerLayer = layer

        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak p] _ in
            p?.seek(to: .zero)
            p?.play()
        }
        p.play()
    }

    // MARK: - State Refresh & QR

    /// Every second: has the best link changed (Wi-Fi joined, signal lost or back), or has this video moved on?
    private func followLinks() {
        if let now = linksNow?() {
            let online = now.online.isEmpty ? nil : now.online
            if now.local != localPageURL || online != onlineShareURL {
                localPageURL = now.local
                onlineShareURL = online
                onlineStatusLabel.text = nil
                refreshShareState()
            }
        }
        if let text = onlineProgressText() { onlineStatusLabel.text = text }
    }

    /// Online mode of the 360 app: where this video is. nil for every other link.
    private func onlineProgressText() -> String? {
        guard let link = onlineShareURL, SpinOnline.guestCode(in: link) != nil else { return nil }
        if SpinOnline.shared.isReady(slug: slug, filename: filename) { return "☁️ Sent. The video is on the guest's page." }
        if let p = SpinOnline.shared.percent(slug: slug, filename: filename) {
            return "☁️ Sending… \(p)%. The guest can scan now and go: the video opens by itself."
        }
        return "☁️ Waiting to be sent. The guest can scan now and open the link again later."
    }

    private func emptyQrText() -> String {
        if SpinOnline.shared.enabled {
            return "No QR yet\n\nNo internet and no Wi-Fi right now. The QR shows here when one is back."
        }
        return "No QR yet\n\nJoin a Wi-Fi or turn on the hotspot" + (SpinOnline.available ? ", or turn on Online mode in ⚙️ Settings." : ".")
    }

    private func refreshShareState() {
        let targetQR = (onlineShareURL?.isEmpty == false ? onlineShareURL : nil) ?? localPageURL
        if !targetQR.isEmpty {
            qrImageView.image = Self.generateQRCode(from: targetQR)
            let display = targetQR.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "")
            linkCopyBtn.setTitle("🔗 \(display)", for: .normal)
            linkCopyBtn.isHidden = false
            qrEmptyLabel.isHidden = true
        } else {
            qrImageView.image = nil
            linkCopyBtn.isHidden = true
            qrEmptyLabel.text = emptyQrText()
            qrEmptyLabel.isHidden = false
        }

        let online = PBLocal.shared.isOnline()
        if let progress = onlineProgressText() {
            qrSubLabel.text = "Opens on any phone with the guest's own mobile data. No Wi-Fi needed."
            onlineControlsStack.isHidden = false
            onlineStatusLabel.text = progress
            onlineStatusLabel.textColor = UIColor(red: 0.55, green: 0.85, blue: 0.68, alpha: 1)
        } else if let cloud = onlineShareURL, !cloud.isEmpty, online {
            qrSubLabel.text = wholeEvent
                ? "One QR opens every 360 video of this event (cloud ready)"
                : "Scan QR or type the link below (cloud ready)"
            onlineControlsStack.isHidden = false
            if onlineStatusLabel.text?.isEmpty != false {
                onlineStatusLabel.text = "☁️ Online: WhatsApp & Email ready"
            }
            onlineStatusLabel.textColor = UIColor(red: 0.55, green: 0.85, blue: 0.68, alpha: 1)
        } else {
            qrSubLabel.text = localPageURL.isEmpty
                ? "Join Wi-Fi/Hotspot for QR download, or tap Save / AirDrop below"
                : (wholeEvent
                    ? "One QR opens every 360 video of this event. Guest phone must be on the booth Wi-Fi: join it first, then scan"
                    : "Guest phone must be on the booth Wi-Fi: join it first, then scan")
            onlineControlsStack.isHidden = localPageURL.isEmpty
            if onlineStatusLabel.text?.isEmpty != false {
                onlineStatusLabel.text = localPageURL.isEmpty
                    ? "Offline mode — Save or AirDrop directly"
                    : "Booth Wi-Fi link ready — scan QR, type link, or send via WhatsApp / Email"
            }
            onlineStatusLabel.textColor = UIColor(white: 0.72, alpha: 1)
        }
    }

    static func generateQRCode(from string: String) -> UIImage? {
        guard let data = string.data(using: .utf8),
              let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        filter.setValue(data, forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let output = filter.outputImage else { return nil }
        let transformed = output.transformed(by: CGAffineTransform(scaleX: 10, y: 10))
        let ctx = CIContext()
        guard let cg = ctx.createCGImage(transformed, from: transformed.extent) else { return nil }
        return UIImage(cgImage: cg)
    }

    private static let queryValueAllowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))

    private static func encodeQueryValue(_ value: String) -> String {
        return value.addingPercentEncoding(withAllowedCharacters: queryValueAllowed) ?? value
    }

    static func normalizeWhatsAppPhone(_ raw: String) -> String {
        var digits = raw.filter { $0.isNumber || $0 == "+" }
        if digits.isEmpty { return "" }
        if digits.hasPrefix("+") {
            digits.removeFirst()
        } else if digits.hasPrefix("09") && digits.count == 11 {
            digits = "63" + String(digits.dropFirst())
        } else if digits.hasPrefix("9") && digits.count == 10 {
            digits = "63" + digits
        } else {
            while digits.hasPrefix("0") { digits.removeFirst() }
        }
        return (digits.count >= 7 && digits.count <= 15 && digits.allSatisfy { $0.isNumber }) ? digits : ""
    }

    // MARK: - Actions

    @objc private func didTapCopyShareLink() {
        let target = (onlineShareURL?.isEmpty == false ? onlineShareURL : nil) ?? localPageURL
        guard !target.isEmpty else { return }
        UIPasteboard.general.string = target
        feedbackLabel.text = "✓ Share link copied!"
    }

    @objc private func didTapMute() {
        isMuted.toggle()
        player?.isMuted = isMuted
        muteBtn.setTitle(isMuted ? "🔇 Tap for Sound" : "🔊 Sound On", for: .normal)
    }

    @objc private func didTapAirDrop(_ sender: UIButton) {
        let ac = UIActivityViewController(activityItems: [videoURL], applicationActivities: nil)
        if let pop = ac.popoverPresentationController {
            pop.sourceView = sender
            pop.sourceRect = sender.bounds
        }
        present(ac, animated: true)
    }

    @objc private func didTapWhatsApp() {
        dismissKeyboard()
        let shareUrl = ((onlineShareURL?.isEmpty == false && PBLocal.shared.isOnline()) ? onlineShareURL : nil) ?? localPageURL
        guard !shareUrl.isEmpty else {
            feedbackLabel.text = "Join Wi-Fi or connect online to get a share link."
            return
        }
        let phone = Self.normalizeWhatsAppPhone(waField.text ?? "")
        guard !phone.isEmpty else {
            feedbackLabel.text = "Enter a valid WhatsApp number (e.g. 09171234567)."
            return
        }
        let title = eventTitle.isEmpty ? "your 360 event" : eventTitle
        let msg = wholeEvent
            ? "Here are all the 360 videos from \(title): \(shareUrl)"
            : "Here is your 360 video from \(title): \(shareUrl)"
        let encPhone = Self.encodeQueryValue(phone)
        let encMsg = Self.encodeQueryValue(msg)

        if let appURL = URL(string: "whatsapp://send?phone=\(encPhone)&text=\(encMsg)"),
           UIApplication.shared.canOpenURL(appURL) {
            feedbackLabel.text = "Opening WhatsApp…"
            UIApplication.shared.open(appURL, options: [:], completionHandler: nil)
        } else if let webURL = URL(string: "https://wa.me/\(encPhone)?text=\(encMsg)") {
            feedbackLabel.text = "Opening WhatsApp…"
            UIApplication.shared.open(webURL, options: [:], completionHandler: nil)
        }
    }

    @objc private func didTapSendEmail() {
        dismissKeyboard()
        let cloudLink = (onlineShareURL?.isEmpty == false && PBLocal.shared.isOnline()) ? (onlineShareURL ?? "") : ""
        // The server's email is written for one video: an event link goes through the phone's own Mail app instead.
        let hasCloud = !cloudLink.isEmpty && !wholeEvent
        let shareUrl = cloudLink.isEmpty ? localPageURL : cloudLink
        guard !shareUrl.isEmpty else {
            feedbackLabel.text = "Join Wi-Fi or connect online to get a share link."
            return
        }
        let to = (mailField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard to.contains("@"), to.contains(".") else {
            feedbackLabel.text = "Enter a valid email address."
            return
        }

        if !hasCloud {
            let subj = "\(eventTitle.isEmpty ? "360 Video Booth" : eventTitle) — \(wholeEvent ? "All 360 videos" : "Your 360 Video")"
            let bodyTxt = wholeEvent
                ? "Watch and save all the 360 videos from this event:\n\n\(shareUrl)"
                : "Watch and save your 360 video (connect to booth Wi-Fi):\n\n\(shareUrl)"
            let sEnc = Self.encodeQueryValue(subj)
            let bEnc = Self.encodeQueryValue(bodyTxt)
            let tEnc = to.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? to
            if let mailto = URL(string: "mailto:\(tEnc)?subject=\(sEnc)&body=\(bEnc)") {
                UIApplication.shared.open(mailto, options: [:], completionHandler: nil)
            }
            feedbackLabel.text = "Opening Mail app with Wi-Fi link…"
            return
        }

        mailBtn.isEnabled = false
        mailBtn.setTitle("Sending…", for: .normal)
        feedbackLabel.text = ""

        let ctx = PBLocal.shared.spinContext
        var payload: [String: Any] = [
            "to": to,
            "shareUrl": shareUrl,
            "eventName": eventTitle.isEmpty ? "360 Video Booth" : eventTitle,
            "kind": "video"
        ]
        if !ctx.driveFolderId.isEmpty { payload["folderId"] = ctx.driveFolderId }
        if !ctx.opKey.isEmpty { payload["k"] = ctx.opKey }
        if let code = SpinOnline.guestCode(in: shareUrl) { payload["guestCode"] = code }
        let licStr = ctx.licence.isEmpty ? (AppLicence.shared.currentLicenceString() ?? "") : ctx.licence
        let midStr = ctx.mid.isEmpty ? AppLicence.shared.machineId() : ctx.mid
        if !licStr.isEmpty { payload["licence"] = licStr }
        if !midStr.isEmpty { payload["mid"] = midStr }
        if !ctx.token.isEmpty { payload["token"] = ctx.token }
        if !ctx.deviceId.isEmpty { payload["deviceId"] = ctx.deviceId }

        guard let endpoint = URL(string: "\(AppLicence.serverUrl)/api/station-mail"),
              let body = try? JSONSerialization.data(withJSONObject: payload) else {
            mailBtn.isEnabled = true
            mailBtn.setTitle("Send Email", for: .normal)
            return
        }

        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = body

        URLSession.shared.dataTask(with: req) { [weak self] data, resp, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.mailBtn.isEnabled = true
                self.mailBtn.setTitle("Send Email", for: .normal)
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                let obj = data.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
                if code == 200, (obj?["ok"] as? Bool) == true {
                    self.feedbackLabel.text = "✓ Email sent to \(to)"
                    self.mailField.text = ""
                } else {
                    let subj = "\(self.eventTitle.isEmpty ? "360 Video Booth" : self.eventTitle) — Your 360 Video"
                    let bodyTxt = "Watch and save your 360 video:\n\n\(shareUrl)"
                    let sEnc = Self.encodeQueryValue(subj)
                    let bEnc = Self.encodeQueryValue(bodyTxt)
                    let tEnc = to.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? to
                    if let mailto = URL(string: "mailto:\(tEnc)?subject=\(sEnc)&body=\(bEnc)") {
                        UIApplication.shared.open(mailto, options: [:], completionHandler: nil)
                    }
                    self.feedbackLabel.text = (obj?["error"] as? String) ?? "Opening Mail app…"
                }
            }
        }.resume()
    }

    @objc private func didTapDone() {
        player?.pause()
        dismiss(animated: true) { [weak self] in
            self?.onDone?()
        }
    }

    @objc private func dismissKeyboard() {
        view.endEditing(true)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        if textField === waField {
            didTapWhatsApp()
        } else if textField === mailField {
            didTapSendEmail()
        }
        return true
    }

    @objc private func handleKeyboard(_ note: Notification) {
        guard let info = note.userInfo,
              let endFrame = info[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        let showing = note.name == UIResponder.keyboardWillShowNotification
        let inset = showing ? max(0, endFrame.height - view.safeAreaInsets.bottom + 12) : 0
        scrollView.contentInset.bottom = inset
        scrollView.verticalScrollIndicatorInsets.bottom = inset
    }
}

// MARK: - Event videos (all saved videos of an event in one list)

/// One line of the Event videos list: preview picture, file name, size / time, and a tick when it is chosen.
private final class EventVideoCell: UITableViewCell {
    let thumb = UIImageView()
    let nameLabel = UILabel()
    let detailLabel = UILabel()
    let checkView = UIImageView()
    /// Which file this (re-used) cell shows now, so a late preview picture is not put on the wrong line.
    var representedPath = ""

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = .clear
        selectionStyle = .none

        thumb.contentMode = .scaleAspectFill
        thumb.clipsToBounds = true
        thumb.layer.cornerRadius = 8
        thumb.backgroundColor = UIColor(white: 1, alpha: 0.10)
        thumb.translatesAutoresizingMaskIntoConstraints = false

        nameLabel.font = .systemFont(ofSize: 14, weight: .semibold)
        nameLabel.textColor = .white
        nameLabel.lineBreakMode = .byTruncatingMiddle

        detailLabel.font = .systemFont(ofSize: 12, weight: .regular)
        detailLabel.textColor = UIColor(white: 0.70, alpha: 1)

        checkView.contentMode = .scaleAspectFit
        checkView.translatesAutoresizingMaskIntoConstraints = false

        let textStack = UIStackView(arrangedSubviews: [nameLabel, detailLabel])
        textStack.axis = .vertical
        textStack.spacing = 3
        textStack.translatesAutoresizingMaskIntoConstraints = false

        contentView.addSubview(thumb)
        contentView.addSubview(textStack)
        contentView.addSubview(checkView)
        NSLayoutConstraint.activate([
            thumb.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16),
            thumb.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
            thumb.widthAnchor.constraint(equalToConstant: 56),
            thumb.heightAnchor.constraint(equalToConstant: 56),

            textStack.leadingAnchor.constraint(equalTo: thumb.trailingAnchor, constant: 12),
            textStack.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
            textStack.trailingAnchor.constraint(equalTo: checkView.leadingAnchor, constant: -10),

            checkView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -16),
            checkView.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
            checkView.widthAnchor.constraint(equalToConstant: 26),
            checkView.heightAnchor.constraint(equalToConstant: 26)
        ])
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setChecked(_ on: Bool) {
        let name = on ? "checkmark.circle.fill" : "circle"
        checkView.image = UIImage(systemName: name)
        checkView.tintColor = on ? UIColor(red: 0.30, green: 0.78, blue: 0.45, alpha: 1) : UIColor(white: 1, alpha: 0.35)
    }
}

/// "Event videos": every saved video of one event in a single list, so a whole event can go to the client at once.
/// Pick the videos (or "Select all"), then Share them (AirDrop, Files, Drive, Messenger, ...) or save them all to the
/// Photos app. Opened from the 360 app's Settings. Works offline: it only reads the app's own event folders.
final class SpinEventVideosViewController: UIViewController, UITableViewDataSource, UITableViewDelegate {

    private struct Row {
        let url: URL
        let bytes: Int64
        let date: Date
    }

    private var events: [(folder: PBLocal.Folder, videos: [URL])] = []
    private var eventIndex = 0
    private var rows: [Row] = []
    private var selected = Set<URL>()
    private var busy = false
    private var idleTimerBefore = false

    private let eventBtn = UIButton(type: .system)
    private let infoLabel = UILabel()
    private let pathLabel = UILabel()
    private let table = UITableView(frame: .zero, style: .plain)
    private let emptyLabel = UILabel()
    private let statusLabel = UILabel()
    private let progressBar = UIProgressView(progressViewStyle: .default)
    private let selectAllBtn = UIButton(type: .system)
    private let shareBtn = UIButton(type: .system)
    private let photosBtn = UIButton(type: .system)

    private let thumbCache = NSCache<NSURL, UIImage>()
    private let thumbQueue = DispatchQueue(label: "com.photobooth4u.eventvideos.thumbs", qos: .utility)

    init() {
        super.init(nibName: nil, bundle: nil)
        // Like the QR screen: the 360 camera screen underneath is not told it disappeared, so nothing there restarts on return.
        modalPresentationStyle = .overFullScreen
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.06, green: 0.055, blue: 0.075, alpha: 1)
        buildUI()
        loadEvents()
    }

    override var prefersStatusBarHidden: Bool { false }

    // MARK: Data

    private func loadEvents() {
        statusLabel.text = "Loading…"
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let list = PBLocal.shared.foldersWithVideos()
            let latestSlug = PBLocal.shared.latestFolder()?.slug ?? ""
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.events = list
                self.statusLabel.text = ""
                let start = list.firstIndex(where: { $0.folder.slug == latestSlug }) ?? 0
                self.showEvent(start)
            }
        }
    }

    private func showEvent(_ index: Int) {
        selected.removeAll()
        guard events.indices.contains(index) else {
            rows = []
            eventIndex = 0
            refreshHeader()
            table.reloadData()
            refreshButtons()
            return
        }
        eventIndex = index
        rows = events[index].videos.map { u in
            let v = try? u.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
            return Row(url: u, bytes: Int64(v?.fileSize ?? 0), date: v?.contentModificationDate ?? .distantPast)
        }
        refreshHeader()
        table.reloadData()
        table.setContentOffset(.zero, animated: false)
        refreshButtons()
    }

    private func refreshHeader() {
        guard events.indices.contains(eventIndex) else {
            eventBtn.setTitle("No events yet", for: .normal)
            eventBtn.isEnabled = false
            infoLabel.text = ""
            emptyLabel.isHidden = false
            return
        }
        let ev = events[eventIndex]
        eventBtn.setTitle(PBLocal.shared.galleryTitle(folder: ev.folder) + (events.count > 1 ? "  ▾" : ""), for: .normal)
        eventBtn.isEnabled = events.count > 1
        let total = rows.reduce(Int64(0)) { $0 + $1.bytes }
        let count = rows.count
        infoLabel.text = "\(count) video\(count == 1 ? "" : "s") · \(ByteCountFormatter.string(fromByteCount: total, countStyle: .file))"
        emptyLabel.isHidden = !rows.isEmpty
    }

    private func selectedURLs() -> [URL] {
        return rows.map { $0.url }.filter { selected.contains($0) }
    }

    private func refreshButtons() {
        let n = selected.count
        let all = !rows.isEmpty && n == rows.count
        selectAllBtn.setTitle(all ? "Clear" : "Select all", for: .normal)
        shareBtn.setTitle(n > 0 ? "Share (\(n))" : "Share", for: .normal)
        photosBtn.setTitle(n > 0 ? "Save to Photos (\(n))" : "Save to Photos", for: .normal)
        selectAllBtn.isEnabled = !rows.isEmpty && !busy
        shareBtn.isEnabled = n > 0 && !busy
        photosBtn.isEnabled = n > 0 && !busy
        eventBtn.isEnabled = events.count > 1 && !busy
        for b in [selectAllBtn, shareBtn, photosBtn] { b.alpha = b.isEnabled ? 1 : 0.4 }
    }

    // MARK: Table

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return rows.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "EventVideoCell", for: indexPath) as! EventVideoCell
        let row = rows[indexPath.row]
        cell.representedPath = row.url.path
        cell.nameLabel.text = row.url.lastPathComponent
        let when = row.date == .distantPast ? "" : DateFormatter.localizedString(from: row.date, dateStyle: .medium, timeStyle: .short) + " · "
        cell.detailLabel.text = when + ByteCountFormatter.string(fromByteCount: row.bytes, countStyle: .file)
        cell.setChecked(selected.contains(row.url))
        loadThumb(for: row.url, into: cell)
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: false)
        guard !busy, rows.indices.contains(indexPath.row) else { return }
        let url = rows[indexPath.row].url
        if selected.contains(url) { selected.remove(url) } else { selected.insert(url) }
        if let cell = tableView.cellForRow(at: indexPath) as? EventVideoCell {
            cell.setChecked(selected.contains(url))
        }
        refreshButtons()
    }

    /// A preview picture (one frame from the middle: the start can be the same intro for everyone), made one at a time in the background and kept for scrolling back.
    private func loadThumb(for url: URL, into cell: EventVideoCell) {
        if let img = thumbCache.object(forKey: url as NSURL) {
            cell.thumb.image = img
            return
        }
        cell.thumb.image = nil
        let path = url.path
        thumbQueue.async { [weak self, weak cell] in
            let asset = AVAsset(url: url)
            let gen = AVAssetImageGenerator(asset: asset)
            gen.appliesPreferredTrackTransform = true
            gen.maximumSize = CGSize(width: 240, height: 240)
            guard let cg = try? gen.copyCGImage(at: CMTimeMultiplyByFloat64(asset.duration, multiplier: 0.5), actualTime: nil) else { return }
            let img = UIImage(cgImage: cg)
            self?.thumbCache.setObject(img, forKey: url as NSURL)
            DispatchQueue.main.async {
                if let cell = cell, cell.representedPath == path { cell.thumb.image = img }
            }
        }
    }

    // MARK: Actions

    @objc private func didTapClose() {
        dismiss(animated: true)
    }

    @objc private func didTapEvent() {
        guard events.count > 1, !busy else { return }
        let sheet = UIAlertController(title: "Choose event", message: nil, preferredStyle: .actionSheet)
        for (i, ev) in events.enumerated() {
            let n = ev.videos.count
            let mark = (i == eventIndex) ? "✓ " : ""
            let title = "\(mark)\(PBLocal.shared.galleryTitle(folder: ev.folder)) · \(n) video\(n == 1 ? "" : "s")"
            sheet.addAction(UIAlertAction(title: title, style: .default) { [weak self] _ in self?.showEvent(i) })
        }
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = eventBtn
            pop.sourceRect = eventBtn.bounds
        }
        present(sheet, animated: true)
    }

    @objc private func didTapSelectAll() {
        guard !busy, !rows.isEmpty else { return }
        if selected.count == rows.count {
            selected.removeAll()
        } else {
            selected = Set(rows.map { $0.url })
        }
        table.reloadData()
        refreshButtons()
    }

    @objc private func didTapShare(_ sender: UIButton) {
        let urls = selectedURLs()
        guard !urls.isEmpty, !busy else { return }
        let ac = UIActivityViewController(activityItems: urls, applicationActivities: nil)
        if let pop = ac.popoverPresentationController {
            pop.sourceView = sender
            pop.sourceRect = sender.bounds
        }
        present(ac, animated: true)
    }

    @objc private func didTapSaveToPhotos() {
        let urls = selectedURLs()
        guard !urls.isEmpty, !busy else { return }
        let n = urls.count
        let alert = UIAlertController(
            title: "Save \(n) video\(n == 1 ? "" : "s") to Photos?",
            message: "They are added to your Photos app. A video that is already in Photos will appear twice.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Save", style: .default) { [weak self] _ in self?.runSaveToPhotos(urls) })
        present(alert, animated: true)
    }

    private func runSaveToPhotos(_ urls: [URL]) {
        busy = true
        idleTimerBefore = UIApplication.shared.isIdleTimerDisabled
        UIApplication.shared.isIdleTimerDisabled = true   // keep the phone awake while the copies run
        progressBar.progress = 0
        progressBar.isHidden = false
        statusLabel.text = "Saving to Photos… 0 of \(urls.count)"
        refreshButtons()
        PBLocal.shared.saveVideosToPhotos(urls, progress: { [weak self] done, total in
            self?.progressBar.progress = total > 0 ? Float(done) / Float(total) : 1
            self?.statusLabel.text = "Saving to Photos… \(done) of \(total)"
        }, completion: { [weak self] added, failed, denied in
            guard let self = self else { return }
            self.busy = false
            UIApplication.shared.isIdleTimerDisabled = self.idleTimerBefore
            self.progressBar.isHidden = true
            self.refreshButtons()
            if denied {
                self.statusLabel.text = "Photos access is off."
                self.askForPhotosAccess()
            } else if failed > 0 {
                self.statusLabel.text = "✓ \(added) saved to Photos · \(failed) could not be saved. Try those again."
            } else {
                self.statusLabel.text = "✓ \(added) video\(added == 1 ? "" : "s") saved to Photos"
            }
        })
    }

    private func askForPhotosAccess() {
        let appName = (Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String) ?? "this app"
        let alert = UIAlertController(
            title: "Allow Photos",
            message: "Turn on Photos for \(appName) in Settings (choose “Add Photos Only” or “All Photos”), then try again. You can also use Share › Save to Files.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Not now", style: .cancel))
        alert.addAction(UIAlertAction(title: "Open Settings", style: .default) { _ in
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url)
            }
        })
        present(alert, animated: true)
    }

    // MARK: UI

    private func styleButton(_ b: UIButton, color: UIColor) {
        b.setTitleColor(.white, for: .normal)
        b.setTitleColor(UIColor(white: 1, alpha: 0.5), for: .disabled)
        b.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        b.titleLabel?.adjustsFontSizeToFitWidth = true
        b.titleLabel?.minimumScaleFactor = 0.8
        b.backgroundColor = color
        b.layer.cornerRadius = 12
        b.contentEdgeInsets = UIEdgeInsets(top: 12, left: 10, bottom: 12, right: 10)
    }

    private func buildUI() {
        let title = UILabel()
        title.text = "📁 Event videos"
        title.font = .systemFont(ofSize: 20, weight: .heavy)
        title.textColor = .white

        let closeBtn = UIButton(type: .system)
        closeBtn.setTitle("Close", for: .normal)
        closeBtn.setTitleColor(.white, for: .normal)
        closeBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        closeBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        closeBtn.layer.cornerRadius = 10
        closeBtn.contentEdgeInsets = UIEdgeInsets(top: 8, left: 14, bottom: 8, right: 14)
        closeBtn.addTarget(self, action: #selector(didTapClose), for: .touchUpInside)

        let headerRow = UIStackView(arrangedSubviews: [title, UIView(), closeBtn])
        headerRow.axis = .horizontal
        headerRow.alignment = .center

        eventBtn.setTitleColor(.white, for: .normal)
        eventBtn.setTitleColor(.white, for: .disabled)
        eventBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        eventBtn.titleLabel?.lineBreakMode = .byTruncatingTail
        eventBtn.backgroundColor = UIColor(white: 1, alpha: 0.12)
        eventBtn.layer.cornerRadius = 12
        eventBtn.contentEdgeInsets = UIEdgeInsets(top: 11, left: 12, bottom: 11, right: 12)
        eventBtn.addTarget(self, action: #selector(didTapEvent), for: .touchUpInside)

        infoLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        infoLabel.textColor = UIColor(white: 0.85, alpha: 1)

        pathLabel.text = "Also in \(PBLocal.shared.photosPath())"
        pathLabel.font = .systemFont(ofSize: 11, weight: .regular)
        pathLabel.textColor = UIColor(white: 0.60, alpha: 1)
        pathLabel.numberOfLines = 0

        let top = UIStackView(arrangedSubviews: [headerRow, eventBtn, infoLabel, pathLabel])
        top.axis = .vertical
        top.spacing = 8
        top.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(top)

        table.backgroundColor = .clear
        table.separatorColor = UIColor(white: 1, alpha: 0.10)
        table.rowHeight = 76
        table.dataSource = self
        table.delegate = self
        table.register(EventVideoCell.self, forCellReuseIdentifier: "EventVideoCell")
        table.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(table)

        emptyLabel.text = "No videos saved on this phone yet.\nFinished 360 videos appear here after each spin."
        emptyLabel.font = .systemFont(ofSize: 14, weight: .medium)
        emptyLabel.textColor = UIColor(white: 0.70, alpha: 1)
        emptyLabel.textAlignment = .center
        emptyLabel.numberOfLines = 0
        emptyLabel.isHidden = true
        emptyLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(emptyLabel)

        statusLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        statusLabel.textColor = UIColor(red: 0.35, green: 0.78, blue: 0.98, alpha: 1)
        statusLabel.numberOfLines = 0
        statusLabel.textAlignment = .center

        progressBar.isHidden = true
        progressBar.progressTintColor = UIColor(red: 0.30, green: 0.78, blue: 0.45, alpha: 1)
        progressBar.trackTintColor = UIColor(white: 1, alpha: 0.15)

        styleButton(selectAllBtn, color: UIColor(white: 1, alpha: 0.16))
        selectAllBtn.addTarget(self, action: #selector(didTapSelectAll), for: .touchUpInside)
        styleButton(shareBtn, color: UIColor(red: 0.12, green: 0.23, blue: 0.32, alpha: 1))
        shareBtn.addTarget(self, action: #selector(didTapShare(_:)), for: .touchUpInside)
        styleButton(photosBtn, color: UIColor(red: 0.12, green: 0.40, blue: 0.26, alpha: 1))
        photosBtn.addTarget(self, action: #selector(didTapSaveToPhotos), for: .touchUpInside)

        let btnRow = UIStackView(arrangedSubviews: [selectAllBtn, shareBtn])
        btnRow.axis = .horizontal
        btnRow.spacing = 8
        btnRow.distribution = .fillEqually

        let bottom = UIStackView(arrangedSubviews: [statusLabel, progressBar, btnRow, photosBtn])
        bottom.axis = .vertical
        bottom.spacing = 8
        bottom.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bottom)

        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            top.topAnchor.constraint(equalTo: safe.topAnchor, constant: 12),
            top.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            top.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),

            table.topAnchor.constraint(equalTo: top.bottomAnchor, constant: 8),
            table.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            table.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            table.bottomAnchor.constraint(equalTo: bottom.topAnchor, constant: -8),

            emptyLabel.centerXAnchor.constraint(equalTo: table.centerXAnchor),
            emptyLabel.centerYAnchor.constraint(equalTo: table.centerYAnchor),
            emptyLabel.leadingAnchor.constraint(greaterThanOrEqualTo: table.leadingAnchor, constant: 24),
            emptyLabel.trailingAnchor.constraint(lessThanOrEqualTo: table.trailingAnchor, constant: -24),

            bottom.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            bottom.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),
            bottom.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -12)
        ])
        refreshButtons()
    }
}
