import UIKit
import WebKit
import AVFoundation
import CoreImage
import ImageIO

/**
 * photobooth4u — Laptop Guest Screen + Camera Bridge on iPad.
 *
 * The iPad version of Android's GuestBridgeActivity. The laptop app (or Print Helper) runs the booth; this iPad shows the
 * guest screen and is the camera. It speaks the same protocol as the Android tablet (desktop/lib/guest-bridge.mjs):
 *   - GET  <base>/hello                      pairing check
 *   - WKWebView loads <base>/guest           the guest screen (the page talks to the laptop over its own WebSocket)
 *   - WebSocket <base>/ws?role=cam           "hello" / "status" JSON, binary JPEG live frames (~20 fps)
 *                                            laptop sends {type:"capture",id}, "switchCam", "setFacing", "live"
 *   - POST <base>/cam/shot?id=<id>           the full-size photo for a capture
 * The page calls window.__PBTabletBridge.setPreviewRect(...) to place the live camera picture under its frame, and
 * window.__PBVoice to speak the countdown with the iPad's own voices; both are injected below.
 *
 * Wi-Fi only: an iPad cannot join a Windows laptop over USB tethering like an Android tablet can.
 */
final class GuestBridgeViewController: UIViewController {

    var onDismiss: (() -> Void)?

    private static let keyBaseUrl = "pb_bridge_base_url"
    private static let keyFacing = "pb_bridge_cam_facing"
    private static let frameIntervalSec: CFTimeInterval = 0.045   // ~22 fps, same as Android
    private static let liveMaxWidth: CGFloat = 960
    private static let stillMaxWidth: CGFloat = 3264

    // MARK: UI
    private let previewHost = UIView()
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var webView: WKWebView!
    private let pairingLayer = UIView()
    private let urlField = UITextField()
    private let statusLabel = UILabel()
    private let connectBtn = UIButton(type: .system)
    private let facingBtn = UIButton(type: .system)
    private let menuCorner = UIView()

    // MARK: Session state (main thread)
    private var sessionActive = false
    private var activeBase = ""
    private var lastCandidates: [String] = []
    private var desiredFacing = "front"
    private var pvRect = CGRect.zero
    private var pvVisible = false
    private var pvMirror = true
    private var webRetry: DispatchWorkItem?

    // MARK: Camera
    private let captureSession = AVCaptureSession()
    private let camQueue = DispatchQueue(label: "com.photobooth4u.bridge.cam", qos: .userInitiated)
    private let encodeQueue = DispatchQueue(label: "com.photobooth4u.bridge.encode", qos: .userInitiated)
    private let videoOut = AVCaptureVideoDataOutput()
    private let photoOut = AVCapturePhotoOutput()
    private var camInput: AVCaptureDeviceInput?
    private var camConfigured = false
    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    private let stateLock = NSLock()
    private var lastFrameAt: CFTimeInterval = 0
    private var encoding = false
    private var latestJpeg: Data?
    private var liveSize = CGSize(width: 960, height: 720)
    private var reportedSize = CGSize.zero
    private var pendingShotId: String?
    private var pendingShotTimeout: DispatchWorkItem?
    private var photoDelegates: [Int64: PhotoDelegate] = [:]
    private var orientation: AVCaptureVideoOrientation = .landscapeRight

    // MARK: WebSocket
    private lazy var urlSession: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 12
        cfg.waitsForConnectivity = false
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: cfg, delegate: self.wsDelegate, delegateQueue: nil)
    }()
    private lazy var wsDelegate = WsDelegate(owner: self)
    private var wsTask: URLSessionWebSocketTask?
    private var wsGen = 0
    private var wsOpen = false
    private var wsSending = false

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.96, green: 0.945, blue: 0.918, alpha: 1)   // #F5F1EA
        desiredFacing = UserDefaults.standard.string(forKey: Self.keyFacing) == "back" ? "back" : "front"
        buildSessionViews()
        buildPairingUi(saved: UserDefaults.standard.string(forKey: Self.keyBaseUrl) ?? "")
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(appBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(appForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        webView?.frame = view.bounds
        updateOrientation()
        layoutPreview()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        UIApplication.shared.isIdleTimerDisabled = true
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed || presentingViewController == nil {
            stopSession()
            urlSession.invalidateAndCancel()   // the session holds its delegate until invalidated
            UIApplication.shared.isIdleTimerDisabled = false
            NotificationCenter.default.removeObserver(self)
            let cb = onDismiss
            onDismiss = nil
            cb?()
        }
    }

    // MARK: - Views

    private func buildSessionViews() {
        previewHost.isHidden = true
        previewHost.clipsToBounds = true
        previewHost.backgroundColor = .black
        view.addSubview(previewHost)

        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        let ucc = WKUserContentController()
        let proxy = ScriptProxy(owner: self)
        ucc.add(proxy, name: "pbBridgeRect")
        ucc.add(proxy, name: "pbBridgeVoice")
        ucc.addUserScript(WKUserScript(source: Self.injectedJs(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.userContentController = ucc
        let wv = WKWebView(frame: view.bounds, configuration: cfg)
        wv.isOpaque = false
        wv.backgroundColor = .clear
        wv.scrollView.backgroundColor = .clear
        wv.scrollView.isScrollEnabled = false
        wv.scrollView.bounces = false
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.navigationDelegate = self
        wv.isHidden = true
        view.addSubview(wv)
        webView = wv

        // Long-press the top-left corner for the operator menu while the guest screen runs (same as Android).
        menuCorner.backgroundColor = .clear
        menuCorner.frame = CGRect(x: 0, y: 0, width: 80, height: 80)
        menuCorner.autoresizingMask = [.flexibleRightMargin, .flexibleBottomMargin]
        menuCorner.isHidden = true
        menuCorner.addGestureRecognizer(UILongPressGestureRecognizer(target: self, action: #selector(cornerLongPress(_:))))
        view.addSubview(menuCorner)
    }

    private static func injectedJs() -> String {
        let en = VoiceBridge.shared.voicesJson(lang: "en")
        let fil = VoiceBridge.shared.voicesJson(lang: "fil")
        return """
        (function(){
          var V = { en: \(jsString(en)), fil: \(jsString(fil)) };
          window.__PBTabletBridge = {
            setPreviewRect: function(l, t, w, h, visible, mirror, bg) {
              var d = window.devicePixelRatio || 1;
              try { window.webkit.messageHandlers.pbBridgeRect.postMessage({ l: l / d, t: t / d, w: w / d, h: h / d, v: !!visible, m: !!mirror, bg: String(bg || '') }); } catch (e) {}
            }
          };
          window.__PBVoice = {
            voices: function(lang) { return /^(fil|tl)/i.test(String(lang || '')) ? V.fil : V.en; },
            speak: function(text, name, vol) { try { window.webkit.messageHandlers.pbBridgeVoice.postMessage({ op: 'speak', text: String(text || ''), name: String(name || ''), vol: Number(vol) || 1 }); } catch (e) {} },
            stop: function() { try { window.webkit.messageHandlers.pbBridgeVoice.postMessage({ op: 'stop' }); } catch (e) {} }
          };
        })();
        """
    }

    private static func jsString(_ s: String) -> String {
        guard let d = try? JSONSerialization.data(withJSONObject: [s], options: []),
              let arr = String(data: d, encoding: .utf8) else { return "'[]'" }
        return String(arr.dropFirst().dropLast())
    }

    private func pill(_ b: UIButton, title: String, bg: UIColor, fg: UIColor) {
        b.setTitle(title, for: .normal)
        b.titleLabel?.font = UIFont.systemFont(ofSize: 15, weight: .bold)
        b.backgroundColor = bg
        b.setTitleColor(fg, for: .normal)
        b.layer.cornerRadius = 12
        b.contentEdgeInsets = UIEdgeInsets(top: 12, left: 20, bottom: 12, right: 20)
    }

    private func buildPairingUi(saved: String) {
        let ink = UIColor(red: 0.11, green: 0.10, blue: 0.12, alpha: 1)
        let dim = UIColor(red: 0.35, green: 0.33, blue: 0.38, alpha: 1)
        pairingLayer.backgroundColor = view.backgroundColor
        pairingLayer.frame = view.bounds
        pairingLayer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(pairingLayer)

        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.keyboardDismissMode = .interactive
        pairingLayer.addSubview(scroll)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 14
        stack.alignment = .fill
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)

        let title = UILabel()
        title.text = "Laptop Guest Screen + Camera Bridge"
        title.font = UIFont.systemFont(ofSize: 26, weight: .heavy)
        title.textColor = ink
        title.textAlignment = .center
        title.numberOfLines = 0

        let sub = UILabel()
        sub.text = "Use this iPad as the photobooth4u guest screen and camera for your Windows or Mac laptop."
        sub.font = UIFont.systemFont(ofSize: 15)
        sub.textColor = dim
        sub.textAlignment = .center
        sub.numberOfLines = 0

        let scanBtn = UIButton(type: .system)
        pill(scanBtn, title: "📷 Scan Pairing QR on Laptop", bg: UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1), fg: .white)
        scanBtn.titleLabel?.font = UIFont.systemFont(ofSize: 17, weight: .bold)
        scanBtn.addTarget(self, action: #selector(tapScan), for: .touchUpInside)

        let tip = UILabel()
        tip.numberOfLines = 0
        tip.font = UIFont.systemFont(ofSize: 14)
        tip.textColor = dim
        tip.text = """
        1. Put the iPad and the laptop on the same Wi-Fi: the same router (online or offline), or the laptop's Booth Wi-Fi / Mobile Hotspot.
        2. On the laptop open Setup → Session → Screen & lock → Guest screen and scan the QR with the button above (or type the link below).
        3. The first time, the iPad asks to find devices on your local network. Tap Allow.
        4. While the guest screen shows, long-press the top-left corner for the menu: switch camera, change laptop, exit.

        iPad uses Wi-Fi only. USB tethering does not work with an iPad (only Android tablets).
        """

        urlField.placeholder = "http://192.168.137.1:47777/bridge/..."
        urlField.text = saved
        urlField.borderStyle = .roundedRect
        urlField.backgroundColor = .white
        urlField.autocapitalizationType = .none
        urlField.autocorrectionType = .no
        urlField.keyboardType = .URL
        urlField.font = UIFont.monospacedSystemFont(ofSize: 15, weight: .regular)
        urlField.heightAnchor.constraint(equalToConstant: 46).isActive = true

        pill(connectBtn, title: "Connect", bg: ink, fg: .white)
        connectBtn.addTarget(self, action: #selector(tapConnect), for: .touchUpInside)
        pill(facingBtn, title: facingTitle(), bg: UIColor(red: 0.90, green: 0.875, blue: 0.827, alpha: 1), fg: ink)
        facingBtn.addTarget(self, action: #selector(tapFacing), for: .touchUpInside)
        let exitBtn = UIButton(type: .system)
        pill(exitBtn, title: "Exit", bg: UIColor(red: 0.93, green: 0.91, blue: 0.87, alpha: 1), fg: dim)
        exitBtn.addTarget(self, action: #selector(tapExit), for: .touchUpInside)
        let row = UIStackView(arrangedSubviews: [connectBtn, facingBtn, exitBtn])
        row.axis = .horizontal
        row.spacing = 10
        row.distribution = .fillProportionally

        statusLabel.text = saved.isEmpty ? "Ready to pair." : "Ready — tap Connect or scan the QR."
        statusLabel.font = UIFont.systemFont(ofSize: 14, weight: .medium)
        statusLabel.textColor = dim
        statusLabel.textAlignment = .center
        statusLabel.numberOfLines = 0

        [title, sub, scanBtn, tip, urlField, row, statusLabel].forEach { stack.addArrangedSubview($0) }
        stack.setCustomSpacing(4, after: title)
        stack.setCustomSpacing(22, after: sub)

        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: pairingLayer.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: pairingLayer.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: pairingLayer.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: pairingLayer.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 40),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -40),
            stack.centerXAnchor.constraint(equalTo: scroll.frameLayoutGuide.centerXAnchor),
            stack.widthAnchor.constraint(equalToConstant: 560).withPriority(.defaultHigh),
            stack.widthAnchor.constraint(lessThanOrEqualTo: scroll.frameLayoutGuide.widthAnchor, constant: -40)
        ])
    }

    private func facingTitle() -> String { "Camera: " + (desiredFacing == "back" ? "Rear" : "Front") }

    // MARK: - Pairing

    @objc private func tapScan() {
        view.endEditing(true)
        AVCaptureDevice.requestAccess(for: .video) { [weak self] ok in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if !ok {
                    self.statusLabel.text = "Camera access is off. Turn it on in iPad Settings → photobooth4u → Camera."
                    return
                }
                let vc = LanQrScannerViewController(promptText: "Scan the Tablet Bridge QR in photobooth4u Setup → Guest screen")
                vc.modalPresentationStyle = .fullScreen
                vc.onResult = { [weak self] value, err in
                    guard let self = self else { return }
                    guard let raw = value?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
                        if let e = err, !e.isEmpty { self.statusLabel.text = e }
                        return
                    }
                    let list = Self.parseCandidates(raw)
                    if list.isEmpty {
                        self.statusLabel.text = "That is not a photobooth4u bridge QR. Scan the one in Setup → Guest screen."
                        return
                    }
                    self.lastCandidates = list
                    self.urlField.text = list[0]
                    self.resolveAndConnect(list)
                }
                self.present(vc, animated: true)
            }
        }
    }

    @objc private func tapConnect() {
        view.endEditing(true)
        let parsed = Self.parseCandidates(urlField.text ?? "")
        let list = (parsed.count == 1 && lastCandidates.count > 1 && lastCandidates.first == parsed.first) ? lastCandidates : parsed
        if list.isEmpty {
            statusLabel.text = "Enter the bridge link from the laptop, or scan its QR."
            return
        }
        resolveAndConnect(list)
    }

    @objc private func tapFacing() {
        desiredFacing = desiredFacing == "front" ? "back" : "front"
        UserDefaults.standard.set(desiredFacing, forKey: Self.keyFacing)
        facingBtn.setTitle(facingTitle(), for: .normal)
    }

    @objc private func tapExit() {
        stopSession()
        dismiss(animated: true)
    }

    static func normalizeBase(_ raw: String) -> String {
        var u = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while u.hasSuffix("/") { u.removeLast() }
        for suffix in ["/guest", "/hello"] where u.hasSuffix(suffix) { u.removeLast(suffix.count) }
        while u.hasSuffix("/") { u.removeLast() }
        return u
    }

    static func parseCandidates(_ raw: String) -> [String] {
        var out: [String] = []
        func add(_ s: String) {
            let n = normalizeBase(s)
            if n.hasPrefix("http"), !out.contains(n) { out.append(n) }
        }
        let t = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.hasPrefix("{"), let d = t.data(using: .utf8),
           let j = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] {
            if let u = j["url"] as? String { add(u) }
            if let arr = j["urls"] as? [Any] { arr.compactMap { $0 as? String }.forEach(add) }
        } else if t.hasPrefix("http://") || t.hasPrefix("https://") {
            add(t)
        }
        return out
    }

    private func resolveAndConnect(_ candidates: [String]) {
        connectBtn.isEnabled = false
        statusLabel.text = "Looking for the laptop…"
        let group = DispatchGroup()
        let lock = NSLock()
        var ok = Set<String>()
        var lastErr = ""
        for cand in candidates {
            guard let url = URL(string: cand + "/hello") else { continue }
            group.enter()
            var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
            req.httpMethod = "GET"
            URLSession.shared.dataTask(with: req) { data, resp, err in
                defer { group.leave() }
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                lock.lock(); defer { lock.unlock() }
                if code == 200, let d = data, let s = String(data: d, encoding: .utf8), s.contains("photobooth4u-bridge") {
                    ok.insert(cand)
                } else if code == 403 {
                    lastErr = "This pairing code has expired. Scan the new QR on the laptop."
                } else if let e = err {
                    lastErr = e.localizedDescription
                }
            }.resume()
        }
        group.notify(queue: .main) { [weak self] in
            guard let self = self else { return }
            self.connectBtn.isEnabled = true
            if let first = candidates.first(where: { ok.contains($0) }) {
                self.startSession(base: first)
            } else {
                var msg = "Could not reach the laptop."
                if !lastErr.isEmpty { msg += " (" + lastErr + ")" }
                msg += "\nCheck: same Wi-Fi as the laptop · iPad Settings → photobooth4u → Local Network is on · Windows Wi-Fi set to Private (firewall) · router AP / client isolation off."
                self.statusLabel.text = msg
            }
        }
    }

    // MARK: - Session

    private func startSession(base: String) {
        activeBase = Self.normalizeBase(base)
        urlField.text = activeBase
        UserDefaults.standard.set(activeBase, forKey: Self.keyBaseUrl)
        sessionActive = true
        pairingLayer.isHidden = true
        webView.isHidden = false
        menuCorner.isHidden = false
        view.bringSubviewToFront(menuCorner)
        AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
            DispatchQueue.main.async {
                guard let self = self, self.sessionActive else { return }
                if granted { self.startCamera() }
                else { self.showToast("Camera access is off: the guest screen works, but the laptop gets no iPad camera. Turn it on in iPad Settings → photobooth4u → Camera.") }
            }
        }
        connectWebSocket()
        loadGuestPage()
    }

    private func loadGuestPage() {
        guard sessionActive, let url = URL(string: activeBase + "/guest") else { return }
        webView.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
    }

    private func stopSession() {
        sessionActive = false
        webRetry?.cancel()
        webRetry = nil
        closeWebSocket()
        stopCamera()
        webView?.stopLoading()
        webView?.loadHTMLString("", baseURL: nil)
        webView?.isHidden = true
        previewHost.isHidden = true
        menuCorner.isHidden = true
        pairingLayer.isHidden = false
        statusLabel.text = "Disconnected. Tap Connect to resume."
    }

    @objc private func cornerLongPress(_ g: UILongPressGestureRecognizer) {
        guard g.state == .began, sessionActive else { return }
        let sheet = UIAlertController(title: "Tablet Bridge", message: activeBase, preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: "Switch camera (now: " + (desiredFacing == "back" ? "Rear" : "Front") + ")", style: .default) { [weak self] _ in
            self?.switchFacing(to: self?.desiredFacing == "front" ? "back" : "front")
        })
        sheet.addAction(UIAlertAction(title: "Change laptop / scan QR again", style: .default) { [weak self] _ in self?.stopSession() })
        sheet.addAction(UIAlertAction(title: "Exit bridge", style: .destructive) { [weak self] _ in self?.tapExit() })
        sheet.addAction(UIAlertAction(title: "Close", style: .cancel))
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = menuCorner
            pop.sourceRect = menuCorner.bounds
        }
        present(sheet, animated: true)
    }

    @objc private func appBackground() {
        guard sessionActive else { return }
        stopCamera()
    }

    @objc private func appForeground() {
        guard sessionActive else { return }
        startCamera()
        if !wsOpen { connectWebSocket() }
    }

    private func showToast(_ text: String) {
        let l = PaddedLabel()
        l.text = text
        l.numberOfLines = 0
        l.textAlignment = .center
        l.font = UIFont.systemFont(ofSize: 14, weight: .semibold)
        l.textColor = .white
        l.backgroundColor = UIColor(white: 0.1, alpha: 0.88)
        l.layer.cornerRadius = 12
        l.clipsToBounds = true
        let w = min(view.bounds.width - 40, 560)
        let size = l.sizeThatFits(CGSize(width: w, height: 400))
        l.frame = CGRect(x: (view.bounds.width - w) / 2, y: view.bounds.height - size.height - 40, width: w, height: size.height)
        view.addSubview(l)
        UIView.animate(withDuration: 0.3, delay: 5, options: []) { l.alpha = 0 } completion: { _ in l.removeFromSuperview() }
    }

    // MARK: - Page messages

    fileprivate func handleScript(_ message: WKScriptMessage) {
        guard let d = message.body as? [String: Any] else { return }
        if message.name == "pbBridgeRect" {
            func num(_ k: String) -> CGFloat { CGFloat((d[k] as? NSNumber)?.doubleValue ?? 0) }
            pvRect = CGRect(x: num("l"), y: num("t"), width: num("w"), height: num("h"))
            pvVisible = (d["v"] as? Bool) ?? false
            pvMirror = (d["m"] as? Bool) ?? true
            if let bg = d["bg"] as? String, let c = UIColor(hex: bg) { view.backgroundColor = c }
            layoutPreview()
        } else if message.name == "pbBridgeVoice" {
            if (d["op"] as? String) == "stop" { VoiceBridge.shared.stop(); return }
            let text = (d["text"] as? String) ?? ""
            guard !text.isEmpty else { return }
            let vol = Float((d["vol"] as? NSNumber)?.doubleValue ?? 1)
            VoiceBridge.shared.speak(text: text, voiceName: d["name"] as? String, volume: vol)
        }
    }

    private func layoutPreview() {
        guard sessionActive, pvVisible, pvRect.width > 4, pvRect.height > 4 else {
            // Hidden: the camera keeps running (the laptop still gets live frames); only the iPad's own picture is hidden.
            previewHost.isHidden = true
            return
        }
        previewHost.isHidden = false
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        previewHost.frame = pvRect
        previewLayer?.frame = previewHost.bounds
        if let c = previewLayer?.connection {
            if c.isVideoOrientationSupported { c.videoOrientation = orientation }
            if c.isVideoMirroringSupported {
                c.automaticallyAdjustsVideoMirroring = false
                c.isVideoMirrored = pvMirror
            }
        }
        CATransaction.commit()
        view.sendSubviewToBack(previewHost)
    }

    private func updateOrientation() {
        let io = view.window?.windowScene?.interfaceOrientation ?? .landscapeRight
        let o: AVCaptureVideoOrientation
        switch io {
        case .portrait: o = .portrait
        case .portraitUpsideDown: o = .portraitUpsideDown
        case .landscapeLeft: o = .landscapeLeft
        default: o = .landscapeRight
        }
        guard o != orientation else { return }
        orientation = o
        camQueue.async { [weak self] in self?.applyOutputOrientation() }
    }

    // MARK: - Camera

    private func device(for facing: String) -> AVCaptureDevice? {
        let pos: AVCaptureDevice.Position = facing == "back" ? .back : .front
        return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: pos)
            ?? AVCaptureDevice.default(for: .video)
    }

    private func startCamera() {
        if previewLayer == nil {
            let pl = AVCaptureVideoPreviewLayer(session: captureSession)
            pl.videoGravity = .resizeAspectFill
            previewHost.layer.addSublayer(pl)
            previewLayer = pl
        }
        let facing = desiredFacing
        camQueue.async { [weak self] in
            guard let self = self else { return }
            self.configureCamera(facing: facing)
            if !self.captureSession.isRunning { self.captureSession.startRunning() }
            DispatchQueue.main.async { self.layoutPreview() }
        }
    }

    private func stopCamera() {
        camQueue.async { [weak self] in
            guard let self = self, self.captureSession.isRunning else { return }
            self.captureSession.stopRunning()
        }
    }

    /// camQueue only.
    private func configureCamera(facing: String) {
        let s = captureSession
        s.beginConfiguration()
        defer { s.commitConfiguration() }
        if s.canSetSessionPreset(.photo) { s.sessionPreset = .photo }
        let wantPos: AVCaptureDevice.Position = facing == "back" ? .back : .front
        if let cur = camInput, cur.device.position == wantPos, camConfigured { return }
        if let cur = camInput { s.removeInput(cur); camInput = nil }
        guard let dev = device(for: facing), let input = try? AVCaptureDeviceInput(device: dev), s.canAddInput(input) else { return }
        s.addInput(input)
        camInput = input
        if !camConfigured {
            videoOut.alwaysDiscardsLateVideoFrames = true
            videoOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
            videoOut.setSampleBufferDelegate(self, queue: camQueue)
            if s.canAddOutput(videoOut) { s.addOutput(videoOut) }
            if s.canAddOutput(photoOut) { s.addOutput(photoOut) }
            photoOut.isHighResolutionCaptureEnabled = true
            camConfigured = true
        }
        do {
            try dev.lockForConfiguration()
            if dev.isFocusModeSupported(.continuousAutoFocus) { dev.focusMode = .continuousAutoFocus }
            if dev.isExposureModeSupported(.continuousAutoExposure) { dev.exposureMode = .continuousAutoExposure }
            dev.unlockForConfiguration()
        } catch { }
        applyOutputOrientation()
    }

    /// The laptop wants upright, un-mirrored pictures (it mirrors the live view itself). camQueue only.
    private func applyOutputOrientation() {
        for c in [videoOut.connection(with: .video), photoOut.connection(with: .video)].compactMap({ $0 }) {
            if c.isVideoOrientationSupported { c.videoOrientation = orientation }
            if c.isVideoMirroringSupported {
                c.automaticallyAdjustsVideoMirroring = false
                c.isVideoMirrored = false
            }
        }
    }

    private func switchFacing(to facing: String?) {
        let want = facing == "back" ? "back" : "front"
        desiredFacing = want
        UserDefaults.standard.set(want, forKey: Self.keyFacing)
        facingBtn.setTitle(facingTitle(), for: .normal)
        camQueue.async { [weak self] in
            guard let self = self else { return }
            self.configureCamera(facing: want)
            if self.sessionActive && !self.captureSession.isRunning { self.captureSession.startRunning() }
            DispatchQueue.main.async { self.layoutPreview() }
        }
        sendJson(["type": "status", "facing": want])
    }

    fileprivate func onFrame(_ sb: CMSampleBuffer) {
        let now = CACurrentMediaTime()
        stateLock.lock()
        if now - lastFrameAt < Self.frameIntervalSec || encoding { stateLock.unlock(); return }
        lastFrameAt = now
        encoding = true
        stateLock.unlock()
        guard let pb = CMSampleBufferGetImageBuffer(sb) else { setEncoding(false); return }
        var img = CIImage(cvPixelBuffer: pb)
        let w = img.extent.width
        if w > Self.liveMaxWidth {
            let k = Self.liveMaxWidth / w
            img = img.transformed(by: CGAffineTransform(scaleX: k, y: k))
        }
        encodeQueue.async { [weak self] in
            guard let self = self else { return }
            defer { self.setEncoding(false) }
            let opts = [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.72]
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let jpg = self.ciContext.jpegRepresentation(of: img, colorSpace: space, options: opts) else { return }
            let size = CGSize(width: round(img.extent.width), height: round(img.extent.height))
            self.stateLock.lock()
            self.latestJpeg = jpg
            self.liveSize = size
            self.stateLock.unlock()
            DispatchQueue.main.async {
                if size != self.reportedSize && self.wsOpen {
                    self.reportedSize = size
                    self.sendJson(["type": "status", "facing": self.desiredFacing, "width": Int(size.width), "height": Int(size.height)])
                }
                self.sendFrame(jpg)
            }
        }
    }

    private func setEncoding(_ v: Bool) {
        stateLock.lock(); encoding = v; stateLock.unlock()
    }

    // MARK: - Still photo

    private func triggerCapture(id: String) {
        pendingShotId = id
        pendingShotTimeout?.cancel()
        let fallback = DispatchWorkItem { [weak self] in
            guard let self = self, self.pendingShotId == id else { return }
            self.stateLock.lock(); let jpg = self.latestJpeg; self.stateLock.unlock()
            if let jpg = jpg { self.deliverShot(jpg) }
            else {
                self.pendingShotId = nil
                self.sendJson(["type": "shotError", "id": id, "error": "Camera did not capture in time"])
            }
        }
        pendingShotTimeout = fallback
        DispatchQueue.main.asyncAfter(deadline: .now() + 4.5, execute: fallback)

        camQueue.async { [weak self] in
            guard let self = self else { return }
            guard self.captureSession.isRunning, self.photoOut.connection(with: .video) != nil else {
                DispatchQueue.main.async { fallback.perform() }
                return
            }
            self.applyOutputOrientation()
            let settings: AVCapturePhotoSettings
            if self.photoOut.availablePhotoCodecTypes.contains(.jpeg) {
                settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
            } else {
                settings = AVCapturePhotoSettings()
            }
            settings.isHighResolutionPhotoEnabled = true
            let del = PhotoDelegate { [weak self] data in
                guard let self = self else { return }
                self.camQueue.async { self.photoDelegates.removeValue(forKey: settings.uniqueID) }
                guard let data = data, let up = Self.uprightJpeg(data) else {
                    DispatchQueue.main.async { fallback.perform() }
                    return
                }
                DispatchQueue.main.async {
                    guard self.pendingShotId == id else { return }
                    self.deliverShot(up)
                }
            }
            self.photoDelegates[settings.uniqueID] = del
            self.photoOut.capturePhoto(with: settings, delegate: del)
        }
    }

    /// Bakes the photo's orientation into the pixels (the laptop should not depend on EXIF) and caps the size.
    private static func uprightJpeg(_ data: Data) -> Data? {
        guard let img = UIImage(data: data) else { return nil }
        var size = img.size
        if size.width > stillMaxWidth {
            size = CGSize(width: stillMaxWidth, height: round(size.height * stillMaxWidth / size.width))
        }
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1
        fmt.opaque = true
        let out = UIGraphicsImageRenderer(size: size, format: fmt).image { _ in
            img.draw(in: CGRect(origin: .zero, size: size))
        }
        return out.jpegData(compressionQuality: 0.92)
    }

    private func deliverShot(_ jpg: Data) {
        guard let id = pendingShotId else { return }
        pendingShotId = nil
        pendingShotTimeout?.cancel()
        pendingShotTimeout = nil
        guard let url = URL(string: activeBase + "/cam/shot?id=" + id) else { return }
        func post(_ attempt: Int) {
            var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
            req.httpMethod = "POST"
            req.setValue("image/jpeg", forHTTPHeaderField: "Content-Type")
            URLSession.shared.uploadTask(with: req, from: jpg) { _, resp, _ in
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                if !(200...299).contains(code) && attempt < 2 {
                    DispatchQueue.global().asyncAfter(deadline: .now() + 0.6) { post(attempt + 1) }
                }
            }.resume()
        }
        post(0)
    }

    // MARK: - WebSocket

    private func connectWebSocket() {
        closeWebSocket()
        guard sessionActive else { return }
        var ws = activeBase
        if ws.hasPrefix("https://") { ws = "wss://" + String(ws.dropFirst(8)) }
        else if ws.hasPrefix("http://") { ws = "ws://" + String(ws.dropFirst(7)) }
        guard let url = URL(string: ws + "/ws?role=cam") else { return }
        wsGen += 1
        let task = urlSession.webSocketTask(with: url)
        task.maximumMessageSize = 8 * 1024 * 1024
        wsTask = task
        task.resume()
        receive(task: task, gen: wsGen)
    }

    private func closeWebSocket() {
        wsOpen = false
        wsSending = false
        wsTask?.cancel(with: .goingAway, reason: nil)
        wsTask = nil
    }

    fileprivate func wsDidOpen(_ task: URLSessionWebSocketTask) {
        DispatchQueue.main.async {
            guard task === self.wsTask else { return }
            self.wsOpen = true
            self.reportedSize = .zero
            self.sendHello()
        }
    }

    fileprivate func wsDidClose(_ task: URLSessionWebSocketTask) {
        DispatchQueue.main.async {
            guard task === self.wsTask else { return }
            self.wsOpen = false
            self.wsTask = nil
            self.scheduleReconnect()
        }
    }

    private func scheduleReconnect() {
        let gen = wsGen
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self = self, self.sessionActive, self.wsGen == gen, self.wsTask == nil else { return }
            if UIApplication.shared.applicationState == .background { return }
            self.connectWebSocket()
        }
    }

    private func receive(task: URLSessionWebSocketTask, gen: Int) {
        task.receive { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .failure:
                self.wsDidClose(task)
            case .success(let msg):
                if case .string(let s) = msg {
                    DispatchQueue.main.async { self.handleCommand(s) }
                }
                self.receive(task: task, gen: gen)
            }
        }
    }

    private func handleCommand(_ raw: String) {
        guard let d = raw.data(using: .utf8),
              let j = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return }
        switch j["type"] as? String ?? "" {
        case "capture":
            if let id = j["id"] as? String, !id.isEmpty { triggerCapture(id: id) }
        case "switchCam":
            switchFacing(to: desiredFacing == "front" ? "back" : "front")
        case "setFacing":
            let want = (j["facing"] as? String) == "back" ? "back" : "front"
            if want != desiredFacing { switchFacing(to: want) }
        case "live":
            if (j["on"] as? Bool) ?? true { startCamera() }
        default:
            break
        }
    }

    private func sendHello() {
        stateLock.lock(); let size = liveSize; stateLock.unlock()
        var cams: [[String: String]] = []
        if AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) != nil { cams.append(["id": "front", "facing": "front"]) }
        if AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) != nil { cams.append(["id": "back", "facing": "back"]) }
        sendJson([
            "type": "hello",
            "deviceName": "Apple " + UIDevice.current.model,
            "facing": desiredFacing,
            "cameras": cams,
            "width": Int(size.width),
            "height": Int(size.height)
        ])
    }

    private func sendJson(_ obj: [String: Any]) {
        guard wsOpen, let task = wsTask,
              let d = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let s = String(data: d, encoding: .utf8) else { return }
        task.send(.string(s)) { _ in }
    }

    private func sendFrame(_ jpg: Data) {
        guard wsOpen, !wsSending, let task = wsTask else { return }
        wsSending = true
        task.send(.data(jpg)) { [weak self] err in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.wsSending = false
                if err != nil, task === self.wsTask { self.wsDidClose(task) }
            }
        }
    }
}

// MARK: - Helpers

extension GuestBridgeViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        retryWeb()
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        retryWeb()
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        retryWeb()
    }
    private func retryWeb() {
        guard sessionActive else { return }
        webRetry?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.loadGuestPage() }
        webRetry = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: w)
    }
}

extension GuestBridgeViewController: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        onFrame(sampleBuffer)
    }
}

private final class ScriptProxy: NSObject, WKScriptMessageHandler {
    weak var owner: GuestBridgeViewController?
    init(owner: GuestBridgeViewController) { self.owner = owner }
    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        owner?.handleScript(message)
    }
}

private final class WsDelegate: NSObject, URLSessionWebSocketDelegate {
    weak var owner: GuestBridgeViewController?
    init(owner: GuestBridgeViewController) { self.owner = owner }
    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        owner?.wsDidOpen(webSocketTask)
    }
    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        owner?.wsDidClose(webSocketTask)
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let ws = task as? URLSessionWebSocketTask { owner?.wsDidClose(ws) }
    }
}

private final class PhotoDelegate: NSObject, AVCapturePhotoCaptureDelegate {
    private let done: (Data?) -> Void
    private var finished = false
    init(done: @escaping (Data?) -> Void) { self.done = done }
    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        guard !finished else { return }
        finished = true
        done(error == nil ? photo.fileDataRepresentation() : nil)
    }
}

private final class PaddedLabel: UILabel {
    override func drawText(in rect: CGRect) { super.drawText(in: rect.insetBy(dx: 14, dy: 10)) }
    override func sizeThatFits(_ size: CGSize) -> CGSize {
        let s = super.sizeThatFits(CGSize(width: size.width - 28, height: size.height))
        return CGSize(width: s.width + 28, height: s.height + 20)
    }
}

private extension NSLayoutConstraint {
    func withPriority(_ p: UILayoutPriority) -> NSLayoutConstraint { priority = p; return self }
}

private extension UIColor {
    convenience init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        self.init(red: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: 1)
    }
}
