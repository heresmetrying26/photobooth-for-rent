import Foundation
import ImageCaptureCore
import UIKit

/**
 * photobooth4u — iOS / iPadOS ImageCaptureCore DSLR USB Bridge + Local Booth Server
 *
 * Implements the camera bridge on 127.0.0.1:17321 & [::1]:17321 (http://localhost:17321),
 * matching Android's UsbCameraHelper.kt, desktop/lib/camera-mac.mjs, and camera-worker.ps1.
 *
 * Supported USB PTP camera families:
 *   - Canon EOS (DSLRs, M-series, R-series: 0x9114/0x9115/0x9116/0x9153/0x910F/0x9128)
 *   - Nikon (D-series & Z-series: 0x9201/0x9202/0x9203/0x90C0/0x90C1/0x90C7/0x90C8/0x9207)
 *   - Sony Alpha (A7/A7R/A7S/A7C/A9/A1/A6xxx/ZV in PC Remote: 0x9201/0x9202/0x9205/0x9207/0x9209)
 *   - Olympus / OM System (when OMD PTP ops 0x9481/0x9484/0x9485 are exposed)
 *   - Standard PTP fallback (Fujifilm / Pentax / Ricoh / Panasonic / Generic PTP 0x100E + didAdd)
 *
 * Also serves the bundled booth HTML at /booth and caches /bg/ & /img/ static assets so the
 * WKWebView runs inside a secure http://localhost:17321 origin with zero Mixed Content issues.
 */
class IccCameraHelper: NSObject, ICDeviceBrowserDelegate, ICCameraDeviceDelegate, ICCameraDeviceDownloadDelegate {

    static let shared = IccCameraHelper()
    static let port: UInt16 = 17321
    static let remoteOrigin = "https://photobooth4u.netlify.app"

    private let browser = ICDeviceBrowser()
    private let devicesLock = NSLock()
    private var availableCameras: [ICCameraDevice] = []

    // Serial queue for ALL PTP operations so USB commands never race or deadlock main thread
    private let camQueue = DispatchQueue(label: "com.photobooth4u.camera.ptp", qos: .userInitiated)

    // HTTP server sockets (IPv4 127.0.0.1 + IPv6 ::1 so both localhost and 127.0.0.1 connect immediately)
    private let serverLock = NSLock()
    private var serverSock4: Int32 = -1
    private var serverSock6: Int32 = -1
    private var isRunning = false
    private var serverGeneration: Int = 0
    private var restartScheduled = false
    private var browserAuthRequested = false
    private let acceptQueue = DispatchQueue(label: "com.photobooth4u.http.accept", qos: .userInitiated, attributes: .concurrent)
    private let httpClientQueue = DispatchQueue(label: "com.photobooth4u.http.client", qos: .userInitiated, attributes: .concurrent)
    private let httpConnLimit = DispatchSemaphore(value: 28)
    private let proxySlotLimit = DispatchSemaphore(value: 8)
    private lazy var proxySession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 10.0
        cfg.timeoutIntervalForResource = 12.0
        cfg.waitsForConnectivity = false
        cfg.httpMaximumConnectionsPerHost = 6
        return URLSession(configuration: cfg)
    }()

    // Booth HTML served at /booth (set by ViewController)
    private let boothLock = NSLock()
    private var boothHtmlData: Data = Data()

    // Camera log ring buffer (for /camera/diag)
    private let logLock = NSLock()
    private var logBuf: [String] = []

    // Non-blocking status/capture guard so live-view frame polls skip cleanly while shooting
    private let stateLock = NSLock()
    private var capturingNow = false
    private var cachedOpen = false
    private var cachedName = ""
    private var cachedBattery = -1
    private var cachedLastError = ""
    private var lastBrowserKickAt: UInt64 = 0
    // Power and camera permission, for the "no camera" message and the diagnostics log. An iPad has one port: power coming in while
    // a camera is expected means a hub (or adapter) sits between them. No power proves nothing: a hub can be used without a charger.
    private var cachedPowerIn = false
    private var cachedUsbAccess = ""
    private var powerObserver: NSObjectProtocol?
    private let workedOnPowerKey = "pbCamWorkedOnPower"   // a camera has connected on this device while it was charging: its hub works
    private var cachedRovingPassive = false
    private var cachedRovingBrand = ""
    private var cachedCatalogReady = false
    private var rovingPassiveOpenedAt: UInt64 = 0
    private var recentActiveDeliveries: [(size: Int, atMs: UInt64)] = []

    private func setCapturing(_ on: Bool) {
        stateLock.lock()
        capturingNow = on
        stateLock.unlock()
    }

    private func isCapturing() -> Bool {
        stateLock.lock()
        let v = capturingNow
        stateLock.unlock()
        return v
    }

    private func setCachedCamera(open: Bool, name: String) {
        stateLock.lock()
        cachedOpen = open
        cachedName = name
        stateLock.unlock()
    }

    private func getCachedCamera() -> (open: Bool, name: String) {
        stateLock.lock()
        let v = (cachedOpen, cachedName)
        stateLock.unlock()
        return v
    }

    private func setCachedBattery(_ b: Int) {
        stateLock.lock()
        cachedBattery = b
        stateLock.unlock()
    }

    private func getCachedBattery() -> Int {
        stateLock.lock()
        let v = cachedBattery
        stateLock.unlock()
        return v
    }

    private func setCachedLastError(_ s: String) {
        stateLock.lock()
        cachedLastError = s
        stateLock.unlock()
    }

    private func getCachedLastError() -> String {
        stateLock.lock()
        let v = cachedLastError
        stateLock.unlock()
        return v
    }

    private func setPassiveWatch(enabled: Bool, brandName: String = "", catalogReady: Bool, openedAt: UInt64 = 0) {
        stateLock.lock()
        cachedRovingPassive = enabled
        cachedRovingBrand = brandName
        cachedCatalogReady = catalogReady
        rovingPassiveOpenedAt = openedAt
        if !enabled { recentActiveDeliveries.removeAll() }
        stateLock.unlock()
    }

    private func markCatalogReady() {
        stateLock.lock()
        cachedCatalogReady = true
        stateLock.unlock()
    }

    private func recordActiveDelivery(size: Int) {
        let now = nowMs()
        stateLock.lock()
        recentActiveDeliveries.removeAll { now > $0.atMs + 10_000 }
        recentActiveDeliveries.append((size: size, atMs: now))
        stateLock.unlock()
    }

    private func wasRecentlyDeliveredActive(size: Int) -> Bool {
        let now = nowMs()
        stateLock.lock()
        recentActiveDeliveries.removeAll { now > $0.atMs + 10_000 }
        let matched = recentActiveDeliveries.contains { abs($0.size - size) <= 256 && now <= $0.atMs + 8_000 }
        stateLock.unlock()
        return matched
    }

    private func passiveWatchState() -> (active: Bool, watching: Bool, brandName: String, openedAt: UInt64) {
        let now = nowMs()
        stateLock.lock()
        let ready = cachedRovingPassive && (cachedCatalogReady || (rovingPassiveOpenedAt > 0 && now >= rovingPassiveOpenedAt + 3000))
        let bName = cachedRovingBrand
        let openedAt = rovingPassiveOpenedAt
        let watching = cachedRovingPassive
        stateLock.unlock()
        return (ready, watching, bName, openedAt)
    }

    // ---- Open camera state (accessed only on camQueue) ----
    private enum Brand: String {
        case none = ""
        case nikon = "nikon"
        case canon = "canon"
        case sony = "sony"
        case olympus = "olympus"
        case generic = "generic"
    }

    private var activeCamera: ICCameraDevice?
    private var brand: Brand = .none
    private var vendorExt: UInt32 = 0
    private var camMaker: String = ""
    private var camModel: String = ""
    private var camName: String = ""
    private var ops = Set<UInt16>()
    private var props = Set<UInt16>()
    private var live = false
    private var setupNote = ""
    private var diag = ""
    private var lastShutterMs = 0
    private var classicNikon = false
    private var rovingMode = false
    private var rovingSaveToCard = false
    private var keepOnCard = false
    private var lastBatteryPollAt: UInt64 = 0
    private var shotFocus = ""

    // Canon state
    private var eosVals: [UInt16: UInt32] = [:]
    private var eosAvail: [UInt16: [UInt32]] = [:]
    private var canonNew: [(handle: UInt32, event: UInt32, format: UInt16, size: UInt32)] = []
    // Roving: every photo the camera announced stays on this list until it is here (RovePhotoQueue). It outlives a lost connection.
    private let rove = RovePhotoQueue<UInt32>()
    private var roveReady: [Data] = []              // fetched already, not handed over yet
    private var roveOpenNews: [UInt32] = []         // announced while the camera was being opened
    private var roveBad = 0                         // answers in a row that say the session is dead
    private var roveHadNews = false                 // this connection has answered properly
    private var roveMarks: [String] = []            // the last photos handed over: iPadOS can report the same one a second time
    private var newsCode: UInt16 = 0
    private var liveAt: UInt64 = 0
    private var canonLiveOffAt: UInt64 = 0
    private var keepAt: UInt64 = 0
    private var recoverNext = false
    private var pollAt: UInt64 = 0
    private var lastPollEvents = 0
    private var gotFrame = false
    private var canonToHost = false
    private var canonHostGaveUp = false
    private var canonHostWorked = false
    private var canonDestOrig: UInt32 = 2
    private var canonAspectChanged = false
    private var canonAspectCrop = false
    private var canonAspectOrig: UInt32 = 0

    // The camera's own shutter button (see pressStart)
    private var pressOn = false
    private var pressPhotos: [Data] = []          // fetched from the camera, not handed over yet (quick presses)
    private var pressHandles: [UInt32] = []       // Nikon: handles seen while a live view picture was asked for
    private var pressRawAt: UInt64 = 0            // a RAW came without a JPEG at this moment
    private var pressJpegAt: UInt64 = 0           // the last JPEG that came through (a photo of the booth's own, too)

    // Nikon state
    private var nikonEventAt: UInt64 = 0
    private var afRefusedLogged = false

    // Sony state
    private var sonyAt: UInt64 = 0
    private var sonyVer = 2
    private var sonyDestBlocked = false

    // Generic PTP / didAdd capture waiter & passive roving download queue
    private let genericLock = NSLock()
    private var genericWaiters: [((Result<Data, Error>) -> Void)] = []
    private var genericPendingFile: ICCameraFile?
    private var passiveRovingPhotos: [Data] = []
    private var passiveInFlightFiles: [String: URL] = [:]
    private var passiveTries: [String: Int] = [:]

    // PTP Transaction ID
    private var ptpTid: UInt32 = 1

    // PTP Constants
    private let PTP_OK: UInt16 = 0x2001
    private let PTP_BUSY: UInt16 = 0x2019
    private let PTP_INVALID_HANDLE: UInt16 = 0x2009
    private let PTP_ACCESS_DENIED: UInt16 = 0x200F
    private let PTP_SESSION_OPEN: UInt16 = 0x201E
    private let PTP_NOTREADY: UInt16 = 0xA102
    private let EOS_AF_MODE: UInt16 = 0xD108   // Canon lens AF/MF switch (3 = MF)
    private let EOS_AVAIL_SHOTS: UInt16 = 0xD11B   // Canon remaining shots (0 when SaveTo=Host until 0x911A is sent)
    private let EOS_SAVETO: UInt16 = 0xD11C   // Canon capture destination (1/2 = Card, 4 = Host/PC, 6 = Both)
    private let SAVETO_CARD: UInt32 = 2
    private let SAVETO_HOST: UInt32 = 4
    private let EOS_MULTI_ASPECT: UInt16 = 0xD194   // Canon Aspect ratio (0=3:2, 1=1:1, 2=4:3, 3/7=16:9)
    private let NIKON_AF_FAILED: UInt16 = 0xA002
    private let NIKON_NOT_IN_LV: UInt16 = 0xA00B
    private let NIKON_OPS: Set<UInt16> = [0x90C0, 0x90C1, 0x90C7, 0x90C8, 0x9201, 0x9202, 0x9203, 0x9207]
    private let SONY_LV: UInt32 = 0xFFFFC002
    private let SONY_PHOTO: UInt32 = 0xFFFFC001
    private let SDRAM_HANDLE: UInt32 = 0xFFFF0001
    private let SONY_HINT = "On the camera set PC Remote: On (MENU > Network > PC Remote Function) and USB Connection to PC Remote (MENU > Setup > USB), switch the camera off and on, unplug and replug the USB cable, then try again."

    private struct CamErr: Error {
        let code: String
        let message: String
        let transient: Bool
        init(_ code: String, _ message: String, transient: Bool = false) {
            self.code = code
            self.message = message
            self.transient = transient
        }
        var httpStatus: Int {
            switch code {
            case "GONE": return 410
            case "NOCAMERA": return 404
            default: return 409
            }
        }
    }

    private struct PtpResp {
        let code: UInt16
        let params: [UInt32]
        let data: Data
    }

    override init() {
        super.init()
        browser.delegate = self
        if #available(iOS 15.2, *),
           let combined = ICDeviceTypeMask(rawValue: ICDeviceTypeMask.camera.rawValue | ICDeviceLocationTypeMask.local.rawValue) {
            browser.browsedDeviceTypeMask = combined
        }
    }

    // MARK: - Logging & Time

    private func nowMs() -> UInt64 {
        return UInt64(Date().timeIntervalSince1970 * 1000.0)
    }

    private func hex(_ v: UInt16) -> String {
        return String(format: "0x%04X", v)
    }

    private func hex32(_ v: UInt32) -> String {
        return String(format: "0x%X", v)
    }

    private func log(_ msg: String) {
        let df = DateFormatter()
        df.dateFormat = "HH:mm:ss"
        let line = "\(df.string(from: Date())) \(msg)"
        logLock.lock()
        logBuf.append(line)
        if logBuf.count > 80 { logBuf.removeFirst(logBuf.count - 80) }
        logLock.unlock()
        print("[PBCam] \(msg)")
    }

    private func recentLogs() -> [String] {
        logLock.lock()
        let copy = Array(logBuf.suffix(40))
        logLock.unlock()
        return copy
    }

    // MARK: - Booth HTML Injection

    func setBoothHtml(_ html: String) {
        boothLock.lock()
        boothHtmlData = Data(html.utf8)
        boothLock.unlock()
    }

    // MARK: - Lifecycle

    private func kickBrowser(force: Bool = false) {
        let now = nowMs()
        stateLock.lock()
        let elapsed = now >= lastBrowserKickAt ? (now - lastBrowserKickAt) : 60_000
        if !force && elapsed < 30_000 {
            stateLock.unlock()
            return
        }
        lastBrowserKickAt = now
        stateLock.unlock()

        DispatchQueue.main.async {
            if force || !self.browserAuthRequested {
                self.browserAuthRequested = true
                self.browser.requestContentsAuthorization { _ in }
                self.browser.requestControlAuthorization { [weak self] status in self?.noteUsbAccess(status) }
            }
            if force {
                self.browser.stop()
                self.browser.start()
                self.log("Restarted USB camera browser scan")
            } else if !self.browser.isBrowsing {
                self.browser.start()
            }
        }
    }

    private func rescanCamerasIfEmpty(waitMs: Int = 1100) -> [ICCameraDevice] {
        devicesLock.lock()
        var cams = availableCameras
        devicesLock.unlock()
        guard cams.isEmpty else { return cams }

        kickBrowser(force: true)
        let deadline = nowMs() + UInt64(max(200, waitMs))
        while nowMs() < deadline {
            Thread.sleep(forTimeInterval: 0.1)
            devicesLock.lock()
            cams = availableCameras
            devicesLock.unlock()
            if !cams.isEmpty { break }
        }
        return cams
    }

    func startCameraBrowserOnly() {
        DispatchQueue.main.async {
            if #available(iOS 14.0, *) {
                let cAuth = self.browser.contentsAuthorizationStatus
                let ctrlAuth = self.browser.controlAuthorizationStatus
                if cAuth == .denied || cAuth == .restricted || ctrlAuth == .denied || ctrlAuth == .restricted {
                    self.setCachedLastError("iOS Camera Accessory permission is denied. Open iPhone Settings → Privacy & Security → Accessories (or Roving DSLR Bridge) and allow access.")
                }
            }
            self.browser.requestContentsAuthorization { [weak self] status in
                guard let self = self else { return }
                self.log("ICDeviceBrowser contents auth: \(status.rawValue)")
                if status == .authorized && !self.browser.isBrowsing {
                    self.browser.start()
                }
            }
            self.browser.requestControlAuthorization { [weak self] status in
                guard let self = self else { return }
                self.log("ICDeviceBrowser control auth: \(status.rawValue)")
                if status == .authorized {
                    self.devicesLock.lock()
                    let empty = self.availableCameras.isEmpty
                    self.devicesLock.unlock()
                    if empty {
                        self.browser.stop()
                        self.browser.start()
                    }
                } else if status == .denied || status == .restricted {
                    self.setCachedLastError("USB camera control permission was denied. Allow it in iPhone Settings → Privacy & Security.")
                }
            }
            if !self.browser.isBrowsing {
                self.browser.start()
            }
        }
        log("USB camera browser started (roving mode)")
    }

    func stopCameraBrowserOnly() {
        DispatchQueue.main.async {
            if self.browser.isBrowsing {
                self.browser.stop()
            }
        }
        camQueue.async { [weak self] in
            self?.closeCamera()
        }
    }

    #if !ROVING_STANDALONE
    func start() {
        serverLock.lock()
        if isRunning {
            serverLock.unlock()
            return
        }
        isRunning = true
        restartHttpServersLocked()
        serverLock.unlock()

        DispatchQueue.main.async {
            self.watchPower()
            self.browserAuthRequested = true
            self.browser.requestContentsAuthorization { _ in }
            self.browser.requestControlAuthorization { [weak self] status in self?.noteUsbAccess(status) }
            if !self.browser.isBrowsing {
                self.browser.start()
            }
        }

        log("Camera helper & local booth server listening on port \(IccCameraHelper.port)")
    }

    func stop() {
        serverLock.lock()
        isRunning = false
        serverGeneration &+= 1
        closeListenersLocked()
        serverLock.unlock()
        DispatchQueue.main.async {
            self.browser.stop()
        }
        camQueue.async { [weak self] in
            self?.closeCamera()
        }
    }

    func ensureListening(forceRestart: Bool = false) {
        serverLock.lock()
        guard isRunning else {
            serverLock.unlock()
            start()
            return
        }
        var restartNeeded = forceRestart
        if !restartNeeded {
            if serverSock4 < 0 && serverSock6 < 0 {
                restartNeeded = true
            } else {
                for s in [serverSock4, serverSock6] where s >= 0 {
                    var err: Int32 = 0
                    var len = socklen_t(MemoryLayout<Int32>.size)
                    if getsockopt(s, SOL_SOCKET, SO_ERROR, &err, &len) != 0 || err != 0 {
                        restartNeeded = true
                    }
                }
            }
        }
        if restartNeeded {
            restartHttpServersLocked()
            serverLock.unlock()
            log("Restarted local booth HTTP listeners (force=\(forceRestart))")
        } else {
            serverLock.unlock()
        }
    }

    private func isServerRunning() -> Bool {
        serverLock.lock()
        let v = isRunning
        serverLock.unlock()
        return v
    }

    private func isCurrentListener(sock: Int32, generation: Int, isIPv6: Bool) -> Bool {
        serverLock.lock()
        let ok = isRunning && serverGeneration == generation && ((isIPv6 ? serverSock6 : serverSock4) == sock)
        serverLock.unlock()
        return ok
    }

    private func closeListenersLocked() {
        if serverSock4 >= 0 {
            let s = serverSock4
            serverSock4 = -1
            Darwin.shutdown(s, SHUT_RDWR)
            Darwin.close(s)
        }
        if serverSock6 >= 0 {
            let s = serverSock6
            serverSock6 = -1
            Darwin.shutdown(s, SHUT_RDWR)
            Darwin.close(s)
        }
    }

    private func restartHttpServersLocked() {
        serverGeneration &+= 1
        let gen = serverGeneration
        closeListenersLocked()
        let s4 = bindIPv4(port: IccCameraHelper.port)
        let s6 = bindIPv6(port: IccCameraHelper.port)
        serverSock4 = s4
        serverSock6 = s6
        if s4 >= 0 {
            acceptQueue.async { [weak self] in
                self?.acceptLoop(sock: s4, generation: gen, isIPv6: false)
            }
        }
        if s6 >= 0 {
            acceptQueue.async { [weak self] in
                self?.acceptLoop(sock: s6, generation: gen, isIPv6: true)
            }
        }
        if s4 < 0 && s6 < 0 && isRunning && !restartScheduled {
            restartScheduled = true
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.35) { [weak self] in
                guard let self = self else { return }
                self.serverLock.lock()
                self.restartScheduled = false
                if self.isRunning && self.serverSock4 < 0 && self.serverSock6 < 0 {
                    self.restartHttpServersLocked()
                }
                self.serverLock.unlock()
            }
        }
    }

    private func scheduleServerRestart() {
        serverLock.lock()
        if !isRunning || restartScheduled {
            serverLock.unlock()
            return
        }
        restartScheduled = true
        serverLock.unlock()
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.25) { [weak self] in
            guard let self = self else { return }
            self.serverLock.lock()
            self.restartScheduled = false
            if self.isRunning {
                self.restartHttpServersLocked()
            }
            self.serverLock.unlock()
        }
    }
    #endif

    // MARK: - Power and camera permission

    /// Main thread only (UIDevice).
    private func watchPower() {
        UIDevice.current.isBatteryMonitoringEnabled = true
        notePower()
        if powerObserver == nil {
            powerObserver = NotificationCenter.default.addObserver(forName: UIDevice.batteryStateDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
                self?.notePower()
            }
        }
    }

    private func notePower() {
        let state = UIDevice.current.batteryState
        let on = (state == .charging || state == .full)
        stateLock.lock()
        let changed = cachedPowerIn != on
        cachedPowerIn = on
        stateLock.unlock()
        if changed { log("Power: \(on ? "charging" : "not charging")") }
    }

    private func powerIn() -> Bool {
        stateLock.lock()
        let v = cachedPowerIn
        stateLock.unlock()
        return v
    }

    private func noteUsbAccess(_ status: ICAuthorizationStatus) {
        let text = status == .authorized ? "allowed" : (status == .denied ? "denied" : (status == .restricted ? "restricted" : "not asked"))
        stateLock.lock()
        cachedUsbAccess = text
        stateLock.unlock()
    }

    /// Sent with every failed connection: tells "the iPad sees no camera at all" (hub, cable, port) from "it sees it but cannot open it".
    private func openFailJson(code: String, message: String) -> [String: Any] {
        stateLock.lock()
        let access = cachedUsbAccess
        stateLock.unlock()
        return [
            "ok": false,
            "code": code,
            "error": message,
            "charging": powerIn(),
            "seen": discoveredCameraNames(),
            "access": access
        ]
    }

    // MARK: - ICDeviceBrowserDelegate

    func deviceBrowser(_ browser: ICDeviceBrowser, didAdd device: ICDevice, moreComing: Bool) {
        guard let camera = device as? ICCameraDevice else { return }
        devicesLock.lock()
        if !availableCameras.contains(where: { $0.uuidString == camera.uuidString }) {
            availableCameras.append(camera)
            log("Discovered USB camera: \(camera.name ?? "Unknown") (\(camera.productKind ?? ""))")
        }
        devicesLock.unlock()
    }

    func deviceBrowser(_ browser: ICDeviceBrowser, didRemove device: ICDevice, moreGoing: Bool) {
        guard let camera = device as? ICCameraDevice else { return }
        devicesLock.lock()
        availableCameras.removeAll(where: { $0.uuidString == camera.uuidString })
        devicesLock.unlock()

        camQueue.async { [weak self] in
            guard let self = self else { return }
            if self.activeCamera?.uuidString == camera.uuidString {
                self.log("Active camera disconnected")
                self.resetCameraState()
            }
        }
    }

    // MARK: - ICDeviceDelegate

    func device(_ device: ICDevice, didOpenSessionWithError error: Error?) {}
    func device(_ device: ICDevice, didCloseSessionWithError error: Error?) {}
    func didRemove(_ device: ICDevice) {
        devicesLock.lock()
        availableCameras.removeAll(where: { $0.uuidString == device.uuidString })
        devicesLock.unlock()
        camQueue.async { [weak self] in
            if self?.activeCamera?.uuidString == device.uuidString {
                self?.resetCameraState()
            }
        }
    }
    func deviceDidBecomeReady(_ device: ICDevice) {
        log("Camera ready: \(device.name ?? "")")
    }
    func device(_ device: ICDevice, didEncounterError error: Error?) {
        log("Camera error: \(error?.localizedDescription ?? "unknown")")
    }

    // MARK: - ICCameraDeviceDelegate & ICCameraDeviceDownloadDelegate

    func cameraDevice(_ camera: ICCameraDevice, didRemove items: [ICCameraItem]) {}
    func cameraDevice(_ camera: ICCameraDevice, didReceiveThumbnail thumbnail: CGImage?, for item: ICCameraItem, error: Error?) {}
    func cameraDevice(_ camera: ICCameraDevice, didReceiveMetadata metadata: [AnyHashable: Any]?, for item: ICCameraItem, error: Error?) {}
    func cameraDevice(_ camera: ICCameraDevice, didRenameItems items: [ICCameraItem]) {}
    func cameraDeviceDidChangeCapability(_ camera: ICCameraDevice) {}
    func cameraDevice(_ camera: ICCameraDevice, didReceivePTPEvent eventData: Data) {}
    func deviceDidBecomeReady(withCompleteContentCatalog device: ICCameraDevice) {
        markCatalogReady()
        log("Content catalog ready: \(device.name ?? "")")
    }
    func cameraDeviceDidRemoveAccessRestriction(_ device: ICDevice) {}
    func cameraDeviceDidEnableAccessRestriction(_ device: ICDevice) {}

    func cameraDevice(_ camera: ICCameraDevice, didAdd items: [ICCameraItem]) {
        genericLock.lock()
        let hasWaiter = !genericWaiters.isEmpty
        genericLock.unlock()

        let files = items.compactMap { $0 as? ICCameraFile }
        guard !files.isEmpty else { return }

        if hasWaiter {
            // Pick JPEG over RAW if multiple files arrive (e.g. Fujifilm / Olympus / Pentax RAW+JPEG)
            let picked = files.first(where: {
                let n = ($0.name ?? "").lowercased()
                return n.hasSuffix(".jpg") || n.hasSuffix(".jpeg")
            }) ?? files[0]

            let tempDir = FileManager.default.temporaryDirectory
            let filename = picked.name ?? "capture-\(nowMs()).jpg"
            let options: [ICDownloadOption: Any] = [
                .downloadsDirectoryURL: tempDir,
                .saveAsFilename: filename,
                .overwrite: true
            ]
            genericLock.lock()
            genericPendingFile = picked
            genericLock.unlock()

            camera.requestDownloadFile(
                picked,
                options: options,
                downloadDelegate: self,
                didDownloadSelector: #selector(didDownloadFile(_:error:options:contextInfo:)),
                contextInfo: nil
            )
            return
        }

        // Passive roving watch: primary capture path for Olympus / Fujifilm / Pentax / Generic PTP,
        // and delayed fallback for Nikon (D5300/D5600 MTP) / Canon if ImageCaptureCore consumes ObjectAdded before GetEvent.
        let pw = passiveWatchState()
        guard pw.watching else { return }
        // While iPadOS still lists the card (the first seconds) only a photo dated right now is a new one.
        let latest = Date(timeIntervalSinceNow: 60)
        let cutoffDate = Date(timeIntervalSince1970: Double(pw.openedAt) / 1000.0 - 8.0)
        let jpegs = files.filter { file in
            let n = (file.name ?? "").lowercased()
            guard n.hasSuffix(".jpg") || n.hasSuffix(".jpeg") else { return false }
            if let created = file.creationDate {
                if created < cutoffDate || (!pw.active && created > latest) { return false }
            } else if !pw.active {
                return false
            } else if pw.brandName == "canon" || pw.brandName == "nikon" {
                // Require creationDate on Canon/Nikon fallback so initial catalog items lacking dates never trigger
                return false
            }
            return true
        }
        guard !jpegs.isEmpty else { return }

        let isActiveBrand = (pw.brandName == "canon" || pw.brandName == "nikon")
        for picked in jpegs {
            let expectedSize = Int(picked.fileSize)
            if isActiveBrand && expectedSize > 0 && wasRecentlyDeliveredActive(size: expectedSize) {
                continue
            }
            if isActiveBrand {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.85) { [weak self, weak camera] in
                    if let cam = camera { self?.passiveDownload(picked, from: cam) }
                }
            } else {
                passiveDownload(picked, from: camera)
            }
        }
    }

    private func passiveDownload(_ picked: ICCameraFile, from cam: ICCameraDevice) {
        let still = passiveWatchState()
        guard still.watching else { return }
        let expectedSize = Int(picked.fileSize)
        if (still.brandName == "canon" || still.brandName == "nikon") && expectedSize > 0 && wasRecentlyDeliveredActive(size: expectedSize) {
            return
        }
        let origName = picked.name ?? "capture.jpg"
        let uniqueName = "rove_\(nowMs())_\(origName)"
        let tempDir = FileManager.default.temporaryDirectory
        genericLock.lock()
        passiveInFlightFiles["\(origName)#\(picked.fileSize)"] = tempDir.appendingPathComponent(uniqueName)
        genericLock.unlock()

        let options: [ICDownloadOption: Any] = [
            .downloadsDirectoryURL: tempDir,
            .saveAsFilename: uniqueName,
            .overwrite: true
        ]
        cam.requestDownloadFile(
            picked,
            options: options,
            downloadDelegate: self,
            didDownloadSelector: #selector(didDownloadFile(_:error:options:contextInfo:)),
            contextInfo: nil
        )
    }

    /// A photo iPadOS reported did not download: again in a moment, up to 8 times. (Unplugged: the card is compared after the reconnect.)
    private func passiveRetry(_ file: ICCameraFile, key: String) {
        genericLock.lock()
        let n = (passiveTries[key] ?? 0) + 1
        passiveTries[key] = n <= 8 ? n : nil
        genericLock.unlock()
        guard n <= 8, let cam = file.device as? ICCameraDevice, isCameraStillPresent(cam) else { return }
        log("Passive roving photo failed, try \(n): \(file.name ?? "photo")")
        DispatchQueue.main.asyncAfter(deadline: .now() + min(8.0, 0.25 * pow(2.0, Double(n)))) { [weak self, weak cam] in
            if let cam = cam { self?.passiveDownload(file, from: cam) }
        }
    }

    @objc func didDownloadFile(
        _ file: ICCameraFile,
        error: Error?,
        options: [String: Any],
        contextInfo: UnsafeMutableRawPointer?
    ) {
        let key = "\(file.name ?? "capture.jpg")#\(file.fileSize)"
        genericLock.lock()
        let waiters = genericWaiters
        if !waiters.isEmpty {
            genericWaiters.removeAll()
            genericPendingFile = nil
        }
        let passiveUrl = passiveInFlightFiles.removeValue(forKey: key)
        genericLock.unlock()

        if !waiters.isEmpty {
            if let err = error {
                for w in waiters { w(.failure(CamErr("CAPTURE", err.localizedDescription))) }
                return
            }

            let tempDir = FileManager.default.temporaryDirectory
            let savedName = (options[ICDownloadOption.savedFilename.rawValue] as? String) ?? (file.name ?? "capture.jpg")
            let downloadedUrl = tempDir.appendingPathComponent(savedName)
            if let data = try? Data(contentsOf: downloadedUrl), !data.isEmpty {
                try? FileManager.default.removeItem(at: downloadedUrl)
                for w in waiters { w(.success(data)) }
            } else {
                for w in waiters { w(.failure(CamErr("CAPTURE", "Downloaded file is empty or missing."))) }
            }
            return
        }

        guard error == nil else {
            if let u = passiveUrl { try? FileManager.default.removeItem(at: u) }
            passiveRetry(file, key: key)
            return
        }
        let tempDir = FileManager.default.temporaryDirectory
        let savedName = options[ICDownloadOption.savedFilename.rawValue] as? String
        let targetUrl: URL
        if let sn = savedName {
            targetUrl = tempDir.appendingPathComponent(sn)
        } else if let pu = passiveUrl {
            targetUrl = pu
        } else {
            targetUrl = tempDir.appendingPathComponent(file.name ?? "capture.jpg")
        }
        if let data = try? Data(contentsOf: targetUrl), data.count > 4, data[0] == 0xFF, data[1] == 0xD8 {
            try? FileManager.default.removeItem(at: targetUrl)
            let pw = passiveWatchState()
            if (pw.brandName == "canon" || pw.brandName == "nikon") && wasRecentlyDeliveredActive(size: data.count) {
                return
            }
            genericLock.lock()
            passiveRovingPhotos.append(data)
            passiveTries[key] = nil
            genericLock.unlock()
            log("Passive roving photo received: \(file.name ?? "photo") (\(data.count / 1024) KB)")
        } else {
            try? FileManager.default.removeItem(at: targetUrl)
            passiveRetry(file, key: key)
        }
    }

    // MARK: - Low-Level PTP Transport over ImageCaptureCore

    private func ptpContainer(code: UInt16, params: [UInt32] = []) -> Data {
        let tid = ptpTid
        ptpTid &+= 1

        var data = Data()
        func putU32(_ v: UInt32) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        func putU16(_ v: UInt16) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        putU32(UInt32(12 + params.count * 4))
        putU16(1) // PTP_USB_CONTAINER_COMMAND
        putU16(code)
        putU32(tid)
        for p in params { putU32(p) }
        return data
    }

    private func le16(_ d: Data, _ o: Int) -> UInt16 {
        guard o >= 0, o + 2 <= d.count else { return 0 }
        return UInt16(d[o]) | (UInt16(d[o + 1]) << 8)
    }

    private func le32(_ d: Data, _ o: Int) -> UInt32 {
        guard o >= 0, o + 4 <= d.count else { return 0 }
        return UInt32(d[o])
            | (UInt32(d[o + 1]) << 8)
            | (UInt32(d[o + 2]) << 16)
            | (UInt32(d[o + 3]) << 24)
    }

    private func isCameraStillPresent(_ cam: ICCameraDevice) -> Bool {
        devicesLock.lock()
        let ok = availableCameras.contains(where: { $0.uuidString == cam.uuidString })
        devicesLock.unlock()
        return ok
    }

    private func parsePtpCompletion(_ d1: Data, _ d2: Data) -> (resp: Data, data: Data) {
        // Apple's closure is documented as (responseData, ptpResponseData, error) where ptpResponseData
        // is the 12+ byte Type-3 Response Container, though some callers treat d1 as response.
        // Detect the Type-3 Response Container explicitly by container length + type == 3.
        let d2IsResp = d2.count >= 12 && le32(d2, 0) == UInt32(d2.count) && le16(d2, 4) == 3
        let d1IsResp = d1.count >= 12 && le32(d1, 0) == UInt32(d1.count) && le16(d1, 4) == 3
        if d2IsResp { return (d2, d1) }
        if d1IsResp { return (d1, d2) }
        if !d2.isEmpty { return (d2, d1) }
        return (d1, d2)
    }

    private func transact(_ code: UInt16, params: [UInt32] = [], outData: Data? = nil, timeout: TimeInterval = 15.0) throws -> PtpResp {
        guard let cam = activeCamera else {
            throw CamErr("GONE", "The camera isn't connected.")
        }

        let cmd = ptpContainer(code: code, params: params)
        let sema = DispatchSemaphore(value: 0)
        var outResp = Data()
        var outPayload = Data()
        var outErr: Error?

        cam.requestSendPTPCommand(cmd, outData: outData) { [weak self] d1, d2, err in
            if let self = self {
                let parsed = self.parsePtpCompletion(d1, d2)
                outResp = parsed.resp
                outPayload = parsed.data
            }
            if let err = err {
                outErr = err
            }
            sema.signal()
        }

        if sema.wait(timeout: .now() + timeout) == .timedOut {
            if !isCameraStillPresent(cam) {
                resetCameraState()
                throw CamErr("GONE", "The camera was unplugged.")
            }
            throw CamErr("ERROR", "Camera timed out on \(hex(code)).", transient: true)
        }

        let hasType3Resp = outResp.count >= 12 && le32(outResp, 0) == UInt32(outResp.count) && le16(outResp, 4) == 3
        if let err = outErr, !hasType3Resp {
            if !isCameraStillPresent(cam) {
                resetCameraState()
                throw CamErr("GONE", "The camera was unplugged.")
            }
            throw CamErr("ERROR", err.localizedDescription, transient: true)
        }

        var respCode: UInt16 = 0
        var respParams: [UInt32] = []
        if outResp.count >= 12 && le16(outResp, 4) == 3 {
            respCode = le16(outResp, 6)
            var off = 12
            while off + 4 <= outResp.count {
                respParams.append(le32(outResp, off))
                off += 4
            }
        } else if outResp.count >= 2 {
            respCode = le16(outResp, 0)
        } else {
            respCode = PTP_OK
        }

        return PtpResp(code: respCode, params: respParams, data: outPayload)
    }

    @discardableResult
    private func op(_ code: UInt16, _ params: UInt32...) throws -> UInt16 {
        return try transact(code, params: params).code
    }

    private func opP(_ code: UInt16, _ params: UInt32...) throws -> PtpResp {
        return try transact(code, params: params)
    }

    private func opRead(_ code: UInt16, _ params: UInt32..., timeout: TimeInterval = 30.0) throws -> PtpResp {
        return try transact(code, params: params, outData: nil, timeout: timeout)
    }

    @discardableResult
    private func opWrite(_ code: UInt16, data: Data, _ params: UInt32...) throws -> UInt16 {
        return try transact(code, params: params, outData: data).code
    }

    private func has(_ opCode: UInt16) -> Bool {
        return ops.contains(opCode) || (brand == .nikon && NIKON_OPS.contains(opCode))
    }

    // MARK: - PTP Dataset Reader

    private class Rd {
        let b: Data
        var p = 0
        init(_ b: Data) { self.b = b }

        func u8() -> UInt8 {
            guard p < b.count else { p += 1; return 0 }
            let v = b[p]
            p += 1
            return v
        }

        func u16() -> UInt16 {
            guard p + 2 <= b.count else { p += 2; return 0 }
            let v = UInt16(b[p]) | (UInt16(b[p + 1]) << 8)
            p += 2
            return v
        }

        func u32() -> UInt32 {
            guard p + 4 <= b.count else { p += 4; return 0 }
            let v = UInt32(b[p]) | (UInt32(b[p + 1]) << 8) | (UInt32(b[p + 2]) << 16) | (UInt32(b[p + 3]) << 24)
            p += 4
            return v
        }

        func str() -> String {
            let n = Int(u8())
            guard n > 0 else { return "" }
            var chars: [UInt16] = []
            for _ in 0..<n {
                let c = u16()
                if c != 0 { chars.append(c) }
            }
            return String(utf16CodeUnits: chars, count: chars.count)
        }

        func u16Set() -> Set<UInt16> {
            let n = Int(u32())
            guard n >= 0 && n <= 8192 else { return [] }
            var s = Set<UInt16>()
            for _ in 0..<n { s.insert(u16()) }
            return s
        }

        func value(type: UInt16) -> String? {
            switch type {
            case 1: return String(Int8(bitPattern: u8()))
            case 2: return String(u8())
            case 3: return String(Int16(bitPattern: u16()))
            case 4: return String(u16())
            case 5: return String(Int32(bitPattern: u32()))
            case 6: return String(u32())
            case 0xFFFF: return str()
            default: return nil
            }
        }
    }

    // MARK: - Device Info & Brand Detection

    private func readInfo() throws -> Bool {
        let r = try opRead(0x1001)
        if r.code != PTP_OK && r.code != 0 { return false }
        let rd = Rd(r.data)
        _ = rd.u16()               // StandardVersion
        vendorExt = rd.u32()       // VendorExtensionID
        _ = rd.u16()               // VendorExtensionVersion
        _ = rd.str()               // VendorExtensionDesc
        _ = rd.u16()               // FunctionalMode
        ops = rd.u16Set()          // OperationsSupported
        _ = rd.u16Set()            // EventsSupported
        props = rd.u16Set()        // DevicePropertiesSupported
        _ = rd.u16Set()            // CaptureFormats
        _ = rd.u16Set()            // ImageFormats
        camMaker = rd.str()
        camModel = rd.str()

        let makerLow = (camMaker + " " + (activeCamera?.name ?? "")).lowercased()
        if vendorExt == 0x0A || makerLow.contains("nikon") {
            brand = .nikon
        } else if vendorExt == 0x0B || makerLow.contains("canon") {
            brand = .canon
        } else if vendorExt == 0x11 || makerLow.contains("sony") {
            brand = .sony
        } else if makerLow.contains("olympus") || makerLow.contains("om digital") || makerLow.contains("om system") || ops.contains(0x9481) {
            brand = .olympus
        } else {
            brand = .generic
        }

        let sampleOps: [UInt16] = brand == .canon ? [0x9114, 0x9115, 0x9116, 0x9153, 0x9110, 0x910F, 0x9128, 0x911A] :
                                  brand == .sony ? [0x9201, 0x9202, 0x9205, 0x9207, 0x9209] :
                                  brand == .olympus ? [0x9481, 0x9484, 0x9485] :
                                  [0x9201, 0x9203, 0x90C0, 0x90C7, 0x90C8, 0x100E]
        let listed = sampleOps.filter { ops.contains($0) }.map { String(format: "%04X", $0) }.joined(separator: " ")
        diag = "vendor \(vendorExt), \(ops.count) ops, lists: \(listed.isEmpty ? "none" : listed)"
        log("DeviceInfo \(camMaker) \(camModel) [\(brand.rawValue)]: \(diag)")
        return true
    }

    // MARK: - Open / Close

    private func resetCameraState() {
        activeCamera = nil
        brand = .none
        vendorExt = 0
        camMaker = ""
        camModel = ""
        camName = ""
        ops = []
        props = []
        live = false
        setupNote = ""
        diag = ""
        let wasRoving = rovingMode
        if wasRoving { rove.connectionLost() }
        rovingMode = false
        keepOnCard = false
        lastBatteryPollAt = 0
        eosVals.removeAll()
        eosAvail.removeAll()
        canonNew.removeAll()
        roveOpenNews.removeAll()
        roveBad = 0
        roveHadNews = false
        gotFrame = false
        canonLiveOffAt = 0
        lastPollEvents = 0
        canonToHost = false
        canonHostGaveUp = false
        canonHostWorked = false
        canonDestOrig = SAVETO_CARD
        canonAspectChanged = false
        canonAspectCrop = false
        canonAspectOrig = 0
        sonyAt = 0
        sonyVer = 2
        sonyDestBlocked = false
        shotFocus = ""
        pressReset()
        setCachedCamera(open: false, name: "")
        setCachedBattery(-1)
        setPassiveWatch(enabled: false, catalogReady: false)
        genericLock.lock()
        if !wasRoving { passiveRovingPhotos.removeAll() }       // roving: they are here already, the next poll hands them over
        passiveInFlightFiles.removeAll()
        genericLock.unlock()
    }

    /// dead: the camera no longer answers, so don't wait for it to say goodbye.
    private func closeCamera(dead: Bool = false) {
        if let cam = activeCamera {
            if !dead {
                if brand == .nikon && live {
                    _ = try? op(0x9202)
                } else if brand == .canon {
                    canonToCard(giveUp: false)
                    canonRestoreAspect()
                    if live { _ = try? setEos(0xD1B0, 0) }
                    _ = try? op(0x9115, 0)
                    _ = try? op(0x9114, 0)
                } else if brand == .sony {
                    try? sonyReleaseButtons()
                }
            }
            let sema = DispatchSemaphore(value: 0)
            cam.requestCloseSession(options: nil) { _ in sema.signal() }
            _ = sema.wait(timeout: .now() + 2.0)
        }
        resetCameraState()
    }

    private func listCamerasJson() -> [String: Any] {
        devicesLock.lock()
        let cams = availableCameras
        devicesLock.unlock()
        if cams.isEmpty {
            kickBrowser(force: false)
        }

        var list: [[String: Any]] = []
        for cam in cams {
            let n = cam.name ?? "USB camera"
            let low = n.lowercased()
            let isCam = !low.contains("card reader") && !low.contains("storage")
            list.append([
                "name": n,
                "maker": "",
                "model": cam.productKind ?? "",
                "camera": isCam
            ])
        }

        var openFlag = false
        var openName = ""
        var lag = 0
        var cropFlag = false
        if isCapturing() {
            let cached = getCachedCamera()
            openFlag = cached.open
            openName = cached.name
        } else {
            camQueue.sync {
                if let ac = activeCamera, isCameraStillPresent(ac) {
                    openFlag = true
                    openName = camName
                    lag = lastShutterMs
                    cropFlag = (brand == .canon && canonAspectCrop)
                } else if activeCamera != nil {
                    resetCameraState()
                }
            }
        }

        return [
            "ok": true,
            "devices": list,
            "open": openFlag,
            "name": openName,
            "shutterMs": lag,
            "aspectCrop": cropFlag
        ]
    }

    private func openCamera(fresh: Bool, classic: Bool, roving: Bool = false, saveToCard: Bool = false) throws -> [String: Any] {
        classicNikon = classic
        if fresh { recoverNext = true }
        if !roving {
            rove.forget()
            roveReady.removeAll()
        }
        let wantCard = roving ? rovingSaveToCard : saveToCard

        if let ac = activeCamera {
            if !fresh && isCameraStillPresent(ac) && rovingMode == roving && keepOnCard == wantCard {
                do {
                    try alive()
                    return infoJson()
                } catch {
                    closeCamera()
                }
            } else {
                closeCamera()
            }
        }

        keepOnCard = wantCard

        var cams = rescanCamerasIfEmpty(waitMs: roving ? 600 : 1100)
        if cams.isEmpty {
            devicesLock.lock()
            cams = availableCameras
            devicesLock.unlock()
        }

        guard !cams.isEmpty else {
            // Not once a camera has worked here while charging: then the hub is fine and the camera is off, flat or unplugged.
            let hint = !roving && powerIn() && !UserDefaults.standard.bool(forKey: workedOnPowerKey)
                ? "The iPad has power but can\u{2019}t see the camera. Check the camera is on (Wi-Fi OFF on Canon M50) and its cable carries data. Using a USB hub? Try another port for the camera: USB-A if there is one, never the PD (charging) port. Keep the iPad unlocked and tap Allow if it asks. Still nothing? Plug the camera straight into the iPad."
                : roving
                ? "No DSLR detected on USB. Plug your camera into this iPhone/iPad with a USB data cable, turn it on, set Canon R-series USB app to 'Photo Import/Remote Control', and turn camera Wi-Fi OFF."
                : "No camera found. Plug your camera into the iPad using a USB data cable and powered USB-C hub, switch it on (Wi-Fi OFF on Canon M50), and allow camera access if iPadOS asks."
            throw CamErr("NOCAMERA", hint)
        }

        var lastErr: CamErr?
        for cam in cams {
            do {
                return try openOne(cam, roving: roving, saveToCard: wantCard)
            } catch let e as CamErr {
                log("Skipped \(cam.name ?? "camera"): \(e.message)")
                if lastErr == nil || (lastErr?.code == "NOCAMERA" && e.code != "NOCAMERA") {
                    lastErr = e
                }
                closeCamera()
            } catch {
                closeCamera()
            }
        }

        if let e = lastErr { throw e }
        throw CamErr("NOCAMERA", "No supported camera found on USB.")
    }

    private func openOne(_ cam: ICCameraDevice, roving: Bool = false, saveToCard: Bool = false) throws -> [String: Any] {
        activeCamera = cam
        rovingMode = roving
        keepOnCard = roving ? rovingSaveToCard : saveToCard
        cam.delegate = self

        func ensureSessionOpen(retryOnFail: Bool) throws {
            if !cam.hasOpenSession {
                let sema = DispatchSemaphore(value: 0)
                var openErr: Error?
                cam.requestOpenSession(options: nil) { err in
                    openErr = err
                    sema.signal()
                }
                let timedOut = sema.wait(timeout: .now() + 8.0) == .timedOut
                if timedOut || openErr != nil {
                    if retryOnFail {
                        log("Session open failed/timed out, closing stale session and retrying")
                        let cs = DispatchSemaphore(value: 0)
                        cam.requestCloseSession(options: nil) { _ in cs.signal() }
                        _ = cs.wait(timeout: .now() + 2.0)
                        Thread.sleep(forTimeInterval: 0.4)
                        try ensureSessionOpen(retryOnFail: false)
                        return
                    }
                    if timedOut {
                        throw CamErr("ERROR", "The camera took too long to open. Unplug and replug the USB cable, then try again.")
                    }
                    if let err = openErr {
                        throw CamErr("ERROR", "Failed to open camera: \(err.localizedDescription)")
                    }
                }
            }
        }

        try ensureSessionOpen(retryOnFail: true)

        var gotInfo = false
        for attempt in 0..<3 {
            gotInfo = (try? readInfo()) ?? false
            if gotInfo { break }
            if attempt < 2 { Thread.sleep(forTimeInterval: 0.25) }
        }
        if !gotInfo {
            let cs = DispatchSemaphore(value: 0)
            cam.requestCloseSession(options: nil) { _ in cs.signal() }
            _ = cs.wait(timeout: .now() + 2.0)
            Thread.sleep(forTimeInterval: 0.4)
            try ensureSessionOpen(retryOnFail: false)
            gotInfo = try readInfo()
        }
        guard gotInfo else {
            throw CamErr("UNSUPPORTED", "The camera did not return USB device info.")
        }

        setupNote = ""
        live = false
        roveOpenNews.removeAll()
        // Before remote control starts: what is on the card? A Sony shows its card only when it is not remote controlled.
        let onCard = roving && brand != .sony ? try roveListCard() : nil
        switch brand {
        case .nikon:
            let cleanModel = camModel.replacingOccurrences(of: "NIKON", with: "").replacingOccurrences(of: "Nikon", with: "").trimmingCharacters(in: .whitespaces)
            camName = (camMaker.lowercased().hasPrefix("nikon") ? "Nikon " : "\(camMaker) ") + cleanModel
            log("Opened \(camName)\(roving ? " (roving)" : "")")
            try prepareNikon()
        case .canon:
            let cleanModel = camModel.replacingOccurrences(of: "Canon", with: "", options: .caseInsensitive).trimmingCharacters(in: .whitespaces)
            camName = "Canon \(cleanModel)".trimmingCharacters(in: .whitespaces)
            log("Opened \(camName)\(roving ? " (roving)" : "")")
            try prepareCanon()
        case .sony:
            camName = sonyName(camModel)
            log("Opened \(camName)\(roving ? " (roving)" : "")")
            try prepareSony()
        case .olympus:
            camName = "\(camMaker) \(camModel)".trimmingCharacters(in: .whitespaces)
            if camName.isEmpty { camName = cam.name ?? "Olympus camera" }
            log("Opened \(camName)\(roving ? " (roving)" : "")")
            try prepareOlympus()
        case .generic, .none:
            let rawName = "\(camMaker) \(camModel)".trimmingCharacters(in: .whitespaces)
            camName = rawName.isEmpty ? (cam.name ?? "USB Camera") : rawName
            log("Opened \(camName) (generic PTP\(roving ? ", roving" : ""))")
            try prepareGeneric()
        }
        if roving && (brand == .generic || brand == .olympus || brand == .nikon || brand == .canon) {
            setPassiveWatch(enabled: true, brandName: brand.rawValue, catalogReady: false, openedAt: nowMs())
        } else {
            setPassiveWatch(enabled: false, brandName: "", catalogReady: false)
        }
        if roving { roveOpened(onCard) }
        setCachedCamera(open: true, name: camName)
        let bat = batteryNow()
        setCachedBattery(bat)
        lastBatteryPollAt = nowMs()
        setCachedLastError("")
        return infoJson()
    }

    private func infoJson() -> [String: Any] {
        let cn = (brand == .canon)
        let mf = cn && canonLensMf()
        let older = cn && !has(0x9128)
        let dslr = cn && canonIsDslr()
        let keepLive = cn && canonKeepCardAndLcd()
        return [
            "ok": true,
            "name": camName,
            "model": camModel,
            "maker": camMaker,
            "brand": brand.rawValue,
            "vendor": vendorExt,
            "liveview": live,
            "battery": batteryNow(),
            "note": setupNote,
            "diag": diag,
            "shutterMs": lastShutterMs,
            "preFocus": !cn || has(0x9128),
            "olderCanon": older,
            "lensMf": mf,
            "canonDslr": dslr,
            "canonKeepLive": keepLive,
            "saveTo": cn ? (canonToHost ? "host" : "card") : "",
            "toCard": cn && !canonToHost && !keepLive && !keepOnCard,
            "aspectCrop": (cn && canonAspectCrop),
            "charging": powerIn()
        ]
    }

    private func cameraInfoJson() -> [String: Any] {
        if isCapturing() {
            let cached = getCachedCamera()
            return [
                "ok": true,
                "open": cached.open,
                "name": cached.name,
                "shutterMs": 0
            ]
        }
        return camQueue.sync {
            guard let ac = activeCamera, isCameraStillPresent(ac) else {
                if activeCamera != nil { resetCameraState() }
                return ["ok": true, "open": false, "name": ""]
            }
            let cn = (brand == .canon)
            let mf = cn && canonLensMf()
            let older = cn && !has(0x9128)
            let dslr = cn && canonIsDslr()
            let keepLive = cn && canonKeepCardAndLcd()
            return [
                "ok": true,
                "open": true,
                "name": camName,
                "shutterMs": lastShutterMs,
                "preFocus": !cn || has(0x9128),
                "olderCanon": older,
                "lensMf": mf,
                "canonDslr": dslr,
                "canonKeepLive": keepLive,
                "saveTo": cn ? (canonToHost ? "host" : "card") : "",
                "toCard": cn && !canonToHost && !keepLive && !keepOnCard,
                "aspectCrop": (cn && canonAspectCrop)
            ]
        }
    }

    private func alive() throws {
        if brand == .nikon {
            _ = try op(0x90C8)
            return
        }
        if brand == .canon && has(0x911D) {
            _ = try op(0x911D)
            return
        }
        _ = try opRead(0x1001)
    }

    private func needCamera() throws {
        guard let cam = activeCamera, isCameraStillPresent(cam) else {
            resetCameraState()
            throw CamErr("GONE", "The camera isn't connected.")
        }
    }

    private func batteryNow() -> Int {
        if brand == .canon {
            if pollAt == 0 || nowMs() - pollAt > 2000 {
                try? canonPoll()
            }
            if let v = eosVals[0xD111] {
                switch v {
                case 1: return 10
                case 6: return 25
                case 2: return 50
                case 5: return 75
                case 3: return 100
                case 7...100: return Int(v)
                default: return -1
                }
            }
            return -1
        }
        if brand == .sony || !props.contains(0x5001) { return -1 }
        if let r = try? opRead(0x1015, 0x5001), r.code == PTP_OK, let b = r.data.first {
            return b <= 100 ? Int(b) : -1
        }
        return -1
    }

    // MARK: - Booth Dispatch Methods (called on camQueue)

    private func setLive(on: Bool) throws {
        try needCamera()
        if !on {
            switch brand {
            case .canon: try canonLiveOff()
            case .sony: live = false
            case .nikon: try nikonLiveOff()
            case .olympus, .generic, .none: live = false
            }
        } else if brand == .canon {
            try canonRestartLive()
        } else if !live {
            switch brand {
            case .canon: try canonLiveOn()
            case .sony: live = true
            case .nikon: try nikonLiveOn()
            case .olympus: live = true
            case .generic, .none:
                if ops.contains(0x902C) || ops.contains(0x900C) { live = true }
                else { throw CamErr("LIVEVIEW", "\(camName) does not stream live view over USB PTP. For live view + photos on this camera model, use an HDMI capture card or USB Webcam mode.") }
            }
        }
    }

    private var frameFails = 0

    private func fetchFrame() throws -> Data? {
        try needCamera()
        do {
            let f: Data?
            switch brand {
            case .canon: f = try canonFrame()
            case .sony: f = try sonyFrame()
            case .nikon: f = try nikonFrame()
            case .olympus: f = try olympusFrame()
            case .generic, .none: f = try genericFrame()
            }
            frameFails = 0
            return f
        } catch let e as CamErr {
            if e.transient && frameFails < 5 {
                frameFails += 1
                return nil
            }
            throw e
        }
    }

    private func capturePhoto(classic: Bool) throws -> Data {
        classicNikon = classic
        shotFocus = ""
        try needCamera()
        let img: Data
        switch brand {
        case .canon:
            defer { live = false }
            img = try canonCapture()
        case .sony:
            img = try sonyCapture()
        case .nikon:
            img = try nikonCapture()
        case .olympus:
            img = try olympusCapture()
        case .generic, .none:
            img = try genericCapture()
        }
        // While the booth also waits for the camera's own button: late news about the booth's own photo is not a press.
        if pressOn {
            if brand == .nikon { _ = try? nikonEvents() }
            recordActiveDelivery(size: img.count)
        }
        pressJpegAt = nowMs()
        return img
    }

    private func autoFocus(classic: Bool, isPre: Bool = false) throws -> Bool {
        classicNikon = classic
        try needCamera()
        switch brand {
        case .nikon:
            if !live { try nikonLiveOn() }
            if has(0x90C1) && classic {
                let afR = try op(0x90C1)
                let t0 = nowMs()
                while nowMs() - t0 < 1400 {
                    Thread.sleep(forTimeInterval: 0.08)
                    _ = try? nikonEvents()
                }
                return afR == PTP_OK
            }
            if has(0x90C1) { return try nikonAf() }
            return true
        case .canon:
            if canonLensMf() {
                return true
            }
            if isPre && canonIsDslr() {
                // Canon DSLRs focus inside two-stage canonHalfFull() at capture (or skip AF on MF):
                // never freeze Live View for 800 ms of slow contrast-detect AF during the countdown.
                return true
            }
            guard has(0x9128) else { return false }
            let afR = try opRetry(0x9128, 1, 0)
            Thread.sleep(forTimeInterval: 0.8)
            _ = try? opRetry(0x9129, 1)
            return afR == PTP_OK
        default:
            return true
        }
    }

    // MARK: - Shared JPEG & Download Helpers

    private func jpegStart(_ d: Data) -> Int {
        let limit = min(d.count - 1, 4096)
        guard limit > 0 else { return -1 }
        for k in 0..<limit {
            if d[k] == 0xFF && d[k + 1] == 0xD8 { return k }
        }
        return -1
    }

    private func cutJpeg(_ d: Data, from start: Int) -> Data {
        var end = d.count
        if d.count >= start + 4 {
            var k = d.count - 2
            while k > start {
                if d[k] == 0xFF && d[k + 1] == 0xD9 {
                    end = k + 2
                    break
                }
                k -= 1
            }
        }
        return d.subdata(in: start..<end)
    }

    private func downloadObject(handle: UInt32, sizeIn: UInt32, notes: inout [String], pieceOp: UInt16 = 0x101B) throws -> Data {
        var size = sizeIn > 0x10000000 ? 0 : sizeIn
        if size == 0 {
            do {
                let oi = try opRead(0x1008, handle)
                if oi.code == PTP_OK && oi.data.count >= 12 {
                    let s = le32(oi.data, 8)
                    size = s > 0x10000000 ? 0 : s
                }
                notes.append("info \(hex(oi.code)) \(size) B")
            } catch let e as CamErr {
                if e.code == "GONE" { throw e }
                notes.append("info failed \(e.message)")
            }
        }

        var img = Data()
        var r: UInt16 = 0
        do {
            let g = try opRead(0x1009, handle, timeout: 35.0)
            r = g.code
            img = g.data
            notes.append("get \(hex(r)) \(img.count) B")
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
            notes.append("get failed \(e.message)")
        }

        if (r != PTP_OK || img.count < 4 || (size > 0 && img.count < Int(size))) && size > 0 {
            var collected = Data()
            collected.reserveCapacity(min(Int(size), 64 * 1024 * 1024))
            var off: UInt32 = 0
            var pr: UInt16 = 0
            while off < size {
                let chunkLen = min(UInt32(524_288), size - off)
                let g = try opRead(pieceOp, handle, off, chunkLen, timeout: 25.0)
                pr = g.code
                if pr != PTP_OK || g.data.isEmpty { break }
                collected.append(g.data)
                off += UInt32(g.data.count)
            }
            notes.append("pieces \(hex(pieceOp)) \(hex(pr)) \(off) B")
            if off >= size {
                img = collected
                r = PTP_OK
            }
        }
        return r == PTP_OK ? img : Data()
    }

    // MARK: - Nikon (D-series & Z-series)

    private struct PropDesc {
        let type: UInt16
        let current: String
        let choices: [String]
    }

    private func waitNikonReady(ms: UInt64) throws -> Bool {
        let t0 = nowMs()
        while nowMs() - t0 < ms {
            let r = try op(0x90C8)
            if r == PTP_OK { return true }
            if r != PTP_BUSY { return false }
            Thread.sleep(forTimeInterval: 0.05)
        }
        return false
    }

    private func propDesc(_ code: UInt16) throws -> PropDesc? {
        let r = try opRead(0x1014, UInt32(code))
        guard r.code == PTP_OK && r.data.count >= 6 else { return nil }
        let rd = Rd(r.data)
        _ = rd.u16()
        let type = rd.u16()
        _ = rd.u8()
        _ = rd.value(type: type) // factory default
        guard let cur = rd.value(type: type) else { return nil }
        let form = rd.u8()
        var choices: [String] = []
        if form == 2 {
            let n = Int(rd.u16())
            for _ in 0..<n {
                if let v = rd.value(type: type) { choices.append(v) }
            }
        }
        return PropDesc(type: type, current: cur, choices: choices)
    }

    private func setProp(_ code: UInt16, type: UInt16, value: String) throws -> Bool {
        var data = Data()
        if type == 0xFFFF {
            let u16s = Array(value.utf16) + [0]
            data.append(UInt8(clamping: u16s.count))
            for ch in u16s {
                var le = ch.littleEndian
                withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
            }
        } else {
            let v = Int64(value) ?? 0
            let size = (type == 1 || type == 2) ? 1 : (type == 3 || type == 4) ? 2 : 4
            for k in 0..<size {
                data.append(UInt8((v >> (8 * k)) & 0xFF))
            }
        }
        let r = try opWrite(0x1016, data: data, UInt32(code))
        _ = try? waitNikonReady(ms: 2000)
        return r == PTP_OK
    }

    private func widthOf(_ s: String) -> Int {
        guard let x = s.firstIndex(of: "x") else { return 0 }
        return Int(s[..<x]) ?? 0
    }

    private func hasNikonStorageCard() -> Bool {
        if let sr = try? opRead(0x1004), sr.code == PTP_OK && sr.data.count >= 8 {
            let cnt = Int(le32(sr.data, 0))
            var i = 0
            while i < cnt && 4 + (i + 1) * 4 <= sr.data.count {
                let sid = le32(sr.data, 4 + i * 4)
                if sid != 0 && sid != 0x00010000 { return true }
                i += 1
            }
        }
        return false
    }

    private func prepareNikon() throws {
        if keepOnCard {
            // Keep SD card recording so RAW + JPEG backup stays on camera and physical shutter works at full speed.
            let hasCard = hasNikonStorageCard()
            if let rm = try? propDesc(0xD10B) {
                if hasCard && rm.current != "0" && rm.choices.contains("0") {
                    if (try? setProp(0xD10B, type: rm.type, value: "0")) == true {
                        log("Recording media -> SD card (backup + RAW kept)")
                    }
                } else if !hasCard && rm.current != "1" && rm.choices.contains("1") {
                    if (try? setProp(0xD10B, type: rm.type, value: "1")) == true {
                        setupNote += "No SD card: records to camera memory. "
                        log("Recording media -> camera memory (no SD card)")
                    }
                }
            }
            if hasCard { setupNote += "Backup + RAW saved to camera SD card. " }
            if !rovingMode && !classicNikon {
                do {
                    if props.contains(0x5004), let q = try propDesc(0x5004) {
                        let cur = Int(q.current) ?? 2
                        if cur < 2 && q.choices.contains("2") {
                            if try setProp(0x5004, type: q.type, value: "2") {
                                setupNote += "Set to JPEG Fine. "
                            }
                        }
                    }
                } catch let e as CamErr { if e.code == "GONE" { throw e } }
            }
            if rovingMode {
                if ops.contains(0x90C2) { _ = try? op(0x90C2, 0) }
                if let seen = try? nikonEvents() { roveOpenNews.append(contentsOf: seen) }
                live = false
                afRefusedLogged = false
                return
            }
        } else {
            do {
                if let rm = try propDesc(0xD10B), rm.current != "1" {
                    if try setProp(0xD10B, type: rm.type, value: "1") {
                        setupNote += "Records to camera memory. "
                        log("Recording media -> camera memory (SDRAM)")
                    }
                }
            } catch let e as CamErr {
                if e.code == "GONE" { throw e }
            }

            if !classicNikon {
                do {
                    if props.contains(0x5004), let q = try propDesc(0x5004) {
                        let cur = Int(q.current) ?? 0
                        if cur != 2 && q.choices.contains("2") {
                            if try setProp(0x5004, type: q.type, value: "2") {
                                setupNote += "Set to JPEG Fine. "
                                log("Image quality \(q.current) -> JPEG Fine")
                            }
                        }
                    }
                    if props.contains(0x5003), let s = try propDesc(0x5003), s.type == 0xFFFF && s.choices.count > 1 {
                        var best: String?
                        var bestW = Int.max
                        for c in s.choices {
                            let w = widthOf(c)
                            if w >= 2900 && w < bestW { best = c; bestW = w }
                        }
                        if let best = best, best != s.current {
                            if try setProp(0x5003, type: s.type, value: best) {
                                setupNote += "Photo size \(best). "
                                log("Image size \(s.current) -> \(best)")
                            }
                        }
                    }
                } catch let e as CamErr {
                    if e.code == "GONE" { throw e }
                }
            }
        }
        live = false
        afRefusedLogged = false
    }

    private func nikonLiveOn() throws {
        if live { return }
        let r = try op(0x9201)
        log("StartLiveView: \(hex(r))")
        if r != PTP_OK && r != NIKON_NOT_IN_LV && r != PTP_BUSY {
            throw CamErr("LIVEVIEW", "The camera refused live view (\(hex(r))). Put an SD card in the camera, close its menu, turn the mode dial to P and extend the kit lens, then try again.")
        }
        _ = try? waitNikonReady(ms: 6000)
        live = true
    }

    private func nikonLiveOff() throws {
        if !live { return }
        var r: UInt16 = 0
        for _ in 0..<14 {
            do { r = try op(0x9202) }
            catch let e as CamErr {
                if e.code == "GONE" { throw e }
                r = 0xFFFF
            }
            if r == PTP_OK || r == NIKON_NOT_IN_LV {
                live = false
                break
            }
            Thread.sleep(forTimeInterval: 0.3)
        }
        if !live { _ = try? waitNikonReady(ms: 3000) }
    }

    private func nikonEvents() throws -> [UInt32] {
        var handles: [UInt32] = []
        guard has(0x90C7) else { return handles }
        let r = try opRead(0x90C7)
        newsCode = r.code
        guard r.code == PTP_OK && r.data.count >= 2 else { return handles }
        let cnt = Int(le16(r.data, 0))
        var o = 2
        for _ in 0..<cnt {
            if o + 6 > r.data.count { break }
            let code = le16(r.data, o)
            let p = le32(r.data, o + 2)
            if code == 0x4002 || code == 0xC101 {
                handles.append(p != 0 ? p : SDRAM_HANDLE)
            }
            o += 6
        }
        return handles
    }

    private func nikonFrame() throws -> Data? {
        if !live { try nikonLiveOn() }
        if nowMs() - nikonEventAt > 3000 && has(0x90C7) {
            nikonEventAt = nowMs()
            if let seen = try? nikonEvents() {
                if pressOn { pressHandles.append(contentsOf: seen) } else if rovingMode { roveTakeNikon(seen) }
            }
        }
        let t0 = nowMs()
        var restarts = 0
        var last: UInt16 = 0
        while nowMs() - t0 < 2500 {
            let r = try opRead(0x9203)
            last = r.code
            if r.code == PTP_OK {
                let s = jpegStart(r.data)
                if s >= 0 { return cutJpeg(r.data, from: s) }
            } else if pressOn, (try? justPressed()) == true {
                return nil      // the photographer just took a photo: that first (pressNext), live view comes back after it
            } else if r.code == NIKON_NOT_IN_LV && restarts < 2 {
                restarts += 1
                live = false
                try nikonLiveOn()
                continue
            }
            Thread.sleep(forTimeInterval: 0.04)
        }
        if last != PTP_OK && last != PTP_BUSY && last != 0 {
            throw CamErr("LIVEVIEW", "The camera sends no live view (\(hex(last))). Put an SD card in the camera, close its menu and turn the mode dial to P.")
        }
        return nil
    }

    private func nikonAf() throws -> Bool {
        let t0 = nowMs()
        for attempt in 0..<2 {
            let one = nowMs()
            let r = try op(0x90C1)
            if r == PTP_OK {
                Thread.sleep(forTimeInterval: 0.25)
                let rem = max(UInt64(300), 2000 &- min(2000, nowMs() - t0))
                _ = try? waitNikonReady(ms: rem)
                _ = try? nikonEvents()
                log("Autofocus\(attempt > 0 ? " (second try)" : ""): done in \(nowMs() - t0) ms")
                return true
            }
            log("Autofocus: \(hex(r)) after \(nowMs() - one) ms")
            if r != NIKON_AF_FAILED && r != PTP_BUSY { return true }
            if attempt == 0 && nowMs() - one < 200 {
                if !afRefusedLogged {
                    afRefusedLogged = true
                    log("Autofocus refused at once (lens on MF?)")
                }
                return true
            }
            if nowMs() - t0 > 900 { break }
            Thread.sleep(forTimeInterval: 0.25)
        }
        return false
    }

    private func nikonCapture() throws -> Data {
        let t0 = nowMs()
        if live && has(0x90C1) {
            if classicNikon {
                if let afR = try? op(0x90C1), afR == PTP_OK {
                    Thread.sleep(forTimeInterval: 1.2)
                    _ = try? waitNikonReady(ms: 2000)
                }
            } else {
                _ = try? nikonAf()
            }
        }
        if let seen = try? nikonEvents(), rovingMode { roveTakeNikon(seen) }

        var r: UInt16
        let captureToCard = keepOnCard && has(0x9207) && hasNikonStorageCard()
        var useCardOp = captureToCard
        var shotToCard = false
        if captureToCard {
            r = try op(0x9207, 0xFFFFFFFF, 0)
            if (r == NIKON_NOT_IN_LV || r == PTP_BUSY) && live {
                try nikonLiveOff()
                _ = try? waitNikonReady(ms: 2500)
                r = try op(0x9207, 0xFFFFFFFF, 0)
            }
            if r == PTP_OK { shotToCard = true }
            else if r == 0x2005 && has(0x90C0) { useCardOp = false; r = try op(0x90C0, 0xFFFFFFFF) }
        } else if has(0x90C0) {
            r = try op(0x90C0, 0xFFFFFFFF)
        } else {
            r = try op(0x100E, 0, 0)
        }
        if r == NIKON_AF_FAILED && has(0x9207) {
            log("Out of focus; shooting without autofocus")
            shotFocus = "miss"
            r = try op(0x9207, 0xFFFFFFFF, useCardOp ? 0 : 1)
            if r != PTP_OK && !useCardOp { r = try op(0x9207, 0xFFFFFFFF, 0) }
            else if r == PTP_OK && useCardOp { shotToCard = true }
        }
        if r == PTP_BUSY {
            _ = try? waitNikonReady(ms: 3000)
            if useCardOp {
                r = try op(0x9207, 0xFFFFFFFF, 0)
                if r == PTP_OK { shotToCard = true }
            } else {
                r = try op(0x90C0, 0xFFFFFFFF)
            }
        }
        if r != PTP_OK {
            if r == NIKON_AF_FAILED {
                throw CamErr("FOCUS", "The camera couldn't focus, so it didn't take the photo. Point it at something with detail, or set the lens to MF (manual focus).")
            }
            if r == 0xA00A || r == 0xA009 {
                throw CamErr("CAPTURE", "The camera can't take a photo right now (\(hex(r))). Check the memory card isn't full or locked.")
            }
            throw CamErr("CAPTURE", "The camera refused the photo (\(hex(r))). Check the mode dial isn't on video and the camera's menu is closed.")
        }

        _ = try? waitNikonReady(ms: 10000)
        var handles: [UInt32] = []
        var checkedFmt: [UInt32: UInt16] = [:]
        let e0 = nowMs()
        var foundJpeg = false
        while nowMs() - e0 < 8000 {
            for h in try nikonEvents() where !handles.contains(h) { handles.append(h) }
            if !handles.isEmpty {
                if !shotToCard {
                    lastShutterMs = Int(min(nowMs() - t0, 10000))
                    log("Shutter lag \(lastShutterMs) ms")
                    Thread.sleep(forTimeInterval: 0.15)
                    for h in try nikonEvents() where !handles.contains(h) { handles.append(h) }
                    break
                }
                for h in handles where checkedFmt[h] == nil {
                    if let oi = try? opRead(0x1008, h), oi.code == PTP_OK && oi.data.count > 6 {
                        let f = le16(oi.data, 4)
                        checkedFmt[h] = f
                        if f == 0x3801 || f == 0x3808 { foundJpeg = true }
                    }
                }
                if foundJpeg || nowMs() - e0 > 3500 {
                    lastShutterMs = Int(min(nowMs() - t0, 10000))
                    log("Shutter lag \(lastShutterMs) ms")
                    Thread.sleep(forTimeInterval: 0.12)
                    for h in try nikonEvents() where !handles.contains(h) { handles.append(h) }
                    break
                }
            }
            Thread.sleep(forTimeInterval: 0.1)
        }
        if handles.isEmpty && !shotToCard { handles.append(SDRAM_HANDLE) }
        guard !handles.isEmpty else {
            throw CamErr("CAPTURE", "The photo didn't come through from the camera (no file announced). Check the SD card isn't full or locked.")
        }

        if rovingMode { roveTakeNikon(handles.filter { $0 != SDRAM_HANDLE }) }      // what does not come now is fetched later
        var pick = handles[0]
        if handles.count > 1 {
            for h in handles {
                if let cached = checkedFmt[h] {
                    if cached == 0x3801 || cached == 0x3808 { pick = h; break }
                    continue
                }
                if let oi = try? opRead(0x1008, h), oi.code == PTP_OK && oi.data.count > 6 {
                    let f = le16(oi.data, 4)
                    if f == 0x3801 || f == 0x3808 { pick = h; break }
                }
            }
        }
        if pick != SDRAM_HANDLE, let pickFmt = checkedFmt[pick],
           (pickFmt == 0x3000 || pickFmt == 0xB101 || pickFmt == 0xB103 || pickFmt == 0xB108) {
            throw CamErr("CAPTURE", "The camera saved a RAW photo. Set Image quality to JPEG or RAW + JPEG on the camera.")
        }
        var notes = ["handles " + handles.map { hex32($0) }.joined(separator: ",")]
        let img = try downloadObject(handle: pick, sizeIn: 0, notes: &notes)
        log("Photo download: \(notes.joined(separator: "; "))")
        if img.count < 4 {
            throw CamErr("CAPTURE", "The photo didn't come through from the camera (\(notes.joined(separator: "; "))).")
        }
        if !(img[0] == 0xFF && img[1] == 0xD8) {
            throw CamErr("CAPTURE", "The camera saved a RAW photo. Set Image quality to JPEG on the camera.")
        }
        if rovingMode && pick != SDRAM_HANDLE { rove.savedDirect(pick, bytes: img.count) }
        log("Photo \(img.count / 1024) KB in \(nowMs() - t0) ms")
        return img
    }

    // MARK: - Canon EOS (DSLRs, M-series, R-series)

    private func canonLensMf() -> Bool {
        return brand == .canon && eosVals[EOS_AF_MODE] == 3
    }

    private func isCanonRamEvent(_ ev: UInt32) -> Bool {
        return ev == 0xC186 || ev == 0xC1A9 || ev == 0xC1B8
    }

    // A mirrorless EOS (R, RP, R5/R6/R7/R8/R10/R50..., M-series) or a DSLR (1100D, 60D, 6D, 70D, 5D, 7D, Rebel...).
    // libgphoto2 shoots a DSLR with half press, wait for focus, full press, release; one-command param1 = 3 is for mirrorless / EOS M.
    private func canonIsDslr() -> Bool {
        guard brand == .canon else { return false }
        let m = "\(camName) \(camModel)".uppercased()
        guard m.contains("EOS") else { return false }
        return m.range(of: "\\bEOS (R\\d*|RP|RA|M\\d*)\\b", options: .regularExpression) == nil
    }

    // Canon EOS 1500D / 2000D / Rebel T7 / Kiss X90: keep SD card backup (SaveTo=Card), keep Live View on both
    // camera rear LCD and iPad (0xD1B0=3 TFT+PC), and do not drop Live View before each shot.
    private func canonKeepCardAndLcd() -> Bool {
        guard brand == .canon else { return false }
        let m = "\(camName) \(camModel)".uppercased()
        return m.range(of: "\\b(1500D|2000D|REBEL\\s*T7|KISS\\s*X90)\\b", options: .regularExpression) != nil
    }

    private func opRetry(_ code: UInt16, _ params: UInt32...) throws -> UInt16 {
        let t0 = nowMs()
        while true {
            let r = try transact(code, params: params).code
            if (r != PTP_BUSY && r != PTP_NOTREADY) || nowMs() - t0 > 3000 { return r }
            Thread.sleep(forTimeInterval: 0.06)
        }
    }

    @discardableResult
    private func setEos(_ prop: UInt32, _ val: UInt32) throws -> UInt16 {
        var b = Data()
        for num in [UInt32(12), prop, val] {
            var le = num.littleEndian
            withUnsafeBytes(of: &le) { b.append(contentsOf: $0) }
        }
        let t0 = nowMs()
        var r: UInt16 = 0
        while true {
            r = try opWrite(0x9110, data: b)
            if (r != PTP_BUSY && r != PTP_NOTREADY) || nowMs() - t0 > 3000 { break }
            Thread.sleep(forTimeInterval: 0.06)
        }
        log("Set \(hex32(prop)) = \(val): \(hex(r))")
        if r == PTP_OK { eosVals[UInt16(prop & 0xFFFF)] = val }
        return r
    }

    private func canonPoll() throws {
        pollAt = nowMs()
        lastPollEvents = 0
        let r = try opRead(0x9116)
        newsCode = r.code
        guard r.code == PTP_OK && !r.data.isEmpty else { return }
        let d = r.data
        var off = 0
        while off + 8 <= d.count {
            let size = Int(le32(d, off))
            let type = le32(d, off + 4)
            if size < 8 || off + size > d.count || type == 0 { break }
            let end = off + size
            lastPollEvents += 1
            if type == 0xC189 && size >= 16 {
                eosVals[UInt16(le32(d, off + 8) & 0xFFFF)] = le32(d, off + 12)
            } else if type == 0xC18A && size >= 20 {
                let prop = UInt16(le32(d, off + 8) & 0xFFFF)
                if prop == 0xD11C || prop == 0xD101 || prop == 0xD102 || prop == 0xD103 || prop == 0xD109 || prop == 0xD1B8 {
                    let cnt = Int(le32(d, off + 16))
                    let room = size - 20
                    if cnt > 0 && cnt <= 128 && room > 0 && room % cnt == 0 {
                        let es = room / cnt
                        if es == 1 || es == 2 || es == 4 {
                            var vals: [UInt32] = []
                            for k in 0..<cnt {
                                let p = off + 20 + k * es
                                let v = es == 4 ? le32(d, p) : es == 2 ? UInt32(le16(d, p)) : UInt32(d[p])
                                vals.append(v)
                            }
                            eosAvail[prop] = vals
                        }
                    }
                }
            } else if (type == 0xC181 || type == 0xC1A7) && size >= 12 {
                let fmt = off + 0x12 <= end ? le16(d, off + 0x10) : 0
                let rawSz = off + 0x20 <= end ? le32(d, off + 0x1C) : 0
                let sz = rawSz > 0x10000000 ? 0 : rawSz
                canonNew.append((le32(d, off + 8), type, fmt, sz))
            } else if (type == 0xC186 || type == 0xC1A9 || type == 0xC1B8) && size >= 12 {
                let fmt = off + 0x0E <= end ? le16(d, off + 0x0C) : 0
                let rawSz = off + 0x18 <= end ? le32(d, off + 0x14) : 0
                let sz = rawSz > 0x10000000 ? 0 : rawSz
                canonNew.append((le32(d, off + 8), type, fmt, sz))
            }
            off = end
        }
    }

    private func canonSingleShot() throws {
        guard let dm = eosVals[0xD106] else { return }
        let isTimer = dm == 0x07 || (dm >= 0x10 && dm <= 0x1F)
        guard isTimer else { return }
        do {
            let r = try setEos(0xD106, 0)
            setupNote += (r == PTP_OK) ? "Camera was on self-timer; set to single shot. " : "Camera is on self-timer: switch its drive mode to single shot. "
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
        }
    }

    // Canon EOS USB Live View (0x9153) always sends the full uncropped 3:2 frame, while Aspect ratio (0xD194) crops still JPEGs.
    // Switch to 3:2 (0) automatically for the booth session and restore on closeCamera().
    private func canonAspect32() throws {
        guard let ar = eosVals[EOS_MULTI_ASPECT] else { return }
        if ar == 0 { canonAspectCrop = false; return }
        do {
            let r = try setEos(UInt32(EOS_MULTI_ASPECT), 0)
            if r == PTP_OK { try canonPoll() }
            let nowVal = eosVals[EOS_MULTI_ASPECT]
            let ok = (r == PTP_OK) && (nowVal == nil || nowVal == 0)
            log("Aspect ratio was \(ar): set to 3:2 (0): \(hex(r))\(ok ? "" : " (kept \(nowVal ?? ar))")")
            if ok {
                if !canonAspectChanged { canonAspectOrig = ar; canonAspectChanged = true }
                canonAspectCrop = false
                setupNote += "Camera aspect ratio was cropped; set to 3:2. "
            } else {
                canonAspectCrop = true
                setupNote += "Camera aspect ratio is not 3:2: set Aspect ratio to 3:2 on the camera. "
            }
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
            canonAspectCrop = true
        }
    }

    private func canonRestoreAspect() {
        guard canonAspectChanged else { return }
        canonAspectChanged = false
        if let r = try? setEos(UInt32(EOS_MULTI_ASPECT), canonAspectOrig) {
            log("Aspect ratio: restored to \(canonAspectOrig): \(hex(r))")
        }
    }

    // Tell the Canon camera the iPad has plenty of free space (libgphoto2: 0x0FFFFFFF clusters x 4096 B, reset=1).
    // Without this, Canon EOS firmware sets AvailableShots (0xD11B) to 0 when SaveTo (0xD11C) = 4 (Host)
    // and silently refuses every capture!
    @discardableResult
    private func canonSendCapacity() throws -> Bool {
        if !ops.isEmpty && !has(0x911A) { return false }
        let r = try opRetry(0x911A, 0x0FFFFFFF, 0x00001000, 1)
        log("PCHDDCapacity (0x911A): \(hex(r))")
        return r == PTP_OK || r == PTP_BUSY
    }

    private func canonCardValue() -> UInt32 {
        let av = eosAvail[EOS_SAVETO] ?? []
        return (!av.isEmpty && !av.contains(SAVETO_CARD) && av.contains(1)) ? 1 : SAVETO_CARD
    }

    // Photos straight to iPad memory (SaveTo=Host=4 + PCHDDCapacity), so no SD card is needed and shots never wait on the card.
    private func canonSwitchToHost() throws {
        canonToHost = false
        if keepOnCard || canonKeepCardAndLcd() {
            if let curCard = eosVals[EOS_SAVETO], curCard == SAVETO_HOST {
                let cardVal = canonCardValue()
                do {
                    _ = try setEos(UInt32(EOS_SAVETO), cardVal)
                    try canonPoll()
                    log("Save to: restored SD card (\(cardVal)) for \(camName)")
                } catch let e as CamErr {
                    if e.code == "GONE" { throw e }
                }
                if eosVals[EOS_SAVETO] == SAVETO_HOST && has(0x911A) {
                    _ = try? canonSendCapacity()
                }
            } else {
                log("Save to: keeping SD card backup for \(camName)")
            }
            if keepOnCard {
                setupNote += "Backup + RAW saved to camera SD card. "
            }
            return
        }
        if canonHostGaveUp { return }
        guard let cur = eosVals[EOS_SAVETO] else {
            log("Save to: this camera doesn't list it, photos stay on the card")
            return
        }
        if !ops.isEmpty && !has(0x911A) {
            log("Save to: camera doesn't list PCHDDCapacity (0x911A), photos stay on the card")
            return
        }
        let av = eosAvail[EOS_SAVETO]
        let hadAvail = eosVals[EOS_AVAIL_SHOTS] != nil
        if cur == SAVETO_HOST {
            canonDestOrig = canonCardValue()
            if !(try canonSendCapacity()) {
                log("Save to: already Host, but PCHDDCapacity (0x911A) was refused; returning to card")
                canonHostGaveUp = true
                _ = try? setEos(UInt32(EOS_SAVETO), canonDestOrig)
                return
            }
            if hadAvail {
                let w0 = nowMs()
                while nowMs() - w0 < 1500 {
                    try canonPoll()
                    if (eosVals[EOS_AVAIL_SHOTS] ?? 0) > 0 { break }
                    Thread.sleep(forTimeInterval: 0.06)
                }
                if (eosVals[EOS_AVAIL_SHOTS] ?? 0) == 0 {
                    log("Save to: already Host, but AvailableShots stayed 0 after PCHDDCapacity; returning to card")
                    canonHostGaveUp = true
                    _ = try? setEos(UInt32(EOS_SAVETO), canonDestOrig)
                    return
                }
            }
            canonToHost = true
            log("Save to: already Host (sent PCHDDCapacity); will return it to the card when done")
            return
        }
        if let av = av, !av.contains(SAVETO_HOST) {
            log("Save to: camera doesn't offer Host, photos stay on the card")
            return
        }
        let r = try setEos(UInt32(EOS_SAVETO), SAVETO_HOST)
        if r != PTP_OK {
            eosVals[EOS_SAVETO] = cur
            log("Save to Host: camera refused (\(hex(r))), photos stay on the card")
            return
        }
        if !(try canonSendCapacity()) {
            log("Save to Host: PCHDDCapacity (0x911A) failed; putting it back on the card")
            canonHostGaveUp = true
            _ = try? setEos(UInt32(EOS_SAVETO), cur)
            return
        }
        try canonPoll()
        if let nowDest = eosVals[EOS_SAVETO], nowDest != SAVETO_HOST {
            log("Save to Host: camera kept \(nowDest), photos stay on the card")
            return
        }
        if hadAvail {
            let w0 = nowMs()
            while nowMs() - w0 < 1500 {
                if (eosVals[EOS_AVAIL_SHOTS] ?? 0) > 0 { break }
                Thread.sleep(forTimeInterval: 0.06)
                try canonPoll()
            }
            if (eosVals[EOS_AVAIL_SHOTS] ?? 0) == 0 {
                log("Save to Host: camera still reports 0 available shots after PCHDDCapacity; putting it back on the card")
                canonHostGaveUp = true
                _ = try? setEos(UInt32(EOS_SAVETO), cur)
                return
            }
        }
        canonDestOrig = cur
        canonToHost = true
        log("Save to: iPad memory (was \(cur)). Photos no longer need or wait for the SD card")
    }

    private func canonToCard(giveUp: Bool) {
        if giveUp { canonHostGaveUp = true }
        guard canonToHost else { return }
        canonToHost = false
        if let r = try? setEos(UInt32(EOS_SAVETO), canonDestOrig) {
            log("Save to: back to the card: \(hex(r))")
        }
    }

    private func prepareCanon() throws {
        eosVals.removeAll()
        eosAvail.removeAll()
        canonNew.removeAll()
        gotFrame = false
        pollAt = 0
        lastPollEvents = 0
        canonToHost = false
        canonDestOrig = SAVETO_CARD
        canonLiveOffAt = 0
        canonAspectChanged = false
        canonAspectCrop = false
        canonAspectOrig = 0

        if recoverNext {
            recoverNext = false
            _ = try? op(0x9115, 0)
            _ = try? op(0x9114, 0)
            log("Reset Canon remote mode before connecting")
            Thread.sleep(forTimeInterval: 0.6)
        }

        var r = try opRetry(0x9114, 1)
        log("SetRemoteMode: \(hex(r))")
        var r2 = try opRetry(0x9115, 1)
        log("SetEventMode: \(hex(r2))")
        if r != PTP_OK && r2 != PTP_OK {
            // EOS M/R cameras sometimes refuse SetRemoteMode until a stale event/remote session is cleared
            _ = try? op(0x9115, 0)
            _ = try? op(0x9114, 0)
            Thread.sleep(forTimeInterval: 0.45)
            r = try opRetry(0x9114, 1)
            r2 = try opRetry(0x9115, 1)
            log("SetRemoteMode retry: \(hex(r)) / \(hex(r2))")
        }
        if r != PTP_OK && r2 != PTP_OK {
            throw CamErr("UNSUPPORTED", "The \(camName) didn't accept remote control (\(hex(r))). On Canon R50/R-series set USB connection app to 'Photo Import/Remote Control', turn Wi-Fi/Bluetooth OFF, set mode dial to P/Tv/Av/M, and use a USB data cable.")
        }

        try canonPoll()
        _ = try readInfo()
        try canonPoll()
        for _ in 0..<5 {
            if eosVals[EOS_SAVETO] != nil && eosVals[0xD1B0] != nil { break }
            Thread.sleep(forTimeInterval: 0.05)
            try canonPoll()
        }

        if !rovingMode {
            if !has(0x9153) {
                throw CamErr("UNSUPPORTED", "The \(camName) doesn't send live view over USB.")
            }
            if !has(0x910F) && !has(0x9128) {
                throw CamErr("UNSUPPORTED", "The \(camName) doesn't take photos over USB.")
            }
            try canonSingleShot()
            try canonAspect32()
        } else {
            for o in canonNew where o.format != 0x3001 && !isCanonRamEvent(o.event) { roveOpenNews.append(o.handle) }
            canonNew.removeAll()
        }
        do {
            try canonSwitchToHost()
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
            log("Save to Host not set: \(e.message)")
        }

        lastShutterMs = 0
        keepAt = nowMs()
    }

    // pollEveryMs: the live view loop passes a longer gap, because each news read is an extra USB round
    // trip made between frames (a visible hitch). Photo calls keep the quick 2 s default.
    private func canonKeep(pollEveryMs: UInt64 = 2000) throws {
        if pollAt == 0 || nowMs() - pollAt > pollEveryMs { try canonPoll() }
        if nowMs() - keepAt > 10000 {
            _ = try? op(0x911D)
            keepAt = nowMs()
        }
    }

    private func canonLiveOn() throws {
        var started = false
        if has(0x9151) {
            let ri = try opRetry(0x9151)
            log("InitiateViewfinder: \(hex(ri))")
            started = (ri == PTP_OK)
        }
        if let mode = eosVals[0xD1B1], mode != 1 {
            _ = try setEos(0xD1B1, 1)
        }
        let targetOut: UInt32 = canonKeepCardAndLcd() ? 3 : 2
        var r = try setEos(0xD1B0, targetOut)
        if r == PTP_BUSY || r == PTP_NOTREADY {
            Thread.sleep(forTimeInterval: 0.25)
            r = try setEos(0xD1B0, targetOut)
        }
        if r != PTP_OK && r != PTP_BUSY && r != PTP_NOTREADY && targetOut == 3 {
            log("Live view TFT+PC (0xD1B0=3) refused (\(hex(r))): falling back to PC-only (2)")
            r = try setEos(0xD1B0, 2)
        }
        if r != PTP_OK && !started && (r == PTP_BUSY || r == PTP_NOTREADY) {
            live = false
            return
        }
        if r != PTP_OK && !started {
            throw CamErr("LIVEVIEW", "The camera refused live view (\(hex(r))). On the camera: Menu, Live View shoot: Enable; close the menu; mode dial on P, Tv, Av or M. Then try again.")
        }
        live = true
        gotFrame = false
        liveAt = nowMs()
        canonLiveOffAt = 0
    }

    private func canonLiveOff() throws {
        let outOn = (eosVals[0xD1B0] ?? 0) != 0
        if !live && !outOn { return }
        do {
            _ = try setEos(0xD1B0, 0)
            if has(0x9152) { _ = try op(0x9152) }
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
        }
        live = false
        canonLiveOffAt = nowMs()
    }

    private func canonRestartLive() throws {
        live = false
        try canonLiveOn()
    }

    private func eosJpeg(_ d: Data) -> Data? {
        guard d.count >= 12 else { return nil }
        var off = 0
        while off + 8 <= d.count {
            let len = Int(le32(d, off))
            if len < 8 || off + len > d.count { break }
            if len > 12 && d[off + 8] == 0xFF && d[off + 9] == 0xD8 {
                return d.subdata(in: (off + 8)..<(off + len))
            }
            off += len
        }
        let st = jpegStart(d)
        return st < 0 ? nil : cutJpeg(d, from: st)
    }

    // Live view speed, written to the log about every 5 s so lag can be measured instead of guessed.
    private var fpsFrames: UInt64 = 0
    private var fpsBytes: UInt64 = 0
    private var fpsSince: UInt64 = 0
    private func canonFpsTick(_ bytes: Int) {
        let t = nowMs()
        if fpsSince == 0 || t < fpsSince || t - fpsSince > 60000 { fpsSince = t; fpsFrames = 0; fpsBytes = 0 }
        fpsFrames += 1
        fpsBytes += UInt64(bytes)
        let ms = t - fpsSince
        if ms >= 5000 {
            let fps = Double(fpsFrames) * 1000.0 / Double(ms)
            log("Canon live view: \(String(format: "%.1f", fps)) fps, \(fpsBytes / fpsFrames / 1024) KB/frame")
            fpsSince = t; fpsFrames = 0; fpsBytes = 0
        }
    }

    private func canonFrame() throws -> Data? {
        if !live {
            try canonLiveOn()
            if !live { Thread.sleep(forTimeInterval: 0.4); return nil }
        }
        let t0 = nowMs()
        var last: UInt16 = 0
        var kicked = false
        var rearmed = false

        while nowMs() - t0 < 3000 {
            try canonKeep(pollEveryMs: 6000)
            let r = try opRead(0x9153, 0x00100000)
            last = r.code
            if r.code == PTP_OK {
                if let j = eosJpeg(r.data) {
                    gotFrame = true
                    canonFpsTick(j.count)
                    return j
                }
            } else if pressOn, (try? justPressed()) == true {
                return nil      // the photographer just took a photo: that first (pressNext), live view comes back after it
            } else if r.code != PTP_BUSY && r.code != PTP_NOTREADY {
                if gotFrame && !rearmed {
                    rearmed = true
                    log("Canon live view stopped (\(hex(r.code))): restarting")
                    try? canonLiveOn()
                    Thread.sleep(forTimeInterval: 0.15)
                    continue
                }
                break
            }
            if !kicked && nowMs() - t0 > 1200 && nowMs() - liveAt > 4000 {
                kicked = true
                try? canonRestartLive()
            }
            Thread.sleep(forTimeInterval: 0.015)   // camera not ready with the next picture: look again soon (was 50 ms)
        }
        if last != PTP_OK && last != PTP_BUSY && last != PTP_NOTREADY && last != 0 {
            throw CamErr("LIVEVIEW", "The camera sends no live view (\(hex(last))). On the camera: Menu, Live View shoot: Enable; close the menu; mode dial on P, Tv, Av or M.")
        }
        if !gotFrame && nowMs() - liveAt > 9000 {
            throw CamErr("LIVEVIEW", "The camera isn't sending live view. On the camera: Menu, Live View shoot: Enable (on the 60D / 70D it's in the red camera menu); close the menu; mode dial on P, Tv, Av or M. Then try again.")
        }
        return nil
    }

    private func canonShotError(_ r: UInt16, _ res: UInt32) -> CamErr {
        if res == 1 {
            return CamErr("FOCUS", "The camera couldn't focus, so it didn't take the photo. Point it at something with detail, or set the lens to MF (manual focus).")
        }
        if res == 3 {
            return CamErr("CAPTURE", "The camera wasn't ready to shoot (its mirror was still up for live view). Try again in a moment; if it keeps happening, switch the camera off and on.")
        }
        if res == 8 {
            return CamErr("CAPTURE", "The camera can't save the photo: its SD card is locked (write-protect switch). Slide the switch on the side of the card up, or use another card.")
        }
        if res == 7 {
            return CamErr("CAPTURE", "The camera can't save the photo (result \(res)). Check there's an SD card in the camera and it isn't full or locked.")
        }
        if r == PTP_BUSY || r == PTP_NOTREADY {
            return CamErr("CAPTURE", "The camera is busy (still saving the last photo?). Try again in a moment.")
        }
        let resNote = res != 0 ? ", result \(res)" : ""
        return CamErr("CAPTURE", "The camera refused the photo (\(hex(r))\(resNote)). Close the camera's menu, set the mode dial to P, Tv, Av or M (not video), and check the SD card.")
    }

    private func canonDownloadPieces(pieceOp: UInt16, handle: UInt32, size: UInt32, notes: inout [String]) throws -> Data {
        var collected = Data()
        collected.reserveCapacity(min(Int(size), 64 * 1024 * 1024))
        var off: UInt32 = 0
        var pr: UInt16 = 0
        while off < size {
            let chunkLen = min(UInt32(1_048_576), size - off)
            do {
                let g = try opRead(pieceOp, handle, off, chunkLen, timeout: 25.0)
                pr = g.code
                if pr != PTP_OK || g.data.isEmpty { break }
                collected.append(g.data)
                off += UInt32(g.data.count)
            } catch let e as CamErr {
                if e.code == "GONE" { throw e }
                notes.append("pieces \(hex(pieceOp)) failed \(e.message)")
                pr = 0
                break
            }
        }
        notes.append("pieces \(hex(pieceOp)) \(hex(pr)) \(off) B")
        return (pr == PTP_OK && off >= size) ? collected : Data()
    }

    private func canonDownloadObject(handle: UInt32, sizeIn: UInt32, isRam: Bool, notes: inout [String]) throws -> Data {
        // For RAM / direct-transfer objects (0xC186 / 0xC1A9 / 0xC1B8), libgphoto2 downloads directly in 1 MB chunks via
        // GetPartialObject (0x101B) — calling GetObject (0x1009) on a RAM handle fails or stalls on many EOS models.
        let size = sizeIn > 0x10000000 ? 0 : sizeIn
        if isRam && size > 0 {
            let b1 = try canonDownloadPieces(pieceOp: 0x101B, handle: handle, size: size, notes: &notes)
            if b1.count >= 4 { return b1 }
            if has(0x9107) {
                let b2 = try canonDownloadPieces(pieceOp: 0x9107, handle: handle, size: size, notes: &notes)
                if b2.count >= 4 { return b2 }
            }
        }
        let pieceOp: UInt16 = has(0x9107) ? 0x9107 : 0x101B
        return try downloadObject(handle: handle, sizeIn: size, notes: &notes, pieceOp: pieceOp)
    }

    // Two-stage DSLR shutter release: half press (1), short wait/poll for focus, full press (2), release (2), poll, release (1).
    private func canonHalfFull(lensMf: Bool, skipAf: Bool, lvStillOn: Bool = false) throws -> UInt16 {
        var afFlag: UInt32 = (skipAf && !lensMf) ? 1 : 0
        var h = try opRetry(0x9128, 1, afFlag)
        if h != PTP_OK && afFlag == 1 {
            afFlag = 0
            h = try opRetry(0x9128, 1, 0)
        }
        if h == PTP_OK {
            let fast = lensMf || afFlag == 1
            let maxWait: UInt64 = fast ? 80 : (lvStillOn ? 550 : 350)
            let fw = nowMs()
            while nowMs() - fw < maxWait {
                try canonPoll()
                if fast && lastPollEvents > 0 { break }
                Thread.sleep(forTimeInterval: 0.04)
            }
        }
        var f = (h == PTP_OK) ? try opRetry(0x9128, 2, afFlag) : h
        if f != PTP_OK && afFlag == 1 {
            f = try opRetry(0x9128, 2, 0)
        }
        do {
            _ = try opRetry(0x9129, 2)
            try canonPoll()
            _ = try opRetry(0x9129, 1)
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
        }
        log("Half / full press (mf=\(lensMf ? "1" : "0") af=\(afFlag)): \(hex(h)) / \(hex(f))")
        return f
    }

    private func canonCapture() throws -> Data {
        let t0 = nowMs()
        try canonPoll()
        try canonSingleShot()
        if !canonAspectCrop { try canonAspect32() }
        // Refresh host disk capacity before shooting if AvailableShots (0xD11B) is low or unknown (libgphoto2).
        if canonToHost {
            if (eosVals[EOS_AVAIL_SHOTS] ?? 0) < 100 {
                _ = try canonSendCapacity()
                try canonPoll()
            }
        }
        let isDslr = canonIsDslr()
        let dropLvForShot = isDslr && !canonKeepCardAndLcd()
        // Canon DSLRs (1100D, 60D, 6D, 70D, 5D, 1300D, Rebel...): turning Live View off drops the mirror into optical
        // mode for fast phase-detect AF and mechanical X-sync for external flashes/strobes. During a booth session "Pose"
        // already turned Live View off 600 ms earlier, so canonLiveOffAt is already >= 350 ms (0 ms wait).
        if dropLvForShot {
            var turnedOffHere = false
            if live || (eosVals[0xD1B0] ?? 0) != 0 {
                log("DSLR capture: ending live view before shutter")
                try canonLiveOff()
                turnedOffHere = true
            }
            let maxSettle: UInt64 = turnedOffHere ? 500 : 350
            let minSettle: UInt64 = turnedOffHere ? 320 : 220
            while canonLiveOffAt > 0 {
                let nowT = nowMs()
                let elapsed = nowT >= canonLiveOffAt ? (nowT - canonLiveOffAt) : 0
                if elapsed >= maxSettle { break }
                try canonPoll()
                let nowT2 = nowMs()
                let elapsed2 = nowT2 >= canonLiveOffAt ? (nowT2 - canonLiveOffAt) : 0
                if (eosVals[0xD1B0] ?? 0) == 0 && elapsed2 >= minSettle { break }
                Thread.sleep(forTimeInterval: 0.04)
            }
        }
        if rovingMode { roveTakeCanon() }
        canonNew.removeAll()

        let shutter = nowMs()
        let oldEos = !has(0x9128)
        let lensMf = canonLensMf()
        var tried910F = false
        if !oldEos {
            var r: UInt16
            if isDslr {
                r = try canonHalfFull(lensMf: lensMf, skipAf: false, lvStillOn: !dropLvForShot)
            } else {
                r = try opRetry(0x9128, 3, UInt32(lensMf ? 1 : 0))
                log("RemoteReleaseOn: \(hex(r))")
                if r == PTP_OK {
                    Thread.sleep(forTimeInterval: 0.08)
                    try canonPoll()
                    _ = try? opRetry(0x9129, 3)
                } else {
                    r = try canonHalfFull(lensMf: lensMf, skipAf: false, lvStillOn: !dropLvForShot)
                }
            }
            if r != PTP_OK { throw canonShotError(r, 0) }
        } else {
            tried910F = true
            var a = try opP(0x910F)
            if a.code == PTP_BUSY || a.code == PTP_NOTREADY {
                Thread.sleep(forTimeInterval: 0.4)
                a = try opP(0x910F)
            }
            var res = a.params.first ?? 0
            log("RemoteRelease: \(hex(a.code)), result \(res)")
            if a.code == PTP_OK && res == 3 {
                log("Mirror still up (result 3): ending live view and pressing again")
                try canonLiveOff()
                Thread.sleep(forTimeInterval: 0.5)
                a = try opP(0x910F)
                if a.code == PTP_BUSY || a.code == PTP_NOTREADY {
                    Thread.sleep(forTimeInterval: 0.4)
                    a = try opP(0x910F)
                }
                res = a.params.first ?? 0
                log("RemoteRelease (after mirror down): \(hex(a.code)), result \(res)")
            }
            if a.code != PTP_OK || res != 0 { throw canonShotError(a.code, res) }
        }

        var files: [(handle: UInt32, event: UInt32, format: UInt16, size: UInt32)] = []
        var ew = nowMs()
        var firstAt: Int64 = -1
        var attempt = 0
        let maxAttempt = oldEos ? 1 : 2
        var skipWait = false
        while true {
            var limit: UInt64 = canonToHost ? 4500 : (attempt == 0 ? 6000 : 7000)
            if attempt == 0 && lensMf { limit = min(limit, 4000) }
            while !skipWait && nowMs() - ew < limit {
                try canonPoll()
                for o in canonNew where o.format != 0x3001 { files.append(o) }
                canonNew.removeAll()
                if !files.isEmpty && firstAt < 0 {
                    firstAt = Int64(nowMs() - ew)
                    if attempt == 0 {
                        lastShutterMs = Int(min(nowMs() - shutter, 10000))
                        log("Shutter lag \(lastShutterMs) ms")
                    }
                }
                let hasJpeg = files.contains { $0.format == 0x3801 }
                let settleMs: Int64 = hasJpeg ? 120 : ((keepOnCard || !canonToHost) ? 1200 : 220)
                if firstAt >= 0 && Int64(nowMs() - ew) - firstAt > settleMs { break }
                Thread.sleep(forTimeInterval: 0.05)
            }
            skipWait = false
            if !files.isEmpty || attempt >= maxAttempt { break }
            attempt += 1
            if attempt == 1 {
                log("EOS: no photo \(nowMs() - ew) ms after shutter (saveTo=\(canonToHost ? "host" : "card")). Retrying")
                if live || (eosVals[0xD1B0] ?? 0) != 0 {
                    try canonLiveOff()
                    Thread.sleep(forTimeInterval: 0.35)
                }
                try canonPoll()
                if rovingMode { roveTakeCanon() }
                canonNew.removeAll()
            } else {
                log("EOS: still no photo \(nowMs() - ew) ms after shutter. Trying fallback shutter")
            }
            if oldEos {
                var a2 = try opP(0x910F)
                if a2.code == PTP_BUSY || a2.code == PTP_NOTREADY {
                    Thread.sleep(forTimeInterval: 0.4)
                    a2 = try opP(0x910F)
                }
                let res2 = a2.params.first ?? 0
                log("RemoteRelease (second try): \(hex(a2.code)), result \(res2)")
                if a2.code != PTP_BUSY && a2.code != PTP_NOTREADY && (a2.code != PTP_OK || res2 != 0) {
                    throw canonShotError(a2.code, res2)
                }
            } else if isDslr && ((attempt == 1 && lensMf) || attempt >= 2) && !tried910F && has(0x910F) {
                tried910F = true
                var a2 = try opP(0x910F)
                if a2.code == PTP_BUSY || a2.code == PTP_NOTREADY {
                    Thread.sleep(forTimeInterval: 0.4)
                    a2 = try opP(0x910F)
                }
                let res2 = a2.params.first ?? 0
                log("RemoteRelease (0x910F fallback): \(hex(a2.code)), result \(res2)")
                if a2.code != PTP_BUSY && a2.code != PTP_NOTREADY && (a2.code != PTP_OK || res2 != 0) {
                    if res2 == 7 || res2 == 8 { throw canonShotError(a2.code, res2) }
                    if attempt >= maxAttempt { throw canonShotError(a2.code, res2) }
                    skipWait = true
                }
            } else {
                let r2: UInt16
                if isDslr {
                    r2 = try canonHalfFull(lensMf: lensMf, skipAf: true, lvStillOn: false)
                } else {
                    let rr = try opRetry(0x9128, 3, 1)
                    if rr == PTP_OK {
                        Thread.sleep(forTimeInterval: 0.08)
                        try canonPoll()
                        _ = try? opRetry(0x9129, 3)
                    }
                    r2 = rr
                }
                let busy2 = r2 == PTP_BUSY || r2 == PTP_NOTREADY
                if !busy2 && r2 != PTP_OK && attempt >= maxAttempt { throw canonShotError(r2, 0) }
                skipWait = (r2 != PTP_OK && !busy2)
            }
            ew = nowMs()
        }

        if files.isEmpty {
            if !oldEos {
                if isDslr {
                    _ = try? op(0x9129, 2)
                    _ = try? op(0x9129, 1)
                } else {
                    _ = try? op(0x9129, 3)
                }
            }
            if canonToHost && !canonHostWorked {
                log("No photo yet since the camera was set to iPad memory: putting it back on the card")
                canonToCard(giveUp: true)
            }
            throw CamErr("FOCUS", "The camera didn't take a photo. It may not have focused: point it at something with detail, or set the lens to MF (manual focus). Also check there's an SD card in the camera and it isn't full or locked.")
        }

        let ramPhoto = files.contains { isCanonRamEvent($0.event) }
        let cardPhoto = files.contains { !isCanonRamEvent($0.event) }
        if rovingMode {         // what does not come now is fetched later
            for o in files where !isCanonRamEvent(o.event) { rove.add(o.handle, format: o.format, size: Int(o.size)) }
        }
        if canonToHost && !ramPhoto && cardPhoto {
            log("The camera reported the photo on its card although it was set to iPad memory: putting it back on the card")
            canonToCard(giveUp: true)
        }

        var notes = ["\(ramPhoto ? "sent to iPad " : "on card ")files " + files.map { "\(hex32($0.handle))/\(hex($0.format))" }.joined(separator: ",")]
        let ramJpegs = files.filter { $0.format == 0x3801 && (!canonToHost || isCanonRamEvent($0.event)) }
        let cardJpegs = files.filter { $0.format == 0x3801 && canonToHost && !isCanonRamEvent($0.event) }
        let others = files.filter { $0.format != 0x3801 && $0.format != 0xB101 && $0.format != 0xB103 && $0.format != 0xB108 }
        let order = ramJpegs + cardJpegs + others

        var img: Data?
        var downloadedHandle: UInt32 = 0
        defer {
            for o in files where isCanonRamEvent(o.event) {
                if rovingMode && o.handle != downloadedHandle && (o.format == 0x3801 || o.format == 0) {
                    rove.add(o.handle, format: o.format, size: Int(o.size), ram: true)      // the photographer's own shot, a moment before
                    continue
                }
                let doneOp: UInt16 = (o.handle != downloadedHandle && has(0x9118)) ? 0x9118 : 0x9117
                _ = try? opRetry(doneOp, o.handle)
            }
        }
        for o in order {
            let b = try canonDownloadObject(handle: o.handle, sizeIn: o.size, isRam: isCanonRamEvent(o.event), notes: &notes)
            if b.count > 4 && b[0] == 0xFF && b[1] == 0xD8 {
                img = b
                downloadedHandle = o.handle
                if rovingMode && !isCanonRamEvent(o.event) { rove.savedDirect(o.handle, bytes: b.count) }
                break
            }
        }

        log("Photo download: \(notes.joined(separator: "; "))")
        guard let photo = img else {
            if ramPhoto && canonToHost && !canonHostWorked {
                log("The photo didn't come through from the camera's memory: putting it back on the card")
                canonToCard(giveUp: true)
            }
            if order.isEmpty {
                throw CamErr("CAPTURE", "The camera saved a RAW photo. Set Image quality to JPEG on the camera (L, M or S; RAW + JPEG also works).")
            }
            throw CamErr("CAPTURE", "The photo didn't come through from the camera (\(notes.joined(separator: "; "))).")
        }
        if ramPhoto && canonToHost { canonHostWorked = true }
        log("Photo \(photo.count / 1024) KB in \(nowMs() - t0) ms (\(ramPhoto ? "sent to iPad" : "via card"))")
        return photo
    }

    // MARK: - Sony Alpha (PC Remote)

    private func sonyName(_ model: String) -> String {
        let key = model.uppercased().replacingOccurrences(of: "SONY", with: "").trimmingCharacters(in: .whitespaces)
        let map: [String: String] = [
            "ILCE-7M2": "A7 II", "ILCE-7M3": "A7 III", "ILCE-7M4": "A7 IV", "ILCE-7M5": "A7 V",
            "ILCE-7RM2": "A7R II", "ILCE-7RM3": "A7R III", "ILCE-7RM3A": "A7R IIIA", "ILCE-7RM4": "A7R IV", "ILCE-7RM4A": "A7R IVA", "ILCE-7RM5": "A7R V",
            "ILCE-7SM2": "A7S II", "ILCE-7SM3": "A7S III", "ILCE-7C": "A7C", "ILCE-7CM2": "A7C II", "ILCE-7CR": "A7CR",
            "ILCE-9": "A9", "ILCE-9M2": "A9 II", "ILCE-9M3": "A9 III", "ILCE-1": "A1",
            "ILCE-6100": "A6100", "ILCE-6400": "A6400", "ILCE-6600": "A6600", "ILCE-6700": "A6700"
        ]
        return "Sony " + (map[key] ?? (key.isEmpty ? "camera" : key))
    }

    private func sonyProps() throws -> Data {
        let r = try opRead(0x9209)
        return r.code == PTP_OK ? r.data : Data()
    }

    private func sonyScalarSize(_ dtype: UInt16) -> Int {
        switch dtype {
        case 1, 2: return 1
        case 3, 4: return 2
        case 5, 6: return 4
        case 7, 8: return 8
        default: return 0
        }
    }

    private func sonyReadInt(_ d: Data, _ off: inout Int, _ dtype: UInt16) -> Int64? {
        let sz = sonyScalarSize(dtype)
        guard sz > 0, off + sz <= d.count else { return nil }
        let val: Int64
        switch dtype {
        case 1: val = Int64(Int8(bitPattern: d[off]))
        case 2: val = Int64(d[off])
        case 3: val = Int64(Int16(bitPattern: le16(d, off)))
        case 4: val = Int64(le16(d, off))
        case 5: val = Int64(Int32(bitPattern: le32(d, off)))
        case 6: val = Int64(le32(d, off))
        default:
            var u: UInt64 = 0
            for k in 0..<8 { u |= UInt64(d[off + k]) << (8 * k) }
            val = Int64(bitPattern: u)
        }
        off += sz
        return val
    }

    private func sonySkipValue(_ d: Data, _ off: inout Int, _ dtype: UInt16) -> Bool {
        if dtype == 0xFFFF {
            guard off < d.count else { return false }
            let n = Int(d[off]); off += 1
            guard off + n * 2 <= d.count else { return false }
            off += n * 2
            return true
        }
        if dtype >= 0x4001 && dtype <= 0x4008 {
            guard off + 4 <= d.count else { return false }
            let n = Int(le32(d, off)); off += 4
            let esz = sonyScalarSize(dtype & 0x0FFF)
            guard esz > 0, n >= 0, n <= 4096, off + n * esz <= d.count else { return false }
            off += n * esz
            return true
        }
        let sz = sonyScalarSize(dtype)
        guard sz > 0, off + sz <= d.count else { return false }
        off += sz
        return true
    }

    private func sonyPropInfo(_ d: Data, code: UInt16) -> (val: Int64, type: UInt16) {
        guard d.count >= 8 else { return (-1, 0) }
        let count = le32(d, 0)
        let reserved = le32(d, 4)
        guard reserved == 0, count <= 8192 else { return (-1, 0) }
        var off = 8
        var idx: UInt32 = 0
        while idx < count && off + 6 <= d.count {
            idx += 1
            let pcode = le16(d, off)
            let dtype = le16(d, off + 2)
            let getSet = d[off + 4]
            let enabled = d[off + 5]
            off += 6
            if getSet > 0x84 || enabled > 2 { break }
            if !sonySkipValue(d, &off, dtype) { break }
            var curVal: Int64? = nil
            if dtype >= 1 && dtype <= 8 {
                curVal = sonyReadInt(d, &off, dtype)
            } else if !sonySkipValue(d, &off, dtype) {
                break
            }
            if pcode == code { return (curVal ?? -1, dtype) }
            guard off < d.count else { break }
            let form = d[off]; off += 1
            if form == 1 {
                if !sonySkipValue(d, &off, dtype) || !sonySkipValue(d, &off, dtype) || !sonySkipValue(d, &off, dtype) { break }
            } else if form == 2 {
                guard off + 2 <= d.count else { break }
                let n1 = Int(le16(d, off)); off += 2
                for _ in 0..<n1 { if !sonySkipValue(d, &off, dtype) { return (-1, 0) } }
                if sonyVer >= 3 && off + 2 <= d.count {
                    let n2 = Int(le16(d, off)); off += 2
                    for _ in 0..<n2 { if !sonySkipValue(d, &off, dtype) { return (-1, 0) } }
                }
            } else if form != 0 {
                break
            }
        }
        return (-1, 0)
    }

    private func sonyVal(_ d: Data, code: UInt16) -> Int64 {
        return sonyPropInfo(d, code: code).val
    }

    private func sonyScalarData(_ value: UInt32, type: UInt16) -> Data {
        if type == 5 || type == 6 {
            return Data([
                UInt8(value & 0xFF),
                UInt8((value >> 8) & 0xFF),
                UInt8((value >> 16) & 0xFF),
                UInt8((value >> 24) & 0xFF)
            ])
        }
        if type == 1 || type == 2 {
            return Data([UInt8(value & 0xFF)])
        }
        return Data([UInt8(value & 0xFF), UInt8((value >> 8) & 0xFF)])
    }

    @discardableResult
    private func sonyButton(_ prop: UInt32, _ value: UInt16) throws -> UInt16 {
        let b = Data([UInt8(value & 0xFF), UInt8((value >> 8) & 0xFF)])
        return try opWrite(0x9207, data: b, prop)
    }

    private func sonyReleaseButtons() throws {
        do {
            _ = try sonyButton(0xD2C2, 1)
            _ = try sonyButton(0xD2C1, 1)
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
        } catch { }
    }

    private func sonyConnectPhase(_ phase: UInt32) throws -> UInt16 {
        var r: UInt16 = 0
        for _ in 0..<12 {
            r = try opRead(0x9201, phase, 0, 0).code
            if r == PTP_OK || r != PTP_BUSY { return r }
            Thread.sleep(forTimeInterval: 0.15)
        }
        return r
    }

    private func ensureSonySaveDest(_ p: Data) {
        let info = sonyPropInfo(p, code: 0xD222)
        let dest = info.val
        let wantTarget: UInt16 = keepOnCard ? 0x11 : 0x01
        if dest == Int64(wantTarget) { sonyDestBlocked = false; return }
        if sonyDestBlocked && dest != 0x10 { return }
        if dest >= 0 && dest != Int64(wantTarget) {
            var ok = false
            let prefs: [UInt16] = keepOnCard ? [0x11, 0x01] : [0x01, 0x11]
            for want in prefs {
                let d = sonyScalarData(UInt32(want), type: info.type == 0 ? 4 : info.type)
                if let wr = try? opWrite(0x9205, data: d, 0xD222), wr == PTP_OK,
                   let checkProps = try? sonyProps(), sonyVal(checkProps, code: 0xD222) == Int64(want) {
                    ok = true
                    sonyDestBlocked = !keepOnCard && (want != 0x01)
                    setupNote += (want == 0x01) ? "Photos go to the iPhone/iPad only (no memory card needed). " : "Backup + RAW saved to camera SD card (PC + Camera). "
                    log("Save destination -> \(hex(want))")
                    break
                }
            }
            if !ok {
                sonyDestBlocked = true
                log("Could not change save destination (it is \(dest)); photos may need a memory card")
            }
        }
    }

    private func prepareSony() throws {
        sonyAt = 0
        sonyDestBlocked = false
        let isA7M3 = camModel.uppercased().contains("ILCE-7M3")
        sonyVer = isA7M3 ? 3 : 2
        guard ops.contains(0x9201) && ops.contains(0x9202) else {
            throw CamErr("MODE", "The \(camName) is connected as a file-transfer drive, not for remote control. \(SONY_HINT) [\(diag)]")
        }

        let fail = { (what: String, r: UInt16) -> CamErr in
            return CamErr("MODE", "The \(self.camName) didn't accept remote control (\(what), \(self.hex(r))). \(self.SONY_HINT) [\(self.diag)]")
        }

        var r = try sonyConnectPhase(1)
        if r != PTP_OK { throw fail("connect 1", r) }
        r = try sonyConnectPhase(2)
        if r != PTP_OK { throw fail("connect 2", r) }

        var ver = sonyVer
        let preferV2 = !isA7M3 && camModel.uppercased().contains("6400")
        let vFirst: UInt32 = preferV2 ? 0xC8 : 0x12C
        let vSecond: UInt32 = preferV2 ? 0x12C : 0xC8
        for _ in 0..<20 {
            let x = try opRead(0x9202, vFirst, 1)
            if x.code == PTP_OK && x.data.count >= 2 {
                ver = (le16(x.data, 0) >= 0x12C) ? 3 : 2
                break
            }
            if x.code != PTP_BUSY {
                let x2 = try opRead(0x9202, vSecond, 1)
                if x2.code == PTP_OK && x2.data.count >= 2 {
                    ver = (le16(x2.data, 0) >= 0x12C) ? 3 : 2
                    break
                }
            }
            Thread.sleep(forTimeInterval: 0.1)
        }
        sonyVer = ver
        r = try sonyConnectPhase(3)
        if r != PTP_OK { throw fail("connect 3", r) }

        sonyAt = nowMs()
        diag += "; sony protocol \(ver)\(isA7M3 ? " (ILCE-7M3)" : "")"
        log("Sony connected, protocol \(ver)")

        // Clear any shutter button held down by an interrupted earlier session, then set remote priority.
        try sonyReleaseButtons()
        _ = try? opWrite(0x9205, data: Data([1]), 0xD25A)

        var p = Data()
        while nowMs() - sonyAt < 3000 {
            let np = try sonyProps()
            if !np.isEmpty { p = np }
            Thread.sleep(forTimeInterval: 0.15)
        }
        if p.isEmpty { p = try sonyProps() }

        let scm = sonyPropInfo(p, code: 0x5013)
        if scm.val >= 0 && scm.val != 1 {
            let d = sonyScalarData(1, type: scm.type == 0 ? 4 : scm.type)
            if let sr = try? opWrite(0x9205, data: d, 0x5013), sr == PTP_OK {
                log("Still capture mode \(scm.val) -> 1")
            }
        }

        ensureSonySaveDest(p)
        live = true
    }

    private func sonyJpeg(_ d: Data) -> Data? {
        guard d.count > 8 else { return nil }
        let off = le32(d, 0)
        let fsize = le32(d, 4)
        if off == 0 && fsize == 0 { return nil }
        var s = -1
        if off >= 8 && Int(off) + 1 < d.count && d[Int(off)] == 0xFF && d[Int(off) + 1] == 0xD8 {
            s = Int(off)
        }
        if s < 0 { s = jpegStart(d) }
        guard s >= 0 else { return nil }
        let limit = (fsize > 0 && UInt64(s) + UInt64(fsize) <= UInt64(d.count)) ? s + Int(fsize) : d.count
        guard limit >= s + 4 else { return nil }
        var e = -1
        var k = limit - 2
        while k > s {
            if d[k] == 0xFF && d[k + 1] == 0xD9 { e = k + 2; break }
            k -= 1
        }
        guard e > s, (e - s) <= 524_288 else { return nil }
        return d.subdata(in: s..<e)
    }

    private func sonyFrame() throws -> Data? {
        live = true
        let t0 = nowMs()
        var last: UInt16 = 0
        while nowMs() - t0 < 2500 {
            let lv = try opRead(0x1009, SONY_LV)
            last = lv.code
            if lv.code == PTP_OK {
                if lv.data.count > 8, let j = sonyJpeg(lv.data) { return j }
                Thread.sleep(forTimeInterval: 0.025)
                continue
            }
            if lv.code == PTP_INVALID_HANDLE {
                Thread.sleep(forTimeInterval: 0.05)
                continue
            }
            Thread.sleep(forTimeInterval: lv.code == PTP_ACCESS_DENIED ? 0.02 : 0.04)
        }
        if last != PTP_OK && last != PTP_BUSY && last != 0 && last != PTP_INVALID_HANDLE {
            throw CamErr("LIVEVIEW", "The camera sends no live view (\(hex(last))). Check it is in PC Remote mode, the lens cap is off and the camera's menu is closed.")
        }
        return nil
    }

    private func sonyInfo() throws -> (code: UInt16, fmt: UInt16, size: UInt32) {
        do {
            let oi = try opRead(0x1008, SONY_PHOTO)
            if oi.code == PTP_OK && oi.data.count >= 12 {
                return (oi.code, le16(oi.data, 4), le32(oi.data, 8))
            }
            return (oi.code, 0, 0)
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
            return (0, 0, 0)
        }
    }

    private func sonyCapture() throws -> Data {
        let t0 = nowMs()
        while sonyAt > 0 && nowMs() - sonyAt < 3000 {
            _ = try sonyProps()
            Thread.sleep(forTimeInterval: 0.15)
        }
        ensureSonySaveDest(try sonyProps())

        for _ in 0..<4 {
            if sonyVal(try sonyProps(), code: 0xD215) < 0x8000 { break }
            var junk: [String] = []
            let old = try? downloadObject(handle: SONY_PHOTO, sizeIn: 0, notes: &junk)
            if rovingMode, let old = old, RoveJpeg.isJpeg(old) { roveReady.append(old) }        // the photographer's own shot
        }

        let shutter = nowMs()
        var r = try sonyButton(0xD2C1, 2)
        if r == PTP_OK { r = try sonyButton(0xD2C2, 2) }
        if r != PTP_OK {
            _ = try? sonyButton(0xD2C2, 1)
            _ = try? sonyButton(0xD2C1, 1)
            throw CamErr("CAPTURE", "The camera refused the shutter (\(hex(r))). Check the mode dial isn't on video, the camera's menu is closed and it is in PC Remote mode.")
        }

        defer {
            _ = try? sonyButton(0xD2C2, 1)
            _ = try? sonyButton(0xD2C1, 1)
        }

        if sonyVal(try sonyProps(), code: 0x500A) != 1 {
            let h0 = nowMs()
            while nowMs() - h0 < 1000 {
                let p = try sonyProps()
                let ff = sonyVal(p, code: 0xD213)
                let om = sonyVal(p, code: 0xD215)
                if ff == 2 || ff == 3 || om >= 0x8000 { break }
                Thread.sleep(forTimeInterval: 0.05)
            }
        }

        var mem: Int64 = -1
        let e0 = nowMs()
        while nowMs() - e0 < 15000 {
            mem = sonyVal(try sonyProps(), code: 0xD215)
            if mem >= 0x8000 {
                lastShutterMs = Int(min(nowMs() - shutter, 10000))
                log("Shutter lag \(lastShutterMs) ms")
                break
            }
            Thread.sleep(forTimeInterval: 0.1)
        }

        var notes = ["memory " + (mem < 0 ? "?" : String(format: "0x%llX", mem))]
        if mem < 0x8000 {
            throw CamErr("FOCUS", "The camera didn't take the photo. Point it at something with detail or set the lens to MF (manual focus), and check Still Img. Save Dest. is PC Only and Release w/o Card is Enable.")
        }

        var sawRaw = false
        var img = Data()
        for _ in 0..<3 {
            let info = try sonyInfo()
            notes.append("info \(hex(info.code)) fmt \(hex(info.fmt)) \(info.size) B")
            if info.fmt != 0 && info.fmt != 0x3801 && info.fmt != 0x3808 {
                sawRaw = true
                var junk: [String] = []
                _ = try? downloadObject(handle: SONY_PHOTO, sizeIn: info.size, notes: &junk)
                log("Skipped non-JPEG Sony object \(hex(info.fmt)) (\(info.size) B)")
                let w0 = nowMs()
                var more = false
                while nowMs() - w0 < 4000 {
                    if sonyVal(try sonyProps(), code: 0xD215) >= 0x8000 { more = true; break }
                    Thread.sleep(forTimeInterval: 0.06)
                }
                if !more { break }
                continue
            }
            img = try downloadObject(handle: SONY_PHOTO, sizeIn: info.size, notes: &notes)
            if img.count >= 4 && img[0] == 0xFF && img[1] == 0xD8 { break }
            sawRaw = sawRaw || img.count >= 4
        }

        do {
            for _ in 0..<2 {
                if sonyVal(try sonyProps(), code: 0xD215) < 0x8000 { break }
                let info = try sonyInfo()
                if info.code != PTP_OK || (info.fmt != 0 && info.fmt != 0x3801 && info.fmt != 0x3808) {
                    var junk: [String] = []
                    _ = try? downloadObject(handle: SONY_PHOTO, sizeIn: info.size, notes: &junk)
                    log("Drained trailing Sony object \(hex(info.fmt))")
                } else {
                    break
                }
            }
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
        } catch { }

        log("Photo download: \(notes.joined(separator: "; "))")
        if img.count < 4 {
            if sawRaw {
                throw CamErr("CAPTURE", "The camera saved a RAW photo. Set File Format to JPEG (or RAW + JPEG) on the camera.")
            }
            throw CamErr("CAPTURE", "The photo didn't come through from the camera (\(notes.joined(separator: "; "))).")
        }
        if !(img[0] == 0xFF && img[1] == 0xD8) {
            throw CamErr("CAPTURE", "The camera saved a RAW photo. Set File Format to JPEG (or RAW + JPEG) on the camera.")
        }
        log("Photo \(img.count / 1024) KB in \(nowMs() - t0) ms")
        return img
    }

    // MARK: - Olympus / OM System (OM-D PTP)

    private func prepareOlympus() throws {
        if !rovingMode {
            guard ops.contains(0x9481) || ops.contains(0x100E) else {
                throw CamErr("UNSUPPORTED", "\(camName) is not in USB Tether/PC Control mode. Set USB Mode to Tether/Control on the camera, or use an HDMI capture card.")
            }
        }
        live = ops.contains(0x9484)
    }

    private func olympusFrame() throws -> Data? {
        guard ops.contains(0x9484) else {
            throw CamErr("LIVEVIEW", "\(camName) does not support USB live view (\(diag)). Use an HDMI capture card if live view is needed.")
        }
        let r = try opRead(0x9484)
        if r.code == PTP_OK {
            let s = jpegStart(r.data)
            if s >= 0 { return cutJpeg(r.data, from: s) }
        }
        return nil
    }

    private func olympusCapture() throws -> Data {
        if ops.contains(0x9481) {
            let data = try captureViaDidAdd {
                let r = try op(0x9481)
                if r != PTP_OK && r != PTP_BUSY {
                    throw CamErr("CAPTURE", "Olympus capture failed (\(hex(r))).")
                }
            }
            if data.count > 4 && data[0] == 0xFF && data[1] == 0xD8 { return data }
            if ops.contains(0x9485) {
                let direct = try opRead(0x9485)
                if direct.code == PTP_OK && direct.data.count > 4 { return direct.data }
            }
            return data
        }
        return try genericCapture()
    }

    // MARK: - Generic / Fujifilm / Pentax / Ricoh / Standard PTP Fallback

    private func prepareGeneric() throws {
        if !rovingMode {
            guard ops.contains(0x100E) || ops.contains(0x900C) else {
                throw CamErr("UNSUPPORTED", "Found \(camName), which does not expose remote capture over USB PTP (\(diag)). For Fujifilm/Panasonic/Insta360/DJI Osmo cameras, switch the camera to USB Webcam / USB Streaming mode or use an HDMI capture card.")
            }
        }
        live = ops.contains(0x902C) || ops.contains(0x900C)
    }

    private func genericFrame() throws -> Data? {
        if ops.contains(0x902C) {
            let r = try opRead(0x902C)
            if r.code == PTP_OK {
                let s = jpegStart(r.data)
                if s >= 0 { return cutJpeg(r.data, from: s) }
            }
            return nil
        }
        throw CamErr("LIVEVIEW", "\(camName) does not stream live view over standard USB PTP. Switch the camera to USB Webcam mode or use an HDMI capture card.")
    }

    private func captureViaDidAdd(_ trigger: () throws -> Void) throws -> Data {
        let sema = DispatchSemaphore(value: 0)
        var captured: Result<Data, Error>?
        genericLock.lock()
        genericWaiters.append { res in
            captured = res
            sema.signal()
        }
        genericLock.unlock()

        do {
            try trigger()
        } catch {
            genericLock.lock()
            genericWaiters.removeAll()
            genericLock.unlock()
            throw error
        }

        if sema.wait(timeout: .now() + 15.0) == .timedOut {
            genericLock.lock()
            genericWaiters.removeAll()
            genericLock.unlock()
            throw CamErr("TIMEOUT", "Shutter capture timed out waiting for the photo from \(camName).")
        }
        switch captured {
        case .success(let d): return d
        case .failure(let e): throw e
        case .none: throw CamErr("CAPTURE", "No photo returned from \(camName).")
        }
    }

    private func genericCapture() throws -> Data {
        guard ops.contains(0x100E) else {
            throw CamErr("UNSUPPORTED", "\(camName) does not support remote shutter capture over USB PTP.")
        }
        let data = try captureViaDidAdd {
            let r = try op(0x100E, 0, 0)
            if r != PTP_OK {
                throw CamErr("CAPTURE", "\(camName) refused shutter command (\(hex(r))).")
            }
        }
        guard data.count > 4 && data[0] == 0xFF && data[1] == 0xD8 else {
            throw CamErr("CAPTURE", "The camera saved a non-JPEG file (e.g. RAW). Set Image Quality to JPEG.")
        }
        return data
    }

    // MARK: - Roving DSLR Bridge (Physical Shutter Polling & Public API)

    private func canonDownloadRovingFiles(_ files: [(handle: UInt32, event: UInt32, format: UInt16, size: UInt32)]) throws -> [Data] {
        var resolved: [(handle: UInt32, event: UInt32, format: UInt16, size: UInt32)] = []
        for var o in files {
            if o.format == 0 {
                if let oi = try? opRead(0x1008, o.handle), oi.code == PTP_OK && oi.data.count >= 12 {
                    o.format = le16(oi.data, 4)
                    if o.size == 0 {
                        let s = le32(oi.data, 8)
                        o.size = s > 0x10000000 ? 0 : s
                    }
                }
            }
            if o.format != 0x3001 {
                resolved.append(o)
            }
        }
        guard !resolved.isEmpty else { return [] }

        var notes = ["files " + resolved.map { "\(hex32($0.handle))/\(hex($0.format))" }.joined(separator: ",")]
        let jpegs = resolved.filter { $0.format == 0x3801 || $0.format == 0x3808 }
        let others = resolved.filter { $0.format != 0x3801 && $0.format != 0x3808 && $0.format != 0xB101 && $0.format != 0xB103 && $0.format != 0xB108 && $0.format != 0x3000 && $0.format != 0x3800 }
        let targets = !jpegs.isEmpty ? jpegs : others

        var downloadedHandles = Set<UInt32>()
        defer {
            for o in resolved where isCanonRamEvent(o.event) {
                let doneOp: UInt16 = (!downloadedHandles.contains(o.handle) && has(0x9118)) ? 0x9118 : 0x9117
                _ = try? opRetry(doneOp, o.handle)
            }
        }

        var photos: [Data] = []
        for o in targets {
            // One photo that does not come through must not take the others of a burst with it.
            let b: Data
            do {
                b = try canonDownloadObject(handle: o.handle, sizeIn: o.size, isRam: isCanonRamEvent(o.event), notes: &notes)
            } catch {
                log("Canon roving download failed: \(error)")
                if (error as? CamErr)?.code == "GONE" && photos.isEmpty { throw error }
                continue
            }
            if b.count > 4 && b[0] == 0xFF && b[1] == 0xD8 {
                downloadedHandles.insert(o.handle)
                photos.append(b)
            }
        }
        if !photos.isEmpty || targets.isEmpty {
            log("Canon roving download (\(photos.count) JPEG): \(notes.joined(separator: "; "))")
        }
        return photos
    }

    private func canonPollNew() throws -> [Data] {
        if canonToHost && (eosVals[EOS_AVAIL_SHOTS] ?? 0) < 100 {
            _ = try? canonSendCapacity()
        }
        try canonPoll()
        if nowMs() - keepAt > 10_000 {
            _ = try? op(0x911D)
            keepAt = nowMs()
        }
        guard !canonNew.isEmpty else { return [] }
        let files = canonNew.filter { $0.format != 0x3001 }
        canonNew.removeAll()
        guard !files.isEmpty else { return [] }
        return try canonDownloadRovingFiles(files)
    }

    private func nikonPollNew(extra: [UInt32] = []) throws -> [Data] {
        let handles = try extra + nikonEvents()
        guard !handles.isEmpty else { return [] }

        var jpegs: [UInt32] = []
        var unknown: [UInt32] = []
        var skippedRaw = 0
        for h in handles {
            if h == SDRAM_HANDLE {
                jpegs.append(h)
                continue
            }
            var gotFmt = false
            for attempt in 0..<2 {
                if let oi = try? opRead(0x1008, h) {
                    if oi.code == PTP_OK && oi.data.count >= 6 {
                        let fmt = le16(oi.data, 4)
                        gotFmt = true
                        if fmt == 0x3801 || fmt == 0x3808 {
                            jpegs.append(h)
                        } else if fmt == 0 {
                            unknown.append(h)
                        } else if fmt != 0x3001 {
                            skippedRaw += 1
                        }
                        break
                    } else if oi.code == PTP_BUSY && attempt == 0 {
                        Thread.sleep(forTimeInterval: 0.06)
                        continue
                    }
                }
                break
            }
            if !gotFmt { unknown.append(h) }
        }
        let chosen = !jpegs.isEmpty ? jpegs : unknown
        if chosen.isEmpty {
            if skippedRaw > 0 { log("Nikon roving skipped \(skippedRaw) non-JPEG object(s) (set camera to JPEG or RAW+JPEG)") }
            return []
        }

        var photos: [Data] = []
        for h in chosen {
            var notes = ["handle \(hex32(h))"]
            let img: Data
            do {
                img = try downloadObject(handle: h, sizeIn: 0, notes: &notes)
            } catch {
                log("Nikon roving download failed: \(error)")
                if (error as? CamErr)?.code == "GONE" && photos.isEmpty { throw error }
                continue
            }
            log("Nikon roving download: \(notes.joined(separator: "; "))")
            if img.count > 4 && img[0] == 0xFF && img[1] == 0xD8 {
                photos.append(img)
            }
        }
        return photos
    }

    /// Fetched photos go to roveReady at once, so an error on the next one can't take them along.
    private func sonyPollNew() throws {
        let p = try sonyProps()
        guard sonyVal(p, code: 0xD215) >= 0x8000 else { return }

        for _ in 0..<4 {
            let info = try sonyInfo()
            var notes = ["sony_poll; info \(hex(info.code)) fmt \(hex(info.fmt)) \(info.size) B"]
            if info.fmt != 0 && info.fmt != 0x3801 && info.fmt != 0x3808 {
                var junk: [String] = []
                _ = try? downloadObject(handle: SONY_PHOTO, sizeIn: info.size, notes: &junk)
                log("Skipped non-JPEG Sony roving object \(hex(info.fmt))")
                if sonyVal(try sonyProps(), code: 0xD215) < 0x8000 { break }
                continue
            }
            let img = try downloadObject(handle: SONY_PHOTO, sizeIn: info.size, notes: &notes)
            log("Sony roving download: \(notes.joined(separator: "; "))")
            if RoveJpeg.isJpeg(img) { roveReady.append(img) }
            if sonyVal(try sonyProps(), code: 0xD215) < 0x8000 { break }
        }
    }

    // MARK: - Roving: every photo the camera announces reaches the iPad (RovePhotoQueue)

    private func roveTakeNikon(_ handles: [UInt32]) { for h in handles { rove.add(h, ram: h == SDRAM_HANDLE) } }

    private func roveTakeCanon() {
        for o in canonNew where o.format != 0x3001 { rove.add(o.handle, format: o.format, size: Int(o.size), ram: isCanonRamEvent(o.event)) }
        canonNew.removeAll()
    }

    /// The numbers of all JPEGs on the card (of all files when the camera can't sort them); nil when it won't say.
    private func roveListCard() throws -> [UInt32]? {
        for fmt: UInt32 in [0x3801, 0] {
            do {
                let r = try opRead(0x1007, 0xFFFFFFFF, fmt, 0)
                guard r.code == PTP_OK && r.data.count >= 4 else { continue }
                let n = min(Int(le32(r.data, 0)), (r.data.count - 4) / 4)
                return (0..<n).map { le32(r.data, 4 + $0 * 4) }.filter { $0 != SDRAM_HANDLE }
            } catch let e as CamErr {
                if e.code == "GONE" { throw e }
            }
        }
        return nil
    }

    private func roveOpened(_ onCard: [UInt32]?) {
        roveBad = 0
        if let list = onCard {
            let n = rove.catchUp(camera: "\(camMaker) \(camModel)", onCard: list)
            log("Roving: \(list.count) photos on the card\(n > 0 ? ", \(n) added while the camera was away" : "")")
            // The date of the newest one there tells its photos from those on another card.
            if n == 0, let last = list.last, let i = try? roveInfo(last) { rove.noteDate(i.date) }
            let known = Set(list)
            for h in roveOpenNews where h != SDRAM_HANDLE && !known.contains(h) { rove.add(h) }
        } else {
            for h in roveOpenNews where h != SDRAM_HANDLE { rove.add(h) }
        }
        roveOpenNews.removeAll()
    }

    /// ObjectInfo: format, size and when the photo was taken. Nil when the camera can't say right now.
    private func roveInfo(_ handle: UInt32) throws -> (format: UInt16, size: Int, date: String)? {
        let r = try opRead(0x1008, handle)
        let d = r.data
        guard r.code == PTP_OK && d.count >= 12 else { return nil }
        var date = ""
        if d.count > 53 {
            let at = 53 + Int(d[52]) * 2            // after the file name
            if at < d.count {
                for k in 0..<Int(d[at]) {
                    let o = at + 1 + k * 2
                    if o + 2 > d.count { break }
                    let c = le16(d, o)
                    if c != 0, let u = Unicode.Scalar(c) { date.unicodeScalars.append(u) }
                }
                date = String(date.prefix(15))
            }
        }
        let size = le32(d, 8)
        return (le16(d, 4), size > 0x10000000 ? 0 : Int(size), date)
    }

    private func roveRelease(_ item: RovePhotoQueue<UInt32>.Item, taken: Bool) {
        guard brand == .canon && item.ram else { return }
        _ = try? opRetry(!taken && has(0x9118) ? 0x9118 : 0x9117, item.key)
    }

    /// One try at one photo. Nil: not this time (it stays on the list), or it is nothing for the iPad.
    private func roveFetch(_ item: RovePhotoQueue<UInt32>.Item) throws -> Data? {
        let h = item.key
        var notes = ["roving \(hex32(h)), try \(item.tries + 1)"]
        do {
            var date = ""
            if item.format == 0 || item.size == 0 || item.fromCard {
                if let i = brand == .canon && item.ram ? nil : try roveInfo(h) {
                    if i.format != 0 { item.format = i.format }
                    if i.size > 0 { item.size = i.size }
                    date = i.date
                } else if !item.ram && (item.fromCard || item.tries < 4) {      // busy writing the card: ask again in a moment
                    rove.failed(item)
                    return nil
                }
            }
            if item.fromCard && !rove.wanted(size: item.size, date: date) { rove.skipped(item); return nil }
            if h != SDRAM_HANDLE && item.format != 0 && item.format != 0x3801 && item.format != 0x3808 {      // RAW, video, folder
                log("Roving: skipped \(hex32(h)) (format \(hex(item.format)), stays on the card)")
                roveRelease(item, taken: false)
                rove.skipped(item, raw: item.format != 0x3001)
                return nil
            }
            let img = brand == .canon
                ? try canonDownloadObject(handle: h, sizeIn: UInt32(item.size), isRam: item.ram, notes: &notes)
                : try downloadObject(handle: h, sizeIn: UInt32(item.size), notes: &notes)
            log("Photo download: \(notes.joined(separator: "; "))")
            let whole = item.whole(img)
            if whole {
                let jpeg = RoveJpeg.isJpeg(img)
                roveRelease(item, taken: jpeg)
                if !jpeg { rove.skipped(item, raw: true); return nil }          // all of it, and not a JPEG
                rove.saved(item, bytes: img.count)
                rove.noteDate(date)
                return img
            }
        } catch let e as CamErr {
            if e.code == "GONE" { throw e }
            log("\(notes[0]): \(e.message)")
        }
        if rove.failed(item) {
            log("\(notes[0]): given up")
            roveRelease(item, taken: false)
        }
        return nil
    }

    /// False when this very photo was handed over a moment ago (the camera's news and iPadOS' own can both report it).
    private func roveIsNew(_ jpeg: Data) -> Bool {
        let m = RoveJpeg.mark(jpeg)
        if roveMarks.contains(m) { return false }
        roveMarks.append(m)
        if roveMarks.count > 300 { roveMarks.removeFirst(100) }
        return true
    }

    // MARK: - The camera's own shutter button in the booth
    // The booth's "No countdown: the camera's shutter button" (Setup > Session > Countdown). While the booth waits for a photo it asks a few times
    // a second between live view pictures. The photos are collected the way the roving app always did it (canonPollNew / nikonPollNew,
    // and iPadOS' own "new file" news as a fallback): JPEG only. The booth never presses the shutter itself here.
    // Canon and Nikon only: a Sony gives remote control priority over its own buttons. All called on camQueue.

    private func pressReset() {
        pressOn = false
        pressPhotos.removeAll()
        pressHandles.removeAll()
        pressRawAt = 0
    }

    /// Begins waiting; photos from before this moment are not for this guest. False when this camera can't do it.
    private func pressStart() throws -> Bool {
        try needCamera()
        pressReset()
        guard brand == .canon || brand == .nikon else { return false }
        if brand == .canon {
            if canonToHost { _ = try? canonSendCapacity() }   // a camera that thinks the iPad is full refuses its own button too
            try canonPoll()
            for o in canonNew where o.format != 0x3001 && isCanonRamEvent(o.event) {
                let dropOp: UInt16 = has(0x9118) ? 0x9118 : 0x9117
                _ = try? opRetry(dropOp, o.handle)
            }
            canonNew.removeAll()
        } else {
            // 0x90C2 = 0: the camera's own controls work while it is connected (1 would lock them).
            if has(0x90C2) { _ = try? op(0x90C2, 0) }
            _ = try nikonEvents()
        }
        if !rovingMode {
            // openedAt is 8 s ahead because the passive watch accepts files made up to 8 s before it: here only from now on.
            setPassiveWatch(enabled: true, brandName: brand.rawValue, catalogReady: true, openedAt: nowMs() + 8_000)
        }
        _ = passivePollNew()
        pressOn = true
        log("Waiting for the camera's own shutter button")
        return true
    }

    private func pressStop() -> Bool {
        pressReset()
        if !rovingMode {
            setPassiveWatch(enabled: false, catalogReady: false)
            _ = passivePollNew()
        }
        return brand == .canon || brand == .nikon
    }

    /// True when the photographer has just taken a photo: live view gives no picture then, and the photo is handed over first.
    private func justPressed() throws -> Bool {
        if brand == .nikon {
            let seen = try nikonEvents()
            pressHandles.append(contentsOf: seen)
            return !pressHandles.isEmpty
        }
        try canonPoll()
        return canonNew.contains { $0.format != 0x3001 }
    }

    /// The next photo taken with the button on the camera, or nil.
    private func pressNext() throws -> Data? {
        try needCamera()
        // Asked without a start (the camera was reconnected in the middle of a session): start now, so nothing older is handed over.
        if !pressOn {
            _ = try pressStart()
            return nil
        }
        if pressPhotos.isEmpty {
            let any = try justPressed()
            var found: [Data]
            if brand == .canon {
                found = try canonPollNew()
                if !found.isEmpty { live = false }      // a Canon often leaves live view after a photo: the next frame request starts it again
            } else {
                let seen = pressHandles
                pressHandles.removeAll()
                found = try nikonPollNew(extra: seen)
            }
            for p in found { recordActiveDelivery(size: p.count) }
            found.append(contentsOf: passivePollNew())
            let now = nowMs()
            if !found.isEmpty {
                pressPhotos.append(contentsOf: found)
                pressRawAt = 0
                pressJpegAt = now
                log("Photo from the camera's own button: \(found[0].count / 1024) KB")
            } else if any && pressRawAt == 0 && now > pressJpegAt + 6_000 {
                pressRawAt = now                        // only a RAW so far: its JPEG can follow a moment later
            }
        }
        if !pressPhotos.isEmpty { return pressPhotos.removeFirst() }
        if pressRawAt > 0 && nowMs() > pressRawAt + 2_500 {
            pressRawAt = 0
            throw CamErr("CAPTURE", "The camera saved a RAW photo. Set Image quality to JPEG on the camera (RAW + JPEG also works).")
        }
        return nil
    }

    private func passivePollNew() -> [Data] {
        genericLock.lock()
        let out = passiveRovingPhotos
        passiveRovingPhotos.removeAll()
        genericLock.unlock()
        return out
    }

    func isCameraOpen() -> Bool {
        return getCachedCamera().open
    }

    func cameraName() -> String {
        let name = getCachedCamera().name
        return name.isEmpty ? "DSLR Camera" : name
    }

    func cameraBattery() -> Int {
        return getCachedBattery()
    }

    func lastErrorText() -> String {
        return getCachedLastError()
    }

    func diagLogs() -> [String] {
        return recentLogs()
    }

    func discoveredCameraNames() -> [String] {
        devicesLock.lock()
        let names = availableCameras.map { $0.name ?? "USB Camera" }
        devicesLock.unlock()
        return names
    }

    func setRovingSaveToCard(_ enabled: Bool) {
        camQueue.sync {
            let changed = rovingSaveToCard != enabled
            rovingSaveToCard = enabled
            if changed && rovingMode && activeCamera != nil {
                closeCamera()
            }
        }
    }

    func ensureOpenRoving(saveToCard: Bool = false) -> Bool {
        if isCapturing() { return isCameraOpen() }
        return camQueue.sync {
            rovingSaveToCard = saveToCard
            if let ac = activeCamera {
                if isCameraStillPresent(ac) && rovingMode && keepOnCard == saveToCard {
                    do {
                        try alive()
                        let now = nowMs()
                        if now >= lastBatteryPollAt + 10_000 {
                            setCachedBattery(batteryNow())
                            lastBatteryPollAt = now
                        }
                        return true
                    } catch {
                        closeCamera()
                    }
                } else {
                    closeCamera()
                }
            }
            do {
                _ = try openCamera(fresh: false, classic: false, roving: true, saveToCard: saveToCard)
                return activeCamera != nil
            } catch let e as CamErr {
                setCachedLastError(e.message)
                return false
            } catch {
                setCachedLastError(error.localizedDescription)
                return false
            }
        }
    }

    /// The next new photo taken with the camera's own button: none, or one at a time, so a burst never fills the memory.
    /// A camera that slept can stay listed on USB with a dead session: then it is closed here and the caller opens it again.
    func pollNewPhotos() -> [Data] {
        if isCapturing() { return [] }
        return camQueue.sync {
            for p in passivePollNew() {
                rove.noteSaved(bytes: p.count)
                roveReady.append(p)
            }
            if let ac = activeCamera, !isCameraStillPresent(ac) { resetCameraState() }
            if roveReady.isEmpty && activeCamera != nil && rovingMode { roveLook() }
            while !roveReady.isEmpty {
                let p = roveReady.removeFirst()
                if roveIsNew(p) { return [p] }
            }
            return []
        }
    }

    private func roveLook() {
        let t0 = nowMs()
        do {
            newsCode = PTP_OK
            switch brand {
            case .canon:
                if canonToHost && (eosVals[EOS_AVAIL_SHOTS] ?? 0) < 100 { _ = try? canonSendCapacity() }
                try canonPoll()
                if nowMs() - keepAt > 10_000 {
                    _ = try? op(0x911D)
                    keepAt = nowMs()
                }
                roveTakeCanon()
            case .nikon: roveTakeNikon(try nikonEvents())
            case .sony: try sonyPollNew()
            case .olympus, .generic, .none:                 // iPadOS reports their photos (didAdd). Here only: does it still answer?
                if nowMs() - keepAt > 10_000 {
                    keepAt = nowMs()
                    newsCode = try opRead(0x1001).code
                }
            }
            if newsCode == PTP_OK || newsCode == PTP_BUSY || newsCode == PTP_NOTREADY {
                roveBad = 0
                roveHadNews = true
                rove.contact()
            } else if newsCode == 0x2003 {
                roveBad += 12
            } else if roveHadNews {
                roveBad += 1                                // it did answer before, and now it doesn't
            }
        } catch let e as CamErr {
            log("pollNewPhotos: \(e.message)")
            if e.code == "GONE" { resetCameraState(); return }
            roveBad += nowMs() - t0 > 8000 ? 24 : 8
        } catch {
            log("pollNewPhotos: \(error.localizedDescription)")
        }
        if roveBad >= 24 {
            log("Roving: the camera is plugged in but its session is dead. Connecting again")
            recoverNext = brand == .canon
            closeCamera(dead: true)
            return
        }
        do {
            while roveReady.isEmpty, let item = rove.next() {
                if let img = try roveFetch(item) {
                    recordActiveDelivery(size: img.count)
                    roveReady.append(img)
                    if brand == .canon { live = false }     // a Canon often leaves live view after a photo: the next frame request starts it again
                }
            }
        } catch let e as CamErr {
            log("pollNewPhotos: \(e.message)")
            if e.code == "GONE" { resetCameraState(); return }
        } catch {
            log("pollNewPhotos: \(error.localizedDescription)")
        }
        let now = nowMs()
        if roveReady.isEmpty && activeCamera != nil && now >= lastBatteryPollAt + 10_000 {
            setCachedBattery(batteryNow())
            lastBatteryPollAt = now
        }
    }

    /// Something the photographer should know about missing photos; "" when all is well.
    func rovingNotice() -> String { rove.notice() }

    func triggerRovingCapture() throws -> Data {
        setCapturing(true)
        defer { setCapturing(false) }
        do {
            return try camQueue.sync {
                let img = try self.capturePhoto(classic: false)
                self.recordActiveDelivery(size: img.count)
                self.rove.noteSaved(bytes: img.count)
                _ = self.roveIsNew(img)
                return img
            }
        } catch let e as CamErr {
            throw NSError(domain: "IccCameraHelper", code: e.httpStatus, userInfo: [NSLocalizedDescriptionKey: e.message])
        }
    }

    func setRovingLiveView(_ on: Bool) {
        camQueue.sync {
            _ = try? self.setLive(on: on)
        }
    }

    func fetchRovingLiveFrame() -> Data? {
        if isCapturing() { return nil }
        return camQueue.sync {
            return (try? self.fetchFrame()) ?? nil
        }
    }

    func closeRovingCamera() {
        camQueue.async { [weak self] in
            self?.closeCamera()
        }
    }

    #if !ROVING_STANDALONE
    // MARK: - Dual-Stack Localhost HTTP Server (127.0.0.1:17321 & [::1]:17321)

    private func bindIPv4(port: UInt16) -> Int32 {
        let s = socket(AF_INET, SOCK_STREAM, 0)
        guard s >= 0 else { return -1 }
        var opt: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &opt, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(s, SOL_SOCKET, SO_REUSEPORT, &opt, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")

        let res = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(s, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard res >= 0, listen(s, 32) >= 0 else { close(s); return -1 }
        return s
    }

    private func bindIPv6(port: UInt16) -> Int32 {
        let s = socket(AF_INET6, SOCK_STREAM, 0)
        guard s >= 0 else { return -1 }
        var opt: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &opt, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(s, SOL_SOCKET, SO_REUSEPORT, &opt, socklen_t(MemoryLayout<Int32>.size))
        var v6only: Int32 = 1
        setsockopt(s, IPPROTO_IPV6, IPV6_V6ONLY, &v6only, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in6()
        addr.sin6_family = sa_family_t(AF_INET6)
        addr.sin6_port = port.bigEndian
        addr.sin6_addr = in6addr_loopback

        let res = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(s, $0, socklen_t(MemoryLayout<sockaddr_in6>.size))
            }
        }
        guard res >= 0, listen(s, 32) >= 0 else { close(s); return -1 }
        return s
    }

    private func acceptLoop(sock: Int32, generation: Int, isIPv6: Bool) {
        while sock >= 0 && isCurrentListener(sock: sock, generation: generation, isIPv6: isIPv6) {
            let clientSock: Int32
            if isIPv6 {
                var ca = sockaddr_in6()
                var cl = socklen_t(MemoryLayout<sockaddr_in6>.size)
                clientSock = withUnsafeMutablePointer(to: &ca) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { accept(sock, $0, &cl) }
                }
            } else {
                var ca = sockaddr_in()
                var cl = socklen_t(MemoryLayout<sockaddr_in>.size)
                clientSock = withUnsafeMutablePointer(to: &ca) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { accept(sock, $0, &cl) }
                }
            }
            if clientSock < 0 {
                let err = errno
                if err == EINTR { continue }
                if err == EAGAIN || err == EWOULDBLOCK || err == EMFILE || err == ENFILE {
                    usleep(20_000)
                    continue
                }
                // Revoked or closed listening socket (EBADF, EINVAL, ECONNABORTED, ENETDOWN, ENOTSOCK):
                // exit cleanly instead of spinning at 100% CPU, and rebind once if this listener is still active.
                if isCurrentListener(sock: sock, generation: generation, isIPv6: isIPv6) {
                    log("Local HTTP listener error (ipv6=\(isIPv6) errno=\(err)); scheduling restart")
                    scheduleServerRestart()
                }
                break
            }
            let limit = httpConnLimit
            if limit.wait(timeout: .now() + 0.5) == .timedOut {
                var noSigPipe: Int32 = 1
                setsockopt(clientSock, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size))
                var sndTv = timeval(tv_sec: 1, tv_usec: 0)
                setsockopt(clientSock, SOL_SOCKET, SO_SNDTIMEO, &sndTv, socklen_t(MemoryLayout<timeval>.size))
                _ = sendJson(clientSock, status: 503, json: ["ok": false, "error": "busy"])
                close(clientSock)
                continue
            }
            httpClientQueue.async { [weak self] in
                defer { limit.signal() }
                self?.handleClient(clientSock)
            }
        }
    }

    private static let headerSep = Data("\r\n\r\n".utf8)

    private func handleClient(_ clientSock: Int32) {
        defer { close(clientSock) }
        var noSigPipe: Int32 = 1
        setsockopt(clientSock, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size))
        var noDelay: Int32 = 1
        setsockopt(clientSock, IPPROTO_TCP, TCP_NODELAY, &noDelay, socklen_t(MemoryLayout<Int32>.size))
        var rcvTv = timeval(tv_sec: 5, tv_usec: 0)
        setsockopt(clientSock, SOL_SOCKET, SO_RCVTIMEO, &rcvTv, socklen_t(MemoryLayout<timeval>.size))
        var sndTv = timeval(tv_sec: 15, tv_usec: 0)
        setsockopt(clientSock, SOL_SOCKET, SO_SNDTIMEO, &sndTv, socklen_t(MemoryLayout<timeval>.size))

        var pending = Data()
        var chunk = [UInt8](repeating: 0, count: 8192)
        var reqCount = 0
        let maxKeepAliveReqs = 200

        while isServerRunning() && reqCount < maxKeepAliveReqs {
            if reqCount > 0 && pending.isEmpty {
                var pfd = pollfd(fd: clientSock, events: Int16(POLLIN), revents: 0)
                let ready = Darwin.poll(&pfd, 1, 1500)
                if ready <= 0 || (pfd.revents & Int16(POLLIN)) == 0 { break }
            }

            var headerEndOffset = -1
            if let range = pending.range(of: Self.headerSep) {
                headerEndOffset = range.upperBound
            } else {
                while pending.count < 256 * 1024 {
                    let n = Darwin.read(clientSock, &chunk, chunk.count)
                    if n < 0 && errno == EINTR { continue }
                    if n <= 0 { break }
                    pending.append(chunk, count: n)
                    if let range = pending.range(of: Self.headerSep) {
                        headerEndOffset = range.upperBound
                        break
                    }
                }
            }
            guard headerEndOffset > 0 else { break }

            let headerText = String(data: pending.subdata(in: 0..<headerEndOffset), encoding: .utf8) ?? ""
            if headerEndOffset < pending.count {
                pending = pending.subdata(in: headerEndOffset..<pending.count)
            } else {
                pending.removeAll(keepingCapacity: true)
            }

            let lines = headerText.components(separatedBy: "\r\n")
            guard let requestLine = lines.first else { break }
            let parts = requestLine.components(separatedBy: " ")
            guard parts.count >= 2 else { break }
            let httpVersion = parts.count >= 3 ? parts[2] : "HTTP/1.1"

            var contentLength = 0
            var reqHeaders: [String: String] = [:]
            for h in lines.dropFirst() where !h.isEmpty {
                if let colon = h.firstIndex(of: ":") {
                    let k = h[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
                    let v = h[h.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                    reqHeaders[k] = v
                    if k == "content-length" { contentLength = Int(v) ?? 0 }
                }
            }

            var bodyData = Data()
            if contentLength > 0 && contentLength < 16 * 1024 * 1024 {
                while pending.count < contentLength {
                    let n = Darwin.read(clientSock, &chunk, chunk.count)
                    if n < 0 && errno == EINTR { continue }
                    if n <= 0 { break }
                    pending.append(chunk, count: n)
                }
                if pending.count >= contentLength {
                    bodyData = pending.subdata(in: 0..<contentLength)
                    if contentLength < pending.count {
                        pending = pending.subdata(in: contentLength..<pending.count)
                    } else {
                        pending.removeAll(keepingCapacity: true)
                    }
                } else {
                    bodyData = pending
                    pending.removeAll(keepingCapacity: true)
                }
            }

            let method = parts[0]
            let fullPath = parts[1]
            let qParts = fullPath.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
            var normPath = String(qParts[0])
            if normPath.count > 1 && normPath.hasSuffix("/") { normPath.removeLast() }
            let query = qParts.count > 1 ? String(qParts[1]) : ""

            reqCount += 1
            let fastKeepAlivePath = (method == "GET" && (normPath == "/camera/frame" || normPath == "/avcam/frame" || normPath == "/status" || normPath == "/camera")) || method == "OPTIONS"
            let connHdr = (reqHeaders["connection"] ?? "").lowercased()
            let clientWantsClose = connHdr.contains("close") || (httpVersion == "HTTP/1.0" && !connHdr.contains("keep-alive"))
            let allowKeepAlive = fastKeepAlivePath && !clientWantsClose && (reqCount < maxKeepAliveReqs)

            if method == "OPTIONS" {
                let ok = sendResponse(clientSock, status: 204, type: "text/plain", body: Data(), keepAlive: allowKeepAlive)
                if !allowKeepAlive || !ok { break }
                continue
            }

            let keepOpen = autoreleasepool {
                route(clientSock: clientSock, method: method, path: normPath, query: query, headers: reqHeaders, body: bodyData, keepAlive: allowKeepAlive)
            }
            if !keepOpen { break }
        }
    }

    private func route(clientSock: Int32, method: String, path: String, query: String, headers: [String: String], body: Data, keepAlive: Bool) -> Bool {
        // 1. Serve the injected offline booth HTML at /booth or /
        if method == "GET" && (path == "/booth" || path == "/") {
            boothLock.lock()
            let html = boothHtmlData
            boothLock.unlock()
            sendResponse(clientSock, status: 200, type: "text/html; charset=utf-8", body: html)
            return false
        }

        // 2. Proxy + cache static assets (/bg/, /img/, /camera-test/build/) when online
        if method == "GET" && (path.hasPrefix("/bg/") || path.hasPrefix("/img/") || path.hasPrefix("/camera-test/build/")) {
            serveCachedRemote(clientSock: clientSock, path: path, query: query)
            return false
        }

        // 2b. Native AVFoundation camera captures & frames (http://localhost:17321/avcam/*)
        if method == "GET" && path.hasPrefix("/avcam/shot/") {
            let idStr = String(path.dropFirst("/avcam/shot/".count))
            if let sid = Int(idStr), let data = NativeCameraBridge.shared.takeShotData(id: sid), !data.isEmpty {
                sendResponse(clientSock, status: 200, type: "image/jpeg", body: data)
            } else {
                sendResponse(clientSock, status: 404, type: "text/plain", body: Data("Shot not found".utf8))
            }
            return false
        }
        if method == "GET" && path == "/avcam/frame" {
            var maxSide: CGFloat = 640
            var quality: CGFloat = 0.74
            if !query.isEmpty {
                for pair in query.split(separator: "&") {
                    let kv = pair.split(separator: "=", maxSplits: 1)
                    if kv.count == 2 {
                        if kv[0] == "max", let v = Double(kv[1]), v >= 120 {
                            maxSide = CGFloat(min(NativeCameraBridge.isLowRamDevice ? 1920 : 2400, v))   // 2400: the frame of the flash (booth page, fmPadFrame)
                        } else if kv[0] == "q", let v = Double(kv[1]), v >= 0.35 && v <= 0.95 {
                            quality = CGFloat(v)
                        }
                    }
                }
            }
            if let data = NativeCameraBridge.shared.latestFrameJpeg(maxSide: maxSide, quality: quality), !data.isEmpty {
                return keepAlive && sendResponse(clientSock, status: 200, type: "image/jpeg", body: data, keepAlive: keepAlive)
            } else {
                return keepAlive && sendResponse(clientSock, status: 204, type: "image/jpeg", body: Data(), keepAlive: keepAlive)
            }
        }
        if method == "GET" && path.hasPrefix("/avcam/video/") {
            let idStr = String(path.dropFirst("/avcam/video/".count))
            if let vid = Int(idStr), let data = NativeCameraBridge.shared.takeVideoData(id: vid), !data.isEmpty {
                sendResponse(clientSock, status: 200, type: "video/mp4", body: data)
            } else {
                sendResponse(clientSock, status: 404, type: "text/plain", body: Data("Video not found".utf8))
            }
            return false
        }

        // 3. Offline /api/* fast handler (allows /api/setup, /api/camdiag & /api/updates when online; vouchers and print counts stay local per device)
        if path.hasPrefix("/api/") {
            // Online Mode (self-trials): upload tickets, guest pages and the event gallery too. Payments and print counts stay on the iPad.
            let onlineModePath = ["/api/ticket", "/api/events", "/api/guestview", "/api/gdrive", "/api/printreq", "/api/gallery", "/api/gallery/delete"].contains(path)
                && AppLicence.shared.boothOnline()
            if PBLocal.shared.isOnline() && (path.hasPrefix("/api/setup") || path.hasPrefix("/api/camdiag") || path.hasPrefix("/api/updates") || onlineModePath) {
                proxyRemoteApi(clientSock: clientSock, method: method, path: path, query: query, headers: headers, body: body)
            } else {
                sendJson(clientSock, status: 503, json: ["ok": false, "error": "offline"])
            }
            return false
        }

        // 4. Camera helper endpoints
        switch (method, path) {
        case ("GET", "/status"):
            var camOpen = false
            var camTitle = ""
            if isCapturing() {
                let cached = getCachedCamera()
                camOpen = cached.open
                camTitle = cached.name
            } else {
                camQueue.sync {
                    camOpen = (activeCamera != nil)
                    camTitle = camName
                }
            }
            return keepAlive && sendJson(clientSock, json: [
                "ok": true,
                "app": "photobooth4u-print-helper",
                "version": "\(AppLicence.shared.appVersion())-ios",
                "printers": [],
                "camera": [
                    "supported": true,
                    "open": camOpen,
                    "name": camTitle,
                    "free": false
                ]
            ], keepAlive: keepAlive)

        case ("GET", "/camera"):
            return keepAlive && sendJson(clientSock, json: listCamerasJson(), keepAlive: keepAlive)

        case ("GET", "/camera/info"):
            return keepAlive && sendJson(clientSock, json: cameraInfoJson(), keepAlive: keepAlive)

        case ("GET", "/camera/diag"):
            devicesLock.lock()
            let cams = availableCameras
            devicesLock.unlock()
            let ptpList: [[String: Any]] = cams.map {
                ["id": $0.uuidString, "name": $0.name ?? "Camera", "camera": true]
            }
            var openFlag = false
            var openName = ""
            camQueue.sync {
                openFlag = (activeCamera != nil)
                openName = camName
            }
            sendJson(clientSock, json: [
                "ok": true,
                "lines": recentLogs(),
                "usb": ptpList,
                "ptp": ptpList,
                "open": openFlag,
                "name": openName
            ])

        case ("POST", "/camera/open"):
            let fresh = query.contains("fresh=1")
            let classic = query.contains("classic=1")
            let saveToCard = query.contains("saveToCard=1")
            do {
                let info = try camQueue.sync { try self.openCamera(fresh: fresh, classic: classic, roving: false, saveToCard: saveToCard) }
                if powerIn() { UserDefaults.standard.set(true, forKey: workedOnPowerKey) }
                sendJson(clientSock, json: info)
            } catch let e as CamErr {
                sendJson(clientSock, status: e.httpStatus, json: openFailJson(code: e.code, message: e.message))
            } catch {
                sendJson(clientSock, status: 409, json: openFailJson(code: "ERROR", message: error.localizedDescription))
            }

        case ("POST", "/camera/live"):
            let on = !query.contains("on=0")
            do {
                try camQueue.sync { try self.setLive(on: on) }
                sendJson(clientSock, json: ["ok": true])
            } catch let e as CamErr {
                sendJson(clientSock, status: e.httpStatus, json: ["ok": false, "code": e.code, "error": e.message])
            } catch {
                sendJson(clientSock, status: 409, json: ["ok": false, "code": "ERROR", "error": error.localizedDescription])
            }

        case ("GET", "/camera/frame"):
            if isCapturing() {
                return keepAlive && sendResponse(clientSock, status: 204, type: "image/jpeg", body: Data(), keepAlive: keepAlive)
            }
            do {
                let frame = try camQueue.sync { try self.fetchFrame() }
                if let f = frame, !f.isEmpty {
                    return keepAlive && sendResponse(clientSock, status: 200, type: "image/jpeg", body: f, keepAlive: keepAlive)
                } else {
                    return keepAlive && sendResponse(clientSock, status: 204, type: "image/jpeg", body: Data(), keepAlive: keepAlive)
                }
            } catch let e as CamErr {
                sendJson(clientSock, status: e.httpStatus, json: ["ok": false, "code": e.code, "error": e.message])
            } catch {
                sendJson(clientSock, status: 409, json: ["ok": false, "code": "ERROR", "error": error.localizedDescription])
            }

        case ("POST", "/camera/capture"):
            let classic = query.contains("classic=1")
            setCapturing(true)
            defer { setCapturing(false) }
            do {
                var focusState = ""
                let img = try camQueue.sync { () -> Data in
                    let data = try self.capturePhoto(classic: classic)
                    focusState = self.shotFocus
                    return data
                }
                let extra = (focusState == "miss") ? ["X-PB-Focus: miss"] : []
                sendResponse(clientSock, status: 200, type: "image/jpeg", body: img, extraHeaders: extra)
            } catch let e as CamErr {
                sendJson(clientSock, status: e.httpStatus, json: ["ok": false, "code": e.code, "error": e.message])
            } catch {
                sendJson(clientSock, status: 409, json: ["ok": false, "code": "CAPTURE", "error": error.localizedDescription])
            }

        // The camera's own shutter button (the booth's "No countdown" choice): start=1 = begin waiting (older photos are forgotten),
        // stop=1 = done, neither = the next photo taken with the button on the camera, or 204. Canon and Nikon; others answer supported:false.
        case ("POST", "/camera/pressed"):
            if isCapturing() {
                sendResponse(clientSock, status: 204, type: "image/jpeg", body: Data())
                break
            }
            do {
                if query.contains("start=1") {
                    let can = try camQueue.sync { try self.pressStart() }
                    sendJson(clientSock, json: ["ok": true, "supported": can, "watching": can])
                } else if query.contains("stop=1") {
                    let can = camQueue.sync { self.pressStop() }
                    sendJson(clientSock, json: ["ok": true, "supported": can, "watching": false])
                } else {
                    let img = try camQueue.sync { try self.pressNext() }
                    sendResponse(clientSock, status: img == nil ? 204 : 200, type: "image/jpeg", body: img ?? Data())
                }
            } catch let e as CamErr {
                sendJson(clientSock, status: e.httpStatus, json: ["ok": false, "code": e.code, "error": e.message])
            } catch {
                sendJson(clientSock, status: 409, json: ["ok": false, "code": "CAPTURE", "error": error.localizedDescription])
            }

        case ("POST", "/camera/af"):
            let classic = query.contains("classic=1")
            let isPre = query.contains("pre=1")
            do {
                let ok = try camQueue.sync { try self.autoFocus(classic: classic, isPre: isPre) }
                sendJson(clientSock, json: ["ok": ok])
            } catch let e as CamErr {
                sendJson(clientSock, status: e.httpStatus, json: ["ok": false, "code": e.code, "error": e.message])
            } catch {
                sendJson(clientSock, status: 409, json: ["ok": false, "code": "ERROR", "error": error.localizedDescription])
            }

        case ("GET", "/camera/battery"):
            do {
                let b = try camQueue.sync { () -> Int in
                    try self.needCamera()
                    return self.batteryNow()
                }
                sendJson(clientSock, json: ["ok": true, "battery": b])
            } catch let e as CamErr {
                sendJson(clientSock, status: e.httpStatus, json: ["ok": false, "code": e.code, "error": e.message])
            } catch {
                sendJson(clientSock, status: 409, json: ["ok": false, "code": "ERROR", "error": error.localizedDescription])
            }

        case ("POST", "/camera/close"):
            camQueue.sync { self.closeCamera() }
            sendJson(clientSock, json: ["ok": true])

        case ("POST", "/camera/free"):
            sendJson(clientSock, json: ["ok": true])

        default:
            sendJson(clientSock, status: 404, json: ["ok": false, "code": "NOTFOUND", "error": "Not found"])
        }
        return false
    }

    // MARK: - Static Asset Cache & API Proxy

    private func mimeForAsset(_ path: String) -> String {
        let lower = path.lowercased()
        if lower.hasSuffix(".js") || lower.hasSuffix(".mjs") { return "application/javascript; charset=utf-8" }
        if lower.hasSuffix(".wasm") { return "application/wasm" }
        if lower.hasSuffix(".json") { return "application/json" }
        if lower.hasSuffix(".css") { return "text/css; charset=utf-8" }
        if lower.hasSuffix(".png") { return "image/png" }
        if lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") { return "image/jpeg" }
        if lower.hasSuffix(".svg") { return "image/svg+xml" }
        return "application/octet-stream"
    }

    private func serveCachedRemote(clientSock: Int32, path: String, query: String) {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var cacheRoot = appSupport.appendingPathComponent("pb_static")
        try? FileManager.default.createDirectory(at: cacheRoot, withIntermediateDirectories: true)
        var rsrc = URLResourceValues()
        rsrc.isExcludedFromBackup = true
        try? cacheRoot.setResourceValues(rsrc)
        let rel = path.trimmingCharacters(in: CharacterSet(charactersIn: "/")).replacingOccurrences(of: "..", with: "")
        let fileUrl = cacheRoot.appendingPathComponent(rel)

        if let cached = try? Data(contentsOf: fileUrl), !cached.isEmpty {
            sendResponse(clientSock, status: 200, type: mimeForAsset(path), body: cached)
            return
        }

        let qs = query.isEmpty ? "" : "?\(query)"
        guard PBLocal.shared.isOnline(), let url = URL(string: "\(IccCameraHelper.remoteOrigin)\(path)\(qs)") else {
            sendResponse(clientSock, status: 404, type: "text/plain", body: Data("Offline".utf8))
            return
        }

        let slot = proxySlotLimit
        if slot.wait(timeout: .now() + 1.5) == .timedOut {
            sendResponse(clientSock, status: 503, type: "text/plain", body: Data("Busy".utf8))
            return
        }
        defer { slot.signal() }

        let sema = DispatchSemaphore(value: 0)
        var outData: Data?
        var statusCode = 502
        var contentType = mimeForAsset(path)

        let task = proxySession.dataTask(with: url) { data, resp, err in
            if err == nil, let http = resp as? HTTPURLResponse {
                statusCode = http.statusCode
                if let ct = http.value(forHTTPHeaderField: "Content-Type"), !ct.isEmpty { contentType = ct }
                outData = data
            }
            sema.signal()
        }
        task.resume()

        if sema.wait(timeout: .now() + 13.0) == .timedOut {
            task.cancel()
            sendResponse(clientSock, status: 404, type: "text/plain", body: Data("Timeout".utf8))
            return
        }
        if statusCode == 200, let d = outData, !d.isEmpty {
            try? FileManager.default.createDirectory(at: fileUrl.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? d.write(to: fileUrl)
            sendResponse(clientSock, status: 200, type: contentType, body: d)
        } else {
            sendResponse(clientSock, status: 404, type: "text/plain", body: Data("Not found".utf8))
        }
    }

    private func proxyRemoteApi(clientSock: Int32, method: String, path: String, query: String, headers: [String: String], body: Data) {
        let qs = query.isEmpty ? "" : "?\(query)"
        guard let url = URL(string: "\(IccCameraHelper.remoteOrigin)\(path)\(qs)") else {
            sendJson(clientSock, status: 400, json: ["ok": false, "error": "Bad URL"])
            return
        }
        let slot = proxySlotLimit
        if slot.wait(timeout: .now() + 1.5) == .timedOut {
            sendJson(clientSock, status: 503, json: ["ok": false, "error": "offline"])
            return
        }
        defer { slot.signal() }

        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10.0)
        req.httpMethod = method
        if let ct = headers["content-type"] { req.setValue(ct, forHTTPHeaderField: "Content-Type") }
        if !body.isEmpty {
            if path.hasPrefix("/api/setup"),
               let lic = AppLicence.shared.currentLicenceString(), !lic.isEmpty,
               var obj = (try? JSONSerialization.jsonObject(with: body, options: [])) as? [String: Any] {
                obj["licence"] = lic
                obj["mid"] = AppLicence.shared.machineId()
                req.httpBody = (try? JSONSerialization.data(withJSONObject: obj, options: [])) ?? body
            } else {
                req.httpBody = body
            }
        }

        let sema = DispatchSemaphore(value: 0)
        var outData = Data("{\"ok\":false,\"error\":\"offline\"}".utf8)
        var statusCode = 503
        var contentType = "application/json"

        let task = proxySession.dataTask(with: req) { data, resp, err in
            if err == nil, let http = resp as? HTTPURLResponse {
                statusCode = http.statusCode
                if let ct = http.value(forHTTPHeaderField: "Content-Type"), !ct.isEmpty { contentType = ct }
                if let d = data { outData = d }
            }
            sema.signal()
        }
        task.resume()

        if sema.wait(timeout: .now() + 11.0) == .timedOut {
            task.cancel()
            sendJson(clientSock, status: 503, json: ["ok": false, "error": "offline"])
            return
        }
        sendResponse(clientSock, status: statusCode, type: contentType, body: outData)
    }

    // MARK: - HTTP Response Helpers

    @discardableResult
    private func sendJson(_ sock: Int32, status: Int = 200, json: [String: Any], keepAlive: Bool = false) -> Bool {
        var mutableJson = json
        if mutableJson["ok"] == nil { mutableJson["ok"] = (status == 200) }
        let data = (try? JSONSerialization.data(withJSONObject: mutableJson, options: [])) ?? Data()
        return sendResponse(sock, status: status, type: "application/json", body: data, keepAlive: keepAlive)
    }

    private func writeAll(_ sock: Int32, data: Data) -> Bool {
        guard !data.isEmpty else { return true }
        return data.withUnsafeBytes { rawBuf -> Bool in
            guard let base = rawBuf.baseAddress else { return true }
            var sent = 0
            while sent < data.count {
                let n = Darwin.write(sock, base.advanced(by: sent), data.count - sent)
                if n < 0 {
                    if errno == EINTR { continue }
                    return false
                }
                if n == 0 { return false }
                sent += n
            }
            return true
        }
    }

    /// Scatter-gather writev(2): sends HTTP header + body in a single kernel call with zero intermediate Data copy.
    private func writeHeaderAndBody(_ sock: Int32, header: Data, body: Data) -> Bool {
        if body.isEmpty { return writeAll(sock, data: header) }
        if header.isEmpty { return writeAll(sock, data: body) }
        return header.withUnsafeBytes { hBuf -> Bool in
            guard let hBase = hBuf.baseAddress else { return writeAll(sock, data: body) }
            return body.withUnsafeBytes { bBuf -> Bool in
                guard let bBase = bBuf.baseAddress else { return writeAll(sock, data: header) }
                let hLen = header.count
                let bLen = body.count
                let total = hLen + bLen
                var sent = 0
                while sent < total {
                    let n: Int
                    if sent < hLen {
                        var iov = (
                            iovec(iov_base: UnsafeMutableRawPointer(mutating: hBase.advanced(by: sent)), iov_len: hLen - sent),
                            iovec(iov_base: UnsafeMutableRawPointer(mutating: bBase), iov_len: bLen)
                        )
                        n = withUnsafeMutablePointer(to: &iov) { ptr in
                            ptr.withMemoryRebound(to: iovec.self, capacity: 2) { iovPtr in
                                Darwin.writev(sock, iovPtr, 2)
                            }
                        }
                    } else {
                        let bOff = sent - hLen
                        n = Darwin.write(sock, bBase.advanced(by: bOff), bLen - bOff)
                    }
                    if n < 0 {
                        if errno == EINTR { continue }
                        return false
                    }
                    if n == 0 { return false }
                    sent += n
                }
                return true
            }
        }
    }

    @discardableResult
    private func sendResponse(_ sock: Int32, status: Int, type: String, body: Data, extraHeaders: [String] = [], keepAlive: Bool = false) -> Bool {
        let reason: String
        switch status {
        case 200: reason = "OK"
        case 204: reason = "No Content"
        case 404: reason = "Not Found"
        case 410: reason = "Gone"
        case 503: reason = "Service Unavailable"
        default: reason = "Error"
        }
        let extra = extraHeaders.isEmpty ? "" : (extraHeaders.joined(separator: "\r\n") + "\r\n")
        let connLine = keepAlive ? "Connection: keep-alive\r\nKeep-Alive: timeout=2, max=200\r\n\r\n" : "Connection: close\r\n\r\n"
        let header = "HTTP/1.1 \(status) \(reason)\r\n" +
            "Content-Type: \(type)\r\n" +
            "Content-Length: \(body.count)\r\n" +
            "Cache-Control: no-store\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: *\r\n" +
            "Access-Control-Allow-Private-Network: true\r\n" +
            extra +
            connLine

        if let headerData = header.data(using: .utf8) {
            return writeHeaderAndBody(sock, header: headerData, body: body)
        } else if !body.isEmpty {
            return writeAll(sock, data: body)
        }
        return true
    }
    #endif
}
