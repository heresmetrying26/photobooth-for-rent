import UIKit
import WebKit
import AVFoundation
import CryptoKit
import Network
import NetworkExtension
import ImageIO

/**
 * photobooth4u — iOS / iPadOS Main View Controller
 *
 * Hosts the bundled photobooth HTML inside a full-screen, kiosk-mode WKWebView
 * served from http://localhost:17321/booth (a WebKit Secure Context so built-in
 * camera, UVC capture cards, and same-origin USB DSLR calls all work cleanly).
 */
class ViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UITextFieldDelegate, WKDownloadDelegate, UIPrintInteractionControllerDelegate {

    // The page size (in points) of the AirPrint job being sent, so the printer's paper can be matched to it.
    private var airPrintPageSize = CGSize(width: 288, height: 432)

    // Files the page asks to download (backups, photos, profile exports): saved to a temporary folder, then handed to the
    // iPad's share sheet (Save to Files, AirDrop, Photos...). Kept here while a download is running.
    private var activeDownloads: [WKDownload] = []
    private weak var guestShareSheet: UIActivityViewController?
    private var guestShareEnd: ((Bool, Bool, String) -> Void)?
    private var downloadFiles: [ObjectIdentifier: URL] = [:]

    private var webView: WKWebView!
    private var backToBoothBtn: UIButton?
    private var gateContainer: UIView?
    private var gateScrollView: UIScrollView?
    private var gateMessageLabel: UILabel?
    private var codeField: UITextField?
    private var trialNameField: UITextField?
    private var tryTrialBtn: UIButton?
    private var contactFbBtn: UIButton?
    private var gateContactUrl: String = AppLicence.fbPageUrl
    private var gateForceTrialName: Bool = false
    private var activateBtn: UIButton?
    private var gateReason: String = ""

    private var activePayload: [String: Any]?
    private var checkinTimer: Timer?
    private var updateBusy = false
    private var loadedViaOta = false
    private var boothLoadedOnce = false
    private var pendingReloadOnActive = false
    private var navRetryCount = 0
    private var navRetryWorkItem: DispatchWorkItem?
    private var loadStartedAt: Date?
    private var loadWatchdogWorkItem: DispatchWorkItem?
    private var bootVerifyWorkItem: DispatchWorkItem?
    private var bootRecoveryAttempts = 0
    private var nativeFallbackBanner: UIButton?
    private var livenessCheckId = 0
    private var isSpinArmOpen = false
    private var isGuestBridgeOpen = false
    private var isLanQrOpen = false
    private var airPrintBusy = false
    private var airPrintController: UIPrintInteractionController?   // kept while its job runs
    private var airPrintQueue: [(jobName: String, ptW: Double, ptH: Double, pdfUrl: URL, pages: Int)] = []
    // Photo saves run here, one at a time and off the main thread, so the camera picture and the screen keep moving.
    private let saveQueue = DispatchQueue(label: "com.photobooth4u.save", qos: .userInitiated)
    // Print jobs (AirPrint PDF rendering, IPP, ESC/P-R) run serially off the main thread so concurrent jobs never spike RAM.
    private let printQueue = DispatchQueue(label: "com.photobooth4u.print", qos: .userInitiated)
    // 3.5 GiB threshold: catches 2 GB and 3 GB iPads (e.g. iPad 7th/8th/9th gen) without touching 4 GB+ iPad Air/Pro/A16.
    private var isLowRamDevice: Bool {
        return ProcessInfo.processInfo.physicalMemory <= 3_758_096_384
    }
    private let otaHashKey = "pb4u_ota_hash"
    private let otaBundledHashKey = "pb4u_ota_bundled_hash"
    private let airprintUrlKey = "pb4u_airprint_url"
    private let airprintNameKey = "pb4u_airprint_name"
    private let tcpPrintersKey = "pb4u_tcp_printers"
    private var netAddNote = ""
    /// Printers typed in by IP that are still being checked (kept in memory only, so a check cut short by closing the app
    /// never leaves a printer stuck on "Checking…").
    private var netProbingIps = Set<String>()
    private let netAddNoteLock = NSLock()
    private var netScanning = false
    private var netScanSeq = 0
    private let netScanLock = NSLock()
    private let lanHttpLock = NSLock()
    private var _lanStationSession: URLSession?

    override var prefersStatusBarHidden: Bool { return true }
    override var prefersHomeIndicatorAutoHidden: Bool { return true }

    // Screen lock from Setup > Design > Screens (Portrait / Landscape / Auto). Kept on this iPad only.
    private static let orientationLockKey = "pb_orientation_lock"
    private static func orientationMask(for mode: String) -> UIInterfaceOrientationMask {
        switch mode {
        case "portrait", "vertical": return [.portrait, .portraitUpsideDown]
        case "landscape": return .landscape
        default: return .all
        }
    }
    private var orientationLock: UIInterfaceOrientationMask = ViewController.orientationMask(for: UserDefaults.standard.string(forKey: ViewController.orientationLockKey) ?? "auto")
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { return orientationLock }

    private func applyOrientationLock(_ mode: String) {
        let m = mode.lowercased()
        UserDefaults.standard.set(m, forKey: ViewController.orientationLockKey)
        orientationLock = ViewController.orientationMask(for: m)
        if #available(iOS 16.0, *) {
            setNeedsUpdateOfSupportedInterfaceOrientations()
            if orientationLock != .all, let scene = view.window?.windowScene {
                scene.requestGeometryUpdate(.iOS(interfaceOrientations: orientationLock)) { _ in }
            }
        } else {
            if orientationLock != .all {
                let target: UIDeviceOrientation = orientationLock.contains(.portrait) ? .portrait : .landscapeLeft
                UIDevice.current.setValue(target.rawValue, forKey: "orientation")
            }
            UIViewController.attemptRotationToDeviceOrientation()
        }
    }

    override func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        PBRunInfo.memoryWarning()
        NativeCameraBridge.shared.clearMemoryCaches()
        URLCache.shared.removeAllCachedResponses()
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("try{window.dispatchEvent(new Event('pb-memory-pressure'));}catch(e){}", completionHandler: nil)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        PBRunInfo.start()      // numbers this run and notes how the last one ended (the booth page reads it as window.__PB.iosRun)
        view.backgroundColor = UIColor(red: 0.96, green: 0.95, blue: 0.92, alpha: 1.0) // #F5F1EA

        // 1. Start local servers & USB camera browser
        IccCameraHelper.shared.start()
        VoiceBridge.shared.warmUp()      // read the voice list and load the speech engine now, not during the first countdown
        PBLocal.shared.requestPhotosAccess()      // ask about saving to Photos now, not over the camera during the first photo
        _ = LocalShareServer.shared.start()

        // 2. Setup WKWebView
        setupWebView()

        // 3. Push network & LAN state asynchronously to JS (avoids synchronous prompt IPC)
        PBLocal.shared.onNetworkUpdate = { [weak self] online, lan, loc in
            self?.pushNetworkAddressesToJs(online: online, lanBase: lan, localBase: loc)
        }
        PBLocal.shared.onOnlineChange = { [weak self] online in
            let flag = online ? "true" : "false"
            let ev = online ? "online" : "offline"
            self?.webView?.evaluateJavaScript("window.__pbIosOnline=\(flag);window.dispatchEvent(new Event('\(ev)'));", completionHandler: nil)
        }

        // 4. Request native camera/mic permissions upfront, then boot UI after camera grant settles
        requestMediaPermissionsAndBoot()

        // 360 videos that were still waiting to be sent online when the app was closed (Online mode of the 360)
        SpinOnline.shared.start()

        // 5. Periodic 10-minute background licence check-in when online
        checkinTimer = Timer.scheduledTimer(withTimeInterval: 600.0, repeats: true) { [weak self] _ in
            guard PBLocal.shared.isOnline() else { return }
            AppLicence.shared.checkin(force: false) { result in
                if result == "revoked" {
                    self?.bootWithLicence()
                } else if result == "ok" {
                    self?.pushAuthAndSyncEvent(eventName: "online")
                }
            }
        }

        // Every start-up asks for the newest licence too, so Admin changes arrive after a restart
        DispatchQueue.main.asyncAfter(deadline: .now() + 8.0) { [weak self] in
            guard PBLocal.shared.isOnline() else { return }
            AppLicence.shared.checkin(force: true) { result in
                if result == "revoked" {
                    self?.bootWithLicence()
                } else if result == "ok" {
                    self?.pushAuthAndSyncEvent(eventName: "online")
                }
            }
        }

        // 6. Trigger seamless cloud sync and WebView liveness verification whenever the iPad wakes or returns to the app
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleAppDidBecomeActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
    }

    deinit {
        checkinTimer?.invalidate()
        navRetryWorkItem?.cancel()
        loadWatchdogWorkItem?.cancel()
        bootVerifyWorkItem?.cancel()
        _lanStationSession?.invalidateAndCancel()
        NotificationCenter.default.removeObserver(self)
    }

    private func jsStringLiteral(_ str: String) -> String {
        if let data = try? JSONSerialization.data(withJSONObject: [str], options: []),
           let arr = String(data: data, encoding: .utf8), arr.count >= 2 {
            let inner = String(arr.dropFirst().dropLast())
            return inner
                .replacingOccurrences(of: "</", with: "<\\/")
                .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
                .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
        }
        return "\"\""
    }

    private func pushNetworkAddressesToJs(online: Bool, lanBase: String, localBase: String) {
        let cellular = PBLocal.shared.isCellular()
        DispatchQueue.main.async { [weak self] in
            guard let wv = self?.webView else { return }
            let flag = online ? "true" : "false"
            let cellFlag = cellular ? "true" : "false"
            let lanLit = self?.jsStringLiteral(lanBase) ?? "\"\""
            let locLit = self?.jsStringLiteral(localBase) ?? "\"\""
            wv.evaluateJavaScript("try{window.__pbIosOnline=\(flag);window.__pbIosCellular=\(cellFlag);window.__pbIosLanBase=\(lanLit);window.__pbIosLocalBase=\(locLit);window.dispatchEvent(new Event('pb-lan-change'));}catch(e){}", completionHandler: nil)
        }
    }

    private func pushNetPrintersState() {
        let jsonStrVal = tcpPrintersListJson()
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let wv = self.webView else { return }
            let lit = self.jsStringLiteral(jsonStrVal)
            wv.evaluateJavaScript("try{window.__pbIosNetList=\(lit);window.dispatchEvent(new Event('pb-net-change'));}catch(e){}", completionHandler: nil)
        }
    }

    private func pushCachedBridgeState() {
        let apLit = jsStringLiteral(savedAirPrintJson())
        let netLit = jsStringLiteral(tcpPrintersListJson())
        webView?.evaluateJavaScript("try{window.__pbIosAirPrint=\(apLit);window.__pbIosNetList=\(netLit);}catch(e){}", completionHandler: nil)
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let self = self else { return }
            let online = PBLocal.shared.isOnline()
            let cellular = PBLocal.shared.isCellular()
            let lan = PBLocal.shared.lanBase()
            let loc = PBLocal.shared.localBase()
            let enVoices = VoiceBridge.shared.voicesJson(lang: "en")
            let filVoices = VoiceBridge.shared.voicesJson(lang: "fil")
            DispatchQueue.main.async { [weak self] in
                guard let self = self, let wv = self.webView else { return }
                let flag = online ? "true" : "false"
                let cellFlag = cellular ? "true" : "false"
                let lanLit = self.jsStringLiteral(lan)
                let locLit = self.jsStringLiteral(loc)
                let enLit = self.jsStringLiteral(enVoices)
                let filLit = self.jsStringLiteral(filVoices)
                wv.evaluateJavaScript("try{window.__pbIosOnline=\(flag);window.__pbIosCellular=\(cellFlag);window.__pbIosLanBase=\(lanLit);window.__pbIosLocalBase=\(locLit);window.__pbIosVoices={en:\(enLit),fil:\(filLit)};window.dispatchEvent(new Event('pb-lan-change'));}catch(e){}", completionHandler: nil)
            }
        }
    }

    private func hasSpin360Entitlement() -> Bool {
        let st = AppLicence.shared.status()
        guard st.ok,
              let feat = st.payload?["feat"] as? [String: Any],
              let ex = feat["extras"] as? [String: Any] else { return false }
        return (ex["spin360"] as? NSNumber)?.boolValue ?? false
    }

    private func buildExtrasJsObject(from feat: [String: Any]) -> String {
        let exObj = feat["extras"] as? [String: Any] ?? [:]
        return ["vintage", "roving", "flipbook", "video", "spin360"].map { key in
            let def = (key != "spin360")
            let on = (exObj[key] as? NSNumber)?.boolValue ?? def
            return "\(key):\(on ? "true" : "false")"
        }.joined(separator: ",")
    }

    private func pushAuthAndSyncEvent(eventName: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let wv = self.webView else { return }
            let online = PBLocal.shared.isOnline()
            let flag = online ? "true" : "false"
            let st = AppLicence.shared.status()
            let feat = (st.payload?["feat"] as? [String: Any]) ?? [:]
            let arrangeOn = (feat["arrangePrintOpt"] as? NSNumber)?.boolValue ?? false
            let extrasJs = self.buildExtrasJsObject(from: feat)
            let isLifetime = (st.payload?["lifetime"] as? NSNumber)?.boolValue ?? false
            let selfTrialOn = ((feat["selfTrial"] as? NSNumber)?.boolValue ?? false) && !isLifetime
            let expMs = (st.payload?["exp"] as? NSNumber)?.int64Value ?? 253402300799000
            var authJs = "window.__PB=window.__PB||{};window.__PB.arrangePrintOpt=\(arrangeOn ? "true" : "false");window.__PB.extras={\(extrasJs)};window.__PB.selfTrial=\(selfTrialOn ? "true" : "false");window.__PB.desktop=window.__PB.desktop||{};window.__PB.desktop.appMode=\(jsonStr(AppLicence.shared.licensedBoothMode()));window.__PB.exp=\(expMs);window.__PB.trialExp=\(expMs);"
            if let lic = AppLicence.shared.currentLicenceString(), !lic.isEmpty,
               let data = try? JSONSerialization.data(withJSONObject: ["licence": lic, "mid": AppLicence.shared.machineId()], options: []),
               let json = String(data: data, encoding: .utf8) {
                authJs += "window.__PB.appAuth=\(json);"
            }
            let evJs = "window.dispatchEvent(new Event('pb-arrange-print-change'));window.dispatchEvent(new Event('pb-extras-change'));window.dispatchEvent(new Event('pb-trial-change'));" + (online ? "window.dispatchEvent(new Event('\(eventName)'));" : "")
            wv.evaluateJavaScript("try{window.__pbIosOnline=\(flag);\(authJs)\(evJs)}catch(e){}", completionHandler: nil)
        }
    }

    @objc private func handleAppDidBecomeActive() {
        navRetryCount = 0
        if presentedViewController == nil {
            isLanQrOpen = false
            isSpinArmOpen = false
            isGuestBridgeOpen = false
        }
        if boothLoadedOnce && !AppLicence.shared.status().ok {
            bootWithLicence()
            return
        }
        pushCachedBridgeState()
        pushAuthAndSyncEvent(eventName: "pb-app-resume")
        verifyWebViewAliveOnResume()
    }

    private func verifyWebViewAliveOnResume() {
        guard gateContainer == nil, boothLoadedOnce, let wv = webView else { return }
        if pendingReloadOnActive {
            pendingReloadOnActive = false
            IccCameraHelper.shared.ensureListening(forceRestart: true)
            LocalShareServer.shared.ensureListening(forceRestart: false)
            PBRunInfo.willReload("reload after returning to the app")
            loadBooth()
            return
        }
        if wv.isLoading {
            if let started = loadStartedAt, Date().timeIntervalSince(started) > 8.0 {
                wv.stopLoading()
                IccCameraHelper.shared.ensureListening(forceRestart: true)
                LocalShareServer.shared.ensureListening(forceRestart: false)
                PBRunInfo.willReload("page still loading after 8 s (app resumed)")
                loadBooth()
            }
            return
        }
        if wv.url == nil {
            IccCameraHelper.shared.ensureListening(forceRestart: true)
            LocalShareServer.shared.ensureListening(forceRestart: false)
            PBRunInfo.willReload("no page on screen (app resumed)")
            loadBooth()
            return
        }
        guard presentedViewController == nil else { return }
        livenessCheckId &+= 1
        let checkId = livenessCheckId
        var answered = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 4.0) { [weak self] in
            guard let self = self, !answered, self.livenessCheckId == checkId else { return }
            guard self.gateContainer == nil, self.presentedViewController == nil, UIApplication.shared.applicationState == .active, self.webView?.isLoading == false else { return }
            IccCameraHelper.shared.ensureListening(forceRestart: true)
            LocalShareServer.shared.ensureListening(forceRestart: false)
            PBRunInfo.willReload("page did not answer (resume check)")
            self.loadBooth()
        }
        wv.evaluateJavaScript("document.readyState === 'complete' ? (!window.__PB || (window.__pbMainBooted === true && window.__pbStartBound === true) ? 'ok' : 'broken') : 'loading'") { [weak self] val, err in
            answered = true
            guard let self = self, self.livenessCheckId == checkId else { return }
            let state = val as? String
            if err != nil || state == nil || state == "broken" {
                guard self.gateContainer == nil, self.presentedViewController == nil, UIApplication.shared.applicationState == .active, self.webView?.isLoading == false else { return }
                if state == "broken" && self.loadedViaOta {
                    self.clearOtaCache()
                }
                IccCameraHelper.shared.ensureListening(forceRestart: true)
                LocalShareServer.shared.ensureListening(forceRestart: false)
                PBRunInfo.willReload("booth script not ready (resume check)")
                self.loadBooth()
            }
        }
    }

    private func requestMediaPermissionsAndBoot() {
        let askAudioThenBoot = { [weak self] in
            guard let self = self else { return }
            if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
                AVCaptureDevice.requestAccess(for: .audio) { [weak self] _ in
                    DispatchQueue.main.async {
                        self?.bootWithLicence()
                    }
                }
            } else {
                self.bootWithLicence()
            }
        }
        if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
            AVCaptureDevice.requestAccess(for: .video) { _ in
                DispatchQueue.main.async {
                    askAudioThenBoot()
                }
            }
        } else {
            askAudioThenBoot()
        }
    }

    // MARK: - WebView Setup & JS Bridges

    private func setupWebView() {
        let config = WKWebViewConfiguration()
        let userContent = WKUserContentController()

        userContent.add(self, name: "pbVoiceSpeak")
        userContent.add(self, name: "pbVoiceStop")
        userContent.add(self, name: "pbGuestViewSet")
        userContent.add(self, name: "pbBoothMode")
        userContent.add(self, name: "pbPrintWebView")
        userContent.add(self, name: "pbUpdateCheck")
        userContent.add(self, name: "pbUpdateStart")
        userContent.add(self, name: "pbPickAirPrint")
        userContent.add(self, name: "pbAdoptAirPrint")
        userContent.add(self, name: "pbClearAirPrint")
        userContent.add(self, name: "pbPrintAirPrint")
        userContent.add(self, name: "pbPrintRawTcp")
        userContent.add(self, name: "pbPrintIpp")
        userContent.add(self, name: "pbPrintEscpr")
        userContent.add(self, name: "pbCheckPrinter")
        userContent.add(self, name: "pbBt")
        userContent.add(self, name: "pbSave")
        userContent.add(self, name: "pbShare")
        userContent.add(self, name: "pbCam")
        userContent.add(self, name: "pbSpinArm")
        userContent.add(self, name: "pbLanHttp")
        userContent.add(self, name: "pbScanQr")
        userContent.add(self, name: "pbJoinWifi")
        userContent.add(self, name: "pbReloadBooth")
        userContent.add(self, name: "pbGuestBridge")
        userContent.add(self, name: "pbOrientation")

        let bridgeJs = """
        (function(){
          if (window.__pbIosBridgeReady) return;
          window.__pbIosBridgeReady = true;

          // Saving a photo sends the whole picture to the app. The blocking calls below froze the iPad until the file was
          // written, so the page uses these asynchronous ones (the app writes the file in the background and answers later).
          var savePend = {}, saveSeq = 0;
          function callSave(op, a, b) {
            return new Promise(function(resolve) {
              var id = ++saveSeq;
              // The app writes one file at a time, so this wait includes the saves ahead of it. A flat 30 s ran out behind a
              // big GIF or video: the page then reported a failed save and sent the photo again. 30 s, plus 2 s per MB, plus
              // 15 s per save still waiting, at most 3 minutes.
              var mb = ((a ? a.length : 0) + (b ? b.length : 0)) / 1048576;
              var ahead = Object.keys(savePend).length;
              var limit = Math.min(180000, 30000 + Math.round(mb * 2000) + ahead * 15000);
              var timer = setTimeout(function() {
                if (savePend[id]) {
                  delete savePend[id];
                  resolve('{"ok":false,"error":"Save timed out."}');
                }
              }, limit);
              savePend[id] = function(json) { clearTimeout(timer); resolve(json); };
              try {
                window.webkit.messageHandlers.pbSave.postMessage({ id: id, op: op, a: a, b: b });
              } catch (e) {
                clearTimeout(timer);
                delete savePend[id];
                var res = op === 'drive'
                  ? prompt('__PBLocal_drive_sync__', a)
                  : prompt('__PBLocal_saveImage_sync__', JSON.stringify({ fileName: a, base64: b }));
                resolve(res || '{}');
              }
            });
          }
          window.__pbSaveResolve = function(id, json) { var f = savePend[id]; if (f) { delete savePend[id]; f(json); } };

          // AirDrop for guests (ui/airdrop.js): items = [{ file: "slug/name" | b64: "...", name }]. Answers {"ok":true,"sent":true|false}
          // when the panel is closed.
          var sharePend = {}, shareSeq = 0;
          window.__pbShareResolve = function(id, json) { var f = sharePend[id]; if (f) { delete sharePend[id]; f(json); } };
          window.__PBShare = {
            share: function(items) {
              return new Promise(function(resolve) {
                var id = ++shareSeq;
                sharePend[id] = resolve;
                window.webkit.messageHandlers.pbShare.postMessage({ id: id, op: 'share', items: items });
              });
            },
            close: function() { window.webkit.messageHandlers.pbShare.postMessage({ id: 0, op: 'close' }); }
          };

          window.__PBLocal = {
            driveAsync: function(body) { return callSave('drive', String(body || '{}'), ''); },
            saveImageAsync: function(fileName, base64) { return callSave('saveImage', String(fileName || ''), String(base64 || '')); },
            drive: function(body) {
              var res = prompt('__PBLocal_drive_sync__', String(body || '{}'));
              return res || '{}';
            },
            lanBase: function() {
              if (typeof window.__pbIosLanBase === 'string') return window.__pbIosLanBase;
              var res = prompt('__PBLocal_lanBase_sync__', '') || '';
              window.__pbIosLanBase = res;
              return res;
            },
            localBase: function() {
              if (typeof window.__pbIosLocalBase === 'string') return window.__pbIosLocalBase;
              var res = prompt('__PBLocal_localBase_sync__', '') || '';
              window.__pbIosLocalBase = res;
              return res;
            },
            roveInfo: function() { return prompt('__PBLocal_roveInfo_sync__', '') || ''; },
            roveScan: function() { return prompt('__PBLocal_roveScan_sync__', '') || '[]'; },
            roveTake: function(name) { return prompt('__PBLocal_roveTake_sync__', String(name || '')) || ''; },
            photosPath: function() { return '\(PBLocal.shared.photosPath())'; },
            saveImage: function(fileName, base64) {
              var payload = JSON.stringify({ fileName: String(fileName || ''), base64: String(base64 || '') });
              var res = prompt('__PBLocal_saveImage_sync__', payload);
              return res || '{"ok":false}';
            },
            deletePhotos: function(slug, namesJson) {
              var files = []; try { files = JSON.parse(String(namesJson || '[]')); } catch (e) {}
              return prompt('__PBLocal_deletePhotos_sync__', JSON.stringify({ slug: String(slug || ''), files: files })) || '{}';
            },
            guestViewSet: function(mode) {
              try { window.webkit.messageHandlers.pbGuestViewSet.postMessage(String(mode || 'all')); } catch (e) {}
            },
            setBoothMode: function(mode) {
              window.webkit.messageHandlers.pbBoothMode.postMessage(String(mode || 'offline'));
            },
            openSpinArm: function(opts) {
              try { window.webkit.messageHandlers.pbSpinArm.postMessage(opts || {}); } catch (e) {}
            },
            setOrientation: function(mode) {
              try { window.webkit.messageHandlers.pbOrientation.postMessage(String(mode || 'auto')); } catch (e) {}
              return String(mode || 'auto');
            },
            reloadBooth: function(clearOta) {
              try { window.webkit.messageHandlers.pbReloadBooth.postMessage({ clearOta: !!clearOta }); } catch (e) {}
            },
            isOnline: function() {
              if (typeof window.__pbIosOnline === 'boolean') return window.__pbIosOnline;
              var v = (prompt('__PBLocal_isOnline_sync__', '') === '1');
              window.__pbIosOnline = v;
              return v;
            },
            isCellular: function() {
              return window.__pbIosCellular === true;
            }
          };

          window.__PBVoice = {
            voices: function(lang) {
              var k = /^(fil|tl)/i.test(String(lang || 'en')) ? 'fil' : 'en';
              if (window.__pbIosVoices && typeof window.__pbIosVoices[k] === 'string') return window.__pbIosVoices[k];
              var res = prompt('__PBVoice_voices_sync__', String(lang || 'en')) || '[]';
              window.__pbIosVoices = window.__pbIosVoices || {};
              window.__pbIosVoices[k] = res;
              return res;
            },
            speak: function(text, voiceName, volume) {
              try {
                window.webkit.messageHandlers.pbVoiceSpeak.postMessage({
                  text: String(text || ''),
                  voice: String(voiceName || ''),
                  volume: (typeof volume === 'number') ? volume : 1.0,
                  rate: 1.0,
                  pitch: 1.0
                });
                return true;
              } catch (e) { return false; }
            },
            speakStyled: function(text, voiceName, volume, rate, pitch) {
              try {
                window.webkit.messageHandlers.pbVoiceSpeak.postMessage({
                  text: String(text || ''),
                  voice: String(voiceName || ''),
                  volume: (typeof volume === 'number') ? volume : 1.0,
                  rate: (typeof rate === 'number' && isFinite(rate)) ? rate : 1.0,
                  pitch: (typeof pitch === 'number' && isFinite(pitch)) ? pitch : 1.0
                });
                return true;
              } catch (e) { return false; }
            },
            stop: function() {
              try { window.webkit.messageHandlers.pbVoiceStop.postMessage({}); } catch (e) {}
            }
          };

          window.__PBPrint = {
            print: function(jobName, widthMm, heightMm, pagesJson) {
              try {
                window.webkit.messageHandlers.pbPrintAirPrint.postMessage({
                  jobName: String(jobName || 'Photobooth'),
                  widthMm: Number(widthMm) || 101.6,
                  heightMm: Number(heightMm) || 152.4,
                  pagesJson: String(pagesJson || '[]')
                });
                return '{"ok":true}';
              } catch (e) {
                var payload = JSON.stringify({
                  jobName: String(jobName || 'Photobooth'),
                  widthMm: Number(widthMm) || 101.6,
                  heightMm: Number(heightMm) || 152.4,
                  pagesJson: String(pagesJson || '[]')
                });
                var res = prompt('__PBPrint_sync__', payload);
                return res || '{"ok":false,"error":"Print failed"}';
              }
            },
            pickAirPrint: function() {
              try { window.webkit.messageHandlers.pbPickAirPrint.postMessage({}); } catch (e) {}
            },
            clearAirPrint: function() {
              try { window.webkit.messageHandlers.pbClearAirPrint.postMessage({}); } catch (e) {}
            },
            adoptAirPrint: function(ip, name) {
              try { window.webkit.messageHandlers.pbAdoptAirPrint.postMessage({ ip: String(ip || ''), name: String(name || '') }); return true; } catch (e) { return false; }
            },
            savedAirPrint: function() {
              if (typeof window.__pbIosAirPrint === 'string') return window.__pbIosAirPrint;
              var res = prompt('__PBPrint_saved_sync__', '') || '{}';
              window.__pbIosAirPrint = res;
              return res;
            }
          };

          window.__PBNet = {
            list: function() {
              if (typeof window.__pbIosNetList === 'string') return window.__pbIosNetList;
              var res = prompt('__PBNet_list_sync__', '') || '{"printers":[],"scanning":false}';
              window.__pbIosNetList = res;
              return res;
            },
            supportsScan: function() { return true; },
            scan: function() {
              delete window.__pbIosNetList;
              var res = prompt('__PBNet_scan_sync__', '');
              delete window.__pbIosNetList;
              return res || 'ok';
            },
            addByIp: function(ip) {
              var res = prompt('__PBNet_addByIp_sync__', String(ip || ''));
              delete window.__pbIosNetList;
              return res || 'Invalid IP';
            },
            forgetIp: function(ip) {
              try { prompt('__PBNet_forget_sync__', String(ip || '')); } catch (e) {}
              delete window.__pbIosNetList;
            },
            // Shares the exact Epson job file the iPad last sent (support / print-quality checks).
            shareLastJob: function() {
              try { return prompt('__PBNet_shareLastJob_sync__', '') || '{"ok":false}'; } catch (e) { return '{"ok":false}'; }
            },
            printRaw: function(jobId, ip, b64) {
              try {
                window.webkit.messageHandlers.pbPrintRawTcp.postMessage({
                  job: String(jobId || ''),
                  ip: String(ip || ''),
                  b64: String(b64 || ''),
                  paced: false
                });
              } catch (e) {}
            },
            printRawPaced: function(jobId, ip, b64) {
              try {
                window.webkit.messageHandlers.pbPrintRawTcp.postMessage({
                  job: String(jobId || ''),
                  ip: String(ip || ''),
                  b64: String(b64 || ''),
                  paced: true
                });
              } catch (e) {}
            },
            // Epson L-series ESC/P-R (LPD :515 / Raw :9100), including L8050 Wi-Fi Direct (192.168.223.1).
            supportsL8050HiRes: function() { return true; },
            // L8050 4x6 sent the way Epson's own driver lays the job out; {"escprStyle":"rgb"} goes back to the plain RGB job.
            supportsEscprDriverJob: function() { return true; },
            // The same driver-style job for the L8050's other sheets (3.5x5, 5x7, 4x7, postcard, 8x10, A4, Letter, A5 with margins).
            // Apps without this still send those the plain RGB job, which left the printer busy with nothing printed over Wi-Fi.
            supportsEscprDriverSizes: function() { return true; },
            printEscpr: function(jobId, ip, widthMm, heightMm, copies, pagesJson, optionsJson) {
              try {
                window.webkit.messageHandlers.pbPrintEscpr.postMessage({
                  job: String(jobId || ''),
                  ip: String(ip || ''),
                  widthMm: Number(widthMm) || 0,
                  heightMm: Number(heightMm) || 0,
                  copies: Number(copies) || 1,
                  pagesJson: String(pagesJson || '[]'),
                  optionsJson: String(optionsJson || '{}')
                });
              } catch (e) {}
            },
            printIpp: function(jobId, ip, widthMm, heightMm, copies, pagesJson, optionsJson) {
              try {
                window.webkit.messageHandlers.pbPrintIpp.postMessage({
                  job: String(jobId || ''),
                  ip: String(ip || ''),
                  widthMm: Number(widthMm) || 0,
                  heightMm: Number(heightMm) || 0,
                  copies: Number(copies) || 1,
                  pagesJson: String(pagesJson || '[]'),
                  optionsJson: String(optionsJson || '{}')
                });
              } catch (e) {}
            },
            checkPrinter: function(ip) {
              return new Promise(function(resolve) {
                window.__pbChkSeq = (window.__pbChkSeq || 0) + 1;
                var id = window.__pbChkSeq;
                window.__pbChkPend = window.__pbChkPend || {};
                var t = setTimeout(function() {
                  if (window.__pbChkPend[id]) { delete window.__pbChkPend[id]; resolve({ ok: false, error: 'Check timed out.' }); }
                }, 12000);
                window.__pbChkPend[id] = function(obj) { clearTimeout(t); resolve(obj || { ok: false }); };
                try { window.webkit.messageHandlers.pbCheckPrinter.postMessage({ id: id, ip: String(ip || '') }); }
                catch (e) { clearTimeout(t); delete window.__pbChkPend[id]; resolve({ ok: false, error: 'Check unavailable.' }); }
              });
            }
          };
          window.__pbCheckPrinterResolve = function(id, obj) {
            if (window.__pbChkPend && window.__pbChkPend[id]) {
              var fn = window.__pbChkPend[id]; delete window.__pbChkPend[id]; fn(obj);
            }
          };

          window.print = function() {
            try { window.webkit.messageHandlers.pbPrintWebView.postMessage({}); } catch (e) {}
          };

          window.__PBUpdate = {
            version: function() { return window.__pbIosAppVer || '1.1.34'; },
            check: function() {
              try { window.webkit.messageHandlers.pbUpdateCheck.postMessage({}); } catch (e) {}
            },
            start: function() {
              try { window.webkit.messageHandlers.pbUpdateStart.postMessage({}); } catch (e) {}
            }
          };

          // Bluetooth receipt printers (Bluetooth LE only on an iPad). Same calls as the Android app's __BTBridge,
          // but every call is an asynchronous message to the app, so the camera picture never waits for the printer.
          (function() {
            var pend = {}, seq = 0;
            var st = \(BtPrinterBridge.shared.initialStateJson());
            function post(op, args, id) {
              try { window.webkit.messageHandlers.pbBt.postMessage({ id: id || 0, op: op, args: args || {} }); return true; } catch (e) { return false; }
            }
            function call(op, args) {
              return new Promise(function(resolve) {
                var id = ++seq;
                pend[id] = resolve;
                if (!post(op, args, id)) { delete pend[id]; resolve(JSON.stringify({ ok: false, error: 'Bluetooth is not available here.' })); }
              });
            }
            window.__pbBtResolve = function(id, json) { var f = pend[id]; if (f) { delete pend[id]; f(json); } };
            window.__pbBtState = function(s) { if (s) st = s; };
            window.__BTBridge = {
              isAvailable: function() { return true; },
              isEnabled: function() { return st.on !== false; },
              openBluetoothSettings: function() { post('settings'); return true; },
              listDevices: function() { return '[]'; },
              connect: function() { return call('connect'); },
              connectSaved: function() {
                if (!st.saved || !st.saved.address) return JSON.stringify({ ok: false, none: true });
                if (st.connected) return JSON.stringify({ ok: true, connected: true, name: st.name || '', address: st.saved.address, proto: st.proto || '', service: st.service || '' });
                post('connectSaved');
                return JSON.stringify({ ok: true, started: true });
              },
              savedPrinter: function() { var s = st.saved || {}; return JSON.stringify({ address: s.address || '', name: s.name || '', connected: !!st.connected }); },
              isConnected: function() { return !!st.connected; },
              getConnectedDeviceName: function() { return st.connected ? (st.name || '') : null; },
              write: function(b64) { return call('write', { b64: String(b64 || '') }); },
              writePaced: function(b64, chunk, delay) { return call('writePaced', { b64: String(b64 || ''), chunk: Number(chunk) || 100, delay: Number(delay) || 0 }); },
              release: function() { st.connected = false; post('release'); return JSON.stringify({ ok: true }); },
              disconnect: function() { st.connected = false; post('disconnect'); return JSON.stringify({ ok: true }); }
            };
          })();

          // Native AVFoundation camera (zero-lag AVCaptureVideoPreviewLayer + AVCapturePhotoOutput behind WKWebView)
          (function() {
            var camPend = {}, camSeq = 0;
            function callCam(op, args) {
              return new Promise(function(resolve) {
                var id = ++camSeq;
                var ms = (op === 'stopVideo') ? 25000 : 15000;
                var timer = setTimeout(function() {
                  if (camPend[id]) {
                    delete camPend[id];
                    resolve({ ok: false, name: 'TimeoutError', error: 'Camera did not respond in time.' });
                  }
                }, ms);
                camPend[id] = function(obj) { clearTimeout(timer); resolve(obj || { ok: false }); };
                try {
                  window.webkit.messageHandlers.pbCam.postMessage({ id: id, op: op, args: args || {} });
                } catch (e) {
                  clearTimeout(timer);
                  delete camPend[id];
                  resolve({ ok: false, error: 'Camera bridge unavailable' });
                }
              });
            }
            window.__pbCamResolve = function(id, obj) {
              var f = camPend[id];
              if (f) { delete camPend[id]; f(obj || { ok: false }); }
            };
            window.__PBCam = {
              list: function() { return callCam('list'); },
              open: function(deviceId, preset) { return callCam('open', { deviceId: String(deviceId || ''), preset: String(preset || 'auto') }); },
              stop: function() { return callCam('stop'); },
              capture: function() { return callCam('capture'); },
              prepareAudio: function() { return callCam('prepareAudio'); },
              releaseAudio: function() { return callCam('releaseAudio'); },
              videoFrame: true,      // startVideo takes `frame` (PNG, base64): put in the video by the recorder
              startVideo: function(opts) { return callCam('startVideo', opts || {}); },
              stopVideo: function() { return callCam('stopVideo'); },
              layout: function(opts) {
                try { window.webkit.messageHandlers.pbCam.postMessage({ id: 0, op: 'layout', args: opts || {} }); } catch (e) {}
              },
              setFilter: function(filterKey, softSkin) {
                try { window.webkit.messageHandlers.pbCam.postMessage({ id: 0, op: 'filter', args: { filter: String(filterKey || 'none'), softSkin: !!softSkin } }); } catch (e) {}
              },
              setCustomLut: function(opts) {
                try { window.webkit.messageHandlers.pbCam.postMessage({ id: 0, op: 'customLut', args: opts || {} }); } catch (e) {}
              }
            };
          })();

          // Wi-Fi-only native HTTP bridge for Offline Laptop Print Station (allowsCellularAccess = false, zero CORS preflight).
          (function() {
            var lanPend = {}, lanSeq = 0;
            window.__pbLanHttpResolve = function(id, obj) {
              var f = lanPend[id];
              if (f) { delete lanPend[id]; f(obj || { ok: false, status: 0, text: '', error: 'No response' }); }
            };
            window.__PBLanHttp = {
              request: function(opts) {
                return new Promise(function(resolve) {
                  var o = opts || {};
                  var id = ++lanSeq;
                  var tMs = Math.max(300, Math.min(60000, Number(o.timeoutMs) || 8000));
                  var timer = setTimeout(function() {
                    if (lanPend[id]) {
                      delete lanPend[id];
                      resolve({ ok: false, status: 0, text: '', timeout: true, error: 'Timed out' });
                    }
                  }, tMs + 4000);
                  lanPend[id] = function(res) { clearTimeout(timer); resolve(res); };
                  try {
                    window.webkit.messageHandlers.pbLanHttp.postMessage({
                      id: id,
                      url: String(o.url || ''),
                      method: String(o.method || 'GET'),
                      headers: (o.headers && typeof o.headers === 'object') ? o.headers : {},
                      body: (typeof o.body === 'string') ? o.body : '',
                      timeoutMs: tMs
                    });
                  } catch (e) {
                    clearTimeout(timer);
                    delete lanPend[id];
                    resolve({ ok: false, status: 0, text: '', error: 'Bridge unavailable' });
                  }
                });
              }
            };

            var qrPend = {}, qrSeq = 0;
            window.__pbScanQrResolve = function(id, obj) {
              var f = qrPend[id];
              if (f) { delete qrPend[id]; f(obj || { ok: false, cancelled: true }); }
            };
            window.__PBLanScanQr = function(promptText) {
              return new Promise(function(resolve) {
                var id = ++qrSeq;
                qrPend[id] = resolve;
                try {
                  window.webkit.messageHandlers.pbScanQr.postMessage({
                    id: id,
                    prompt: String(promptText || 'Point camera at Laptop Print Station QR')
                  });
                } catch (e) {
                  delete qrPend[id];
                  resolve({ ok: false, error: 'QR scanner unavailable' });
                }
              });
            };

            var wifiPend = {}, wifiSeq = 0;
            window.__pbJoinWifiResolve = function(id, obj) {
              var f = wifiPend[id];
              if (f) { delete wifiPend[id]; f(obj || { ok: false, error: 'Wi-Fi join failed' }); }
            };
            window.__PBJoinWifi = function(ssid, pass) {
              return new Promise(function(resolve) {
                var id = ++wifiSeq;
                var timer = setTimeout(function() {
                  if (wifiPend[id]) {
                    delete wifiPend[id];
                    resolve({ ok: false, timeout: true, fallbackSettings: true, error: 'Timed out waiting for Wi-Fi switch.' });
                  }
                }, 22000);
                wifiPend[id] = function(res) { clearTimeout(timer); resolve(res); };
                try {
                  window.webkit.messageHandlers.pbJoinWifi.postMessage({
                    id: id,
                    ssid: String(ssid || ''),
                    pass: String(pass || '')
                  });
                } catch (e) {
                  clearTimeout(timer);
                  delete wifiPend[id];
                  resolve({ ok: false, fallbackSettings: true, error: 'Wi-Fi auto-join unavailable.' });
                }
              });
            };
          })();

          try {
            Object.defineProperty(Navigator.prototype, 'onLine', {
              get: function() { return window.__PBLocal ? window.__PBLocal.isOnline() : true; },
              configurable: true
            });
          } catch (e) {}
        })();
        """

        let script = WKUserScript(source: bridgeJs, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        userContent.addUserScript(script)
        #if PB_USB_PRINTER      // only in the separate USB printer build (ios/usbprinter/README.md)
        userContent.add(self, name: DnpUsbPrinter.message)
        userContent.addUserScript(WKUserScript(source: DnpUsbPrinter.pageScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        DnpUsbPrinter.shared.start { [weak self] in self?.pushNetPrintersState() }
        #endif
        config.userContentController = userContent
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = false
        config.allowsAirPlayForMediaPlayback = false
        config.mediaTypesRequiringUserActionForPlayback = []

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.customUserAgent = (webView.value(forKey: "userAgent") as? String ?? "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)") + " PB4uIOS/\(AppLicence.shared.appVersion())"
        webView.navigationDelegate = self
        webView.uiDelegate = self
        BtPrinterBridge.shared.evaluate = { [weak self] js in self?.webView?.evaluateJavaScript(js, completionHandler: nil) }
        BtPrinterBridge.shared.presenter = { [weak self] in self?.presentedViewController ?? self }
        // The setup pages (Design, Layout, Text...) are taller than the screen and scroll as a normal web page, so scrolling
        // must stay on. Only the rubber-band bounce is off, and taps are not held back waiting for a possible scroll.
        webView.scrollView.isScrollEnabled = true
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false
        webView.scrollView.alwaysBounceHorizontal = false
        webView.scrollView.delaysContentTouches = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        NativeCameraBridge.shared.hostContainerView = view
        NativeCameraBridge.shared.onDeviceEvent = { [weak self] kind, devId, label, isExternal in
            guard let self = self, let wv = self.webView else { return }
            let obj: [String: Any] = [
                "type": kind,
                "id": devId,
                "label": label,
                "isExternal": isExternal
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
                  let json = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async {
                wv.evaluateJavaScript("window.__pbCamEvent&&window.__pbCamEvent(\(json));", completionHandler: nil)
            }
        }
        view.addSubview(NativeCameraBridge.shared.previewView)
        view.addSubview(webView)

        setupBackToBoothButton()
    }

    private func setupBackToBoothButton() {
        let btn = UIButton(type: .system)
        btn.setTitle("← Back to Booth", for: .normal)
        btn.titleLabel?.font = UIFont.systemFont(ofSize: 14, weight: .bold)
        btn.backgroundColor = UIColor(red: 0.11, green: 0.10, blue: 0.12, alpha: 0.9)
        btn.setTitleColor(.white, for: .normal)
        btn.layer.cornerRadius = 18
        btn.contentEdgeInsets = UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16)
        btn.translatesAutoresizingMaskIntoConstraints = false
        btn.isHidden = true
        btn.addTarget(self, action: #selector(didTapBackToBooth), for: .touchUpInside)
        view.addSubview(btn)

        NSLayoutConstraint.activate([
            btn.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            btn.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 14)
        ])
        self.backToBoothBtn = btn
    }

    @objc private func didTapBackToBooth() {
        backToBoothBtn?.isHidden = true
        webView.scrollView.isScrollEnabled = true
        PBRunInfo.willReload("Back to Booth button")
        loadBooth()
    }

    // MARK: - Licence & Booth Loading

    private func bootWithLicence() {
        let st = AppLicence.shared.status()
        if st.ok {
            activePayload = st.payload
            if boothLoadedOnce { PBRunInfo.willReload("licence checked again") }
            loadBooth()
        } else {
            activePayload = nil
            showActivationScreen(st: st)
        }
    }

    private func jsonStr(_ v: String) -> String {
        let escaped = v
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "'", with: "\\'")
            .replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: "\r", with: "")
        return "'\(escaped)'"
    }

    private func buildPbConfigScript() -> String {
        let p = activePayload ?? [:]
        let feat = p["feat"] as? [String: Any] ?? [:]
        let printObj = feat["print"] as? [String: Any] ?? [:]
        let printEnabled = (printObj["enabled"] as? NSNumber)?.boolValue ?? true
        let sizesRaw = (printObj["sizes"] as? [String]) ?? ["4x6", "2x6", "selphy_postcard", "a4", "receipt80", "receipt58"]
        let sizesJs = sizesRaw.map { jsonStr($0) }.joined(separator: ",")

        let gifOpt = (feat["gifOpt"] as? NSNumber)?.boolValue ?? true
        let retakeOpt = (feat["retakeOpt"] as? NSNumber)?.boolValue ?? true
        let lockOpt = (feat["lockOpt"] as? NSNumber)?.boolValue ?? true
        let typesOpt = (feat["typesOpt"] as? NSNumber)?.boolValue ?? false
        let arrangePrintOpt = (feat["arrangePrintOpt"] as? NSNumber)?.boolValue ?? false
        let debugOpt = (feat["debugOpt"] as? NSNumber)?.boolValue ?? false
        let payOpt = (feat["vouchers"] as? NSNumber)?.boolValue ?? false
        let traditional = (feat["traditional"] as? NSNumber)?.boolValue ?? true
        let orientation = (feat["orientation"] as? String) ?? "either"

        let extrasJs = buildExtrasJsObject(from: feat)

        let expMs = (p["exp"] as? NSNumber)?.int64Value ?? 253402300799000
        let lifetime = (p["lifetime"] as? NSNumber)?.boolValue ?? false
        let deviceNo = (feat["deviceNo"] as? NSNumber)?.intValue ?? 1
        let multiDevice = (feat["multiDevice"] as? NSNumber)?.boolValue ?? false
        let isTrial = (feat["trial"] as? NSNumber)?.boolValue ?? false
        let isSelfTrial = ((feat["selfTrial"] as? NSNumber)?.boolValue ?? false) && !lifetime
        let trialContactUrl = (feat["trialContactUrl"] as? String)?.isEmpty == false ? (feat["trialContactUrl"] as! String) : AppLicence.fbPageUrl
        let renterName = (p["renter"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let watermark = isTrial && ((feat["watermark"] as? NSNumber)?.boolValue ?? true)
        let folderKey = (feat["folderKey"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let folderPrefix = (feat["folderPrefix"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

        let licStr = AppLicence.shared.currentLicenceString() ?? ""
        let midStr = AppLicence.shared.machineId()

        return """
        <script>
        window.__PB=window.__PB||{};
        window.__PB.desktop={v:\(jsonStr(AppLicence.shared.appVersion())),os:'ios',appMode:\(jsonStr(AppLicence.shared.licensedBoothMode())),online:\(AppLicence.shared.boothOnline() ? "true" : "false")};
        window.__PB.appAuth={licence:\(jsonStr(licStr)),mid:\(jsonStr(midStr))};
        window.__PB.ios=true;
        window.__PB.iosLowRam=\(isLowRamDevice ? "true" : "false");
        window.__PB.iosRun=\(PBRunInfo.json());
        window.__PB.offline=true;
        window.__PB.type='rental';
        window.__PB.gifOpt=\(gifOpt ? "true" : "false");
        window.__PB.extras={\(extrasJs)};
        window.__PB.retakeOpt=\(retakeOpt ? "true" : "false");
        window.__PB.lockOpt=\(lockOpt ? "true" : "false");
        window.__PB.typesOpt=\(typesOpt ? "true" : "false");
        window.__PB.arrangePrintOpt=\(arrangePrintOpt ? "true" : "false");
        window.__PB.debugOpt=\(debugOpt ? "true" : "false");
        window.__PB.payOpt=\(payOpt ? "true" : "false");
        window.__PB.traditional=\(traditional ? "true" : "false");
        window.__PB.orientation=\(jsonStr(orientation));
        window.__PB.folderKey=\(jsonStr(folderKey));
        window.__PB.folderPrefix=\(jsonStr(folderPrefix));
        window.__PB.lockFolder=false;
        window.__PB.lifetime=\(lifetime ? "true" : "false");
        window.__PB.deviceNo=\(deviceNo);
        window.__PB.multiDevice=\(multiDevice ? "true" : "false");
        window.__PB.watermark=\(watermark ? "true" : "false");
        window.__PB.selfTrial=\(isSelfTrial ? "true" : "false");
        window.__PB.trialExp=\(expMs);
        window.__PB.trialName=\(jsonStr(renterName));
        window.__PB.trialContactUrl=\(jsonStr(trialContactUrl));
        window.__PB.exp=\(expMs);
        window.__pbIosOnline=\(PBLocal.shared.isOnline() ? "true" : "false");
        window.__pbIosLanBase=\(jsStringLiteral(PBLocal.shared.lanBase()));
        window.__pbIosLocalBase=\(jsStringLiteral(PBLocal.shared.localBase()));
        window.__pbIosAirPrint=\(jsStringLiteral(savedAirPrintJson()));
        window.__pbIosNetList=\(jsStringLiteral(tcpPrintersListJson()));
        window.__pbIosAppVer=\(jsonStr(AppLicence.shared.appVersion()));
        window.__PB.print={enabled:\(printEnabled ? "true" : "false"),sizes:[\(sizesJs)]};
        </script>
        """
    }

    // Application Support, not Documents: the Files app shows Documents (PBLocal.internalRoot), and this file is the booth
    // itself, loaded without a hash check, so it must not be editable there.
    private var otaFileUrl: URL {
        PBLocal.internalRoot.appendingPathComponent("booth-ota.html")
    }

    private func sha256Prefix16(_ data: Data) -> String {
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined().prefix(16).lowercased()
    }

    private func readBundleBooth() -> (raw: String, hash: String)? {
        guard let htmlPath = Bundle.main.path(forResource: "booth", ofType: "html"),
              let raw = try? String(contentsOfFile: htmlPath, encoding: .utf8),
              let data = raw.data(using: .utf8) else {
            return nil
        }
        return (raw, sha256Prefix16(data))
    }

    private func activeBoothSource() -> (raw: String, hash: String, bundleHash: String, isOta: Bool)? {
        guard let bundled = readBundleBooth() else { return nil }
        let defaults = UserDefaults.standard
        let savedBundledHash = defaults.string(forKey: otaBundledHashKey) ?? ""
        if savedBundledHash == bundled.hash,
           let otaData = try? Data(contentsOf: otaFileUrl),
           let otaRaw = String(data: otaData, encoding: .utf8),
           otaRaw.contains("</body>"),
           otaRaw.contains("window.__PB") {
            return (otaRaw, sha256Prefix16(otaData), bundled.hash, true)
        }
        clearOtaCache()
        return (bundled.raw, bundled.hash, bundled.hash, false)
    }

    private func clearOtaCache() {
        let defaults = UserDefaults.standard
        if FileManager.default.fileExists(atPath: otaFileUrl.path) {
            try? FileManager.default.removeItem(at: otaFileUrl)
        }
        defaults.removeObject(forKey: otaHashKey)
        defaults.removeObject(forKey: otaBundledHashKey)
    }

    private func hideNativeReloadFallback() {
        nativeFallbackBanner?.removeFromSuperview()
        nativeFallbackBanner = nil
    }

    private func showNativeReloadFallback() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.gateContainer == nil else { return }
            self.hideNativeReloadFallback()
            let btn = UIButton(type: .system)
            btn.setTitle("Booth didn't finish opening — Tap to Reload", for: .normal)
            btn.setTitleColor(.white, for: .normal)
            btn.titleLabel?.font = UIFont.systemFont(ofSize: 18, weight: .bold)
            btn.titleLabel?.numberOfLines = 2
            btn.titleLabel?.textAlignment = .center
            btn.backgroundColor = UIColor(red: 0.788, green: 0.239, blue: 0.153, alpha: 0.96)
            btn.layer.cornerRadius = 18
            btn.contentEdgeInsets = UIEdgeInsets(top: 18, left: 26, bottom: 18, right: 26)
            btn.translatesAutoresizingMaskIntoConstraints = false
            btn.addTarget(self, action: #selector(self.nativeFallbackReloadTapped), for: .touchUpInside)
            self.view.addSubview(btn)
            NSLayoutConstraint.activate([
                btn.centerXAnchor.constraint(equalTo: self.view.centerXAnchor),
                btn.centerYAnchor.constraint(equalTo: self.view.centerYAnchor),
                btn.widthAnchor.constraint(lessThanOrEqualTo: self.view.widthAnchor, constant: -48)
            ])
            self.nativeFallbackBanner = btn
        }
    }

    @objc private func nativeFallbackReloadTapped() {
        hideNativeReloadFallback()
        navRetryCount = 0
        bootRecoveryAttempts = 0
        if loadedViaOta { clearOtaCache() }
        IccCameraHelper.shared.ensureListening(forceRestart: true)
        LocalShareServer.shared.ensureListening(forceRestart: false)
        PBRunInfo.willReload("Tap to Reload button")
        loadBooth()
    }

    private func loadBooth() {
        navRetryWorkItem?.cancel()
        navRetryWorkItem = nil
        loadWatchdogWorkItem?.cancel()
        loadWatchdogWorkItem = nil
        bootVerifyWorkItem?.cancel()
        bootVerifyWorkItem = nil
        hideNativeReloadFallback()
        gateContainer?.removeFromSuperview()
        gateContainer = nil
        if presentedViewController == nil {
            isLanQrOpen = false
            isSpinArmOpen = false
            isGuestBridgeOpen = false
        }

        guard let src = activeBoothSource() else {
            let errSt = AppLicence.Status(ok: false, reason: "none", message: "Missing booth.html in app bundle.", payload: nil, warn: "")
            showActivationScreen(st: errSt)
            return
        }
        loadedViaOta = src.isOta
        boothLoadedOnce = true
        pendingReloadOnActive = false

        NativeCameraBridge.shared.resetForPageReload()
        IccCameraHelper.shared.ensureListening(forceRestart: false)
        LocalShareServer.shared.ensureListening(forceRestart: false)

        let pbConfig = buildPbConfigScript()
        let injected: String
        if let headRange = src.raw.range(of: "</head>", options: .caseInsensitive) {
            injected = src.raw.replacingCharacters(in: headRange, with: "\(pbConfig)\n</head>")
        } else {
            injected = pbConfig + src.raw
        }

        IccCameraHelper.shared.setBoothHtml(injected)
        if let url = URL(string: "http://localhost:\(IccCameraHelper.port)/booth") {
            loadStartedAt = Date()
            let req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10.0)
            webView.load(req)
            let watch = DispatchWorkItem { [weak self] in
                guard let self = self, self.gateContainer == nil else { return }
                guard self.webView?.isLoading == true else { return }
                if UIApplication.shared.applicationState == .background {
                    self.pendingReloadOnActive = true
                    return
                }
                guard self.navRetryCount < 5 else {
                    self.webView?.stopLoading()
                    self.showNativeReloadFallback()
                    return
                }
                self.navRetryCount += 1
                self.webView?.stopLoading()
                IccCameraHelper.shared.ensureListening(forceRestart: true)
                LocalShareServer.shared.ensureListening(forceRestart: false)
                PBRunInfo.willReload("page took over 8 s to load, retried")
                self.loadBooth()
            }
            loadWatchdogWorkItem = watch
            DispatchQueue.main.asyncAfter(deadline: .now() + 8.0, execute: watch)
        }
    }

    private func isVersionNewer(_ remote: String, than local: String) -> Bool {
        let a = remote.split(separator: ".").map { Int($0) ?? 0 }
        let b = local.split(separator: ".").map { Int($0) ?? 0 }
        let n = max(a.count, b.count)
        for i in 0..<n {
            let x = i < a.count ? a[i] : 0
            let y = i < b.count ? b[i] : 0
            if x != y { return x > y }
        }
        return false
    }

    private func emitUpdateEvent(_ obj: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__PBUpdateEvent&&window.__PBUpdateEvent(\(json));", completionHandler: nil)
        }
    }

    private func performIosUpdate(download: Bool) {
        let curVer = AppLicence.shared.appVersion()
        if !PBLocal.shared.isOnline() {
            emitUpdateEvent(["state": "offline", "current": curVer])
            return
        }
        guard let lic = AppLicence.shared.currentLicenceString(), !lic.isEmpty else {
            emitUpdateEvent(["state": "error", "current": curVer, "error": "Activate your rental code first."])
            return
        }
        if updateBusy { return }
        updateBusy = true
        emitUpdateEvent(["state": download ? "downloading" : "checking", "current": curVer])

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let src = self.activeBoothSource()
            let curHash = src?.hash ?? ""
            let bundleHash = src?.bundleHash ?? ""
            guard let url = URL(string: "\(AppLicence.serverUrl)/api/ios-booth") else {
                self.updateBusy = false
                self.emitUpdateEvent(["state": "error", "current": curVer])
                return
            }

            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = download ? 30.0 : 12.0
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let bodyObj: [String: Any] = [
                "licence": lic,
                "mid": AppLicence.shared.machineId(),
                "hash": curHash,
                "checkOnly": !download
            ]
            req.httpBody = try? JSONSerialization.data(withJSONObject: bodyObj, options: [])

            let task = URLSession.shared.dataTask(with: req) { data, _, err in
                defer { self.updateBusy = false }
                guard err == nil,
                      let data = data,
                      let obj = (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String: Any],
                      (obj["ok"] as? Bool) == true else {
                    self.emitUpdateEvent(["state": PBLocal.shared.isOnline() ? "error" : "offline", "current": curVer])
                    return
                }

                let serverHash = (obj["hash"] as? String) ?? ""
                let upToDate = (obj["upToDate"] as? Bool) ?? true
                let iosInfo = obj["ios"] as? [String: Any]
                let latestNative = (iosInfo?["version"] as? String) ?? ""
                let nativeUrl = (iosInfo?["url"] as? String) ?? ""
                let nativeNewer = !latestNative.isEmpty && self.isVersionNewer(latestNative, than: curVer)

                if !download {
                    if !upToDate && !serverHash.isEmpty {
                        self.emitUpdateEvent([
                            "state": "available",
                            "mode": "ota",
                            "current": curVer,
                            "latest": latestNative.isEmpty ? curVer : latestNative,
                            "nativeNewer": nativeNewer,
                            "hash": serverHash
                        ])
                    } else if nativeNewer {
                        self.emitUpdateEvent([
                            "state": "available",
                            "mode": "native",
                            "current": curVer,
                            "latest": latestNative,
                            "url": nativeUrl
                        ])
                    } else {
                        self.emitUpdateEvent(["state": "latest", "current": curVer])
                    }
                    return
                }

                guard let html = obj["html"] as? String,
                      html.contains("</body>"),
                      html.contains("window.__PB"),
                      let htmlData = html.data(using: .utf8) else {
                    self.emitUpdateEvent(["state": "error", "current": curVer, "error": "Invalid update bundle received."])
                    return
                }

                let downloadedHash = self.sha256Prefix16(htmlData)
                if !serverHash.isEmpty && downloadedHash != serverHash {
                    self.emitUpdateEvent(["state": "error", "current": curVer, "error": "Update verification failed."])
                    return
                }

                do {
                    try htmlData.write(to: self.otaFileUrl, options: .atomic)
                    UserDefaults.standard.set(downloadedHash, forKey: self.otaHashKey)
                    UserDefaults.standard.set(bundleHash, forKey: self.otaBundledHashKey)
                    self.emitUpdateEvent(["state": "installed", "current": curVer, "hash": downloadedHash])
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                        PBRunInfo.willReload("booth update installed")
                        self.loadBooth()
                    }
                } catch {
                    self.emitUpdateEvent(["state": "error", "current": curVer, "error": "Could not save update."])
                }
            }
            task.resume()
        }
    }

    // MARK: - Activation Gate UI

    private func showActivationScreen(st: AppLicence.Status) {
        gateReason = st.reason
        gateForceTrialName = false
        if gateContainer == nil {
            buildGateView()
        }
        guard let container = gateContainer else { return }
        container.isHidden = false
        view.bringSubviewToFront(container)

        gateMessageLabel?.text = st.message.isEmpty
            ? "Enter your rental code — or type TRIAL and your name for a free 5-day trial (1× per device). Needs Wi-Fi once to activate, then works offline."
            : st.message
        activateBtn?.isEnabled = true

        let showContact = st.isTrial && (st.reason == "expired" || st.reason == "revoked")
        gateContactUrl = st.contactUrl.isEmpty ? AppLicence.fbPageUrl : st.contactUrl
        contactFbBtn?.isHidden = !showContact

        switch st.reason {
        case "checkin":
            codeField?.isHidden = true
            trialNameField?.isHidden = true
            tryTrialBtn?.superview?.isHidden = true
            activateBtn?.setTitle("Retry now", for: .normal)
        case "clock":
            codeField?.isHidden = true
            trialNameField?.isHidden = true
            tryTrialBtn?.superview?.isHidden = true
            activateBtn?.setTitle("I fixed it — retry", for: .normal)
        default:
            codeField?.isHidden = false
            syncGateTrialUI()
        }
    }

    private func isGateTrialActive() -> Bool {
        let c = (codeField?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return gateForceTrialName || c.caseInsensitiveCompare("TRIAL") == .orderedSame
    }

    private func syncGateTrialUI() {
        let on = isGateTrialActive()
        trialNameField?.isHidden = !on
        tryTrialBtn?.superview?.isHidden = on
        if gateReason != "checkin" && gateReason != "clock" {
            activateBtn?.setTitle(on ? "Start 5-day free trial" : "Activate iPad", for: .normal)
        }
    }

    @objc private func gateCodeDidChange() {
        gateForceTrialName = false
        syncGateTrialUI()
    }

    @objc private func didTapTryTrial() {
        codeField?.text = "TRIAL"
        contactFbBtn?.isHidden = true
        syncGateTrialUI()
        trialNameField?.becomeFirstResponder()
    }

    @objc private func didTapContactFb() {
        let urlStr = gateContactUrl.isEmpty ? AppLicence.fbPageUrl : gateContactUrl
        if let u = URL(string: urlStr) {
            UIApplication.shared.open(u, options: [:], completionHandler: nil)
        }
    }

    @objc private func gateKeyboardChanged(_ note: Notification) {
        guard let sv = gateScrollView,
              let container = gateContainer,
              !container.isHidden else { return }
        if note.name == UIResponder.keyboardWillHideNotification {
            sv.contentInset.bottom = 0
            sv.verticalScrollIndicatorInsets.bottom = 0
            return
        }
        if let endRect = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect {
            let localRect = view.convert(endRect, from: nil)
            let overlap = max(0, sv.frame.maxY - localRect.minY)
            sv.contentInset.bottom = overlap + 16
            sv.verticalScrollIndicatorInsets.bottom = overlap + 16
        }
    }

    private func buildGateView() {
        let container = UIView(frame: view.bounds)
        container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.backgroundColor = UIColor(red: 0.96, green: 0.95, blue: 0.92, alpha: 1.0)
        let tap = UITapGestureRecognizer(target: self, action: #selector(dismissGateKeyboard))
        tap.cancelsTouchesInView = false
        container.addGestureRecognizer(tap)

        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.alwaysBounceVertical = true
        scroll.showsVerticalScrollIndicator = true
        scroll.keyboardDismissMode = .interactive
        container.addSubview(scroll)
        self.gateScrollView = scroll

        NotificationCenter.default.addObserver(self, selector: #selector(gateKeyboardChanged(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(gateKeyboardChanged(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)

        // Holder fills at least the viewport height so content centers vertically on tall screens,
        // and expands cleanly to scroll with full top & bottom margins on landscape / keyboard open.
        let holder = UIView()
        holder.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(holder)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.alignment = .fill
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        holder.addSubview(stack)

        // Activation card
        let card = UIView()
        card.backgroundColor = .white
        card.layer.cornerRadius = 18
        card.layer.borderWidth = 1
        card.layer.borderColor = UIColor(red: 0.89, green: 0.86, blue: 0.81, alpha: 1.0).cgColor // #E4DCCF
        card.translatesAutoresizingMaskIntoConstraints = false

        let cardStack = UIStackView()
        cardStack.axis = .vertical
        cardStack.alignment = .fill
        cardStack.spacing = 10
        cardStack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(cardStack)
        NSLayoutConstraint.activate([
            cardStack.topAnchor.constraint(equalTo: card.topAnchor, constant: 20),
            cardStack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -18),
            cardStack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
            cardStack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20)
        ])

        let title = UILabel()
        title.text = "photobooth4u"
        title.font = UIFont.systemFont(ofSize: 27, weight: .black)
        title.textColor = UIColor(red: 0.11, green: 0.10, blue: 0.12, alpha: 1.0)
        title.textAlignment = .center
        cardStack.addArrangedSubview(title)

        let msg = UILabel()
        msg.font = UIFont.systemFont(ofSize: 14, weight: .medium)
        msg.textColor = UIColor(red: 0.42, green: 0.40, blue: 0.42, alpha: 1.0)
        msg.textAlignment = .center
        msg.numberOfLines = 0
        cardStack.addArrangedSubview(msg)
        self.gateMessageLabel = msg

        let tf = UITextField()
        tf.placeholder = "PB-XXXX-XXXX-XXXX or TRIAL"
        tf.textAlignment = .center
        tf.font = UIFont.monospacedSystemFont(ofSize: 16.5, weight: .bold)
        tf.borderStyle = .none
        tf.backgroundColor = UIColor(red: 0.98, green: 0.97, blue: 0.95, alpha: 1.0) // #FAF7F2
        tf.layer.cornerRadius = 11
        tf.layer.borderWidth = 1.5
        tf.layer.borderColor = UIColor(red: 0.89, green: 0.86, blue: 0.81, alpha: 1.0).cgColor
        tf.autocapitalizationType = .allCharacters
        tf.autocorrectionType = .no
        tf.returnKeyType = .go
        tf.delegate = self
        tf.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 10))
        tf.leftViewMode = .always
        tf.rightView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 10))
        tf.rightViewMode = .always
        tf.addTarget(self, action: #selector(gateCodeDidChange), for: .editingChanged)
        tf.translatesAutoresizingMaskIntoConstraints = false
        tf.heightAnchor.constraint(equalToConstant: 46).isActive = true
        cardStack.addArrangedSubview(tf)
        self.codeField = tf

        let nameTf = UITextField()
        nameTf.placeholder = "Your name (required for 5-day free trial)"
        nameTf.textAlignment = .center
        nameTf.font = UIFont.systemFont(ofSize: 15, weight: .medium)
        nameTf.borderStyle = .none
        nameTf.backgroundColor = UIColor(red: 0.98, green: 0.97, blue: 0.95, alpha: 1.0)
        nameTf.layer.cornerRadius = 11
        nameTf.layer.borderWidth = 1.5
        nameTf.layer.borderColor = UIColor(red: 0.89, green: 0.86, blue: 0.81, alpha: 1.0).cgColor
        nameTf.autocapitalizationType = .words
        nameTf.autocorrectionType = .no
        nameTf.returnKeyType = .go
        nameTf.delegate = self
        nameTf.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 10))
        nameTf.leftViewMode = .always
        nameTf.rightView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 10))
        nameTf.rightViewMode = .always
        nameTf.isHidden = true
        nameTf.translatesAutoresizingMaskIntoConstraints = false
        nameTf.heightAnchor.constraint(equalToConstant: 46).isActive = true
        cardStack.addArrangedSubview(nameTf)
        self.trialNameField = nameTf

        let btn = UIButton(type: .system)
        btn.setTitle("Activate iPad", for: .normal)
        btn.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .bold)
        btn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1.0) // #C93D27
        btn.setTitleColor(.white, for: .normal)
        btn.layer.cornerRadius = 12
        btn.translatesAutoresizingMaskIntoConstraints = false
        btn.heightAnchor.constraint(equalToConstant: 46).isActive = true
        btn.addTarget(self, action: #selector(didTapActivate), for: .touchUpInside)
        cardStack.addArrangedSubview(btn)
        self.activateBtn = btn

        let trialPillWrap = UIStackView()
        trialPillWrap.axis = .vertical
        trialPillWrap.alignment = .center
        let trialPill = UIButton(type: .system)
        trialPill.setTitle("Try 5-day free trial (TRIAL)", for: .normal)
        trialPill.titleLabel?.font = UIFont.systemFont(ofSize: 13, weight: .bold)
        trialPill.backgroundColor = UIColor(red: 0.98, green: 0.93, blue: 0.92, alpha: 1.0) // #FBEDEA
        trialPill.setTitleColor(UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1.0), for: .normal)
        trialPill.layer.cornerRadius = 17
        trialPill.layer.borderWidth = 1
        trialPill.layer.borderColor = UIColor(red: 0.95, green: 0.79, blue: 0.75, alpha: 1.0).cgColor
        trialPill.contentEdgeInsets = UIEdgeInsets(top: 7, left: 16, bottom: 7, right: 16)
        trialPill.addTarget(self, action: #selector(didTapTryTrial), for: .touchUpInside)
        trialPillWrap.addArrangedSubview(trialPill)
        cardStack.addArrangedSubview(trialPillWrap)
        self.tryTrialBtn = trialPill

        let fbBtn = UIButton(type: .system)
        fbBtn.setTitle("Message Photobooth4u on Facebook ↗", for: .normal)
        fbBtn.titleLabel?.font = UIFont.systemFont(ofSize: 14, weight: .bold)
        fbBtn.backgroundColor = UIColor(red: 0.09, green: 0.47, blue: 0.95, alpha: 1.0) // #1877F2
        fbBtn.setTitleColor(.white, for: .normal)
        fbBtn.layer.cornerRadius = 12
        fbBtn.isHidden = true
        fbBtn.translatesAutoresizingMaskIntoConstraints = false
        fbBtn.heightAnchor.constraint(equalToConstant: 44).isActive = true
        fbBtn.addTarget(self, action: #selector(didTapContactFb), for: .touchUpInside)
        cardStack.addArrangedSubview(fbBtn)
        self.contactFbBtn = fbBtn

        stack.addArrangedSubview(card)

        // Companion buttons below the activation card
        let spinArmBtn = UIButton(type: .system)
        spinArmBtn.setTitle("🎥 360 Arm Camera (Free Companion)", for: .normal)
        spinArmBtn.titleLabel?.font = UIFont.systemFont(ofSize: 14, weight: .bold)
        spinArmBtn.backgroundColor = UIColor(red: 0.12, green: 0.23, blue: 0.32, alpha: 1.0) // #1F3A52
        spinArmBtn.setTitleColor(.white, for: .normal)
        spinArmBtn.layer.cornerRadius = 12
        spinArmBtn.translatesAutoresizingMaskIntoConstraints = false
        spinArmBtn.heightAnchor.constraint(equalToConstant: 44).isActive = true
        spinArmBtn.addTarget(self, action: #selector(didTapOpenSpinArm), for: .touchUpInside)
        stack.addArrangedSubview(spinArmBtn)

        let spinArmNote = UILabel()
        spinArmNote.text = "Pairs via QR to Laptop 360 Desk · Standalone 360 off unless enabled in Admin"
        spinArmNote.font = UIFont.systemFont(ofSize: 11.5, weight: .medium)
        spinArmNote.textColor = UIColor(red: 0.42, green: 0.40, blue: 0.42, alpha: 1.0)
        spinArmNote.textAlignment = .center
        spinArmNote.numberOfLines = 0
        stack.addArrangedSubview(spinArmNote)

        let bridgeBtn = UIButton(type: .system)
        bridgeBtn.setTitle("🖥️ Laptop Guest Screen + Camera Bridge", for: .normal)
        bridgeBtn.titleLabel?.font = UIFont.systemFont(ofSize: 14, weight: .bold)
        bridgeBtn.backgroundColor = UIColor(red: 0.99, green: 0.93, blue: 0.92, alpha: 1.0) // #FDEEEB
        bridgeBtn.setTitleColor(UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1.0), for: .normal)
        bridgeBtn.layer.cornerRadius = 12
        bridgeBtn.layer.borderWidth = 1
        bridgeBtn.layer.borderColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1.0).cgColor
        bridgeBtn.translatesAutoresizingMaskIntoConstraints = false
        bridgeBtn.heightAnchor.constraint(equalToConstant: 44).isActive = true
        bridgeBtn.addTarget(self, action: #selector(didTapOpenGuestBridge), for: .touchUpInside)
        stack.addArrangedSubview(bridgeBtn)

        let mid = UILabel()
        mid.text = "iPad ID: \(AppLicence.shared.machineId())"
        mid.font = UIFont.monospacedSystemFont(ofSize: 11.5, weight: .regular)
        mid.textColor = .gray
        mid.textAlignment = .center
        stack.addArrangedSubview(mid)

        stack.setCustomSpacing(4, after: spinArmBtn)
        stack.setCustomSpacing(10, after: spinArmNote)
        stack.setCustomSpacing(12, after: bridgeBtn)

        view.addSubview(container)
        self.gateContainer = container

        let minHolderHeight = holder.heightAnchor.constraint(greaterThanOrEqualTo: scroll.frameLayoutGuide.heightAnchor)
        let stackWidthFill = stack.widthAnchor.constraint(equalTo: holder.widthAnchor, constant: -36)
        stackWidthFill.priority = .defaultHigh
        let stackCenterY = stack.centerYAnchor.constraint(equalTo: holder.centerYAnchor)
        stackCenterY.priority = .defaultLow

        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: container.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: container.safeAreaLayoutGuide.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: container.safeAreaLayoutGuide.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: container.safeAreaLayoutGuide.trailingAnchor),

            holder.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            holder.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            holder.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            holder.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            holder.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
            minHolderHeight,

            stack.centerXAnchor.constraint(equalTo: holder.centerXAnchor),
            stackCenterY,
            stack.topAnchor.constraint(greaterThanOrEqualTo: holder.topAnchor, constant: 20),
            stack.bottomAnchor.constraint(lessThanOrEqualTo: holder.bottomAnchor, constant: -28),
            stackWidthFill,
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 440)
        ])
    }

    @objc private func didTapOpenGuestBridge() {
        openGuestBridge()
    }

    /// Laptop Guest Screen + Camera Bridge: this iPad becomes the guest screen and camera of a laptop running photobooth4u.
    /// The booth's own camera is closed first so the bridge can have it.
    private func openGuestBridge() {
        if isGuestBridgeOpen || presentedViewController is GuestBridgeViewController { return }
        isGuestBridgeOpen = true
        NativeCameraBridge.shared.stop { [weak self] in
            guard let self = self else { return }
            let vc = GuestBridgeViewController()
            vc.modalPresentationStyle = .fullScreen
            vc.onDismiss = { [weak self] in
                guard let self = self else { return }
                self.isGuestBridgeOpen = false
                // pbSpinArmClosed makes the booth page reopen its own camera (same as after the 360 arm screen).
                self.webView?.evaluateJavaScript("window.dispatchEvent(new Event('pbGuestBridgeClosed'));window.dispatchEvent(new Event('pbSpinArmClosed'));", completionHandler: nil)
            }
            if let presented = self.presentedViewController {
                presented.dismiss(animated: false) { self.present(vc, animated: true) }
            } else {
                self.present(vc, animated: true)
            }
        }
    }

    @objc private func didTapOpenSpinArm() {
        PBLocal.shared.spinContext = PBLocal.SpinCloudContext(standaloneAllowed: hasSpin360Entitlement())
        openSpinArmCamera()
    }

    private func openSpinArmCamera() {
        if presentedViewController is SpinArmViewController { return }
        isSpinArmOpen = true
        NativeCameraBridge.shared.stop { [weak self] in
            guard let self = self else { return }
            if self.presentedViewController is SpinArmViewController { return }
            if let presented = self.presentedViewController {
                presented.dismiss(animated: false)
            }
            let vc = SpinArmViewController()
            vc.modalPresentationStyle = .fullScreen
            vc.onDismiss = { [weak self] in
                guard let self = self else { return }
                self.isSpinArmOpen = false
                self.webView?.evaluateJavaScript("window.dispatchEvent(new Event('pbSpinArmClosed'));", completionHandler: nil)
            }
            self.present(vc, animated: true)
        }
    }

    // MARK: - Wi-Fi-Only LAN Print Station HTTP Bridge & QR Scanner

    private func getLanStationSession() -> URLSession {
        lanHttpLock.lock()
        defer { lanHttpLock.unlock() }
        if let existing = _lanStationSession { return existing }
        let cfg = URLSessionConfiguration.ephemeral
        cfg.allowsCellularAccess = false
        cfg.waitsForConnectivity = false
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.urlCache = nil
        cfg.httpShouldSetCookies = false
        cfg.httpCookieStorage = nil
        cfg.httpMaximumConnectionsPerHost = 6
        let q = OperationQueue()
        q.name = "com.photobooth4u.lanstation.http"
        q.maxConcurrentOperationCount = 8
        let s = URLSession(configuration: cfg, delegate: nil, delegateQueue: q)
        _lanStationSession = s
        return s
    }

    private func isAllowedLanStationUrl(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "http" else { return false }
        let port = url.port ?? 80
        guard (47777...47797).contains(port) else { return false }
        let path = url.path
        guard path == "/lan-station" || path.hasPrefix("/lan-station/") else { return false }
        guard let host = url.host else { return false }
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return false }
        var octs: [Int] = []
        for p in parts {
            guard let v = Int(p), v >= 0, v <= 255 else { return false }
            octs.append(v)
        }
        if octs[0] == 192 && octs[1] == 168 { return true }
        if octs[0] == 10 { return true }
        if octs[0] == 172 && octs[1] >= 16 && octs[1] <= 31 { return true }
        return false
    }

    private func safeJsJson(_ payload: [String: Any], fallback: String) -> String {
        let raw = (try? JSONSerialization.data(withJSONObject: payload, options: []))
            .flatMap { String(data: $0, encoding: .utf8) } ?? fallback
        return raw
            .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    }

    private func resolveLanHttp(id: Int, payload: [String: Any]) {
        guard id != 0 else { return }
        let json = safeJsJson(payload, fallback: "{\"ok\":false,\"status\":0,\"text\":\"\",\"error\":\"Encode error\"}")
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__pbLanHttpResolve && window.__pbLanHttpResolve(\(id), \(json));", completionHandler: nil)
        }
    }

    private func handleLanHttpRequest(dict: [String: Any]) {
        let id = (dict["id"] as? NSNumber)?.intValue ?? 0
        guard id != 0 else { return }
        let urlStr = (dict["url"] as? String) ?? ""
        guard let url = URL(string: urlStr), isAllowedLanStationUrl(url) else {
            resolveLanHttp(id: id, payload: ["ok": false, "status": 0, "text": "", "error": "Invalid LAN Print Station address."])
            return
        }
        let rawMethod = ((dict["method"] as? String) ?? "GET").uppercased()
        let method = (rawMethod == "POST") ? "POST" : "GET"
        let timeoutMs = max(300, min(60000, (dict["timeoutMs"] as? NSNumber)?.intValue ?? 8000))
        let timeoutSec = TimeInterval(timeoutMs) / 1000.0
        var safeHeaders: [(String, String)] = []
        if let hdrs = dict["headers"] as? [String: Any] {
            for (k, v) in hdrs {
                let lk = k.lowercased()
                if lk == "content-type" || lk == "x-pb-pin" || lk == "accept" {
                    safeHeaders.append((k, String(describing: v)))
                }
            }
        }
        let rawBody: String? = (method == "POST") ? (dict["body"] as? String) : nil

        // Encode POST payload & start dataTask off the main thread so large print jobs never hitch the UI.
        // rawBody is only held during synchronous URLRequest construction inside autoreleasepool, not across the upload.
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let req: URLRequest = autoreleasepool {
                var r = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeoutSec)
                r.httpMethod = method
                r.allowsCellularAccess = false
                for (k, v) in safeHeaders {
                    r.setValue(v, forHTTPHeaderField: k)
                }
                if let b = rawBody, !b.isEmpty {
                    r.httpBody = b.data(using: .utf8)
                }
                return r
            }

            let task = self.getLanStationSession().dataTask(with: req) { [weak self] data, response, error in
                guard let self = self else { return }
                if let err = error as NSError? {
                    let isTimeout = (err.domain == NSURLErrorDomain && err.code == NSURLErrorTimedOut)
                    self.resolveLanHttp(id: id, payload: [
                        "ok": false,
                        "status": 0,
                        "text": "",
                        "timeout": isTimeout,
                        "error": err.localizedDescription
                    ])
                    return
                }
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let text: String = autoreleasepool {
                    guard let d = data, !d.isEmpty else { return "" }
                    let slice = d.count > 262_144 ? d.prefix(262_144) : d
                    return String(data: slice, encoding: .utf8) ?? ""
                }
                self.resolveLanHttp(id: id, payload: [
                    "ok": (status >= 200 && status < 300),
                    "status": status,
                    "text": text,
                    "timeout": false,
                    "error": ""
                ])
            }
            task.resume()
        }
    }

    private func resolveScanQr(id: Int, payload: [String: Any]) {
        guard id != 0 else { return }
        let json = safeJsJson(payload, fallback: "{\"ok\":false,\"cancelled\":true}")
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__pbScanQrResolve && window.__pbScanQrResolve(\(id), \(json));", completionHandler: nil)
        }
    }

    private func resolveJoinWifi(id: Int, payload: [String: Any]) {
        guard id != 0 else { return }
        let json = safeJsJson(payload, fallback: "{\"ok\":false,\"fallbackSettings\":true,\"error\":\"Encode error\"}")
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__pbJoinWifiResolve && window.__pbJoinWifiResolve(\(id), \(json));", completionHandler: nil)
        }
    }

    private func handleJoinWifi(dict: [String: Any]) {
        let id = (dict["id"] as? NSNumber)?.intValue ?? 0
        guard id != 0 else { return }
        let ssid = ((dict["ssid"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let pass = (dict["pass"] as? String) ?? ""
        guard !ssid.isEmpty, ssid.count <= 64 else {
            resolveJoinWifi(id: id, payload: ["ok": false, "error": "Missing Wi-Fi network name."])
            return
        }
        // Persistent hotspot join (joinOnce = false): forces iOS off regular Wi-Fi and keeps
        // the iPad persistently locked to the laptop's Booth Wi-Fi across multi-hour events.
        let cfg: NEHotspotConfiguration = pass.isEmpty
            ? NEHotspotConfiguration(ssid: ssid)
            : NEHotspotConfiguration(ssid: ssid, passphrase: pass, isWEP: false)
        cfg.joinOnce = false
        cfg.lifeTimeInDays = NSNumber(value: 7)
        NEHotspotConfigurationManager.shared.apply(cfg) { [weak self] err in
            guard let self = self else { return }
            if let nsErr = err as NSError? {
                if nsErr.domain == NEHotspotConfigurationErrorDomain {
                    let code = NEHotspotConfigurationError(rawValue: nsErr.code)
                    if code == .alreadyAssociated {
                        self.resolveJoinWifi(id: id, payload: ["ok": true, "alreadyJoined": true, "ssid": ssid])
                        return
                    }
                    if code == .userDenied {
                        self.resolveJoinWifi(id: id, payload: ["ok": false, "cancelled": true, "ssid": ssid, "error": "Tapped Cancel on Join Wi-Fi prompt."])
                        return
                    }
                }
                // Missing hotspot-configuration entitlement (free sideload) or OS refusal -> clean Settings fallback.
                self.resolveJoinWifi(id: id, payload: [
                    "ok": false,
                    "fallbackSettings": true,
                    "ssid": ssid,
                    "error": nsErr.localizedDescription
                ])
                return
            }
            self.resolveJoinWifi(id: id, payload: ["ok": true, "ssid": ssid])
        }
    }

    private func openLanQrScanner(id: Int, promptText: String) {
        if isLanQrOpen || (presentedViewController is LanQrScannerViewController) {
            resolveScanQr(id: id, payload: ["ok": false, "cancelled": true])
            return
        }
        let presentScanner: () -> Void = { [weak self] in
            guard let self = self else { return }
            NativeCameraBridge.shared.stop { [weak self] in
                guard let self = self else { return }
                let vc = LanQrScannerViewController(promptText: promptText)
                vc.modalPresentationStyle = .fullScreen
                vc.onResult = { [weak self] scanned, errMsg in
                    guard let self = self else { return }
                    self.isLanQrOpen = false
                    if let val = scanned, !val.isEmpty {
                        self.resolveScanQr(id: id, payload: ["ok": true, "value": val])
                    } else if let e = errMsg, !e.isEmpty {
                        self.resolveScanQr(id: id, payload: ["ok": false, "error": e])
                    } else {
                        self.resolveScanQr(id: id, payload: ["ok": false, "cancelled": true])
                    }
                }
                if let presented = self.presentedViewController {
                    presented.dismiss(animated: false) { [weak self] in
                        guard let self = self else { return }
                        self.present(vc, animated: true)
                    }
                } else {
                    self.present(vc, animated: true)
                }
            }
        }
        let camStatus = AVCaptureDevice.authorizationStatus(for: .video)
        if camStatus == .denied || camStatus == .restricted {
            resolveScanQr(id: id, payload: ["ok": false, "error": "Camera permission is off. Allow Camera in iPad Settings to scan QR codes."])
            return
        }
        isLanQrOpen = true
        if camStatus == .notDetermined {
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    if granted {
                        presentScanner()
                    } else {
                        self.isLanQrOpen = false
                        self.resolveScanQr(id: id, payload: ["ok": false, "error": "Camera permission is off. Allow Camera in iPad Settings to scan QR codes."])
                    }
                }
            }
            return
        }
        presentScanner()
    }

    @objc private func dismissGateKeyboard() {
        view.endEditing(true)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if textField === codeField && isGateTrialActive() && (trialNameField?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            trialNameField?.becomeFirstResponder()
            return true
        }
        didTapActivate()
        return true
    }

    @objc private func didTapActivate() {
        view.endEditing(true)
        guard let btn = activateBtn else { return }

        if gateReason == "clock" {
            bootWithLicence()
            return
        }

        if gateReason == "checkin" {
            btn.isEnabled = false
            btn.setTitle("Checking…", for: .normal)
            AppLicence.shared.checkin(force: true) { [weak self] result in
                guard let self = self else { return }
                if result == "ok" {
                    self.bootWithLicence()
                    return
                }
                btn.isEnabled = true
                btn.setTitle("Retry now", for: .normal)
                self.gateMessageLabel?.text = (result == "revoked")
                    ? AppLicence.shared.status().message
                    : "Still can't reach photobooth4u. Check Wi-Fi and try again."
            }
            return
        }

        let code = (codeField?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty else {
            gateMessageLabel?.text = "Type your rental code first."
            return
        }
        let trialActive = isGateTrialActive()
        let trialName = (trialNameField?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if trialActive && (trialName.count < 2 || trialName.caseInsensitiveCompare("test") == .orderedSame || trialName.caseInsensitiveCompare("trial") == .orderedSame) {
            gateMessageLabel?.text = "Please enter your name so we can start your 5-day free trial."
            trialNameField?.becomeFirstResponder()
            return
        }
        contactFbBtn?.isHidden = true
        btn.isEnabled = false
        btn.setTitle(trialActive ? "Starting trial…" : "Activating…", for: .normal)
        AppLicence.shared.activateWithDetails(code: code, trialName: trialActive ? trialName : "") { [weak self] r in
            guard let self = self else { return }
            if r.ok {
                self.bootWithLicence()
                return
            }
            btn.isEnabled = true
            if r.code == "trial-name-required" {
                self.gateForceTrialName = true
                self.syncGateTrialUI()
                self.gateMessageLabel?.text = r.error ?? "Please enter your name so we can start your 5-day free trial."
                self.trialNameField?.becomeFirstResponder()
                return
            }
            self.syncGateTrialUI()
            if r.code == "trial-already-used" {
                let fbUrl = (r.contactUrl?.isEmpty == false ? r.contactUrl! : AppLicence.fbPageUrl)
                let msgText = r.error ?? "This device has already used its 5-day free trial. Please ask developer Rhoxette or message our Facebook page Photobooth4u: \(fbUrl)"
                self.gateContactUrl = fbUrl
                self.contactFbBtn?.isHidden = false
                self.gateMessageLabel?.text = msgText
                let ac = UIAlertController(title: "Free trial already used on this device", message: msgText, preferredStyle: .alert)
                ac.addAction(UIAlertAction(title: "Open Facebook Page", style: .default) { _ in
                    if let u = URL(string: fbUrl) { UIApplication.shared.open(u, options: [:], completionHandler: nil) }
                })
                ac.addAction(UIAlertAction(title: "Close", style: .cancel, handler: nil))
                self.present(ac, animated: true, completion: nil)
                return
            }
            self.gateMessageLabel?.text = r.error ?? "Activation failed. Check Wi-Fi and code."
        }
    }

    // MARK: - AirPrint Bridge (UIPrintInteractionController)

    /// Writes one line into the booth's on-device diagnostics log ("Send diagnostics log" in Setup).
    /// `state` "start" marks a step as running (so a restart during it is reported); "done"/"error" close it.
    private func pbNote(_ msg: String, state: String? = nil) {
        let dataJs = state.map { "{state:'\($0)'}" } ?? "null"
        let js = "try{window.pbDiag&&window.pbDiag('PRINT','iPad: '+\(jsStringLiteral(msg)),\(dataJs),true);}catch(e){}"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func handleNativePrint(payloadJson: String) -> String {
        guard UIPrintInteractionController.isPrintingAvailable else {
            return "{\"ok\":false,\"error\":\"AirPrint is not available on this iPad.\"}"
        }
        let lowRam = isLowRamDevice
        // Parse the outer JSON payload off the main thread so fallback sync calls never block UIKit.
        printQueue.async { [weak self] in
            guard let self = self else { return }
            var jobName = "Photobooth"
            var widthMm = 101.6
            var heightMm = 152.4
            var pagesJson = ""
            autoreleasepool {
                guard let data = payloadJson.data(using: .utf8),
                      let obj = (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String: Any],
                      let pj = obj["pagesJson"] as? String else { return }
                jobName = (obj["jobName"] as? String) ?? "Photobooth"
                widthMm = (obj["widthMm"] as? NSNumber)?.doubleValue ?? 101.6
                heightMm = (obj["heightMm"] as? NSNumber)?.doubleValue ?? 152.4
                pagesJson = pj
            }
            guard !pagesJson.isEmpty else { return }
            self.renderAndQueueAirPrintOnPrintQueue(jobName: jobName, widthMm: widthMm, heightMm: heightMm, pagesJson: pagesJson, lowRam: lowRam)
        }
        return "{\"ok\":true}"
    }

    private func enqueueNativePrint(jobName: String, widthMm: Double, heightMm: Double, pagesJson: String) {
        guard UIPrintInteractionController.isPrintingAvailable else { return }
        let lowRam = isLowRamDevice
        printQueue.async { [weak self] in
            self?.renderAndQueueAirPrintOnPrintQueue(jobName: jobName, widthMm: widthMm, heightMm: heightMm, pagesJson: pagesJson, lowRam: lowRam)
        }
    }

    /// Runs on `printQueue`: decodes each JPEG via ImageIO subsampling into a temporary PDF file so peak RAM stays minimal on 3 GB iPads.
    private func renderAndQueueAirPrintOnPrintQueue(jobName: String, widthMm: Double, heightMm: Double, pagesJson: String, lowRam: Bool) {
        let ptW = max(72.0, widthMm * 72.0 / 25.4)
        let ptH = max(72.0, heightMm * 72.0 / 25.4)

        var pagesArr: [String] = []
        autoreleasepool {
            guard let pagesData = pagesJson.data(using: .utf8),
                  let arr = (try? JSONSerialization.jsonObject(with: pagesData, options: [])) as? [String] else { return }
            pagesArr = arr
        }
        guard !pagesArr.isEmpty else {
            pbNote("AirPrint: no pages received from the booth", state: "error")
            return
        }
        pbNote("AirPrint: building PDF (\(pagesArr.count) page(s), low-RAM=\(lowRam))", state: "start")

        let tmpDir = FileManager.default.temporaryDirectory
        if let items = try? FileManager.default.contentsOfDirectory(at: tmpDir, includingPropertiesForKeys: [.contentModificationDateKey], options: []) {
            let cutoff = Date().addingTimeInterval(-600)
            for u in items where u.lastPathComponent.hasPrefix("pb_airprint_") && u.pathExtension == "pdf" {
                let mtime = (try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date()
                if mtime < cutoff { try? FileManager.default.removeItem(at: u) }
            }
        }

        let pdfUrl = tmpDir.appendingPathComponent("pb_airprint_\(UUID().uuidString).pdf")
        let pageBounds = CGRect(x: 0, y: 0, width: ptW, height: ptH)
        let renderer = UIGraphicsPDFRenderer(bounds: pageBounds)
        let maxPx = lowRam ? 2048 : 3600
        var drawnCount = 0

        do {
            try renderer.writePDF(to: pdfUrl) { ctx in
                for item in pagesArr {
                    autoreleasepool {
                        let b64: String
                        if let comma = item.firstIndex(of: ",") {
                            b64 = String(item[item.index(after: comma)...])
                        } else {
                            b64 = item
                        }
                        guard let imgBytes = Data(base64Encoded: b64, options: .ignoreUnknownCharacters), !imgBytes.isEmpty else { return }
                        // Keep native JPEG bytes when already within maxPx so UIGraphicsPDFRenderer embeds compact /DCTDecode
                        // streams (~400 KB) instead of multi-MB uncompressed bitmaps. Downsample & re-encode only oversized pages.
                        var pdfImgData: Data = imgBytes
                        if let src = CGImageSourceCreateWithData(imgBytes as CFData, nil) {
                            let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any]
                            let pw = (props?[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0
                            let ph = (props?[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue ?? 0
                            let orient = (props?[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
                            if orient != 1 || max(pw, ph) > maxPx {
                                let thumbOpts: [CFString: Any] = [
                                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                                    kCGImageSourceCreateThumbnailWithTransform: true,
                                    kCGImageSourceShouldCache: false,
                                    kCGImageSourceShouldCacheImmediately: true,
                                    kCGImageSourceThumbnailMaxPixelSize: maxPx
                                ]
                                if let cgImg = CGImageSourceCreateThumbnailAtIndex(src, 0, thumbOpts as CFDictionary) {
                                    let outData = NSMutableData()
                                    if let dest = CGImageDestinationCreateWithData(outData as CFMutableData, "public.jpeg" as CFString, 1, nil) {
                                        let saveOpts: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.92]
                                        CGImageDestinationAddImage(dest, cgImg, saveOpts as CFDictionary)
                                        if CGImageDestinationFinalize(dest), outData.length > 0 {
                                            pdfImgData = outData as Data
                                        }
                                    }
                                }
                            }
                        }
                        guard let img = UIImage(data: pdfImgData) else { return }
                        drawnCount += 1
                        ctx.beginPage()
                        let iw = max(1.0, Double(img.size.width))
                        let ih = max(1.0, Double(img.size.height))
                        let imgRatio = iw / ih
                        let pageRatio = ptW / ptH
                        if abs(imgRatio - pageRatio) < 0.04 {
                            img.draw(in: pageBounds)
                        } else {
                            let scale = min(ptW / iw, ptH / ih)
                            let dw = iw * scale, dh = ih * scale
                            let rect = CGRect(x: (ptW - dw) / 2.0, y: (ptH - dh) / 2.0, width: dw, height: dh)
                            img.draw(in: rect)
                        }
                    }
                }
            }
        } catch {
            try? FileManager.default.removeItem(at: pdfUrl)
            pbNote("AirPrint: could not build the PDF (\(error.localizedDescription))", state: "error")
            return
        }

        guard drawnCount > 0 else {
            try? FileManager.default.removeItem(at: pdfUrl)
            pbNote("AirPrint: no page could be drawn", state: "error")
            return
        }
        let pdfKb = ((try? FileManager.default.attributesOfItem(atPath: pdfUrl.path)[.size] as? NSNumber)?.intValue ?? 0) / 1024
        pbNote("AirPrint: PDF ready (\(drawnCount) page(s), \(pdfKb) KB, page \(String(format: "%.1f", widthMm))x\(String(format: "%.1f", heightMm)) mm = \(Int(ptW.rounded()))x\(Int(ptH.rounded())) pt), opening printer", state: "end")

        let pageCount = drawnCount
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                try? FileManager.default.removeItem(at: pdfUrl)
                return
            }
            self.airPrintQueue.append((jobName: jobName, ptW: ptW, ptH: ptH, pdfUrl: pdfUrl, pages: pageCount))
            self.drainAirPrintQueue()
        }
    }

    private func drainAirPrintQueue() {
        guard !airPrintBusy, !airPrintQueue.isEmpty else { return }
        airPrintBusy = true
        let next = airPrintQueue.removeFirst()

        // A new controller for every job: developers report that on iPadOS 27 a used one (also .shared) accepts the next silent job and
        // never prints it, until the app is opened again (developer.apple.com/forums/thread/843641).
        let controller = UIPrintInteractionController()
        airPrintController = controller
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = next.jobName
        info.outputType = .photo
        info.orientation = (next.ptW > next.ptH) ? .landscape : .portrait
        controller.printInfo = info
        if UIPrintInteractionController.canPrint(next.pdfUrl) {
            controller.printingItem = next.pdfUrl
        } else if let fallbackData = try? Data(contentsOf: next.pdfUrl), !fallbackData.isEmpty {
            controller.printingItem = fallbackData
        } else {
            try? FileManager.default.removeItem(at: next.pdfUrl)
            airPrintBusy = false
            drainAirPrintQueue()
            return
        }
        airPrintPageSize = CGSize(width: next.ptW, height: next.ptH)
        controller.delegate = self
        let hasSavedPrinter = !(UserDefaults.standard.string(forKey: airprintUrlKey) ?? "").isEmpty
        pbNote("AirPrint: sending to printer (saved printer: \(hasSavedPrinter ? "yes" : "no, the iPad print sheet will open"))", state: "start")

        var finished = false
        var timeoutItem: DispatchWorkItem?
        let finishJob: (Bool, String?) -> Void = { [weak self] didComplete, errText in
            DispatchQueue.main.async {
                guard !finished else { return }
                finished = true
                timeoutItem?.cancel()
                timeoutItem = nil
                controller.printingItem = nil
                controller.delegate = nil
                try? FileManager.default.removeItem(at: next.pdfUrl)
                guard let self = self else { return }
                self.pbNote("AirPrint: job closed", state: "done")
                let errJson: String
                if let e = errText, !e.isEmpty,
                   let d = try? JSONSerialization.data(withJSONObject: e, options: []),
                   let s = String(data: d, encoding: .utf8) {
                    errJson = s
                } else {
                    errJson = "''"
                }
                self.webView?.evaluateJavaScript("window.__pbAirPrintDone&&window.__pbAirPrintDone(\(didComplete ? "true" : "false"),\(errJson));", completionHandler: nil)
                self.airPrintController = nil
                self.airPrintBusy = false
                self.drainAirPrintQueue()
            }
        }
        // 60 s for the first page, plus 25 s for each further page (a 4-copy job is one 4-page PDF the printer has to take in), capped at 5 minutes.
        // A flat 60 s used to give up on a long multi-copy job while the printer was still receiving it: the booth was told it failed, the
        // PDF was deleted under the print, and the next queued job started on top of it.
        let guardSecs = min(300.0, 60.0 + 25.0 * Double(max(0, next.pages - 1)))
        let guardWork = DispatchWorkItem { [weak self] in
            self?.pbNote("AirPrint: no answer from the printer after \(Int(guardSecs)) s, giving up on this job (\(next.pages) page(s))")
            finishJob(false, "AirPrint timed out")
        }
        timeoutItem = guardWork
        DispatchQueue.main.asyncAfter(deadline: .now() + guardSecs, execute: guardWork)

        let cancelGuardOnInteractiveShow: () -> Void = {
            timeoutItem?.cancel()
            timeoutItem = nil
        }

        if let savedUrlStr = UserDefaults.standard.string(forKey: airprintUrlKey),
           !savedUrlStr.isEmpty,
           let savedUrl = URL(string: savedUrlStr) {
            let savedName = UserDefaults.standard.string(forKey: airprintNameKey) ?? ""
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let hit = SavedAirPrint.reach(url: savedUrl, name: savedName)
                DispatchQueue.main.async {
                    guard let self = self, !finished else { return }
                    if let hit = hit {
                        if hit.url != savedUrl, UserDefaults.standard.string(forKey: self.airprintUrlKey) == savedUrlStr {
                            UserDefaults.standard.set(hit.url.absoluteString, forKey: self.airprintUrlKey)
                            self.emitAirPrintEvent(name: savedName, url: hit.url.absoluteString)
                            self.pbNote("AirPrint: saved printer found again at a new address")
                        }
                        let started = controller.print(to: hit.printer) { [weak self] _, completed, err in
                            self?.pbNote("AirPrint: saved printer answered (printed=\(completed)" + (err.map { ", error: \($0.localizedDescription)" } ?? "") + ")")
                            if !completed && err != nil {
                                DispatchQueue.main.async {
                                    guard let self = self, !finished else { return }
                                    self.presentPrintController(controller, onPresented: cancelGuardOnInteractiveShow, completion: { finishJob(true, nil) })
                                }
                            } else {
                                finishJob(completed, err?.localizedDescription)
                            }
                        }
                        if !started {
                            self.pbNote("AirPrint: iPad did not start the silent print, opening the print sheet instead")
                            self.presentPrintController(controller, onPresented: cancelGuardOnInteractiveShow, completion: { finishJob(true, nil) })
                        }
                    } else {
                        self.pbNote("AirPrint: saved printer not reachable (off, asleep or on another Wi-Fi), opening the print sheet instead")
                        self.presentPrintController(controller, onPresented: cancelGuardOnInteractiveShow, completion: { finishJob(true, nil) })
                    }
                }
            }
        } else {
            presentPrintController(controller, onPresented: cancelGuardOnInteractiveShow, completion: { finishJob(true, nil) })
        }
    }

    // MARK: - AirPrint paper choice

    // A photo printer such as the Epson L8050 lists several papers (A4, Letter, 4x6, 5x7 ...). Left alone, iPadOS may pick a
    // big sheet and the 4x6 photo ends up small in the middle of it. This picks the paper closest to the size of the page the
    // booth made (the page is already the size of the paper chosen in Print settings). Among papers of that size it prefers
    // the one that prints edge to edge (a "borderless" entry), so the border is as thin as the printer allows.
    func printInteractionController(_ printInteractionController: UIPrintInteractionController, choosePaper paperList: [UIPrintPaper]) -> UIPrintPaper {
        guard !paperList.isEmpty else { return paperList[0] }
        let w = airPrintPageSize.width
        let h = airPrintPageSize.height
        func gap(_ paper: UIPrintPaper) -> CGFloat {
            let pw = paper.paperSize.width
            let ph = paper.paperSize.height
            return min(abs(pw - w) + abs(ph - h), abs(pw - h) + abs(ph - w))
        }
        func unprintable(_ paper: UIPrintPaper) -> CGFloat {
            return max(0, (paper.paperSize.width * paper.paperSize.height) - (paper.printableRect.width * paper.printableRect.height))
        }
        let minGap = paperList.map(gap).min() ?? 0
        // Borderless photo papers (e.g. Canon SELPHY Postcard Fullbleed) may report 1-4 pt extra bleed over the nominal sheet size;
        // prefer the thinnest unprintable border among all candidate papers within 6 pt of the closest size match.
        let near = paperList.filter { gap($0) <= minGap + 6.0 }
        return (near.isEmpty ? paperList : near).min { a, b in
            let ua = unprintable(a), ub = unprintable(b)
            if abs(ua - ub) > 1.0 { return ua < ub }
            return gap(a) < gap(b)
        } ?? paperList[0]
    }

    private func presentPrintController(_ controller: UIPrintInteractionController, attempt: Int = 0, onPresented: (() -> Void)? = nil, completion: (() -> Void)? = nil) {
        guard view.window != nil else {
            pbNote("AirPrint: print sheet not shown, the booth screen is not on top", state: "error")
            completion?()
            return
        }
        if presentedViewController != nil || isBeingPresented || isBeingDismissed {
            if attempt < 20 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
                    self?.presentPrintController(controller, attempt: attempt + 1, onPresented: onPresented, completion: completion)
                }
            } else {
                pbNote("AirPrint: print sheet not shown, another screen kept blocking it", state: "error")
                completion?()
            }
            return
        }
        let doneHandler: UIPrintInteractionController.CompletionHandler = { [weak self] _, completed, err in
            self?.pbNote("AirPrint: print sheet closed (printed=\(completed)" + (err.map { ", error: \($0.localizedDescription)" } ?? "") + ")")
            completion?()
        }
        let shown: Bool
        if UIDevice.current.userInterfaceIdiom == .phone {
            shown = controller.present(animated: true, completionHandler: doneHandler)
        } else {
            let anchor = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 80, width: 1, height: 1)
            shown = controller.present(from: anchor, in: view, animated: true, completionHandler: doneHandler)
        }
        pbNote(shown ? "AirPrint: print sheet is on screen" : "AirPrint: iPad refused to show the print sheet", state: shown ? nil : "error")
        if shown {
            onPresented?()
        } else {
            completion?()
        }
    }

    private func savedAirPrintJson() -> String {
        let defaults = UserDefaults.standard
        let url = defaults.string(forKey: airprintUrlKey) ?? ""
        let name = defaults.string(forKey: airprintNameKey) ?? ""
        let obj: [String: Any] = ["url": url, "name": name]
        guard let d = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let s = String(data: d, encoding: .utf8) else { return "{}" }
        return s
    }

    private func emitAirPrintEvent(name: String, url: String) {
        let obj: [String: Any] = ["name": name, "url": url]
        guard let d = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let json = String(data: d, encoding: .utf8) else { return }
        let lit = jsStringLiteral(json)
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__pbIosAirPrint=\(lit);window.__PBAirPrintEvent&&window.__PBAirPrintEvent(\(json));", completionHandler: nil)
        }
    }

    private func pickSavedAirPrint() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let initial: UIPrinter? = UserDefaults.standard.string(forKey: self.airprintUrlKey)
                .flatMap(URL.init(string:))
                .map(UIPrinter.init(url:))
            let picker = UIPrinterPickerController(initiallySelectedPrinter: initial)
            let done: UIPrinterPickerController.CompletionHandler = { [weak self] pk, selected, _ in
                guard let self = self, selected, let p = pk.selectedPrinter else { return }
                let u = p.url.absoluteString
                let n = p.displayName
                UserDefaults.standard.set(u, forKey: self.airprintUrlKey)
                UserDefaults.standard.set(n, forKey: self.airprintNameKey)
                self.emitAirPrintEvent(name: n, url: u)
            }
            if UIDevice.current.userInterfaceIdiom == .phone {
                picker.present(animated: true, completionHandler: done)
            } else {
                let anchor = CGRect(x: self.view.bounds.midX, y: self.view.bounds.midY, width: 1, height: 1)
                picker.present(from: anchor, in: self.view, animated: true, completionHandler: done)
            }
        }
    }

    /// Uses the iPad's own AirPrint for a Wi-Fi printer the booth found by its address (an Epson L8050 on the router or on its
    /// Wi-Fi Direct). AirPrint is what other photo booth apps use: iPadOS makes the print job itself and keeps sending it even if the
    /// app is left. Asks the printer at ipp://<address>:631/ipp/print; when it answers, it becomes the saved Silent AirPrint printer
    /// (only if none is saved, or the saved one is this printer). Answers through window.__pbAdoptAirPrintDone({ok, name, reason}).
    private func adoptAirPrint(ip rawIp: String, name: String) {
        let host = String(rawIp.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ":", maxSplits: 1).first ?? "")
        func reply(_ ok: Bool, _ shown: String, _ reason: String) {
            let obj: [String: Any] = ["ok": ok, "ip": rawIp, "name": shown, "reason": reason]
            let json = safeJsJson(obj, fallback: "{\"ok\":false}")
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript("window.__pbAdoptAirPrintDone&&window.__pbAdoptAirPrintDone(\(json));", completionHandler: nil)
            }
        }
        guard UIPrintInteractionController.isPrintingAvailable,
              host.range(of: "^\\d{1,3}(\\.\\d{1,3}){3}$", options: .regularExpression) != nil,
              let url = URL(string: "ipp://\(host):631/ipp/print") else {
            reply(false, "", "unavailable")
            return
        }
        let saved = UserDefaults.standard.string(forKey: airprintUrlKey) ?? ""
        if !saved.isEmpty, URL(string: saved)?.host != host {
            reply(false, "", "other-saved")            // the operator picked another AirPrint printer: leave it alone
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let printer = UIPrinter(url: url)
            var done = false
            let timeout = DispatchWorkItem { if !done { done = true; reply(false, "", "timeout") } }
            DispatchQueue.main.asyncAfter(deadline: .now() + 8.0, execute: timeout)
            printer.contactPrinter { available in
                DispatchQueue.main.async {
                    guard !done else { return }
                    done = true
                    timeout.cancel()
                    guard available else { reply(false, "", "no-airprint"); return }
                    let shown = !printer.displayName.isEmpty && printer.displayName != host ? printer.displayName : (name.isEmpty ? host : name)
                    UserDefaults.standard.set(url.absoluteString, forKey: self.airprintUrlKey)
                    UserDefaults.standard.set(shown, forKey: self.airprintNameKey)
                    self.emitAirPrintEvent(name: shown, url: url.absoluteString)
                    reply(true, shown, "")
                }
            }
        }
    }

    private func clearSavedAirPrint() {
        UserDefaults.standard.removeObject(forKey: airprintUrlKey)
        UserDefaults.standard.removeObject(forKey: airprintNameKey)
        emitAirPrintEvent(name: "", url: "")
    }

    // MARK: - Raw TCP (:9100) LAN Receipt Printers

    private func loadTcpPrinters() -> [[String: Any]] {
        guard let raw = UserDefaults.standard.string(forKey: tcpPrintersKey),
              let data = raw.data(using: .utf8),
              let arr = (try? JSONSerialization.jsonObject(with: data, options: [])) as? [[String: Any]] else {
            return []
        }
        return arr
    }

    private func saveTcpPrinters(_ list: [[String: Any]]) {
        if let data = try? JSONSerialization.data(withJSONObject: list, options: []),
           let str = String(data: data, encoding: .utf8) {
            UserDefaults.standard.set(str, forKey: tcpPrintersKey)
        }
        pushNetPrintersState()
    }

    private func setNetAddNote(_ note: String) {
        netAddNoteLock.lock()
        netAddNote = note
        netAddNoteLock.unlock()
        pushNetPrintersState()
    }

    private func getNetAddNote() -> String {
        netAddNoteLock.lock()
        defer { netAddNoteLock.unlock() }
        return netAddNote
    }

    private func isNetScanning() -> Bool {
        netScanLock.lock()
        defer { netScanLock.unlock() }
        return netScanning
    }

    private func setNetProbing(_ ipPort: String, _ on: Bool) {
        netAddNoteLock.lock()
        if on { netProbingIps.insert(ipPort) } else { netProbingIps.remove(ipPort) }
        netAddNoteLock.unlock()
    }

    private func tcpPrintersListJson() -> String {
        netAddNoteLock.lock()
        let probing = netProbingIps
        netAddNoteLock.unlock()
        let saved: [[String: Any]] = loadTcpPrinters().map { e in
            guard let ip = e["ip"] as? String, probing.contains(ip) else { return e }
            var c = e
            c["probing"] = true
            return c
        }
        #if PB_USB_PRINTER
        let printers = DnpUsbPrinter.shared.listEntries() + saved
        #else
        let printers = saved
        #endif
        let obj: [String: Any] = ["printers": printers, "scanning": isNetScanning(), "addNote": getNetAddNote()]
        guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let str = String(data: data, encoding: .utf8) else {
            return "{\"printers\":[],\"scanning\":false}"
        }
        return str
    }

    /// Scans the local Wi-Fi network for printers via Bonjour (_ipp, _printer, _pdl-datastream),
    /// Epson ENPC UDP :3289 broadcast, SNMP UDP :161 broadcast, and active Wi-Fi Direct gateways.
    private func startNetPrinterScan() -> String {
        netScanLock.lock()
        netScanSeq += 1
        let mySeq = netScanSeq
        netScanning = true
        netScanLock.unlock()

        netAddNoteLock.lock()
        netAddNote = ""
        netAddNoteLock.unlock()
        pushNetPrintersState()

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }

            let candLock = NSLock()
            var candidates: [String: String] = [:] // ip -> bonjour display/service name hint
            func addCandidate(_ ip: String, name: String = "") {
                let cleanIp = ip.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !cleanIp.isEmpty else { return }
                candLock.lock()
                let prev = candidates[cleanIp] ?? ""
                if prev.isEmpty || !name.isEmpty {
                    candidates[cleanIp] = name.isEmpty ? prev : name
                }
                candLock.unlock()
            }

            for wdIp in PrinterProbe.wifiDirectCandidateIps() {
                addCandidate(wdIp)
            }

            let discGrp = DispatchGroup()
            discGrp.enter()
            DispatchQueue.global(qos: .userInitiated).async {
                let bonjour = IppNet.discoverBonjourPrinters(
                    serviceTypes: ["_ipp._tcp", "_printer._tcp", "_pdl-datastream._tcp"],
                    wait: 2.8
                )
                for b in bonjour {
                    addCandidate(b.ip, name: b.name)
                }
                discGrp.leave()
            }
            discGrp.enter()
            DispatchQueue.global(qos: .userInitiated).async {
                for ip in PrinterProbe.discoverEpsonEnpc(timeout: 2.5) {
                    addCandidate(ip)
                }
                discGrp.leave()
            }
            discGrp.enter()
            DispatchQueue.global(qos: .userInitiated).async {
                for ip in PrinterProbe.discoverSnmpPrinters(timeout: 2.3) {
                    addCandidate(ip)
                }
                discGrp.leave()
            }
            _ = discGrp.wait(timeout: .now() + 7.5)

            candLock.lock()
            let toProbe = Array(candidates.prefix(24))
            candLock.unlock()

            let foundLock = NSLock()
            var foundCount = 0
            let probeGrp = DispatchGroup()
            for (ip, bonjourName) in toProbe {
                probeGrp.enter()
                DispatchQueue.global(qos: .utility).async { [weak self] in
                    defer { probeGrp.leave() }
                    guard let self = self else { return }
                    let ports = PrinterProbe.probePorts(ip: ip, timeout: 1.8)
                    if ports.ippPort > 0, let caps = IppNet.fetchCaps(ip: ip, port: 631),
                       caps.formats.isEmpty || caps.formats.contains("image/jpeg") {
                        foundLock.lock()
                        foundCount += 1
                        foundLock.unlock()
                        DispatchQueue.main.async {
                            self.ensureTcpPrinterSlot(ip)
                            self.applyIppCaps(ip, caps, lpdPort: ports.lpdPort, rawPort: ports.rawPort, bonjourName: bonjourName)
                        }
                        return
                    }
                    if ports.lpdPort > 0 || ports.rawPort > 0 {
                        let web = PrinterProbe.fetchWebModel(ip: ip)
                        let model = web.model.isEmpty ? bonjourName : web.model
                        let hint = web.vendorHint.isEmpty ? bonjourName : web.vendorHint
                        foundLock.lock()
                        foundCount += 1
                        foundLock.unlock()
                        DispatchQueue.main.async {
                            self.ensureTcpPrinterSlot(ip)
                            self.applyEscprOrRawProbe(ip, host: ip, ports: ports, model: model, vendorHint: hint)
                        }
                    }
                }
            }
            _ = probeGrp.wait(timeout: .now() + 8.0)

            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.netScanLock.lock()
                let stillMine = (self.netScanSeq == mySeq)
                if stillMine { self.netScanning = false }
                self.netScanLock.unlock()
                guard stillMine else { return }

                foundLock.lock()
                let totalFound = foundCount
                foundLock.unlock()
                if totalFound == 0 {
                    self.setNetAddNote("No Wi-Fi printers answered on this network. Check the printer is on the same Wi-Fi, allow Local Network access in iPad Settings > photobooth4u, or add by IP below. (Some phone hotspots block devices from reaching each other.)")
                } else {
                    self.setNetAddNote("")
                }
            }
        }
        return "ok"
    }

    private func ensureTcpPrinterSlot(_ ipPort: String) {
        var list = loadTcpPrinters()
        if list.contains(where: { ($0["ip"] as? String) == ipPort }) { return }
        list.insert([
            "ip": ipPort,
            "name": "Wi-Fi printer (\(ipPort))",
            "raw": true,
            "usb": false
        ], at: 0)
        saveTcpPrinters(list)
    }

    private func addTcpPrinterByIp(_ rawIp: String) -> String {
        let trimmed = rawIp.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.range(of: "^\\d{1,3}(?:\\.\\d{1,3}){3}(?::\\d{1,5})?$", options: .regularExpression) != nil else {
            return "bad"
        }
        let parts = trimmed.split(separator: ":", maxSplits: 1)
        let octets = parts[0].split(separator: ".").compactMap { Int($0) }
        guard octets.count == 4, octets.allSatisfy({ $0 >= 0 && $0 <= 255 }) else { return "bad" }
        setNetAddNote("")
        var list = loadTcpPrinters()
        if let idx = list.firstIndex(where: { ($0["ip"] as? String) == trimmed }) {
            let existing = list.remove(at: idx)
            list.insert(existing, at: 0)
        } else {
            // Not a receipt printer until the probe says so: an Epson L8050 typed in here used to show as "Receipt (IP)" and
            // got receipt data if it was tapped before the IPP / ESC/P-R check below finished.
            list.insert([
                "ip": trimmed,
                "name": "Wi-Fi printer (\(trimmed))",
                "raw": true,
                "usb": false
            ], at: 0)
        }
        setNetProbing(trimmed, true)
        saveTcpPrinters(list)
        probeNetworkPrinter(trimmed)     // checks IPP (:631), ESC/P-R (:9100), and LPD (:515) for Epson L8050 / Wi-Fi printers
        return "ok"
    }

    private func forgetTcpPrinter(_ rawIp: String) {
        let trimmed = rawIp.trimmingCharacters(in: .whitespacesAndNewlines)
        let list = loadTcpPrinters().filter { ($0["ip"] as? String) != trimmed }
        saveTcpPrinters(list)
    }

    private func emitNetResult(job: String, ok: Bool, error: String? = nil, route: String? = nil, extra: [String: Any]? = nil) {
        var obj: [String: Any] = ["job": job, "ok": ok]
        if let e = error { obj["error"] = e }
        if let x = extra { for (k, v) in x { obj[k] = v } }
        // Main's one-line route note (port, job layout, bytes, how the printer ended) is "routeNote" next to the short "route".
        if let r = route, !r.isEmpty { obj["routeNote"] = r }
        guard let d = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let json = String(data: d, encoding: .utf8) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__PBNetResult&&window.__PBNetResult(\(json));", completionHandler: nil)
        }
    }

    private func sendRawTcpPrint(job: String, ipPort: String, b64: String, paced: Bool) {
        guard !job.isEmpty,
              let payload = Data(base64Encoded: b64, options: .ignoreUnknownCharacters),
              !payload.isEmpty else {
            emitNetResult(job: job, ok: false, error: "Empty print data.")
            return
        }
        let parts = ipPort.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ":", maxSplits: 1)
        let host = String(parts[0])
        let portNum: UInt16 = (parts.count > 1 ? UInt16(parts[1]) : nil) ?? 9100
        guard let nwPort = Network.NWEndpoint.Port(rawValue: portNum), !host.isEmpty else {
            emitNetResult(job: job, ok: false, error: "Invalid printer address.")
            return
        }

        let conn = Network.NWConnection(host: Network.NWEndpoint.Host(host), port: nwPort, using: .tcp)
        let q = DispatchQueue(label: "com.photobooth4u.rawtcp.\(job)")
        var finished = false
        let lock = NSLock()
        func finish(_ ok: Bool, _ errMsg: String? = nil) {
            lock.lock()
            let already = finished
            finished = true
            lock.unlock()
            guard !already else { return }
            conn.cancel()
            emitNetResult(job: job, ok: ok, error: errMsg)
        }

        q.asyncAfter(deadline: .now() + 12.0) {
            finish(false, "Receipt printer did not respond at \(host):\(portNum).")
        }

        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                let chunkSize = paced ? 2048 : 16384
                func sendNext(_ offset: Int) {
                    if offset >= payload.count {
                        finish(true)
                        return
                    }
                    let end = min(payload.count, offset + chunkSize)
                    let slice = payload.subdata(in: offset..<end)
                    conn.send(content: slice, completion: .contentProcessed { sendErr in
                        if let se = sendErr {
                            finish(false, se.localizedDescription)
                            return
                        }
                        if paced && end < payload.count {
                            q.asyncAfter(deadline: .now() + 0.018) { sendNext(end) }
                        } else {
                            sendNext(end)
                        }
                    })
                }
                sendNext(0)
            case .failed(let e):
                finish(false, e.localizedDescription)
            default:
                break
            }
        }
        conn.start(queue: q)
    }

    // MARK: - IPP & ESC/P-R photo printers on Wi-Fi / Wi-Fi Direct (printers that are not AirPrint, e.g. Epson L8050)

    /// Probes 631 (IPP), 9100 (Raw / ESC/P-R) and 515 (LPD, e.g. Epson L8050 on Wi-Fi Direct 192.168.223.1).
    /// When IPP answers with JPEG support it becomes an IPP photo printer; when LPD 515 or Epson L-series 9100 answers
    /// without IPP it becomes a direct ESC/P-R photo printer; otherwise raw :9100 receipt printers stay Receipt.
    private func probeNetworkPrinter(_ ipPort: String) {
        let host = String(ipPort.split(separator: ":", maxSplits: 1).first ?? Substring(ipPort))
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let ports = PrinterProbe.probePorts(ip: host)
            // A printer coming out of sleep can take more than one try to answer IPP; one slow answer used to drop an
            // Epson L8050 on a router to the receipt / LPD path.
            var caps: IppNet.Caps? = nil
            if ports.ippPort > 0, case .ok(let c) = IppNet.reach(ip: host, port: 631, tries: 3) { caps = c }
            if let caps = caps, caps.formats.isEmpty || caps.formats.contains("image/jpeg") {
                DispatchQueue.main.async {
                    self?.applyIppCaps(ipPort, caps, lpdPort: ports.lpdPort, rawPort: ports.rawPort)
                }
                return
            }
            if ports.lpdPort > 0 || ports.rawPort > 0 || ports.ippPort > 0 {
                let web = PrinterProbe.fetchWebModel(ip: host)
                let model = web.model.isEmpty ? (caps?.model ?? "") : web.model
                DispatchQueue.main.async {
                    self?.applyEscprOrRawProbe(ipPort, host: host, ports: ports, model: model, vendorHint: web.vendorHint)
                }
                return
            }
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.setNetProbing(ipPort, false)
                self.setNetAddNote("Nothing at \(host) answered on the printing ports (631, 9100, 515). Check the printer is on, this iPad is on the same Wi-Fi, and Local Network access is allowed.")
            }
        }
    }

    private func applyIppCaps(_ ipPort: String, _ caps: IppNet.Caps, lpdPort: Int = 0, rawPort: Int = 0, bonjourName: String = "") {
        setNetProbing(ipPort, false)
        setNetAddNote("")
        var list = loadTcpPrinters()
        guard let i = list.firstIndex(where: { ($0["ip"] as? String) == ipPort }) else { return }
        var e = list[i]
        e["ipp"] = true
        e["raw"] = false
        e["escpr"] = false
        e["usb"] = false
        e["lpd"] = (lpdPort > 0)
        e["lpdPort"] = lpdPort
        e["rawPort"] = rawPort
        let displayModel = !caps.model.isEmpty ? caps.model : bonjourName
        e["name"] = displayModel.isEmpty ? "Wi-Fi printer (\(ipPort))" : displayModel
        e["ippPath"] = caps.path
        if PrinterProbe.isL8050Name(displayModel) { e["epsonModel"] = "L8050" }
        let dnssd = !caps.serviceName.isEmpty ? caps.serviceName : bonjourName
        if !dnssd.isEmpty { e["dnssd"] = dnssd }      // lets the app find this printer again by name if its address changes
        e["qualities"] = caps.qualities
        e["colorModes"] = caps.colorModes
        e["mediaTypes"] = caps.mediaTypes
        e["bcap"] = caps.borderlessCap
        list[i] = e
        saveTcpPrinters(list)
    }

    private func applyEscprOrRawProbe(_ ipPort: String, host: String, ports: PrinterProbe.PortResult, model: String, vendorHint: String) {
        setNetProbing(ipPort, false)
        setNetAddNote("")
        var list = loadTcpPrinters()
        guard let i = list.firstIndex(where: { ($0["ip"] as? String) == ipPort }) else { return }
        let modelLower = model.lowercased()
        let hintLower = vendorHint.lowercased()
        let isHp = modelLower.contains("hp") || modelLower.contains("hewlett") || hintLower.contains("hp")
        let isBrother = modelLower.contains("brother") || hintLower.contains("brother") || host == "192.168.118.1"
        let isEpson = !isHp && !isBrother && (
            PrinterProbe.isEpsonLSeries(model) ||
            modelLower.contains("epson") ||
            hintLower.contains("epson") ||
            host == "192.168.223.1"
        )
        let lpdOnly = (ports.ippPort == 0 && ports.rawPort == 0 && ports.lpdPort > 0)
        // Epson's TM receipt printers also answer as "Epson": they stay receipt printers.
        let isEpsonReceipt = model.range(of: "(^|[^A-Za-z0-9])TM-", options: [.regularExpression, .caseInsensitive]) != nil
        // A device with the IPP port (631) open is an inkjet / photo printer, never a thermal receipt printer.
        let ippPortOpen = ports.ippPort > 0
        let escprNet = !isHp && !isBrother && !isEpsonReceipt && (ports.rawPort > 0 || ports.lpdPort > 0) && (
            PrinterProbe.isEpsonLSeries(model) ||
            (isEpson && (ippPortOpen || lpdOnly)) ||
            (lpdOnly && model.isEmpty && vendorHint.isEmpty)
        )
        // Not Epson's own print mode, but it does speak IPP: send photos the standard way (the print step asks it again).
        let ippOnly = !escprNet && ippPortOpen && !isEpsonReceipt
        let isL8050 = PrinterProbe.isL8050Name(model)

        let displayName: String
        if !model.isEmpty {
            displayName = model
        } else if host == "192.168.223.1" {
            displayName = isHp ? "HP Wi-Fi Direct (\(host))" : (lpdOnly ? "Epson Wi-Fi Direct (\(host))" : "Epson / HP Wi-Fi Direct (\(host))")
        } else if escprNet {
            displayName = "Epson printer (\(host))"
        } else if ippOnly {
            displayName = "Wi-Fi printer (\(host))"
        } else {
            displayName = "Receipt (\(ipPort))"
        }

        var e = list[i]
        e["ipp"] = false
        e["usb"] = false
        e["lpdPort"] = ports.lpdPort
        e["rawPort"] = ports.rawPort
        e["name"] = displayName
        if escprNet {
            e["raw"] = false
            e["escpr"] = true
            e["lpd"] = (ports.lpdPort > 0)
            if isL8050 { e["epsonModel"] = "L8050" }
            if !model.isEmpty { e["dnssd"] = model }
        } else if ippOnly {
            e["raw"] = false
            e["escpr"] = false
            e["ipp"] = true
            e["lpd"] = false
            if isL8050 { e["epsonModel"] = "L8050" }
        } else {
            e["raw"] = true
            e["escpr"] = false
            e["lpd"] = false
        }
        list[i] = e
        saveTcpPrinters(list)
    }

    /// Where this printer was last seen: the newer address found by name, else the one that was typed in.
    private func ippTarget(_ ipPort: String) -> String {
        if let e = loadTcpPrinters().first(where: { ($0["ip"] as? String) == ipPort }),
           let live = e["liveIp"] as? String, !live.isEmpty {
            return live
        }
        return String(ipPort.split(separator: ":", maxSplits: 1).first ?? Substring(ipPort))
    }

    /// The name to look this printer up by on the network: how it lists itself, else the model name it gave.
    private func ippIdentity(_ ipPort: String) -> String {
        guard let e = loadTcpPrinters().first(where: { ($0["ip"] as? String) == ipPort }) else { return "" }
        if let s = e["dnssd"] as? String, !s.isEmpty { return s }
        return (e["name"] as? String) ?? ""
    }

    private func rememberIppAddress(_ ipPort: String, _ live: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            var list = self.loadTcpPrinters()
            guard let i = list.firstIndex(where: { ($0["ip"] as? String) == ipPort }) else { return }
            list[i]["liveIp"] = live
            self.saveTcpPrinters(list)
        }
    }

    /// The printer did not answer at its saved address: look for it by name. When it is found and answers, its new address is
    /// remembered, so later prints go straight there.
    private func ippRefind(_ ipPort: String) -> (host: String, probe: IppNet.Probe)? {
        let name = ippIdentity(ipPort)
        guard !name.isEmpty, let fresh = IppNet.findByName(name, wait: 6) else { return nil }
        let p = IppNet.reach(ip: fresh, port: 631, tries: 2)
        if case .unreachable = p { return nil }
        rememberIppAddress(ipPort, fresh)
        return (host: fresh, probe: p)
    }

    /// Tells the booth page about a printer problem (out of paper, a jam ...). It shows it as a message to the operator.
    private func emitIppWarn(_ message: String) {
        let obj: [String: Any] = ["message": message]
        guard let d = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let json = String(data: d, encoding: .utf8) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__PBIppWarn&&window.__PBIppWarn(\(json));", completionHandler: nil)
        }
    }

    /// After the printer took the photos, keeps an eye on them in the background (the booth is not held up) and warns if one
    /// does not print.
    private func watchIppJobs(host: String, path: String, ids: [Int]) {
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let limit = min(900.0, 90.0 + 60.0 * Double(ids.count))
            if let msg = IppNet.watchJobs(ip: host, port: 631, path: path, ids: ids, maxSeconds: limit) {
                self?.emitIppWarn(msg)
            }
        }
    }

    /// window.__PBNet.printIpp: sends each photo to the printer as an IPP Print-Job (copies repeats the whole set) and answers
    /// through window.__PBNetResult, like the Android app does.
    private func sendIppPrint(job: String, ipPort: String, widthMm: Double, heightMm: Double, copies: Int, pagesJson: String, optionsJson: String) {
        guard !job.isEmpty else { return }
        // Keep sending if the iPad leaves the app for a moment (the Epson app, Control Center, a notification). Without this, iOS
        // pauses the app a few seconds later in the middle of the photo, and the printer sits "busy" with half a job.
        let bg = Thread.isMainThread ? PBBackgroundTask(name: "pb4u-ipp-print") : DispatchQueue.main.sync { PBBackgroundTask(name: "pb4u-ipp-print") }
        printQueue.async { [weak self] in
            defer { bg.end() }
            guard let self = self else { return }
            do {
                let pages: [Data] = try autoreleasepool {
                    guard let pd = pagesJson.data(using: .utf8),
                          let arr = try JSONSerialization.jsonObject(with: pd, options: []) as? [String],
                          !arr.isEmpty else {
                        throw IppNet.Failure("Nothing to print.")
                    }
                    var out: [Data] = []
                    for s in arr {
                        try autoreleasepool {
                            var b64 = s
                            if s.hasPrefix("data:"), let comma = s.firstIndex(of: ",") {
                                b64 = String(s[s.index(after: comma)...])
                            }
                            guard let d = Data(base64Encoded: b64, options: .ignoreUnknownCharacters), !d.isEmpty else {
                                throw IppNet.Failure("Could not read the picture to print.")
                            }
                            out.append(d)
                        }
                    }
                    return out
                }
                var opts: [String: Any] = [:]
                if let od = optionsJson.data(using: .utf8),
                   let o = (try? JSONSerialization.jsonObject(with: od, options: [])) as? [String: Any] {
                    opts = o
                }
                let quality = (opts["quality"] as? String) ?? ""
                let color = (opts["color"] as? String) ?? ""
                let media = (opts["media"] as? String) ?? ""
                let borderless = (opts["borderless"] as? Bool) ?? false
                let dpi = (opts["dpi"] as? NSNumber)?.intValue ?? 300
                let waitForComplete = (opts["waitForComplete"] as? Bool) ?? false
                let waitMaxSec = min(90.0, max(10.0, ((opts["waitMaxMs"] as? NSNumber)?.doubleValue ?? 45000.0) / 1000.0))
                let sets = max(1, min(copies, 20))

                // First make sure the printer answers. One coming out of sleep needs several seconds, and one the router gave a
                // new address is looked up again by its name. Nothing is sent until it has answered, so waiting and looking again
                // can never print a photo twice.
                var host = self.ippTarget(ipPort)
                var probe = IppNet.reach(ip: host, port: 631, tries: 3)
                if case .unreachable = probe, let fresh = self.ippRefind(ipPort) {
                    host = fresh.host
                    probe = fresh.probe
                }
                if case .unreachable = probe {
                    throw IppNet.Failure("Could not reach the printer. Check it is on, on the same Wi-Fi as this iPad, and that Local Network access is allowed for photobooth4u in the iPad Settings.")
                }
                var known: IppNet.Caps? = nil
                if case .ok(let c) = probe { known = c }
                if let c = known, let note = IppNet.problem(c) { self.emitIppWarn(note) }

                var ids: [Int] = []
                let totalSheets = sets * pages.count
                var sentSheets = 0
                for _ in 0..<sets {
                    for p in pages {
                        var acceptedId: Int? = nil
                        do {
                            if let id = try IppNet.printPage(ip: host, port: 631, jpegIn: p, job: "Photobooth", wMm: widthMm, hMm: heightMm,
                                                             quality: quality, color: color, media: media, borderless: borderless, dpi: dpi, known: known) {
                                ids.append(id)
                                acceptedId = id
                            }
                        } catch let f as IppNet.Failure where f.unreached {
                            // The printer dropped off the network between the check and the send, so this photo never reached it:
                            // look for it once more, then send this photo again.
                            guard let fresh = self.ippRefind(ipPort) else { throw f }
                            host = fresh.host
                            if case .ok(let c) = fresh.probe { known = c } else { known = nil }
                            if let id = try IppNet.printPage(ip: host, port: 631, jpegIn: p, job: "Photobooth", wMm: widthMm, hMm: heightMm,
                                                             quality: quality, color: color, media: media, borderless: borderless, dpi: dpi, known: known) {
                                ids.append(id)
                                acceptedId = id
                            }
                        }
                        sentSheets += 1
                        if sentSheets < totalSheets, let c = known, IppNet.isSelphy(c) {
                            IppNet.waitJobIdle(ip: host, port: 631, path: c.path, jobId: acceptedId, maxSeconds: 75)
                        }
                    }
                }
                if waitForComplete, let lastId = ids.last {
                    let waitPath = known?.path ?? "/ipp/print"
                    if let waitWarn = IppNet.waitJobComplete(ip: host, port: 631, path: waitPath, jobId: lastId, maxSeconds: waitMaxSec), !waitWarn.isEmpty {
                        self.emitIppWarn("Printer needs attention (" + waitWarn + ").")
                    }
                }
                self.emitNetResult(job: job, ok: true)
                // The printer took the photos. Keep an eye on them without holding the booth up.
                if !waitForComplete, let c = known, !ids.isEmpty { self.watchIppJobs(host: host, path: c.path, ids: ids) }
            } catch let f as IppNet.Failure {
                self.emitNetResult(job: job, ok: false, error: f.message)
            } catch {
                self.emitNetResult(job: job, ok: false, error: error.localizedDescription)
            }
        }
    }

    private func handleCheckPrinter(dict: [String: Any]) {
        let id = (dict["id"] as? NSNumber)?.intValue ?? 0
        guard id != 0 else { return }
        let rawIp = ((dict["ip"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let host = self.ippTarget(rawIp)
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let ports = host.isEmpty ? PrinterProbe.PortResult() : PrinterProbe.probePorts(ip: host, timeout: 1.6)
            let reachable = (ports.ippPort > 0 || ports.rawPort > 0 || ports.lpdPort > 0)
            var model = ""
            var snmpState = ""
            var snmpFaults: [String] = []
            var snmpSummary = ""
            if reachable {
                model = PrinterProbe.fetchWebModel(ip: host).model
                if let st = PrinterProbe.snmpPrinterStatus(ip: host) {
                    snmpState = st.state
                    snmpFaults = st.faults
                    snmpSummary = st.summary
                }
            }
            let payload: [String: Any] = [
                "ok": true,
                "ip": host,
                "reachable": reachable,
                "ports": ["ipp": ports.ippPort, "raw": ports.rawPort, "lpd": ports.lpdPort],
                "model": model,
                "snmpState": snmpState,
                "snmpFaults": snmpFaults,
                "snmpSummary": snmpSummary,
                "cellular": PBLocal.shared.isCellular(),
                "online": PBLocal.shared.isOnline()
            ]
            let json = self.safeJsJson(payload, fallback: "{\"ok\":false}")
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript("window.__pbCheckPrinterResolve && window.__pbCheckPrinterResolve(\(id), \(json));", completionHandler: nil)
            }
        }
    }

    /// window.__PBNet.printEscpr: streams Epson ESC/P-R (L8050 360/720 dpi borderless or generic Epson) over LPD (:515) or Raw (:9100).
    private func sendEscprPrint(job: String, ipPort: String, widthMm: Double, heightMm: Double, copies: Int, pagesJson: String, optionsJson: String) {
        guard !job.isEmpty else { return }
        // Keep sending if the iPad leaves the app for a moment (the Epson app, Control Center, a notification). Without this, iOS
        // pauses the app a few seconds later in the middle of the photo, and the printer sits "busy" with half a job.
        let bg = Thread.isMainThread ? PBBackgroundTask(name: "pb4u-escpr-print") : DispatchQueue.main.sync { PBBackgroundTask(name: "pb4u-escpr-print") }
        printQueue.async { [weak self] in
            defer { bg.end() }
            guard let self = self else { return }
            var activeHost = self.ippTarget(ipPort)
            // Diagnostics only (shown in the booth log line for this job): which way the photo went out and what the printer said
            // about itself before and after. Nothing here changes how the job is sent.
            let jobStart = Date()
            var routeUsed = ""
            var statusBefore = ""
            func statusText(_ ip: String) -> String {
                guard let st = PrinterProbe.snmpPrinterStatus(ip: ip) else { return "no answer" }
                return st.faults.isEmpty ? st.state : "\(st.state): \(st.summary)"
            }
            var printerModel = ""
            func diagExtra() -> [String: Any] {
                var d: [String: Any] = [
                    "route": routeUsed,
                    "host": activeHost,
                    "sentMs": Int(Date().timeIntervalSince(jobStart) * 1000),
                    "before": statusBefore,
                    "after": statusText(activeHost)
                ]
                // What the job contained (paper and quality bytes, picture and print sizes, rows), the printer's model and its reply.
                let info = EscprJob.lastJobInfo()
                if !info.isEmpty { d["jobInfo"] = info }
                if routeUsed.hasPrefix("Raw") { d["printerReply"] = EscprNet.lastPrinterReply }
                if let sz = (try? FileManager.default.attributesOfItem(atPath: EscprNet.lastJobFileUrl.path))?[.size] as? NSNumber, sz.intValue > 0 {
                    d["jobFileKb"] = sz.intValue / 1024
                }
                return d
            }
            EscprJob.resetJobInfo()
            EscprNet.lastPrinterReply = ""
            do {
                let pages: [Data] = try autoreleasepool {
                    guard let pd = pagesJson.data(using: .utf8),
                          let arr = try JSONSerialization.jsonObject(with: pd, options: []) as? [String],
                          !arr.isEmpty else {
                        throw EscprNet.Failure.message("Nothing to print.", unreached: true)
                    }
                    var out: [Data] = []
                    for s in arr {
                        try autoreleasepool {
                            var b64 = s
                            if s.hasPrefix("data:"), let comma = s.firstIndex(of: ",") {
                                b64 = String(s[s.index(after: comma)...])
                            }
                            guard let d = Data(base64Encoded: b64, options: .ignoreUnknownCharacters), !d.isEmpty else {
                                throw EscprNet.Failure.message("Could not read the picture to print.", unreached: true)
                            }
                            out.append(d)
                        }
                    }
                    return out
                }
                var opts: [String: Any] = [:]
                if let od = optionsJson.data(using: .utf8),
                   let o = (try? JSONSerialization.jsonObject(with: od, options: [])) as? [String: Any] {
                    opts = o
                }

                var host = activeHost
                let savedEntry = self.loadTcpPrinters().first(where: { ($0["ip"] as? String) == ipPort })
                let savedRawPort = (savedEntry?["rawPort"] as? NSNumber)?.intValue ?? 0
                let savedLpdPort = (savedEntry?["lpdPort"] as? NSNumber)?.intValue ?? 0
                let rawPort = UInt16(savedRawPort > 0 ? savedRawPort : 9100)
                let lpdPort = UInt16(savedLpdPort > 0 ? savedLpdPort : 515)

                if !PrinterProbe.isPortOpen(ip: host, port: rawPort, timeout: 1.5) &&
                   !PrinterProbe.isPortOpen(ip: host, port: lpdPort, timeout: 1.5) {
                    Thread.sleep(forTimeInterval: 0.6)
                    if !PrinterProbe.isPortOpen(ip: host, port: rawPort, timeout: 1.5) &&
                       !PrinterProbe.isPortOpen(ip: host, port: lpdPort, timeout: 1.5) {
                        let name = self.ippIdentity(ipPort)
                        var relocated = false
                        if !name.isEmpty,
                           let fresh = IppNet.findByName(name, serviceType: "_printer._tcp", wait: 4.0),
                           PrinterProbe.isPortOpen(ip: fresh, port: lpdPort, timeout: 1.5) || PrinterProbe.isPortOpen(ip: fresh, port: rawPort, timeout: 1.5) {
                            host = fresh
                            self.rememberIppAddress(ipPort, fresh)
                            relocated = true
                        }
                        // Fallback: Epson ENPC UDP :3289 broadcast catches L8050 IP changes on routers/hotspots even when mDNS is dropped.
                        if !relocated {
                            let enpcIps = PrinterProbe.discoverEpsonEnpc(timeout: 2.0)
                            let wantL8050 = PrinterProbe.isL8050Name(name) || ((savedEntry?["epsonModel"] as? String)?.caseInsensitiveCompare("L8050") == .orderedSame)
                            for cand in enpcIps where cand != host {
                                guard PrinterProbe.isPortOpen(ip: cand, port: lpdPort, timeout: 1.5) || PrinterProbe.isPortOpen(ip: cand, port: rawPort, timeout: 1.5) else { continue }
                                if enpcIps.count == 1 {
                                    host = cand
                                    self.rememberIppAddress(ipPort, cand)
                                    break
                                }
                                let web = PrinterProbe.fetchWebModel(ip: cand)
                                if (wantL8050 && PrinterProbe.isL8050Name(web.model)) || (!name.isEmpty && web.model.lowercased().contains(name.lowercased())) {
                                    host = cand
                                    self.rememberIppAddress(ipPort, cand)
                                    break
                                }
                            }
                        }
                    }
                }

                activeHost = host
                statusBefore = statusText(host)
                let optModel = (opts["epsonModel"] as? String) ?? ""
                let optName = (opts["printerName"] as? String) ?? ""
                let savedName = (savedEntry?["name"] as? String) ?? ""
                let savedModel = (savedEntry?["epsonModel"] as? String) ?? ""
                var probedModel = ""
                if optModel.caseInsensitiveCompare("L8050") != .orderedSame &&
                   savedModel.caseInsensitiveCompare("L8050") != .orderedSame &&
                   !PrinterProbe.isL8050Name(optName) &&
                   !PrinterProbe.isL8050Name(savedName) {
                    probedModel = PrinterProbe.fetchWebModel(ip: host).model
                }
                printerModel = probedModel
                let isL8050 = optModel.caseInsensitiveCompare("L8050") == .orderedSame ||
                    savedModel.caseInsensitiveCompare("L8050") == .orderedSame ||
                    PrinterProbe.isL8050Name(optName) ||
                    PrinterProbe.isL8050Name(savedName) ||
                    PrinterProbe.isL8050Name(probedModel)

                let borderless = (opts["borderless"] as? Bool) ?? false
                let cfg = isL8050
                    ? EscprNet.l8050EscprConfig(opts: opts, borderless: borderless, widthMm: widthMm, heightMm: heightMm)
                    : EscprNet.genericEscprConfig(opts: opts, borderless: borderless)

                let wantLpd = (opts["lpd"] as? Bool) ?? false
                // Epson L8050 on a router: port 9100 first. That is the way Epson's own driver is known to print to it over the network
                // (CUPS socket://<printer>:9100); the LPD queue left a client's L8050 "busy" with nothing printed. LPD stays the way
                // for a printer that only opens 515 (the L8050's own Wi-Fi Direct, 192.168.223.1) and the fallback when 9100 refuses.
                let rawOpenNow = PrinterProbe.isPortOpen(ip: host, port: rawPort, timeout: 1.2)
                let useLpdFirst = (isL8050 && rawOpenNow) ? false : (wantLpd ||
                    (savedRawPort == 0 && savedLpdPort > 0) ||
                    (!rawOpenNow && PrinterProbe.isPortOpen(ip: host, port: lpdPort, timeout: 1.2)))

                let sets = max(1, min(copies, 20))
                // How each page went out (port, job layout, bytes, how the printer ended), for the page's print log.
                var routes: [String] = []
                for c in 0..<sets {
                    for (i, jpeg) in pages.enumerated() {
                        if c > 0 || i > 0 { Thread.sleep(forTimeInterval: 0.4) }
                        if useLpdFirst {
                            do {
                                routeUsed = "LPD \(lpdPort)"
                                routes.append(try EscprNet.netLpdStream(ip: host, port: lpdPort, jpegData: jpeg, widthMm: widthMm, heightMm: heightMm, cfg: cfg))
                            } catch let f as EscprNet.Failure where f.unreached {
                                if PrinterProbe.isPortOpen(ip: host, port: rawPort, timeout: 1.5) {
                                    routeUsed = "Raw \(rawPort) (after LPD refused)"
                                    routes.append(try EscprNet.netRawStream(ip: host, port: rawPort, jpegData: jpeg, widthMm: widthMm, heightMm: heightMm, cfg: cfg))
                                } else {
                                    throw f
                                }
                            }
                        } else {
                            do {
                                routeUsed = "Raw \(rawPort)"
                                routes.append(try EscprNet.netRawStream(ip: host, port: rawPort, jpegData: jpeg, widthMm: widthMm, heightMm: heightMm, cfg: cfg))
                            } catch let f as EscprNet.Failure where f.unreached {
                                if PrinterProbe.isPortOpen(ip: host, port: lpdPort, timeout: 1.5) {
                                    routeUsed = "LPD \(lpdPort) (after Raw refused)"
                                    routes.append(try EscprNet.netLpdStream(ip: host, port: lpdPort, jpegData: jpeg, widthMm: widthMm, heightMm: heightMm, cfg: cfg))
                                } else {
                                    throw f
                                }
                            }
                        }
                    }
                }
                var route = routes.first ?? ""
                if routes.count > 1 { route += " (+\(routes.count - 1) more)" }
                if isL8050 { route = "L8050 at \(host): " + route }
                self.emitNetResult(job: job, ok: true, route: route, extra: diagExtra())
                self.emitPrinterExtras(job: job, host: activeHost, knownModel: printerModel)
            } catch let f as EscprNet.Failure {
                var msg = f.localizedDescription
                if let st = PrinterProbe.snmpPrinterStatus(ip: activeHost), !st.faults.isEmpty {
                    msg += " (\(st.summary).)"
                }
                self.emitNetResult(job: job, ok: false, error: msg, extra: diagExtra())
                self.emitPrinterExtras(job: job, host: activeHost, knownModel: printerModel)
            } catch {
                var msg = error.localizedDescription
                if let st = PrinterProbe.snmpPrinterStatus(ip: activeHost), !st.faults.isEmpty {
                    msg += " (\(st.summary).)"
                }
                self.emitNetResult(job: job, ok: false, error: msg, extra: diagExtra())
                self.emitPrinterExtras(job: job, host: activeHost, knownModel: printerModel)
            }
        }
    }

    /// Diagnostics only, after the result has gone to the booth (so the guest is never kept waiting): the printer's model
    /// and ink levels, read over SNMP / its web page, logged by window.__PBNetDiag.
    private func emitPrinterExtras(job: String, host: String, knownModel: String) {
        guard !host.isEmpty else { return }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let model = knownModel.isEmpty ? PrinterProbe.fetchWebModel(ip: host).model : knownModel
            let ink = PrinterProbe.snmpInkLevels(ip: host)
            let obj: [String: Any] = ["job": job, "printerModel": model, "ink": ink]
            guard let d = try? JSONSerialization.data(withJSONObject: obj, options: []),
                  let json = String(data: d, encoding: .utf8) else { return }
            DispatchQueue.main.async { [weak self] in
                self?.webView?.evaluateJavaScript("window.__PBNetDiag&&window.__PBNetDiag(\(json));", completionHandler: nil)
            }
        }
    }

    private func printWebViewFallback() {
        guard UIPrintInteractionController.isPrintingAvailable else { return }
        let controller = UIPrintInteractionController.shared
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = "Photobooth"
        info.outputType = .photo
        controller.printInfo = info
        controller.printFormatter = webView.viewPrintFormatter()
        presentPrintController(controller)
    }

    // MARK: - WKScriptMessageHandler & Sync Prompts

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        #if PB_USB_PRINTER
        if message.name == DnpUsbPrinter.message {
            guard let body = message.body as? [String: Any] else { return }
            DnpUsbPrinter.shared.handle(body, on: printQueue, over: self) { [weak self] job, error in
                self?.emitNetResult(job: job, ok: error == nil, error: error)
            }
            return
        }
        #endif
        if message.name == "pbVoiceSpeak" {
            if let dict = message.body as? [String: Any] {
                let text = (dict["text"] as? String) ?? ""
                let voice = dict["voice"] as? String
                let vol = (dict["volume"] as? NSNumber)?.floatValue ?? 1.0
                let rate = (dict["rate"] as? NSNumber)?.floatValue ?? 1.0
                let pitch = (dict["pitch"] as? NSNumber)?.floatValue ?? 1.0
                VoiceBridge.shared.speak(text: text, voiceName: voice, volume: vol, rate: rate, pitch: pitch)
            } else if let text = message.body as? String {
                VoiceBridge.shared.speak(text: text)
            }
        } else if message.name == "pbVoiceStop" {
            VoiceBridge.shared.stop()
        } else if message.name == "pbGuestViewSet", let mode = message.body as? String {
            PBLocal.shared.guestViewSet(mode)
        } else if message.name == "pbBoothMode", let mode = message.body as? String {
            AppLicence.shared.setBoothOnline(mode == "online")
            bootWithLicence()
        } else if message.name == "pbPrintWebView" {
            printWebViewFallback()
        } else if message.name == "pbUpdateCheck" {
            performIosUpdate(download: false)
        } else if message.name == "pbUpdateStart" {
            performIosUpdate(download: true)
        } else if message.name == "pbPickAirPrint" {
            pickSavedAirPrint()
        } else if message.name == "pbAdoptAirPrint", let dict = message.body as? [String: Any] {
            adoptAirPrint(ip: (dict["ip"] as? String) ?? "", name: (dict["name"] as? String) ?? "")
        } else if message.name == "pbClearAirPrint" {
            clearSavedAirPrint()
        } else if message.name == "pbPrintAirPrint", let dict = message.body as? [String: Any] {
            let jobName = (dict["jobName"] as? String) ?? "Photobooth"
            let widthMm = (dict["widthMm"] as? NSNumber)?.doubleValue ?? 101.6
            let heightMm = (dict["heightMm"] as? NSNumber)?.doubleValue ?? 152.4
            let pagesJson = (dict["pagesJson"] as? String) ?? "[]"
            enqueueNativePrint(jobName: jobName, widthMm: widthMm, heightMm: heightMm, pagesJson: pagesJson)
        } else if message.name == "pbPrintRawTcp", let dict = message.body as? [String: Any] {
            let job = (dict["job"] as? String) ?? ""
            let ip = (dict["ip"] as? String) ?? ""
            let b64 = (dict["b64"] as? String) ?? ""
            let paced = (dict["paced"] as? Bool) ?? false
            sendRawTcpPrint(job: job, ipPort: ip, b64: b64, paced: paced)
        } else if message.name == "pbPrintIpp", let dict = message.body as? [String: Any] {
            let job = (dict["job"] as? String) ?? ""
            let ip = (dict["ip"] as? String) ?? ""
            let widthMm = (dict["widthMm"] as? NSNumber)?.doubleValue ?? 0
            let heightMm = (dict["heightMm"] as? NSNumber)?.doubleValue ?? 0
            let copies = (dict["copies"] as? NSNumber)?.intValue ?? 1
            let pagesJson = (dict["pagesJson"] as? String) ?? "[]"
            let optionsJson = (dict["optionsJson"] as? String) ?? "{}"
            sendIppPrint(job: job, ipPort: ip, widthMm: widthMm, heightMm: heightMm, copies: copies, pagesJson: pagesJson, optionsJson: optionsJson)
        } else if message.name == "pbPrintEscpr", let dict = message.body as? [String: Any] {
            let job = (dict["job"] as? String) ?? ""
            let ip = (dict["ip"] as? String) ?? ""
            let widthMm = (dict["widthMm"] as? NSNumber)?.doubleValue ?? 0
            let heightMm = (dict["heightMm"] as? NSNumber)?.doubleValue ?? 0
            let copies = (dict["copies"] as? NSNumber)?.intValue ?? 1
            let pagesJson = (dict["pagesJson"] as? String) ?? "[]"
            let optionsJson = (dict["optionsJson"] as? String) ?? "{}"
            sendEscprPrint(job: job, ipPort: ip, widthMm: widthMm, heightMm: heightMm, copies: copies, pagesJson: pagesJson, optionsJson: optionsJson)
        } else if message.name == "pbSave", let dict = message.body as? [String: Any] {
            // window.__PBLocal.driveAsync / saveImageAsync: write the file in the background, answer through window.__pbSaveResolve
            let id = (dict["id"] as? NSNumber)?.intValue ?? 0
            let op = (dict["op"] as? String) ?? ""
            let a = (dict["a"] as? String) ?? ""
            let b = (dict["b"] as? String) ?? ""
            saveQueue.async { [weak self] in
                let result: String = autoreleasepool {
                    if op == "drive" {
                        return PBLocal.shared.drive(body: a)
                    } else if op == "saveImage" {
                        return PBLocal.shared.saveImage(fileName: a, base64: b)
                    } else {
                        return "{\"ok\":false,\"error\":\"Unknown request\"}"
                    }
                }
                DispatchQueue.main.async {
                    guard let self = self, id != 0 else { return }
                    let literal = (try? JSONSerialization.data(withJSONObject: [result], options: []))
                        .flatMap { String(data: $0, encoding: .utf8) } ?? "[\"{}\"]"
                    self.webView?.evaluateJavaScript("window.__pbSaveResolve && window.__pbSaveResolve(\(id), (\(literal))[0]);", completionHandler: nil)
                }
            }
        } else if message.name == "pbShare", let dict = message.body as? [String: Any] {
            if (dict["op"] as? String) == "close" {
                guestShareSheet?.dismiss(animated: true)
                guestShareEnd?(true, false, "")      // a panel closed by the app does not report back by itself
            } else {
                openGuestShare(id: (dict["id"] as? NSNumber)?.intValue ?? 0, items: (dict["items"] as? [[String: Any]]) ?? [])
            }
        } else if message.name == "pbBt", let dict = message.body as? [String: Any] {
            // Bluetooth LE receipt printer (window.__BTBridge): answered later through window.__pbBtResolve
            BtPrinterBridge.shared.handle(
                id: (dict["id"] as? NSNumber)?.intValue ?? 0,
                op: (dict["op"] as? String) ?? "",
                args: (dict["args"] as? [String: Any]) ?? [:]
            )
        } else if message.name == "pbCam", let dict = message.body as? [String: Any] {
            let id = (dict["id"] as? NSNumber)?.intValue ?? 0
            let op = (dict["op"] as? String) ?? ""
            let args = (dict["args"] as? [String: Any]) ?? [:]

            let reply: ([String: Any]) -> Void = { [weak self] obj in
                guard id != 0 else { return }
                let json = (try? JSONSerialization.data(withJSONObject: obj, options: []))
                    .flatMap { String(data: $0, encoding: .utf8) } ?? "{\"ok\":false}"
                DispatchQueue.main.async {
                    self?.webView?.evaluateJavaScript("window.__pbCamResolve && window.__pbCamResolve(\(id), \(json));", completionHandler: nil)
                }
            }

            let spinArmBusy = isSpinArmOpen || isLanQrOpen || isGuestBridgeOpen || (presentedViewController is GuestBridgeViewController) || (presentedViewController is SpinArmViewController) || (presentedViewController is LanQrScannerViewController)

            switch op {
            case "list":
                reply(["ok": true, "devices": NativeCameraBridge.shared.listDevices()])
            case "open":
                if spinArmBusy {
                    reply(["ok": false, "name": "AbortError", "error": "360 Arm Camera is active."])
                    return
                }
                let devId = args["deviceId"] as? String
                let preset = (args["preset"] as? String) ?? "auto"
                NativeCameraBridge.shared.open(deviceId: devId, presetName: preset) { res in
                    reply(res)
                }
            case "stop":
                NativeCameraBridge.shared.stop {
                    reply(["ok": true])
                }
            case "capture":
                if spinArmBusy {
                    reply(["ok": false, "error": "360 Arm Camera is active."])
                    return
                }
                NativeCameraBridge.shared.capturePhoto { res in
                    reply(res)
                }
            case "layout":
                if spinArmBusy { return }
                let visible = (args["visible"] as? Bool) ?? false
                let x = CGFloat((args["x"] as? NSNumber)?.doubleValue ?? 0)
                let y = CGFloat((args["y"] as? NSNumber)?.doubleValue ?? 0)
                let w = CGFloat((args["w"] as? NSNumber)?.doubleValue ?? 0)
                let h = CGFloat((args["h"] as? NSNumber)?.doubleValue ?? 0)
                let mirror = (args["mirror"] as? Bool) ?? false
                let radius = CGFloat((args["radius"] as? NSNumber)?.doubleValue ?? 0)
                let bg = args["bg"] as? String
                NativeCameraBridge.shared.updateLayout(visible: visible, x: x, y: y, w: w, h: h, mirror: mirror, radius: radius, bgHex: bg)
            case "filter":
                let f = (args["filter"] as? String) ?? "none"
                let soft = (args["softSkin"] as? Bool) ?? false
                NativeCameraBridge.shared.setFilter(filterKey: f, softSkin: soft)
            case "customLut":
                let lutId = (args["id"] as? String) ?? ""
                let size = (args["size"] as? NSNumber)?.intValue ?? 0
                let rgba = (args["rgba"] as? String) ?? ""
                NativeCameraBridge.shared.setCustomLut(id: lutId, dimension: size, rgbaBase64: rgba)
            case "prepareAudio":
                if spinArmBusy {
                    reply(["ok": false, "error": "360 Arm Camera is active."])
                    return
                }
                NativeCameraBridge.shared.prepareAudio { res in
                    reply(res)
                }
            case "releaseAudio":
                NativeCameraBridge.shared.releaseAudio {
                    reply(["ok": true])
                }
            case "startVideo":
                if spinArmBusy {
                    reply(["ok": false, "error": "360 Arm Camera is active."])
                    return
                }
                let maxW = (args["maxWidth"] as? NSNumber)?.intValue ?? 1280
                let br = (args["bitrate"] as? NSNumber)?.intValue ?? 2_200_000
                let mir = (args["mirror"] as? Bool) ?? false
                let f = (args["filter"] as? String) ?? "none"
                let soft = (args["softSkin"] as? Bool) ?? false
                NativeCameraBridge.shared.startVideoRecording(maxWidth: maxW, bitrate: br, mirror: mir, filter: f, softSkin: soft, framePng: (args["frame"] as? String) ?? "") { res in
                    reply(res)
                }
            case "stopVideo":
                NativeCameraBridge.shared.stopVideoRecording { res in
                    reply(res)
                }
            default:
                reply(["ok": false, "error": "Unknown camera command"])
            }
        } else if message.name == "pbSpinArm" {
            var ctx = PBLocal.SpinCloudContext()
            ctx.licence = AppLicence.shared.currentLicenceString() ?? ""
            ctx.mid = AppLicence.shared.machineId()
            ctx.standaloneAllowed = hasSpin360Entitlement()
            if let dict = message.body as? [String: Any] {
                ctx.folderKey = (dict["folderKey"] as? String) ?? ""
                ctx.eventName = (dict["eventName"] as? String) ?? ""
                ctx.driveFolderId = (dict["driveFolderId"] as? String) ?? ""
                ctx.opKey = (dict["opKey"] as? String) ?? ""
            }
            PBLocal.shared.spinContext = ctx
            openSpinArmCamera()
        } else if message.name == "pbLanHttp", let dict = message.body as? [String: Any] {
            handleLanHttpRequest(dict: dict)
        } else if message.name == "pbScanQr", let dict = message.body as? [String: Any] {
            let id = (dict["id"] as? NSNumber)?.intValue ?? 0
            let promptText = (dict["prompt"] as? String) ?? "Point camera at Laptop Print Station QR"
            openLanQrScanner(id: id, promptText: promptText)
        } else if message.name == "pbJoinWifi", let dict = message.body as? [String: Any] {
            handleJoinWifi(dict: dict)
        } else if message.name == "pbCheckPrinter", let dict = message.body as? [String: Any] {
            handleCheckPrinter(dict: dict)
        } else if message.name == "pbOrientation", let mode = message.body as? String {
            DispatchQueue.main.async { [weak self] in self?.applyOrientationLock(mode) }
        } else if message.name == "pbGuestBridge" {
            DispatchQueue.main.async { [weak self] in self?.openGuestBridge() }
        } else if message.name == "pbReloadBooth" {
            let clearOta = ((message.body as? [String: Any])?["clearOta"] as? Bool) ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                if clearOta && self.loadedViaOta { self.clearOtaCache() }
                self.navRetryCount = 0
                IccCameraHelper.shared.ensureListening(forceRestart: true)
                LocalShareServer.shared.ensureListening(forceRestart: false)
                PBRunInfo.willReload("the booth page asked for a reload")
                self.loadBooth()
            }
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        switch prompt {
        case "__PBLocal_drive_sync__":
            completionHandler(PBLocal.shared.drive(body: defaultText ?? "{}"))
        case "__PBLocal_lanBase_sync__":
            completionHandler(PBLocal.shared.lanBase())
        case "__PBLocal_localBase_sync__":
            completionHandler(PBLocal.shared.localBase())
        case "__PBLocal_roveInfo_sync__":
            completionHandler(PBLocal.shared.roveInfo())
        case "__PBLocal_roveScan_sync__":
            completionHandler(PBLocal.shared.roveScan())
        case "__PBLocal_roveTake_sync__":
            completionHandler(PBLocal.shared.roveTake(defaultText ?? ""))
        case "__PBLocal_deletePhotos_sync__":
            completionHandler(PBLocal.shared.deletePhotos(json: defaultText ?? "{}"))
        case "__PBLocal_isOnline_sync__":
            completionHandler(PBLocal.shared.isOnline() ? "1" : "0")
        case "__PBLocal_saveImage_sync__":
            if let raw = defaultText?.data(using: .utf8),
               let obj = (try? JSONSerialization.jsonObject(with: raw, options: [])) as? [String: Any] {
                let fn = (obj["fileName"] as? String) ?? "photobooth4u.png"
                let b64 = (obj["base64"] as? String) ?? ""
                completionHandler(PBLocal.shared.saveImage(fileName: fn, base64: b64))
            } else {
                completionHandler("{\"ok\":false,\"error\":\"Bad image payload\"}")
            }
        case "__PBVoice_voices_sync__":
            completionHandler(VoiceBridge.shared.voicesJson(lang: defaultText ?? "en"))
        case "__PBPrint_sync__":
            completionHandler(handleNativePrint(payloadJson: defaultText ?? "{}"))
        case "__PBPrint_saved_sync__":
            completionHandler(savedAirPrintJson())
        case "__PBNet_list_sync__":
            completionHandler(tcpPrintersListJson())
        case "__PBNet_scan_sync__":
            completionHandler(startNetPrinterScan())
        case "__PBNet_addByIp_sync__":
            completionHandler(addTcpPrinterByIp(defaultText ?? ""))
        case "__PBNet_forget_sync__":
            forgetTcpPrinter(defaultText ?? "")
            completionHandler("ok")
        case "__PBNet_shareLastJob_sync__":
            completionHandler(shareLastPrintJob())
        default:
            var done = false
            let finish: (String?) -> Void = { val in
                guard !done else { return }
                done = true
                completionHandler(val)
            }
            guard let presenter = topAlertPresenter() else {
                finish(nil)
                return
            }
            let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
            alert.addTextField { $0.text = defaultText }
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
                finish(alert.textFields?.first?.text)
            })
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
                finish(nil)
            })
            presenter.present(alert, animated: true)
        }
    }

    private func topAlertPresenter() -> UIViewController? {
        guard view.window != nil else { return nil }
        var top: UIViewController = self
        while let next = top.presentedViewController {
            if next.isBeingDismissed { return nil }
            top = next
        }
        if top.isBeingPresented || top.isBeingDismissed { return nil }
        return top
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        var done = false
        let finish = {
            guard !done else { return }
            done = true
            completionHandler()
        }
        guard let presenter = topAlertPresenter() else {
            finish()
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in finish() })
        presenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        var done = false
        let finish: (Bool) -> Void = { val in
            guard !done else { return }
            done = true
            completionHandler(val)
        }
        guard let presenter = topAlertPresenter() else {
            finish(false)
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in finish(true) })
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in finish(false) })
        presenter.present(alert, animated: true)
    }

    @available(iOS 15.0, *)
    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        decisionHandler(.grant)
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // A link with a "download" name (a backup file, a saved photo, an exported list): download it, then offer the share sheet.
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let host = (url.host ?? "").lowercased()
        let path = url.path

        if host == "localhost" || host == "127.0.0.1" {
            let isGallery = path.hasPrefix("/e/") || path.hasPrefix("/o/")
            backToBoothBtn?.isHidden = !isGallery
            webView.scrollView.isScrollEnabled = true
            decisionHandler(.allow)
            return
        }

        if url.scheme == "http" || url.scheme == "https" {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            decisionHandler(.cancel)
            return
        }

        if let sch = url.scheme?.lowercased(), ["whatsapp", "sms", "mailto"].contains(sch) {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            decisionHandler(.cancel)
            return
        }

        decisionHandler(.allow)
    }

    // A response the web view cannot show (a zip, a PDF it was told to save) or one marked "attachment" is downloaded too.
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if let http = navigationResponse.response as? HTTPURLResponse,
           let disposition = http.value(forHTTPHeaderField: "Content-Disposition")?.lowercased(),
           disposition.contains("attachment") {
            decisionHandler(.download)
            return
        }
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    // MARK: - Downloads (WKDownload) -> share sheet

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
        activeDownloads.append(download)
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
        activeDownloads.append(download)
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("pb4u-download-\(UUID().uuidString)", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            completionHandler(nil)
            return
        }
        // Only the file name part, never a path the page could steer outside the folder.
        var name = (suggestedFilename as NSString).lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty || name == "." || name == ".." { name = "photobooth4u-file" }
        let dest = folder.appendingPathComponent(name)
        downloadFiles[ObjectIdentifier(download)] = dest
        completionHandler(dest)
    }

    func downloadDidFinish(_ download: WKDownload) {
        activeDownloads.removeAll { $0 === download }
        guard let file = downloadFiles.removeValue(forKey: ObjectIdentifier(download)) else { return }
        presentShareSheet(for: file)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        activeDownloads.removeAll { $0 === download }
        if let file = downloadFiles.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        let alert = UIAlertController(title: "Could not save the file", message: "The file could not be downloaded. Please try again.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        topAlertPresenter()?.present(alert, animated: true)
    }

    /// Setup > "Share last print file": hands the exact Epson job the iPad last sent (Caches/pb4u-last-print-job.prn) to the
    /// share sheet, so it can be emailed to support and opened with scripts/decode-escpr-job.mjs. Answers {"ok":…,"kb":…}.
    private func shareLastPrintJob() -> String {
        let src = EscprNet.lastJobFileUrl
        guard let sz = (try? FileManager.default.attributesOfItem(atPath: src.path))?[.size] as? NSNumber, sz.intValue > 0 else {
            return "{\"ok\":false,\"error\":\"No print file yet. Print a test page first.\"}"
        }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("pb4u-share-\(UUID().uuidString)", isDirectory: true)
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyyMMdd-HHmm"
        let mtime = ((try? FileManager.default.attributesOfItem(atPath: src.path))?[.modificationDate] as? Date) ?? Date()
        let dst = folder.appendingPathComponent("photobooth4u-print-job-\(fmt.string(from: mtime)).prn")
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: src, to: dst)
        } catch {
            return "{\"ok\":false,\"error\":\"Could not copy the print file.\"}"
        }
        DispatchQueue.main.async { [weak self] in self?.presentShareSheet(for: dst) }
        return "{\"ok\":true,\"kb\":\(sz.intValue / 1024)}"
    }

    private func presentShareSheet(for file: URL, attempt: Int = 0) {
        guard let presenter = topAlertPresenter() else {
            if attempt < 8 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
                    self?.presentShareSheet(for: file, attempt: attempt + 1)
                }
            } else {
                try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            }
            return
        }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        // On an iPad the share sheet is a pop-over: anchor it in the middle of the screen.
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
        presenter.present(sheet, animated: true)
    }

    // MARK: - AirDrop for guests

    /// Everything an app may take out of Apple's share panel, so a guest sees AirDrop and not this iPad's own Mail or Messages.
    /// (Apps installed on the iPad that take photos can still show up: iOS has no way to leave those out.)
    private static var guestShareExcluded: [UIActivity.ActivityType] {
        var out: [UIActivity.ActivityType] = [
            .postToFacebook, .postToTwitter, .postToWeibo, .postToTencentWeibo, .postToFlickr, .postToVimeo,
            .message, .mail, .print, .copyToPasteboard, .assignToContact, .saveToCameraRoll, .addToReadingList,
            .openInIBooks, .markupAsPDF
        ]
        if #available(iOS 15.4, *) { out.append(.sharePlay) }
        if #available(iOS 16.4, *) { out += [.addToHomeScreen, .collaborationInviteWithLink, .collaborationCopyLink] }
        return out
    }

    private func openGuestShare(id: Int, items: [[String: Any]]) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent("pb4u-airdrop-\(UUID().uuidString)", isDirectory: true)
            var files: [URL] = []
            for item in items {
                autoreleasepool {
                    // Already saved on this iPad: "slug/name", the fileId that PBLocal.drive answered.
                    if let ref = item["file"] as? String, let slash = ref.firstIndex(of: "/") {
                        if let event = PBLocal.shared.folderBySlug(String(ref[..<slash])),
                           let saved = PBLocal.shared.findFile(in: PBLocal.shared.dirOf(folder: event), name: String(ref[ref.index(after: slash)...])) {
                            files.append(saved)
                        }
                        return
                    }
                    let name = (((item["name"] as? String) ?? "photo.jpg") as NSString).lastPathComponent
                    guard let b64 = item["b64"] as? String,
                          let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters), !data.isEmpty else { return }
                    let dst = folder.appendingPathComponent(name)
                    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    if (try? data.write(to: dst)) != nil { files.append(dst) }
                }
            }
            DispatchQueue.main.async {
                guard let self = self else { return }
                var ended = false
                let finish: (Bool, Bool, String) -> Void = { [weak self] ok, sent, error in
                    guard !ended else { return }
                    ended = true
                    try? FileManager.default.removeItem(at: folder)
                    let json = "{\"ok\":\(ok),\"sent\":\(sent),\"error\":\"\(error)\"}"
                    self?.webView?.evaluateJavaScript("window.__pbShareResolve && window.__pbShareResolve(\(id), '\(json)');", completionHandler: nil)
                }
                guard !files.isEmpty, files.count == items.count else { return finish(false, false, "The file was not found.") }
                guard self.guestShareSheet == nil, let presenter = self.topAlertPresenter() else { return finish(false, false, "Another window is open.") }
                let sheet = UIActivityViewController(activityItems: files, applicationActivities: nil)
                sheet.excludedActivityTypes = ViewController.guestShareExcluded
                sheet.completionWithItemsHandler = { [weak self] activity, completed, _, _ in
                    guard let self = self else { return }
                    if completed || activity == nil {
                        self.guestShareEnd = nil
                        return finish(true, completed, "")
                    }
                    // Cancelled part way: the panel can stay open for another try. It ends here only when the panel has gone too.
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
                        guard let self = self, self.guestShareSheet?.presentingViewController == nil else { return }
                        self.guestShareEnd = nil
                        finish(true, false, "")
                    }
                }
                if let pop = sheet.popoverPresentationController {
                    pop.sourceView = self.view
                    pop.sourceRect = CGRect(x: self.view.bounds.midX, y: self.view.bounds.midY, width: 1, height: 1)
                    pop.permittedArrowDirections = []
                }
                self.guestShareSheet = sheet
                self.guestShareEnd = finish
                presenter.present(sheet, animated: true)
            }
        }
    }

    // MARK: - Pop-up links (window.open)

    // The page opens a few links in a new window (the pay-tickets page, the lifetime-code page, other websites). A web view
    // has no extra windows, so nothing happened. Websites now open in Safari; the booth's own website pages (the iPad only
    // serves the booth itself) open from the real website.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        let scheme = (url.scheme ?? "").lowercased()
        guard scheme == "http" || scheme == "https" else { return nil }
        let host = (url.host ?? "").lowercased()
        if host == "localhost" || host == "127.0.0.1" {
            let path = url.path
            if path.hasPrefix("/e/") || path.hasPrefix("/o/") {
                webView.load(navigationAction.request)      // a photo gallery: show it in this window (it has the Back to Booth button)
                return nil
            }
            if var parts = URLComponents(string: AppLicence.serverUrl) {
                parts.path = path
                parts.query = url.query
                if let site = parts.url { UIApplication.shared.open(site, options: [:], completionHandler: nil) }
            }
            return nil
        }
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
        return nil
    }

    // The page was (re)loaded: tell it whether the Bluetooth printer is still connected, sync cached native state,
    // and verify the booth JS finished binding "Tap to start" (auto-clearing broken OTA if boot aborted).
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        navRetryCount = 0
        navRetryWorkItem?.cancel()
        navRetryWorkItem = nil
        loadWatchdogWorkItem?.cancel()
        loadWatchdogWorkItem = nil
        bootVerifyWorkItem?.cancel()
        bootVerifyWorkItem = nil
        loadStartedAt = nil
        hideNativeReloadFallback()
        BtPrinterBridge.shared.pushState()
        pushCachedBridgeState()

        let verifyItem = DispatchWorkItem { [weak self] in
            guard let self = self, self.gateContainer == nil, let wv = self.webView, !wv.isLoading else { return }
            if UIApplication.shared.applicationState == .background { return }
            wv.evaluateJavaScript("window.__PB ? (window.__pbMainBooted === true && window.__pbStartBound === true ? 'ok' : 'broken') : 'other'") { [weak self] val, err in
                guard let self = self, self.gateContainer == nil else { return }
                let status = val as? String
                if status == "ok" || status == "other" {
                    self.bootRecoveryAttempts = 0
                    self.hideNativeReloadFallback()
                    return
                }
                if self.loadedViaOta {
                    self.clearOtaCache()
                    self.bootRecoveryAttempts = 0
                    IccCameraHelper.shared.ensureListening(forceRestart: true)
                    PBRunInfo.willReload("booth script did not start (update cleared)")
                    self.loadBooth()
                    return
                }
                if self.bootRecoveryAttempts < 2 {
                    self.bootRecoveryAttempts += 1
                    IccCameraHelper.shared.ensureListening(forceRestart: true)
                    LocalShareServer.shared.ensureListening(forceRestart: false)
                    PBRunInfo.willReload("booth script did not start, retried")
                    self.loadBooth()
                } else {
                    self.showNativeReloadFallback()
                }
            }
        }
        bootVerifyWorkItem = verifyItem
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0, execute: verifyItem)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        PBRunInfo.webProcessEnded()
        loadWatchdogWorkItem?.cancel()
        loadWatchdogWorkItem = nil
        bootVerifyWorkItem?.cancel()
        bootVerifyWorkItem = nil
        loadStartedAt = nil
        navRetryCount = 0
        NativeCameraBridge.shared.resetForPageReload()
        if UIApplication.shared.applicationState == .background {
            pendingReloadOnActive = true
            return
        }
        IccCameraHelper.shared.ensureListening(forceRestart: true)
        LocalShareServer.shared.ensureListening(forceRestart: false)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            guard let self = self, self.gateContainer == nil else { return }
            self.loadBooth()
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        recoverIfOtaFailed(error: error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        recoverIfOtaFailed(error: error)
    }

    private func recoverIfOtaFailed(error: Error) {
        let nsErr = error as NSError
        if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled { return }
        loadWatchdogWorkItem?.cancel()
        loadWatchdogWorkItem = nil
        bootVerifyWorkItem?.cancel()
        bootVerifyWorkItem = nil
        loadStartedAt = nil
        IccCameraHelper.shared.ensureListening(forceRestart: true)
        if loadedViaOta {
            clearOtaCache()
            PBRunInfo.willReload("booth update failed to load, cleared")
            loadBooth()
            return
        }
        guard gateContainer == nil else { return }
        guard navRetryCount < 5 else {
            showNativeReloadFallback()
            return
        }
        navRetryCount += 1
        let delays: [TimeInterval] = [0.35, 0.8, 1.5, 2.5, 4.0]
        let delay = delays[min(navRetryCount - 1, delays.count - 1)]
        navRetryWorkItem?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self = self, self.gateContainer == nil else { return }
            if UIApplication.shared.applicationState == .background {
                self.pendingReloadOnActive = true
                return
            }
            IccCameraHelper.shared.ensureListening(forceRestart: true)
            PBRunInfo.willReload("page failed to load, retry \(self.navRetryCount)")
            self.loadBooth()
        }
        navRetryWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
    }
}

// IPP over HTTP client (enum IppNet) lives in IppNetPrint.swift so both photobooth4u and RovingDSLRBridge share it.

// MARK: - Lightweight Native QR Scanner (Offline Print Station 1-Scan Pairing)

final class LanQrScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {

    var onResult: ((String?, String?) -> Void)?

    private let promptText: String
    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "com.photobooth4u.lan.qr", qos: .userInitiated)
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var currentPosition: AVCaptureDevice.Position = .back
    private var didFinish = false

    init(promptText: String) {
        self.promptText = promptText
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        self.promptText = "Point camera at Laptop Print Station QR"
        super.init(coder: coder)
    }

    override var prefersStatusBarHidden: Bool { return true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        let preview = AVCaptureVideoPreviewLayer(session: session)
        preview.videoGravity = .resizeAspectFill
        preview.frame = view.bounds
        view.layer.addSublayer(preview)
        previewLayer = preview

        let reticle = UIView()
        reticle.layer.borderColor = UIColor(red: 0.18, green: 0.65, blue: 0.42, alpha: 1.0).cgColor
        reticle.layer.borderWidth = 3.0
        reticle.layer.cornerRadius = 18.0
        reticle.backgroundColor = .clear
        reticle.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(reticle)

        let promptWrap = UIView()
        promptWrap.backgroundColor = UIColor.black.withAlphaComponent(0.72)
        promptWrap.layer.cornerRadius = 12.0
        promptWrap.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(promptWrap)

        let prompt = UILabel()
        prompt.text = promptText
        prompt.font = UIFont.systemFont(ofSize: 15, weight: .bold)
        prompt.textColor = .white
        prompt.textAlignment = .center
        prompt.numberOfLines = 0
        prompt.translatesAutoresizingMaskIntoConstraints = false
        promptWrap.addSubview(prompt)

        let controls = UIStackView()
        controls.axis = .horizontal
        controls.spacing = 12
        controls.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(controls)

        let flipBtn = UIButton(type: .system)
        flipBtn.setTitle("Flip Camera", for: .normal)
        flipBtn.setTitleColor(.white, for: .normal)
        flipBtn.titleLabel?.font = UIFont.systemFont(ofSize: 15, weight: .bold)
        flipBtn.backgroundColor = UIColor.black.withAlphaComponent(0.75)
        flipBtn.layer.cornerRadius = 22.0
        flipBtn.layer.borderWidth = 1.0
        flipBtn.layer.borderColor = UIColor.white.withAlphaComponent(0.3).cgColor
        flipBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 18, bottom: 10, right: 18)
        flipBtn.addTarget(self, action: #selector(flipCameraTapped), for: .touchUpInside)
        controls.addArrangedSubview(flipBtn)

        let cancelBtn = UIButton(type: .system)
        cancelBtn.setTitle("Cancel", for: .normal)
        cancelBtn.setTitleColor(.white, for: .normal)
        cancelBtn.titleLabel?.font = UIFont.systemFont(ofSize: 15, weight: .bold)
        cancelBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 0.92)
        cancelBtn.layer.cornerRadius = 22.0
        cancelBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 22, bottom: 10, right: 22)
        cancelBtn.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)
        controls.addArrangedSubview(cancelBtn)

        NSLayoutConstraint.activate([
            reticle.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            reticle.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -16),
            reticle.widthAnchor.constraint(equalToConstant: 250),
            reticle.heightAnchor.constraint(equalToConstant: 250),

            promptWrap.bottomAnchor.constraint(equalTo: reticle.topAnchor, constant: -20),
            promptWrap.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            promptWrap.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            promptWrap.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24),

            prompt.topAnchor.constraint(equalTo: promptWrap.topAnchor, constant: 10),
            prompt.bottomAnchor.constraint(equalTo: promptWrap.bottomAnchor, constant: -10),
            prompt.leadingAnchor.constraint(equalTo: promptWrap.leadingAnchor, constant: 16),
            prompt.trailingAnchor.constraint(equalTo: promptWrap.trailingAnchor, constant: -16),

            controls.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
            controls.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            flipBtn.heightAnchor.constraint(equalToConstant: 44),
            cancelBtn.heightAnchor.constraint(equalToConstant: 44)
        ])

        startSession(position: .back)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
        updatePreviewOrientation()
    }

    private func updatePreviewOrientation() {
        guard let conn = previewLayer?.connection, conn.isVideoOrientationSupported,
              let io = view.window?.windowScene?.interfaceOrientation else { return }
        switch io {
        case .landscapeLeft: conn.videoOrientation = .landscapeLeft
        case .landscapeRight: conn.videoOrientation = .landscapeRight
        case .portraitUpsideDown: conn.videoOrientation = .portraitUpsideDown
        default: conn.videoOrientation = .portrait
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        stopAndCleanupSession()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if !didFinish && (isBeingDismissed || presentingViewController == nil) {
            didFinish = true
            let cb = onResult
            onResult = nil
            cb?(nil, nil)
        }
    }

    private func finishWith(value: String?, error: String?) {
        guard !didFinish else { return }
        didFinish = true
        stopAndCleanupSession()
        let cb = onResult
        onResult = nil
        dismiss(animated: true) {
            cb?(value, error)
        }
    }

    private func pickDevice(for position: AVCaptureDevice.Position) -> AVCaptureDevice? {
        if let dev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position) {
            return dev
        }
        let fallback: AVCaptureDevice.Position = (position == .back) ? .front : .back
        if let dev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: fallback) {
            currentPosition = fallback
            return dev
        }
        return AVCaptureDevice.default(for: .video)
    }

    private func startSession(position: AVCaptureDevice.Position) {
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            self.currentPosition = position
            guard let device = self.pickDevice(for: position),
                  let input = try? AVCaptureDeviceInput(device: device) else {
                DispatchQueue.main.async { [weak self] in
                    self?.finishWith(value: nil, error: "No camera available to scan QR.")
                }
                return
            }
            self.session.beginConfiguration()
            for oldIn in self.session.inputs { self.session.removeInput(oldIn) }
            for oldOut in self.session.outputs { self.session.removeOutput(oldOut) }
            if self.session.canAddInput(input) {
                self.session.addInput(input)
            }
            let meta = AVCaptureMetadataOutput()
            if self.session.canAddOutput(meta) {
                self.session.addOutput(meta)
                meta.setMetadataObjectsDelegate(self, queue: DispatchQueue.main)
                if meta.availableMetadataObjectTypes.contains(.qr) {
                    meta.metadataObjectTypes = [.qr]
                }
            }
            self.session.commitConfiguration()
            if !self.session.isRunning {
                self.session.startRunning()
            }
            DispatchQueue.main.async { [weak self] in
                self?.updatePreviewOrientation()
            }
        }
    }

    private func stopAndCleanupSession() {
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            if self.session.isRunning {
                self.session.stopRunning()
            }
            self.session.beginConfiguration()
            for oldIn in self.session.inputs { self.session.removeInput(oldIn) }
            for oldOut in self.session.outputs { self.session.removeOutput(oldOut) }
            self.session.commitConfiguration()
        }
    }

    @objc private func flipCameraTapped() {
        guard !didFinish else { return }
        sessionQueue.async { [weak self] in
            guard let self = self else { return }
            let next: AVCaptureDevice.Position = (self.currentPosition == .back) ? .front : .back
            self.startSession(position: next)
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
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        finishWith(value: val, error: nil)
    }

    @objc private func cancelTapped() {
        finishWith(value: nil, error: nil)
    }
}
