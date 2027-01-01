import UIKit
import AVFoundation
import AudioToolbox
import ImageIO
import Network
import SafariServices

/// Standalone Roving DSLR Bridge for iPhone & iPad:
/// Connects to a wired DSLR / mirrorless camera (Canon EOS / R-series, Nikon, Sony Alpha,
/// Olympus / Generic PTP) via USB-C or Apple USB Camera Adapter using ImageCaptureCore,
/// listens for physical shutter presses, queues full-res JPEGs safely on disk, and streams
/// them in real time over local booth Wi-Fi to the laptop Photographer Desk base station.
final class RovingBridgeViewController: UIViewController,
    UITextFieldDelegate,
    UICollectionViewDataSource,
    UICollectionViewDelegateFlowLayout,
    RovingStudioDelegate,
    UIImagePickerControllerDelegate,
    UINavigationControllerDelegate {

    // MARK: - Constants & Types

    private enum Keys {
        static let targetUrl = "pb4u_roving_target_laptop_url"
        static let vibrate = "pb4u_roving_vibrate_on_send"
        static let saveToCard = "pb4u_roving_save_to_card"
        static let pickToSend = "pb4u_roving_pick_to_send"
        static let keepStudioCopy = "pb4u_roving_keep_studio_copy"
    }

    private enum UploadOutcome {
        case ok
        case retry
        case tooBig
    }

    private static let retryDelaySec: TimeInterval = 2.0
    private static let maxUploadBytes: Int64 = 80 * 1024 * 1024

    /// How long one upload may take in total. Grows with the photo (full-quality DSLR files are 10-30 MB), so a
    /// slow but moving Wi-Fi link finishes instead of being cut at 30 s and restarted from zero. A dead link is
    /// still caught within 20 s by the request's no-progress timeout.
    private static func uploadWaitSeconds(bytes: Int64) -> TimeInterval {
        let mb = Double(max(bytes, 0)) / 1_048_576.0
        return min(300.0, 30.0 + mb * 8.0)
    }

    final class SessionPhoto {
        let thumbUrl: URL
        let timeStr: String
        var success: Bool
        let sizeBytes: Int64
        var pendingUrl: URL?
        var stagedUrl: URL?
        var studioUrl: URL?
        let orient: String

        init(
            thumbUrl: URL,
            timeStr: String,
            success: Bool,
            sizeBytes: Int64,
            pendingUrl: URL? = nil,
            stagedUrl: URL? = nil,
            studioUrl: URL? = nil,
            orient: String = ""
        ) {
            self.thumbUrl = thumbUrl
            self.timeStr = timeStr
            self.success = success
            self.sizeBytes = sizeBytes
            self.pendingUrl = pendingUrl
            self.stagedUrl = stagedUrl
            self.studioUrl = studioUrl
            self.orient = orient
        }

        var isStaged: Bool {
            guard let s = stagedUrl else { return false }
            return FileManager.default.fileExists(atPath: s.path)
        }

        var isQueued: Bool {
            guard let p = pendingUrl else { return false }
            return FileManager.default.fileExists(atPath: p.path)
        }

        var editableUrl: URL? {
            if let u = studioUrl, FileManager.default.fileExists(atPath: u.path) { return u }
            if let s = stagedUrl, FileManager.default.fileExists(atPath: s.path) { return s }
            if let p = pendingUrl, FileManager.default.fileExists(atPath: p.path) { return p }
            return nil
        }

        var uniqueKey: String {
            return thumbUrl.path
        }
    }

    // MARK: - Concurrency & State

    private let stateLock = NSLock()
    private var targetUrl: String = ""
    private var vibrateOnSend: Bool = true
    private var saveToCardEnabled: Bool = false
    private var pickToSendMode: Bool = false
    private var keepStudioCopyEnabled: Bool = false
    private var sentPhotosCount: Int = 0
    private var sessionPhotos: [SessionPhoto] = []
    private var previewingPhoto: SessionPhoto?
    private var galleryFilter: Int = 0 // 0 = All, 1 = To Pick, 2 = Sent
    private var gallerySelectMode: Bool = false
    private var selectedPhotoKeys: Set<String> = []

    private var workerRunning = false
    private var workerToken: UUID?
    private var workerThread: Thread?
    private let workerLock = NSLock()

    private let ingestQueue = DispatchQueue(label: "com.photobooth4u.roving.ingest", qos: .userInitiated)
    private let uploadQueue = DispatchQueue(label: "com.photobooth4u.roving.upload", qos: .userInitiated)
    private let netQueue = DispatchQueue(label: "com.photobooth4u.roving.net", qos: .utility)

    private let restoreGroup = DispatchGroup()
    private var pendingSeq: Int = 0
    private var drainQueued = false
    private var isDraining = false
    private var consecutiveUploadFails = 0
    private var ingestWaiting = 0       // photos fetched from the camera, not written to the iPad yet
    private var retryWorkItem: DispatchWorkItem?

    private let activeTaskLock = NSLock()
    private var activeUploadTask: URLSessionTask?

    private var wifiMonitor: NWPathMonitor?
    private var ethMonitor: NWPathMonitor?

    private let wirelessCamera = WirelessCameraHelper()
    private let printerManager = RovingPrinterManager()
    private var printerTimer: Timer?
    private var studioOverlay: RovingStudioOverlay!
    private var lastAutoDiscoverAt: TimeInterval = 0

    private lazy var lanSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.allowsCellularAccess = false
        cfg.waitsForConnectivity = false
        cfg.timeoutIntervalForRequest = 20
        cfg.timeoutIntervalForResource = 300
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.urlCache = nil
        cfg.httpAdditionalHeaders = ["Connection": "close"]
        return URLSession(configuration: cfg)
    }()

    /// For a desk that joined this iPhone's own hotspot. The phone is then usually on mobile data only, and a session without
    /// mobile data could refuse to start ("not connected to the internet") although the hotspot is right there.
    private lazy var hotspotSession: URLSession = {
        let cfg = (lanSession.configuration.copy() as? URLSessionConfiguration) ?? .ephemeral
        cfg.allowsCellularAccess = true
        return URLSession(configuration: cfg)
    }()

    private lazy var publicSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.allowsCellularAccess = true
        cfg.waitsForConnectivity = false
        cfg.timeoutIntervalForRequest = 10
        cfg.timeoutIntervalForResource = 25
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.urlCache = nil
        cfg.httpAdditionalHeaders = ["Connection": "close"]
        return URLSession(configuration: cfg)
    }()

    private let hapticGenerator = UINotificationFeedbackGenerator()
    private var savedBrightness: CGFloat?
    private var pocketLockActive = false
    private var pocketTapCount = 0
    private var pocketResetWorkItem: DispatchWorkItem?
    private var toastWorkItem: DispatchWorkItem?

    // MARK: - UI Elements

    private let scrollView = UIScrollView()
    private let contentStack = UIStackView()

    private let statusPill = PaddingLabel(inset: UIEdgeInsets(top: 4, left: 10, bottom: 4, right: 10))
    private let cameraTitleLabel = UILabel()
    private let cameraSubLabel = UILabel()
    private let cameraModeHintLabel = UILabel()
    private let studioPrinterStatusLabel = UILabel()
    private let saveToCardSwitch = UISwitch()
    private let keepCopySwitch = UISwitch()

    private let laptopInput = UITextField()
    private let connectionStatusLabel = UILabel()

    private let thumbnailView = UIImageView()
    private let statsCountLabel = UILabel()
    private let lastSentLabel = UILabel()

    private let pendingBanner = UIView()
    private let pendingBannerLabel = UILabel()

    private let stagedBanner = UIView()
    private let stagedBannerLabel = UILabel()
    private let sendModeAutoBtn = UIButton(type: .system)
    private let sendModePickBtn = UIButton(type: .system)
    private let sendModeHintLabel = UILabel()

    private let triggerButton = UIButton(type: .system)

    // Pocket Lock Overlay
    private let pocketLockOverlay = UIView()
    private let pocketStatsLabel = UILabel()
    private let pocketUnlockBtn = UIButton(type: .system)

    // Gallery Overlay
    private let galleryOverlay = UIView()
    private let galleryTitleLabel = UILabel()
    private let galleryRetryBtn = UIButton(type: .system)
    private let gallerySelectBtn = UIButton(type: .system)
    private let galleryFilterAllBtn = UIButton(type: .system)
    private let galleryFilterPickBtn = UIButton(type: .system)
    private let galleryFilterSentBtn = UIButton(type: .system)
    private let galleryBatchBar = UIStackView()
    private let galleryBatchSendBtn = UIButton(type: .system)
    private let galleryBatchDiscardBtn = UIButton(type: .system)
    private let galleryEmptyLabel = UILabel()
    private var galleryCollectionView: UICollectionView!

    // Photo Preview Overlay
    private let photoPreviewOverlay = UIView()
    private let previewInfoLabel = UILabel()
    private let previewStatusLabel = UILabel()
    private let previewImageView = UIImageView()
    private let previewPrevBtn = UIButton(type: .system)
    private let previewNextBtn = UIButton(type: .system)
    private let previewEditBtn = UIButton(type: .system)
    private let previewSendStagedBtn = UIButton(type: .system)
    private let previewDiscardStagedBtn = UIButton(type: .system)
    private let previewRetryBtn = UIButton(type: .system)
    private let previewQueueBtn = UIButton(type: .system)

    // Diagnostics Overlay
    private let diagOverlay = UIView()
    private let diagTextView = UITextView()

    // Updates Overlay
    private let updatesOverlay = UIView()
    private let updatesStatusLabel = UILabel()
    private let updatesDownloadBtn = UIButton(type: .system)
    private var pendingUpdateUrl: String = ""

    // Floating Toast
    private let toastLabel = PaddingLabel(inset: UIEdgeInsets(top: 10, left: 16, bottom: 10, right: 16))

    // MARK: - Lifecycle

    override var prefersStatusBarHidden: Bool {
        return pocketLockActive
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return .lightContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(hex: "#0E0E13")
        UIApplication.shared.isIdleTimerDisabled = true
        hapticGenerator.prepare()

        loadPrefs()
        cleanOldThumbnails()
        wirelessCamera.setSaveToCard(currentSaveToCard())
        printerManager.onStateChanged = { [weak self] in
            self?.refreshStudioDashboardUi()
            self?.studioOverlay?.refreshAllUi()
        }
        printerManager.onPrintToast = { [weak self] msg in
            self?.showToast(msg)
        }
        buildUi()
        studioOverlay.restoreExistingShots(from: studioShotsDir())
        restorePendingQueue()
        startNetworkMonitors()
        registerAppLifecycleObservers()
        lastAutoDiscoverAt = Date().timeIntervalSince1970
        printerManager.startAutoDiscovery()
        // No printer yet, or it stopped answering: keep looking, so switching it on is enough
        printerTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in
            guard let self = self, UIApplication.shared.applicationState == .active else { return }
            if self.printerManager.activeTarget == nil || self.printerManager.activeMissing() {
                self.printerManager.startAutoDiscovery()
            }
        }
        let savedDesk = currentTargetUrl()
        if !savedDesk.isEmpty {
            syncDeskPrinterState(savedDesk)
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        UIApplication.shared.isIdleTimerDisabled = true
        startWorker()
        if pendingCount() > 0 {
            kickRetryQueue(delay: 0.25)
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        restoreBrightnessIfNeeded()
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: { [weak self] _ in
            self?.galleryCollectionView?.collectionViewLayout.invalidateLayout()
        })
    }

    deinit {
        printerTimer?.invalidate()
        stopWorker()
        stopNetworkMonitors()
        wirelessCamera.shutdown()
        restoreBrightnessIfNeeded()
        NotificationCenter.default.removeObserver(self)
        lanSession.invalidateAndCancel()
        publicSession.invalidateAndCancel()
    }

    private func registerAppLifecycleObservers() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAppDidBecomeActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAppWillResignActive),
            name: UIApplication.willResignActiveNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAppDidEnterBackground),
            name: UIApplication.didEnterBackgroundNotification,
            object: nil
        )
    }

    @objc private func handleAppDidBecomeActive() {
        UIApplication.shared.isIdleTimerDisabled = true
        IccCameraHelper.shared.startCameraBrowserOnly()
        startWorker()
        // The printer may have been switched off, replugged or given a new address while the app was away
        if Date().timeIntervalSince1970 - lastAutoDiscoverAt >= 5.0 {
            lastAutoDiscoverAt = Date().timeIntervalSince1970
            printerManager.startAutoDiscovery()
        }
        refreshStudioDashboardUi()
        studioOverlay?.refreshAllUi()
        if pocketLockActive {
            UIScreen.main.brightness = 0.01
        }
        if pendingCount() > 0 {
            kickRetryQueue(delay: 0.3)
        }
    }

    @objc private func handleAppWillResignActive() {
        restoreBrightnessIfNeeded()
    }

    @objc private func handleAppDidEnterBackground() {
        studioOverlay?.stopLiveView()
        restoreBrightnessIfNeeded()
        stopWorker()
    }

    // MARK: - Preferences & URL Helpers

    private func loadPrefs() {
        let ud = UserDefaults.standard
        let savedUrl = ud.string(forKey: Keys.targetUrl) ?? ""
        let vib = ud.object(forKey: Keys.vibrate) as? Bool ?? true
        let saveCard = ud.object(forKey: Keys.saveToCard) as? Bool ?? false
        let pickMode = ud.object(forKey: Keys.pickToSend) as? Bool ?? false
        let keepCopy = ud.object(forKey: Keys.keepStudioCopy) as? Bool ?? false
        stateLock.lock()
        targetUrl = savedUrl
        vibrateOnSend = vib
        saveToCardEnabled = saveCard
        pickToSendMode = pickMode
        keepStudioCopyEnabled = keepCopy
        stateLock.unlock()
    }

    private func savePrefs() {
        stateLock.lock()
        let url = targetUrl
        let vib = vibrateOnSend
        let saveCard = saveToCardEnabled
        let pickMode = pickToSendMode
        let keepCopy = keepStudioCopyEnabled
        stateLock.unlock()
        let ud = UserDefaults.standard
        ud.set(url.trimmingCharacters(in: .whitespacesAndNewlines), forKey: Keys.targetUrl)
        ud.set(vib, forKey: Keys.vibrate)
        ud.set(saveCard, forKey: Keys.saveToCard)
        ud.set(pickMode, forKey: Keys.pickToSend)
        ud.set(keepCopy, forKey: Keys.keepStudioCopy)
    }

    private func currentPickToSend() -> Bool {
        stateLock.lock()
        let v = pickToSendMode
        stateLock.unlock()
        return v
    }

    private func setPickToSend(_ on: Bool) {
        stateLock.lock()
        pickToSendMode = on
        stateLock.unlock()
        savePrefs()
        refreshSendModeUi()
    }

    private func currentSaveToCard() -> Bool {
        stateLock.lock()
        let v = saveToCardEnabled
        stateLock.unlock()
        return v
    }

    private func currentKeepStudioCopy() -> Bool {
        stateLock.lock()
        let v = keepStudioCopyEnabled
        stateLock.unlock()
        return v
    }

    @objc private func keepStudioCopyChanged(_ sender: UISwitch) {
        let on = sender.isOn
        stateLock.lock()
        keepStudioCopyEnabled = on
        stateLock.unlock()
        savePrefs()
    }

    @objc private func saveToCardChanged(_ sender: UISwitch) {
        let on = sender.isOn
        stateLock.lock()
        saveToCardEnabled = on
        stateLock.unlock()
        savePrefs()
        DispatchQueue.global(qos: .userInitiated).async {
            IccCameraHelper.shared.setRovingSaveToCard(on)
            self.wirelessCamera.setSaveToCard(on)
        }
    }

    private func currentPrefs() -> (url: String, vibrate: Bool) {
        stateLock.lock()
        let pair = (targetUrl, vibrateOnSend)
        stateLock.unlock()
        return pair
    }

    private func setTargetUrl(_ value: String) {
        stateLock.lock()
        targetUrl = value.trimmingCharacters(in: .whitespacesAndNewlines)
        stateLock.unlock()
    }

    private func currentTargetUrl() -> String {
        stateLock.lock()
        let u = targetUrl
        stateLock.unlock()
        return u
    }

    private func cleanUrl(_ raw: String) -> String {
        var u = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let rx = try? NSRegularExpression(pattern: "/+(?:photos|photo)/?$", options: [.caseInsensitive]) {
            u = rx.stringByReplacingMatches(in: u, range: NSRange(u.startIndex..., in: u), withTemplate: "")
        }
        while u.hasSuffix("/") { u.removeLast() }
        if !u.isEmpty && !u.lowercased().hasPrefix("http://") && !u.lowercased().hasPrefix("https://") {
            u = "http://\(u)"
        }
        return u
    }

    private func currentVersionName() -> String {
        return (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "1.0.2"
    }

    // MARK: - UI Builder

    private func buildUi() {
        let tapDismiss = UITapGestureRecognizer(target: self, action: #selector(dismissKeyboard))
        tapDismiss.cancelsTouchesInView = false
        view.addGestureRecognizer(tapDismiss)

        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.alwaysBounceVertical = true
        scrollView.keyboardDismissMode = .onDrag
        view.addSubview(scrollView)

        contentStack.axis = .vertical
        contentStack.spacing = 14
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(contentStack)

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            contentStack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 16),
            contentStack.leadingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.leadingAnchor, constant: 18),
            contentStack.trailingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.trailingAnchor, constant: -18),
            contentStack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -32)
        ])

        contentStack.addArrangedSubview(buildTopBar())
        contentStack.addArrangedSubview(buildStudioCard())
        contentStack.addArrangedSubview(buildCameraCard())
        contentStack.addArrangedSubview(buildSendModeCard())
        contentStack.addArrangedSubview(buildLaptopCard())
        contentStack.addArrangedSubview(buildStatsCard())
        contentStack.addArrangedSubview(buildStagedBanner())
        contentStack.addArrangedSubview(buildPendingBanner())
        contentStack.addArrangedSubview(buildActionButtons())
        contentStack.addArrangedSubview(buildGalleryButton())
        contentStack.addArrangedSubview(buildUpdatesCard())

        buildPocketLockOverlay()
        buildGalleryOverlay()
        buildPhotoPreviewOverlay()
        buildDiagOverlay()
        buildUpdatesOverlay()

        studioOverlay = RovingStudioOverlay(wirelessCam: wirelessCamera, printerMgr: printerManager)
        studioOverlay.delegate = self
        studioOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(studioOverlay)
        NSLayoutConstraint.activate([
            studioOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            studioOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            studioOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            studioOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        buildToast()
        refreshSendModeUi()
        refreshStudioDashboardUi()
    }

    private func buildStudioCard() -> UIView {
        let card = makeCardView(bg: UIColor(hex: "#17171F"), radius: 16)
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 9
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)

        let hdr = UILabel()
        hdr.text = "Photoman Studio"
        hdr.font = .boldSystemFont(ofSize: 16.5)
        hdr.textColor = UIColor(hex: "#F4F2F8")

        studioPrinterStatusLabel.text = "Searching for Wi-Fi, Wi-Fi Direct (Epson / SELPHY), AirPrint, Bluetooth & Laptop printers…"
        studioPrinterStatusLabel.font = .systemFont(ofSize: 12)
        studioPrinterStatusLabel.textColor = UIColor(hex: "#9B97A8")
        studioPrinterStatusLabel.numberOfLines = 0

        let openBtn = makeButton(
            title: "Open Studio · Live View, Lightroom Edit & Print",
            bg: UIColor(hex: "#D9462F"),
            fg: .white,
            fontSize: 13.5,
            radius: 12,
            height: 46,
            action: #selector(openStudioTapped)
        )

        let row = UIStackView()
        row.axis = .horizontal
        row.spacing = 8
        row.distribution = .fillEqually
        let camBtn = makeButton(
            title: "Wireless Camera",
            bg: UIColor(hex: "#22222E"),
            fg: UIColor(hex: "#F4F2F8"),
            fontSize: 12.5,
            radius: 10,
            height: 40,
            action: #selector(openWirelessCamSheetTapped)
        )
        let prBtn = makeButton(
            title: "Printers & Auto",
            bg: UIColor(hex: "#163529"),
            fg: UIColor(hex: "#6EE7B7"),
            fontSize: 12.5,
            radius: 10,
            height: 40,
            action: #selector(openAutoPrinterSheetTapped)
        )
        row.addArrangedSubview(camBtn)
        row.addArrangedSubview(prBtn)

        stack.addArrangedSubview(hdr)
        stack.addArrangedSubview(studioPrinterStatusLabel)
        stack.addArrangedSubview(openBtn)
        stack.addArrangedSubview(row)

        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16)
        ])
        return card
    }

    private func refreshStudioDashboardUi() {
        let t = printerManager.activeTarget
        let q = printerManager.pendingQueueCount()
        let autoTxt = printerManager.autoPrintEnabled ? " · Auto-Print ON" : " · Tap-to-Print"
        let qTxt = q > 0 ? " · Queue: \(q)" : ""
        if let pr = t, printerManager.activeMissing() {
            studioPrinterStatusLabel.text = "\(pr.name) is not answering. Check that it is on and connected; it comes back by itself."
            studioPrinterStatusLabel.textColor = UIColor(hex: "#F87171")
        } else if let pr = t, !pr.needsPin {
            studioPrinterStatusLabel.text = "● Connected: \(pr.name) (\(pr.badge()))\(autoTxt)\(qTxt)"
            studioPrinterStatusLabel.textColor = UIColor(hex: "#6EE7B7")
        } else if printerManager.isScanning() {
            studioPrinterStatusLabel.text = "Finding Wi-Fi, Wi-Fi Direct (Epson / SELPHY), AirPrint, Bluetooth & Laptop printers…"
            studioPrinterStatusLabel.textColor = UIColor(hex: "#9B97A8")
        } else {
            studioPrinterStatusLabel.text = "No printer connected — join Epson/SELPHY Wi-Fi Direct, booth Wi-Fi, AirPrint, BLE, or Laptop"
            studioPrinterStatusLabel.textColor = UIColor(hex: "#9B97A8")
        }
    }

    @objc private func openStudioTapped() {
        dismissKeyboard()
        view.bringSubviewToFront(studioOverlay)
        view.bringSubviewToFront(toastLabel)
        studioOverlay.showStudio()
    }

    @objc private func openWirelessCamSheetTapped() {
        dismissKeyboard()
        view.bringSubviewToFront(studioOverlay)
        view.bringSubviewToFront(toastLabel)
        studioOverlay.showCameraSheet()
    }

    @objc private func openAutoPrinterSheetTapped() {
        dismissKeyboard()
        view.bringSubviewToFront(studioOverlay)
        view.bringSubviewToFront(toastLabel)
        studioOverlay.showPrinterSheet()
    }

    private func makeCardView(bg: UIColor = UIColor(hex: "#17171F"), radius: CGFloat = 16) -> UIView {
        let v = UIView()
        v.backgroundColor = bg
        v.layer.cornerRadius = radius
        v.layer.borderWidth = 1
        v.layer.borderColor = UIColor(hex: "#292938").cgColor
        v.layer.masksToBounds = true
        return v
    }

    private func makeButton(
        title: String,
        bg: UIColor,
        fg: UIColor = .white,
        fontSize: CGFloat = 14,
        bold: Bool = true,
        radius: CGFloat = 12,
        height: CGFloat = 46,
        action: Selector
    ) -> UIButton {
        let b = UIButton(type: .system)
        b.setTitle(title, for: .normal)
        b.setTitleColor(fg, for: .normal)
        b.setTitleColor(fg.withAlphaComponent(0.5), for: .disabled)
        b.titleLabel?.font = bold ? .boldSystemFont(ofSize: fontSize) : .systemFont(ofSize: fontSize, weight: .medium)
        b.backgroundColor = bg
        b.layer.cornerRadius = radius
        b.translatesAutoresizingMaskIntoConstraints = false
        b.heightAnchor.constraint(equalToConstant: height).isActive = true
        b.addTarget(self, action: action, for: .touchUpInside)
        return b
    }

    private func buildTopBar() -> UIView {
        let bar = UIStackView()
        bar.axis = .horizontal
        bar.alignment = .center
        bar.spacing = 6

        let titleCol = UIStackView()
        titleCol.axis = .vertical
        titleCol.spacing = 2

        let title = UILabel()
        title.text = "Roving DSLR Bridge"
        title.font = .boldSystemFont(ofSize: 19)
        title.textColor = UIColor(hex: "#F4F2F8")
        title.adjustsFontSizeToFitWidth = true
        title.minimumScaleFactor = 0.8

        let sub = UILabel()
        sub.text = "v\(currentVersionName()) • Photoman Studio + Auto-Print"
        sub.font = .systemFont(ofSize: 12)
        sub.textColor = UIColor(hex: "#9B97A8")
        sub.isUserInteractionEnabled = true
        sub.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(showUpdatesOverlay)))

        titleCol.addArrangedSubview(title)
        titleCol.addArrangedSubview(sub)
        bar.addArrangedSubview(titleCol)

        let queueBtn = makeSmallPillButton(title: "Queue", bg: UIColor(hex: "#192638"), fg: UIColor(hex: "#7DD3FC"), action: #selector(openLaptopQueue))
        let guideBtn = makeSmallPillButton(title: "?", bg: UIColor(hex: "#22222E"), fg: UIColor(hex: "#E2DFEA"), action: #selector(openGuidePdf))
        let diagBtn = makeSmallPillButton(title: "USB", bg: UIColor(hex: "#163529"), fg: UIColor(hex: "#6EE7B7"), action: #selector(showDiagOverlay))
        let updBtn = makeSmallPillButton(title: "✦", bg: UIColor(hex: "#2B2214"), fg: UIColor(hex: "#F59E0B"), action: #selector(showUpdatesOverlay))

        bar.addArrangedSubview(queueBtn)
        bar.addArrangedSubview(guideBtn)
        bar.addArrangedSubview(diagBtn)
        bar.addArrangedSubview(updBtn)

        return bar
    }

    private func makeSmallPillButton(title: String, bg: UIColor, fg: UIColor, action: Selector) -> UIButton {
        let b = UIButton(type: .system)
        b.setTitle(title, for: .normal)
        b.setTitleColor(fg, for: .normal)
        b.titleLabel?.font = .boldSystemFont(ofSize: 12)
        b.backgroundColor = bg
        b.layer.cornerRadius = 12
        b.translatesAutoresizingMaskIntoConstraints = false
        b.heightAnchor.constraint(equalToConstant: 34).isActive = true
        let minW: CGFloat = title.count <= 2 ? 34 : 48
        b.widthAnchor.constraint(greaterThanOrEqualToConstant: minW).isActive = true
        b.contentEdgeInsets = UIEdgeInsets(top: 0, left: 8, bottom: 0, right: 8)
        b.setContentHuggingPriority(.required, for: .horizontal)
        b.setContentCompressionResistancePriority(.required, for: .horizontal)
        b.addTarget(self, action: action, for: .touchUpInside)
        return b
    }

    private func buildCameraCard() -> UIView {
        let card = makeCardView(bg: UIColor(hex: "#17171F"), radius: 16)
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)

        let topRow = UIStackView()
        topRow.axis = .horizontal
        topRow.alignment = .center

        statusPill.text = "● WAITING"
        statusPill.font = .boldSystemFont(ofSize: 11)
        statusPill.textColor = UIColor(hex: "#F87171")
        statusPill.backgroundColor = UIColor(hex: "#381C19")
        statusPill.layer.cornerRadius = 10
        statusPill.layer.masksToBounds = true
        statusPill.setContentHuggingPriority(.required, for: .horizontal)

        let spacer = UIView()
        cameraModeHintLabel.text = "USB-C / Wi-Fi"
        cameraModeHintLabel.font = .systemFont(ofSize: 11, weight: .semibold)
        cameraModeHintLabel.textColor = UIColor(hex: "#9B97A8")

        topRow.addArrangedSubview(statusPill)
        topRow.addArrangedSubview(spacer)
        topRow.addArrangedSubview(cameraModeHintLabel)

        cameraTitleLabel.text = "No Camera Connected"
        cameraTitleLabel.font = .boldSystemFont(ofSize: 16.5)
        cameraTitleLabel.textColor = UIColor(hex: "#F4F2F8")

        cameraSubLabel.text = "Connect wirelessly via Wi-Fi (tap Wireless Camera above) or plug your Canon, Nikon, Sony, or Fujifilm camera in with a USB cable."
        cameraSubLabel.font = .systemFont(ofSize: 12)
        cameraSubLabel.textColor = UIColor(hex: "#9B97A8")
        cameraSubLabel.numberOfLines = 0

        stack.addArrangedSubview(topRow)
        stack.addArrangedSubview(cameraTitleLabel)
        stack.addArrangedSubview(cameraSubLabel)

        let div = UIView()
        div.backgroundColor = UIColor(hex: "#292938")
        div.translatesAutoresizingMaskIntoConstraints = false
        div.heightAnchor.constraint(equalToConstant: 1).isActive = true

        let sdRow = UIStackView()
        sdRow.axis = .horizontal
        sdRow.alignment = .center
        sdRow.spacing = 10

        let sdCol = UIStackView()
        sdCol.axis = .vertical
        sdCol.spacing = 2

        let sdTitle = UILabel()
        sdTitle.text = "Save Backup + RAW on Camera SD Card"
        sdTitle.font = .boldSystemFont(ofSize: 13)
        sdTitle.textColor = UIColor(hex: "#F4F2F8")

        let sdHint = UILabel()
        sdHint.text = "Keeps full RAW (.CR3 / .NEF / .ARW) + JPEG on your camera SD card while sending JPEGs to Laptop."
        sdHint.font = .systemFont(ofSize: 11.5)
        sdHint.textColor = UIColor(hex: "#9B97A8")
        sdHint.numberOfLines = 0

        sdCol.addArrangedSubview(sdTitle)
        sdCol.addArrangedSubview(sdHint)

        saveToCardSwitch.isOn = currentSaveToCard()
        saveToCardSwitch.onTintColor = UIColor(hex: "#D9462F")
        saveToCardSwitch.setContentHuggingPriority(.required, for: .horizontal)
        saveToCardSwitch.setContentCompressionResistancePriority(.required, for: .horizontal)
        saveToCardSwitch.addTarget(self, action: #selector(saveToCardChanged(_:)), for: .valueChanged)

        sdRow.addArrangedSubview(sdCol)
        sdRow.addArrangedSubview(saveToCardSwitch)

        stack.setCustomSpacing(10, after: cameraSubLabel)
        stack.addArrangedSubview(div)
        stack.addArrangedSubview(sdRow)

        let keepRow = UIStackView()
        keepRow.axis = .horizontal
        keepRow.alignment = .center
        keepRow.spacing = 10

        let keepCol = UIStackView()
        keepCol.axis = .vertical
        keepCol.spacing = 2

        let keepTitle = UILabel()
        keepTitle.text = "Keep full-size copy on this phone"
        keepTitle.font = .boldSystemFont(ofSize: 13)
        keepTitle.textColor = UIColor(hex: "#F4F2F8")

        let keepHint = UILabel()
        keepHint.text = "On: shots stay on this phone for the Studio editor and printing here. Off: each photo goes straight to the laptop and no full copy is kept."
        keepHint.font = .systemFont(ofSize: 11.5)
        keepHint.textColor = UIColor(hex: "#9B97A8")
        keepHint.numberOfLines = 0

        keepCol.addArrangedSubview(keepTitle)
        keepCol.addArrangedSubview(keepHint)

        keepCopySwitch.isOn = currentKeepStudioCopy()
        keepCopySwitch.onTintColor = UIColor(hex: "#D9462F")
        keepCopySwitch.setContentHuggingPriority(.required, for: .horizontal)
        keepCopySwitch.setContentCompressionResistancePriority(.required, for: .horizontal)
        keepCopySwitch.addTarget(self, action: #selector(keepStudioCopyChanged(_:)), for: .valueChanged)

        keepRow.addArrangedSubview(keepCol)
        keepRow.addArrangedSubview(keepCopySwitch)

        stack.setCustomSpacing(10, after: sdRow)
        stack.addArrangedSubview(keepRow)

        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16)
        ])
        return card
    }

    private func buildSendModeCard() -> UIView {
        let card = makeCardView(bg: UIColor(hex: "#17171F"), radius: 16)
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)

        let title = UILabel()
        title.text = "Transfer Mode"
        title.font = .boldSystemFont(ofSize: 14)
        title.textColor = UIColor(hex: "#F4F2F8")

        let seg = UIStackView()
        seg.axis = .horizontal
        seg.spacing = 6
        seg.distribution = .fillEqually
        seg.backgroundColor = UIColor(hex: "#0E0E14")
        seg.layer.cornerRadius = 11
        seg.layoutMargins = UIEdgeInsets(top: 4, left: 4, bottom: 4, right: 4)
        seg.isLayoutMarginsRelativeArrangement = true

        sendModeAutoBtn.setTitle("Auto-Send All", for: .normal)
        sendModeAutoBtn.titleLabel?.font = .boldSystemFont(ofSize: 12.5)
        sendModeAutoBtn.layer.cornerRadius = 8
        sendModeAutoBtn.heightAnchor.constraint(equalToConstant: 36).isActive = true
        sendModeAutoBtn.addTarget(self, action: #selector(sendModeAutoTapped), for: .touchUpInside)

        sendModePickBtn.setTitle("Pick to Send", for: .normal)
        sendModePickBtn.titleLabel?.font = .boldSystemFont(ofSize: 12.5)
        sendModePickBtn.layer.cornerRadius = 8
        sendModePickBtn.heightAnchor.constraint(equalToConstant: 36).isActive = true
        sendModePickBtn.addTarget(self, action: #selector(sendModePickTapped), for: .touchUpInside)

        seg.addArrangedSubview(sendModeAutoBtn)
        seg.addArrangedSubview(sendModePickBtn)

        sendModeHintLabel.font = .systemFont(ofSize: 11.5)
        sendModeHintLabel.textColor = UIColor(hex: "#9B97A8")
        sendModeHintLabel.numberOfLines = 0

        stack.addArrangedSubview(title)
        stack.addArrangedSubview(seg)
        stack.addArrangedSubview(sendModeHintLabel)

        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14)
        ])
        return card
    }

    private func refreshSendModeUi() {
        let pick = currentPickToSend()
        sendModeAutoBtn.backgroundColor = UIColor(hex: pick ? "#0E0E14" : "#2EA66B")
        sendModeAutoBtn.setTitleColor(pick ? UIColor(hex: "#9B97A8") : .white, for: .normal)
        sendModePickBtn.backgroundColor = UIColor(hex: pick ? "#4F46E5" : "#0E0E14")
        sendModePickBtn.setTitleColor(pick ? .white : UIColor(hex: "#9B97A8"), for: .normal)
        sendModeHintLabel.text = pick
            ? "New shots hold on your phone so you can review, edit in Lightroom mode, and send only your picks."
            : "Every shutter click beams automatically to your Laptop Photographer Desk."
    }

    @objc private func sendModeAutoTapped() {
        setPickToSend(false)
        showToast("Auto-Send All enabled")
    }

    @objc private func sendModePickTapped() {
        setPickToSend(true)
        showToast("Pick-to-Send enabled — review shots before sending")
    }

    private func buildLaptopCard() -> UIView {
        let card = makeCardView(bg: UIColor(hex: "#17171F"), radius: 16)
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)

        let title = UILabel()
        title.text = "Base Station Connection"
        title.font = .boldSystemFont(ofSize: 14.5)
        title.textColor = UIColor(hex: "#F4F2F8")

        let hint = UILabel()
        hint.text = "Scan the Photographer Desk QR on your laptop to connect in 1 second:"
        hint.font = .systemFont(ofSize: 12)
        hint.textColor = UIColor(hex: "#9B97A8")
        hint.numberOfLines = 0

        let scanBtn = makeButton(
            title: "Scan QR Code on Laptop",
            bg: UIColor(hex: "#D9462F"),
            fg: .white,
            fontSize: 14,
            radius: 12,
            height: 46,
            action: #selector(startQrScanner)
        )

        let divider = UILabel()
        divider.text = "— or enter laptop address manually —"
        divider.font = .systemFont(ofSize: 11)
        divider.textColor = UIColor(hex: "#716D7F")
        divider.textAlignment = .center

        laptopInput.attributedPlaceholder = NSAttributedString(
            string: "http://192.168.1.100:49152/send/...",
            attributes: [.foregroundColor: UIColor(hex: "#716D7F")]
        )
        laptopInput.text = currentTargetUrl()
        laptopInput.font = .systemFont(ofSize: 13.5)
        laptopInput.textColor = UIColor(hex: "#F4F2F8")
        laptopInput.backgroundColor = UIColor(hex: "#22222E")
        laptopInput.layer.cornerRadius = 10
        laptopInput.layer.borderWidth = 1
        laptopInput.layer.borderColor = UIColor(hex: "#2F2F40").cgColor
        laptopInput.keyboardType = .URL
        laptopInput.autocapitalizationType = .none
        laptopInput.autocorrectionType = .no
        laptopInput.returnKeyType = .go
        laptopInput.clearButtonMode = .whileEditing
        laptopInput.delegate = self
        laptopInput.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 1))
        laptopInput.leftViewMode = .always
        laptopInput.translatesAutoresizingMaskIntoConstraints = false
        laptopInput.heightAnchor.constraint(equalToConstant: 42).isActive = true

        let btnRow = UIStackView()
        btnRow.axis = .horizontal
        btnRow.spacing = 8

        let saveBtn = makeButton(
            title: "Save & Test",
            bg: UIColor(hex: "#2B2B3A"),
            fg: .white,
            fontSize: 13,
            radius: 10,
            height: 40,
            action: #selector(testConnectionTapped)
        )

        let pasteBtn = makeButton(
            title: "Paste",
            bg: UIColor(hex: "#22222E"),
            fg: UIColor(hex: "#E2DFEA"),
            fontSize: 13,
            radius: 10,
            height: 40,
            action: #selector(pasteFromClipboard)
        )
        pasteBtn.widthAnchor.constraint(equalToConstant: 86).isActive = true

        btnRow.addArrangedSubview(saveBtn)
        btnRow.addArrangedSubview(pasteBtn)

        connectionStatusLabel.text = currentTargetUrl().isEmpty ? "No laptop URL set" : "Target configured"
        connectionStatusLabel.font = .systemFont(ofSize: 12)
        connectionStatusLabel.textColor = UIColor(hex: "#9B97A8")
        connectionStatusLabel.numberOfLines = 0

        stack.addArrangedSubview(title)
        stack.addArrangedSubview(hint)
        stack.addArrangedSubview(scanBtn)
        stack.addArrangedSubview(divider)
        stack.addArrangedSubview(laptopInput)
        stack.addArrangedSubview(btnRow)
        stack.addArrangedSubview(connectionStatusLabel)

        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16)
        ])
        return card
    }

    private func buildStatsCard() -> UIView {
        let card = makeCardView(bg: UIColor(hex: "#17171F"), radius: 16)
        card.isUserInteractionEnabled = true
        card.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(showGalleryOverlay)))

        let row = UIStackView()
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 14
        row.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(row)

        thumbnailView.backgroundColor = UIColor(hex: "#22222E")
        thumbnailView.contentMode = .scaleAspectFill
        thumbnailView.layer.cornerRadius = 10
        thumbnailView.layer.masksToBounds = true
        thumbnailView.translatesAutoresizingMaskIntoConstraints = false
        thumbnailView.widthAnchor.constraint(equalToConstant: 68).isActive = true
        thumbnailView.heightAnchor.constraint(equalToConstant: 68).isActive = true

        let col = UIStackView()
        col.axis = .vertical
        col.spacing = 3

        statsCountLabel.text = "0 Photos Sent"
        statsCountLabel.font = .boldSystemFont(ofSize: 17.5)
        statsCountLabel.textColor = UIColor(hex: "#2EA66B")

        lastSentLabel.text = "Waiting for first shutter click…"
        lastSentLabel.font = .systemFont(ofSize: 12)
        lastSentLabel.textColor = UIColor(hex: "#9B97A8")
        lastSentLabel.numberOfLines = 2

        let tapHint = UILabel()
        tapHint.text = "Tap to browse, pick & Lightroom-edit ➔"
        tapHint.font = .boldSystemFont(ofSize: 11.5)
        tapHint.textColor = UIColor(hex: "#7DD3FC")

        col.addArrangedSubview(statsCountLabel)
        col.addArrangedSubview(lastSentLabel)
        col.addArrangedSubview(tapHint)

        row.addArrangedSubview(thumbnailView)
        row.addArrangedSubview(col)

        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
            row.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            row.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            row.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14)
        ])
        return card
    }

    private func buildStagedBanner() -> UIView {
        stagedBanner.backgroundColor = UIColor(hex: "#1E1B36")
        stagedBanner.layer.cornerRadius = 14
        stagedBanner.layer.borderWidth = 1
        stagedBanner.layer.borderColor = UIColor(hex: "#4F46E5").withAlphaComponent(0.6).cgColor
        stagedBanner.isHidden = true

        let row = UIStackView()
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 8
        row.translatesAutoresizingMaskIntoConstraints = false
        stagedBanner.addSubview(row)

        stagedBannerLabel.text = "0 shot(s) waiting to pick"
        stagedBannerLabel.font = .boldSystemFont(ofSize: 12)
        stagedBannerLabel.textColor = UIColor(hex: "#E0E7FF")
        stagedBannerLabel.numberOfLines = 2

        let reviewBtn = makeButton(
            title: "Review",
            bg: UIColor(hex: "#4F46E5"),
            fg: .white,
            fontSize: 12,
            radius: 10,
            height: 34,
            action: #selector(openStagedReview)
        )
        reviewBtn.contentEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10)
        reviewBtn.setContentHuggingPriority(.required, for: .horizontal)
        reviewBtn.setContentCompressionResistancePriority(.required, for: .horizontal)

        let sendAllBtn = makeButton(
            title: "Send All",
            bg: UIColor(hex: "#2EA66B"),
            fg: .white,
            fontSize: 12,
            radius: 10,
            height: 34,
            action: #selector(sendAllStagedTapped)
        )
        sendAllBtn.contentEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10)
        sendAllBtn.setContentHuggingPriority(.required, for: .horizontal)
        sendAllBtn.setContentCompressionResistancePriority(.required, for: .horizontal)

        row.addArrangedSubview(stagedBannerLabel)
        row.addArrangedSubview(reviewBtn)
        row.addArrangedSubview(sendAllBtn)

        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: stagedBanner.topAnchor, constant: 10),
            row.leadingAnchor.constraint(equalTo: stagedBanner.leadingAnchor, constant: 14),
            row.trailingAnchor.constraint(equalTo: stagedBanner.trailingAnchor, constant: -14),
            row.bottomAnchor.constraint(equalTo: stagedBanner.bottomAnchor, constant: -10)
        ])
        return stagedBanner
    }

    private func buildPendingBanner() -> UIView {
        pendingBanner.backgroundColor = UIColor(hex: "#2B2012")
        pendingBanner.layer.cornerRadius = 14
        pendingBanner.layer.borderWidth = 1
        pendingBanner.layer.borderColor = UIColor(hex: "#D97706").withAlphaComponent(0.55).cgColor
        pendingBanner.isHidden = true

        let row = UIStackView()
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 10
        row.translatesAutoresizingMaskIntoConstraints = false
        pendingBanner.addSubview(row)

        pendingBannerLabel.text = "0 queued — auto-uploads when Wi-Fi returns"
        pendingBannerLabel.font = .boldSystemFont(ofSize: 12)
        pendingBannerLabel.textColor = UIColor(hex: "#FCD34D")
        pendingBannerLabel.numberOfLines = 0

        let retryBtn = makeButton(
            title: "Retry Now",
            bg: UIColor(hex: "#D97706"),
            fg: .white,
            fontSize: 12,
            radius: 10,
            height: 34,
            action: #selector(retryPendingNow)
        )
        retryBtn.contentEdgeInsets = UIEdgeInsets(top: 0, left: 12, bottom: 0, right: 12)
        retryBtn.setContentHuggingPriority(.required, for: .horizontal)
        retryBtn.setContentCompressionResistancePriority(.required, for: .horizontal)

        row.addArrangedSubview(pendingBannerLabel)
        row.addArrangedSubview(retryBtn)

        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: pendingBanner.topAnchor, constant: 10),
            row.leadingAnchor.constraint(equalTo: pendingBanner.leadingAnchor, constant: 14),
            row.trailingAnchor.constraint(equalTo: pendingBanner.trailingAnchor, constant: -14),
            row.bottomAnchor.constraint(equalTo: pendingBanner.bottomAnchor, constant: -10)
        ])
        return pendingBanner
    }

    private func buildActionButtons() -> UIView {
        let row = UIStackView()
        row.axis = .horizontal
        row.spacing = 10
        row.distribution = .fillEqually

        triggerButton.setTitle("Test Shutter", for: .normal)
        triggerButton.setTitleColor(.white, for: .normal)
        triggerButton.setTitleColor(UIColor.white.withAlphaComponent(0.45), for: .disabled)
        triggerButton.titleLabel?.font = .boldSystemFont(ofSize: 14)
        triggerButton.backgroundColor = UIColor(hex: "#1B7358")
        triggerButton.layer.cornerRadius = 12
        triggerButton.isEnabled = false
        triggerButton.translatesAutoresizingMaskIntoConstraints = false
        triggerButton.heightAnchor.constraint(equalToConstant: 46).isActive = true
        triggerButton.addTarget(self, action: #selector(testShutterTrigger), for: .touchUpInside)

        let pocketBtn = makeButton(
            title: "Pocket Mode",
            bg: UIColor(hex: "#22222E"),
            fg: UIColor(hex: "#E2DFEA"),
            fontSize: 14,
            radius: 12,
            height: 46,
            action: #selector(showPocketLock)
        )

        row.addArrangedSubview(triggerButton)
        row.addArrangedSubview(pocketBtn)
        return row
    }

    private func buildGalleryButton() -> UIView {
        return makeButton(
            title: "Session Gallery & Quick Edit",
            bg: UIColor(hex: "#22222E"),
            fg: UIColor(hex: "#F4F2F8"),
            fontSize: 14,
            radius: 12,
            height: 46,
            action: #selector(showGalleryOverlay)
        )
    }

    private func buildUpdatesCard() -> UIView {
        let card = makeCardView(bg: UIColor(hex: "#17171F"), radius: 14)
        card.isUserInteractionEnabled = true
        card.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(showUpdatesOverlay)))

        let row = UIStackView()
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 10
        row.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(row)

        let col = UIStackView()
        col.axis = .vertical
        col.spacing = 2

        let t = UILabel()
        t.text = "Version v\(currentVersionName()) • What's New"
        t.font = .boldSystemFont(ofSize: 13)
        t.textColor = UIColor(hex: "#F4F2F8")

        let s = UILabel()
        s.text = "Check online updates & release changelog"
        s.font = .systemFont(ofSize: 11.5)
        s.textColor = UIColor(hex: "#9B97A8")

        col.addArrangedSubview(t)
        col.addArrangedSubview(s)

        let btn = makeSmallPillButton(title: "Updates ➔", bg: UIColor(hex: "#192638"), fg: UIColor(hex: "#7DD3FC"), action: #selector(showUpdatesOverlay))

        row.addArrangedSubview(col)
        row.addArrangedSubview(btn)

        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),
            row.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            row.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            row.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12)
        ])
        return card
    }

    // MARK: - Pocket Lock Overlay (OLED Black, Foreground USB Keep-Alive)

    private func buildPocketLockOverlay() {
        pocketLockOverlay.backgroundColor = .black
        pocketLockOverlay.isHidden = true
        pocketLockOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(pocketLockOverlay)

        let col = UIStackView()
        col.axis = .vertical
        col.alignment = .center
        col.spacing = 10
        col.translatesAutoresizingMaskIntoConstraints = false
        pocketLockOverlay.addSubview(col)

        let icon = UILabel()
        icon.text = "🔒"
        icon.font = .systemFont(ofSize: 48)

        let title = UILabel()
        title.text = "Pocket Lock Active"
        title.font = .boldSystemFont(ofSize: 20)
        title.textColor = .white

        let sub = UILabel()
        sub.text = "Shutter is LIVE. Clicks beam to laptop\n(or queue safely if Wi-Fi drops).\n\nKeep screen open — do NOT press the iPhone side lock button (iOS pauses USB if locked)."
        sub.font = .systemFont(ofSize: 13)
        sub.textColor = UIColor(hex: "#9A958F")
        sub.textAlignment = .center
        sub.numberOfLines = 0

        pocketStatsLabel.text = "Sent: 0"
        pocketStatsLabel.font = .boldSystemFont(ofSize: 13)
        pocketStatsLabel.textColor = UIColor(hex: "#C4BEB9")

        pocketUnlockBtn.setTitle("Tap 3 times to Unlock", for: .normal)
        pocketUnlockBtn.setTitleColor(.white, for: .normal)
        pocketUnlockBtn.titleLabel?.font = .boldSystemFont(ofSize: 14)
        pocketUnlockBtn.backgroundColor = UIColor(hex: "#252329")
        pocketUnlockBtn.layer.cornerRadius = 12
        pocketUnlockBtn.translatesAutoresizingMaskIntoConstraints = false
        pocketUnlockBtn.widthAnchor.constraint(equalToConstant: 230).isActive = true
        pocketUnlockBtn.heightAnchor.constraint(equalToConstant: 48).isActive = true
        pocketUnlockBtn.addTarget(self, action: #selector(pocketUnlockTapped), for: .touchUpInside)

        col.addArrangedSubview(icon)
        col.addArrangedSubview(title)
        col.addArrangedSubview(sub)
        col.addArrangedSubview(pocketStatsLabel)
        col.setCustomSpacing(28, after: pocketStatsLabel)
        col.addArrangedSubview(pocketUnlockBtn)

        NSLayoutConstraint.activate([
            pocketLockOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            pocketLockOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            pocketLockOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            pocketLockOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            col.centerXAnchor.constraint(equalTo: pocketLockOverlay.centerXAnchor),
            col.centerYAnchor.constraint(equalTo: pocketLockOverlay.centerYAnchor),
            col.leadingAnchor.constraint(greaterThanOrEqualTo: pocketLockOverlay.leadingAnchor, constant: 28),
            col.trailingAnchor.constraint(lessThanOrEqualTo: pocketLockOverlay.trailingAnchor, constant: -28)
        ])
    }

    @objc private func showPocketLock() {
        dismissKeyboard()
        pocketLockActive = true
        pocketTapCount = 0
        pocketUnlockBtn.setTitle("Tap 3 times to Unlock", for: .normal)
        pocketLockOverlay.isHidden = false
        view.bringSubviewToFront(pocketLockOverlay)
        view.bringSubviewToFront(toastLabel)
        if savedBrightness == nil {
            savedBrightness = UIScreen.main.brightness
        }
        UIScreen.main.brightness = 0.01
        UIApplication.shared.isIdleTimerDisabled = true
        setNeedsStatusBarAppearanceUpdate()
        refreshQueueUi()
        showToast("Pocket Lock ON. Keep screen open — shutter is live!")
    }

    private func hidePocketLock() {
        pocketLockActive = false
        pocketTapCount = 0
        pocketResetWorkItem?.cancel()
        pocketLockOverlay.isHidden = true
        restoreBrightnessIfNeeded()
        setNeedsStatusBarAppearanceUpdate()
    }

    private func restoreBrightnessIfNeeded() {
        if let prev = savedBrightness {
            UIScreen.main.brightness = prev
            savedBrightness = nil
        }
    }

    @objc private func pocketUnlockTapped() {
        pocketResetWorkItem?.cancel()
        pocketTapCount += 1
        if pocketTapCount >= 3 {
            hidePocketLock()
        } else {
            pocketUnlockBtn.setTitle("Tap \(3 - pocketTapCount) more times…", for: .normal)
            let work = DispatchWorkItem { [weak self] in
                guard let self = self, self.pocketLockActive else { return }
                self.pocketTapCount = 0
                self.pocketUnlockBtn.setTitle("Tap 3 times to Unlock", for: .normal)
            }
            pocketResetWorkItem = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.0, execute: work)
        }
    }

    // MARK: - Session Gallery Overlay

    private func buildGalleryOverlay() {
        galleryOverlay.backgroundColor = UIColor(hex: "#0E0E13")
        galleryOverlay.isHidden = true
        galleryOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(galleryOverlay)

        let topBar = UIStackView()
        topBar.axis = .horizontal
        topBar.alignment = .center
        topBar.spacing = 6
        topBar.translatesAutoresizingMaskIntoConstraints = false

        galleryTitleLabel.text = "Session Photos (0)"
        galleryTitleLabel.font = .boldSystemFont(ofSize: 16.5)
        galleryTitleLabel.textColor = UIColor(hex: "#F4F2F8")
        galleryTitleLabel.adjustsFontSizeToFitWidth = true
        galleryTitleLabel.minimumScaleFactor = 0.75

        gallerySelectBtn.setTitle("Select", for: .normal)
        gallerySelectBtn.setTitleColor(UIColor(hex: "#E2DFEA"), for: .normal)
        gallerySelectBtn.titleLabel?.font = .boldSystemFont(ofSize: 12)
        gallerySelectBtn.backgroundColor = UIColor(hex: "#22222E")
        gallerySelectBtn.layer.cornerRadius = 12
        gallerySelectBtn.contentEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10)
        gallerySelectBtn.setContentHuggingPriority(.required, for: .horizontal)
        gallerySelectBtn.setContentCompressionResistancePriority(.required, for: .horizontal)
        gallerySelectBtn.translatesAutoresizingMaskIntoConstraints = false
        gallerySelectBtn.heightAnchor.constraint(equalToConstant: 34).isActive = true
        gallerySelectBtn.addTarget(self, action: #selector(toggleGallerySelectMode), for: .touchUpInside)

        galleryRetryBtn.setTitle("Retry (0)", for: .normal)
        galleryRetryBtn.setTitleColor(.white, for: .normal)
        galleryRetryBtn.titleLabel?.font = .boldSystemFont(ofSize: 11.5)
        galleryRetryBtn.backgroundColor = UIColor(hex: "#D97706")
        galleryRetryBtn.layer.cornerRadius = 12
        galleryRetryBtn.contentEdgeInsets = UIEdgeInsets(top: 0, left: 10, bottom: 0, right: 10)
        galleryRetryBtn.isHidden = true
        galleryRetryBtn.setContentHuggingPriority(.required, for: .horizontal)
        galleryRetryBtn.setContentCompressionResistancePriority(.required, for: .horizontal)
        galleryRetryBtn.translatesAutoresizingMaskIntoConstraints = false
        galleryRetryBtn.heightAnchor.constraint(equalToConstant: 34).isActive = true
        galleryRetryBtn.addTarget(self, action: #selector(retryPendingNow), for: .touchUpInside)

        let laptopQBtn = makeSmallPillButton(title: "Queue", bg: UIColor(hex: "#192638"), fg: UIColor(hex: "#7DD3FC"), action: #selector(openLaptopQueue))
        let clearBtn = makeSmallPillButton(title: "🗑", bg: UIColor(hex: "#22222E"), fg: UIColor(hex: "#D4D1DC"), action: #selector(clearSessionGallery))
        let closeBtn = makeSmallPillButton(title: "✕", bg: UIColor(hex: "#22222E"), fg: UIColor(hex: "#E2DFEA"), action: #selector(hideGalleryOverlay))

        topBar.addArrangedSubview(galleryTitleLabel)
        topBar.addArrangedSubview(gallerySelectBtn)
        topBar.addArrangedSubview(galleryRetryBtn)
        topBar.addArrangedSubview(laptopQBtn)
        topBar.addArrangedSubview(clearBtn)
        topBar.addArrangedSubview(closeBtn)

        // Filter segmented row: All | To Pick | Sent
        let filterBar = UIStackView()
        filterBar.axis = .horizontal
        filterBar.spacing = 6
        filterBar.distribution = .fillEqually
        filterBar.backgroundColor = UIColor(hex: "#17171F")
        filterBar.layer.cornerRadius = 11
        filterBar.layoutMargins = UIEdgeInsets(top: 4, left: 4, bottom: 4, right: 4)
        filterBar.isLayoutMarginsRelativeArrangement = true
        filterBar.translatesAutoresizingMaskIntoConstraints = false

        func cfgFilter(_ b: UIButton, title: String, tag: Int) {
            b.tag = tag
            b.setTitle(title, for: .normal)
            b.titleLabel?.font = .boldSystemFont(ofSize: 12)
            b.layer.cornerRadius = 8
            b.heightAnchor.constraint(equalToConstant: 32).isActive = true
            b.addTarget(self, action: #selector(galleryFilterTapped(_:)), for: .touchUpInside)
        }
        cfgFilter(galleryFilterAllBtn, title: "All (0)", tag: 0)
        cfgFilter(galleryFilterPickBtn, title: "To Pick (0)", tag: 1)
        cfgFilter(galleryFilterSentBtn, title: "Sent (0)", tag: 2)
        filterBar.addArrangedSubview(galleryFilterAllBtn)
        filterBar.addArrangedSubview(galleryFilterPickBtn)
        filterBar.addArrangedSubview(galleryFilterSentBtn)

        let subHint = UILabel()
        subHint.text = "Tap any photo to preview · Tap ✎ on a thumbnail for instant Lightroom edit."
        subHint.font = .systemFont(ofSize: 11.5)
        subHint.textColor = UIColor(hex: "#9B97A8")
        subHint.numberOfLines = 0
        subHint.translatesAutoresizingMaskIntoConstraints = false

        galleryEmptyLabel.text = "No photos in this view yet.\n\nConnect your camera and shoot — photos appear here with quick Lightroom editing and Pick-to-Send."
        galleryEmptyLabel.font = .systemFont(ofSize: 13.5)
        galleryEmptyLabel.textColor = UIColor(hex: "#9B97A8")
        galleryEmptyLabel.textAlignment = .center
        galleryEmptyLabel.numberOfLines = 0
        galleryEmptyLabel.translatesAutoresizingMaskIntoConstraints = false

        let layout = UICollectionViewFlowLayout()
        layout.minimumInteritemSpacing = 8
        layout.minimumLineSpacing = 8
        galleryCollectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
        galleryCollectionView.backgroundColor = .clear
        galleryCollectionView.dataSource = self
        galleryCollectionView.delegate = self
        galleryCollectionView.register(PhotoGridCell.self, forCellWithReuseIdentifier: PhotoGridCell.reuseId)
        galleryCollectionView.isHidden = true
        galleryCollectionView.translatesAutoresizingMaskIntoConstraints = false

        // Sticky Batch Action Bar (visible in multi-select mode)
        galleryBatchBar.axis = .horizontal
        galleryBatchBar.spacing = 8
        galleryBatchBar.distribution = .fillEqually
        galleryBatchBar.backgroundColor = UIColor(hex: "#17171F")
        galleryBatchBar.layer.cornerRadius = 14
        galleryBatchBar.layer.borderWidth = 1
        galleryBatchBar.layer.borderColor = UIColor(hex: "#292938").cgColor
        galleryBatchBar.layoutMargins = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
        galleryBatchBar.isLayoutMarginsRelativeArrangement = true
        galleryBatchBar.isHidden = true
        galleryBatchBar.translatesAutoresizingMaskIntoConstraints = false

        let selAllBtn = makeButton(title: "Select All", bg: UIColor(hex: "#22222E"), fg: .white, fontSize: 12.5, radius: 10, height: 40, action: #selector(gallerySelectAllTapped))
        galleryBatchSendBtn.setTitle("Send (0)", for: .normal)
        galleryBatchSendBtn.setTitleColor(.white, for: .normal)
        galleryBatchSendBtn.titleLabel?.font = .boldSystemFont(ofSize: 12.5)
        galleryBatchSendBtn.backgroundColor = UIColor(hex: "#2EA66B")
        galleryBatchSendBtn.layer.cornerRadius = 10
        galleryBatchSendBtn.heightAnchor.constraint(equalToConstant: 40).isActive = true
        galleryBatchSendBtn.addTarget(self, action: #selector(gallerySendSelectedTapped), for: .touchUpInside)

        galleryBatchDiscardBtn.setTitle("Discard (0)", for: .normal)
        galleryBatchDiscardBtn.setTitleColor(.white, for: .normal)
        galleryBatchDiscardBtn.titleLabel?.font = .boldSystemFont(ofSize: 12.5)
        galleryBatchDiscardBtn.backgroundColor = UIColor(hex: "#7F1D1D")
        galleryBatchDiscardBtn.layer.cornerRadius = 10
        galleryBatchDiscardBtn.heightAnchor.constraint(equalToConstant: 40).isActive = true
        galleryBatchDiscardBtn.addTarget(self, action: #selector(galleryDiscardSelectedTapped), for: .touchUpInside)

        galleryBatchBar.addArrangedSubview(selAllBtn)
        galleryBatchBar.addArrangedSubview(galleryBatchSendBtn)
        galleryBatchBar.addArrangedSubview(galleryBatchDiscardBtn)

        galleryOverlay.addSubview(topBar)
        galleryOverlay.addSubview(filterBar)
        galleryOverlay.addSubview(subHint)
        galleryOverlay.addSubview(galleryEmptyLabel)
        galleryOverlay.addSubview(galleryCollectionView)
        galleryOverlay.addSubview(galleryBatchBar)

        NSLayoutConstraint.activate([
            galleryOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            galleryOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            galleryOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            galleryOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            topBar.topAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.topAnchor, constant: 12),
            topBar.leadingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            topBar.trailingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -14),

            filterBar.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 10),
            filterBar.leadingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            filterBar.trailingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -14),

            subHint.topAnchor.constraint(equalTo: filterBar.bottomAnchor, constant: 6),
            subHint.leadingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            subHint.trailingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -14),

            galleryEmptyLabel.centerYAnchor.constraint(equalTo: galleryOverlay.centerYAnchor),
            galleryEmptyLabel.leadingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 32),
            galleryEmptyLabel.trailingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -32),

            galleryCollectionView.topAnchor.constraint(equalTo: subHint.bottomAnchor, constant: 10),
            galleryCollectionView.leadingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            galleryCollectionView.trailingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -14),
            galleryCollectionView.bottomAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.bottomAnchor, constant: -12),

            galleryBatchBar.leadingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            galleryBatchBar.trailingAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -14),
            galleryBatchBar.bottomAnchor.constraint(equalTo: galleryOverlay.safeAreaLayoutGuide.bottomAnchor, constant: -10)
        ])
    }

    @objc private func showGalleryOverlay() {
        gallerySelectMode = false
        selectedPhotoKeys.removeAll()
        notifyGalleryChanged()
        galleryOverlay.isHidden = false
        view.bringSubviewToFront(galleryOverlay)
        view.bringSubviewToFront(photoPreviewOverlay)
        view.bringSubviewToFront(toastLabel)
    }

    @objc private func openStagedReview() {
        galleryFilter = 1
        showGalleryOverlay()
    }

    @objc private func hideGalleryOverlay() {
        gallerySelectMode = false
        selectedPhotoKeys.removeAll()
        galleryOverlay.isHidden = true
    }

    @objc private func galleryFilterTapped(_ sender: UIButton) {
        galleryFilter = sender.tag
        selectedPhotoKeys.removeAll()
        notifyGalleryChanged()
    }

    @objc private func toggleGallerySelectMode() {
        gallerySelectMode.toggle()
        selectedPhotoKeys.removeAll()
        notifyGalleryChanged()
    }

    @objc private func gallerySelectAllTapped() {
        let items = filteredGalleryPhotos()
        if selectedPhotoKeys.count == items.count {
            selectedPhotoKeys.removeAll()
        } else {
            for p in items { selectedPhotoKeys.insert(p.uniqueKey) }
        }
        notifyGalleryChanged()
    }

    // MARK: - Fullscreen Photo Preview Overlay

    private func buildPhotoPreviewOverlay() {
        photoPreviewOverlay.backgroundColor = UIColor.black.withAlphaComponent(0.92)
        photoPreviewOverlay.isHidden = true
        photoPreviewOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(photoPreviewOverlay)

        let card = makeCardView(bg: UIColor(hex: "#17171F"), radius: 16)
        card.translatesAutoresizingMaskIntoConstraints = false
        photoPreviewOverlay.addSubview(card)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)

        let head = UIStackView()
        head.axis = .horizontal
        head.alignment = .center
        head.spacing = 6

        let infoCol = UIStackView()
        infoCol.axis = .vertical
        infoCol.spacing = 2

        previewInfoLabel.text = "Photo Preview"
        previewInfoLabel.font = .boldSystemFont(ofSize: 14)
        previewInfoLabel.textColor = UIColor(hex: "#F4F2F8")

        previewStatusLabel.text = "● Sent to Laptop Base Station"
        previewStatusLabel.font = .systemFont(ofSize: 11.5, weight: .semibold)
        previewStatusLabel.textColor = UIColor(hex: "#2EA66B")

        infoCol.addArrangedSubview(previewInfoLabel)
        infoCol.addArrangedSubview(previewStatusLabel)

        previewPrevBtn.setTitle("◀", for: .normal)
        previewPrevBtn.setTitleColor(.white, for: .normal)
        previewPrevBtn.titleLabel?.font = .boldSystemFont(ofSize: 13)
        previewPrevBtn.backgroundColor = UIColor(hex: "#22222E")
        previewPrevBtn.layer.cornerRadius = 12
        previewPrevBtn.translatesAutoresizingMaskIntoConstraints = false
        previewPrevBtn.widthAnchor.constraint(equalToConstant: 34).isActive = true
        previewPrevBtn.heightAnchor.constraint(equalToConstant: 34).isActive = true
        previewPrevBtn.addTarget(self, action: #selector(previewPrevTapped), for: .touchUpInside)

        previewNextBtn.setTitle("▶", for: .normal)
        previewNextBtn.setTitleColor(.white, for: .normal)
        previewNextBtn.titleLabel?.font = .boldSystemFont(ofSize: 13)
        previewNextBtn.backgroundColor = UIColor(hex: "#22222E")
        previewNextBtn.layer.cornerRadius = 12
        previewNextBtn.translatesAutoresizingMaskIntoConstraints = false
        previewNextBtn.widthAnchor.constraint(equalToConstant: 34).isActive = true
        previewNextBtn.heightAnchor.constraint(equalToConstant: 34).isActive = true
        previewNextBtn.addTarget(self, action: #selector(previewNextTapped), for: .touchUpInside)

        let closeBtn = makeSmallPillButton(title: "✕", bg: UIColor(hex: "#22222E"), fg: .white, action: #selector(hidePhotoPreview))

        head.addArrangedSubview(infoCol)
        head.addArrangedSubview(previewPrevBtn)
        head.addArrangedSubview(previewNextBtn)
        head.addArrangedSubview(closeBtn)

        previewImageView.contentMode = .scaleAspectFit
        previewImageView.backgroundColor = UIColor(hex: "#09090D")
        previewImageView.layer.cornerRadius = 10
        previewImageView.layer.masksToBounds = true
        previewImageView.translatesAutoresizingMaskIntoConstraints = false
        previewImageView.heightAnchor.constraint(equalToConstant: 340).isActive = true

        let btnRow = UIStackView()
        btnRow.axis = .horizontal
        btnRow.spacing = 8
        btnRow.distribution = .fillEqually

        previewEditBtn.setTitle("✎ Edit", for: .normal)
        previewEditBtn.setTitleColor(.white, for: .normal)
        previewEditBtn.titleLabel?.font = .boldSystemFont(ofSize: 13)
        previewEditBtn.backgroundColor = UIColor(hex: "#D9462F")
        previewEditBtn.layer.cornerRadius = 10
        previewEditBtn.heightAnchor.constraint(equalToConstant: 42).isActive = true
        previewEditBtn.addTarget(self, action: #selector(previewEditTapped), for: .touchUpInside)

        previewSendStagedBtn.setTitle("Send", for: .normal)
        previewSendStagedBtn.setTitleColor(.white, for: .normal)
        previewSendStagedBtn.titleLabel?.font = .boldSystemFont(ofSize: 13)
        previewSendStagedBtn.backgroundColor = UIColor(hex: "#2EA66B")
        previewSendStagedBtn.layer.cornerRadius = 10
        previewSendStagedBtn.isHidden = true
        previewSendStagedBtn.heightAnchor.constraint(equalToConstant: 42).isActive = true
        previewSendStagedBtn.addTarget(self, action: #selector(previewSendStagedTapped), for: .touchUpInside)

        previewDiscardStagedBtn.setTitle("Discard", for: .normal)
        previewDiscardStagedBtn.setTitleColor(.white, for: .normal)
        previewDiscardStagedBtn.titleLabel?.font = .boldSystemFont(ofSize: 13)
        previewDiscardStagedBtn.backgroundColor = UIColor(hex: "#7F1D1D")
        previewDiscardStagedBtn.layer.cornerRadius = 10
        previewDiscardStagedBtn.isHidden = true
        previewDiscardStagedBtn.heightAnchor.constraint(equalToConstant: 42).isActive = true
        previewDiscardStagedBtn.addTarget(self, action: #selector(previewDiscardStagedTapped), for: .touchUpInside)

        previewRetryBtn.setTitle("Send Now", for: .normal)
        previewRetryBtn.setTitleColor(.white, for: .normal)
        previewRetryBtn.titleLabel?.font = .boldSystemFont(ofSize: 13)
        previewRetryBtn.backgroundColor = UIColor(hex: "#D97706")
        previewRetryBtn.layer.cornerRadius = 10
        previewRetryBtn.isHidden = true
        previewRetryBtn.heightAnchor.constraint(equalToConstant: 42).isActive = true
        previewRetryBtn.addTarget(self, action: #selector(retryPendingNow), for: .touchUpInside)

        previewQueueBtn.setTitle("Queue", for: .normal)
        previewQueueBtn.setTitleColor(.white, for: .normal)
        previewQueueBtn.titleLabel?.font = .boldSystemFont(ofSize: 13)
        previewQueueBtn.backgroundColor = UIColor(hex: "#192638")
        previewQueueBtn.layer.cornerRadius = 10
        previewQueueBtn.heightAnchor.constraint(equalToConstant: 42).isActive = true
        previewQueueBtn.addTarget(self, action: #selector(openLaptopQueueFromPreview), for: .touchUpInside)

        btnRow.addArrangedSubview(previewEditBtn)
        btnRow.addArrangedSubview(previewSendStagedBtn)
        btnRow.addArrangedSubview(previewDiscardStagedBtn)
        btnRow.addArrangedSubview(previewRetryBtn)
        btnRow.addArrangedSubview(previewQueueBtn)

        stack.addArrangedSubview(head)
        stack.addArrangedSubview(previewImageView)
        stack.addArrangedSubview(btnRow)

        NSLayoutConstraint.activate([
            photoPreviewOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            photoPreviewOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            photoPreviewOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            photoPreviewOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            card.centerYAnchor.constraint(equalTo: photoPreviewOverlay.centerYAnchor),
            card.leadingAnchor.constraint(equalTo: photoPreviewOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            card.trailingAnchor.constraint(equalTo: photoPreviewOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -14),

            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16)
        ])
    }

    private func showPhotoPreview(_ photo: SessionPhoto) {
        previewingPhoto = photo
        previewImageView.image = UIImage(contentsOfFile: photo.thumbUrl.path)
        let mb = String(format: "%.1f MB", Double(photo.sizeBytes) / (1024.0 * 1024.0))
        let orientSuffix = photo.orient.isEmpty ? "" : " • \(photo.orient)"
        previewInfoLabel.text = "\(photo.timeStr) • \(mb)\(orientSuffix)"

        let list = filteredGalleryPhotos()
        let idx = list.firstIndex(where: { $0.uniqueKey == photo.uniqueKey }) ?? -1
        previewPrevBtn.isEnabled = idx > 0
        previewPrevBtn.alpha = idx > 0 ? 1.0 : 0.35
        previewNextBtn.isEnabled = (idx >= 0 && idx + 1 < list.count)
        previewNextBtn.alpha = (idx >= 0 && idx + 1 < list.count) ? 1.0 : 0.35

        previewEditBtn.isHidden = (photo.editableUrl == nil)

        if photo.isStaged {
            previewStatusLabel.text = "● Held for Pick-to-Send"
            previewStatusLabel.textColor = UIColor(hex: "#818CF8")
            previewSendStagedBtn.isHidden = false
            previewDiscardStagedBtn.isHidden = false
            previewRetryBtn.isHidden = true
            previewQueueBtn.isHidden = true
        } else if photo.success {
            previewStatusLabel.text = "● Sent to Laptop Base Station"
            previewStatusLabel.textColor = UIColor(hex: "#2EA66B")
            previewSendStagedBtn.isHidden = true
            previewDiscardStagedBtn.isHidden = true
            previewRetryBtn.isHidden = true
            previewQueueBtn.isHidden = false
        } else if photo.isQueued {
            previewStatusLabel.text = "● Queued — auto-uploads on Wi-Fi"
            previewStatusLabel.textColor = UIColor(hex: "#F59E0B")
            previewSendStagedBtn.isHidden = true
            previewDiscardStagedBtn.isHidden = true
            previewRetryBtn.isHidden = false
            previewQueueBtn.isHidden = false
        } else {
            previewStatusLabel.text = "● Local Backup / Upload Failed"
            previewStatusLabel.textColor = UIColor(hex: "#F87171")
            previewSendStagedBtn.isHidden = true
            previewDiscardStagedBtn.isHidden = true
            previewRetryBtn.isHidden = true
            previewQueueBtn.isHidden = false
        }
        photoPreviewOverlay.isHidden = false
        view.bringSubviewToFront(photoPreviewOverlay)
        view.bringSubviewToFront(toastLabel)
    }

    @objc private func previewPrevTapped() {
        guard let cur = previewingPhoto else { return }
        let list = filteredGalleryPhotos()
        if let idx = list.firstIndex(where: { $0.uniqueKey == cur.uniqueKey }), idx > 0 {
            showPhotoPreview(list[idx - 1])
        }
    }

    @objc private func previewNextTapped() {
        guard let cur = previewingPhoto else { return }
        let list = filteredGalleryPhotos()
        if let idx = list.firstIndex(where: { $0.uniqueKey == cur.uniqueKey }), idx + 1 < list.count {
            showPhotoPreview(list[idx + 1])
        }
    }

    @objc private func previewEditTapped() {
        guard let photo = previewingPhoto else { return }
        openPhotoInLightroomEditor(photo)
    }

    @objc private func previewSendStagedTapped() {
        guard let photo = previewingPhoto else { return }
        sendStagedPhotos([photo])
        hidePhotoPreview()
    }

    @objc private func previewDiscardStagedTapped() {
        guard let photo = previewingPhoto else { return }
        discardPhotos([photo])
        hidePhotoPreview()
    }

    private func openPhotoInLightroomEditor(_ photo: SessionPhoto) {
        guard let url = photo.editableUrl else {
            showToast("Original file unavailable for editing")
            return
        }
        hidePhotoPreview()
        hideGalleryOverlay()
        view.bringSubviewToFront(studioOverlay)
        view.bringSubviewToFront(toastLabel)
        studioOverlay.openEditorForFile(url: url)
    }

    @objc private func hidePhotoPreview() {
        previewingPhoto = nil
        photoPreviewOverlay.isHidden = true
    }

    @objc private func openLaptopQueueFromPreview() {
        hidePhotoPreview()
        openLaptopQueue()
    }

    // MARK: - USB Diagnostics Overlay

    private func buildDiagOverlay() {
        diagOverlay.backgroundColor = UIColor(hex: "#0E0E13")
        diagOverlay.isHidden = true
        diagOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(diagOverlay)

        let topBar = UIStackView()
        topBar.axis = .horizontal
        topBar.alignment = .center
        topBar.spacing = 8
        topBar.translatesAutoresizingMaskIntoConstraints = false

        let title = UILabel()
        title.text = "USB Diagnostics"
        title.font = .boldSystemFont(ofSize: 17)
        title.textColor = UIColor(hex: "#F4F2F8")
        title.adjustsFontSizeToFitWidth = true
        title.minimumScaleFactor = 0.75

        let refreshBtn = makeSmallPillButton(title: "Refresh", bg: UIColor(hex: "#163529"), fg: UIColor(hex: "#6EE7B7"), action: #selector(refreshDiagText))
        let copyBtn = makeSmallPillButton(title: "Copy", bg: UIColor(hex: "#192638"), fg: UIColor(hex: "#7DD3FC"), action: #selector(copyDiagLogs))
        let closeBtn = makeSmallPillButton(title: "✕", bg: UIColor(hex: "#22222E"), fg: UIColor(hex: "#E2DFEA"), action: #selector(hideDiagOverlay))

        topBar.addArrangedSubview(title)
        topBar.addArrangedSubview(refreshBtn)
        topBar.addArrangedSubview(copyBtn)
        topBar.addArrangedSubview(closeBtn)

        diagTextView.isEditable = false
        diagTextView.backgroundColor = UIColor(hex: "#17171F")
        diagTextView.textColor = UIColor(hex: "#E2DFEA")
        diagTextView.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        diagTextView.layer.cornerRadius = 14
        diagTextView.layer.borderWidth = 1
        diagTextView.layer.borderColor = UIColor(hex: "#292938").cgColor
        diagTextView.textContainerInset = UIEdgeInsets(top: 14, left: 12, bottom: 14, right: 12)
        diagTextView.translatesAutoresizingMaskIntoConstraints = false

        diagOverlay.addSubview(topBar)
        diagOverlay.addSubview(diagTextView)

        NSLayoutConstraint.activate([
            diagOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            diagOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            diagOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            diagOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            topBar.topAnchor.constraint(equalTo: diagOverlay.safeAreaLayoutGuide.topAnchor, constant: 14),
            topBar.leadingAnchor.constraint(equalTo: diagOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            topBar.trailingAnchor.constraint(equalTo: diagOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -16),

            diagTextView.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 12),
            diagTextView.leadingAnchor.constraint(equalTo: diagOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            diagTextView.trailingAnchor.constraint(equalTo: diagOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            diagTextView.bottomAnchor.constraint(equalTo: diagOverlay.safeAreaLayoutGuide.bottomAnchor, constant: -16)
        ])
    }

    @objc private func showDiagOverlay() {
        refreshDiagText()
        diagOverlay.isHidden = false
        view.bringSubviewToFront(diagOverlay)
        view.bringSubviewToFront(toastLabel)
    }

    @objc private func hideDiagOverlay() {
        diagOverlay.isHidden = true
    }

    @objc private func refreshDiagText() {
        let cam = IccCameraHelper.shared
        let discovered = cam.discoveredCameraNames()
        let logs = cam.diagLogs()
        let err = cam.lastErrorText()
        let txt = """
        === iOS Roving DSLR Bridge v\(currentVersionName()) ===
        Camera open: \(cam.isCameraOpen() ? "YES (\(cam.cameraName()))" : "NO")
        Battery: \(cam.cameraBattery() >= 0 ? "\(cam.cameraBattery())%" : "N/A")
        USB devices discovered: \(discovered.isEmpty ? "none" : discovered.joined(separator: ", "))
        Last error: \(err.isEmpty ? "none" : err)
        Base station URL: \(currentTargetUrl().isEmpty ? "(not set)" : currentTargetUrl())
        Queued photos on disk: \(pendingCount())

        === Quick Camera Checklist ===
        • Canon EOS R50 / R-series:
          - Menu → Wrench → Choose USB connection app → Photo Import/Remote Control
          - Do NOT pick "Canon app(s) for iPhone" or "Video calls/streaming"
          - Wi-Fi / Bluetooth OFF, Mode dial M/Av/Tv/P, JPEG or RAW+JPEG, SD card inserted
          - iPhone 15/16/17: direct USB-C data cable (not charge-only)
          - Lightning iPhone: Apple Lightning to USB 3 Camera Adapter + power bank
        • Nikon (D5300 / D5600 / Z-series):
          - Airplane mode / Wi-Fi OFF, SD card inserted (with free space), JPEG or RAW+JPEG
          - Use data-capable USB cable (iPhone 15/16/17 USB-C, or Apple USB 3 Camera Adapter + power)
        • Sony Alpha: USB Connection = PC Remote, Save Dest = PC + Camera, JPEG
        • Local Wi-Fi Upload: iPhone Settings → Privacy & Security → Local Network → Roving DSLR Bridge = ON

        === ImageCaptureCore / PTP Log ===
        \(logs.isEmpty ? "(no logs yet)" : logs.joined(separator: "\n"))
        """
        diagTextView.text = txt
    }

    @objc private func copyDiagLogs() {
        UIPasteboard.general.string = diagTextView.text
        showToast("Diagnostics copied to clipboard")
    }

    // MARK: - Updates & Changelog Overlay

    private func buildUpdatesOverlay() {
        updatesOverlay.backgroundColor = UIColor(hex: "#0E0E13")
        updatesOverlay.isHidden = true
        updatesOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(updatesOverlay)

        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        updatesOverlay.addSubview(scroll)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)

        let topBar = UIStackView()
        topBar.axis = .horizontal
        topBar.alignment = .center

        let title = UILabel()
        title.text = "App Updates & What's New"
        title.font = .boldSystemFont(ofSize: 18)
        title.textColor = UIColor(hex: "#F4F2F8")

        let closeBtn = makeSmallPillButton(title: "✕", bg: UIColor(hex: "#22222E"), fg: UIColor(hex: "#E2DFEA"), action: #selector(hideUpdatesOverlay))
        topBar.addArrangedSubview(title)
        topBar.addArrangedSubview(closeBtn)

        let checkCard = makeCardView(bg: UIColor(hex: "#17171F"), radius: 16)
        let checkStack = UIStackView()
        checkStack.axis = .vertical
        checkStack.spacing = 8
        checkStack.translatesAutoresizingMaskIntoConstraints = false
        checkCard.addSubview(checkStack)

        let curVer = UILabel()
        curVer.text = "Installed Version: v\(currentVersionName())"
        curVer.font = .boldSystemFont(ofSize: 15)
        curVer.textColor = UIColor(hex: "#F4F2F8")

        updatesStatusLabel.text = "Tap 'Check Online' to verify the latest iOS release on GitHub."
        updatesStatusLabel.font = .systemFont(ofSize: 12)
        updatesStatusLabel.textColor = UIColor(hex: "#9B97A8")
        updatesStatusLabel.numberOfLines = 0

        let btnRow = UIStackView()
        btnRow.axis = .horizontal
        btnRow.spacing = 8

        let checkBtn = makeButton(title: "Check Online", bg: UIColor(hex: "#D9462F"), fg: .white, fontSize: 13, radius: 10, height: 42, action: #selector(checkOnlineUpdates))
        let webBtn = makeButton(title: "Downloads", bg: UIColor(hex: "#192638"), fg: UIColor(hex: "#7DD3FC"), fontSize: 12.5, radius: 10, height: 42, action: #selector(openDownloadsPage))
        webBtn.widthAnchor.constraint(equalToConstant: 112).isActive = true

        btnRow.addArrangedSubview(checkBtn)
        btnRow.addArrangedSubview(webBtn)

        updatesDownloadBtn.setTitle("Download Update (.ipa)", for: .normal)
        updatesDownloadBtn.setTitleColor(.white, for: .normal)
        updatesDownloadBtn.titleLabel?.font = .boldSystemFont(ofSize: 13.5)
        updatesDownloadBtn.backgroundColor = UIColor(hex: "#2EA66B")
        updatesDownloadBtn.layer.cornerRadius = 10
        updatesDownloadBtn.isHidden = true
        updatesDownloadBtn.translatesAutoresizingMaskIntoConstraints = false
        updatesDownloadBtn.heightAnchor.constraint(equalToConstant: 44).isActive = true
        updatesDownloadBtn.addTarget(self, action: #selector(openPendingUpdateUrl), for: .touchUpInside)

        checkStack.addArrangedSubview(curVer)
        checkStack.addArrangedSubview(updatesStatusLabel)
        checkStack.addArrangedSubview(btnRow)
        checkStack.addArrangedSubview(updatesDownloadBtn)

        NSLayoutConstraint.activate([
            checkStack.topAnchor.constraint(equalTo: checkCard.topAnchor, constant: 16),
            checkStack.leadingAnchor.constraint(equalTo: checkCard.leadingAnchor, constant: 18),
            checkStack.trailingAnchor.constraint(equalTo: checkCard.trailingAnchor, constant: -18),
            checkStack.bottomAnchor.constraint(equalTo: checkCard.bottomAnchor, constant: -16)
        ])

        let notesHeader = UILabel()
        notesHeader.text = "Release Notes"
        notesHeader.font = .boldSystemFont(ofSize: 15)
        notesHeader.textColor = UIColor(hex: "#F4F2F8")

        func makeReleaseNoteCard(title: String, body: String) -> UIView {
            let card = makeCardView(bg: UIColor(hex: "#17171F"), radius: 14)
            let noteStack = UIStackView()
            noteStack.axis = .vertical
            noteStack.spacing = 6
            noteStack.translatesAutoresizingMaskIntoConstraints = false
            card.addSubview(noteStack)

            let h = UILabel()
            h.text = title
            h.font = .boldSystemFont(ofSize: 14)
            h.textColor = UIColor(hex: "#6EE7B7")

            let b = UILabel()
            b.text = body
            b.font = .systemFont(ofSize: 12.5)
            b.textColor = UIColor(hex: "#C7C3D4")
            b.numberOfLines = 0

            noteStack.addArrangedSubview(h)
            noteStack.addArrangedSubview(b)

            NSLayoutConstraint.activate([
                noteStack.topAnchor.constraint(equalTo: card.topAnchor, constant: 14),
                noteStack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
                noteStack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
                noteStack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14)
            ])
            return card
        }

        let card102 = makeReleaseNoteCard(
            title: "Version 1.0.2 (Current Release)",
            body: """
            • 💾 Save Backup + RAW on Camera SD Card: Keeps full RAW + JPEG copies safely on your camera SD card while sending JPEGs to your laptop.
            • 📶 Faster Reconnect Retry: Speeds up automatic upload retries when booth Wi-Fi briefly drops.
            • 🛠️ Nikon Live View Capture Reliability: Ensures smoother transition from Live View to SD-card shutter capture.
            """
        )

        let card100 = makeReleaseNoteCard(
            title: "Version 1.0.0 (Initial iOS Release)",
            body: """
            • 🚀 Standalone iPhone & iPad Companion: Dedicated app (com.photobooth4u.rovingbridge) with zero booth code or kiosk lock.
            • 🔌 Wired USB-C / PTP DSLR Support: Native ImageCaptureCore PTP for Canon EOS (incl. EOS R50 / R-series), Nikon, Sony Alpha, and passive PTP fallback.
            • 🎯 1-Second QR Pairing: Scan the Photographer Desk QR on your laptop to connect immediately.
            • 📶 Offline Booth Wi-Fi Routing: Keeps local LAN transfers strictly on Wi-Fi even with 4G/5G cellular data enabled.
            • 📦 Offline Disk Queue & Auto-Retry: Saves full-res JPEGs safely on disk if Wi-Fi drops and resumes automatically on reconnect.
            • 🔒 OLED Pocket Mode & Haptic Buzz: Pure black screen, dimmed brightness, 3-tap unlock, and pocket vibration on every delivery.
            """
        )

        stack.addArrangedSubview(topBar)
        stack.addArrangedSubview(checkCard)
        stack.addArrangedSubview(notesHeader)
        stack.addArrangedSubview(card102)
        stack.addArrangedSubview(card100)

        NSLayoutConstraint.activate([
            updatesOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            updatesOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            updatesOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            updatesOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            scroll.topAnchor.constraint(equalTo: updatesOverlay.safeAreaLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: updatesOverlay.safeAreaLayoutGuide.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: updatesOverlay.safeAreaLayoutGuide.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: updatesOverlay.bottomAnchor),

            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -32)
        ])
    }

    @objc private func showUpdatesOverlay() {
        updatesOverlay.isHidden = false
        view.bringSubviewToFront(updatesOverlay)
        view.bringSubviewToFront(toastLabel)
        checkOnlineUpdates()
    }

    @objc private func hideUpdatesOverlay() {
        updatesOverlay.isHidden = true
    }

    @objc private func openDownloadsPage() {
        openExternalUrl("https://photobooth4u.netlify.app/downloads/#roving-bridge")
    }

    @objc private func openGuidePdf() {
        openExternalUrl("https://photobooth4u.netlify.app/photobooth4u-roving-dslr-guide.pdf")
    }

    @objc private func openPendingUpdateUrl() {
        let target = pendingUpdateUrl.isEmpty ? "https://photobooth4u.netlify.app/downloads/#roving-bridge" : pendingUpdateUrl
        openExternalUrl(target)
    }

    private func openExternalUrl(_ str: String) {
        guard let url = URL(string: str) else {
            showToast("Invalid URL")
            return
        }
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    @objc private func checkOnlineUpdates() {
        updatesStatusLabel.text = "Checking GitHub for updates…"
        updatesStatusLabel.textColor = UIColor(hex: "#6B666C")
        updatesDownloadBtn.isHidden = true
        pendingUpdateUrl = ""

        guard let url = URL(string: "https://api.github.com/repos/heresmetrying26/photobooth-for-rent/releases?per_page=60") else { return }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        req.setValue("photobooth4u-roving-bridge-ios", forHTTPHeaderField: "User-Agent")
        req.setValue("application/vnd.github.v3+json", forHTTPHeaderField: "Accept")

        publicSession.dataTask(with: req) { [weak self] data, resp, _ in
            guard let self = self else { return }
            var latestTag = ""
            var dlUrl = ""
            if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let data = data,
               let arr = try? JSONSerialization.jsonObject(with: data, options: []) as? [[String: Any]] {
                for obj in arr {
                    if (obj["draft"] as? Bool) == true { continue }
                    guard let tag = obj["tag_name"] as? String, tag.hasPrefix("roving-ios-v") else { continue }
                    let ver = String(tag.dropFirst("roving-ios-v".count))
                    if latestTag.isEmpty || self.compareVersions(ver, latestTag) > 0 {
                        latestTag = ver
                        dlUrl = ""
                        if let assets = obj["assets"] as? [[String: Any]] {
                            for asset in assets {
                                if (asset["name"] as? String) == "roving-dslr-bridge-ios.ipa",
                                   let u = asset["browser_download_url"] as? String {
                                    dlUrl = u
                                    break
                                }
                            }
                        }
                    }
                }
            }

            DispatchQueue.main.async {
                let currentVer = self.currentVersionName()
                if !latestTag.isEmpty {
                    if self.compareVersions(latestTag, currentVer) > 0 {
                        self.pendingUpdateUrl = dlUrl
                        self.updatesStatusLabel.text = "🚀 New version v\(latestTag) is available!"
                        self.updatesStatusLabel.textColor = UIColor(hex: "#2EA66B")
                        self.updatesDownloadBtn.setTitle("📥 Download v\(latestTag) IPA", for: .normal)
                        self.updatesDownloadBtn.isHidden = false
                    } else {
                        self.updatesStatusLabel.text = "✅ You're up to date (v\(currentVer) is the latest)."
                        self.updatesStatusLabel.textColor = UIColor(hex: "#2EA66B")
                    }
                } else {
                    self.updatesStatusLabel.text = "Could not check online (offline or no release published yet)."
                    self.updatesStatusLabel.textColor = UIColor(hex: "#6B666C")
                }
            }
        }.resume()
    }

    private func compareVersions(_ v1: String, _ v2: String) -> Int {
        let p1 = v1.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "v", with: "").split(separator: ".").compactMap { Int($0) }
        let p2 = v2.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "v", with: "").split(separator: ".").compactMap { Int($0) }
        let count = max(p1.count, p2.count)
        for i in 0..<count {
            let a = i < p1.count ? p1[i] : 0
            let b = i < p2.count ? p2[i] : 0
            if a != b { return a < b ? -1 : 1 }
        }
        return 0
    }

    // MARK: - Floating Toast

    private func buildToast() {
        toastLabel.backgroundColor = UIColor(hex: "#1C1A1E").withAlphaComponent(0.92)
        toastLabel.textColor = .white
        toastLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        toastLabel.textAlignment = .center
        toastLabel.numberOfLines = 2
        toastLabel.layer.cornerRadius = 18
        toastLabel.layer.borderWidth = 1
        toastLabel.layer.borderColor = UIColor(hex: "#292938").cgColor
        toastLabel.layer.masksToBounds = true
        toastLabel.alpha = 0
        toastLabel.isUserInteractionEnabled = false
        toastLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(toastLabel)

        NSLayoutConstraint.activate([
            toastLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            toastLabel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
            toastLabel.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            toastLabel.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24)
        ])
    }

    private func showToast(_ message: String, duration: TimeInterval = 2.6) {
        DispatchQueue.main.async {
            self.toastWorkItem?.cancel()
            self.toastLabel.text = message
            self.view.bringSubviewToFront(self.toastLabel)
            UIView.animate(withDuration: 0.2) { self.toastLabel.alpha = 1 }
            let work = DispatchWorkItem { [weak self] in
                UIView.animate(withDuration: 0.25) { self?.toastLabel.alpha = 0 }
            }
            self.toastWorkItem = work
            DispatchQueue.main.asyncAfter(deadline: .now() + duration, execute: work)
        }
    }

    // MARK: - QR Scanner & Keyboard

    @objc private func dismissKeyboard() {
        view.endEditing(true)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        testConnectionTapped()
        return true
    }

    @objc private func startQrScanner() {
        dismissKeyboard()
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        switch status {
        case .authorized:
            presentQrScanner()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    if granted {
                        self?.presentQrScanner()
                    } else {
                        self?.showToast("Camera permission needed to scan the laptop QR code")
                    }
                }
            }
        default:
            let alert = UIAlertController(
                title: "Camera Permission Needed",
                message: "Allow camera access in iOS Settings so Roving DSLR Bridge can scan the Photographer Desk QR code on your laptop.",
                preferredStyle: .alert
            )
            alert.addAction(UIAlertAction(title: "Open Settings", style: .default) { _ in
                if let u = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(u)
                }
            })
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            present(alert, animated: true)
        }
    }

    private func presentQrScanner() {
        let scanner = RovingQrScannerViewController()
        scanner.modalPresentationStyle = .fullScreen
        scanner.onScanned = { [weak self] raw in
            guard let self = self else { return }
            let handledStation = self.printerManager.tryHandleStationQr(raw) { ok, msg in
                DispatchQueue.main.async {
                    self.showToast(msg)
                    self.refreshStudioDashboardUi()
                    self.studioOverlay?.refreshAllUi()
                }
            }
            if handledStation { return }
            let cleaned = self.cleanUrl(raw)
            guard !cleaned.isEmpty else { return }
            self.setTargetUrl(cleaned)
            self.laptopInput.text = cleaned
            self.savePrefs()
            self.testConnection()
        }
        present(scanner, animated: true)
    }

    // MARK: - Camera Polling Background Worker

    private func startWorker() {
        workerLock.lock()
        if workerRunning {
            workerLock.unlock()
            return
        }
        let token = UUID()
        workerRunning = true
        workerToken = token
        let t = Thread { [weak self] in
            self?.workerLoop(token: token)
        }
        t.name = "roving-bridge-worker"
        workerThread = t
        workerLock.unlock()
        t.start()
    }

    private func stopWorker() {
        workerLock.lock()
        workerRunning = false
        workerToken = nil
        workerThread?.cancel()
        workerThread = nil
        workerLock.unlock()
    }

    private func isWorkerActive(token: UUID) -> Bool {
        workerLock.lock()
        let r = workerRunning && workerToken == token
        workerLock.unlock()
        return r
    }

    private func workerLoop(token: UUID) {
        let cam = IccCameraHelper.shared
        var lastAppliedSaveCard: Bool?
        var lastBatteryAt: TimeInterval = 0
        var cachedBattery = -1
        var lastUiKey = ""
        var lastLivePollAt: TimeInterval = 0
        while isWorkerActive(token: token) && !Thread.current.isCancelled {
            var gotPhoto = false
            autoreleasepool {
                let saveCard = currentSaveToCard()
                if lastAppliedSaveCard != saveCard {
                    lastAppliedSaveCard = saveCard
                    IccCameraHelper.shared.setRovingSaveToCard(saveCard)
                    wirelessCamera.setSaveToCard(saveCard)
                }
                if !cam.isCameraOpen() {
                    _ = cam.ensureOpenRoving(saveToCard: saveCard)
                    lastBatteryAt = 0
                }
                let usbConnected = cam.isCameraOpen()
                let wifiConnected = wirelessCamera.isConnected()
                let ftpOn = wirelessCamera.ftpEnabled
                let connected = usbConnected || wifiConnected || ftpOn
                let lvBusy = studioOverlay?.isLiveViewActive() == true

                let now = Date().timeIntervalSince1970
                if !lvBusy && (usbConnected || wifiConnected) && (lastBatteryAt == 0 || now - lastBatteryAt >= 5.0) {
                    cachedBattery = usbConnected ? cam.cameraBattery() : wirelessCamera.cameraBattery()
                    lastBatteryAt = now
                } else if !usbConnected && !wifiConnected {
                    cachedBattery = -1
                    lastBatteryAt = 0
                }

                let name: String
                let modeBadge: String
                let battery: Int
                let note: String
                if usbConnected {
                    name = cam.cameraName()
                    modeBadge = "USB-C / PTP"
                    battery = cachedBattery
                    note = ""
                } else if wifiConnected {
                    name = wirelessCamera.cameraName()
                    modeBadge = wirelessCamera.protocolLabel()
                    battery = cachedBattery
                    note = "Connected wirelessly via \(modeBadge) • Cable-free"
                } else if ftpOn {
                    name = "FTP Auto-Receive (:\(wirelessCamera.ftpPort))"
                    modeBadge = "Wi-Fi FTP"
                    battery = -1
                    let ip = wirelessCamera.localWifiIp()
                    note = "Camera FTP target: \(ip.isEmpty ? "phone Wi-Fi IP" : ip):\(wirelessCamera.ftpPort) (\(wirelessCamera.ftpUser)/\(wirelessCamera.ftpPass))"
                } else {
                    name = "No Camera Connected"
                    modeBadge = "USB-C / Wi-Fi"
                    battery = -1
                    note = cam.lastErrorText()
                }
                let seenNames = connected ? [] : cam.discoveredCameraNames()
                let canShutter = usbConnected || wifiConnected

                let uiKey = "\(connected)|\(name)|\(battery)|\(modeBadge)|\(note)|\(seenNames.joined(separator: ","))|\(canShutter)"
                if uiKey != lastUiKey {
                    lastUiKey = uiKey
                    DispatchQueue.main.async { [weak self] in
                        self?.updateCameraStatus(connected: connected, name: name, battery: battery, errText: note, seenNames: seenNames, modeBadge: modeBadge, canTriggerShutter: canShutter)
                        self?.studioOverlay?.refreshTopPills()
                    }
                }

                // New photos, one at a time. During live view too, only less often so the picture stays smooth. When the iPad is still
                // saving the last few, the rest waits in the camera.
                stateLock.lock()
                let busySaving = ingestWaiting >= 3
                stateLock.unlock()
                let pollNow = !busySaving && (!lvBusy || now - lastLivePollAt >= 0.8)
                if pollNow && lvBusy { lastLivePollAt = now }
                if pollNow {
                    var photos = cam.pollNewPhotos()            // also just after the cable came out: what is here already
                    if wifiConnected || ftpOn { photos.append(contentsOf: wirelessCamera.pollNewPhotos()) }
                    for jpeg in photos where !jpeg.isEmpty {
                        gotPhoto = true
                        enqueueCapturedPhoto(jpeg)
                    }
                    if gotPhoto && lvBusy { lastLivePollAt = 0 }
                }
                wirelessCamera.reconnectIfDropped()
                let usbNotice = cam.rovingNotice()
                let photoNotice = usbNotice.isEmpty ? wirelessCamera.notice() : usbNotice
                if !photoNotice.isEmpty {
                    DispatchQueue.main.async { [weak self] in
                        self?.lastSentLabel.text = "\u{26A0}\u{FE0F} \(photoNotice)"
                        self?.showToast(photoNotice)
                    }
                }
            }
            if gotPhoto { continue }
            Thread.sleep(forTimeInterval: 0.2)
        }
    }

    private func updateCameraStatus(
        connected: Bool,
        name: String,
        battery: Int,
        errText: String,
        seenNames: [String],
        modeBadge: String = "USB-C / Wi-Fi",
        canTriggerShutter: Bool = true
    ) {
        cameraModeHintLabel.text = modeBadge
        if connected {
            statusPill.text = "● READY"
            statusPill.textColor = UIColor(hex: "#6EE7B7")
            statusPill.backgroundColor = UIColor(hex: "#163529")
            cameraTitleLabel.text = name
            let base = battery >= 0 ? "Connected via \(modeBadge) • Battery \(battery)%" : "Connected via \(modeBadge) • Shutter is live"
            let extra = !errText.isEmpty ? errText : (currentSaveToCard() && modeBadge.hasPrefix("USB") ? "Backup + RAW saved to camera SD card" : "")
            cameraSubLabel.text = extra.isEmpty ? base : "\(base)\n\(extra)"
            triggerButton.isEnabled = canTriggerShutter
        } else {
            statusPill.text = seenNames.isEmpty ? "● WAITING" : "● CONNECTING"
            statusPill.textColor = UIColor(hex: "#F87171")
            statusPill.backgroundColor = UIColor(hex: "#381C19")
            cameraTitleLabel.text = seenNames.first ?? "No Camera Connected"
            if !errText.isEmpty && !seenNames.isEmpty {
                cameraSubLabel.text = errText
            } else {
                cameraSubLabel.text = "Connect wirelessly via Wi-Fi (tap Wireless Camera above) or plug in via USB cable."
            }
            triggerButton.isEnabled = false
        }
    }

    // MARK: - Network Monitors (Offline Booth Wi-Fi Reconnect)

    private func startNetworkMonitors() {
        let handleUpdate: (NWPath) -> Void = { [weak self] path in
            guard let self = self else { return }
            if path.status == .satisfied {
                if self.pendingCount() > 0 {
                    self.kickRetryQueue(delay: 0.35)
                }
                let now = Date().timeIntervalSince1970
                if now - self.lastAutoDiscoverAt >= 5.0 {
                    self.lastAutoDiscoverAt = now
                    self.printerManager.startAutoDiscovery()
                }
            } else {
                self.cancelActiveUpload()
            }
        }

        let wm = NWPathMonitor(requiredInterfaceType: .wifi)
        wm.pathUpdateHandler = handleUpdate
        wm.start(queue: netQueue)
        wifiMonitor = wm

        let em = NWPathMonitor(requiredInterfaceType: .wiredEthernet)
        em.pathUpdateHandler = handleUpdate
        em.start(queue: netQueue)
        ethMonitor = em
    }

    private func stopNetworkMonitors() {
        wifiMonitor?.cancel()
        wifiMonitor = nil
        ethMonitor?.cancel()
        ethMonitor = nil
    }

    private func cancelActiveUpload() {
        activeTaskLock.lock()
        let task = activeUploadTask
        activeTaskLock.unlock()
        task?.cancel()
    }

    private func isPrivateLanHost(_ host: String) -> Bool {
        let h = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if h.isEmpty { return false }
        if h == "localhost" || h == "127.0.0.1" || h.hasSuffix(".local") { return true }
        let parts = h.split(separator: ".")
        guard parts.count == 4,
              let a = Int(parts[0]), let b = Int(parts[1]),
              let c = Int(parts[2]), let d = Int(parts[3]),
              (0...255).contains(a), (0...255).contains(b),
              (0...255).contains(c), (0...255).contains(d) else { return false }
        return a == 10 || (a == 192 && b == 168) || (a == 172 && (16...31).contains(b)) || (a == 169 && b == 254)
    }

    private func sessionFor(url: URL) -> URLSession {
        if let host = url.host, isPrivateLanHost(host) {
            return isOnOwnHotspot(host) ? hotspotSession : lanSession
        }
        return publicSession
    }

    /// Is this address on this iPhone's own Personal Hotspot (the desk iPad or laptop joined it)? Its interface is called bridge100.
    private func isOnOwnHotspot(_ host: String) -> Bool {
        var target = in_addr()
        guard inet_pton(AF_INET, host, &target) == 1 else { return false }
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0, let first = list else { return false }
        defer { freeifaddrs(list) }
        for p in sequence(first: first, next: { $0.pointee.ifa_next }) {
            guard let a = p.pointee.ifa_addr, a.pointee.sa_family == UInt8(AF_INET), let m = p.pointee.ifa_netmask,
                  String(cString: p.pointee.ifa_name).hasPrefix("bridge") else { continue }
            let ip = a.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr.s_addr }
            let mask = m.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr.s_addr }
            if mask != 0 && (ip & mask) == (target.s_addr & mask) { return true }
        }
        return false
    }

    // MARK: - Storage & Offline Disk Queue

    private func appSupportDir(named: String) -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var dir = base.appendingPathComponent(named, isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var rsrc = URLResourceValues()
            rsrc.isExcludedFromBackup = true
            try? dir.setResourceValues(rsrc)
        }
        return dir
    }

    private func pendingDir() -> URL { return appSupportDir(named: "rove_pending") }
    private func stagedDir() -> URL { return appSupportDir(named: "rove_staged") }
    private func failedDir() -> URL { return appSupportDir(named: "rove_failed") }
    private func studioShotsDir() -> URL { return appSupportDir(named: "studio_shots") }

    private func listStagedFiles() -> [URL] {
        let dir = stagedDir()
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey]) else { return [] }
        return files
            .filter { $0.pathExtension.lowercased() == "jpg" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    private func stagedCount() -> Int {
        return listStagedFiles().count
    }

    private func saveStagedPhotoFile(_ data: Data) -> URL? {
        let dir = stagedDir()
        stateLock.lock()
        pendingSeq = (pendingSeq + 1) % 10000
        let seq = pendingSeq
        stateLock.unlock()

        let ms = Int64(Date().timeIntervalSince1970 * 1000.0)
        let baseName = String(format: "staged_%013lld_%04d.jpg", ms, Int32(seq))
        let tmp = dir.appendingPathComponent("\(baseName).tmp")
        let dest = dir.appendingPathComponent(baseName)
        do {
            try data.write(to: tmp, options: .atomic)
            try FileManager.default.moveItem(at: tmp, to: dest)
            return dest
        } catch {
            try? FileManager.default.removeItem(at: tmp)
            return nil
        }
    }

    private func orientFromSize(_ sz: CGSize) -> String {
        guard sz.width > 0 && sz.height > 0 else { return "" }
        if sz.height > sz.width * 1.05 { return "P" }
        if sz.width > sz.height * 1.05 { return "L" }
        return "S"
    }

    private func orientForData(_ data: Data) -> String {
        return orientFromSize(DeskLook.uprightSize(CGImageSourceCreateWithData(data as CFData, nil)))
    }

    private func orientForFile(_ url: URL) -> String {
        return orientFromSize(DeskLook.uprightSize(CGImageSourceCreateWithURL(url as CFURL, nil)))
    }

    private func saveStudioShotFile(_ data: Data) -> URL? {
        let dir = studioShotsDir()
        stateLock.lock()
        pendingSeq = (pendingSeq + 1) % 10000
        let seq = pendingSeq
        stateLock.unlock()

        let ms = Int64(Date().timeIntervalSince1970 * 1000.0)
        let name = String(format: "shot_%013lld_%04d.jpg", ms, Int32(seq))
        let dest = dir.appendingPathComponent(name)
        do {
            try data.write(to: dest, options: .atomic)
            // Cap at 150 most recent shots
            if let all = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) {
                let jpgs = all.filter { $0.pathExtension.lowercased() == "jpg" }
                    .sorted { a, b in
                        let da = (try? a.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                        let db = (try? b.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                        return da > db
                    }
                if jpgs.count > 150 {
                    for old in jpgs.dropFirst(150) { try? FileManager.default.removeItem(at: old) }
                }
            }
            return dest
        } catch {
            return nil
        }
    }

    private func thumbsDir() -> URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("rove_thumbs", isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    private func cleanOldThumbnails() {
        let dir = thumbsDir()
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let cutoff = Date().addingTimeInterval(-24 * 60 * 60)
        for f in files {
            if let vals = try? f.resourceValues(forKeys: [.contentModificationDateKey]),
               let m = vals.contentModificationDate, m < cutoff {
                try? FileManager.default.removeItem(at: f)
            }
        }
    }

    private func listPendingFiles() -> [URL] {
        let dir = pendingDir()
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey]) else { return [] }
        return files
            .filter { $0.pathExtension.lowercased() == "jpg" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    private func pendingCount() -> Int {
        return listPendingFiles().count
    }

    private func fileSizeBytes(_ url: URL) -> Int64 {
        let vals = try? url.resourceValues(forKeys: [.fileSizeKey])
        return Int64(vals?.fileSize ?? 0)
    }

    private func quarantineFile(_ url: URL) {
        let dest = failedDir().appendingPathComponent(url.lastPathComponent)
        try? FileManager.default.removeItem(at: dest)
        do {
            try FileManager.default.moveItem(at: url, to: dest)
        } catch {
            try? FileManager.default.copyItem(at: url, to: dest)
            try? FileManager.default.removeItem(at: url)
        }
    }

    private func savePendingPhotoFile(_ data: Data, deskPresetId: String = "") -> URL? {
        let dir = pendingDir()
        stateLock.lock()
        pendingSeq = (pendingSeq + 1) % 10000
        let seq = pendingSeq
        stateLock.unlock()

        let ms = Int64(Date().timeIntervalSince1970 * 1000.0)
        // "__dp-<id>": the laptop desk applies that "My preset" when the photo arrives (see deskAdd in the booth page).
        let tag = PhotoEdit.isDeskPresetId(deskPresetId) ? "__dp-\(deskPresetId)" : ""
        let baseName = String(format: "rove_%013lld_%04d", ms, Int32(seq)) + tag + ".jpg"
        let tmp = dir.appendingPathComponent("\(baseName).tmp")
        let dest = dir.appendingPathComponent(baseName)
        do {
            try data.write(to: tmp, options: .atomic)
            try FileManager.default.moveItem(at: tmp, to: dest)
            return dest
        } catch {
            try? FileManager.default.removeItem(at: tmp)
            return nil
        }
    }

    private func makeThumbnail(from data: Data) -> URL? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        return writeThumbnail(from: src)
    }

    private func makeThumbnail(from fileUrl: URL) -> URL? {
        guard let src = CGImageSourceCreateWithURL(fileUrl as CFURL, nil) else { return nil }
        return writeThumbnail(from: src)
    }

    private func writeThumbnail(from src: CGImageSource) -> URL? {
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 480
        ]
        guard let cgImg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
        let uiImg = UIImage(cgImage: cgImg)
        guard let jpg = uiImg.jpegData(compressionQuality: 0.75) else { return nil }
        let ms = Int64(Date().timeIntervalSince1970 * 1000.0)
        let url = thumbsDir().appendingPathComponent("thumb_\(ms)_\(Int.random(in: 100...999)).jpg")
        do {
            try jpg.write(to: url)
            return url
        } catch {
            return nil
        }
    }

    private func formatTime(_ date: Date = Date()) -> String {
        let df = DateFormatter()
        df.dateFormat = "HH:mm:ss"
        return df.string(from: date)
    }

    private func restorePendingQueue() {
        restoreGroup.enter()
        ingestQueue.async { [weak self] in
            guard let self = self else { return }
            defer { self.restoreGroup.leave() }

            // Clean up abandoned .tmp files left behind if app was killed mid-write
            let dir = self.pendingDir()
            let staleCutoff = Date().addingTimeInterval(-60)
            if let all = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) {
                for f in all where f.pathExtension.lowercased() == "tmp" {
                    if let m = (try? f.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate, m < staleCutoff {
                        try? FileManager.default.removeItem(at: f)
                    }
                }
            }

            let files = self.listPendingFiles()
            let stagedFiles = self.listStagedFiles()
            if files.isEmpty && stagedFiles.isEmpty {
                DispatchQueue.main.async { self.refreshQueueUi() }
                return
            }

            var restored: [SessionPhoto] = []
            for f in files {
                let sz = self.fileSizeBytes(f)
                if sz <= 0 {
                    try? FileManager.default.removeItem(at: f)
                    continue
                }
                let mDate = (try? f.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Date()
                let thumb = self.makeThumbnail(from: f) ?? self.thumbsDir().appendingPathComponent("missing_\(f.lastPathComponent)")
                let ori = self.orientForFile(f)
                restored.insert(SessionPhoto(thumbUrl: thumb, timeStr: self.formatTime(mDate), success: false, sizeBytes: sz, pendingUrl: f, stagedUrl: nil, studioUrl: nil, orient: ori), at: 0)
            }
            for f in stagedFiles {
                let sz = self.fileSizeBytes(f)
                if sz <= 0 {
                    try? FileManager.default.removeItem(at: f)
                    continue
                }
                let mDate = (try? f.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Date()
                let thumb = self.makeThumbnail(from: f) ?? self.thumbsDir().appendingPathComponent("missing_\(f.lastPathComponent)")
                let ori = self.orientForFile(f)
                restored.insert(SessionPhoto(thumbUrl: thumb, timeStr: self.formatTime(mDate), success: false, sizeBytes: sz, pendingUrl: nil, stagedUrl: f, studioUrl: nil, orient: ori), at: 0)
            }

            if !restored.isEmpty {
                self.stateLock.lock()
                self.sessionPhotos.append(contentsOf: restored)
                self.stateLock.unlock()
            }

            let latestThumb = restored.first?.thumbUrl
            let count = files.count
            let stagedCnt = stagedFiles.count
            DispatchQueue.main.async {
                if let t = latestThumb, FileManager.default.fileExists(atPath: t.path) {
                    self.thumbnailView.image = UIImage(contentsOfFile: t.path)
                }
                if count > 0 {
                    self.lastSentLabel.text = "\(count) queued photo(s) restored — waiting for laptop Wi-Fi…"
                } else if stagedCnt > 0 {
                    self.lastSentLabel.text = "\(stagedCnt) shot(s) waiting to pick in Gallery"
                }
                self.refreshQueueUi()
                self.notifyGalleryChanged()
                if count > 0 && !self.currentTargetUrl().isEmpty {
                    self.kickRetryQueue(delay: 0.3)
                }
            }
        }
    }

    // MARK: - Capture Ingest & Upload Drain

    private func enqueueCapturedPhoto(_ bytes: Data) {
        stateLock.lock()
        ingestWaiting += 1
        stateLock.unlock()
        ingestQueue.async { [weak self] in
            guard let self = self else { return }
            autoreleasepool { self.handlePhotoCaptured(bytes) }
            self.stateLock.lock()
            self.ingestWaiting -= 1
            self.stateLock.unlock()
        }
    }

    private func handlePhotoCaptured(_ bytes: Data) {
        let timeStr = formatTime()
        let currentTarget = currentTargetUrl()
        let orient = orientForData(bytes)

        // Full-res copy for Photoman Studio (swipe viewer, Lightroom editor, Make-a-Print & Auto-Print). With "Keep full-size copy on this
        // phone" switched off, a photo that is only being sent to the laptop skips it and goes straight to the upload queue.
        let directPrinterNow = (printerManager.activeTarget != nil && printerManager.activeTarget?.kind != .laptopDesk)
        let studioShowingNow = (studioOverlay?.isStudioVisible() == true)
        var needStudioCopy = currentKeepStudioCopy() || currentTarget.isEmpty
        stateLock.lock()
        let laptopAway = consecutiveUploadFails > 0     // the photo must be here to look at and print
        stateLock.unlock()
        if currentPickToSend() || directPrinterNow || studioShowingNow || laptopAway { needStudioCopy = true }
        let shotUrl: URL? = needStudioCopy ? saveStudioShotFile(bytes) : nil
        if let su = shotUrl {
            studioOverlay?.onNewPhotoCaptured(url: su, defaultBrightness: 0)
        }

        // Pick-to-Send mode: hold new captures in stagedDir so photographer can review, edit, and choose which to send
        if currentPickToSend() {
            let thumbUrl = makeThumbnail(from: bytes)
            let stagedUrl = saveStagedPhotoFile(bytes)
            if let su = stagedUrl {
                let displayThumb = thumbUrl ?? thumbsDir().appendingPathComponent("missing_\(su.lastPathComponent)")
                let item = SessionPhoto(thumbUrl: displayThumb, timeStr: timeStr, success: false, sizeBytes: Int64(bytes.count), pendingUrl: nil, stagedUrl: su, studioUrl: shotUrl, orient: orient)
                stateLock.lock()
                sessionPhotos.insert(item, at: 0)
                stateLock.unlock()
                DispatchQueue.main.async {
                    if FileManager.default.fileExists(atPath: displayThumb.path) {
                        self.thumbnailView.image = UIImage(contentsOfFile: displayThumb.path)
                    }
                    self.lastSentLabel.text = "Captured at \(timeStr) • Ready to pick in Gallery"
                    self.vibrateSuccess()
                    self.refreshQueueUi()
                    self.notifyGalleryChanged()
                }
                return
            }
        }

        // If operating purely in Direct Printer / Studio mode (no Laptop Desk URL configured),
        // keep photo cleanly in Studio + Gallery without nagging to scan Laptop Desk QR!
        let hasDirectPrinter = (printerManager.activeTarget != nil && printerManager.activeTarget?.kind != .laptopDesk)
        let studioVisible = (studioOverlay?.isStudioVisible() == true)
        if currentTarget.isEmpty && (hasDirectPrinter || studioVisible) {
            let thumbUrl = makeThumbnail(from: bytes)
            if let tu = thumbUrl {
                let item = SessionPhoto(thumbUrl: tu, timeStr: timeStr, success: true, sizeBytes: Int64(bytes.count), pendingUrl: nil, stagedUrl: nil, studioUrl: shotUrl, orient: orient)
                stateLock.lock()
                sessionPhotos.insert(item, at: 0)
                stateLock.unlock()
            }
            DispatchQueue.main.async {
                if let tu = thumbUrl, FileManager.default.fileExists(atPath: tu.path) {
                    self.thumbnailView.image = UIImage(contentsOfFile: tu.path)
                }
                if self.printerManager.autoPrintEnabled, let pr = self.printerManager.activeTarget, hasDirectPrinter {
                    self.lastSentLabel.text = "Captured at \(timeStr) • Auto-printing to \(pr.name)"
                } else {
                    self.lastSentLabel.text = "Captured at \(timeStr) • Ready in Photoman Studio"
                }
                self.vibrateSuccess()
                self.refreshStudioDashboardUi()
                self.refreshQueueUi()
                self.notifyGalleryChanged()
            }
            return
        }

        let thumbUrl = makeThumbnail(from: bytes)
        guard let pendingUrl = savePendingPhotoFile(bytes) else {
            // Disk write fallback: upload directly from memory
            let res: UploadOutcome = currentTarget.isEmpty ? .retry : uploadBytesToLaptop(baseUrl: currentTarget, bytes: bytes)
            let ok = (res == .ok)
            if let tu = thumbUrl {
                let item = SessionPhoto(thumbUrl: tu, timeStr: timeStr, success: ok, sizeBytes: Int64(bytes.count), pendingUrl: nil, stagedUrl: nil, studioUrl: shotUrl, orient: orient)
                stateLock.lock()
                sessionPhotos.insert(item, at: 0)
                if ok { sentPhotosCount += 1 }
                stateLock.unlock()
            }
            DispatchQueue.main.async {
                if ok {
                    self.lastSentLabel.text = "Last photo sent at \(timeStr)"
                    self.vibrateSuccess()
                } else {
                    self.lastSentLabel.text = "Could not save photo to phone storage!"
                    self.showToast("Storage full — could not queue photo!")
                }
                if let tu = thumbUrl, FileManager.default.fileExists(atPath: tu.path) {
                    self.thumbnailView.image = UIImage(contentsOfFile: tu.path)
                }
                self.refreshQueueUi()
                self.notifyGalleryChanged()
            }
            return
        }

        let displayThumb = thumbUrl ?? thumbsDir().appendingPathComponent("missing_\(pendingUrl.lastPathComponent)")
        let item = SessionPhoto(thumbUrl: displayThumb, timeStr: timeStr, success: false, sizeBytes: Int64(bytes.count), pendingUrl: pendingUrl, stagedUrl: nil, studioUrl: shotUrl, orient: orient)
        stateLock.lock()
        sessionPhotos.insert(item, at: 0)
        stateLock.unlock()

        DispatchQueue.main.async {
            if FileManager.default.fileExists(atPath: displayThumb.path) {
                self.thumbnailView.image = UIImage(contentsOfFile: displayThumb.path)
            }
            if currentTarget.isEmpty {
                self.lastSentLabel.text = "Queued on phone — scan Laptop QR to send"
                self.showToast("Photo queued! Scan Laptop QR to send.")
            } else {
                let q = self.pendingCount()
                self.lastSentLabel.text = q > 1 ? "Uploading (\(q) in queue)…" : "Sending photo…"
            }
            self.refreshQueueUi()
            self.notifyGalleryChanged()
            if !currentTarget.isEmpty {
                self.scheduleDrain()
            }
        }
    }

    private func kickRetryQueue(delay: TimeInterval = 0) {
        DispatchQueue.main.async {
            self.retryWorkItem?.cancel()
            self.retryWorkItem = nil
            if delay > 0 {
                if self.pendingCount() > 0 && !self.currentTargetUrl().isEmpty {
                    let work = DispatchWorkItem { [weak self] in
                        self?.scheduleDrain()
                    }
                    self.retryWorkItem = work
                    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
                }
            } else {
                self.scheduleDrain()
            }
        }
    }

    private func scheduleDrain() {
        stateLock.lock()
        if drainQueued {
            stateLock.unlock()
            return
        }
        drainQueued = true
        stateLock.unlock()

        uploadQueue.async { [weak self] in
            self?.drainPendingQueue()
        }
    }

    private func drainPendingQueue() {
        stateLock.lock()
        drainQueued = false
        if isDraining {
            stateLock.unlock()
            return
        }
        isDraining = true
        stateLock.unlock()

        defer {
            stateLock.lock()
            isDraining = false
            stateLock.unlock()
        }

        _ = restoreGroup.wait(timeout: .now() + 5.0)

        let initialFiles = listPendingFiles()
        if initialFiles.isEmpty {
            DispatchQueue.main.async { self.refreshQueueUi() }
            return
        }

        let clean = cleanUrl(currentTargetUrl())
        if clean.isEmpty {
            DispatchQueue.main.async {
                self.lastSentLabel.text = "⏳ \(initialFiles.count) photo(s) queued — scan Laptop QR to send"
                self.refreshQueueUi()
            }
            return
        }

        stateLock.lock()
        let fails = consecutiveUploadFails
        stateLock.unlock()
        if fails > 0 || initialFiles.count > 2 {
            if !isLaptopReachable(cleanBaseUrl: clean) {
                let n = pendingCount()
                DispatchQueue.main.async {
                    self.lastSentLabel.text = "⏳ \(n) queued — waiting for laptop Wi-Fi…"
                    self.refreshQueueUi()
                    if n > 0 {
                        self.kickRetryQueue(delay: Self.retryDelaySec)
                    }
                }
                return
            }
        }

        let files = listPendingFiles()
        var madeProgress = false
        var urlChanged = false

        for (idx, file) in files.enumerated() {
            if !FileManager.default.fileExists(atPath: file.path) { continue }
            let sz = fileSizeBytes(file)
            if sz <= 0 {
                try? FileManager.default.removeItem(at: file)
                madeProgress = true
                markPhotoResult(path: file.path, success: false)
                continue
            }
            let liveClean = cleanUrl(currentTargetUrl())
            if liveClean.isEmpty || liveClean != clean {
                urlChanged = !liveClean.isEmpty
                break
            }

            let total = files.count
            DispatchQueue.main.async {
                self.lastSentLabel.text = total > 1 ? "📤 Sending \(idx + 1)/\(total) queued photos…" : "📤 Sending photo…"
            }

            let t0 = Date()
            let outcome = uploadFileToLaptop(cleanBaseUrl: clean, fileUrl: file)
            switch outcome {
            case .ok:
                madeProgress = true
                let elapsedMs = Int(Date().timeIntervalSince(t0) * 1000.0)
                let timeStr = formatTime()
                try? FileManager.default.removeItem(at: file)
                let remAfter = pendingCount()

                stateLock.lock()
                consecutiveUploadFails = 0
                sentPhotosCount += 1
                for p in sessionPhotos where p.pendingUrl?.path == file.path {
                    p.success = true
                    p.pendingUrl = nil
                    break
                }
                stateLock.unlock()

                DispatchQueue.main.async {
                    self.lastSentLabel.text = remAfter == 0
                        ? "Last photo sent at \(timeStr) (\(elapsedMs)ms)"
                        : "Sent at \(timeStr) (\(elapsedMs)ms) • \(remAfter) left…"
                    self.vibrateSuccess()
                    self.refreshQueueUi()
                    self.notifyGalleryChanged()
                    if let pv = self.previewingPhoto, !self.photoPreviewOverlay.isHidden, pv.pendingUrl == nil {
                        self.showPhotoPreview(pv)
                    }
                }

            case .tooBig:
                quarantineFile(file)
                madeProgress = true
                stateLock.lock()
                consecutiveUploadFails = 0
                stateLock.unlock()
                markPhotoResult(path: file.path, success: false)
                DispatchQueue.main.async {
                    self.lastSentLabel.text = "Skipped oversized photo (>80 MB, kept in local backup)"
                    self.showToast("Photo >80 MB kept in local backup; continuing queue")
                }

            case .retry:
                stateLock.lock()
                consecutiveUploadFails += 1
                stateLock.unlock()
                let rem = pendingCount()
                DispatchQueue.main.async {
                    self.lastSentLabel.text = "⏳ \(rem) queued — Wi-Fi lost, auto-retrying…"
                    self.refreshQueueUi()
                    if rem > 0 {
                        self.kickRetryQueue(delay: Self.retryDelaySec)
                    }
                }
                return
            }
        }

        if urlChanged {
            kickRetryQueue(delay: 0.15)
        } else if pendingCount() > 0 && !cleanUrl(currentTargetUrl()).isEmpty {
            kickRetryQueue(delay: madeProgress ? 0.25 : Self.retryDelaySec)
        }
    }

    private func markPhotoResult(path: String, success: Bool) {
        stateLock.lock()
        for p in sessionPhotos where p.pendingUrl?.path == path {
            p.success = success
            p.pendingUrl = nil
            break
        }
        stateLock.unlock()
        DispatchQueue.main.async {
            self.refreshQueueUi()
            self.notifyGalleryChanged()
        }
    }

    private func isLaptopReachable(cleanBaseUrl: String) -> Bool {
        guard let url = URL(string: "\(cleanBaseUrl)/hello") else { return false }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 2.5)
        req.httpMethod = "GET"
        req.setValue("close", forHTTPHeaderField: "Connection")

        let sema = DispatchSemaphore(value: 0)
        var ok = false
        let task = sessionFor(url: url).dataTask(with: req) { _, resp, err in
            if err == nil, let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                ok = true
            }
            sema.signal()
        }
        task.resume()
        if sema.wait(timeout: .now() + 3.0) == .timedOut {
            task.cancel()
            return false
        }
        return ok
    }

    private func uploadFileToLaptop(cleanBaseUrl: String, fileUrl: URL) -> UploadOutcome {
        let len = fileSizeBytes(fileUrl)
        if len <= 0 { return .retry }
        if len > Self.maxUploadBytes { return .tooBig }

        let encodedName = fileUrl.lastPathComponent.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? fileUrl.lastPathComponent
        guard let url = URL(string: "\(cleanBaseUrl)/photo?name=\(encodedName)&id=\(encodedName)") else { return .retry }

        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20.0)
        req.httpMethod = "POST"
        req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        req.setValue(fileUrl.lastPathComponent, forHTTPHeaderField: "X-Rove-Id")
        req.setValue("close", forHTTPHeaderField: "Connection")

        let sema = DispatchSemaphore(value: 0)
        var outcome: UploadOutcome = .retry
        let task = sessionFor(url: url).uploadTask(with: req, fromFile: fileUrl) { _, resp, err in
            if err == nil, let http = resp as? HTTPURLResponse {
                if (200...299).contains(http.statusCode) {
                    outcome = .ok
                } else if http.statusCode == 413 {
                    outcome = .tooBig
                }
            }
            sema.signal()
        }

        activeTaskLock.lock()
        activeUploadTask = task
        activeTaskLock.unlock()

        task.resume()
        let timedOut = sema.wait(timeout: .now() + Self.uploadWaitSeconds(bytes: len)) == .timedOut
        if timedOut { task.cancel() }

        activeTaskLock.lock()
        if activeUploadTask === task { activeUploadTask = nil }
        activeTaskLock.unlock()

        return timedOut ? .retry : outcome
    }

    private func uploadBytesToLaptop(baseUrl: String, bytes: Data) -> UploadOutcome {
        if Int64(bytes.count) > Self.maxUploadBytes { return .tooBig }
        let clean = cleanUrl(baseUrl)
        let ms = Int64(Date().timeIntervalSince1970 * 1000.0)
        let name = "rove_\(ms).jpg"
        guard let url = URL(string: "\(clean)/photo?name=\(name)") else { return .retry }

        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20.0)
        req.httpMethod = "POST"
        req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        req.setValue(name, forHTTPHeaderField: "X-Rove-Id")
        req.setValue("close", forHTTPHeaderField: "Connection")

        let sema = DispatchSemaphore(value: 0)
        var outcome: UploadOutcome = .retry
        let task = sessionFor(url: url).uploadTask(with: req, from: bytes) { _, resp, err in
            if err == nil, let http = resp as? HTTPURLResponse {
                if (200...299).contains(http.statusCode) {
                    outcome = .ok
                } else if http.statusCode == 413 {
                    outcome = .tooBig
                }
            }
            sema.signal()
        }
        task.resume()
        if sema.wait(timeout: .now() + Self.uploadWaitSeconds(bytes: Int64(bytes.count))) == .timedOut {
            task.cancel()
            return .retry
        }
        return outcome
    }

    // MARK: - UI Refresh & Haptics

    private func refreshQueueUi() {
        let pending = pendingCount()
        let staged = stagedCount()
        stateLock.lock()
        let sent = sentPhotosCount
        let hasUrl = !targetUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        stateLock.unlock()

        if staged > 0 {
            stagedBannerLabel.text = "\(staged) shot(s) waiting to pick"
            stagedBanner.isHidden = false
        } else {
            stagedBanner.isHidden = true
        }

        if pending > 0 {
            let stPart = staged > 0 ? " • \(staged) Pick" : ""
            statsCountLabel.text = "\(sent) Sent • \(pending) Queued\(stPart)"
            statsCountLabel.textColor = UIColor(hex: "#F59E0B")
            pendingBannerLabel.text = hasUrl
                ? "\(pending) photo(s) queued — auto-uploads on Wi-Fi"
                : "\(pending) photo(s) queued — scan Laptop QR to send"
            pendingBanner.isHidden = false
            galleryRetryBtn.setTitle("Retry (\(pending))", for: .normal)
            galleryRetryBtn.isHidden = false
            pocketStatsLabel.text = "Sent: \(sent) • Queued: \(pending)"
        } else if staged > 0 {
            statsCountLabel.text = "\(sent) Sent • \(staged) To Pick"
            statsCountLabel.textColor = UIColor(hex: "#818CF8")
            pendingBanner.isHidden = true
            galleryRetryBtn.isHidden = true
            pocketStatsLabel.text = "Sent: \(sent) • To Pick: \(staged)"
        } else {
            statsCountLabel.text = "\(sent) Photos Sent"
            statsCountLabel.textColor = UIColor(hex: "#2EA66B")
            pendingBanner.isHidden = true
            galleryRetryBtn.isHidden = true
            pocketStatsLabel.text = "Sent: \(sent)"
        }
    }

    private func filteredGalleryPhotos() -> [SessionPhoto] {
        stateLock.lock()
        let all = sessionPhotos
        stateLock.unlock()
        switch galleryFilter {
        case 1: return all.filter { $0.isStaged }
        case 2: return all.filter { $0.success }
        default: return all
        }
    }

    private func notifyGalleryChanged() {
        stateLock.lock()
        let all = sessionPhotos
        stateLock.unlock()

        let pickCnt = all.filter { $0.isStaged }.count
        let sentCnt = all.filter { $0.success }.count
        let shown = filteredGalleryPhotos()

        galleryTitleLabel.text = "Photos (\(all.count))"
        galleryFilterAllBtn.setTitle("All (\(all.count))", for: .normal)
        galleryFilterPickBtn.setTitle("To Pick (\(pickCnt))", for: .normal)
        galleryFilterSentBtn.setTitle("Sent (\(sentCnt))", for: .normal)

        let filterBtns = [galleryFilterAllBtn, galleryFilterPickBtn, galleryFilterSentBtn]
        for (i, b) in filterBtns.enumerated() {
            let active = (i == galleryFilter)
            b.backgroundColor = UIColor(hex: active ? (i == 1 ? "#4F46E5" : "#D9462F") : "#17171F")
            b.setTitleColor(active ? .white : UIColor(hex: "#9B97A8"), for: .normal)
        }

        gallerySelectBtn.setTitle(gallerySelectMode ? "Done" : "Select", for: .normal)
        gallerySelectBtn.backgroundColor = UIColor(hex: gallerySelectMode ? "#4F46E5" : "#22222E")
        gallerySelectBtn.setTitleColor(.white, for: .normal)

        let selCount = selectedPhotoKeys.count
        galleryBatchBar.isHidden = !gallerySelectMode
        galleryBatchSendBtn.setTitle("Send (\(selCount))", for: .normal)
        galleryBatchSendBtn.isEnabled = selCount > 0
        galleryBatchSendBtn.alpha = selCount > 0 ? 1.0 : 0.45
        galleryBatchDiscardBtn.setTitle("Discard (\(selCount))", for: .normal)
        galleryBatchDiscardBtn.isEnabled = selCount > 0
        galleryBatchDiscardBtn.alpha = selCount > 0 ? 1.0 : 0.45

        galleryCollectionView.contentInset = UIEdgeInsets(top: 0, left: 0, bottom: gallerySelectMode ? 70 : 10, right: 0)
        galleryEmptyLabel.isHidden = !shown.isEmpty
        galleryCollectionView.isHidden = shown.isEmpty
        galleryCollectionView.reloadData()
    }

    private func sendStagedPhotos(_ photos: [SessionPhoto]) {
        let clean = cleanUrl(currentTargetUrl())
        if clean.isEmpty {
            showToast("Scan Laptop QR code first to send picks")
            startQrScanner()
            return
        }
        ingestQueue.async { [weak self] in
            guard let self = self else { return }
            var moved = 0
            for p in photos {
                guard let src = p.stagedUrl, FileManager.default.fileExists(atPath: src.path),
                      let data = try? Data(contentsOf: src), !data.isEmpty,
                      let pending = self.savePendingPhotoFile(data) else { continue }
                try? FileManager.default.removeItem(at: src)
                self.stateLock.lock()
                p.stagedUrl = nil
                p.pendingUrl = pending
                self.stateLock.unlock()
                moved += 1
            }
            DispatchQueue.main.async {
                if moved > 0 {
                    self.showToast("Queued \(moved) photo(s) to Laptop Desk")
                    self.refreshQueueUi()
                    self.notifyGalleryChanged()
                    self.kickRetryQueue(delay: 0)
                }
            }
        }
    }

    private func discardPhotos(_ photos: [SessionPhoto]) {
        let keys = Set(photos.map { $0.uniqueKey })
        stateLock.lock()
        for p in photos {
            if let s = p.stagedUrl { try? FileManager.default.removeItem(at: s) }
            if let u = p.pendingUrl { try? FileManager.default.removeItem(at: u) }
            try? FileManager.default.removeItem(at: p.thumbUrl)
        }
        sessionPhotos.removeAll { keys.contains($0.uniqueKey) }
        stateLock.unlock()
        selectedPhotoKeys.subtract(keys)
        refreshQueueUi()
        notifyGalleryChanged()
        showToast("Removed \(photos.count) photo(s)")
    }

    @objc private func sendAllStagedTapped() {
        stateLock.lock()
        let staged = sessionPhotos.filter { $0.isStaged }
        stateLock.unlock()
        if staged.isEmpty {
            refreshQueueUi()
            return
        }
        sendStagedPhotos(staged)
    }

    @objc private func gallerySendSelectedTapped() {
        let targets = filteredGalleryPhotos().filter { selectedPhotoKeys.contains($0.uniqueKey) }
        let staged = targets.filter { $0.isStaged }
        if !staged.isEmpty {
            sendStagedPhotos(staged)
            gallerySelectMode = false
            selectedPhotoKeys.removeAll()
            notifyGalleryChanged()
            return
        }
        // Re-send already-sent shots by copying studioUrl to pending queue
        let reSend = targets.compactMap { $0.editableUrl }
        if !reSend.isEmpty {
            let clean = cleanUrl(currentTargetUrl())
            if clean.isEmpty { showToast("Scan Laptop QR first"); startQrScanner(); return }
            ingestQueue.async { [weak self] in
                guard let self = self else { return }
                var n = 0
                for u in reSend {
                    if let d = try? Data(contentsOf: u), !d.isEmpty, self.savePendingPhotoFile(d) != nil { n += 1 }
                }
                DispatchQueue.main.async {
                    if n > 0 {
                        self.showToast("Re-queued \(n) photo(s) to Laptop Desk")
                        self.refreshQueueUi()
                        self.kickRetryQueue(delay: 0)
                    }
                }
            }
        }
        gallerySelectMode = false
        selectedPhotoKeys.removeAll()
        notifyGalleryChanged()
    }

    @objc private func galleryDiscardSelectedTapped() {
        let targets = filteredGalleryPhotos().filter { selectedPhotoKeys.contains($0.uniqueKey) }
        guard !targets.isEmpty else { return }
        discardPhotos(targets)
        gallerySelectMode = false
        selectedPhotoKeys.removeAll()
        notifyGalleryChanged()
    }

    private func vibrateSuccess() {
        guard currentPrefs().vibrate else { return }
        hapticGenerator.notificationOccurred(.success)
        hapticGenerator.prepare()
        AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
    }

    // MARK: - Actions

    @objc private func testConnectionTapped() {
        dismissKeyboard()
        testConnection()
    }

    private func testConnection() {
        let raw = (laptopInput.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else {
            showToast("Please enter or scan the laptop URL")
            return
        }
        let cleaned = cleanUrl(raw)
        setTargetUrl(cleaned)
        laptopInput.text = cleaned
        savePrefs()

        connectionStatusLabel.text = "Testing connection to \(cleaned)…"
        connectionStatusLabel.textColor = UIColor(hex: "#6B666C")

        guard let pingUrl = URL(string: "\(cleaned)/hello") else {
            connectionStatusLabel.text = "❌ Invalid laptop URL"
            connectionStatusLabel.textColor = UIColor(hex: "#C93D27")
            return
        }

        var req = URLRequest(url: pingUrl, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4.5)
        req.httpMethod = "GET"
        req.setValue("close", forHTTPHeaderField: "Connection")

        sessionFor(url: pingUrl).dataTask(with: req) { [weak self] _, resp, err in
            guard let self = self else { return }
            var ok = false
            var msg = ""
            if let err = err {
                let nsErr = err as NSError
                if nsErr.domain == NSURLErrorDomain && (nsErr.code == NSURLErrorNotConnectedToInternet || nsErr.code == NSURLErrorCannotConnectToHost || nsErr.code == NSURLErrorNetworkConnectionLost) {
                    msg = "Could not reach laptop (\(err.localizedDescription)). Confirm same Wi-Fi and allow Local Network in iPhone Settings."
                } else {
                    msg = "Could not reach laptop: \(err.localizedDescription)"
                }
            } else if let http = resp as? HTTPURLResponse {
                ok = (200...299).contains(http.statusCode)
                msg = ok ? "Connected! Laptop ready." : "Laptop answered HTTP \(http.statusCode)"
            } else {
                msg = "Could not reach laptop"
            }

            DispatchQueue.main.async {
                self.connectionStatusLabel.text = ok ? "✅ \(msg)" : "❌ \(msg)"
                self.connectionStatusLabel.textColor = ok ? UIColor(hex: "#2EA66B") : UIColor(hex: "#C93D27")
                self.showToast(msg)
                self.refreshQueueUi()
                if ok { self.syncDeskPrinterState(cleaned) }
                if self.pendingCount() > 0 {
                    self.kickRetryQueue(delay: ok ? 0.1 : Self.retryDelaySec)
                }
            }
        }.resume()
    }

    /// The laptop Photographer Desk's "My presets" (from /rove-state), offered in the Studio editor. Main thread only.
    private var deskEditPresets: [DeskEditPreset] = []

    private static func parseDeskEditPresets(_ j: [String: Any]) -> [DeskEditPreset] {
        guard let arr = j["editPresets"] as? [[String: Any]] else { return [] }
        var out: [DeskEditPreset] = []
        for p in arr.prefix(30) {
            let id = (p["id"] as? String) ?? ""
            let name = ((p["name"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard PhotoEdit.isDeskPresetId(id), !name.isEmpty else { continue }
            var adj: [String: Int] = [:]
            for (k, v) in (p["adj"] as? [String: Any]) ?? [:] {
                if let n = v as? NSNumber { adj[k] = max(-100, min(100, n.intValue)) }
            }
            out.append(DeskEditPreset(id: id, name: String(name.prefix(30)), adj: adj))
        }
        return out
    }

    private func syncDeskPrinterState(_ baseUrl: String, onPresets: (() -> Void)? = nil) {
        let clean = cleanUrl(baseUrl)
        guard !clean.isEmpty, let url = URL(string: "\(clean)/rove-state") else { return }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 3.5)
        req.httpMethod = "GET"
        sessionFor(url: url).dataTask(with: req) { [weak self] data, resp, _ in
            guard let self = self else { return }
            if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let d = data,
               let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
                let presets = RovingBridgeViewController.parseDeskEditPresets(j)
                DispatchQueue.main.async {
                    self.deskEditPresets = presets
                    onPresets?()
                }
                let pName = (j["printerName"] as? String) ?? ""
                let list = (j["printers"] as? [String]) ?? []
                self.printerManager.updateDeskInfo(url: clean, printerName: pName, printers: list)
            } else {
                self.printerManager.updateDeskInfo(url: clean, printerName: "", printers: [])
            }
        }.resume()
    }

    @objc private func pasteFromClipboard() {
        if let str = UIPasteboard.general.string?.trimmingCharacters(in: .whitespacesAndNewlines), !str.isEmpty {
            laptopInput.text = str
            testConnection()
        } else {
            showToast("Clipboard is empty")
        }
    }

    @objc private func retryPendingNow() {
        let inputText = (laptopInput.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let clean = cleanUrl(inputText.isEmpty ? currentTargetUrl() : inputText)
        guard !clean.isEmpty else {
            showToast("Scan the Photographer Desk QR code on your laptop first!")
            return
        }
        if clean != currentTargetUrl() {
            setTargetUrl(clean)
            laptopInput.text = clean
            savePrefs()
        }
        let pending = pendingCount()
        guard pending > 0 else {
            refreshQueueUi()
            showToast("No pending photos to send")
            return
        }
        lastSentLabel.text = "🔄 Retrying \(pending) queued photo(s)…"
        kickRetryQueue(delay: 0)
    }

    @objc private func openLaptopQueue() {
        let raw = (laptopInput.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let chosen = raw.isEmpty ? currentTargetUrl() : raw
        guard !chosen.isEmpty else {
            showToast("Connect to laptop first by scanning the Photographer Desk QR code")
            return
        }
        let clean = cleanUrl(chosen)
        let targetWeb = (clean.contains("/send/") && !clean.hasSuffix("/photos")) ? "\(clean)/photos" : clean
        guard let url = URL(string: targetWeb) else {
            showToast("Invalid laptop queue URL")
            return
        }
        let safari = SFSafariViewController(url: url)
        present(safari, animated: true)
    }

    private func triggerAnyCapture(completion: @escaping (Data?, String?) -> Void) {
        let useWifi = wirelessCamera.isConnected()
        let useUsb = IccCameraHelper.shared.isCameraOpen()
        guard useWifi || useUsb else {
            completion(nil, "No USB or wireless camera connected")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            if useWifi {
                if let bytes = self.wirelessCamera.triggerCapture(), !bytes.isEmpty {
                    self.enqueueCapturedPhoto(bytes)
                    completion(bytes, nil)
                } else {
                    let err = self.wirelessCamera.lastStatusError()
                    completion(nil, err.isEmpty ? "Wireless camera did not return a photo" : err)
                }
            } else {
                do {
                    let bytes = try IccCameraHelper.shared.triggerRovingCapture()
                    if !bytes.isEmpty {
                        self.enqueueCapturedPhoto(bytes)
                        completion(bytes, nil)
                    } else {
                        completion(nil, "Shutter refused or no photo returned")
                    }
                } catch {
                    completion(nil, error.localizedDescription)
                }
            }
        }
    }

    @objc private func testShutterTrigger() {
        guard wirelessCamera.isConnected() || IccCameraHelper.shared.isCameraOpen() else {
            showToast("No USB or wireless camera connected")
            return
        }
        triggerButton.isEnabled = false
        triggerButton.setTitle("Capturing…", for: .normal)
        triggerAnyCapture { [weak self] bytes, err in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.triggerButton.isEnabled = self.wirelessCamera.isConnected() || IccCameraHelper.shared.isCameraOpen()
                self.triggerButton.setTitle("Test Shutter", for: .normal)
                if bytes != nil && bytes?.isEmpty == false {
                    self.showToast("Photo snapped!")
                } else {
                    self.showToast(err ?? "Shutter failed")
                }
            }
        }
    }

    // MARK: - RovingStudioDelegate & iPhone Camera Fallback

    func studioIsUsbCameraConnected() -> Bool {
        return IccCameraHelper.shared.isCameraOpen()
    }

    func studioUsbCameraName() -> String {
        return IccCameraHelper.shared.cameraName()
    }

    func studioFetchUsbLiveFrame() -> Data? {
        return IccCameraHelper.shared.fetchRovingLiveFrame()
    }

    func studioSetUsbLiveView(_ on: Bool) {
        IccCameraHelper.shared.setRovingLiveView(on)
    }

    func studioTriggerAnyCapture(completion: @escaping (Data?, String?) -> Void) {
        triggerAnyCapture(completion: completion)
    }

    func studioLaunchQrScanner() {
        startQrScanner()
    }

    func studioLaunchPhoneCamera() {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            showToast("Phone camera is not available on this device")
            return
        }
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = self
        present(picker, animated: true)
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        picker.dismiss(animated: true)
        if let img = info[.originalImage] as? UIImage, let data = img.jpegData(compressionQuality: 0.92) {
            enqueueCapturedPhoto(data)
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
    }

    func studioSendPhotoToLaptopDesk(url: URL, edit: PhotoEdit) {
        let clean = cleanUrl(currentTargetUrl())
        guard !clean.isEmpty else {
            showToast("Scan the Laptop Photographer Desk QR code first")
            startQrScanner()
            return
        }
        // With a laptop "My preset" picked, only the crop is baked here: the desk applies the real preset (named in the file).
        let deskPresetId = edit.laptopPresetId
        let sendEdit = deskPresetId.isEmpty ? edit : edit.resetTone()
        ingestQueue.async { [weak self] in
            guard let self = self else { return }
            let raw: Data?
            if sendEdit.hasAnyEdits {
                raw = self.printerManager.renderBakedEditJpeg(sourceUrl: url, edit: sendEdit) ?? (try? Data(contentsOf: url))
            } else {
                raw = try? Data(contentsOf: url)
            }
            guard var bytes = raw, !bytes.isEmpty else { return }
            // "✨ Skin & Masks": the look rides in the photo for the laptop (DeskLook in SnapseedCropCanvasView.swift).
            if DeskLook.hasLook(edit.deskLook) {
                let src = DeskLook.uprightSize(CGImageSourceCreateWithURL(url as CFURL, nil))
                let out = DeskLook.uprightSize(CGImageSourceCreateWithData(bytes as CFData, nil))
                let cropped = sendEdit.hasAnyEdits && sendEdit.hasCropEdits
                bytes = DeskLook.embedInJpeg(bytes, look: DeskLook.forDesk(edit.deskLook, edit: sendEdit, src: src, out: out, cropped: cropped))
            }
            guard self.savePendingPhotoFile(bytes, deskPresetId: deskPresetId) != nil else { return }
            DispatchQueue.main.async {
                self.showToast("📤 Queued for Laptop Photographer Desk!")
                self.refreshQueueUi()
                self.kickRetryQueue(delay: 0)
            }
        }
    }

    func studioPresenterViewController() -> UIViewController {
        return self
    }

    func studioDeskEditPresets() -> [DeskEditPreset] {
        return deskEditPresets
    }

    func studioRefreshDeskEditPresets(_ onDone: @escaping () -> Void) {
        let t = currentTargetUrl()
        if !cleanUrl(t).isEmpty { syncDeskPrinterState(t, onPresets: onDone) }
    }

    func studioShowToast(_ message: String) {
        showToast(message)
    }

    func studioOpenSessionGallery() {
        showGalleryOverlay()
    }

    @objc private func clearSessionGallery() {
        let pending = pendingCount()
        let staged = stagedCount()
        if pending > 0 || staged > 0 {
            let alert = UIAlertController(
                title: "Unsent Photos on Phone",
                message: "\(staged) waiting to pick · \(pending) queued to upload.",
                preferredStyle: .alert
            )
            alert.addAction(UIAlertAction(title: "Clear Sent Only", style: .default) { [weak self] _ in
                guard let self = self else { return }
                self.stateLock.lock()
                self.sessionPhotos.removeAll { p in
                    if p.success || (!p.isQueued && !p.isStaged) {
                        try? FileManager.default.removeItem(at: p.thumbUrl)
                        return true
                    }
                    return false
                }
                self.stateLock.unlock()
                self.notifyGalleryChanged()
                self.refreshQueueUi()
                self.showToast("Cleared sent photos; kept unsent")
            })
            alert.addAction(UIAlertAction(title: "Delete All", style: .destructive) { [weak self] _ in
                guard let self = self else { return }
                for f in self.listPendingFiles() { try? FileManager.default.removeItem(at: f) }
                for f in self.listStagedFiles() { try? FileManager.default.removeItem(at: f) }
                self.stateLock.lock()
                for p in self.sessionPhotos {
                    try? FileManager.default.removeItem(at: p.thumbUrl)
                    if let pu = p.pendingUrl { try? FileManager.default.removeItem(at: pu) }
                    if let su = p.stagedUrl { try? FileManager.default.removeItem(at: su) }
                }
                self.sessionPhotos.removeAll()
                self.stateLock.unlock()
                self.selectedPhotoKeys.removeAll()
                self.notifyGalleryChanged()
                self.refreshQueueUi()
                self.showToast("All session photos cleared")
            })
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            present(alert, animated: true)
            return
        }

        stateLock.lock()
        for p in sessionPhotos { try? FileManager.default.removeItem(at: p.thumbUrl) }
        sessionPhotos.removeAll()
        stateLock.unlock()
        selectedPhotoKeys.removeAll()
        notifyGalleryChanged()
        refreshQueueUi()
        showToast("Session photos cleared")
    }

    // MARK: - UICollectionViewDataSource & Delegate

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        return filteredGalleryPhotos().count
    }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: PhotoGridCell.reuseId, for: indexPath) as! PhotoGridCell
        let list = filteredGalleryPhotos()
        if indexPath.item < list.count {
            let photo = list[indexPath.item]
            let isSel = selectedPhotoKeys.contains(photo.uniqueKey)
            cell.configure(
                with: photo,
                selectMode: gallerySelectMode,
                selected: isSel,
                onEditTap: { [weak self] in self?.openPhotoInLightroomEditor(photo) }
            )
        }
        return cell
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        let list = filteredGalleryPhotos()
        guard indexPath.item < list.count else { return }
        let photo = list[indexPath.item]
        if gallerySelectMode {
            if selectedPhotoKeys.contains(photo.uniqueKey) {
                selectedPhotoKeys.remove(photo.uniqueKey)
            } else {
                selectedPhotoKeys.insert(photo.uniqueKey)
            }
            notifyGalleryChanged()
        } else {
            showPhotoPreview(photo)
        }
    }

    func collectionView(_ collectionView: UICollectionView, layout collectionViewLayout: UICollectionViewLayout, sizeForItemAt indexPath: IndexPath) -> CGSize {
        let cols: CGFloat = collectionView.bounds.width > 560 ? 5 : 3
        let spacing: CGFloat = 8
        let totalSpacing = spacing * (cols - 1)
        let w = floor((collectionView.bounds.width - totalSpacing) / cols)
        return CGSize(width: max(68, w), height: max(96, w * 1.08))
    }
}

// MARK: - Gallery Grid Cell

private final class PhotoGridCell: UICollectionViewCell {
    static let reuseId = "PhotoGridCell"

    private let imageView = UIImageView()
    private let orientBadge = PaddingLabel(inset: UIEdgeInsets(top: 2, left: 5, bottom: 2, right: 5))
    private let editBtn = UIButton(type: .system)
    private let badge = PaddingLabel(inset: UIEdgeInsets(top: 2, left: 6, bottom: 2, right: 6))
    private var onEditTap: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.backgroundColor = UIColor(hex: "#0D0D13")
        contentView.layer.cornerRadius = 12
        contentView.layer.borderWidth = 1
        contentView.layer.borderColor = UIColor(hex: "#292938").cgColor
        contentView.layer.masksToBounds = true

        imageView.contentMode = .scaleAspectFit
        imageView.clipsToBounds = true
        imageView.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(imageView)

        orientBadge.font = .boldSystemFont(ofSize: 9.5)
        orientBadge.textColor = .white
        orientBadge.backgroundColor = UIColor(hex: "#17171F").withAlphaComponent(0.86)
        orientBadge.layer.cornerRadius = 5
        orientBadge.layer.masksToBounds = true
        orientBadge.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(orientBadge)

        editBtn.setTitle("✎", for: .normal)
        editBtn.setTitleColor(.white, for: .normal)
        editBtn.titleLabel?.font = .boldSystemFont(ofSize: 13)
        editBtn.backgroundColor = UIColor(hex: "#13131A").withAlphaComponent(0.88)
        editBtn.layer.cornerRadius = 14
        editBtn.layer.borderWidth = 1
        editBtn.layer.borderColor = UIColor.white.withAlphaComponent(0.28).cgColor
        editBtn.translatesAutoresizingMaskIntoConstraints = false
        editBtn.addTarget(self, action: #selector(editTapped), for: .touchUpInside)
        contentView.addSubview(editBtn)

        badge.font = .boldSystemFont(ofSize: 9.5)
        badge.textColor = .white
        badge.layer.cornerRadius = 6
        badge.layer.masksToBounds = true
        badge.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(badge)

        NSLayoutConstraint.activate([
            imageView.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 2),
            imageView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 2),
            imageView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -2),
            imageView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -22),

            orientBadge.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 5),
            orientBadge.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 5),

            editBtn.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 4),
            editBtn.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -4),
            editBtn.widthAnchor.constraint(equalToConstant: 28),
            editBtn.heightAnchor.constraint(equalToConstant: 28),

            badge.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 4),
            badge.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -4)
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    @objc private func editTapped() {
        onEditTap?()
    }

    func configure(
        with photo: RovingBridgeViewController.SessionPhoto,
        selectMode: Bool,
        selected: Bool,
        onEditTap: @escaping () -> Void
    ) {
        self.onEditTap = onEditTap
        imageView.image = UIImage(contentsOfFile: photo.thumbUrl.path)

        contentView.layer.borderWidth = selected ? 2.5 : 1
        contentView.layer.borderColor = UIColor(hex: selected ? "#D9462F" : "#292938").cgColor

        if selectMode {
            orientBadge.text = selected ? "✓" : "○"
            orientBadge.backgroundColor = UIColor(hex: selected ? "#D9462F" : "#17171F").withAlphaComponent(0.92)
            orientBadge.isHidden = false
            editBtn.isHidden = true
        } else {
            orientBadge.text = photo.orient
            orientBadge.backgroundColor = UIColor(hex: "#17171F").withAlphaComponent(0.86)
            orientBadge.isHidden = photo.orient.isEmpty
            editBtn.isHidden = (photo.editableUrl == nil)
        }

        if photo.isStaged {
            badge.text = "\(photo.timeStr) Pick"
            badge.backgroundColor = UIColor(hex: "#4F46E5").withAlphaComponent(0.9)
        } else if photo.success {
            badge.text = "\(photo.timeStr) ✓"
            badge.backgroundColor = UIColor(hex: "#1B7358").withAlphaComponent(0.9)
        } else if photo.isQueued {
            badge.text = "\(photo.timeStr) ⏳"
            badge.backgroundColor = UIColor(hex: "#D97706").withAlphaComponent(0.9)
        } else {
            badge.text = "\(photo.timeStr) ✗"
            badge.backgroundColor = UIColor(hex: "#B91C1C").withAlphaComponent(0.9)
        }
    }
}

// MARK: - Native QR Code Scanner

private final class RovingQrScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {

    var onScanned: ((String) -> Void)?

    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "com.photobooth4u.roving.qr", qos: .userInitiated)
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var didFinish = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        let preview = AVCaptureVideoPreviewLayer(session: session)
        preview.videoGravity = .resizeAspectFill
        preview.frame = view.bounds
        view.layer.addSublayer(preview)
        previewLayer = preview

        let reticle = UIView()
        reticle.layer.borderColor = UIColor(hex: "#2EA66B").cgColor
        reticle.layer.borderWidth = 3
        reticle.layer.cornerRadius = 18
        reticle.backgroundColor = .clear
        reticle.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(reticle)

        let prompt = PaddingLabel(inset: UIEdgeInsets(top: 10, left: 16, bottom: 10, right: 16))
        prompt.text = "Point camera at Laptop Photographer Desk QR or Print Station QR"
        prompt.font = .boldSystemFont(ofSize: 14)
        prompt.textColor = .white
        prompt.backgroundColor = UIColor.black.withAlphaComponent(0.7)
        prompt.layer.cornerRadius = 12
        prompt.layer.masksToBounds = true
        prompt.textAlignment = .center
        prompt.numberOfLines = 0
        prompt.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(prompt)

        let cancelBtn = UIButton(type: .system)
        cancelBtn.setTitle("Cancel", for: .normal)
        cancelBtn.setTitleColor(.white, for: .normal)
        cancelBtn.titleLabel?.font = .boldSystemFont(ofSize: 15)
        cancelBtn.backgroundColor = UIColor.black.withAlphaComponent(0.75)
        cancelBtn.layer.cornerRadius = 22
        cancelBtn.translatesAutoresizingMaskIntoConstraints = false
        cancelBtn.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)
        view.addSubview(cancelBtn)

        NSLayoutConstraint.activate([
            reticle.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            reticle.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -20),
            reticle.widthAnchor.constraint(equalToConstant: 240),
            reticle.heightAnchor.constraint(equalToConstant: 240),

            prompt.bottomAnchor.constraint(equalTo: reticle.topAnchor, constant: -20),
            prompt.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            prompt.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24),
            prompt.centerXAnchor.constraint(equalTo: view.centerXAnchor),

            cancelBtn.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
            cancelBtn.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            cancelBtn.widthAnchor.constraint(equalToConstant: 140),
            cancelBtn.heightAnchor.constraint(equalToConstant: 44)
        ])

        configureCaptureSession()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
        if let conn = previewLayer?.connection, conn.isVideoOrientationSupported,
           let io = view.window?.windowScene?.interfaceOrientation {
            switch io {
            case .landscapeLeft: conn.videoOrientation = .landscapeLeft
            case .landscapeRight: conn.videoOrientation = .landscapeRight
            case .portraitUpsideDown: conn.videoOrientation = .portraitUpsideDown
            default: conn.videoOrientation = .portrait
            }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        sessionQueue.async { [weak self] in
            if self?.session.isRunning == true {
                self?.session.stopRunning()
            }
        }
    }

    private func configureCaptureSession() {
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            guard let device = AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: device),
                  self.session.canAddInput(input) else {
                DispatchQueue.main.async {
                    self.dismiss(animated: true)
                }
                return
            }
            self.session.beginConfiguration()
            self.session.addInput(input)

            let meta = AVCaptureMetadataOutput()
            if self.session.canAddOutput(meta) {
                self.session.addOutput(meta)
                meta.setMetadataObjectsDelegate(self, queue: .main)
                meta.metadataObjectTypes = [.qr]
            }
            self.session.commitConfiguration()
            self.session.startRunning()
        }
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard !didFinish else { return }
        guard let obj = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
              let val = obj.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
              !val.isEmpty else { return }
        didFinish = true
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        sessionQueue.async { [weak self] in
            self?.session.stopRunning()
        }
        dismiss(animated: true) { [weak self] in
            self?.onScanned?(val)
        }
    }

    @objc private func cancelTapped() {
        didFinish = true
        sessionQueue.async { [weak self] in
            self?.session.stopRunning()
        }
        dismiss(animated: true)
    }
}

// MARK: - Helpers

private final class PaddingLabel: UILabel {
    private let inset: UIEdgeInsets

    init(inset: UIEdgeInsets) {
        self.inset = inset
        super.init(frame: .zero)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    override func drawText(in rect: CGRect) {
        super.drawText(in: rect.inset(by: inset))
    }

    override var intrinsicContentSize: CGSize {
        let s = super.intrinsicContentSize
        return CGSize(width: s.width + inset.left + inset.right, height: s.height + inset.top + inset.bottom)
    }
}

private extension UIColor {
    convenience init(hex: String) {
        var cleaned = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.hasPrefix("#") { cleaned.removeFirst() }
        var rgb: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&rgb)
        let r = CGFloat((rgb >> 16) & 0xFF) / 255.0
        let g = CGFloat((rgb >> 8) & 0xFF) / 255.0
        let b = CGFloat(rgb & 0xFF) / 255.0
        self.init(red: r, green: g, blue: b, alpha: 1.0)
    }
}
