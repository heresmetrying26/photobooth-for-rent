import UIKit
import AVFoundation
import CoreMotion
import AudioToolbox
import Photos
import PhotosUI
import UniformTypeIdentifiers

/// Native 360 Arm Camera Companion & Standalone 360 Booth Mode.
/// Mounts on the spinning 360 arm, reads CoreMotion rotation rate at 50 Hz,
/// supports guided "Configure Sensitivity" calibration, records 1080p 60/120 fps,
/// and either renders on-device (PNG overlay + slow-mo/speed ramp + music -> local /station Sharing Station)
/// or streams raw clips offline over local booth Wi-Fi to the desktop 360 Desk.
final class SpinArmViewController: UIViewController,
    AVCaptureFileOutputRecordingDelegate,
    AVCaptureMetadataOutputObjectsDelegate,
    URLSessionDataDelegate,
    UIDocumentPickerDelegate,
    PHPickerViewControllerDelegate,
    UITextFieldDelegate,
    UIColorPickerViewControllerDelegate {

    // MARK: - Persistence Keys

    private enum Keys {
        static let sendUrl = "pb4u_spin_arm_url"
        static let startThresh = "pb4u_spin_arm_thresh"
        static let stopThresh = "pb4u_spin_arm_stop_thresh"
        static let threshCalibrated = "pb4u_spin_arm_thresh_calibrated"
        static let calIntroSeen = "pb4u_spin_arm_cal_intro_seen"
        static let lens = "pb4u_spin_arm_lens"
        static let fps = "pb4u_spin_arm_fps"
        static let savePhotos = "pb4u_spin_arm_save_photos"
        static let standaloneMode = "pb4u_spin_standalone_mode"
        static let motionPreset = "pb4u_spin_sa_motion"
        static let outputAspect = "pb4u_spin_sa_aspect"
        static let colorLook = "pb4u_spin_sa_look"
        static let overlayFile = "pb4u_spin_sa_overlay"
        static let musicFile = "pb4u_spin_sa_music"
        static let introFile = "pb4u_spin_sa_intro"
        static let outroFile = "pb4u_spin_sa_outro"
        static let overlayTitle = "pb4u_spin_sa_title"
        static let overlaySub = "pb4u_spin_sa_sub"
        static let saTrigger = "pb4u_spin_sa_trigger"
        static let saStopMode = "pb4u_spin_sa_stop"
        static let saFixedSec = "pb4u_spin_sa_fixed"
        static let saTailSec = "pb4u_spin_sa_tail"
        static let skipQuickShare = "pb4u_spin_sa_skip_share"
    }

    // MARK: - Desk Synced Settings & State Machine

    private struct ArmConfig: Equatable {
        var trigger: String = "arm"       // "arm" | "manual" | "desk"
        var stopMode: String = "follow"   // "follow" | "fixed"
        var fixedSec: Double = 10.0
        var tailSec: Double = 1.5
        var maxSec: Double = 30.0
        var cooldownSec: Double = 4.0
        var fps: Int = 60
    }

    private enum ArmPhase: String {
        case idle
        case calibrating
        case recording
        case rendering
        case cooldown
    }

    private enum PickerKind {
        case overlayFile
        case musicFile
        case endClipFile
    }

    private enum CalStep {
        case still
        case spin
    }

    private enum LensChoice: String {
        case ultrawide
        case wide
        case front
        case gopro

        var label: String {
            switch self {
            case .ultrawide: return "0.5×"
            case .wide: return "1×"
            case .front: return "Front"
            case .gopro: return "GoPro"
            }
        }
    }

    var onDismiss: (() -> Void)?

    // MARK: - Runtime State (Main Thread)

    private var sendUrl: String = ""
    private var deskConnected: Bool = false
    private var deskLaptopName: String = ""
    private var armConfig = ArmConfig()
    private var lastConfigSig: String = ""

    private var phase: ArmPhase = .idle
    private var isPairingScan: Bool = false
    private var isSettingsOpen: Bool = false
    private var isScreenLocked: Bool = false
    private var aeAfLocked: Bool = false

    // Standalone 360 Mode state
    private var isStandaloneMode: Bool = true
    private var studioLook: SpinStudioLook = SpinStudioLook()
    private var savedPresets: [SpinSavedPreset] = []
    private var isStudioSheetOpen: Bool = false
    private var isCleanPreview: Bool = false
    private var cleanPreviewReturnToStudio: Bool = false
    private var lastPreviewStageSig: String = ""
    private var isCloudSyncing: Bool = false
    private var colorPickerCallback: ((UIColor) -> Void)?
    private var saMotion: SpinRenderer.MotionPreset {
        get { SpinRenderer.MotionPreset(compatibleRaw: studioLook.preset) }
        set { studioLook.applyMotionPreset(newValue.rawValue) }
    }
    private var saAspect: SpinRenderer.OutputAspect {
        get { SpinRenderer.OutputAspect(rawValue: studioLook.orient) ?? .portrait9x16 }
        set { studioLook.orient = newValue.rawValue }
    }
    private var saLook: SpinRenderer.ColorLook {
        get { SpinRenderer.ColorLook(compatibleRaw: studioLook.lut) }
        set { studioLook.lut = newValue.rawValue }
    }
    private var saOverlayFilename: String = ""
    private var saOverlayImage: UIImage? = nil
    private var saMusicFilename: String = ""
    // Intro / outro clips (this device only, used with every look)
    private var saEndClipFiles: [SpinStudioSheetView.EndClipSlot: String] = [:]
    private var endClipPickSlot: SpinStudioSheetView.EndClipSlot = .intro
    private weak var endClipPhotoPicker: PHPickerViewController?
    private var endClipPreparing: SpinStudioSheetView.EndClipSlot? = nil
    private var saTitleText: String {
        get { studioLook.text1 }
        set { studioLook.text1 = newValue }
    }
    private var saSubText: String {
        get { studioLook.text2 }
        set { studioLook.text2 = newValue }
    }
    /// What the Settings title boxes showed when last filled from the look (trimmed); commitTextFields writes only a change.
    private var saTextShown: (String, String) = ("", "")
    private var saTrigger: String = "manual"
    private var saStopMode: String = "follow"
    private var saFixedSec: Double = 8.0
    private var saTailSec: Double = 1.5     // follow-arm stop: seconds recorded after the arm stops (0.5 = busy events)
    private var skipQuickSharePopup: Bool = false
    private var activePickerKind: PickerKind = .overlayFile
    private var isQuickSharePresented: Bool = false
    private weak var activeQuickShareVC: SpinQuickShareViewController?
    private var renderProgress: Float = 0.0
    // Non-blocking background render queue (used when Send straight to Sharing Station is ON)
    private var bgRenderQueue: [(URL, SpinRenderer.Options)] = []
    private var isBgRendering: Bool = false
    private var bgRenderPct: Int = 0
    private var thermalThrottled: Bool = false
    private var thermalObserver: NSObjectProtocol?
    private var hydratedOverlayKey: String = ""
    private var lastLiveOverlaySig: String = ""
    private var overlayPreviewGen: Int = 0
    private let overlayPreviewQueue = DispatchQueue(label: "com.photobooth4u.spinarm.preview", qos: .userInitiated)

    private var lensChoice: LensChoice = .ultrawide

    // GoPro as the 360 camera (lens "GoPro"), over the GoPro's own Wi-Fi. The GoPro records on its own card; when the spin ends
    // the clip is copied to this device and goes through the same render / upload path as a clip from the built-in camera.
    // This screen shows no live picture from the GoPro (frame the shot on the GoPro's own screen).
    private let gopro = SpinGoProCamera()
    private let goproQueue = DispatchQueue(label: "com.photobooth4u.spinarm.gopro", qos: .userInitiated)
    private var goproReady = false
    private var goproConnecting = false
    private var goproRecording = false     // the GoPro is recording a spin
    private var goproBusy = false          // the last clip is still being stopped / copied
    private var goproCopyPct = 0
    private var goproMisses = 0
    private var goproStatus = ""
    private var goproTimer: Timer?
    private let goproPanel = UIView()
    private let goproTitleLabel = UILabel()
    private let goproInfoLabel = UILabel()
    private var goproMode: Bool { lensChoice == .gopro && !isPairingScan }
    private var targetFps: Int = 60
    private var activeFps: Int = 60
    private var saveToPhotos: Bool = false

    private var startThresholdDps: Double = 25.0
    private var stopThresholdDps: Double = 11.0
    private var isThresholdCalibrated: Bool = false
    private var hasSeenCalibrationIntro: Bool = false
    private var smoothedDps: Double = 0.0

    // Motion trigger & auto-stop tracking
    private var aboveThresholdSince: CFTimeInterval?
    private var recordingStartedAt: CFTimeInterval = 0
    // Worked out when a recording starts (planRecordingLength): a time button decides by itself, in Follow the look's video length helps.
    private var recFixedSec: Double = 8.0
    private var recMaxSec: Double = 30.0
    private var recNeedSec: Double = 0.0             // what the look's video length needs; 0 = Auto
    private var recHint = ""
    private var recCameraRolling = false             // the camera really records: the seconds count from there
    private var recArmTurned = false                 // Follow: this recording has seen the arm turn
    private var recTurnSince: CFTimeInterval?
    private var belowStopSince: CFTimeInterval?
    private var tailStartAt: CFTimeInterval?
    private var cooldownStartedAt: CFTimeInterval = 0
    private var stillSince: CFTimeInterval?

    // Back-to-back guests (2026-12-13: videos were lost when guests spun one after another). The next guest's spin
    // starts a new video as soon as the camera has finished the last file and the arm slowed down once since that
    // stop, instead of waiting for the full cooldown (4 s + arm standing still), which ignored spins for up to 14 s.
    // scripts/simulate-360-back-to-back.mjs checks these rules.
    private static let minGapAfterStopSec: CFTimeInterval = 1.0
    private var lastStopAt: CFTimeInterval = 0
    private var armSlowedSinceStop = true
    private var pendingStartReason: String?        // Start pressed while the camera was still finishing the last file
    private var currentRecordingURL: URL?
    private var recordingStopRequested = false
    private var onScreenRenderMovedToBackground = false
    /// Raw clips being rendered right now, kept across screens so a reopened screen never renders one twice.
    private static var rawClipsInFlight = Set<String>()

    /// A saved video whose QR screen the guest has not seen: it finished rendering in the background, or a new spin
    /// closed its QR screen. The "Show QR" card opens it (only useful between spins: the phone is on the arm).
    private struct ReadyShare {
        let videoURL: URL
        let pageUrl: String
        let eventTitle: String
        let slug: String
        let filename: String
    }
    private var readyShare: ReadyShare?     // newest one waiting behind the card
    private var shownShare: ReadyShare?     // the one the open Quick Share screen shows
    private let readyShareBtn = UIButton(type: .system)

    // Calibration wizard tracking
    private var calStep: CalStep = .still
    private var calStepStartedAt: CFTimeInterval = 0
    private var calStillSamples: [Double] = []
    private var calSpinSamples: [Double] = []

    // Capture & Upload tracking
    private var sentCount: Int = 0
    private var activeUploadPct: Int = 0
    private var isUploadingNow: Bool = false
    private var uploadQueue: [URL] = []
    private var currentUploadFile: URL?
    private var currentUploadRetries: Int = 0
    private var currentUploadResponseData = Data()
    private var didCreateUploadSession: Bool = false
    private lazy var uploadSession: URLSession = {
        didCreateUploadSession = true
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 300
        return URLSession(configuration: cfg, delegate: self, delegateQueue: .main)
    }()

    // MARK: - AVFoundation & CoreMotion

    private let camQueue = DispatchQueue(label: "com.photobooth4u.spinarm.cam", qos: .userInitiated)
    private let session = AVCaptureSession()
    private var previewLayer: AVCaptureVideoPreviewLayer!
    private var currentDevice: AVCaptureDevice?
    private var currentVideoInput: AVCaptureDeviceInput?
    private var audioInput: AVCaptureDeviceInput?
    private let movieOutput = AVCaptureMovieFileOutput()
    private var metadataOutput: AVCaptureMetadataOutput?
    private var rotationCoordinatorObj: AnyObject?
    private var rotationObserverPreview: NSKeyValueObservation?
    private var rotationObserverCapture: NSKeyValueObservation?
    private var orientationObserver: NSObjectProtocol?
    private var sessionRuntimeObserver: NSObjectProtocol?
    private var sessionInterruptedObserver: NSObjectProtocol?
    private var sessionInterruptionEndedObserver: NSObjectProtocol?
    private var cameraRecoveryWorkItem: DispatchWorkItem?
    private var isSessionConfigured = false
    private var hasBootedCameraAndSensors = false
    private var hasRequestedAudioOnce = false

    private let motionManager = CMMotionManager()
    private let motionOpQueue: OperationQueue = {
        let q = OperationQueue()
        q.name = "com.photobooth4u.spinarm.motion"
        q.maxConcurrentOperationCount = 1
        return q
    }()
    private var heartbeatTimer: Timer?
    private var heartbeatInFlightCount = 0
    private var recClockTimer: Timer?
    private var toastWorkItem: DispatchWorkItem?
    private var hasTornDown = false
    // "Stop & Exit" / Close while a clip is recording or rendering: keep the screen open until the clip is safely saved.
    private var exitAfterSave = false
    private var exitFallbackWork: DispatchWorkItem?
    private var prevIdleTimerDisabled: Bool = false
    private var prevBatteryMonitoring: Bool = false

    // MARK: - UI Elements

    private let previewContainer = UIView()
    private let previewStageBox = UIView()
    private let liveFxPreviewView = SpinLiveFxPreviewView()
    private let overlayPreviewView = UIImageView()
    private let studioSheet = SpinStudioSheetView()
    private let cleanPreviewOverlay = UIView()
    private let bgRenderPill = UILabel()
    private let topBar = UIView()
    private let connPill = UILabel()
    private let lensSeg = UISegmentedControl(items: ["0.5×", "1×", "Front", "GoPro"])
    private let fpsBadge = UILabel()
    private let aeLockBtn = UIButton(type: .system)
    private let settingsBtn = UIButton(type: .system)
    private let closeBtn = UIButton(type: .system)

    private let centerOverlay = UIView()
    private let centerIconLabel = UILabel()
    private let centerTitleLabel = UILabel()
    private let centerSubLabel = UILabel()
    private let centerProg = UIProgressView(progressViewStyle: .default)
    private let centerCancelBtn = UIButton(type: .system)

    private let toastLabel = UILabel()
    private let focusReticle = UIView()

    // QR Scan overlay
    private let qrOverlay = UIView()
    private let qrBoxView = UIView()
    private let qrTitleLabel = UILabel()
    private let qrManualBtn = UIButton(type: .system)
    private let qrCancelBtn = UIButton(type: .system)

    // Bottom HUD
    private let bottomBar = UIView()
    private let stateBanner = UILabel()
    private let meterTrack = UIView()
    private let meterFill = UIView()
    private var meterFillWidth: NSLayoutConstraint!
    private let meterThreshMark = UIView()
    private var meterThreshLeading: NSLayoutConstraint!
    private let meterValueLabel = UILabel()
    private let calBtn = UIButton(type: .system)
    private let recBtn = UIButton(type: .system)
    private let lockBtn = UIButton(type: .system)
    private let pairBtn = UIButton(type: .system)
    private let lookQuickRow = UIStackView()
    private let lookQuickBtn = UIButton(type: .system)
    private let previewHudBtn = UIButton(type: .system)
    private let pendingBtn = UIButton(type: .system)

    // Settings Sheet
    private let settingsOverlay = UIView()
    private let settingsCard = UIView()
    private let settingsScroll = UIScrollView()
    private let modeSeg = UISegmentedControl(items: ["Standalone 360", "Laptop Desk"])
    private let standaloneSettingsStack = UIStackView()
    private let deskSettingsStack = UIStackView()
    private let motionMenuBtn = UIButton(type: .system)
    private let aspectSeg = UISegmentedControl(items: ["9:16", "1:1", "16:9"])
    private let lookMenuBtn = UIButton(type: .system)
    private let overlayThumbView = UIImageView()
    private let overlayStatusLabel = UILabel()
    private let saTitleField = UITextField()
    private let saSubField = UITextField()
    private let musicStatusLabel = UILabel()
    private let saTriggerSeg = UISegmentedControl(items: ["Auto Spin", "Manual"])
    private let saStopSeg = UISegmentedControl(items: ["Follow", "8s", "12s", "15s", "20s", "25s", "30s", "45s"])
    private static let fixedTimes: [Double] = [8.0, 12.0, 15.0, 20.0, 25.0, 30.0, 45.0]     // the segments after "Follow"
    private let saLengthNote = UILabel()
    private let saFpsSeg = UISegmentedControl(items: ["60 FPS", "120 FPS"])
    private let saTailLabel = UILabel()
    private let saTailSeg = UISegmentedControl(items: ["Normal (1.5 s)", "Quick (0.5 s)"])
    private let skipShareSwitch = UISwitch()
    private let threshSlider = UISlider()
    private let threshReadoutLabel = UILabel()
    private let liveGyroSettingsLabel = UILabel()
    private let savePhotosSwitch = UISwitch()

    // Online mode (standalone 360 app only, see SpinOnline.swift)
    private let onlineStack = UIStackView()
    private let onlineSwitch = UISwitch()
    private let onlineNameRow = UIStackView()
    private let onlineNameField = UITextField()
    private let onlineStatusLabel = UILabel()
    private var onlineTimer: Timer?
    private var onlineTag = ""      // the cloud on the camera screen's bottom line
    private let deskCfgSummaryLabel = UILabel()
    private let settingsPendingBtn = UIButton(type: .system)
    private let updateStatusLabel = UILabel()
    private let checkUpdateBtn = UIButton(type: .system)
    private let downloadUpdateBtn = UIButton(type: .system)
    private var pendingUpdateInfo: (url: String, version: String)? = nil
    private var isCheckingUpdate = false

    // Sharing Station QR Modal
    private let stationOverlay = UIView()
    private let stationQrView = UIImageView()
    private let stationUrlLabel = UILabel()
    private let stationWifiBtn = UIButton(type: .system)

    // Screen Lock Shield
    private let lockOverlay = UIView()
    private let lockStatusLabel = UILabel()
    private let lockHintLabel = UILabel()

    // First-open Calibration Intro Modal
    private let calIntroOverlay = UIView()

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }

    // MARK: - Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        loadPreferences()
        buildUI()
        NotificationCenter.default.addObserver(self, selector: #selector(didReceivePairLink(_:)), name: Self.pairLinkNotification, object: nil)
        refreshLensSegments()
        refreshPendingQueueFromDisk()
        // After the camera has started, so the first render does not compete with camera start-up.
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in self?.queueLeftoverStandaloneClips() }

        NotificationCenter.default.addObserver(self, selector: #selector(handleOrientationDidChange), name: UIDevice.orientationDidChangeNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(handleKeyboardNotification(_:)), name: UIResponder.keyboardWillShowNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(handleKeyboardNotification(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
        orientationObserver = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.syncOrientationIfIdle()
            self?.ensureCameraRunningIfNeeded()
            self?.syncTemplatesFromCloud(forceApply: false, silent: true)
            SpinOnline.shared.start()
        }
        thermalObserver = NotificationCenter.default.addObserver(forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
            self?.handleThermalStateChanged()
        }
        handleThermalStateChanged()
        sessionRuntimeObserver = NotificationCenter.default.addObserver(forName: AVCaptureSession.runtimeErrorNotification, object: session, queue: .main) { [weak self] _ in
            self?.scheduleCameraRecovery(reconfigure: true)
        }
        sessionInterruptedObserver = NotificationCenter.default.addObserver(forName: AVCaptureSession.wasInterruptedNotification, object: session, queue: .main) { [weak self] _ in
            self?.cameraRecoveryWorkItem?.cancel()
        }
        sessionInterruptionEndedObserver = NotificationCenter.default.addObserver(forName: AVCaptureSession.interruptionEndedNotification, object: session, queue: .main) { [weak self] _ in
            self?.scheduleCameraRecovery(reconfigure: false)
        }

        requestPermissionsAndStart()
        SpinOnline.shared.start()
        if SpinOnline.available {
            onlineTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.refreshOnlineStatus() }
        }
        checkForAppUpdate(manual: false)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        prevIdleTimerDisabled = UIApplication.shared.isIdleTimerDisabled
        prevBatteryMonitoring = UIDevice.current.isBatteryMonitoringEnabled
        UIApplication.shared.isIdleTimerDisabled = true
        UIDevice.current.isBatteryMonitoringEnabled = true
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        previewLayer?.frame = previewContainer.bounds
        CATransaction.commit()
        syncOrientationIfIdle()
        ensureCameraRunningIfNeeded()
        showCalibrationIntroIfNeeded()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        previewLayer?.frame = previewContainer.bounds
        CATransaction.commit()
        updateMeterLayout()
        layoutLivePreviewStage()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if isBeingDismissed || isMovingFromParent {
            teardownRuntime()
            UIApplication.shared.isIdleTimerDisabled = prevIdleTimerDisabled
            UIDevice.current.isBatteryMonitoringEnabled = prevBatteryMonitoring
        }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        if let obs = orientationObserver { NotificationCenter.default.removeObserver(obs) }
        if let obs = thermalObserver { NotificationCenter.default.removeObserver(obs) }
        if let obs = sessionRuntimeObserver { NotificationCenter.default.removeObserver(obs) }
        if let obs = sessionInterruptedObserver { NotificationCenter.default.removeObserver(obs) }
        if let obs = sessionInterruptionEndedObserver { NotificationCenter.default.removeObserver(obs) }
        teardownRuntime()
    }

    private func teardownRuntime() {
        onlineTimer?.invalidate()
        onlineTimer = nil
        guard !hasTornDown else { return }
        hasTornDown = true
        exitFallbackWork?.cancel()
        exitFallbackWork = nil
        heartbeatTimer?.invalidate()
        heartbeatTimer = nil
        recClockTimer?.invalidate()
        recClockTimer = nil
        stopGoProTimer()
        if goproRecording {
            // The screen closed while the GoPro was recording: stop it (the clip stays on the GoPro's card).
            goproRecording = false
            let g = gopro
            goproQueue.async { g.stopRecording() }
        }
        toastWorkItem?.cancel()
        toastWorkItem = nil
        cameraRecoveryWorkItem?.cancel()
        cameraRecoveryWorkItem = nil
        liveFxPreviewView.stopLink()
        studioSheet.stopPreviewAudio()
        if let obs = thermalObserver {
            NotificationCenter.default.removeObserver(obs)
            thermalObserver = nil
        }
        if let obs = sessionRuntimeObserver {
            NotificationCenter.default.removeObserver(obs)
            sessionRuntimeObserver = nil
        }
        if let obs = sessionInterruptedObserver {
            NotificationCenter.default.removeObserver(obs)
            sessionInterruptedObserver = nil
        }
        if let obs = sessionInterruptionEndedObserver {
            NotificationCenter.default.removeObserver(obs)
            sessionInterruptionEndedObserver = nil
        }
        motionManager.stopDeviceMotionUpdates()
        motionManager.stopGyroUpdates()
        rotationObserverPreview?.invalidate()
        rotationObserverPreview = nil
        rotationObserverCapture?.invalidate()
        rotationObserverCapture = nil
        rotationCoordinatorObj = nil
        if didCreateUploadSession {
            uploadSession.invalidateAndCancel()
        }

        let sess = session
        let mov = movieOutput
        camQueue.async {
            if mov.isRecording {
                mov.stopRecording()
            }
            if sess.isRunning {
                sess.stopRunning()
            }
        }
    }

    // MARK: - Preferences & Storage

    private func loadPreferences() {
        let ud = UserDefaults.standard
        sendUrl = Self.normalizeSendUrl(ud.string(forKey: Keys.sendUrl) ?? "") ?? ""
        let hasSavedThresh = ud.object(forKey: Keys.startThresh) != nil
        if ud.object(forKey: Keys.threshCalibrated) != nil {
            isThresholdCalibrated = ud.bool(forKey: Keys.threshCalibrated)
        } else {
            isThresholdCalibrated = hasSavedThresh
        }
        hasSeenCalibrationIntro = ud.bool(forKey: Keys.calIntroSeen) || isThresholdCalibrated
        let st = ud.double(forKey: Keys.startThresh)
        if st >= 10 && st <= 120 { startThresholdDps = st }
        let sp = ud.double(forKey: Keys.stopThresh)
        if sp >= 4 && sp < startThresholdDps { stopThresholdDps = sp }
        else { stopThresholdDps = max(5.0, startThresholdDps * 0.45) }

        if let rawLens = ud.string(forKey: Keys.lens), let lc = LensChoice(rawValue: rawLens) {
            lensChoice = lc
        }
        let savedFps = ud.integer(forKey: Keys.fps)
        if [30, 60, 120].contains(savedFps) { targetFps = savedFps }
        saveToPhotos = ud.bool(forKey: Keys.savePhotos)

        if !PBLocal.shared.spinContext.standaloneAllowed {
            isStandaloneMode = false
        } else if ud.object(forKey: Keys.standaloneMode) != nil {
            isStandaloneMode = ud.bool(forKey: Keys.standaloneMode)
        } else {
            isStandaloneMode = sendUrl.isEmpty
        }

        savedPresets = SpinCloudSync.shared.loadSavedPresets()
        if let savedLook = SpinCloudSync.shared.loadLocalLook() {
            studioLook = savedLook
        } else {
            var migrated = SpinStudioLook()
            if let rawMot = ud.string(forKey: Keys.motionPreset) {
                migrated.applyMotionPreset(rawMot)
            }
            if let rawAsp = ud.string(forKey: Keys.outputAspect), ["portrait", "square", "landscape"].contains(rawAsp) {
                migrated.orient = rawAsp
            }
            if let rawLk = ud.string(forKey: Keys.colorLook) {
                migrated.lut = SpinStudioLook.normalizeLutId(rawLk)
            }
            let legacyTitle = ud.string(forKey: Keys.overlayTitle) ?? ""
            migrated.text1 = legacyTitle.isEmpty ? PBLocal.shared.spinContext.eventName : legacyTitle
            migrated.text2 = ud.string(forKey: Keys.overlaySub) ?? ""
            if !(ud.string(forKey: Keys.overlayFile) ?? "").isEmpty {
                migrated.frameStyle = "custom"
                migrated.overlay = true
            }
            studioLook = migrated
            SpinCloudSync.shared.saveLocalLook(studioLook)
        }

        saOverlayFilename = ud.string(forKey: Keys.overlayFile) ?? ""
        hydrateOverlayImageFromState()
        saMusicFilename = ud.string(forKey: Keys.musicFile) ?? ""
        if !saMusicFilename.isEmpty {
            let mu = PBLocal.shared.overlaysDirectory().appendingPathComponent(saMusicFilename)
            if !FileManager.default.fileExists(atPath: mu.path) {
                saMusicFilename = ""
            }
        }
        loadEndClips()
        if let stTrig = ud.string(forKey: Keys.saTrigger), ["arm", "manual"].contains(stTrig) {
            saTrigger = (stTrig == "arm" && !isThresholdCalibrated) ? "manual" : stTrig
        } else {
            saTrigger = "manual"
        }
        if let stStop = ud.string(forKey: Keys.saStopMode), ["follow", "fixed"].contains(stStop) {
            saStopMode = stStop
        }
        let fx = ud.double(forKey: Keys.saFixedSec)
        if fx >= 4 && fx <= 45 { saFixedSec = fx }
        saTailSec = ud.double(forKey: Keys.saTailSec) == 0.5 ? 0.5 : 1.5
        skipQuickSharePopup = ud.bool(forKey: Keys.skipQuickShare)

        if isStandaloneMode {
            armConfig.trigger = saTrigger
            armConfig.stopMode = saStopMode
            armConfig.fixedSec = saFixedSec
            armConfig.tailSec = saTailSec
        }
    }

    private func saveThresholds() {
        let ud = UserDefaults.standard
        ud.set(startThresholdDps, forKey: Keys.startThresh)
        ud.set(stopThresholdDps, forKey: Keys.stopThresh)
        ud.set(isThresholdCalibrated, forKey: Keys.threshCalibrated)
        if isThresholdCalibrated {
            hasSeenCalibrationIntro = true
            ud.set(true, forKey: Keys.calIntroSeen)
        }
    }

    static let pairLinkNotification = Notification.Name("pb4u_spin_arm_pair_link")

    /// The laptop's send page opened this app with its address (`pb4uarm://pair?u=http://<laptop>:47777/send/<token>`), so the QR
    /// can be scanned with the normal iPhone camera. Only an address on the booth's own network is accepted.
    static func acceptPairLink(_ link: URL) {
        guard link.scheme?.lowercased() == "pb4uarm",
              let raw = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "u" })?.value,
              let base = normalizeSendUrl(raw),
              let host = URL(string: base)?.host?.lowercased(),
              host.hasSuffix(".local") || host.range(of: #"^(10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))(\.\d{1,3}){2,3}$"#, options: .regularExpression) != nil
        else { return }
        UserDefaults.standard.set(base, forKey: Keys.sendUrl)
        UserDefaults.standard.set(false, forKey: Keys.standaloneMode)
        NotificationCenter.default.post(name: pairLinkNotification, object: base)
    }

    @objc private func didReceivePairLink(_ note: Notification) {
        guard let base = note.object as? String else { return }
        guard phase != .recording else {
            // Saved: used the next time this screen opens.
            showToast("Recording now. Scan the laptop QR again when it is finished.")
            return
        }
        sendUrl = base
        isStandaloneMode = false
        lastConfigSig = ""
        isPairingScan = false
        updateQRScanVisibility()
        verifyPairAndFetchConfig(url: base, silent: false)
        configureCameraSession()
        refreshSettingsUI()
        updateUIState()
    }

    private static func normalizeSendUrl(_ raw: String) -> String? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        if !s.lowercased().hasPrefix("http://") && !s.lowercased().hasPrefix("https://") {
            s = "http://" + s
        }
        let pattern = #"^(https?://[^/\s]+/send/[A-Za-z0-9]+)"#
        guard let range = s.range(of: pattern, options: .regularExpression) else { return nil }
        return String(s[range])
    }

    private func pendingDirectory() -> URL {
        // Not in Documents: the Files app shows Documents (see PBLocal.internalRoot), and raw clips must not be touched there.
        let dir = PBLocal.internalRoot.appendingPathComponent("pb360_pending", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    /// Raw clips recorded on this phone (no laptop) wait here until rendered, apart from the laptop-upload clips above,
    /// so leftovers from a closed screen or a crash can be found and rendered instead of being lost.
    private func standalonePendingDirectory() -> URL {
        let dir = pendingDirectory().appendingPathComponent("standalone", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    /// Renders raw clips left from an earlier session (screen closed mid-queue, app closed or crashed).
    private func queueLeftoverStandaloneClips() {
        guard isStandaloneMode, !hasTornDown else { return }
        let files = (try? FileManager.default.contentsOfDirectory(at: standalonePendingDirectory(), includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? []
        let leftovers = files
            .filter { ["mov", "mp4", "m4v"].contains($0.pathExtension.lowercased()) }
            .filter { url in
                url != currentRecordingURL
                    && !Self.rawClipsInFlight.contains(url.path)
                    && !bgRenderQueue.contains(where: { $0.0 == url })
            }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
            .filter { url in
                // A clip cut off by a crash cannot be read: remove it instead of sending a broken video to the station.
                let ok = CMTimeGetSeconds(AVURLAsset(url: url).duration) > 0.5
                if !ok { try? FileManager.default.removeItem(at: url) }
                return ok
            }
        guard !leftovers.isEmpty else { return }
        hydrateOverlayImageFromState()
        for url in leftovers { bgRenderQueue.append((url, currentRenderOptions())) }
        showToast("Finishing \(leftovers.count) 360 video\(leftovers.count == 1 ? "" : "s") from earlier…")
        processNextBgRenderIfNeeded()
    }

    private func refreshPendingQueueFromDisk() {
        let dir = pendingDirectory()
        let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.creationDateKey], options: [.skipsHiddenFiles])) ?? []
        let videos = files.filter { ["mov", "mp4", "m4v"].contains($0.pathExtension.lowercased()) }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        for f in videos where !uploadQueue.contains(f) && currentUploadFile != f {
            uploadQueue.append(f)
        }
        updatePendingUI()
    }

    // MARK: - Permissions & Boot

    private func requestPermissionsAndStart() {
        let camStatus = AVCaptureDevice.authorizationStatus(for: .video)
        if camStatus == .authorized {
            bootCameraAndSensors()
        } else if camStatus == .notDetermined {
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    guard let self = self, !self.hasTornDown else { return }
                    if granted {
                        self.bootCameraAndSensors()
                    } else {
                        self.showCameraDeniedAlert()
                    }
                }
            }
        } else {
            showCameraDeniedAlert()
        }
    }

    private func showCameraDeniedAlert() {
        let ac = UIAlertController(
            title: "Camera Permission Needed",
            message: "Allow Camera access in iOS Settings so photobooth4u can record 360 videos and scan the laptop's pairing QR.",
            preferredStyle: .alert
        )
        ac.addAction(UIAlertAction(title: "Open Settings", style: .default) { _ in
            if let u = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(u)
            }
        })
        ac.addAction(UIAlertAction(title: "Close", style: .cancel) { [weak self] _ in
            self?.dismissSelf()
        })
        present(ac, animated: true)
    }

    private func bootCameraAndSensors() {
        guard !hasBootedCameraAndSensors, !hasTornDown else { return }
        hasBootedCameraAndSensors = true
        isPairingScan = (!isStandaloneMode && sendUrl.isEmpty)
        // Start camera preview FIRST so live video appears immediately upon opening 360 Arm Cam.
        configureCameraSession()
        updateQRScanVisibility()
        refreshLiveOverlayPreview()
        updateUIState()
        _ = LocalShareServer.shared.start()
        LocalShareServer.shared.ensureListening(forceRestart: false)
        startMotionEngine()
        startHeartbeatTimer()
        if !isStandaloneMode && !sendUrl.isEmpty {
            verifyPairAndFetchConfig(url: sendUrl, silent: true)
            processNextUploadIfNeeded()
        }
        syncTemplatesFromCloud(forceApply: false, silent: true)
        showCalibrationIntroIfNeeded()
        // Request microphone permission in parallel without blocking initial live camera preview.
        if !hasRequestedAudioOnce && AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            hasRequestedAudioOnce = true
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
                guard granted else { return }
                DispatchQueue.main.async {
                    guard let self = self, !self.hasTornDown, !self.isPairingScan, self.phase != .recording else { return }
                    self.attachAudioInputIfNeeded()
                }
            }
        }
    }

    private func attachAudioInputIfNeeded() {
        camQueue.async { [weak self] in
            guard let self = self, !self.hasTornDown, self.audioInput == nil, !self.movieOutput.isRecording else { return }
            guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
                  let mic = AVCaptureDevice.default(for: .audio),
                  let aIn = try? AVCaptureDeviceInput(device: mic) else { return }
            let avs = AVAudioSession.sharedInstance()
            try? avs.setCategory(.playAndRecord, mode: .videoRecording, options: [.defaultToSpeaker, .allowBluetooth])
            try? avs.setActive(true)
            self.session.beginConfiguration()
            if self.session.canAddInput(aIn) {
                self.session.addInput(aIn)
                self.audioInput = aIn
            }
            self.session.commitConfiguration()
        }
    }

    private func scheduleCameraRecovery(reconfigure: Bool) {
        guard !hasTornDown else { return }
        cameraRecoveryWorkItem?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self, !self.hasTornDown else { return }
            guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else { return }
            if reconfigure {
                self.configureCameraSession()
            } else {
                self.ensureCameraRunningIfNeeded()
            }
        }
        cameraRecoveryWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
    }

    private func ensureCameraRunningIfNeeded() {
        guard !hasTornDown, hasBootedCameraAndSensors, !goproMode else { return }
        guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else { return }
        camQueue.async { [weak self] in
            guard let self = self, !self.hasTornDown else { return }
            if !self.isSessionConfigured {
                DispatchQueue.main.async { [weak self] in
                    self?.configureCameraSession()
                }
                return
            }
            if !self.session.isRunning {
                self.session.startRunning()
                if !self.session.isRunning {
                    DispatchQueue.main.async { [weak self] in
                        self?.configureCameraSession()
                    }
                    return
                }
            }
            if let dev = self.currentDevice {
                self.setupRotation(for: dev)
            }
        }
    }

    // MARK: - Camera Session (60/120 fps + QR Scanner)

    private func refreshLensSegments() {
        let hasUltra = AVCaptureDevice.default(.builtInUltraWideCamera, for: .video, position: .back) != nil
        lensSeg.setEnabled(hasUltra, forSegmentAt: 0)
        if !hasUltra && lensChoice == .ultrawide {
            lensChoice = .wide
        }
        switch lensChoice {
        case .ultrawide: lensSeg.selectedSegmentIndex = 0
        case .wide: lensSeg.selectedSegmentIndex = 1
        case .front: lensSeg.selectedSegmentIndex = 2
        case .gopro: lensSeg.selectedSegmentIndex = 3
        }
    }

    private func pickCaptureDevice(for choice: LensChoice, scanningQr: Bool) -> AVCaptureDevice? {
        if scanningQr {
            return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
                ?? AVCaptureDevice.default(.builtInUltraWideCamera, for: .video, position: .back)
                ?? AVCaptureDevice.default(for: .video)
        }
        switch choice {
        case .ultrawide:
            return AVCaptureDevice.default(.builtInUltraWideCamera, for: .video, position: .back)
                ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
        case .wide:
            return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
                ?? AVCaptureDevice.default(.builtInUltraWideCamera, for: .video, position: .back)
        case .front:
            return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
                ?? AVCaptureDevice.default(for: .video)
        case .gopro:
            // Only used for the pairing-QR scan: the GoPro is not an AVCaptureDevice (see enterGoProMode).
            return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
                ?? AVCaptureDevice.default(for: .video)
        }
    }

    private func bestFormat(for device: AVCaptureDevice, desiredFps: Int) -> (AVCaptureDevice.Format, Int, CMTime)? {
        let candidates = desiredFps >= 120 ? [120, 60, 30] : (desiredFps >= 60 ? [60, 30] : [30])
        // Pass 1: strictly 8-bit 4:2:0 YUV (skips 10-bit HDR x420 / ProRes formats on iPhone 15 Pro Max that clash with H.264).
        // Pass 2: fallback to any format only if no 8-bit 4:2:0 format matches.
        for require8Bit420 in [true, false] {
            for fps in candidates {
                var best1080: (AVCaptureDevice.Format, CMTime, Int)?
                var best720: (AVCaptureDevice.Format, CMTime, Int)?
                var bestAny: (AVCaptureDevice.Format, CMTime, Int)?

                for fmt in device.formats {
                    let dims = CMVideoFormatDescriptionGetDimensions(fmt.formatDescription)
                    let w = Int(dims.width), h = Int(dims.height)
                    guard w >= 1280 && h >= 720 else { continue }

                    let sub = CMFormatDescriptionGetMediaSubType(fmt.formatDescription)
                    let is420 = (sub == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange || sub == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange)
                    if require8Bit420 && !is420 { continue }

                    guard let range = fmt.videoSupportedFrameRateRanges.first(where: { r in
                        r.minFrameRate <= Double(fps) + 0.01 && r.maxFrameRate >= Double(fps) - 0.05
                    }) else { continue }

                    var dur = CMTime(value: 1, timescale: CMTimeScale(fps))
                    if CMTimeCompare(dur, range.minFrameDuration) < 0 { dur = range.minFrameDuration }
                    if CMTimeCompare(dur, range.maxFrameDuration) > 0 { dur = range.maxFrameDuration }

                    // Prefer SDR (!isVideoHDRSupported) + unbinned 8-bit 4:2:0 for crisp, fast H.264 capture.
                    let rank = (is420 ? 10 : 0) + (!fmt.isVideoHDRSupported ? 4 : 0) + (!fmt.isVideoBinned ? 2 : 0)

                    if w == 1920 && h == 1080 {
                        if best1080 == nil || rank > best1080!.2 {
                            best1080 = (fmt, dur, rank)
                        }
                    } else if w == 1280 && h == 720 {
                        if best720 == nil || rank > best720!.2 {
                            best720 = (fmt, dur, rank)
                        }
                    } else if w <= 1920 {
                        if bestAny == nil || rank > bestAny!.2 {
                            bestAny = (fmt, dur, rank)
                        }
                    }
                }
                if let chosen = best1080 ?? best720 ?? bestAny {
                    return (chosen.0, fps, chosen.1)
                }
            }
        }
        return nil
    }

    private func configureCameraSession() {
        if lensChoice == .gopro && !isPairingScan {
            enterGoProMode()
            return
        }
        showGoProPanel(false)
        let scanning = isPairingScan
        let choice = lensChoice
        let wantedFps = targetFps
        let lockAeAf = aeAfLocked
        let fallbackVo = currentLegacyVideoOrientation()

        camQueue.async { [weak self] in
            guard let self = self, !self.hasTornDown else { return }
            guard let device = self.pickCaptureDevice(for: choice, scanningQr: scanning) else {
                DispatchQueue.main.async { self.showToast("No camera available on this device.") }
                return
            }

            if self.session.isRunning {
                self.session.stopRunning()
            }

            self.session.beginConfiguration()

            if let oldIn = self.currentVideoInput {
                self.session.removeInput(oldIn)
                self.currentVideoInput = nil
            }
            if let oldAudio = self.audioInput {
                self.session.removeInput(oldAudio)
                self.audioInput = nil
            }
            if let oldMeta = self.metadataOutput {
                self.session.removeOutput(oldMeta)
                self.metadataOutput = nil
            }

            var activeDevice = device
            do {
                let vIn = try AVCaptureDeviceInput(device: device)
                if self.session.canAddInput(vIn) {
                    self.session.addInput(vIn)
                    self.currentVideoInput = vIn
                    self.currentDevice = device
                } else {
                    throw NSError(domain: "SpinArmCamera", code: 1)
                }
            } catch {
                // Fallback to standard wide back camera if selected lens failed to attach
                if let fallbackDev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
                    ?? AVCaptureDevice.default(for: .video),
                   let vIn = try? AVCaptureDeviceInput(device: fallbackDev),
                   self.session.canAddInput(vIn) {
                    self.session.addInput(vIn)
                    self.currentVideoInput = vIn
                    self.currentDevice = fallbackDev
                    activeDevice = fallbackDev
                } else {
                    self.session.commitConfiguration()
                    DispatchQueue.main.async { self.showToast("Could not open camera.") }
                    return
                }
            }

            if !scanning && AVCaptureDevice.authorizationStatus(for: .audio) == .authorized {
                if let mic = AVCaptureDevice.default(for: .audio),
                   let aIn = try? AVCaptureDeviceInput(device: mic),
                   self.session.canAddInput(aIn) {
                    let avs = AVAudioSession.sharedInstance()
                    try? avs.setCategory(.playAndRecord, mode: .videoRecording, options: [.defaultToSpeaker, .allowBluetooth])
                    try? avs.setActive(true)
                    self.session.addInput(aIn)
                    self.audioInput = aIn
                }
            }

            if !self.session.outputs.contains(self.movieOutput), self.session.canAddOutput(self.movieOutput) {
                self.session.addOutput(self.movieOutput)
            }
            self.movieOutput.movieFragmentInterval = .invalid

            var chosenFormat: (AVCaptureDevice.Format, Int, CMTime)? = nil
            if !scanning {
                if self.session.canSetSessionPreset(.inputPriority),
                   let match = self.bestFormat(for: activeDevice, desiredFps: wantedFps) {
                    self.session.sessionPreset = .inputPriority
                    do {
                        try activeDevice.lockForConfiguration()
                        activeDevice.activeFormat = match.0
                        activeDevice.activeVideoMinFrameDuration = match.2
                        activeDevice.activeVideoMaxFrameDuration = match.2
                        activeDevice.unlockForConfiguration()
                        chosenFormat = match
                    } catch {
                        self.session.sessionPreset = .high
                    }
                } else {
                    self.session.sessionPreset = .high
                }
            } else {
                self.session.sessionPreset = .high
                let meta = AVCaptureMetadataOutput()
                if self.session.canAddOutput(meta) {
                    self.session.addOutput(meta)
                    if meta.availableMetadataObjectTypes.contains(.qr) {
                        meta.metadataObjectTypes = [.qr]
                    }
                    meta.setMetadataObjectsDelegate(self, queue: DispatchQueue.main)
                    self.metadataOutput = meta
                }
            }

            self.session.commitConfiguration()

            // Re-apply frame duration after commitConfiguration() so AVFoundation does not revert to 30 fps.
            var finalFps = 30
            if let (_, fps, dur) = chosenFormat {
                finalFps = fps
                do {
                    try activeDevice.lockForConfiguration()
                    activeDevice.activeVideoMinFrameDuration = dur
                    activeDevice.activeVideoMaxFrameDuration = dur
                    if !lockAeAf {
                        if activeDevice.isFocusModeSupported(.continuousAutoFocus) { activeDevice.focusMode = .continuousAutoFocus }
                        if activeDevice.isExposureModeSupported(.continuousAutoExposure) { activeDevice.exposureMode = .continuousAutoExposure }
                    } else {
                        if activeDevice.isFocusModeSupported(.locked) { activeDevice.focusMode = .locked }
                        if activeDevice.isExposureModeSupported(.locked) { activeDevice.exposureMode = .locked }
                    }
                    activeDevice.unlockForConfiguration()
                } catch { /* ignore */ }
            }

            if let conn = self.movieOutput.connection(with: .video) {
                if self.movieOutput.availableVideoCodecTypes.contains(.h264) {
                    self.movieOutput.setOutputSettings([AVVideoCodecKey: AVVideoCodecType.h264], for: conn)
                }
                if conn.isVideoStabilizationSupported {
                    conn.preferredVideoStabilizationMode = .standard
                }
                if #available(iOS 17.0, *) {
                    // Handled by AVCaptureDevice.RotationCoordinator in setupRotation(for:)
                } else if conn.isVideoOrientationSupported {
                    conn.videoOrientation = fallbackVo
                }
            }

            self.isSessionConfigured = true
            if !self.session.isRunning {
                self.session.startRunning()
            }

            // Safety net: if custom format / audio / ultra-wide failed to start running, fall back cleanly to safe .high video-only so live preview appears immediately.
            if !self.session.isRunning && !self.hasTornDown {
                self.session.beginConfiguration()
                if let oldAudio = self.audioInput {
                    self.session.removeInput(oldAudio)
                    self.audioInput = nil
                }
                if let fallbackDev = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
                    ?? AVCaptureDevice.default(for: .video),
                   fallbackDev.uniqueID != activeDevice.uniqueID,
                   let vIn = try? AVCaptureDeviceInput(device: fallbackDev) {
                    if let oldIn = self.currentVideoInput {
                        self.session.removeInput(oldIn)
                        self.currentVideoInput = nil
                    }
                    if self.session.canAddInput(vIn) {
                        self.session.addInput(vIn)
                        self.currentVideoInput = vIn
                        self.currentDevice = fallbackDev
                        activeDevice = fallbackDev
                    }
                }
                self.session.sessionPreset = .high
                self.session.commitConfiguration()
                finalFps = 30
                self.session.startRunning()
            }

            self.setupRotation(for: activeDevice)

            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.activeFps = finalFps
                self.fpsBadge.text = "\(finalFps) FPS"
                self.updateAeAfButtonUI()
                // 0.5× was asked for but the phone gave another camera: say so instead of showing 0.5× over a 1× picture.
                if !scanning && choice == .ultrawide && activeDevice.deviceType != .builtInUltraWideCamera && self.lensChoice == .ultrawide {
                    self.lensSeg.selectedSegmentIndex = 1
                    self.showToast("0.5× could not start, so this is 1×. Tap 0.5× to try again.")
                }
            }
        }
    }

    private func setupRotation(for dev: AVCaptureDevice) {
        if #available(iOS 17.0, *) {
            DispatchQueue.main.async { [weak self] in
                guard let self = self, self.currentDevice?.uniqueID == dev.uniqueID else { return }
                self.rotationObserverPreview?.invalidate()
                self.rotationObserverCapture?.invalidate()
                let coord = AVCaptureDevice.RotationCoordinator(device: dev, previewLayer: self.previewLayer)
                self.rotationCoordinatorObj = coord

                self.applyPreviewRotationAngle(coord.videoRotationAngleForHorizonLevelPreview)
                self.applyCaptureRotationAngle(coord.videoRotationAngleForHorizonLevelCapture)

                self.rotationObserverPreview = coord.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.new]) { [weak self] _, ch in
                    if let ang = ch.newValue {
                        DispatchQueue.main.async { self?.applyPreviewRotationAngle(ang) }
                    }
                }
                self.rotationObserverCapture = coord.observe(\.videoRotationAngleForHorizonLevelCapture, options: [.new]) { [weak self] _, ch in
                    if let ang = ch.newValue {
                        self?.applyCaptureRotationAngle(ang)
                    }
                }
            }
        } else {
            DispatchQueue.main.async { [weak self] in
                self?.syncLegacyOrientation()
            }
        }
    }

    @available(iOS 17.0, *)
    private func applyPreviewRotationAngle(_ angle: CGFloat) {
        if let conn = previewLayer?.connection, conn.isVideoRotationAngleSupported(angle) {
            conn.videoRotationAngle = angle
        }
    }

    @available(iOS 17.0, *)
    private func applyCaptureRotationAngle(_ angle: CGFloat) {
        camQueue.async { [weak self] in
            guard let self = self, !self.movieOutput.isRecording else { return }
            if let conn = self.movieOutput.connection(with: .video), conn.isVideoRotationAngleSupported(angle) {
                conn.videoRotationAngle = angle
            }
        }
    }

    @objc private func handleOrientationDidChange() {
        syncOrientationIfIdle()
    }

    private func syncOrientationIfIdle() {
        if #available(iOS 17.0, *) {
            guard let coord = rotationCoordinatorObj as? AVCaptureDevice.RotationCoordinator else { return }
            applyPreviewRotationAngle(coord.videoRotationAngleForHorizonLevelPreview)
            applyCaptureRotationAngle(coord.videoRotationAngleForHorizonLevelCapture)
        } else {
            syncLegacyOrientation()
        }
    }

    private func syncLegacyOrientation() {
        let vo = currentLegacyVideoOrientation()
        if let pConn = previewLayer?.connection, pConn.isVideoOrientationSupported {
            pConn.videoOrientation = vo
        }
        camQueue.async { [weak self] in
            guard let self = self, !self.movieOutput.isRecording else { return }
            if let mConn = self.movieOutput.connection(with: .video), mConn.isVideoOrientationSupported {
                mConn.videoOrientation = vo
            }
        }
    }

    private func currentLegacyVideoOrientation() -> AVCaptureVideoOrientation {
        switch UIDevice.current.orientation {
        case .portrait: return .portrait
        case .portraitUpsideDown: return .portraitUpsideDown
        case .landscapeLeft: return .landscapeRight
        case .landscapeRight: return .landscapeLeft
        default:
            let iface = view.window?.windowScene?.interfaceOrientation ?? .portrait
            switch iface {
            case .portraitUpsideDown: return .portraitUpsideDown
            case .landscapeLeft: return .landscapeLeft
            case .landscapeRight: return .landscapeRight
            default: return .portrait
            }
        }
    }

    // MARK: - CoreMotion Engine (50 Hz)

    private func startMotionEngine() {
        motionManager.stopDeviceMotionUpdates()
        motionManager.stopGyroUpdates()

        if motionManager.isDeviceMotionAvailable {
            motionManager.deviceMotionUpdateInterval = 0.02
            motionManager.startDeviceMotionUpdates(to: motionOpQueue) { [weak self] dm, _ in
                guard let dm = dm else { return }
                let r = dm.rotationRate
                let rawDps = sqrt(r.x * r.x + r.y * r.y + r.z * r.z) * (180.0 / .pi)
                DispatchQueue.main.async { self?.onMotionSample(rawDps) }
            }
        } else if motionManager.isGyroAvailable {
            motionManager.gyroUpdateInterval = 0.02
            motionManager.startGyroUpdates(to: motionOpQueue) { [weak self] g, _ in
                guard let g = g else { return }
                let r = g.rotationRate
                let rawDps = sqrt(r.x * r.x + r.y * r.y + r.z * r.z) * (180.0 / .pi)
                DispatchQueue.main.async { self?.onMotionSample(rawDps) }
            }
        } else {
            showToast("Motion sensor unavailable — use Manual / Desk trigger.")
        }
    }

    private func onMotionSample(_ rawDps: Double) {
        smoothedDps = smoothedDps * 0.72 + rawDps * 0.28
        let now = CACurrentMediaTime()
        healRecordingStateIfNeeded()
        if pendingStartReason != nil { startPendingRecordingIfNeeded() }   // in case the file-finished call came early

        updateMeterUI()
        if isSettingsOpen {
            liveGyroSettingsLabel.text = isThresholdCalibrated
                ? String(format: "Live rotation: %.0f°/s (trigger %.0f°/s)", smoothedDps, startThresholdDps)
                : String(format: "Live rotation: %.0f°/s (trigger not set)", smoothedDps)
        }

        switch phase {
        case .calibrating:
            handleCalibrationTick(now: now)
        case .idle:
            handleIdleMotionTick(now: now)
        case .recording:
            handleRecordingMotionTick(now: now)
        case .rendering:
            handleNextSpinTick(now: now)
        case .cooldown:
            handleCooldownMotionTick(now: now)
            if phase == .cooldown { handleNextSpinTick(now: now) }
        }
    }

    private func handleIdleMotionTick(now: CFTimeInterval) {
        // Quick Share open no longer blocks: a new spin closes it and records (beginRecording).
        guard isThresholdCalibrated, !isPairingScan, !isSettingsOpen, !isStudioSheetOpen, !isCleanPreview, stationOverlay.isHidden, calIntroOverlay.isHidden, armConfig.trigger == "arm", !movieOutput.isRecording, !exitAfterSave else {
            aboveThresholdSince = nil
            return
        }
        if smoothedDps >= startThresholdDps {
            if aboveThresholdSince == nil {
                aboveThresholdSince = now
            } else if now - (aboveThresholdSince ?? now) >= 0.32 {
                aboveThresholdSince = nil
                beginRecording(reason: "motion")
            }
        } else if smoothedDps < startThresholdDps * 0.85 {
            aboveThresholdSince = nil
        }
    }

    private func handleRecordingMotionTick(now: CFTimeInterval) {
        if !recCameraRolling {
            // The camera's own "started" call sets this; should it not come, count from the press as before.
            guard !goproMode, now - recordingStartedAt > 3.0 else { return }
            recCameraRolling = true
        }
        let elapsed = now - recordingStartedAt
        if elapsed >= recMaxSec {
            stopRecording(reason: "max")
            return
        }
        if armConfig.stopMode == "fixed" {
            if elapsed >= recFixedSec {
                stopRecording(reason: "fixed")
            }
            return
        }

        // "The arm stopped" needs an arm that turned. A device that is not on the arm (a GoPro is) never sees it turn, and
        // every recording ended after about 5 s: go by the chosen video length instead.
        if !recArmTurned && recNeedSec > 0.0 {
            if smoothedDps >= startThresholdDps {
                if recTurnSince == nil { recTurnSince = now }
                if now - (recTurnSince ?? now) >= 0.18 { recArmTurned = true }
            } else {
                recTurnSince = nil
            }
            if !recArmTurned {
                if elapsed >= recNeedSec { stopRecording(reason: "videoLength") }
                return
            }
        }

        // "follow" mode: wait at least 2.5 s into the spin, then stop after 0.8 s still + tailSec
        guard elapsed >= 2.5 else { return }
        if smoothedDps < stopThresholdDps {
            if belowStopSince == nil {
                belowStopSince = now
            } else if now - (belowStopSince ?? now) >= 0.8 {
                if tailStartAt == nil {
                    tailStartAt = now
                } else if now - (tailStartAt ?? now) >= armConfig.tailSec {
                    stopRecording(reason: "armStopped")
                }
            }
        } else if smoothedDps >= startThresholdDps || (tailStartAt != nil && smoothedDps >= stopThresholdDps + 3.0) {
            belowStopSince = nil
            tailStartAt = nil
        } else if tailStartAt == nil {
            belowStopSince = nil
        }
    }

    private func handleCooldownMotionTick(now: CFTimeInterval) {
        if smoothedDps < stopThresholdDps {
            if stillSince == nil { stillSince = now }
        } else {
            stillSince = nil
        }
        let elapsed = now - cooldownStartedAt
        let stillElapsed = stillSince.map { now - $0 } ?? 0.0
        if (elapsed >= armConfig.cooldownSec && stillElapsed >= 1.2) || elapsed >= armConfig.cooldownSec + 10.0 {
            phase = .idle
            stillSince = nil
            updateUIState()
        }
    }

    /// Cooldown or an on-screen render: the next guest's spin may start a video now. Needs the camera free (last file
    /// finished), at least minGapAfterStopSec since the stop, and the arm to have slowed down once since the stop, so a
    /// Fixed/Max stop while the arm is still turning does not start a second video of the same guest.
    private func handleNextSpinTick(now: CFTimeInterval) {
        if smoothedDps < startThresholdDps * 0.85 { armSlowedSinceStop = true }
        guard isThresholdCalibrated, !isPairingScan, !isSettingsOpen, !isStudioSheetOpen, !isCleanPreview, stationOverlay.isHidden, calIntroOverlay.isHidden, armConfig.trigger == "arm", !movieOutput.isRecording, !exitAfterSave,
              armSlowedSinceStop, now - lastStopAt >= Self.minGapAfterStopSec else {
            aboveThresholdSince = nil
            return
        }
        if smoothedDps >= startThresholdDps {
            if aboveThresholdSince == nil {
                aboveThresholdSince = now
            } else if now - (aboveThresholdSince ?? now) >= 0.32 {
                aboveThresholdSince = nil
                beginRecording(reason: "motion")
            }
        } else if smoothedDps < startThresholdDps * 0.85 {
            aboveThresholdSince = nil
        }
    }

    /// Safety net: the camera must never keep recording while the screen shows another state, because only the
    /// recording tick or a Stop ends a clip (else every later guest is lost). Hands the clip back to the recording tick.
    private func healRecordingStateIfNeeded() {
        guard phase != .recording, phase != .calibrating, !recordingStopRequested, currentRecordingURL != nil, movieOutput.isRecording else { return }
        if phase == .rendering { moveOnScreenRenderToBackground() }
        phase = .recording
        recCameraRolling = true
        belowStopSince = nil
        tailStartAt = nil
        startRecClock()
        updateUIState()
    }

    // MARK: - Guided "Configure Sensitivity" Calibration Wizard

    private func startCalibration() {
        guard phase != .recording, !movieOutput.isRecording else {
            showToast("Finish the current recording first.")
            return
        }
        if isPairingScan {
            isPairingScan = false
            updateQRScanVisibility()
            configureCameraSession()
        }
        view.endEditing(true)
        commitTextFields()
        if isCleanPreview { exitCleanPreview() }
        if isStudioSheetOpen { closeStudioSheet() }
        isSettingsOpen = false
        settingsOverlay.isHidden = true
        calIntroOverlay.isHidden = true
        if !hasSeenCalibrationIntro {
            hasSeenCalibrationIntro = true
            UserDefaults.standard.set(true, forKey: Keys.calIntroSeen)
        }

        aboveThresholdSince = nil
        belowStopSince = nil
        tailStartAt = nil
        calStep = .still
        calStepStartedAt = CACurrentMediaTime()
        calStillSamples.removeAll()
        calSpinSamples.removeAll()
        phase = .calibrating
        updateUIState()
        sendHeartbeat()
    }

    private func cancelCalibration() {
        guard phase == .calibrating else { return }
        phase = .idle
        updateUIState()
    }

    private func handleCalibrationTick(now: CFTimeInterval) {
        let elapsed = now - calStepStartedAt
        switch calStep {
        case .still:
            calStillSamples.append(smoothedDps)
            centerProg.progress = Float(min(1.0, elapsed / 1.5))
            if elapsed >= 1.5 {
                calStep = .spin
                calStepStartedAt = now
                AudioServicesPlaySystemSound(1057)
                updateUIState()
            }
        case .spin:
            let sortedStill = calStillSamples.sorted()
            let noiseFloor: Double
            if sortedStill.count >= 10 {
                noiseFloor = sortedStill[Int(Double(sortedStill.count - 1) * 0.95)]
            } else {
                noiseFloor = sortedStill.max() ?? 2.0
            }
            let minSpin = max(10.0, noiseFloor * 2.2)
            if smoothedDps >= minSpin {
                calSpinSamples.append(smoothedDps)
            }
            centerProg.progress = Float(min(1.0, Double(calSpinSamples.count) / 75.0))
            let enoughSpin = calSpinSamples.count >= 75 && elapsed >= 2.0
            let timedOut = elapsed >= 6.0
            guard enoughSpin || timedOut else { return }

            if calSpinSamples.count >= 15 {
                let sortedSpin = calSpinSamples.sorted()
                let spinMedian = sortedSpin[sortedSpin.count / 2]
                let newStart = min(120.0, max(10.0, max(noiseFloor * 3.0 + 6.0, spinMedian * 0.35)))
                let newStop = min(newStart - 4.0, max(5.0, newStart * 0.45))
                startThresholdDps = round(newStart)
                stopThresholdDps = round(newStop)
                isThresholdCalibrated = true
                saveThresholds()
                if isStandaloneMode {
                    saTrigger = "arm"
                    armConfig.trigger = "arm"
                    UserDefaults.standard.set(saTrigger, forKey: Keys.saTrigger)
                }
                AudioServicesPlaySystemSound(1113)
                let autoNow = (isStandaloneMode || armConfig.trigger == "arm")
                let calMsg = autoNow
                    ? String(format: "✓ Calibrated & Auto-Spin ON! Spin: %.0f°/s · Trigger: %.0f°/s", spinMedian, startThresholdDps)
                    : String(format: "✓ Calibrated! Spin: %.0f°/s · Trigger: %.0f°/s", spinMedian, startThresholdDps)
                showToast(calMsg)
                phase = .cooldown
                cooldownStartedAt = now
                stillSince = nil
            } else {
                showToast("No spin detected — tap Calibrate and spin the arm.")
                phase = .idle
            }
            updateUIState()
            sendHeartbeat()
        }
    }

    // MARK: - Recording Start / Stop

    /// Laptop Desk mode: 0, the laptop edits the video and sets the time.
    private func lookRecordSec() -> Double {
        isStandaloneMode && armConfig.stopMode != "fixed" ? SpinRenderer.recordSeconds(for: studioLook) : 0.0
    }

    /// How long the arm has to turn in Follow mode for the look's video length; the recording goes on for 0.8 s plus the tail after it stops.
    private func followTurnSec() -> Int {
        guard isStandaloneMode else { return 0 }
        return max(0, Int((SpinRenderer.shortestRecordSeconds(for: studioLook) - armConfig.tailSec - 0.8).rounded(.up)))
    }

    /// A time button stops the recording at exactly its seconds. In Follow the arm stops it, or the look's video length when no turning is felt.
    private func planRecordingLength() {
        let fixed = armConfig.stopMode == "fixed"
        let need = lookRecordSec()
        let plain = need > 0.0 && studioLook.preset.lowercased() != "custom" && SpinRenderer.MotionPreset(compatibleRaw: studioLook.preset) == .original
        recNeedSec = need
        recCameraRolling = false
        recArmTurned = false
        recTurnSince = nil
        recFixedSec = armConfig.fixedSec
        if fixed && isStandaloneMode {
            recMaxSec = max(armConfig.maxSec, armConfig.fixedSec)
        } else {
            recMaxSec = plain ? need : max(armConfig.maxSec, need)       // Original speed: what is over the chosen length would be left out
        }
        if fixed {
            recHint = "Fixed \(Int(armConfig.fixedSec)) s · \(goproMode ? "GoPro" : "\(activeFps) fps")"
        } else {
            let turn = followTurnSec()
            recHint = "Auto-stops when arm stops + \(armConfig.tailSec) s tail"
            if need > 0.0 && turn > 0 { recHint += "\nFor a \(studioLook.targetDuration) s video keep the arm turning for \(turn) s or longer" }
        }
    }

    /// The video length to show: a time button decides it, unless the look is on Auto. 0 = Auto.
    private func shownVideoSec() -> Int {
        if studioLook.targetDuration <= 0 { return 0 }
        return armConfig.stopMode == "fixed" ? Int(armConfig.fixedSec) : studioLook.targetDuration
    }

    /// The camera records from now on: count the seconds from here, so 20 s is 20 s of video.
    private func noteCameraRolling(_ outURL: URL) {
        guard phase == .recording, currentRecordingURL?.lastPathComponent == outURL.lastPathComponent, !recCameraRolling else { return }
        recCameraRolling = true
        recordingStartedAt = CACurrentMediaTime()
        belowStopSince = nil
        tailStartAt = nil
    }

    private func beginRecording(reason: String) {
        guard phase == .idle || phase == .cooldown || phase == .rendering else { return }
        guard !isPairingScan, !exitAfterSave else { return }
        if goproMode {
            if !goproReady {
                if reason != "motion" { showToast("GoPro not connected yet.") }
                return
            }
            if goproBusy {
                // The last clip is still being copied from the GoPro: start right after it.
                if reason != "motion" {
                    pendingStartReason = reason
                    showToast("Starting the next video…")
                }
                return
            }
        }
        if movieOutput.isRecording {
            // The camera is still finishing the last file: start right after it instead of ignoring the press.
            if reason != "motion" {
                pendingStartReason = reason
                showToast("Starting the next video…")
            }
            return
        }
        // A new guest is spinning: the previous video keeps rendering in the background and its QR screen closes.
        if phase == .rendering { moveOnScreenRenderToBackground() }
        closeQuickShareForNextSpin()

        let dir = isStandaloneMode ? standalonePendingDirectory() : pendingDirectory()
        let df = DateFormatter()
        df.dateFormat = "yyyyMMdd_HHmmss_SSS"
        let outURL = dir.appendingPathComponent("360_\(df.string(from: Date())).\(goproMode ? "mp4" : "mov")")

        pendingStartReason = nil
        currentRecordingURL = outURL
        recordingStopRequested = false
        phase = .recording
        recordingStartedAt = CACurrentMediaTime()
        planRecordingLength()
        belowStopSince = nil
        tailStartAt = nil
        refreshLiveOverlayPreview()
        aboveThresholdSince = nil

        AudioServicesPlaySystemSound(1113)
        updateUIState()
        startRecClock()
        sendHeartbeat(force: true)

        if goproMode {
            startGoProRecording(outURL: outURL)
            return
        }

        camQueue.async { [weak self] in
            guard let self = self else { return }
            guard self.session.isRunning, !self.movieOutput.isRecording else {
                DispatchQueue.main.async { [weak self] in
                    guard let self = self, self.phase == .recording, self.currentRecordingURL == outURL else { return }
                    self.currentRecordingURL = nil
                    self.recClockTimer?.invalidate()
                    self.recClockTimer = nil
                    self.phase = .idle
                    self.updateUIState()
                    self.sendHeartbeat(force: true)
                    self.showToast("Camera not ready yet — try again.")
                }
                return
            }
            self.movieOutput.startRecording(to: outURL, recordingDelegate: self)
        }
    }

    private func stopRecording(reason: String) {
        guard phase == .recording else { return }
        recClockTimer?.invalidate()
        recClockTimer = nil
        AudioServicesPlaySystemSound(1114)

        recordingStopRequested = true
        phase = .cooldown
        cooldownStartedAt = CACurrentMediaTime()
        lastStopAt = cooldownStartedAt
        armSlowedSinceStop = smoothedDps < startThresholdDps * 0.85
        stillSince = nil
        updateUIState()
        refreshLiveOverlayPreview()
        sendHeartbeat(force: true)

        if goproRecording {
            stopGoProRecording(outURL: currentRecordingURL)
            return
        }

        camQueue.async { [weak self] in
            guard let self = self, self.movieOutput.isRecording else { return }
            self.movieOutput.stopRecording()
        }
    }

    private func startRecClock() {
        recClockTimer?.invalidate()
        recClockTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            guard let self = self, self.phase == .recording else { return }
            let el = CACurrentMediaTime() - self.recordingStartedAt
            let secs = Int(el)
            let tenths = Int((el - Double(secs)) * 10) % 10
            let clock = String(format: "● REC %02d:%02d.%d", secs / 60, secs % 60, tenths)
            self.centerTitleLabel.text = clock
            if self.armConfig.stopMode == "fixed" {
                self.centerProg.progress = Float(min(1.0, el / max(1.0, self.recFixedSec)))
            } else {
                self.centerProg.progress = Float(min(1.0, el / max(1.0, self.recMaxSec)))
            }
            if self.isScreenLocked {
                self.lockStatusLabel.text = clock
            }
        }
    }

    // MARK: - AVCaptureFileOutputRecordingDelegate

    func fileOutput(_ output: AVCaptureFileOutput, didStartRecordingTo fileURL: URL, from connections: [AVCaptureConnection]) {
        DispatchQueue.main.async { [weak self] in self?.noteCameraRolling(fileURL) }
    }

    func fileOutput(_ output: AVCaptureFileOutput, didFinishRecordingTo outputFileURL: URL, from connections: [AVCaptureConnection], error: Error?) {
        let finishedOk: Bool
        if let err = error as NSError? {
            finishedOk = (err.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool) ?? false
        } else {
            finishedOk = true
        }
        let size = (try? outputFileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard finishedOk, size > 2048 else {
            try? FileManager.default.removeItem(at: outputFileURL)
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.showToast("Recording was too short or failed.")
                self.noteRecordingFileFinished(outputFileURL)
                self.startPendingRecordingIfNeeded()
                self.finishExitIfRequested()
            }
            return
        }

        DispatchQueue.main.async { [weak self] in
            // Screen already closed: a standalone raw clip stays in its pending folder and renders when it reopens.
            guard let self = self else { return }
            self.noteRecordingFileFinished(outputFileURL)
            // A Start pressed while this file was finishing goes first, so the next guest is not kept waiting.
            self.startPendingRecordingIfNeeded()
            if self.isStandaloneMode {
                self.renderAndSaveStandaloneClip(rawURL: outputFileURL)
                return
            }
            if self.saveToPhotos {
                let tmpURL = FileManager.default.temporaryDirectory
                    .appendingPathComponent("pb360_photos_\(UUID().uuidString).\(outputFileURL.pathExtension.isEmpty ? "mov" : outputFileURL.pathExtension)")
                let staged: Bool
                if (try? FileManager.default.linkItem(at: outputFileURL, to: tmpURL)) != nil {
                    staged = true
                } else if (try? FileManager.default.copyItem(at: outputFileURL, to: tmpURL)) != nil {
                    staged = true
                } else {
                    staged = false
                }
                if staged {
                    PHPhotoLibrary.shared().performChanges({
                        PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: tmpURL)
                    }) { _, _ in
                        try? FileManager.default.removeItem(at: tmpURL)
                    }
                }
            }
            if self.exitAfterSave {
                // The raw clip is already safe in the pending folder; it uploads next time the screen opens.
                self.updatePendingUI()
                self.finishExitIfRequested()
                return
            }
            if !self.uploadQueue.contains(outputFileURL) && self.currentUploadFile != outputFileURL {
                self.uploadQueue.append(outputFileURL)
            }
            self.updatePendingUI()
            self.processNextUploadIfNeeded()
        }
    }

    /// The camera finished a file. Only the clip being recorded right now may change the screen: an older clip that
    /// finishes after the next guest's recording began must not touch it (that left the camera recording forever).
    private func noteRecordingFileFinished(_ url: URL) {
        guard url == currentRecordingURL else { return }
        currentRecordingURL = nil
        guard phase == .recording else { return }
        // The camera ended this clip by itself (no Stop from the phone).
        recClockTimer?.invalidate()
        recClockTimer = nil
        phase = .cooldown
        cooldownStartedAt = CACurrentMediaTime()
        lastStopAt = cooldownStartedAt
        armSlowedSinceStop = smoothedDps < startThresholdDps * 0.85
        stillSince = nil
        updateUIState()
    }

    private func startPendingRecordingIfNeeded() {
        guard let reason = pendingStartReason, !movieOutput.isRecording, !goproBusy else { return }
        pendingStartReason = nil
        beginRecording(reason: reason)
    }

    // MARK: - Standalone 360 On-Device Render + Non-Blocking Queue + Sharing Station

    private func resolvedMusicURL() -> URL? {
        if !studioLook.musicAssetId.isEmpty, let synced = SpinCloudSync.shared.existingMusicURL(for: studioLook.musicAssetId) {
            return synced
        }
        if !saMusicFilename.isEmpty {
            let u = PBLocal.shared.overlaysDirectory().appendingPathComponent(saMusicFilename)
            if FileManager.default.fileExists(atPath: u.path) { return u }
        }
        return nil
    }

    private func hydrateOverlayImageFromState() {
        let desiredKey = !studioLook.customFrameAssetId.isEmpty ? "cloud:\(studioLook.customFrameAssetId)" : "local:\(saOverlayFilename)"
        if desiredKey == hydratedOverlayKey && (saOverlayImage != nil || (studioLook.customFrameAssetId.isEmpty && saOverlayFilename.isEmpty)) {
            return
        }
        hydratedOverlayKey = desiredKey
        if !studioLook.customFrameAssetId.isEmpty, let syncedImg = SpinCloudSync.shared.cachedOverlayImage(for: studioLook.customFrameAssetId) {
            saOverlayImage = syncedImg
            return
        }
        if !saOverlayFilename.isEmpty {
            let u = PBLocal.shared.overlaysDirectory().appendingPathComponent(saOverlayFilename)
            if let data = try? Data(contentsOf: u), let img = UIImage(data: data) {
                saOverlayImage = img
                return
            } else {
                saOverlayFilename = ""
                hydratedOverlayKey = "local:"
            }
        }
        saOverlayImage = nil
    }

    private func currentRenderOptions() -> SpinRenderer.Options {
        var opts = SpinRenderer.Options()
        var snap = studioLook
        if thermalThrottled && snap.quality > 720 {
            snap.quality = 720
        }
        opts.look = snap
        opts.customOverlayImage = saOverlayImage
        opts.customOverlayKey = !snap.customFrameAssetId.isEmpty ? snap.customFrameAssetId : saOverlayFilename
        opts.musicURL = resolvedMusicURL()
        opts.introURL = endClipURL(.intro)
        opts.outroURL = endClipURL(.outro)
        opts.trimStartSec = 0.25
        opts.maxSourceSec = 46.0
        opts.fixedTime = armConfig.stopMode == "fixed"
        return opts
    }

    private func renderAndSaveStandaloneClip(rawURL: URL) {
        let opts = currentRenderOptions()
        // When "Send straight to Sharing Station" is ON (or a background render is already in flight),
        // serialize renders in the background queue so we NEVER run two concurrent Metal pipelines (prevents OOM!).
        // A newer guest already recording (back-to-back spins) also renders this clip in the background.
        let nextGuestRecording = phase == .recording || movieOutput.isRecording
        if (skipQuickSharePopup && bgRenderQueue.count < 3) || isBgRendering || nextGuestRecording {
            bgRenderQueue.append((rawURL, opts))
            publishPendingVideos()
            // Leave the phase alone: Stop already set cooldown, and the next guest's recording may be running now.
            // (Resetting it here restarted the cooldown and could leave the camera recording with nothing to stop it.)
            updateUIState()
            processNextBgRenderIfNeeded()
            return
        }

        phase = .rendering
        renderProgress = 0.0
        onScreenRenderMovedToBackground = false
        updateUIState()
        refreshLiveOverlayPreview()

        let folderKey = PBLocal.shared.spinContext.folderKey
        let wantPhotos = saveToPhotos
        Self.rawClipsInFlight.insert(rawURL.path)
        publishPendingVideos()

        SpinRenderer.render(sourceURL: rawURL, options: opts, progress: { [weak self] p in
            guard let self = self else { return }
            if self.onScreenRenderMovedToBackground {
                self.bgRenderPct = Int((p * 100).rounded())
                self.updateBgRenderPill()
                return
            }
            guard self.phase == .rendering else { return }
            self.renderProgress = p
            self.centerProg.progress = p
            self.centerTitleLabel.text = "Rendering \(Int((p * 100).rounded()))%"
        }) { [weak self] result in
            guard let self = self else {
                SpinArmViewController.saveRenderWithoutScreen(rawURL: rawURL, result: result, folderKey: folderKey, wantPhotos: wantPhotos)
                return
            }
            if self.onScreenRenderMovedToBackground {
                // The next guest started spinning during this render: finish it like a background render (no QR screen).
                self.onScreenRenderMovedToBackground = false
                self.isBgRendering = false
                self.finishRenderedStandaloneClip(rawURL: rawURL, result: result, folderKey: folderKey, wantPhotos: wantPhotos, isBackground: true)
                self.processNextBgRenderIfNeeded()
            } else {
                self.finishRenderedStandaloneClip(rawURL: rawURL, result: result, folderKey: folderKey, wantPhotos: wantPhotos, isBackground: false)
            }
        }
    }

    /// The next guest started spinning while the last video rendered on screen: keep that render going in the
    /// background (it counts as the background render, so the next clip waits its turn) and free the screen to record.
    private func moveOnScreenRenderToBackground() {
        guard phase == .rendering, !onScreenRenderMovedToBackground else { return }
        onScreenRenderMovedToBackground = true
        isBgRendering = true
        bgRenderPct = Int((renderProgress * 100).rounded())
        updateBgRenderPill()
    }

    /// The next guest started spinning while the last guest's QR screen was open: close it (the video is already on
    /// the Sharing Station) so the new spin is recorded instead of ignored.
    private func closeQuickShareForNextSpin() {
        guard isQuickSharePresented else { return }
        let vc = activeQuickShareVC ?? (presentedViewController as? SpinQuickShareViewController)
        vc?.onDone = nil
        if readyShare == nil { readyShare = shownShare }
        shownShare = nil
        activeQuickShareVC = nil
        isQuickSharePresented = false
        vc?.dismiss(animated: true)
    }

    /// Screen already closed when a render finished: save the video anyway (PBLocal does not need the screen). A failed
    /// render leaves the raw clip in the standalone pending folder, to be rendered when the screen opens again.
    private static func saveRenderWithoutScreen(rawURL: URL, result: Result<URL, Error>, folderKey: String, wantPhotos: Bool) {
        rawClipsInFlight.remove(rawURL.path)
        defer { PBLocal.shared.setSpinPendingVideos(rawClipsInFlight.count) }
        guard case .success(let renderedURL) = result else { return }
        let saved = PBLocal.shared.saveVideoFile(
            from: renderedURL,
            folderKey: folderKey.isEmpty ? nil : folderKey,
            subfolder: nil,
            filename: nil,
            saveToPhotos: wantPhotos
        )
        try? FileManager.default.removeItem(at: renderedURL)
        if saved.ok {
            try? FileManager.default.removeItem(at: rawURL)
            SpinOnline.shared.add(slug: saved.slug, filename: saved.filename, title: saved.eventTitle)
        }
    }

    private func processNextBgRenderIfNeeded() {
        guard !isBgRendering, !bgRenderQueue.isEmpty else {
            updateBgRenderPill()
            refreshLiveOverlayPreview()
            if !isBgRendering && bgRenderQueue.isEmpty && exitAfterSave {
                finishExitIfRequested()
            }
            return
        }
        let (rawURL, opts) = bgRenderQueue.removeFirst()
        isBgRendering = true
        bgRenderPct = 0
        updateBgRenderPill()
        refreshLiveOverlayPreview() // pauses live particle viewfinder preview while Metal exports!

        let folderKey = PBLocal.shared.spinContext.folderKey
        let wantPhotos = saveToPhotos
        Self.rawClipsInFlight.insert(rawURL.path)
        publishPendingVideos()

        SpinRenderer.render(sourceURL: rawURL, options: opts, progress: { [weak self] p in
            guard let self = self else { return }
            self.bgRenderPct = Int((p * 100).rounded())
            self.updateBgRenderPill()
        }) { [weak self] result in
            guard let self = self else {
                // Screen closed meanwhile: still save this guest's video (the raw clip used to be deleted here).
                SpinArmViewController.saveRenderWithoutScreen(rawURL: rawURL, result: result, folderKey: folderKey, wantPhotos: wantPhotos)
                return
            }
            self.isBgRendering = false
            self.finishRenderedStandaloneClip(rawURL: rawURL, result: result, folderKey: folderKey, wantPhotos: wantPhotos, isBackground: true)
            self.processNextBgRenderIfNeeded()
        }
    }

    private func presentQuickShare(_ share: ReadyShare) {
        // Another screen (Event videos, a dialog) is open over this one and a clip finished behind it: UIKit would refuse a second
        // screen on top, and the QR state would stay "open" with no screen. Offer this QR on the "Show QR" card instead.
        if presentedViewController != nil {
            readyShare = share
            updateReadyShareCard()
            return
        }
        let lanBase = PBLocal.shared.lanBase()
        // Settings > Guest QR: "Whole event" shows the event page (every video of the event) instead of this one video's page.
        let wholeEvent = PBLocal.shared.spinQrWholeEvent
        let eventLinks = PBLocal.shared.spinEventLinks(slug: share.slug)
        let vc = SpinQuickShareViewController(
            videoURL: share.videoURL,
            localPageURL: wholeEvent ? eventLinks.local : (lanBase.isEmpty ? "" : "\(lanBase)\(share.pageUrl)"),
            stationURL: PBLocal.shared.stationUrl(),
            eventTitle: share.eventTitle,
            slug: share.slug,
            filename: share.filename,
            initialOnlineURL: wholeEvent
                ? (eventLinks.online.isEmpty ? nil : eventLinks.online)
                : PBLocal.shared.onlineShareUrl(slug: share.slug, filename: share.filename),
            wholeEvent: wholeEvent
        )
        // The QR follows what works now: a Wi-Fi joined, or the signal coming back, while the screen is open.
        vc.linksNow = {
            if wholeEvent { return PBLocal.shared.spinEventLinks(slug: share.slug) }
            let lan = PBLocal.shared.lanBase()
            return (lan.isEmpty ? "" : "\(lan)\(share.pageUrl)", PBLocal.shared.onlineShareUrl(slug: share.slug, filename: share.filename) ?? "")
        }
        vc.onDone = { [weak self] in
            guard let self = self else { return }
            self.activeQuickShareVC = nil
            self.isQuickSharePresented = false
            self.shownShare = nil
            if self.phase != .recording { self.phase = .idle }
            self.updateUIState()
        }
        shownShare = share
        activeQuickShareVC = vc
        isQuickSharePresented = true
        updateReadyShareCard()
        present(vc, animated: true)
    }

    private func updateReadyShareCard() {
        // Hidden while the arm may be moving or the screen is busy: nobody can tap the phone then anyway.
        let busy = phase == .recording || phase == .calibrating || phase == .rendering
        let covered = isQuickSharePresented || isCleanPreview || isSettingsOpen || isStudioSheetOpen
        readyShareBtn.isHidden = readyShare == nil || !isStandaloneMode || busy || covered
    }

    @objc private func didTapReadyShare() {
        guard let share = readyShare, presentedViewController == nil, !isQuickSharePresented else { return }
        readyShare = nil
        presentQuickShare(share)
    }

    /// Videos recorded but not on the Sharing Station yet; the station shows "N more videos on the way".
    private func publishPendingVideos() {
        PBLocal.shared.setSpinPendingVideos(bgRenderQueue.count + Self.rawClipsInFlight.count)
    }

    private func updateBgRenderPill() {
        if isBgRendering {
            let queuedExtra = bgRenderQueue.isEmpty ? "" : " (+\(bgRenderQueue.count) queued)"
            bgRenderPill.text = "  ⏳ Rendering clip #\(sentCount + 1) · \(bgRenderPct)%\(queuedExtra) · Ready to spin  "
            bgRenderPill.isHidden = false
            view.bringSubviewToFront(bgRenderPill)
        } else {
            bgRenderPill.isHidden = true
        }
    }

    private func finishRenderedStandaloneClip(
        rawURL: URL,
        result: Result<URL, Error>,
        folderKey: String,
        wantPhotos: Bool,
        isBackground: Bool
    ) {
        Self.rawClipsInFlight.remove(rawURL.path)
        defer { publishPendingVideos() }    // after the save below, so the station lists the video before the count drops
        let sourceToSave: URL
        var removeAfterSave: [URL] = []
        switch result {
        case .success(let renderedURL):
            sourceToSave = renderedURL
            removeAfterSave = [rawURL, renderedURL]
        case .failure(let err):
            sourceToSave = rawURL
            removeAfterSave = [rawURL]
            let rawFps = AVURLAsset(url: rawURL).tracks(withMediaType: .video).first?.nominalFrameRate ?? 0
            if rawFps.isFinite && rawFps > 65.0 {
                showToast("Render fallback (raw \(Int(rawFps.rounded())) fps saved — switch to 60 FPS if iPhone plays slow)")
            } else {
                showToast("Render fallback (raw saved): \(err.localizedDescription)")
            }
        }

        let saved = PBLocal.shared.saveVideoFile(
            from: sourceToSave,
            folderKey: folderKey.isEmpty ? nil : folderKey,
            subfolder: nil,
            filename: nil,
            saveToPhotos: wantPhotos
        )
        if saved.ok {
            for u in removeAfterSave { try? FileManager.default.removeItem(at: u) }
        } else {
            // Keep the raw clip so the guest's video is not lost: it renders again when the screen next opens.
            for u in removeAfterSave where u != rawURL { try? FileManager.default.removeItem(at: u) }
        }

        guard saved.ok, let destURL = saved.destURL else {
            if !isBackground {
                phase = .idle
                updateUIState()
            }
            showToast("Could not save 360 video: \(saved.error ?? "unknown error")")
            if !isBackground { finishExitIfRequested() }
            return
        }

        LocalShareServer.shared.ensureListening(forceRestart: false)
        sentCount += 1
        if !isBackground {
            phase = .cooldown
            cooldownStartedAt = CACurrentMediaTime()
            stillSince = nil
        }
        updateUIState()
        refreshLiveOverlayPreview()

        if exitAfterSave && !isBgRendering && bgRenderQueue.isEmpty {
            finishExitIfRequested()
            return
        }

        let share = ReadyShare(videoURL: destURL, pageUrl: saved.pageUrl, eventTitle: saved.eventTitle, slug: saved.slug, filename: saved.filename)
        SpinOnline.shared.add(slug: saved.slug, filename: saved.filename, title: saved.eventTitle)     // before the QR is drawn: it can then be the online one

        if skipQuickSharePopup || isBackground {
            if !skipQuickSharePopup {       // QR screens are on: offer this one on the card instead of interrupting
                readyShare = share
                updateReadyShareCard()
            }
            activeQuickShareVC = nil
            showToast("✓ 360 video ready on Sharing Station (\(sentCount))")
            uploadRenderedVideoToDriveIfConfigured(fileURL: destURL, slug: saved.slug, filename: saved.filename)
            return
        }

        if isScreenLocked {
            isScreenLocked = false
            lockOverlay.isHidden = true
        }

        presentQuickShare(share)
        uploadRenderedVideoToDriveIfConfigured(fileURL: destURL, slug: saved.slug, filename: saved.filename)
    }

    private func uploadRenderedVideoToDriveIfConfigured(fileURL: URL, slug: String, filename: String) {
        let ctx = PBLocal.shared.spinContext
        let licStr = ctx.licence.isEmpty ? (AppLicence.shared.currentLicenceString() ?? "") : ctx.licence
        let midStr = ctx.mid.isEmpty ? AppLicence.shared.machineId() : ctx.mid
        guard PBLocal.shared.isOnline(),
              !ctx.driveFolderId.isEmpty,
              !ctx.folderKey.isEmpty,
              (!licStr.isEmpty || !ctx.token.isEmpty) else { return }

        let size = (try? fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size > 0 && size <= 27 * 1024 * 1024 else {
            DispatchQueue.main.async { [weak self] in
                self?.activeQuickShareVC?.setCloudSyncStatus("Clip too large for web cloud (>27 MB) — use Local Wi-Fi QR or AirDrop")
            }
            return
        }

        DispatchQueue.main.async { [weak self] in
            self?.activeQuickShareVC?.setCloudSyncStatus("☁️ Syncing to cloud for WhatsApp & Email…")
        }

        var ticketPayload: [String: Any] = ["folderKey": ctx.folderKey]
        if !licStr.isEmpty {
            ticketPayload["licence"] = licStr
            ticketPayload["mid"] = midStr
        } else {
            ticketPayload["token"] = ctx.token
            ticketPayload["deviceId"] = ctx.deviceId
        }

        guard let ticketURL = URL(string: "\(AppLicence.serverUrl)/api/ticket"),
              let ticketBody = try? JSONSerialization.data(withJSONObject: ticketPayload) else { return }

        var tReq = URLRequest(url: ticketURL)
        tReq.httpMethod = "POST"
        tReq.timeoutInterval = 15
        tReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
        tReq.httpBody = ticketBody

        URLSession.shared.dataTask(with: tReq) { [weak self] data, resp, _ in
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200,
                  let data = data,
                  let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let ticket = obj["ticket"] as? String, !ticket.isEmpty else {
                DispatchQueue.main.async { [weak self] in
                    self?.activeQuickShareVC?.setCloudSyncStatus("Offline/Local QR ready (could not reach cloud ticket)")
                }
                return
            }

            DispatchQueue.global(qos: .utility).async { [weak self] in
                guard let videoData = try? Data(contentsOf: fileURL),
                      let scriptURL = URL(string: "https://script.google.com/macros/s/AKfycbxv0WfF9rxFY9QlseCoSjrA7vePwHE-Uc8QTURZYyN6yIzcTj4SIlktEWT6Xnaw6Pv9OA/exec") else { return }
                let b64 = videoData.base64EncodedString()
                let upObj: [String: Any] = [
                    "filename": filename,
                    "mimeType": "video/mp4",
                    "imageBase64": b64,
                    "ticket": ticket
                ]
                guard let upBody = try? JSONSerialization.data(withJSONObject: upObj) else { return }
                var uReq = URLRequest(url: scriptURL)
                uReq.httpMethod = "POST"
                uReq.timeoutInterval = 90
                uReq.setValue("text/plain;charset=utf-8", forHTTPHeaderField: "Content-Type")
                uReq.httpBody = upBody

                URLSession.shared.dataTask(with: uReq) { [weak self] uData, uResp, _ in
                    guard let uHttp = uResp as? HTTPURLResponse, uHttp.statusCode == 200,
                          let uData = uData,
                          let uJson = (try? JSONSerialization.jsonObject(with: uData)) as? [String: Any],
                          (uJson["ok"] as? Bool) == true,
                          let fileId = uJson["fileId"] as? String, !fileId.isEmpty else {
                        DispatchQueue.main.async { [weak self] in
                            self?.activeQuickShareVC?.setCloudSyncStatus("Local QR & AirDrop ready (cloud upload busy)")
                        }
                        return
                    }
                    let cloudShare = "\(AppLicence.serverUrl)/g/\(ctx.driveFolderId)#\(fileId)"
                    PBLocal.shared.setOnlineShareUrl(slug: slug, filename: filename, url: cloudShare)
                    DispatchQueue.main.async { [weak self] in
                        self?.activeQuickShareVC?.setOnlineShareURL(cloudShare)
                    }
                }.resume()
            }
        }.resume()
    }

    // MARK: - QR Scanner Delegate

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard isPairingScan else { return }
        for obj in metadataObjects {
            guard let qr = obj as? AVMetadataMachineReadableCodeObject,
                  let raw = qr.stringValue,
                  let normalized = Self.normalizeSendUrl(raw) else { continue }
            isPairingScan = false
            AudioServicesPlaySystemSound(1113)
            updateQRScanVisibility()
            verifyPairAndFetchConfig(url: normalized, silent: false)
            configureCameraSession()
            break
        }
    }

    // MARK: - Offline Wi-Fi Uploader + Retry Queue

    private func processNextUploadIfNeeded() {
        guard !isUploadingNow, !sendUrl.isEmpty else { return }
        guard let next = uploadQueue.first else {
            updatePendingUI()
            return
        }
        guard FileManager.default.fileExists(atPath: next.path) else {
            uploadQueue.removeFirst()
            processNextUploadIfNeeded()
            return
        }
        uploadQueue.removeFirst()
        currentUploadFile = next
        currentUploadRetries = 0
        startCurrentUpload()
    }

    private func startCurrentUpload() {
        guard let fileURL = currentUploadFile, !sendUrl.isEmpty else {
            isUploadingNow = false
            updatePendingUI()
            return
        }
        var comps = URLComponents(string: sendUrl + "/upload")
        comps?.queryItems = [URLQueryItem(name: "name", value: fileURL.lastPathComponent)]
        guard let targetURL = comps?.url else {
            isUploadingNow = false
            return
        }

        isUploadingNow = true
        activeUploadPct = 0
        currentUploadResponseData = Data()
        var req = URLRequest(url: targetURL)
        req.httpMethod = "POST"
        req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        updatePendingUI()

        let task = uploadSession.uploadTask(with: req, fromFile: fileURL)
        task.resume()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        guard totalBytesExpectedToSend > 0 else { return }
        activeUploadPct = min(99, max(0, Int((Double(totalBytesSent) / Double(totalBytesExpectedToSend)) * 100.0)))
        updatePendingUI()
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        currentUploadResponseData.append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let httpCode = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        let jsonOk = ((try? JSONSerialization.jsonObject(with: currentUploadResponseData, options: [])) as? [String: Any])?["ok"] as? Bool
        let succeeded = (error == nil && httpCode == 200 && jsonOk != false)

        if succeeded {
            if let f = currentUploadFile {
                try? FileManager.default.removeItem(at: f)
            }
            sentCount += 1
            currentUploadFile = nil
            isUploadingNow = false
            activeUploadPct = 0
            showToast("✓ Clip sent to 360 Desk (\(sentCount) sent)")
            updatePendingUI()
            processNextUploadIfNeeded()
            return
        }

        // Auto-retry up to 3 times on network error or 5xx
        let retryable = (error != nil || httpCode >= 500 || httpCode == 0)
        if retryable && currentUploadRetries < 3 {
            currentUploadRetries += 1
            let delays = [1.5, 3.0, 5.0]
            let delay = delays[min(delays.count - 1, currentUploadRetries - 1)]
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                self?.startCurrentUpload()
            }
            return
        }

        // Keep file on disk so user can tap "Retry pending"
        if let f = currentUploadFile, FileManager.default.fileExists(atPath: f.path), !uploadQueue.contains(f) {
            uploadQueue.append(f)
        }
        currentUploadFile = nil
        isUploadingNow = false
        activeUploadPct = 0
        showToast("Upload paused — clip saved on phone. Tap Retry pending when on booth Wi-Fi.")
        updatePendingUI()
    }

    // MARK: - Pairing, Heartbeat & Desk Sync

    private func verifyPairAndFetchConfig(url base: String, silent: Bool) {
        guard let helloURL = URL(string: base + "/hello?r=1") else { return }
        var req = URLRequest(url: helloURL)
        req.timeoutInterval = 4.0
        URLSession.shared.dataTask(with: req) { [weak self] data, resp, err in
            DispatchQueue.main.async {
                guard let self = self else { return }
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                if err == nil, code == 200,
                   let data = data,
                   let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                   (obj["ok"] as? Bool) == true {
                    self.sendUrl = base
                    UserDefaults.standard.set(base, forKey: Keys.sendUrl)
                    self.deskConnected = true
                    if !silent {
                        self.showToast("✓ Paired with laptop 360 Desk!")
                    }
                    self.updateUIState()
                    self.sendHeartbeat()
                    self.processNextUploadIfNeeded()
                    self.showCalibrationIntroIfNeeded()
                } else {
                    self.deskConnected = false
                    if !silent {
                        self.showToast("Could not reach laptop — check booth Wi-Fi.")
                    }
                    self.updateUIState()
                }
            }
        }.resume()
    }

    private func startHeartbeatTimer() {
        heartbeatTimer?.invalidate()
        heartbeatTimer = Timer.scheduledTimer(withTimeInterval: 0.75, repeats: true) { [weak self] _ in
            self?.sendHeartbeat()
        }
    }

    private func sendHeartbeat(force: Bool = false) {
        guard !isStandaloneMode, !sendUrl.isEmpty, let url = URL(string: sendUrl + "/arm-state") else { return }
        if !force && heartbeatInFlightCount > 0 { return }
        let reportedState: String
        switch phase {
        case .recording: reportedState = "recording"
        case .calibrating: reportedState = "calibrating"
        case .rendering: reportedState = isUploadingNow ? "uploading" : "idle"
        case .cooldown: reportedState = "cooldown"
        case .idle: reportedState = isUploadingNow ? "uploading" : "idle"
        }

        let batRaw = UIDevice.current.batteryLevel
        let batPct = batRaw >= 0 ? Int(round(batRaw * 100)) : -1
        let recSec = (phase == .recording) ? max(0.0, CACurrentMediaTime() - recordingStartedAt) : 0.0
        let payload: [String: Any] = [
            "device": UIDevice.current.name,
            "state": reportedState,
            "gyroDps": round(smoothedDps * 10) / 10,
            "thresholdDps": round(startThresholdDps),
            "battery": batPct,
            "fps": activeFps,
            "recSec": round(recSec * 10) / 10,
            "uploadPct": activeUploadPct,
            "lens": lensChoice.label
        ]
        guard let body = try? JSONSerialization.data(withJSONObject: payload) else { return }
        heartbeatInFlightCount += 1
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 3.0
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = body

        URLSession.shared.dataTask(with: req) { [weak self] data, resp, err in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.heartbeatInFlightCount = max(0, self.heartbeatInFlightCount - 1)
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                guard err == nil, code == 200,
                      let data = data,
                      let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                      (obj["ok"] as? Bool) == true else {
                    self.deskConnected = false
                    self.updateConnPill()
                    return
                }
                self.deskConnected = true
                if let cfg = obj["config"] as? [String: Any] {
                    self.applyDeskConfig(cfg)
                }
                if let cmds = obj["cmds"] as? [[String: Any]] {
                    for item in cmds {
                        if let cmd = item["cmd"] as? String {
                            self.executeDeskCommand(cmd)
                        }
                    }
                }
                self.updateConnPill()
            }
        }.resume()
    }

    private func applyDeskConfig(_ cfg: [String: Any]) {
        if let laptop = cfg["laptop"] as? String, !laptop.isEmpty {
            deskLaptopName = laptop
        }
        guard let a = cfg["arm"] as? [String: Any] else { return }
        var next = ArmConfig()
        if let t = a["trigger"] as? String, ["arm", "manual", "desk"].contains(t) { next.trigger = t }
        if let sm = a["stopMode"] as? String, ["follow", "fixed"].contains(sm) { next.stopMode = sm }
        if let fx = (a["fixedSec"] as? NSNumber)?.doubleValue { next.fixedSec = min(60, max(3, fx)) }
        if let tl = (a["tailSec"] as? NSNumber)?.doubleValue { next.tailSec = min(10, max(0, tl)) }
        if let mx = (a["maxSec"] as? NSNumber)?.doubleValue { next.maxSec = min(60, max(5, mx)) }
        if let cd = (a["cooldownSec"] as? NSNumber)?.doubleValue { next.cooldownSec = min(20, max(1, cd)) }
        if let fp = (a["fps"] as? NSNumber)?.intValue, [30, 60, 120].contains(fp) { next.fps = fp }

        let sig = "\(next.trigger)|\(next.stopMode)|\(next.fixedSec)|\(next.tailSec)|\(next.maxSec)|\(next.cooldownSec)|\(next.fps)"
        let hadSig = !lastConfigSig.isEmpty
        if sig != lastConfigSig {
            let fpsChanged = (next.fps != targetFps)
            lastConfigSig = sig
            armConfig = next
            targetFps = next.fps
            UserDefaults.standard.set(targetFps, forKey: Keys.fps)
            if fpsChanged && phase != .recording && !isPairingScan {
                configureCameraSession()
            }
            if hadSig {
                showToast("Settings updated from 360 Desk")
            }
            updateUIState()
        }
    }

    private func executeDeskCommand(_ cmd: String) {
        switch cmd {
        case "start":
            if phase == .idle || phase == .cooldown || phase == .rendering {
                if phase == .cooldown { phase = .idle }
                beginRecording(reason: "desk")
            }
        case "stop":
            pendingStartReason = nil
            if phase == .recording {
                stopRecording(reason: "desk")
            }
        case "calibrate":
            if phase != .recording {
                startCalibration()
            }
        default:
            break
        }
    }

    // MARK: - GoPro as the 360 camera (over the GoPro's own Wi-Fi)

    private static let goproGuideSeenKey = "pb4u_spin_arm_gopro_guide_seen"
    private static let goproGuideText = """
    1. Camera: a GoPro HERO10 Black or newer (also the HERO11 Mini, HERO12 and HERO13). A HERO9 Black needs firmware 1.70. HERO8 and older, the MAX and the 2024 HERO do not work.

    2. On the GoPro: choose Video mode, set 1080p at 60 or 120 fps with the Standard (H.264) option, set Auto Power Off to Never, and use an SD card with free space. The clip is also kept on the GoPro's card.

    3. On the GoPro choose Connections > Connect Device > GoPro App. Then on this device open Settings > Wi-Fi and join the GoPro's network (name and password are on the GoPro's screen). Stay connected if it says there is no internet. If iOS asks to find devices on your network, tap Allow. Come back here and tap GoPro.

    4. Spin the arm as usual. The GoPro records, and when the spin ends the clip is copied to this device and made into your video. This screen shows no live picture from the GoPro, so frame your shot on the GoPro's own screen. The next spin waits until the copy is done.

    5. While this device is on the GoPro's Wi-Fi, guests cannot scan the QR to download from it, and it cannot reach your Laptop 360 Desk. The video is still made on this device. Switch back to your normal Wi-Fi to share it.

    If the note about the GoPro is on the screen, tap it to see this guide again.
    """

    private func buildGoProPanel() {
        goproPanel.frame = previewContainer.bounds
        goproPanel.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        goproPanel.backgroundColor = UIColor(red: 0.05, green: 0.06, blue: 0.08, alpha: 1)
        goproPanel.isHidden = true
        goproPanel.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(didTapGoProPanel)))
        previewContainer.addSubview(goproPanel)

        goproTitleLabel.text = "🎥 GoPro"
        goproTitleLabel.font = .systemFont(ofSize: 30, weight: .heavy)
        goproTitleLabel.textColor = .white
        goproTitleLabel.textAlignment = .center

        goproInfoLabel.numberOfLines = 0
        goproInfoLabel.font = .systemFont(ofSize: 16, weight: .medium)
        goproInfoLabel.textColor = UIColor(white: 0.82, alpha: 1)
        goproInfoLabel.textAlignment = .center

        let stack = UIStackView(arrangedSubviews: [goproTitleLabel, goproInfoLabel])
        stack.axis = .vertical
        stack.spacing = 14
        stack.alignment = .fill
        stack.translatesAutoresizingMaskIntoConstraints = false
        goproPanel.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: goproPanel.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: goproPanel.leadingAnchor, constant: 32),
            stack.trailingAnchor.constraint(equalTo: goproPanel.trailingAnchor, constant: -32)
        ])
    }

    @objc private func didTapGoProPanel() {
        showGoProGuide()
    }

    private func showGoProGuide() {
        guard !hasTornDown, presentedViewController == nil else { return }
        UserDefaults.standard.set(true, forKey: Self.goproGuideSeenKey)
        let ac = UIAlertController(title: "Using a GoPro as your 360 camera", message: Self.goproGuideText, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "Got it", style: .default))
        present(ac, animated: true)
    }

    /// Shows the note panel in place of the built-in camera's live picture (or brings the live picture back).
    private func showGoProPanel(_ on: Bool) {
        let apply = { [weak self] in
            guard let self = self else { return }
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            self.previewLayer.isHidden = on
            CATransaction.commit()
            self.goproPanel.isHidden = !on
        }
        if Thread.isMainThread {
            apply()
        } else {
            DispatchQueue.main.async { apply() }
        }
    }

    private func refreshGoProPanel() {
        let body: String
        if goproReady {
            let name = gopro.model.isEmpty ? "GoPro" : gopro.model
            body = "Connected: \(name)\n\nThis screen shows no live picture from the GoPro. Frame your shot on the GoPro's own screen, then spin.\n\nTap here for the GoPro guide."
        } else if goproConnecting {
            body = "Looking for the GoPro…"
        } else {
            body = (goproStatus.isEmpty ? SpinGoProCamera.notFoundText : goproStatus) + "\n\nTap here for the GoPro guide."
        }
        goproInfoLabel.text = body
    }

    private func setGoProStatus(_ text: String) {
        goproStatus = text
        refreshGoProPanel()
    }

    /// The GoPro lens was picked: the built-in camera is switched off and the GoPro takes over.
    private func enterGoProMode() {
        let sess = session
        camQueue.async { if sess.isRunning { sess.stopRunning() } }
        showGoProPanel(true)
        fpsBadge.text = "GoPro"
        refreshGoProPanel()
        startGoProTimer()
        if !goproReady { connectGoPro() }
        updateUIState()
    }

    private func startGoProTimer() {
        guard goproTimer == nil else { return }
        goproTimer = Timer.scheduledTimer(withTimeInterval: 6.0, repeats: true) { [weak self] _ in
            self?.goproTick()
        }
    }

    private func stopGoProTimer() {
        goproTimer?.invalidate()
        goproTimer = nil
    }

    private func connectGoPro() {
        guard !goproConnecting, !goproReady, !hasTornDown else { return }
        goproConnecting = true
        refreshGoProPanel()
        let g = gopro
        goproQueue.async { [weak self] in
            var failure: String?
            do {
                try g.open()
            } catch {
                failure = (error as? SpinGoProCamera.Failure)?.message ?? error.localizedDescription
            }
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.goproConnecting = false
                guard self.lensChoice == .gopro, !self.hasTornDown else { return }
                if let failure = failure {
                    self.goproReady = false
                    self.setGoProStatus(failure)
                } else {
                    self.goproReady = true
                    self.goproMisses = 0
                    self.setGoProStatus("")
                }
                self.updateUIState()
            }
        }
    }

    /// Every few seconds: look for the GoPro again when it is not connected, or check it is still there when idle.
    private func goproTick() {
        guard lensChoice == .gopro, !hasTornDown, !isPairingScan else { return }
        if !goproReady {
            connectGoPro()
            return
        }
        guard phase != .recording, !goproBusy, !goproRecording else { return }
        let g = gopro
        goproQueue.async { [weak self] in
            let alive = g.ping()
            DispatchQueue.main.async { [weak self] in
                guard let self = self, self.lensChoice == .gopro, !self.goproBusy, self.phase != .recording else { return }
                if alive {
                    self.goproMisses = 0
                    return
                }
                self.goproMisses += 1
                if self.goproMisses >= 2 {
                    self.goproMisses = 0
                    self.goproReady = false
                    self.setGoProStatus("Lost the GoPro. Check it is on and awake, and that this device is still joined to its Wi-Fi.")
                    self.updateUIState()
                }
            }
        }
    }

    private func startGoProRecording(outURL: URL) {
        goproRecording = true
        let g = gopro
        goproQueue.async { [weak self] in
            var failure: String?
            do {
                try g.startRecording()
            } catch {
                failure = (error as? SpinGoProCamera.Failure)?.message ?? error.localizedDescription
            }
            guard let failure = failure else {
                DispatchQueue.main.async { [weak self] in self?.noteCameraRolling(outURL) }
                return
            }
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.goproRecording = false
                self.goproReady = false
                self.setGoProStatus(failure)
                guard self.phase == .recording, self.currentRecordingURL == outURL else { return }
                self.currentRecordingURL = nil
                self.recClockTimer?.invalidate()
                self.recClockTimer = nil
                self.phase = .idle
                self.updateUIState()
                self.sendHeartbeat(force: true)
                self.showToast("The GoPro did not start.")
            }
        }
    }

    /// Stops the GoPro, then copies the new clip to `outURL` and hands it to the normal "clip finished" path.
    private func stopGoProRecording(outURL: URL?) {
        goproRecording = false
        let g = gopro
        guard let outURL = outURL else {
            goproQueue.async { g.stopRecording() }
            return
        }
        goproBusy = true
        goproCopyPct = 0
        goproQueue.async { [weak self] in
            g.stopRecording()
            var failure: String?
            if let path = g.newClipPath() {
                do {
                    try g.download(path, to: outURL) { got, total in
                        let pct = total > 0 ? Int(got * 100 / total) : 0
                        DispatchQueue.main.async { [weak self] in
                            guard let self = self, self.goproBusy, pct >= self.goproCopyPct + 5 else { return }
                            self.goproCopyPct = min(pct, 99)
                            if self.phase == .cooldown {
                                self.centerTitleLabel.text = "Copying from GoPro \(self.goproCopyPct)%"
                            }
                        }
                    }
                    g.markKnown(path)
                } catch {
                    failure = (error as? SpinGoProCamera.Failure)?.message ?? error.localizedDescription
                }
            } else {
                failure = "The GoPro clip was not found on its card."
            }
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.goproBusy = false
                self.goproCopyPct = 0
                if let failure = failure {
                    self.showToast(failure)
                    // Same clean-up as a failed recording from the built-in camera.
                    let err = NSError(domain: "SpinArmGoPro", code: 2, userInfo: [AVErrorRecordingSuccessfullyFinishedKey: false])
                    self.fileOutput(self.movieOutput, didFinishRecordingTo: outURL, from: [], error: err)
                } else {
                    self.fileOutput(self.movieOutput, didFinishRecordingTo: outURL, from: [], error: nil)
                }
            }
        }
    }

    // MARK: - Actions

    @objc private func didTapClose() {
        if exitAfterSave { return }
        if phase == .recording {
            let ac = UIAlertController(title: "Stop recording & exit?", message: "The clip will be saved first, then this screen closes.", preferredStyle: .alert)
            ac.addAction(UIAlertAction(title: "Keep Recording", style: .cancel))
            ac.addAction(UIAlertAction(title: "Stop & Exit", style: .destructive) { [weak self] _ in
                guard let self = self else { return }
                self.requestExitAfterSave()
                self.stopRecording(reason: "exit")
            })
            present(ac, animated: true)
            return
        }
        // Clip still being finalised or rendered: wait for it instead of discarding it.
        if phase == .rendering || isBgRendering || !bgRenderQueue.isEmpty || movieOutput.isRecording || goproBusy {
            requestExitAfterSave()
            return
        }
        dismissSelf()
    }

    private func requestExitAfterSave() {
        guard !exitAfterSave else { return }
        exitAfterSave = true
        view.isUserInteractionEnabled = false
        showToast("Saving your 360 clip before closing…")
        // Safety net so the screen can never get stuck if saving stalls.
        let work = DispatchWorkItem { [weak self] in self?.finishExitIfRequested() }
        exitFallbackWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 60, execute: work)
    }

    private func finishExitIfRequested() {
        guard exitAfterSave else { return }
        exitAfterSave = false
        exitFallbackWork?.cancel()
        exitFallbackWork = nil
        view.isUserInteractionEnabled = true
        dismissSelf()
    }

    private func dismissSelf() {
        // Clips still waiting to render stay in the standalone pending folder and render when the screen next opens
        // (queueLeftoverStandaloneClips); one already rendering is saved even after the screen closes.
        bgRenderQueue.removeAll()
        publishPendingVideos()
        let done = onDismiss
        onDismiss = nil
        dismiss(animated: true) {
            done?()
        }
    }

    @objc private func didChangeLens() {
        guard phase != .recording, !goproBusy else {
            refreshLensSegments()
            return
        }
        let previous = lensChoice
        switch lensSeg.selectedSegmentIndex {
        case 0: lensChoice = .ultrawide
        case 2: lensChoice = .front
        case 3: lensChoice = .gopro
        default: lensChoice = .wide
        }
        UserDefaults.standard.set(lensChoice.rawValue, forKey: Keys.lens)
        if previous == .gopro && lensChoice != .gopro {
            stopGoProTimer()
            goproReady = false
            goproConnecting = false
        }
        if lensChoice == .gopro && !UserDefaults.standard.bool(forKey: Self.goproGuideSeenKey) {
            showGoProGuide()      // first time: how to set it up
        }
        configureCameraSession()
    }

    @objc private func didTapAeAfLock() {
        if goproMode {
            showToast("Set exposure on the GoPro itself.")
            return
        }
        aeAfLocked.toggle()
        let locked = aeAfLocked
        camQueue.async { [weak self] in
            guard let dev = self?.currentDevice else { return }
            do {
                try dev.lockForConfiguration()
                if locked {
                    if dev.isFocusModeSupported(.locked) { dev.focusMode = .locked }
                    if dev.isExposureModeSupported(.locked) { dev.exposureMode = .locked }
                } else {
                    if dev.isFocusModeSupported(.continuousAutoFocus) { dev.focusMode = .continuousAutoFocus }
                    if dev.isExposureModeSupported(.continuousAutoExposure) { dev.exposureMode = .continuousAutoExposure }
                }
                dev.unlockForConfiguration()
            } catch { /* ignore */ }
        }
        updateAeAfButtonUI()
        showToast(locked ? "AE/AF Locked" : "Auto Focus & Exposure On")
    }

    @objc private func didTapPreviewTap(_ gr: UITapGestureRecognizer) {
        guard !isPairingScan, !isScreenLocked, !isSettingsOpen, stationOverlay.isHidden, !goproMode else { return }
        let pt = gr.location(in: previewContainer)
        let devPt = previewLayer.captureDevicePointConverted(fromLayerPoint: pt)

        focusReticle.center = pt
        focusReticle.alpha = 1
        focusReticle.transform = CGAffineTransform(scaleX: 1.25, y: 1.25)
        UIView.animate(withDuration: 0.25) {
            self.focusReticle.transform = .identity
        } completion: { _ in
            UIView.animate(withDuration: 0.4, delay: 0.8) {
                self.focusReticle.alpha = 0
            }
        }

        let keepLock = aeAfLocked
        camQueue.async { [weak self] in
            guard let dev = self?.currentDevice else { return }
            do {
                try dev.lockForConfiguration()
                if dev.isFocusPointOfInterestSupported {
                    dev.focusPointOfInterest = devPt
                    if dev.isFocusModeSupported(keepLock ? .autoFocus : .continuousAutoFocus) {
                        dev.focusMode = keepLock ? .autoFocus : .continuousAutoFocus
                    }
                }
                if dev.isExposurePointOfInterestSupported {
                    dev.exposurePointOfInterest = devPt
                    if dev.isExposureModeSupported(keepLock ? .autoExpose : .continuousAutoExposure) {
                        dev.exposureMode = keepLock ? .autoExpose : .continuousAutoExposure
                    }
                }
                dev.unlockForConfiguration()
            } catch { /* ignore */ }
        }
    }

    @objc private func didTapCalibrate() { startCalibration() }
    @objc private func didTapCancelCal() { cancelCalibration() }

    @objc private func didTapRecord() {
        // While the last video renders on screen, Record starts the next guest (the render moves to the background).
        if phase == .recording {
            stopRecording(reason: "manual")
        } else {
            if phase == .cooldown { phase = .idle }
            beginRecording(reason: "manual")
        }
    }

    @objc private func handleKeyboardNotification(_ note: Notification) {
        guard let info = note.userInfo,
              let endFrame = info[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        let showing = note.name == UIResponder.keyboardWillShowNotification
        let inset = showing ? max(0, endFrame.height - view.safeAreaInsets.bottom + 12) : 0
        settingsScroll.contentInset.bottom = inset
        settingsScroll.verticalScrollIndicatorInsets.bottom = inset
        studioSheet.setKeyboardInset(inset)
    }

    @objc private func didTapLock() {
        isScreenLocked = true
        lockOverlay.isHidden = false
        view.bringSubviewToFront(lockOverlay)
        let autoArmed = isThresholdCalibrated && armConfig.trigger == "arm"
        lockStatusLabel.text = phase == .recording ? (centerTitleLabel.text ?? "● REC") : (autoArmed ? "● ARMED · Motion Auto-Start" : "READY · Manual")
    }

    @objc private func handleUnlockLongPress(_ gr: UILongPressGestureRecognizer) {
        if gr.state == .began {
            AudioServicesPlaySystemSound(1057)
            isScreenLocked = false
            lockOverlay.isHidden = true
            showToast("Screen unlocked")
        }
    }

    @objc private func didTapPairQR() {
        if isStandaloneMode {
            openStationModal()
            return
        }
        guard phase != .recording else {
            showToast("Stop recording before pairing.")
            return
        }
        isPairingScan = true
        updateQRScanVisibility()
        configureCameraSession()
    }

    @objc private func didTapConnPill() {
        didTapSettings()
    }

    @objc private func didTapQuickLook() {
        openStudioSheet(initialTab: nil)
    }

    @objc private func didTapHudCleanPreview() {
        enterCleanPreview(returnToStudio: false)
    }

    @objc private func didTapExitCleanPreview() {
        exitCleanPreview()
    }

    private func openStudioSheet(initialTab: SpinStudioSheetView.StudioTab?) {
        guard isStandaloneMode else {
            didTapSettings()
            return
        }
        if isSettingsOpen {
            isSettingsOpen = false
            settingsOverlay.isHidden = true
        }
        if isCleanPreview {
            isCleanPreview = false
            cleanPreviewReturnToStudio = false
            cleanPreviewOverlay.isHidden = true
        }
        isStudioSheetOpen = true
        studioSheet.fixedTimeSec = saStopMode == "fixed" ? Int(saFixedSec) : 0
        studioSheet.configure(
            look: studioLook,
            savedPresets: savedPresets,
            customOverlayImage: saOverlayImage,
            musicURL: resolvedMusicURL(),
            isSyncing: isCloudSyncing,
            initialTab: initialTab
        )
        studioSheet.isHidden = false
        view.bringSubviewToFront(studioSheet)
        view.bringSubviewToFront(toastLabel)
        lastPreviewStageSig = ""
        layoutLivePreviewStage()
        DispatchQueue.main.async { [weak self] in
            self?.layoutLivePreviewStage()
        }
        refreshLiveOverlayPreview()
    }

    private func closeStudioSheet() {
        view.endEditing(true)
        studioSheet.stopPreviewAudio()
        isStudioSheetOpen = false
        isCleanPreview = false
        cleanPreviewReturnToStudio = false
        cleanPreviewOverlay.isHidden = true
        studioSheet.isHidden = true
        SpinCloudSync.shared.saveLocalLook(studioLook)
        lastPreviewStageSig = ""
        layoutLivePreviewStage()
        refreshLiveOverlayPreview()
        updateUIState()
    }

    private func enterCleanPreview(returnToStudio: Bool) {
        guard isStandaloneMode, !isPairingScan else { return }
        view.endEditing(true)
        if isSettingsOpen {
            isSettingsOpen = false
            settingsOverlay.isHidden = true
        }
        cleanPreviewReturnToStudio = returnToStudio
        isCleanPreview = true
        if isStudioSheetOpen {
            studioSheet.stopPreviewAudio()
            studioSheet.isHidden = true
        }
        cleanPreviewOverlay.isHidden = false
        view.bringSubviewToFront(cleanPreviewOverlay)
        view.bringSubviewToFront(toastLabel)
        if isScreenLocked { view.bringSubviewToFront(lockOverlay) }
        lastPreviewStageSig = ""
        layoutLivePreviewStage()
        refreshLiveOverlayPreview()
    }

    private func exitCleanPreview() {
        guard isCleanPreview else { return }
        isCleanPreview = false
        cleanPreviewOverlay.isHidden = true
        if cleanPreviewReturnToStudio && isStudioSheetOpen {
            studioSheet.isHidden = false
            view.bringSubviewToFront(studioSheet)
            view.bringSubviewToFront(toastLabel)
        }
        cleanPreviewReturnToStudio = false
        lastPreviewStageSig = ""
        layoutLivePreviewStage()
        DispatchQueue.main.async { [weak self] in
            self?.layoutLivePreviewStage()
        }
        refreshLiveOverlayPreview()
    }

    /// Positions `previewStageBox` (live FX + frame + Top/Middle/Bottom text) inside the 100%
    /// unobstructed viewport area so NO HUD button or Studio sheet ever covers overlay text.
    private func layoutLivePreviewStage() {
        let w = view.bounds.width
        let h = view.bounds.height
        guard w > 0, h > 0 else { return }

        let hideHud = isCleanPreview || isStudioSheetOpen
        topBar.isHidden = hideHud
        bottomBar.isHidden = hideHud
        updateReadyShareCard()

        guard isStandaloneMode && !isPairingScan else {
            previewStageBox.isHidden = true
            return
        }

        let hasOverlayVisual = !overlayPreviewView.isHidden || !liveFxPreviewView.isHidden
        let showEmptyGuide = isStudioSheetOpen || isCleanPreview
        previewStageBox.isHidden = !(hasOverlayVisual || showEmptyGuide)

        let aspectRatio: CGFloat
        switch saAspect {
        case .square1x1: aspectRatio = 1.0
        case .landscape16x9: aspectRatio = 16.0 / 9.0
        default: aspectRatio = 9.0 / 16.0
        }

        let safe = view.safeAreaInsets
        var availL = safe.left + 10
        var availR = w - safe.right - 10
        var availT = safe.top + 10
        var availB = h - safe.bottom - 10
        var modeKey = "hud"

        if isCleanPreview {
            modeKey = "clean"
            availT = safe.top + 48 // clear of the floating top edge pill
            availB = h - safe.bottom - 12
        } else if isStudioSheetOpen {
            modeKey = "studio"
            let cardFrame = studioSheet.sheetCardFrameInSelf
            if studioSheet.isWideDrawerLayout {
                availR = max(availL + 72, cardFrame.minX - 10)
            } else {
                availT = safe.top + 8
                availB = max(availT + 72, cardFrame.minY - 8)
            }
        } else if phase == .recording {
            modeKey = "rec"
            availL = 0; availT = 0; availR = w; availB = h
        } else {
            // Camera HUD Idle: keep strictly BELOW topBar and ABOVE bottomBar so Bottom & Top text are never covered
            let topEnd = (!topBar.isHidden && topBar.frame.height > 0) ? (topBar.frame.maxY + 6) : (safe.top + 62)
            let botStart = (!bottomBar.isHidden && bottomBar.frame.height > 0) ? (bottomBar.frame.minY - 6) : (h - safe.bottom - 205)
            if botStart - topEnd >= 96 {
                availT = topEnd
                availB = botStart
            }
        }

        let availW = max(1, availR - availL)
        let availH = max(1, availB - availT)
        let stageW: CGFloat
        let stageH: CGFloat
        if availW / availH > aspectRatio {
            stageH = availH
            stageW = max(1, availH * aspectRatio)
        } else {
            stageW = availW
            stageH = max(1, availW / aspectRatio)
        }
        let stageX = round(availL + (availW - stageW) / 2.0)
        let stageY = round(availT + (availH - stageH) / 2.0)
        let rw = round(stageW)
        let rh = round(stageH)

        let sig = "\(modeKey)|\(Int(stageX)),\(Int(stageY)),\(Int(rw))x\(Int(rh))|\(studioLook.orient)"
        guard sig != lastPreviewStageSig else { return }
        lastPreviewStageSig = sig

        previewStageBox.frame = CGRect(x: stageX, y: stageY, width: rw, height: rh)
        liveFxPreviewView.frame = previewStageBox.bounds
        overlayPreviewView.frame = previewStageBox.bounds

        switch modeKey {
        case "studio":
            previewStageBox.backgroundColor = UIColor(red: 0x0A/255.0, green: 0x09/255.0, blue: 0x0E/255.0, alpha: 0.34)
            previewStageBox.layer.cornerRadius = 12
            previewStageBox.layer.borderWidth = 1.5
            previewStageBox.layer.borderColor = UIColor(white: 1, alpha: 0.50).cgColor
        case "clean":
            previewStageBox.backgroundColor = UIColor(red: 0x0A/255.0, green: 0x09/255.0, blue: 0x0E/255.0, alpha: 0.24)
            previewStageBox.layer.cornerRadius = 12
            previewStageBox.layer.borderWidth = 1.5
            previewStageBox.layer.borderColor = UIColor(white: 1, alpha: 0.44).cgColor
        case "hud":
            previewStageBox.backgroundColor = UIColor(red: 0x0A/255.0, green: 0x09/255.0, blue: 0x0E/255.0, alpha: 0.12)
            previewStageBox.layer.cornerRadius = 10
            previewStageBox.layer.borderWidth = 1
            previewStageBox.layer.borderColor = UIColor(white: 1, alpha: 0.26).cgColor
        default:
            previewStageBox.backgroundColor = .clear
            previewStageBox.layer.cornerRadius = 0
            previewStageBox.layer.borderWidth = 0
            previewStageBox.layer.borderColor = nil
        }
    }

    private func handleStudioLookChanged(_ next: SpinStudioLook) {
        var updated = next
        updated.updatedAt = Int64(Date().timeIntervalSince1970 * 1000)
        updated.source = "ios"
        studioLook = updated
        hydrateOverlayImageFromState()
        SpinCloudSync.shared.saveLocalLook(studioLook)
        refreshLiveOverlayPreview()
        updateUIState()
    }

    private func syncTemplatesFromCloud(forceApply: Bool, silent: Bool) {
        guard !isCloudSyncing, SpinCloudSync.shared.canSyncToCloud else {
            if !silent {
                showToast("Activate with your -360 code to sync Laptop templates.")
            }
            return
        }
        isCloudSyncing = true
        if isStudioSheetOpen {
            studioSheet.configure(look: studioLook, savedPresets: savedPresets, customOverlayImage: saOverlayImage, musicURL: resolvedMusicURL(), isSyncing: true)
        }
        SpinCloudSync.shared.pullFromCloud(currentLook: studioLook, forceApplyRemote: forceApply) { [weak self] res in
            guard let self = self else { return }
            self.isCloudSyncing = false
            self.savedPresets = res.presets
            if res.ok, res.appliedRemoteLook, let synced = res.syncedLook {
                self.studioLook = synced
                SpinCloudSync.shared.saveLocalLook(synced)
                self.hydrateOverlayImageFromState()
                self.refreshLiveOverlayPreview()
                self.updateUIState()
                let lbl = synced.templateName.isEmpty ? "Laptop template" : synced.templateName
                self.showToast("☁️ Loaded template from Laptop: \"\(lbl)\"")
            } else if !silent {
                if res.ok {
                    self.showToast("✓ Up to date (\(res.presets.count) saved presets)")
                } else {
                    self.showToast(res.error ?? "Offline — using saved template")
                }
            }
            if self.isStudioSheetOpen {
                self.studioSheet.configure(look: self.studioLook, savedPresets: self.savedPresets, customOverlayImage: self.saOverlayImage, musicURL: self.resolvedMusicURL(), isSyncing: false)
            }
        }
    }

    private func promptSaveCustomPreset() {
        let ac = UIAlertController(
            title: "Save 360 Preset",
            message: "Name this look (it also syncs back to your Laptop 360 Desk when online).",
            preferredStyle: .alert
        )
        ac.addTextField { [weak self] tf in
            tf.placeholder = "e.g. Sarah & Michael Wedding"
            tf.text = self?.studioLook.text1.isEmpty == false ? self?.studioLook.text1 : self?.studioLook.templateName
            tf.autocapitalizationType = .words
        }
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        ac.addAction(UIAlertAction(title: "Save & Sync", style: .default) { [weak self] _ in
            guard let self = self else { return }
            let raw = (ac.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !raw.isEmpty else { return }
            let name = String(raw.prefix(40))
            let id = self.savedPresets.first(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame })?.id
                ?? "sp_ios_\(Int64(Date().timeIntervalSince1970))"
            var lookCopy = self.studioLook
            lookCopy.activeDesignPreset = "custom:\(name)"
            lookCopy.templateName = name
            lookCopy.updatedAt = Int64(Date().timeIntervalSince1970 * 1000)
            lookCopy.source = "ios"
            let item = SpinSavedPreset(id: id, name: name, savedAt: lookCopy.updatedAt, look: lookCopy)

            self.savedPresets.removeAll { $0.id == id || $0.name.caseInsensitiveCompare(name) == .orderedSame }
            self.savedPresets.insert(item, at: 0)
            SpinCloudSync.shared.saveLocalPresets(self.savedPresets)
            self.studioLook = lookCopy
            SpinCloudSync.shared.saveLocalLook(lookCopy)
            self.updateUIState()
            if self.isStudioSheetOpen {
                self.studioSheet.configure(look: self.studioLook, savedPresets: self.savedPresets, customOverlayImage: self.saOverlayImage, musicURL: self.resolvedMusicURL(), isSyncing: true)
            }
            self.showToast("💾 Saved \"\(name)\" — syncing…")
            SpinCloudSync.shared.pushToCloud(activeLook: lookCopy, customOverlayImage: self.saOverlayImage, forceActiveLook: true) { [weak self] ok, _ in
                guard let self = self else { return }
                self.savedPresets = SpinCloudSync.shared.loadSavedPresets()
                if self.isStudioSheetOpen {
                    self.studioSheet.configure(look: self.studioLook, savedPresets: self.savedPresets, customOverlayImage: self.saOverlayImage, musicURL: self.resolvedMusicURL(), isSyncing: false)
                }
                if ok { self.showToast("☁️ Preset \"\(name)\" synced!") }
            }
        })
        present(ac, animated: true)
    }

    private func deleteSavedPreset(_ preset: SpinSavedPreset) {
        let ac = UIAlertController(title: "Delete \"\(preset.name)\"?", message: "Existing videos are not affected.", preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        ac.addAction(UIAlertAction(title: "Delete", style: .destructive) { [weak self] _ in
            guard let self = self else { return }
            self.savedPresets.removeAll { $0.id == preset.id }
            SpinCloudSync.shared.saveLocalPresets(self.savedPresets)
            var tombs = SpinCloudSync.shared.loadDeletedTombs()
            tombs[preset.id] = Int64(Date().timeIntervalSince1970 * 1000)
            SpinCloudSync.shared.saveDeletedTombs(tombs)
            if self.isStudioSheetOpen {
                self.studioSheet.configure(look: self.studioLook, savedPresets: self.savedPresets, customOverlayImage: self.saOverlayImage, musicURL: self.resolvedMusicURL(), isSyncing: false)
            }
            SpinCloudSync.shared.pushToCloud(activeLook: self.studioLook, customOverlayImage: self.saOverlayImage, forceActiveLook: false)
            self.showToast("Deleted \"\(preset.name)\"")
        })
        present(ac, animated: true)
    }

    private func openColorPicker(initial: UIColor, onPick: @escaping (UIColor) -> Void) {
        colorPickerCallback = onPick
        let cp = UIColorPickerViewController()
        cp.selectedColor = initial
        cp.supportsAlpha = false
        cp.delegate = self
        present(cp, animated: true)
    }

    func colorPickerViewControllerDidSelectColor(_ viewController: UIColorPickerViewController) {
        colorPickerCallback?(viewController.selectedColor)
    }

    func colorPickerViewControllerDidFinish(_ viewController: UIColorPickerViewController) {
        colorPickerCallback?(viewController.selectedColor)
        colorPickerCallback = nil
    }

    private func handleThermalStateChanged() {
        let state = ProcessInfo.processInfo.thermalState
        let hot = (state == .serious || state == .critical)
        if hot != thermalThrottled {
            thermalThrottled = hot
            refreshLiveOverlayPreview()
            if hot && studioLook.quality == 1080 {
                showToast("🌡️ Phone is warm — paused live FX preview (720p Fast recommended)")
            }
        }
    }

    private func openStationModal() {
        _ = LocalShareServer.shared.start()
        LocalShareServer.shared.ensureListening(forceRestart: false)
        let url = PBLocal.shared.stationUrl()
        if url.isEmpty {
            stationUrlLabel.text = "Connect this iPhone/iPad to Wi-Fi or Personal Hotspot first, then open Sharing Station on any tablet or laptop."
            stationQrView.image = nil
            stationQrView.superview?.isHidden = true        // no address yet: an empty white box looks broken
        } else {
            stationQrView.superview?.isHidden = false
            stationUrlLabel.text = url
            stationQrView.image = SpinQuickShareViewController.generateQRCode(from: url)
        }
        refreshStationWifiButton()
        stationOverlay.isHidden = false
    }

    private func refreshStationWifiButton() {
        if let w = PBLocal.shared.guestWifi() {
            stationWifiBtn.setTitle("📶 Guest Wi-Fi QR: \(w.ssid)", for: .normal)
        } else {
            stationWifiBtn.setTitle("📶 Add guest Wi-Fi QR", for: .normal)
        }
    }

    // The Sharing Station then shows "1 Join Wi-Fi" (a Wi-Fi QR) before "2 Save your video", plus an Android
    // "turn Mobile Data off" line: an offline booth's guests must be on its Wi-Fi to open the video QR.
    @objc private func didTapStationWifi() {
        let current = PBLocal.shared.guestWifi()
        let ac = UIAlertController(
            title: "Guest Wi-Fi QR",
            message: "Type the Wi-Fi or hotspot name and password your guests should join, exactly as written. The Sharing Station shows a QR that joins it in one scan, next to each video QR.",
            preferredStyle: .alert
        )
        ac.addTextField { tf in
            tf.placeholder = "Wi-Fi name"
            tf.text = current?.ssid ?? ""
            tf.autocorrectionType = .no
            tf.autocapitalizationType = .none
            tf.clearButtonMode = .whileEditing
        }
        ac.addTextField { tf in
            tf.placeholder = "Password (empty if none)"
            tf.text = current?.pass ?? ""
            tf.autocorrectionType = .no
            tf.autocapitalizationType = .none
            tf.clearButtonMode = .whileEditing
        }
        ac.addAction(UIAlertAction(title: "Save", style: .default) { [weak self, weak ac] _ in
            let ssid = ac?.textFields?.first?.text ?? ""
            let pass = (ac?.textFields?.count ?? 0) > 1 ? (ac?.textFields?[1].text ?? "") : ""
            PBLocal.shared.setGuestWifi(ssid: ssid, pass: pass)
            self?.refreshStationWifiButton()
            let trimmed = ssid.trimmingCharacters(in: .whitespacesAndNewlines)
            self?.showToast(trimmed.isEmpty ? "Guest Wi-Fi QR turned off" : "✓ Sharing Station now shows the Wi-Fi QR")
        })
        if current != nil {
            ac.addAction(UIAlertAction(title: "Turn off", style: .destructive) { [weak self] _ in
                PBLocal.shared.setGuestWifi(ssid: "", pass: "")
                self?.refreshStationWifiButton()
                self?.showToast("Guest Wi-Fi QR turned off")
            })
        }
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        present(ac, animated: true)
    }

    @objc private func didTapCloseStationModal() {
        stationOverlay.isHidden = true
    }

    @objc private func didTapCopyStationUrl() {
        let url = PBLocal.shared.stationUrl()
        guard !url.isEmpty else {
            showToast("Connect to Wi-Fi or Hotspot first.")
            return
        }
        UIPasteboard.general.string = url
        showToast("✓ Sharing Station URL copied!")
    }

    @objc private func didTapOpenStationSafari() {
        let urlStr = PBLocal.shared.stationUrl()
        guard !urlStr.isEmpty, let u = URL(string: urlStr) else {
            showToast("Connect to Wi-Fi or Hotspot first.")
            return
        }
        UIApplication.shared.open(u, options: [:], completionHandler: nil)
    }

    @objc private func didTapCancelQR() {
        isPairingScan = false
        updateQRScanVisibility()
        configureCameraSession()
    }

    @objc private func didTapManualUrl() {
        let ac = UIAlertController(
            title: "Pair with Laptop 360 Desk",
            message: "Paste the Send URL shown on the laptop's 360 Desk (e.g. http://192.168.1.20:47777/send/xxxx).",
            preferredStyle: .alert
        )
        ac.addTextField { [weak self] tf in
            tf.placeholder = "http://192.168.1.20:47777/send/..."
            tf.text = self?.sendUrl
            tf.keyboardType = .URL
            tf.autocapitalizationType = .none
            tf.autocorrectionType = .no
        }
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        ac.addAction(UIAlertAction(title: "Connect", style: .default) { [weak self] _ in
            guard let self = self else { return }
            let raw = ac.textFields?.first?.text ?? ""
            guard let norm = Self.normalizeSendUrl(raw) else {
                self.showToast("Invalid 360 Desk URL (must include /send/...).")
                return
            }
            self.isPairingScan = false
            self.updateQRScanVisibility()
            self.verifyPairAndFetchConfig(url: norm, silent: false)
            self.configureCameraSession()
        })
        present(ac, animated: true)
    }

    @objc private func didTapSettings() {
        if isCleanPreview { exitCleanPreview() }
        if isStudioSheetOpen { closeStudioSheet() }
        isSettingsOpen = true
        refreshSettingsUI()
        settingsOverlay.isHidden = false
        view.bringSubviewToFront(settingsOverlay)
        view.bringSubviewToFront(toastLabel)
        settingsOverlay.layoutIfNeeded()
        settingsScroll.setContentOffset(.zero, animated: false)
        updatePendingUI()
    }

    @objc private func didTapCloseSettings() {
        view.endEditing(true)
        commitTextFields()
        isSettingsOpen = false
        settingsOverlay.isHidden = true
        updateUIState()
    }

    @objc private func didTapCheckUpdate() {
        checkForAppUpdate(manual: true)
    }

    @objc private func didTapDownloadUpdate() {
        let target = pendingUpdateInfo?.url ?? SpinAppUpdateChecker.downloadsPageUrl
        guard let url = URL(string: target) else { return }
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    private func checkForAppUpdate(manual: Bool) {
        if isCheckingUpdate { return }
        isCheckingUpdate = true
        if manual {
            updateStatusLabel.text = "Checking for updates…"
            updateStatusLabel.textColor = UIColor(white: 0.78, alpha: 1)
            checkUpdateBtn.isEnabled = false
        }
        SpinAppUpdateChecker.shared.checkLatest { [weak self] res in
            guard let self = self else { return }
            self.isCheckingUpdate = false
            self.checkUpdateBtn.isEnabled = true
            if !res.ok {
                if manual {
                    self.updateStatusLabel.text = "Offline — connect to Wi-Fi and tap Check for Update."
                    self.updateStatusLabel.textColor = UIColor(red: 0.96, green: 0.65, blue: 0.14, alpha: 1)
                }
                return
            }
            if res.hasUpdate {
                self.pendingUpdateInfo = (res.downloadUrl, res.latestVersion)
                self.settingsBtn.setTitle("⚙️•", for: .normal)
                self.updateStatusLabel.text = "🚀 Update v\(res.latestVersion) ready (you have v\(res.currentVersion)). Download .ipa & install over this app in Sideloadly (same Apple ID keeps all settings)."
                self.updateStatusLabel.textColor = UIColor(red: 0.20, green: 0.78, blue: 0.35, alpha: 1)
                self.downloadUpdateBtn.setTitle("⬇ Download v\(res.latestVersion) (.ipa)", for: .normal)
                self.downloadUpdateBtn.isHidden = false
                if !manual {
                    self.showToast("Update v\(res.latestVersion) available — open ⚙️ Settings")
                }
            } else {
                self.pendingUpdateInfo = nil
                self.settingsBtn.setTitle("⚙️", for: .normal)
                self.updateStatusLabel.text = "✓ Up to date (v\(res.currentVersion))."
                self.updateStatusLabel.textColor = UIColor(white: 0.76, alpha: 1)
                self.downloadUpdateBtn.isHidden = true
                if manual {
                    self.showToast("Already on latest version (v\(res.currentVersion))")
                }
            }
        }
    }

    private func refreshSettingsUI() {
        modeSeg.selectedSegmentIndex = isStandaloneMode ? 0 : 1
        standaloneSettingsStack.isHidden = !isStandaloneMode
        deskSettingsStack.isHidden = isStandaloneMode

        threshSlider.value = Float(startThresholdDps)
        savePhotosSwitch.isOn = saveToPhotos
        onlineStack.isHidden = !SpinOnline.available || !isStandaloneMode
        onlineSwitch.isOn = SpinOnline.shared.enabled
        onlineNameField.text = SpinOnline.shared.albumName
        refreshOnlineStatus()
        threshReadoutLabel.text = isThresholdCalibrated
            ? String(format: "Trigger: %.0f°/s (Stop: %.0f°/s)", startThresholdDps, stopThresholdDps)
            : "Trigger: Not set — calibrate or drag slider"
        deskCfgSummaryLabel.text = "Desk sync: Start = \(armConfig.trigger), Stop = \(armConfig.stopMode == "fixed" ? "Fixed \(Int(armConfig.fixedSec))s" : "Follow arm + \(armConfig.tailSec)s tail"), \(targetFps) fps, Cooldown \(Int(armConfig.cooldownSec))s"

        motionMenuBtn.setTitle("Motion: \(saMotion.label) ▾", for: .normal)
        motionMenuBtn.menu = UIMenu(title: "Motion Effect", children: SpinRenderer.MotionPreset.allCases.map { preset in
            UIAction(title: preset.label, state: preset == saMotion ? .on : .off) { [weak self] _ in
                self?.selectMotionPreset(preset)
            }
        })

        switch saAspect {
        case .portrait9x16: aspectSeg.selectedSegmentIndex = 0
        case .square1x1: aspectSeg.selectedSegmentIndex = 1
        case .landscape16x9: aspectSeg.selectedSegmentIndex = 2
        }

        lookMenuBtn.setTitle("Color Look: \(saLook.label) ▾", for: .normal)
        lookMenuBtn.menu = UIMenu(title: "Color Look", children: SpinRenderer.ColorLook.allCases.map { lk in
            UIAction(title: lk.label, state: lk == saLook ? .on : .off) { [weak self] _ in
                self?.selectColorLook(lk)
            }
        })

        overlayThumbView.image = saOverlayImage
        overlayThumbView.isHidden = (saOverlayImage == nil)
        overlayStatusLabel.text = saOverlayImage == nil ? "No frame overlay (tap to add PNG)" : "Overlay active ✓"
        saTitleField.text = saTitleText
        saSubField.text = saSubText
        saTextShown = (saTitleText.trimmingCharacters(in: .whitespacesAndNewlines), saSubText.trimmingCharacters(in: .whitespacesAndNewlines))
        musicStatusLabel.text = saMusicFilename.isEmpty ? "No background music" : "🎵 \(saMusicFilename)"
        saTriggerSeg.selectedSegmentIndex = (saTrigger == "manual") ? 1 : 0
        if saStopMode == "fixed" {
            let near = Self.fixedTimes.enumerated().min { abs($0.element - saFixedSec) < abs($1.element - saFixedSec) }
            saStopSeg.selectedSegmentIndex = (near?.offset ?? 0) + 1
        } else {
            saStopSeg.selectedSegmentIndex = 0
        }
        saFpsSeg.selectedSegmentIndex = (targetFps >= 120) ? 1 : 0
        saTailSeg.selectedSegmentIndex = (saTailSec == 0.5) ? 1 : 0
        updateTailRowVisibility()
        skipShareSwitch.isOn = skipQuickSharePopup
    }

    /// The after-stop setting only matters when the video ends by following the arm.
    private func updateTailRowVisibility() {
        saTailLabel.isHidden = saStopMode == "fixed"
        saTailSeg.isHidden = saStopMode == "fixed"
        updateLengthNote()
    }

    /// Says what the time button does, or how long the arm has to turn in Follow.
    private func updateLengthNote() {
        let len = studioLook.targetDuration
        let sec = Int(saFixedSec)
        let turn = followTurnSec()
        var text = ""
        if isStandaloneMode && saStopMode == "fixed" {
            text = len > 0
                ? "Recording stops at \(sec) s, and the video is \(sec) s long, without intro and outro."
                : "Recording stops at \(sec) s. Final Video Length is on Auto, so the speed style decides how long the video is."
        } else if isStandaloneMode && len > 0 && turn > 0 {
            text = "For a \(len) s video keep the arm turning for \(turn) s or longer. A shorter turn gives a shorter video. If this device is not on the arm, it records for the full length."
        }
        saLengthNote.text = text
        saLengthNote.isHidden = text.isEmpty
    }

    @objc private func didChangeSaTail() {
        saTailSec = saTailSeg.selectedSegmentIndex == 1 ? 0.5 : 1.5
        UserDefaults.standard.set(saTailSec, forKey: Keys.saTailSec)
        if isStandaloneMode { armConfig.tailSec = saTailSec }
        updateLengthNote()
        updateUIState()
    }

    private func selectMotionPreset(_ preset: SpinRenderer.MotionPreset) {
        saMotion = preset
        UserDefaults.standard.set(preset.rawValue, forKey: Keys.motionPreset)
        refreshSettingsUI()
        updateUIState()
    }

    private func selectColorLook(_ look: SpinRenderer.ColorLook) {
        saLook = look
        UserDefaults.standard.set(look.rawValue, forKey: Keys.colorLook)
        refreshSettingsUI()
    }

    @objc private func didChangeOperatingMode() {
        let wantStandalone = (modeSeg.selectedSegmentIndex == 0)
        if wantStandalone && !PBLocal.shared.spinContext.standaloneAllowed {
            modeSeg.selectedSegmentIndex = 1
            isStandaloneMode = false
            showToast("Standalone 360 is off by default — enable 360 on this code in Admin.")
            refreshSettingsUI()
            updateUIState()
            return
        }
        isStandaloneMode = wantStandalone
        UserDefaults.standard.set(isStandaloneMode, forKey: Keys.standaloneMode)
        if isStandaloneMode {
            armConfig.trigger = saTrigger
            armConfig.stopMode = saStopMode
            armConfig.fixedSec = saFixedSec
            armConfig.tailSec = saTailSec
            if isPairingScan {
                isPairingScan = false
                updateQRScanVisibility()
                configureCameraSession()
            }
        } else {
            lastConfigSig = ""
            if sendUrl.isEmpty {
                isSettingsOpen = false
                settingsOverlay.isHidden = true
                isPairingScan = true
                updateQRScanVisibility()
                configureCameraSession()
            } else {
                verifyPairAndFetchConfig(url: sendUrl, silent: true)
            }
        }
        refreshLiveOverlayPreview()
        refreshSettingsUI()
        updateUIState()
    }

    @objc private func didChangeAspect() {
        switch aspectSeg.selectedSegmentIndex {
        case 1: saAspect = .square1x1
        case 2: saAspect = .landscape16x9
        default: saAspect = .portrait9x16
        }
        UserDefaults.standard.set(saAspect.rawValue, forKey: Keys.outputAspect)
        SpinCloudSync.shared.saveLocalLook(studioLook)
        refreshLiveOverlayPreview()
        updateUIState()
    }

    @objc private func didChangeSaTrigger() {
        let wantAuto = (saTriggerSeg.selectedSegmentIndex == 0)
        if wantAuto && !isThresholdCalibrated {
            saTriggerSeg.selectedSegmentIndex = 1
            let ac = UIAlertController(
                title: "Calibrate 360 Arm First",
                message: "Auto-Spin needs your 360 arm's rotation speed so normal bumps won't trigger recording.\n\nClamp your phone on the 360 arm and run the 5-second calibration, or enable it now with the default 25°/s threshold.",
                preferredStyle: .alert
            )
            ac.addAction(UIAlertAction(title: "🎯 Calibrate Now", style: .default) { [weak self] _ in
                self?.startCalibration()
            })
            ac.addAction(UIAlertAction(title: "Use 25°/s Default", style: .default) { [weak self] _ in
                guard let self = self else { return }
                self.isThresholdCalibrated = true
                self.saveThresholds()
                self.saTrigger = "arm"
                UserDefaults.standard.set(self.saTrigger, forKey: Keys.saTrigger)
                if self.isStandaloneMode { self.armConfig.trigger = self.saTrigger }
                self.refreshSettingsUI()
                self.updateUIState()
            })
            ac.addAction(UIAlertAction(title: "Cancel", style: .cancel))
            present(ac, animated: true)
            return
        }
        saTrigger = wantAuto ? "arm" : "manual"
        UserDefaults.standard.set(saTrigger, forKey: Keys.saTrigger)
        if isStandaloneMode { armConfig.trigger = saTrigger }
        updateUIState()
    }

    @objc private func didChangeSaStopMode() {
        let picked = saStopSeg.selectedSegmentIndex - 1
        if Self.fixedTimes.indices.contains(picked) {
            saStopMode = "fixed"
            saFixedSec = Self.fixedTimes[picked]
        } else {
            saStopMode = "follow"
        }
        saveStopMode()
    }

    private func saveStopMode() {
        UserDefaults.standard.set(saStopMode, forKey: Keys.saStopMode)
        UserDefaults.standard.set(saFixedSec, forKey: Keys.saFixedSec)
        if isStandaloneMode {
            armConfig.stopMode = saStopMode
            armConfig.fixedSec = saFixedSec
        }
        updateTailRowVisibility()
        updateUIState()
    }

    /// One number for both: a length chosen in Studio also moves the time button (in Follow there is no button to move).
    private func studioLengthPicked(_ sec: Int) {
        guard saStopMode == "fixed", sec > 0, sec != Int(saFixedSec) else { return }
        saFixedSec = Double(sec)
        if let i = Self.fixedTimes.firstIndex(of: saFixedSec) { saStopSeg.selectedSegmentIndex = i + 1 }
        saveStopMode()
        showToast("Recording time is now \(sec) s too.")
    }

    @objc private func didChangeSaFps() {
        let nextFps = (saFpsSeg.selectedSegmentIndex == 1) ? 120 : 60
        guard nextFps != targetFps else { return }
        targetFps = nextFps
        UserDefaults.standard.set(targetFps, forKey: Keys.fps)
        if phase != .recording && !isPairingScan {
            configureCameraSession()
        }
    }

    @objc private func didToggleSkipShare() {
        skipQuickSharePopup = skipShareSwitch.isOn
        UserDefaults.standard.set(skipQuickSharePopup, forKey: Keys.skipQuickShare)
    }

    @objc private func commitTextFields() {
        guard saTitleField.superview != nil else { return }
        let title = (saTitleField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let sub = (saSubField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // Only what the operator typed: boxes filled before the look changed elsewhere must not put old words back.
        guard title != saTextShown.0 || sub != saTextShown.1 else { return }
        saTextShown = (title, sub)
        UserDefaults.standard.set(title, forKey: Keys.overlayTitle)
        UserDefaults.standard.set(sub, forKey: Keys.overlaySub)
        // The Settings title boxes edit the 360 look like the Studio does: saved in the look with a new edit time.
        // Before, the words stayed in memory only, so reopening the 360 screen or the next cloud sync put the old
        // template's names back on the next videos (some videos of one event had the right names, some the old ones).
        var next = studioLook
        next.text1 = title
        next.text2 = sub
        if (!title.isEmpty || !sub.isEmpty) && !next.textOn { next.textOn = true }
        handleStudioLookChanged(next)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        commitTextFields()
        return true
    }

    @objc private func didTapPickOverlayPhotos() {
        var cfg = PHPickerConfiguration(photoLibrary: .shared())
        cfg.filter = .images
        cfg.selectionLimit = 1
        let picker = PHPickerViewController(configuration: cfg)
        picker.delegate = self
        present(picker, animated: true)
    }

    @objc private func didTapPickOverlayFiles() {
        activePickerKind = .overlayFile
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.png, .image], asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        present(picker, animated: true)
    }

    @objc private func didTapClearOverlay() {
        if !saOverlayFilename.isEmpty {
            try? FileManager.default.removeItem(at: PBLocal.shared.overlaysDirectory().appendingPathComponent(saOverlayFilename))
        }
        saOverlayFilename = ""
        saOverlayImage = nil
        studioLook.customFrameAssetId = ""
        if studioLook.frameStyle == "custom" {
            studioLook.frameStyle = "none"
            studioLook.overlay = false
        }
        SpinCloudSync.shared.saveLocalLook(studioLook)
        UserDefaults.standard.set("", forKey: Keys.overlayFile)
        refreshLiveOverlayPreview()
        if isStudioSheetOpen {
            studioSheet.configure(look: studioLook, savedPresets: savedPresets, customOverlayImage: saOverlayImage, musicURL: resolvedMusicURL(), isSyncing: isCloudSyncing)
        }
        refreshSettingsUI()
        updateUIState()
    }

    @objc private func didTapPickMusic() {
        activePickerKind = .musicFile
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.audio], asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        present(picker, animated: true)
    }

    @objc private func didTapClearMusic() {
        if !saMusicFilename.isEmpty {
            try? FileManager.default.removeItem(at: PBLocal.shared.overlaysDirectory().appendingPathComponent(saMusicFilename))
        }
        saMusicFilename = ""
        studioLook.musicAssetId = ""
        studioLook.musicName = ""
        SpinCloudSync.shared.saveLocalLook(studioLook)
        UserDefaults.standard.set("", forKey: Keys.musicFile)
        if isStudioSheetOpen {
            studioSheet.configure(look: studioLook, savedPresets: savedPresets, customOverlayImage: saOverlayImage, musicURL: resolvedMusicURL(), isSyncing: isCloudSyncing)
        }
        refreshSettingsUI()
    }

    // MARK: - Intro / Outro Clips

    private static func endClipKey(_ slot: SpinStudioSheetView.EndClipSlot) -> String {
        return slot == .intro ? Keys.introFile : Keys.outroFile
    }

    private func endClipURL(_ slot: SpinStudioSheetView.EndClipSlot) -> URL? {
        guard let name = saEndClipFiles[slot] else { return nil }
        let u = PBLocal.shared.overlaysDirectory().appendingPathComponent(name)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }

    private func loadEndClips() {
        for slot in SpinStudioSheetView.EndClipSlot.allCases {
            let name = UserDefaults.standard.string(forKey: Self.endClipKey(slot)) ?? ""
            saEndClipFiles[slot] = name.isEmpty ? nil : name
            if endClipURL(slot) == nil { saEndClipFiles[slot] = nil }
        }
        // A replaced or cleared clip stays on disk until now: videos already waiting to render may still need it.
        guard Self.rawClipsInFlight.isEmpty else { return }
        let dir = PBLocal.shared.overlaysDirectory()
        let keep = Set(saEndClipFiles.values)
        for name in (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        where name.hasPrefix("endclip_") && !keep.contains(name) {
            try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
        }
    }

    private func setEndClip(_ slot: SpinStudioSheetView.EndClipSlot, name: String?) {
        saEndClipFiles[slot] = name
        UserDefaults.standard.set(name ?? "", forKey: Self.endClipKey(slot))
        refreshEndClipCards()
    }

    private func refreshEndClipCards() {
        studioSheet.setEndClips(intro: endClipURL(.intro), outro: endClipURL(.outro), preparing: endClipPreparing)
    }

    private func pickEndClip(_ slot: SpinStudioSheetView.EndClipSlot, fromFiles: Bool) {
        // One video job at a time: two together can run the phone out of memory.
        guard endClipPreparing == nil, phase != .recording, phase != .rendering, !isBgRendering else {
            showToast("Wait until the current video is finished, then add the clip.")
            return
        }
        endClipPickSlot = slot
        if fromFiles {
            activePickerKind = .endClipFile
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.movie], asCopy: true)
            picker.delegate = self
            picker.allowsMultipleSelection = false
            present(picker, animated: true)
        } else {
            var cfg = PHPickerConfiguration(photoLibrary: .shared())
            cfg.filter = .videos
            cfg.selectionLimit = 1
            cfg.preferredAssetRepresentationMode = .current
            let picker = PHPickerViewController(configuration: cfg)
            picker.delegate = self
            endClipPhotoPicker = picker
            present(picker, animated: true)
        }
    }

    private static func endClipTempURL(ext: String) -> URL {
        return FileManager.default.temporaryDirectory
            .appendingPathComponent("pb4u-endclip-src-\(UUID().uuidString)")
            .appendingPathExtension(ext.isEmpty ? "mp4" : ext)
    }

    private func didPickEndClipVideo(_ item: NSItemProvider) {
        guard item.hasItemConformingToTypeIdentifier(UTType.movie.identifier) else {
            showToast("Could not open that video.")
            return
        }
        let slot = endClipPickSlot
        endClipPreparing = slot
        refreshEndClipCards()
        item.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { [weak self] url, _ in
            // The file is only there until this block returns.
            var copy: URL? = nil
            if let url = url {
                let tmp = SpinArmViewController.endClipTempURL(ext: url.pathExtension)
                if (try? FileManager.default.copyItem(at: url, to: tmp)) != nil { copy = tmp }
            }
            DispatchQueue.main.async { self?.prepareEndClip(slot, tempCopy: copy) }
        }
    }

    /// Makes the picked video (`tempCopy`, removed afterwards) into the intro or outro.
    private func prepareEndClip(_ slot: SpinStudioSheetView.EndClipSlot, tempCopy: URL?) {
        guard let src = tempCopy else {
            endClipPreparing = nil
            refreshEndClipCards()
            showToast("Could not open that video. If it is still in iCloud, connect to the internet and try again.")
            return
        }
        endClipPreparing = slot
        refreshEndClipCards()
        let sourceSec = CMTimeGetSeconds(AVURLAsset(url: src).duration)
        SpinRenderer.prepareEndClip(sourceURL: src) { [weak self] result in
            try? FileManager.default.removeItem(at: src)
            guard let self = self else {
                if case .success(let made) = result { try? FileManager.default.removeItem(at: made) }
                return
            }
            self.endClipPreparing = nil
            switch result {
            case .failure(let err):
                self.refreshEndClipCards()
                self.showToast("Could not use that video: \(err.localizedDescription)")
            case .success(let made):
                let name = "endclip_\(slot.rawValue)_\(Int64(Date().timeIntervalSince1970)).mp4"
                let dest = PBLocal.shared.overlaysDirectory().appendingPathComponent(name)
                try? FileManager.default.removeItem(at: dest)
                guard (try? FileManager.default.moveItem(at: made, to: dest)) != nil else {
                    try? FileManager.default.removeItem(at: made)
                    self.refreshEndClipCards()
                    self.showToast("Could not save the clip. Check the free space on this device.")
                    return
                }
                self.setEndClip(slot, name: name)
                let cut = sourceSec.isFinite && sourceSec > SpinRenderer.endClipMaxSec + 0.2
                self.showToast(cut ? "✓ \(slot.title) ready (first 5 seconds used)" : "✓ \(slot.title) ready")
            }
        }
    }

    private func refreshLiveOverlayPreview() {
        guard isStandaloneMode && !isPairingScan else {
            lastLiveOverlaySig = ""
            overlayPreviewView.image = nil
            overlayPreviewView.isHidden = true
            liveFxPreviewView.isHidden = true
            liveFxPreviewView.update(look: studioLook, pausedForPerf: true)
            layoutLivePreviewStage()
            return
        }
        // Live 24fps particle FX viewfinder preview (auto-paused during recording, export, or thermal throttling!)
        let perfPaused = (phase == .recording || phase == .rendering || isBgRendering || thermalThrottled)
        liveFxPreviewView.isHidden = !(SpinFxEngine.isParticleFx(studioLook.fx) && studioLook.fxOpacity > 0)
        liveFxPreviewView.update(look: studioLook, pausedForPerf: perfPaused)
        layoutLivePreviewStage()

        // Pre-baked 540p static preview (Designer Frame / Custom PNG + Styled Text) rendered OFF main thread
        let previewSize = saAspect.renderSize(quality: 540)
        let key = !studioLook.customFrameAssetId.isEmpty ? studioLook.customFrameAssetId : saOverlayFilename
        let sig = "\(Int(previewSize.width))x\(Int(previewSize.height))|\(studioLook.frameCacheSignature(customOverlayId: key))|\(studioLook.textCacheSignature())"
        if sig == lastLiveOverlaySig { return }
        lastLiveOverlaySig = sig
        overlayPreviewGen += 1
        let gen = overlayPreviewGen
        let lookSnap = studioLook
        let imgSnap = saOverlayImage
        overlayPreviewQueue.async { [weak self] in
            let baked = SpinFrameRenderer.renderCombinedPreview(size: previewSize, look: lookSnap, customOverlay: imgSnap, customOverlayKey: key)
            DispatchQueue.main.async {
                guard let self = self, self.overlayPreviewGen == gen else { return }
                self.overlayPreviewView.image = baked
                self.overlayPreviewView.isHidden = (baked == nil)
                self.layoutLivePreviewStage()
            }
        }
    }

    private func installOverlayImageData(_ data: Data) {
        guard let img = UIImage(data: data) else {
            showToast("Could not read selected image.")
            return
        }
        let dir = PBLocal.shared.overlaysDirectory()
        if !saOverlayFilename.isEmpty {
            try? FileManager.default.removeItem(at: dir.appendingPathComponent(saOverlayFilename))
        }
        let name = "overlay_\(Int64(Date().timeIntervalSince1970)).png"
        let dest = dir.appendingPathComponent(name)
        let pngData = (img.pngData()) ?? data
        try? pngData.write(to: dest)
        saOverlayFilename = name
        saOverlayImage = UIImage(data: pngData) ?? img
        hydratedOverlayKey = "local:\(name)"
        lastLiveOverlaySig = ""
        studioLook.frameStyle = "custom"
        studioLook.overlay = true
        studioLook.customFrameAssetId = ""
        SpinCloudSync.shared.saveLocalLook(studioLook)
        UserDefaults.standard.set(name, forKey: Keys.overlayFile)
        refreshLiveOverlayPreview()
        if isStudioSheetOpen {
            studioSheet.configure(look: studioLook, savedPresets: savedPresets, customOverlayImage: saOverlayImage, musicURL: resolvedMusicURL(), isSyncing: isCloudSyncing)
        }
        refreshSettingsUI()
        updateUIState()
        showToast("✓ Custom PNG frame loaded")
    }

    // MARK: - PHPickerViewControllerDelegate & UIDocumentPickerDelegate

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let item = results.first?.itemProvider else { return }
        if picker === endClipPhotoPicker {
            didPickEndClipVideo(item)
            return
        }
        let loadFallbackUIImage: () -> Void = { [weak self] in
            if item.canLoadObject(ofClass: UIImage.self) {
                item.loadObject(ofClass: UIImage.self) { [weak self] obj, _ in
                    DispatchQueue.main.async {
                        if let img = obj as? UIImage, let png = img.pngData() {
                            self?.installOverlayImageData(png)
                        } else {
                            self?.showToast("Could not load selected image.")
                        }
                    }
                }
            } else {
                DispatchQueue.main.async { self?.showToast("Could not load selected image.") }
            }
        }
        if item.hasItemConformingToTypeIdentifier(UTType.png.identifier) {
            item.loadDataRepresentation(forTypeIdentifier: UTType.png.identifier) { [weak self] data, _ in
                if let d = data, !d.isEmpty {
                    DispatchQueue.main.async { self?.installOverlayImageData(d) }
                } else {
                    loadFallbackUIImage()
                }
            }
            return
        }
        if item.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            item.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { [weak self] data, _ in
                if let d = data, let img = UIImage(data: d), let png = img.pngData() {
                    DispatchQueue.main.async { self?.installOverlayImageData(png) }
                } else {
                    loadFallbackUIImage()
                }
            }
            return
        }
        loadFallbackUIImage()
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let src = urls.first else { return }
        let scoped = src.startAccessingSecurityScopedResource()
        defer { if scoped { src.stopAccessingSecurityScopedResource() } }
        let dir = PBLocal.shared.overlaysDirectory()
        switch activePickerKind {
        case .overlayFile:
            if let data = try? Data(contentsOf: src), !data.isEmpty {
                installOverlayImageData(data)
            } else {
                showToast("Could not read selected PNG file.")
            }
        case .musicFile:
            if !saMusicFilename.isEmpty {
                try? FileManager.default.removeItem(at: dir.appendingPathComponent(saMusicFilename))
            }
            let rawName = src.lastPathComponent
            let clean = rawName.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
            let dest = dir.appendingPathComponent(clean.isEmpty ? "music.mp3" : clean)
            try? FileManager.default.removeItem(at: dest)
            if (try? FileManager.default.copyItem(at: src, to: dest)) != nil {
                saMusicFilename = dest.lastPathComponent
                studioLook.musicAssetId = ""
                studioLook.musicName = saMusicFilename
                studioLook.audio = "music"
                SpinCloudSync.shared.saveLocalLook(studioLook)
                UserDefaults.standard.set(saMusicFilename, forKey: Keys.musicFile)
                if isStudioSheetOpen {
                    studioSheet.configure(look: studioLook, savedPresets: savedPresets, customOverlayImage: saOverlayImage, musicURL: resolvedMusicURL(), isSyncing: isCloudSyncing)
                }
                refreshSettingsUI()
                showToast("✓ Music loaded: \(saMusicFilename)")
            } else {
                showToast("Could not copy audio file.")
            }
        case .endClipFile:
            let tmp = Self.endClipTempURL(ext: src.pathExtension)
            prepareEndClip(endClipPickSlot, tempCopy: (try? FileManager.default.copyItem(at: src, to: tmp)) != nil ? tmp : nil)
        }
    }

    @objc private func didSlideThreshold() {
        startThresholdDps = round(Double(threshSlider.value))
        stopThresholdDps = round(min(startThresholdDps - 4.0, max(5.0, startThresholdDps * 0.45)))
        isThresholdCalibrated = true
        threshReadoutLabel.text = String(format: "Trigger: %.0f°/s (Stop: %.0f°/s)", startThresholdDps, stopThresholdDps)
        saveThresholds()
        updateUIState()
    }

    @objc private func didToggleSavePhotos() {
        saveToPhotos = savePhotosSwitch.isOn
        UserDefaults.standard.set(saveToPhotos, forKey: Keys.savePhotos)
    }

    /// Opens the Event videos list (pick a whole event, then Share or Save all to Photos).
    @objc private func didTapEventVideos() {
        guard presentedViewController == nil else { return }
        present(SpinEventVideosViewController(), animated: true)
    }

    // MARK: - Online mode

    @objc private func didToggleOnline() {
        SpinOnline.shared.enabled = onlineSwitch.isOn
        refreshOnlineStatus()
        showToast(onlineSwitch.isOn ? "☁️ Online mode on: guests can use their own data" : "Online mode off: guests need the booth Wi-Fi")
    }

    @objc private func didEditOnlineName() {
        let name = (onlineNameField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard name != SpinOnline.shared.albumName else { return }
        SpinOnline.shared.albumName = name
        refreshOnlineStatus()
    }

    /// The line under the switch, and the little cloud on the camera screen.
    private func refreshOnlineStatus() {
        let on = SpinOnline.shared.enabled
        let s = SpinOnline.shared.status()
        if !on && s.waiting == 0 {
            onlineTag = ""
        } else {
            onlineTag = "  ·  ☁️" + (s.problem.isEmpty ? "" : "⚠️") + (s.waiting > 0 ? " \(s.waiting)" : "")
        }
        guard isSettingsOpen, !onlineStack.isHidden else { return }
        onlineNameRow.isHidden = !on || !SpinOnline.shared.usesAlbumName
        let left = s.waiting == 1 ? "1 video" : "\(s.waiting) videos"
        var text = ""
        var color = UIColor(red: 0.55, green: 0.85, blue: 0.68, alpha: 1)
        if !s.problem.isEmpty && (on || s.waiting > 0) {
            text = "⚠️ \(s.problem)" + (s.waiting > 0 ? " Still to send: \(left)." : "")
            color = UIColor(red: 0.96, green: 0.72, blue: 0.30, alpha: 1)
        } else if s.waiting > 0 {
            text = "☁️ Sending \(left)… \(s.percent)%. Keep the app open until it is done."
        } else if on {
            text = s.ready ? "✓ Ready. Online album: \(SpinOnline.shared.album)" : "Connecting…"
        }
        onlineStatusLabel.text = text
        onlineStatusLabel.textColor = color
        onlineStatusLabel.isHidden = text.isEmpty
    }

    private func buildOnlineSettings() {
        let lbl = UILabel()
        lbl.text = "☁️ Online mode"
        lbl.font = .systemFont(ofSize: 14, weight: .bold)
        lbl.textColor = .white
        onlineSwitch.addTarget(self, action: #selector(didToggleOnline), for: .valueChanged)
        let row = UIStackView(arrangedSubviews: [lbl, onlineSwitch])
        row.axis = .horizontal
        row.alignment = .center

        let note = UILabel()
        note.text = "On: videos go to your online gallery by themselves, and guests open their QR with their own mobile data. No Wi-Fi needed. It uses this phone's internet: about 10 MB for a 20-second video (17 MB in 1080p). Videos stay online for 7 days. Off: guests need the booth Wi-Fi."
        note.font = .systemFont(ofSize: 11.5, weight: .regular)
        note.textColor = UIColor(white: 0.76, alpha: 1)
        note.numberOfLines = 0

        let nameLbl = UILabel()
        nameLbl.text = "Event name"
        nameLbl.font = .systemFont(ofSize: 12.5, weight: .medium)
        nameLbl.textColor = UIColor(white: 0.85, alpha: 1)
        nameLbl.setContentHuggingPriority(.required, for: .horizontal)
        nameLbl.setContentCompressionResistancePriority(.required, for: .horizontal)
        onlineNameField.attributedPlaceholder = NSAttributedString(string: "e.g. Santos Wedding (the date is added)", attributes: [.foregroundColor: UIColor(white: 0.55, alpha: 1)])
        onlineNameField.font = .systemFont(ofSize: 13, weight: .medium)
        onlineNameField.textColor = .white
        onlineNameField.backgroundColor = UIColor(white: 1, alpha: 0.10)
        onlineNameField.layer.cornerRadius = 8
        onlineNameField.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 10, height: 10))
        onlineNameField.leftViewMode = .always
        onlineNameField.returnKeyType = .done
        onlineNameField.autocorrectionType = .no
        onlineNameField.delegate = self
        onlineNameField.addTarget(self, action: #selector(didEditOnlineName), for: .editingDidEnd)
        onlineNameField.heightAnchor.constraint(equalToConstant: 38).isActive = true
        [nameLbl, onlineNameField].forEach { onlineNameRow.addArrangedSubview($0) }
        onlineNameRow.axis = .horizontal
        onlineNameRow.alignment = .center
        onlineNameRow.spacing = 8

        onlineStatusLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        onlineStatusLabel.numberOfLines = 0

        [row, note, onlineNameRow, onlineStatusLabel].forEach { onlineStack.addArrangedSubview($0) }
        onlineStack.axis = .vertical
        onlineStack.spacing = 6
    }

    /// Settings > Guest QR: one QR per video (default), or one QR for the whole event (the event page with every video).
    /// Read each time a QR is shown (the QR screen and the Sharing Station), so it applies from the next QR.
    @objc private func didChangeQrMode(_ sender: UISegmentedControl) {
        let whole = (sender.selectedSegmentIndex == 1)
        PBLocal.shared.spinQrWholeEvent = whole
        showToast(whole ? "✓ One QR for the whole event" : "✓ One QR per video")
    }

    @objc private func didTapRetryPending() {
        refreshPendingQueueFromDisk()
        if sendUrl.isEmpty {
            showToast("Pair with a laptop 360 Desk first.")
            return
        }
        processNextUploadIfNeeded()
    }

    // MARK: - UI Construction & State Updates

    private func buildUI() {
        previewContainer.frame = view.bounds
        previewContainer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        previewContainer.backgroundColor = .black
        previewContainer.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(didTapPreviewTap(_:))))
        view.addSubview(previewContainer)

        previewLayer = AVCaptureVideoPreviewLayer(session: session)
        previewLayer.videoGravity = .resizeAspectFill
        previewLayer.frame = previewContainer.bounds
        previewContainer.layer.addSublayer(previewLayer)
        buildGoProPanel()

        previewStageBox.frame = previewContainer.bounds
        previewStageBox.autoresizingMask = []
        previewStageBox.clipsToBounds = true
        previewStageBox.isUserInteractionEnabled = false
        previewStageBox.isHidden = true
        previewContainer.addSubview(previewStageBox)

        liveFxPreviewView.frame = previewStageBox.bounds
        liveFxPreviewView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        liveFxPreviewView.isHidden = true
        previewStageBox.addSubview(liveFxPreviewView)

        overlayPreviewView.frame = previewStageBox.bounds
        overlayPreviewView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlayPreviewView.contentMode = .scaleAspectFit
        overlayPreviewView.alpha = 0.96
        overlayPreviewView.isUserInteractionEnabled = false
        overlayPreviewView.isHidden = true
        previewStageBox.addSubview(overlayPreviewView)

        focusReticle.frame = CGRect(x: 0, y: 0, width: 72, height: 72)
        focusReticle.layer.borderColor = UIColor(red: 1.0, green: 0.84, blue: 0.04, alpha: 1.0).cgColor
        focusReticle.layer.borderWidth = 2
        focusReticle.layer.cornerRadius = 10
        focusReticle.alpha = 0
        focusReticle.isUserInteractionEnabled = false
        previewContainer.addSubview(focusReticle)

        buildTopBar()
        buildCenterOverlay()
        buildBottomBar()
        buildQROverlay()
        buildSettingsOverlay()
        buildStudioSheet()
        buildCleanPreviewOverlay()
        buildStationOverlay()
        buildCalibrationIntroOverlay()
        buildLockOverlay()

        bgRenderPill.backgroundColor = UIColor(red: 0.12, green: 0.23, blue: 0.32, alpha: 0.92)
        bgRenderPill.textColor = .white
        bgRenderPill.font = .monospacedDigitSystemFont(ofSize: 12, weight: .bold)
        bgRenderPill.textAlignment = .center
        bgRenderPill.layer.cornerRadius = 13
        bgRenderPill.layer.borderWidth = 1
        bgRenderPill.layer.borderColor = UIColor(white: 1, alpha: 0.22).cgColor
        bgRenderPill.clipsToBounds = true
        bgRenderPill.isHidden = true
        bgRenderPill.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bgRenderPill)

        toastLabel.backgroundColor = UIColor(white: 0.1, alpha: 0.88)
        toastLabel.textColor = .white
        toastLabel.font = .systemFont(ofSize: 13, weight: .bold)
        toastLabel.textAlignment = .center
        toastLabel.numberOfLines = 2
        toastLabel.layer.cornerRadius = 14
        toastLabel.clipsToBounds = true
        toastLabel.alpha = 0
        toastLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(toastLabel)

        NSLayoutConstraint.activate([
            bgRenderPill.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 8),
            bgRenderPill.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            bgRenderPill.heightAnchor.constraint(equalToConstant: 26),
            bgRenderPill.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -24),

            toastLabel.topAnchor.constraint(equalTo: bgRenderPill.bottomAnchor, constant: 6),
            toastLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            toastLabel.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -32)
        ])
    }

    private func buildStudioSheet() {
        studioSheet.isHidden = true
        studioSheet.translatesAutoresizingMaskIntoConstraints = false
        studioSheet.onLookChanged = { [weak self] next in self?.handleStudioLookChanged(next) }
        studioSheet.onLengthPicked = { [weak self] sec in self?.studioLengthPicked(sec) }
        studioSheet.onDismiss = { [weak self] in self?.closeStudioSheet() }
        studioSheet.onToggleCleanPreview = { [weak self] in self?.enterCleanPreview(returnToStudio: true) }
        studioSheet.onSheetLayoutChanged = { [weak self] in self?.layoutLivePreviewStage() }
        studioSheet.onSyncNow = { [weak self] in self?.syncTemplatesFromCloud(forceApply: true, silent: false) }
        studioSheet.onSavePresetRequested = { [weak self] in self?.promptSaveCustomPreset() }
        studioSheet.onDeleteSavedPreset = { [weak self] p in self?.deleteSavedPreset(p) }
        studioSheet.onPickOverlayPhotos = { [weak self] in self?.didTapPickOverlayPhotos() }
        studioSheet.onPickOverlayFiles = { [weak self] in self?.didTapPickOverlayFiles() }
        studioSheet.onClearOverlay = { [weak self] in self?.didTapClearOverlay() }
        studioSheet.onPickMusic = { [weak self] in self?.didTapPickMusic() }
        studioSheet.onClearMusic = { [weak self] in self?.didTapClearMusic() }
        studioSheet.onPickEndClip = { [weak self] slot, fromFiles in self?.pickEndClip(slot, fromFiles: fromFiles) }
        studioSheet.onClearEndClip = { [weak self] slot in self?.setEndClip(slot, name: nil) }
        refreshEndClipCards()
        studioSheet.onRequestColorPicker = { [weak self] col, cb in self?.openColorPicker(initial: col, onPick: cb) }
        view.addSubview(studioSheet)
        NSLayoutConstraint.activate([
            studioSheet.topAnchor.constraint(equalTo: view.topAnchor),
            studioSheet.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            studioSheet.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            studioSheet.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
    }

    private func buildCleanPreviewOverlay() {
        cleanPreviewOverlay.backgroundColor = .clear
        cleanPreviewOverlay.isHidden = true
        cleanPreviewOverlay.translatesAutoresizingMaskIntoConstraints = false
        cleanPreviewOverlay.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(didTapExitCleanPreview)))
        view.addSubview(cleanPreviewOverlay)

        let pill = UILabel()
        pill.text = "  👁 Clean Preview  ·  Tap anywhere to return  "
        pill.font = .systemFont(ofSize: 12, weight: .bold)
        pill.textColor = .white
        pill.textAlignment = .center
        pill.backgroundColor = UIColor(red: 0x14/255.0, green: 0x12/255.0, blue: 0x19/255.0, alpha: 0.80)
        pill.layer.cornerRadius = 15
        pill.layer.borderWidth = 1
        pill.layer.borderColor = UIColor(white: 1, alpha: 0.34).cgColor
        pill.clipsToBounds = true
        pill.translatesAutoresizingMaskIntoConstraints = false
        cleanPreviewOverlay.addSubview(pill)

        NSLayoutConstraint.activate([
            cleanPreviewOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            cleanPreviewOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            cleanPreviewOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            cleanPreviewOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            pill.topAnchor.constraint(equalTo: cleanPreviewOverlay.safeAreaLayoutGuide.topAnchor, constant: 8),
            pill.centerXAnchor.constraint(equalTo: cleanPreviewOverlay.centerXAnchor),
            pill.heightAnchor.constraint(equalToConstant: 30)
        ])
    }

    private func buildTopBar() {
        topBar.backgroundColor = UIColor(white: 0.06, alpha: 0.72)
        topBar.layer.cornerRadius = 16
        topBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(topBar)

        connPill.font = .systemFont(ofSize: 11, weight: .bold)
        connPill.textColor = .white
        connPill.backgroundColor = UIColor(white: 1, alpha: 0.16)
        connPill.layer.cornerRadius = 10
        connPill.clipsToBounds = true
        connPill.textAlignment = .center
        connPill.adjustsFontSizeToFitWidth = true
        connPill.minimumScaleFactor = 0.72
        connPill.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        connPill.isUserInteractionEnabled = true
        connPill.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(didTapConnPill)))
        connPill.translatesAutoresizingMaskIntoConstraints = false

        lensSeg.apportionsSegmentWidthsByContent = true
        lensSeg.selectedSegmentTintColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        lensSeg.setTitleTextAttributes([.foregroundColor: UIColor.white, .font: UIFont.systemFont(ofSize: 11.5, weight: .bold)], for: .selected)
        lensSeg.setTitleTextAttributes([.foregroundColor: UIColor(white: 0.85, alpha: 1), .font: UIFont.systemFont(ofSize: 11.5, weight: .semibold)], for: .normal)
        lensSeg.backgroundColor = UIColor(white: 1, alpha: 0.12)
        lensSeg.setContentCompressionResistancePriority(UILayoutPriority(999), for: .horizontal)     // 0.5× stays readable on small iPhones
        lensSeg.addTarget(self, action: #selector(didChangeLens), for: .valueChanged)
        lensSeg.translatesAutoresizingMaskIntoConstraints = false

        fpsBadge.text = "\(targetFps) FPS"
        fpsBadge.font = .monospacedDigitSystemFont(ofSize: 11, weight: .bold)
        fpsBadge.textColor = UIColor(red: 0.35, green: 0.78, blue: 0.98, alpha: 1)
        fpsBadge.adjustsFontSizeToFitWidth = true
        fpsBadge.minimumScaleFactor = 0.6
        fpsBadge.setContentCompressionResistancePriority(.defaultHigh, for: .horizontal)
        fpsBadge.translatesAutoresizingMaskIntoConstraints = false

        aeLockBtn.setTitle("🔓 AE", for: .normal)
        aeLockBtn.titleLabel?.font = .systemFont(ofSize: 11.5, weight: .bold)
        aeLockBtn.setTitleColor(.white, for: .normal)
        aeLockBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        aeLockBtn.layer.cornerRadius = 10
        aeLockBtn.contentEdgeInsets = UIEdgeInsets(top: 5, left: 6, bottom: 5, right: 6)
        aeLockBtn.setContentCompressionResistancePriority(.required, for: .horizontal)
        aeLockBtn.addTarget(self, action: #selector(didTapAeAfLock), for: .touchUpInside)
        aeLockBtn.translatesAutoresizingMaskIntoConstraints = false

        settingsBtn.setTitle("⚙️", for: .normal)
        settingsBtn.titleLabel?.font = .systemFont(ofSize: 17)
        settingsBtn.setContentCompressionResistancePriority(.required, for: .horizontal)
        settingsBtn.addTarget(self, action: #selector(didTapSettings), for: .touchUpInside)
        settingsBtn.translatesAutoresizingMaskIntoConstraints = false

        closeBtn.setTitle("✕", for: .normal)
        closeBtn.titleLabel?.font = .systemFont(ofSize: 16, weight: .bold)
        closeBtn.setTitleColor(.white, for: .normal)
        closeBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        closeBtn.layer.cornerRadius = 14
        closeBtn.addTarget(self, action: #selector(didTapClose), for: .touchUpInside)
        closeBtn.translatesAutoresizingMaskIntoConstraints = false

        let row = UIStackView(arrangedSubviews: [connPill, lensSeg, fpsBadge, aeLockBtn, settingsBtn, closeBtn])
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 4
        row.translatesAutoresizingMaskIntoConstraints = false
        topBar.addSubview(row)

        NSLayoutConstraint.activate([
            topBar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            topBar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 8),
            topBar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -8),
            row.topAnchor.constraint(equalTo: topBar.topAnchor, constant: 7),
            row.bottomAnchor.constraint(equalTo: topBar.bottomAnchor, constant: -7),
            row.leadingAnchor.constraint(equalTo: topBar.leadingAnchor, constant: 8),
            row.trailingAnchor.constraint(equalTo: topBar.trailingAnchor, constant: -8),
            connPill.heightAnchor.constraint(equalToConstant: 24),
            connPill.widthAnchor.constraint(greaterThanOrEqualToConstant: 56),
            closeBtn.widthAnchor.constraint(equalToConstant: 28),
            closeBtn.heightAnchor.constraint(equalToConstant: 28)
        ])
    }

    private func buildCenterOverlay() {
        centerOverlay.backgroundColor = UIColor(white: 0.06, alpha: 0.78)
        centerOverlay.layer.cornerRadius = 18
        centerOverlay.isHidden = true
        centerOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(centerOverlay)

        centerIconLabel.font = .systemFont(ofSize: 34)
        centerIconLabel.textAlignment = .center
        centerTitleLabel.font = .monospacedDigitSystemFont(ofSize: 24, weight: .black)
        centerTitleLabel.textColor = .white
        centerTitleLabel.textAlignment = .center
        centerTitleLabel.numberOfLines = 2
        centerSubLabel.font = .systemFont(ofSize: 14, weight: .medium)
        centerSubLabel.textColor = UIColor(white: 0.85, alpha: 1)
        centerSubLabel.textAlignment = .center
        centerSubLabel.numberOfLines = 3
        centerProg.progressTintColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        centerProg.trackTintColor = UIColor(white: 1, alpha: 0.22)
        centerCancelBtn.setTitle("Cancel", for: .normal)
        centerCancelBtn.setTitleColor(.white, for: .normal)
        centerCancelBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        centerCancelBtn.backgroundColor = UIColor(white: 1, alpha: 0.18)
        centerCancelBtn.layer.cornerRadius = 10
        centerCancelBtn.contentEdgeInsets = UIEdgeInsets(top: 7, left: 16, bottom: 7, right: 16)
        centerCancelBtn.addTarget(self, action: #selector(didTapCancelCal), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [centerIconLabel, centerTitleLabel, centerSubLabel, centerProg, centerCancelBtn])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        centerOverlay.addSubview(stack)

        NSLayoutConstraint.activate([
            centerOverlay.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            centerOverlay.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -24),
            centerOverlay.widthAnchor.constraint(lessThanOrEqualToConstant: 320),
            centerOverlay.widthAnchor.constraint(greaterThanOrEqualToConstant: 240),
            stack.topAnchor.constraint(equalTo: centerOverlay.topAnchor, constant: 18),
            stack.bottomAnchor.constraint(equalTo: centerOverlay.bottomAnchor, constant: -18),
            stack.leadingAnchor.constraint(equalTo: centerOverlay.leadingAnchor, constant: 18),
            stack.trailingAnchor.constraint(equalTo: centerOverlay.trailingAnchor, constant: -18),
            centerProg.widthAnchor.constraint(equalTo: stack.widthAnchor)
        ])
    }

    private func buildBottomBar() {
        bottomBar.backgroundColor = UIColor(white: 0.06, alpha: 0.78)
        bottomBar.layer.cornerRadius = 18
        bottomBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bottomBar)

        stateBanner.font = .systemFont(ofSize: 13, weight: .bold)
        stateBanner.textColor = .white
        stateBanner.textAlignment = .center
        stateBanner.numberOfLines = 2

        meterTrack.backgroundColor = UIColor(white: 1, alpha: 0.16)
        meterTrack.layer.cornerRadius = 5
        meterTrack.clipsToBounds = true
        meterTrack.translatesAutoresizingMaskIntoConstraints = false

        meterFill.backgroundColor = UIColor(red: 0.35, green: 0.78, blue: 0.98, alpha: 1)
        meterFill.layer.cornerRadius = 5
        meterFill.translatesAutoresizingMaskIntoConstraints = false
        meterTrack.addSubview(meterFill)

        meterThreshMark.backgroundColor = UIColor(red: 1.0, green: 0.84, blue: 0.04, alpha: 1)
        meterThreshMark.translatesAutoresizingMaskIntoConstraints = false
        meterTrack.addSubview(meterThreshMark)

        meterFillWidth = meterFill.widthAnchor.constraint(equalToConstant: 0)
        meterThreshLeading = meterThreshMark.leadingAnchor.constraint(equalTo: meterTrack.leadingAnchor, constant: 40)

        NSLayoutConstraint.activate([
            meterTrack.heightAnchor.constraint(equalToConstant: 10),
            meterFill.leadingAnchor.constraint(equalTo: meterTrack.leadingAnchor),
            meterFill.topAnchor.constraint(equalTo: meterTrack.topAnchor),
            meterFill.bottomAnchor.constraint(equalTo: meterTrack.bottomAnchor),
            meterFillWidth,
            meterThreshMark.topAnchor.constraint(equalTo: meterTrack.topAnchor),
            meterThreshMark.bottomAnchor.constraint(equalTo: meterTrack.bottomAnchor),
            meterThreshMark.widthAnchor.constraint(equalToConstant: 3),
            meterThreshLeading
        ])

        meterValueLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
        meterValueLabel.textColor = UIColor(white: 0.88, alpha: 1)
        meterValueLabel.textAlignment = .center

        let styleBtn: (UIButton, String, UIColor) -> Void = { b, title, bg in
            b.setTitle(title, for: .normal)
            b.setTitleColor(.white, for: .normal)
            b.titleLabel?.font = .systemFont(ofSize: 12.5, weight: .bold)
            b.titleLabel?.numberOfLines = 1
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            b.titleLabel?.minimumScaleFactor = 0.72
            b.titleLabel?.lineBreakMode = .byClipping
            b.backgroundColor = bg
            b.layer.cornerRadius = 12
            b.contentEdgeInsets = UIEdgeInsets(top: 10, left: 5, bottom: 10, right: 5)
        }
        styleBtn(calBtn, "🎯 Calibrate", UIColor(red: 0.12, green: 0.23, blue: 0.32, alpha: 1))
        styleBtn(recBtn, "● Record", UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1))
        styleBtn(lockBtn, "🔒 Lock", UIColor(white: 1, alpha: 0.16))
        styleBtn(pairBtn, "📷 Pair QR", UIColor(white: 1, alpha: 0.16))

        calBtn.addTarget(self, action: #selector(didTapCalibrate), for: .touchUpInside)
        recBtn.addTarget(self, action: #selector(didTapRecord), for: .touchUpInside)
        lockBtn.addTarget(self, action: #selector(didTapLock), for: .touchUpInside)
        pairBtn.addTarget(self, action: #selector(didTapPairQR), for: .touchUpInside)

        let btnRow = UIStackView(arrangedSubviews: [calBtn, recBtn, lockBtn, pairBtn])
        btnRow.axis = .horizontal
        btnRow.distribution = .fillEqually
        btnRow.spacing = 6

        lookQuickBtn.setTitle("🎨 Look & Overlay", for: .normal)
        lookQuickBtn.setTitleColor(.white, for: .normal)
        lookQuickBtn.titleLabel?.font = .systemFont(ofSize: 12.5, weight: .bold)
        lookQuickBtn.titleLabel?.lineBreakMode = .byTruncatingTail
        lookQuickBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        lookQuickBtn.layer.cornerRadius = 10
        lookQuickBtn.contentEdgeInsets = UIEdgeInsets(top: 7, left: 10, bottom: 7, right: 10)
        lookQuickBtn.addTarget(self, action: #selector(didTapQuickLook), for: .touchUpInside)

        previewHudBtn.setTitle("👁", for: .normal)
        previewHudBtn.setTitleColor(.white, for: .normal)
        previewHudBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        previewHudBtn.backgroundColor = UIColor(red: 0x2B/255.0, green: 0x3A/255.0, blue: 0x67/255.0, alpha: 0.88)
        previewHudBtn.layer.cornerRadius = 10
        previewHudBtn.layer.borderWidth = 1
        previewHudBtn.layer.borderColor = UIColor(white: 1, alpha: 0.28).cgColor
        previewHudBtn.accessibilityLabel = "Full-Screen Clean Preview"
        previewHudBtn.translatesAutoresizingMaskIntoConstraints = false
        previewHudBtn.widthAnchor.constraint(equalToConstant: 44).isActive = true
        previewHudBtn.addTarget(self, action: #selector(didTapHudCleanPreview), for: .touchUpInside)

        lookQuickRow.axis = .horizontal
        lookQuickRow.spacing = 6
        lookQuickRow.alignment = .fill
        lookQuickRow.addArrangedSubview(lookQuickBtn)
        lookQuickRow.addArrangedSubview(previewHudBtn)

        pendingBtn.setTitleColor(UIColor(red: 1.0, green: 0.84, blue: 0.04, alpha: 1), for: .normal)
        pendingBtn.titleLabel?.font = .systemFont(ofSize: 12, weight: .bold)
        pendingBtn.isHidden = true
        pendingBtn.addTarget(self, action: #selector(didTapRetryPending), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [stateBanner, meterTrack, meterValueLabel, lookQuickRow, btnRow, pendingBtn])
        stack.axis = .vertical
        stack.spacing = 7
        stack.translatesAutoresizingMaskIntoConstraints = false
        bottomBar.addSubview(stack)

        NSLayoutConstraint.activate([
            bottomBar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 10),
            bottomBar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -10),
            bottomBar.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -10),
            stack.topAnchor.constraint(equalTo: bottomBar.topAnchor, constant: 12),
            stack.bottomAnchor.constraint(equalTo: bottomBar.bottomAnchor, constant: -12),
            stack.leadingAnchor.constraint(equalTo: bottomBar.leadingAnchor, constant: 12),
            stack.trailingAnchor.constraint(equalTo: bottomBar.trailingAnchor, constant: -12)
        ])

        readyShareBtn.setTitle("✓ Video ready — Show QR", for: .normal)
        readyShareBtn.setTitleColor(.white, for: .normal)
        readyShareBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        readyShareBtn.backgroundColor = UIColor(red: 0.11, green: 0.48, blue: 0.27, alpha: 0.96)
        readyShareBtn.layer.cornerRadius = 20
        readyShareBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 18, bottom: 10, right: 18)
        readyShareBtn.isHidden = true
        readyShareBtn.translatesAutoresizingMaskIntoConstraints = false
        readyShareBtn.addTarget(self, action: #selector(didTapReadyShare), for: .touchUpInside)
        view.addSubview(readyShareBtn)
        NSLayoutConstraint.activate([
            readyShareBtn.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            readyShareBtn.bottomAnchor.constraint(equalTo: bottomBar.topAnchor, constant: -8),
            readyShareBtn.heightAnchor.constraint(equalToConstant: 40)
        ])
    }

    private func buildQROverlay() {
        qrOverlay.backgroundColor = UIColor(white: 0, alpha: 0.35)
        qrOverlay.isHidden = true
        qrOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(qrOverlay)

        qrBoxView.layer.borderColor = UIColor(red: 1.0, green: 0.84, blue: 0.04, alpha: 1).cgColor
        qrBoxView.layer.borderWidth = 3
        qrBoxView.layer.cornerRadius = 18
        qrBoxView.backgroundColor = .clear
        qrBoxView.translatesAutoresizingMaskIntoConstraints = false
        qrOverlay.addSubview(qrBoxView)

        qrTitleLabel.text = "Scan the QR code on your laptop's 360 Desk"
        qrTitleLabel.font = .systemFont(ofSize: 16, weight: .bold)
        qrTitleLabel.textColor = .white
        qrTitleLabel.textAlignment = .center
        qrTitleLabel.numberOfLines = 0
        qrTitleLabel.translatesAutoresizingMaskIntoConstraints = false
        qrOverlay.addSubview(qrTitleLabel)

        qrManualBtn.setTitle("Paste / Enter Laptop URL", for: .normal)
        qrManualBtn.setTitleColor(.white, for: .normal)
        qrManualBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        qrManualBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        qrManualBtn.layer.cornerRadius = 12
        qrManualBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 18, bottom: 10, right: 18)
        qrManualBtn.addTarget(self, action: #selector(didTapManualUrl), for: .touchUpInside)
        qrManualBtn.translatesAutoresizingMaskIntoConstraints = false
        qrOverlay.addSubview(qrManualBtn)

        qrCancelBtn.setTitle("Cancel scan", for: .normal)
        qrCancelBtn.setTitleColor(.white, for: .normal)
        qrCancelBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .semibold)
        qrCancelBtn.backgroundColor = UIColor(white: 0.15, alpha: 0.85)
        qrCancelBtn.layer.cornerRadius = 10
        qrCancelBtn.contentEdgeInsets = UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 16)
        qrCancelBtn.addTarget(self, action: #selector(didTapCancelQR), for: .touchUpInside)
        qrCancelBtn.translatesAutoresizingMaskIntoConstraints = false
        qrOverlay.addSubview(qrCancelBtn)

        let qrBoxSize = qrBoxView.widthAnchor.constraint(equalToConstant: 210)
        qrBoxSize.priority = .defaultHigh
        NSLayoutConstraint.activate([
            qrOverlay.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 6),
            qrOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            qrOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            qrOverlay.bottomAnchor.constraint(equalTo: bottomBar.topAnchor, constant: -6),

            qrBoxView.centerXAnchor.constraint(equalTo: qrOverlay.centerXAnchor),
            qrBoxView.centerYAnchor.constraint(equalTo: qrOverlay.centerYAnchor, constant: -16),
            qrBoxSize,
            qrBoxView.widthAnchor.constraint(lessThanOrEqualToConstant: 210),
            qrBoxView.widthAnchor.constraint(lessThanOrEqualTo: qrOverlay.heightAnchor, multiplier: 0.48),
            qrBoxView.heightAnchor.constraint(equalTo: qrBoxView.widthAnchor),

            qrTitleLabel.bottomAnchor.constraint(equalTo: qrBoxView.topAnchor, constant: -12),
            qrTitleLabel.topAnchor.constraint(greaterThanOrEqualTo: qrOverlay.topAnchor, constant: 8),
            qrTitleLabel.leadingAnchor.constraint(equalTo: qrOverlay.leadingAnchor, constant: 20),
            qrTitleLabel.trailingAnchor.constraint(equalTo: qrOverlay.trailingAnchor, constant: -20),

            qrManualBtn.topAnchor.constraint(equalTo: qrBoxView.bottomAnchor, constant: 14),
            qrManualBtn.centerXAnchor.constraint(equalTo: qrOverlay.centerXAnchor),

            qrCancelBtn.topAnchor.constraint(equalTo: qrManualBtn.bottomAnchor, constant: 8),
            qrCancelBtn.bottomAnchor.constraint(lessThanOrEqualTo: qrOverlay.bottomAnchor, constant: -8),
            qrCancelBtn.centerXAnchor.constraint(equalTo: qrOverlay.centerXAnchor)
        ])
    }

    private func buildSettingsOverlay() {
        settingsOverlay.backgroundColor = UIColor(white: 0, alpha: 0.65)
        settingsOverlay.isHidden = true
        settingsOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(settingsOverlay)

        // Tapping the dimmed backdrop outside the settings card dismisses Settings cleanly.
        let backdropBtn = UIButton(type: .custom)
        backdropBtn.backgroundColor = .clear
        backdropBtn.translatesAutoresizingMaskIntoConstraints = false
        backdropBtn.addTarget(self, action: #selector(didTapCloseSettings), for: .touchUpInside)
        settingsOverlay.addSubview(backdropBtn)

        settingsCard.backgroundColor = UIColor(red: 0.11, green: 0.10, blue: 0.12, alpha: 1)
        settingsCard.layer.cornerRadius = 18
        settingsCard.layer.borderWidth = 1
        settingsCard.layer.borderColor = UIColor(white: 1, alpha: 0.15).cgColor
        settingsCard.clipsToBounds = true
        settingsCard.translatesAutoresizingMaskIntoConstraints = false
        settingsOverlay.addSubview(settingsCard)

        settingsScroll.alwaysBounceVertical = true
        settingsScroll.keyboardDismissMode = .interactive
        settingsScroll.translatesAutoresizingMaskIntoConstraints = false
        settingsCard.addSubview(settingsScroll)

        let title = UILabel()
        title.text = "Arm & Hardware Settings"
        title.font = .systemFont(ofSize: 18, weight: .bold)
        title.textColor = .white

        let closeTopBtn = UIButton(type: .system)
        closeTopBtn.setTitle("✕", for: .normal)
        closeTopBtn.setTitleColor(.white, for: .normal)
        closeTopBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        closeTopBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        closeTopBtn.layer.cornerRadius = 15
        closeTopBtn.translatesAutoresizingMaskIntoConstraints = false
        closeTopBtn.widthAnchor.constraint(equalToConstant: 30).isActive = true
        closeTopBtn.heightAnchor.constraint(equalToConstant: 30).isActive = true
        closeTopBtn.addTarget(self, action: #selector(didTapCloseSettings), for: .touchUpInside)

        let headerRow = UIStackView(arrangedSubviews: [title, closeTopBtn])
        headerRow.axis = .horizontal
        headerRow.alignment = .center
        headerRow.spacing = 8

        let note = UILabel()
        note.text = "Motion auto-start pauses while Settings is open."
        note.font = .systemFont(ofSize: 12, weight: .regular)
        note.textColor = UIColor(white: 0.72, alpha: 1)

        modeSeg.selectedSegmentTintColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        modeSeg.setTitleTextAttributes([.foregroundColor: UIColor.white, .font: UIFont.systemFont(ofSize: 13, weight: .bold)], for: .selected)
        modeSeg.setTitleTextAttributes([.foregroundColor: UIColor(white: 0.85, alpha: 1), .font: UIFont.systemFont(ofSize: 13, weight: .semibold)], for: .normal)
        modeSeg.backgroundColor = UIColor(white: 1, alpha: 0.10)
        modeSeg.addTarget(self, action: #selector(didChangeOperatingMode), for: .valueChanged)

        // Standalone 360 Studio Controls
        standaloneSettingsStack.axis = .vertical
        standaloneSettingsStack.spacing = 10

        let stylePickerBtn: (UIButton) -> Void = { b in
            b.setTitleColor(.white, for: .normal)
            b.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
            b.backgroundColor = UIColor(white: 1, alpha: 0.12)
            b.layer.cornerRadius = 10
            b.contentEdgeInsets = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
            b.contentHorizontalAlignment = .left
            b.showsMenuAsPrimaryAction = true
        }
        stylePickerBtn(motionMenuBtn)
        stylePickerBtn(lookMenuBtn)

        aspectSeg.selectedSegmentTintColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        aspectSeg.setTitleTextAttributes([.foregroundColor: UIColor.white, .font: UIFont.systemFont(ofSize: 12.5, weight: .bold)], for: .selected)
        aspectSeg.setTitleTextAttributes([.foregroundColor: UIColor(white: 0.85, alpha: 1), .font: UIFont.systemFont(ofSize: 12.5, weight: .semibold)], for: .normal)
        aspectSeg.backgroundColor = UIColor(white: 1, alpha: 0.10)
        aspectSeg.addTarget(self, action: #selector(didChangeAspect), for: .valueChanged)

        // Overlay PNG section
        overlayThumbView.contentMode = .scaleAspectFit
        overlayThumbView.backgroundColor = UIColor(white: 1, alpha: 0.08)
        overlayThumbView.layer.cornerRadius = 8
        overlayThumbView.clipsToBounds = true
        overlayThumbView.translatesAutoresizingMaskIntoConstraints = false
        overlayThumbView.widthAnchor.constraint(equalToConstant: 44).isActive = true
        overlayThumbView.heightAnchor.constraint(equalToConstant: 44).isActive = true

        overlayStatusLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        overlayStatusLabel.textColor = .white
        overlayStatusLabel.numberOfLines = 2

        let ovInfoRow = UIStackView(arrangedSubviews: [overlayThumbView, overlayStatusLabel])
        ovInfoRow.axis = .horizontal
        ovInfoRow.alignment = .center
        ovInfoRow.spacing = 10

        let ovPhotosBtn = makeSettingsMiniButton("Photos PNG", action: #selector(didTapPickOverlayPhotos))
        let ovFilesBtn = makeSettingsMiniButton("Files PNG", action: #selector(didTapPickOverlayFiles))
        let ovClearBtn = makeSettingsMiniButton("Clear", action: #selector(didTapClearOverlay))
        let ovBtnRow = UIStackView(arrangedSubviews: [ovPhotosBtn, ovFilesBtn, ovClearBtn])
        ovBtnRow.axis = .horizontal
        ovBtnRow.spacing = 6
        ovBtnRow.distribution = .fillEqually

        configureSettingsTextField(saTitleField, placeholder: "Overlay Title (optional, e.g. Anna & Mark)")
        configureSettingsTextField(saSubField, placeholder: "Subtitle / Date (optional)")

        musicStatusLabel.font = .systemFont(ofSize: 12.5, weight: .medium)
        musicStatusLabel.textColor = UIColor(white: 0.85, alpha: 1)
        let musPickBtn = makeSettingsMiniButton("🎵 Choose Music", action: #selector(didTapPickMusic))
        let musClearBtn = makeSettingsMiniButton("Clear", action: #selector(didTapClearMusic))
        let musRow = UIStackView(arrangedSubviews: [musPickBtn, musClearBtn])
        musRow.axis = .horizontal
        musRow.spacing = 6
        musRow.distribution = .fillProportionally

        let trigLabel = UILabel()
        trigLabel.text = "Spin Trigger & Duration"
        trigLabel.font = .systemFont(ofSize: 12.5, weight: .bold)
        trigLabel.textColor = UIColor(white: 0.82, alpha: 1)

        saTailLabel.text = "After the arm stops, keep recording (Quick: guests can follow each other 2 s apart)"
        saTailLabel.font = .systemFont(ofSize: 11.5, weight: .medium)
        saTailLabel.textColor = UIColor(white: 0.82, alpha: 1)
        saTailLabel.numberOfLines = 0

        saLengthNote.font = .systemFont(ofSize: 11.5, weight: .medium)
        saLengthNote.textColor = UIColor(red: 0.55, green: 0.89, blue: 0.66, alpha: 1)
        saLengthNote.numberOfLines = 0
        saStopSeg.apportionsSegmentWidthsByContent = true

        [saTriggerSeg, saStopSeg, saTailSeg, saFpsSeg].forEach { seg in
            seg.selectedSegmentTintColor = UIColor(red: 0.12, green: 0.23, blue: 0.32, alpha: 1)
            seg.setTitleTextAttributes([.foregroundColor: UIColor.white, .font: UIFont.systemFont(ofSize: 12, weight: .bold)], for: .selected)
            seg.setTitleTextAttributes([.foregroundColor: UIColor(white: 0.82, alpha: 1), .font: UIFont.systemFont(ofSize: 12, weight: .semibold)], for: .normal)
            seg.backgroundColor = UIColor(white: 1, alpha: 0.10)
        }
        saTriggerSeg.addTarget(self, action: #selector(didChangeSaTrigger), for: .valueChanged)
        saStopSeg.addTarget(self, action: #selector(didChangeSaStopMode), for: .valueChanged)
        saFpsSeg.addTarget(self, action: #selector(didChangeSaFps), for: .valueChanged)
        saTailSeg.addTarget(self, action: #selector(didChangeSaTail), for: .valueChanged)

        let skipLbl = UILabel()
        skipLbl.text = "Send straight to Sharing Station (skip phone QR)"
        skipLbl.font = .systemFont(ofSize: 12.5, weight: .medium)
        skipLbl.textColor = .white
        skipLbl.numberOfLines = 2
        skipShareSwitch.addTarget(self, action: #selector(didToggleSkipShare), for: .valueChanged)
        let skipRow = UIStackView(arrangedSubviews: [skipLbl, skipShareSwitch])
        skipRow.axis = .horizontal
        skipRow.alignment = .center
        skipRow.spacing = 8

        let openStudioBtn = UIButton(type: .system)
        openStudioBtn.setTitle("🎨 Open 360 Studio (Presets, Motion, FX & Text)", for: .normal)
        openStudioBtn.setTitleColor(.white, for: .normal)
        openStudioBtn.titleLabel?.font = .systemFont(ofSize: 13.5, weight: .bold)
        openStudioBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 0.92)
        openStudioBtn.layer.cornerRadius = 11
        openStudioBtn.contentEdgeInsets = UIEdgeInsets(top: 11, left: 12, bottom: 11, right: 12)
        openStudioBtn.addAction(UIAction { [weak self] _ in
            self?.openStudioSheet(initialTab: .presets)
        }, for: .touchUpInside)

        [openStudioBtn, trigLabel, saTriggerSeg, saStopSeg, saLengthNote, saTailLabel, saTailSeg, saFpsSeg, skipRow].forEach {
            standaloneSettingsStack.addArrangedSubview($0)
        }

        // Motion sensitivity controls (both modes)
        threshReadoutLabel.font = .monospacedDigitSystemFont(ofSize: 14, weight: .bold)
        threshReadoutLabel.textColor = UIColor(red: 1.0, green: 0.84, blue: 0.04, alpha: 1)
        threshReadoutLabel.numberOfLines = 0

        threshSlider.minimumValue = 10
        threshSlider.maximumValue = 120
        threshSlider.tintColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        threshSlider.addTarget(self, action: #selector(didSlideThreshold), for: .valueChanged)

        liveGyroSettingsLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        liveGyroSettingsLabel.textColor = UIColor(red: 0.35, green: 0.78, blue: 0.98, alpha: 1)

        let calInSettingsBtn = UIButton(type: .system)
        calInSettingsBtn.setTitle("🎯 Run Configure Sensitivity Wizard", for: .normal)
        calInSettingsBtn.setTitleColor(.white, for: .normal)
        calInSettingsBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        calInSettingsBtn.backgroundColor = UIColor(red: 0.12, green: 0.23, blue: 0.32, alpha: 1)
        calInSettingsBtn.layer.cornerRadius = 10
        calInSettingsBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        calInSettingsBtn.addTarget(self, action: #selector(didTapCalibrate), for: .touchUpInside)

        let saveLbl = UILabel()
        saveLbl.text = "Also save clips to Photos app"
        saveLbl.font = .systemFont(ofSize: 14, weight: .medium)
        saveLbl.textColor = .white
        savePhotosSwitch.addTarget(self, action: #selector(didToggleSavePhotos), for: .valueChanged)
        let saveRow = UIStackView(arrangedSubviews: [saveLbl, savePhotosSwitch])
        saveRow.axis = .horizontal
        saveRow.alignment = .center

        buildOnlineSettings()

        // Guest QR: one per video (default), or one for the whole event (the event page: every video of this event).
        let qrModeLbl = UILabel()
        qrModeLbl.text = "Guest QR code"
        qrModeLbl.font = .systemFont(ofSize: 14, weight: .medium)
        qrModeLbl.textColor = .white
        let qrModeSeg = UISegmentedControl(items: ["One per video", "Whole event"])
        qrModeSeg.selectedSegmentIndex = PBLocal.shared.spinQrWholeEvent ? 1 : 0
        qrModeSeg.selectedSegmentTintColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        qrModeSeg.setTitleTextAttributes([.foregroundColor: UIColor.white, .font: UIFont.systemFont(ofSize: 13, weight: .bold)], for: .selected)
        qrModeSeg.setTitleTextAttributes([.foregroundColor: UIColor(white: 0.85, alpha: 1), .font: UIFont.systemFont(ofSize: 13, weight: .semibold)], for: .normal)
        qrModeSeg.backgroundColor = UIColor(white: 1, alpha: 0.10)
        qrModeSeg.addTarget(self, action: #selector(didChangeQrMode(_:)), for: .valueChanged)
        let qrModeNote = UILabel()
        qrModeNote.text = "One per video: each guest scans their own video. Whole event: one QR opens every video of this event (everyone sees every video), handy for the client."
        qrModeNote.font = .systemFont(ofSize: 11.5, weight: .regular)
        qrModeNote.textColor = UIColor(white: 0.76, alpha: 1)
        qrModeNote.numberOfLines = 0
        let qrModeStack = UIStackView(arrangedSubviews: [qrModeLbl, qrModeSeg, qrModeNote])
        qrModeStack.axis = .vertical
        qrModeStack.spacing = 6

        // All saved videos of an event in one list: Select all, then Share or Save all to Photos.
        let eventVideosBtn = UIButton(type: .system)
        eventVideosBtn.setTitle("📁 Event videos: share or save a whole event", for: .normal)
        eventVideosBtn.setTitleColor(.white, for: .normal)
        eventVideosBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        eventVideosBtn.titleLabel?.adjustsFontSizeToFitWidth = true
        eventVideosBtn.titleLabel?.minimumScaleFactor = 0.8
        eventVideosBtn.backgroundColor = UIColor(red: 0.12, green: 0.32, blue: 0.22, alpha: 1)
        eventVideosBtn.layer.cornerRadius = 10
        eventVideosBtn.contentEdgeInsets = UIEdgeInsets(top: 11, left: 12, bottom: 11, right: 12)
        eventVideosBtn.addTarget(self, action: #selector(didTapEventVideos), for: .touchUpInside)

        // Laptop Desk controls
        deskSettingsStack.axis = .vertical
        deskSettingsStack.spacing = 10

        deskCfgSummaryLabel.font = .systemFont(ofSize: 12, weight: .regular)
        deskCfgSummaryLabel.textColor = UIColor(white: 0.78, alpha: 1)
        deskCfgSummaryLabel.numberOfLines = 0

        let urlBtn = UIButton(type: .system)
        urlBtn.setTitle("Enter Laptop URL Manually", for: .normal)
        urlBtn.setTitleColor(.white, for: .normal)
        urlBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        urlBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        urlBtn.layer.cornerRadius = 10
        urlBtn.contentEdgeInsets = UIEdgeInsets(top: 9, left: 12, bottom: 9, right: 12)
        urlBtn.addTarget(self, action: #selector(didTapManualUrl), for: .touchUpInside)

        settingsPendingBtn.setTitleColor(.white, for: .normal)
        settingsPendingBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        settingsPendingBtn.backgroundColor = UIColor(red: 0.72, green: 0.45, blue: 0.08, alpha: 1)
        settingsPendingBtn.layer.cornerRadius = 10
        settingsPendingBtn.contentEdgeInsets = UIEdgeInsets(top: 9, left: 12, bottom: 9, right: 12)
        settingsPendingBtn.addTarget(self, action: #selector(didTapRetryPending), for: .touchUpInside)

        [deskCfgSummaryLabel, urlBtn, settingsPendingBtn].forEach { deskSettingsStack.addArrangedSubview($0) }

        // App Update Card (checks latest release; opens direct .ipa / Downloads page for in-place Sideloadly update)
        let updateCard = UIView()
        updateCard.backgroundColor = UIColor(white: 1, alpha: 0.08)
        updateCard.layer.cornerRadius = 12
        updateCard.layer.borderWidth = 1
        updateCard.layer.borderColor = UIColor(white: 1, alpha: 0.14).cgColor

        let updTitle = UILabel()
        updTitle.text = "App Update · \(SpinAppUpdateChecker.appDisplayName) v\(SpinAppUpdateChecker.installedVersion)"
        updTitle.font = .systemFont(ofSize: 13, weight: .bold)
        updTitle.textColor = .white

        updateStatusLabel.text = "Install updates right over this app in Sideloadly with the same Apple ID (keeps activation & presets)."
        updateStatusLabel.font = .systemFont(ofSize: 11.5, weight: .regular)
        updateStatusLabel.textColor = UIColor(white: 0.76, alpha: 1)
        updateStatusLabel.numberOfLines = 0

        checkUpdateBtn.setTitle("🔄 Check for Update", for: .normal)
        checkUpdateBtn.setTitleColor(.white, for: .normal)
        checkUpdateBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        checkUpdateBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        checkUpdateBtn.layer.cornerRadius = 10
        checkUpdateBtn.contentEdgeInsets = UIEdgeInsets(top: 9, left: 10, bottom: 9, right: 10)
        checkUpdateBtn.addTarget(self, action: #selector(didTapCheckUpdate), for: .touchUpInside)

        downloadUpdateBtn.setTitle("⬇ Download Update", for: .normal)
        downloadUpdateBtn.setTitleColor(.white, for: .normal)
        downloadUpdateBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        downloadUpdateBtn.backgroundColor = UIColor(red: 0.12, green: 0.56, blue: 0.30, alpha: 1)
        downloadUpdateBtn.layer.cornerRadius = 10
        downloadUpdateBtn.contentEdgeInsets = UIEdgeInsets(top: 9, left: 10, bottom: 9, right: 10)
        downloadUpdateBtn.isHidden = true
        downloadUpdateBtn.addTarget(self, action: #selector(didTapDownloadUpdate), for: .touchUpInside)

        let updBtnRow = UIStackView(arrangedSubviews: [checkUpdateBtn, downloadUpdateBtn])
        updBtnRow.axis = .horizontal
        updBtnRow.spacing = 8
        updBtnRow.distribution = .fillEqually

        let updStack = UIStackView(arrangedSubviews: [updTitle, updateStatusLabel, updBtnRow])
        updStack.axis = .vertical
        updStack.spacing = 6
        updStack.translatesAutoresizingMaskIntoConstraints = false
        updateCard.addSubview(updStack)
        NSLayoutConstraint.activate([
            updStack.topAnchor.constraint(equalTo: updateCard.topAnchor, constant: 10),
            updStack.bottomAnchor.constraint(equalTo: updateCard.bottomAnchor, constant: -10),
            updStack.leadingAnchor.constraint(equalTo: updateCard.leadingAnchor, constant: 12),
            updStack.trailingAnchor.constraint(equalTo: updateCard.trailingAnchor, constant: -12)
        ])

        let doneBtn = UIButton(type: .system)
        doneBtn.setTitle("Done", for: .normal)
        doneBtn.setTitleColor(.white, for: .normal)
        doneBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        doneBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        doneBtn.layer.cornerRadius = 12
        doneBtn.contentEdgeInsets = UIEdgeInsets(top: 11, left: 14, bottom: 11, right: 14)
        doneBtn.addTarget(self, action: #selector(didTapCloseSettings), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [
            headerRow, note, modeSeg, onlineStack, standaloneSettingsStack,
            threshReadoutLabel, threshSlider, liveGyroSettingsLabel,
            calInSettingsBtn, saveRow, qrModeStack, eventVideosBtn, deskSettingsStack, updateCard, doneBtn
        ])
        stack.axis = .vertical
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        settingsScroll.addSubview(stack)

        // UIScrollView has no intrinsic size, so give settingsCard an explicit preferred width and
        // tie settingsScroll's height to its contentLayoutGuide (capped at 86% of safe-area height).
        // Without these, Auto Layout collapses settingsCard to 0x0 and leaves the dimmed backdrop stuck on screen.
        let prefWidth = settingsCard.widthAnchor.constraint(equalTo: settingsOverlay.safeAreaLayoutGuide.widthAnchor, constant: -28)
        prefWidth.priority = UILayoutPriority(999)
        let fitHeight = settingsScroll.heightAnchor.constraint(equalTo: settingsScroll.contentLayoutGuide.heightAnchor)
        fitHeight.priority = UILayoutPriority(740)
        let minHeight = settingsCard.heightAnchor.constraint(greaterThanOrEqualToConstant: 240)
        minHeight.priority = UILayoutPriority(900)

        NSLayoutConstraint.activate([
            settingsOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            settingsOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            settingsOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            settingsOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            backdropBtn.topAnchor.constraint(equalTo: settingsOverlay.topAnchor),
            backdropBtn.bottomAnchor.constraint(equalTo: settingsOverlay.bottomAnchor),
            backdropBtn.leadingAnchor.constraint(equalTo: settingsOverlay.leadingAnchor),
            backdropBtn.trailingAnchor.constraint(equalTo: settingsOverlay.trailingAnchor),

            settingsCard.centerXAnchor.constraint(equalTo: settingsOverlay.safeAreaLayoutGuide.centerXAnchor),
            settingsCard.centerYAnchor.constraint(equalTo: settingsOverlay.safeAreaLayoutGuide.centerYAnchor),
            settingsCard.widthAnchor.constraint(lessThanOrEqualToConstant: 420),
            settingsCard.leadingAnchor.constraint(greaterThanOrEqualTo: settingsOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            settingsCard.trailingAnchor.constraint(lessThanOrEqualTo: settingsOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -14),
            settingsCard.heightAnchor.constraint(lessThanOrEqualTo: settingsOverlay.safeAreaLayoutGuide.heightAnchor, multiplier: 0.86),
            prefWidth,
            minHeight,

            settingsScroll.topAnchor.constraint(equalTo: settingsCard.topAnchor),
            settingsScroll.bottomAnchor.constraint(equalTo: settingsCard.bottomAnchor),
            settingsScroll.leadingAnchor.constraint(equalTo: settingsCard.leadingAnchor),
            settingsScroll.trailingAnchor.constraint(equalTo: settingsCard.trailingAnchor),
            fitHeight,

            stack.topAnchor.constraint(equalTo: settingsScroll.contentLayoutGuide.topAnchor, constant: 18),
            stack.bottomAnchor.constraint(equalTo: settingsScroll.contentLayoutGuide.bottomAnchor, constant: -18),
            stack.leadingAnchor.constraint(equalTo: settingsScroll.contentLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: settingsScroll.contentLayoutGuide.trailingAnchor, constant: -16),
            stack.widthAnchor.constraint(equalTo: settingsScroll.frameLayoutGuide.widthAnchor, constant: -32)
        ])
    }

    private func makeSettingsMiniButton(_ label: String, action sel: Selector) -> UIButton {
        let b = UIButton(type: .system)
        b.setTitle(label, for: .normal)
        b.setTitleColor(.white, for: .normal)
        b.titleLabel?.font = .systemFont(ofSize: 12.5, weight: .bold)
        b.backgroundColor = UIColor(white: 1, alpha: 0.14)
        b.layer.cornerRadius = 9
        b.contentEdgeInsets = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
        b.addTarget(self, action: sel, for: .touchUpInside)
        return b
    }

    private func configureSettingsTextField(_ tf: UITextField, placeholder ph: String) {
        tf.attributedPlaceholder = NSAttributedString(string: ph, attributes: [.foregroundColor: UIColor(white: 0.55, alpha: 1)])
        tf.textColor = .white
        tf.font = .systemFont(ofSize: 13.5, weight: .medium)
        tf.backgroundColor = UIColor(white: 1, alpha: 0.08)
        tf.layer.cornerRadius = 9
        tf.layer.borderWidth = 1
        tf.layer.borderColor = UIColor(white: 1, alpha: 0.14).cgColor
        tf.returnKeyType = .done
        tf.delegate = self
        tf.addTarget(self, action: #selector(commitTextFields), for: .editingDidEnd)
        tf.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 10, height: 10))
        tf.leftViewMode = .always
        tf.heightAnchor.constraint(equalToConstant: 38).isActive = true
    }

    private func buildStationOverlay() {
        stationOverlay.backgroundColor = UIColor(white: 0, alpha: 0.72)
        stationOverlay.isHidden = true
        stationOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stationOverlay)

        let card = UIView()
        card.backgroundColor = UIColor(red: 0.11, green: 0.10, blue: 0.12, alpha: 1)
        card.layer.cornerRadius = 20
        card.layer.borderWidth = 1
        card.layer.borderColor = UIColor(white: 1, alpha: 0.16).cgColor
        card.translatesAutoresizingMaskIntoConstraints = false
        stationOverlay.addSubview(card)

        let title = UILabel()
        title.text = "📱 Sharing Station"
        title.font = .systemFont(ofSize: 20, weight: .heavy)
        title.textColor = .white
        title.textAlignment = .center

        let sub = UILabel()
        sub.text = "Connect an iPad, second iPhone, or laptop to the same Wi-Fi/Hotspot and scan this QR code to auto-display finished 360 videos."
        sub.font = .systemFont(ofSize: 13, weight: .medium)
        sub.textColor = UIColor(white: 0.78, alpha: 1)
        sub.textAlignment = .center
        sub.numberOfLines = 0

        let qrBg = UIView()
        qrBg.backgroundColor = .white
        qrBg.layer.cornerRadius = 16
        stationQrView.contentMode = .scaleAspectFit
        stationQrView.translatesAutoresizingMaskIntoConstraints = false
        qrBg.addSubview(stationQrView)
        NSLayoutConstraint.activate([
            stationQrView.topAnchor.constraint(equalTo: qrBg.topAnchor, constant: 10),
            stationQrView.bottomAnchor.constraint(equalTo: qrBg.bottomAnchor, constant: -10),
            stationQrView.leadingAnchor.constraint(equalTo: qrBg.leadingAnchor, constant: 10),
            stationQrView.trailingAnchor.constraint(equalTo: qrBg.trailingAnchor, constant: -10),
            stationQrView.widthAnchor.constraint(equalToConstant: 170),
            stationQrView.heightAnchor.constraint(equalToConstant: 170)
        ])

        stationUrlLabel.font = .monospacedSystemFont(ofSize: 12.5, weight: .semibold)
        stationUrlLabel.textColor = UIColor(red: 0.35, green: 0.78, blue: 0.98, alpha: 1)
        stationUrlLabel.textAlignment = .center
        stationUrlLabel.numberOfLines = 0

        let openBtn = UIButton(type: .system)
        openBtn.setTitle("Open in Safari", for: .normal)
        openBtn.setTitleColor(.white, for: .normal)
        openBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        openBtn.backgroundColor = UIColor(red: 0.12, green: 0.23, blue: 0.32, alpha: 1)
        openBtn.layer.cornerRadius = 11
        openBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 14, bottom: 10, right: 14)
        openBtn.addTarget(self, action: #selector(didTapOpenStationSafari), for: .touchUpInside)

        let copyBtn = UIButton(type: .system)
        copyBtn.setTitle("Copy URL", for: .normal)
        copyBtn.setTitleColor(.white, for: .normal)
        copyBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        copyBtn.backgroundColor = UIColor(white: 1, alpha: 0.16)
        copyBtn.layer.cornerRadius = 11
        copyBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 14, bottom: 10, right: 14)
        copyBtn.addTarget(self, action: #selector(didTapCopyStationUrl), for: .touchUpInside)

        let btnRow = UIStackView(arrangedSubviews: [openBtn, copyBtn])
        btnRow.axis = .horizontal
        btnRow.spacing = 8
        btnRow.distribution = .fillEqually

        let closeStBtn = UIButton(type: .system)
        closeStBtn.setTitle("Close", for: .normal)
        closeStBtn.setTitleColor(.white, for: .normal)
        closeStBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        closeStBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
        closeStBtn.layer.cornerRadius = 12
        closeStBtn.contentEdgeInsets = UIEdgeInsets(top: 11, left: 14, bottom: 11, right: 14)
        closeStBtn.addTarget(self, action: #selector(didTapCloseStationModal), for: .touchUpInside)

        // Guest Wi-Fi: the Sharing Station shows it as a "1 Join Wi-Fi" QR next to each video QR (offline booths).
        stationWifiBtn.setTitleColor(.white, for: .normal)
        stationWifiBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        stationWifiBtn.titleLabel?.lineBreakMode = .byTruncatingTail
        stationWifiBtn.backgroundColor = UIColor(red: 0.12, green: 0.32, blue: 0.22, alpha: 1)
        stationWifiBtn.layer.cornerRadius = 11
        stationWifiBtn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 14, bottom: 10, right: 14)
        stationWifiBtn.addTarget(self, action: #selector(didTapStationWifi), for: .touchUpInside)
        refreshStationWifiButton()

        let stStack = UIStackView(arrangedSubviews: [title, sub, qrBg, stationUrlLabel, btnRow, stationWifiBtn, closeStBtn])
        stStack.axis = .vertical
        stStack.alignment = .center
        stStack.spacing = 12
        stStack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stStack)

        btnRow.widthAnchor.constraint(equalTo: stStack.widthAnchor).isActive = true
        stationWifiBtn.widthAnchor.constraint(equalTo: stStack.widthAnchor).isActive = true
        closeStBtn.widthAnchor.constraint(equalTo: stStack.widthAnchor).isActive = true

        NSLayoutConstraint.activate([
            stationOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            stationOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            stationOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            stationOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            card.centerXAnchor.constraint(equalTo: stationOverlay.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: stationOverlay.centerYAnchor),
            card.widthAnchor.constraint(lessThanOrEqualToConstant: 370),
            card.leadingAnchor.constraint(greaterThanOrEqualTo: stationOverlay.leadingAnchor, constant: 18),
            card.trailingAnchor.constraint(lessThanOrEqualTo: stationOverlay.trailingAnchor, constant: -18),

            stStack.topAnchor.constraint(equalTo: card.topAnchor, constant: 18),
            stStack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -18),
            stStack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 18),
            stStack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -18)
        ])
    }

    private func buildCalibrationIntroOverlay() {
        calIntroOverlay.backgroundColor = UIColor(white: 0, alpha: 0.72)
        calIntroOverlay.isHidden = true
        calIntroOverlay.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(calIntroOverlay)

        let card = UIView()
        card.backgroundColor = UIColor(red: 0x1C / 255.0, green: 0x1A / 255.0, blue: 0x1E / 255.0, alpha: 1.0)
        card.layer.cornerRadius = 20
        card.layer.borderWidth = 1
        card.layer.borderColor = UIColor(red: 0x3A / 255.0, green: 0x35 / 255.0, blue: 0x40 / 255.0, alpha: 1.0).cgColor
        card.clipsToBounds = true
        card.translatesAutoresizingMaskIntoConstraints = false
        calIntroOverlay.addSubview(card)

        let scroll = UIScrollView()
        scroll.alwaysBounceVertical = false
        scroll.showsVerticalScrollIndicator = true
        scroll.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(scroll)

        let icon = UILabel()
        icon.text = "🎯"
        icon.font = .systemFont(ofSize: 36)
        icon.textAlignment = .center

        let title = UILabel()
        title.text = "Calibrate Your 360 Arm"
        title.font = .systemFont(ofSize: 20, weight: .bold)
        title.textColor = UIColor(red: 0xF5 / 255.0, green: 0xF1 / 255.0, blue: 0xEA / 255.0, alpha: 1.0)
        title.textAlignment = .center
        title.numberOfLines = 2

        let body = UILabel()
        body.text = "Auto-Spin is OFF right now so moving your phone won't accidentally start recording.\n\nRun a 5-second calibration once your phone is clamped on the 360 arm:\n• Step 1 (Hold Still): checks resting vibration so bumps won't trigger it.\n• Step 2 (Spin Arm): measures your arm's speed and sets the trigger threshold automatically.\n\nOr start in Manual Mode now and tap 🎯 Calibrate anytime later."
        body.font = .systemFont(ofSize: 13.5, weight: .regular)
        body.textColor = UIColor(red: 0xD4 / 255.0, green: 0xCE / 255.0, blue: 0xC8 / 255.0, alpha: 1.0)
        body.numberOfLines = 0

        let startBtn = UIButton(type: .system)
        startBtn.setTitle("🎯 Start Calibration", for: .normal)
        startBtn.setTitleColor(.white, for: .normal)
        startBtn.titleLabel?.font = .systemFont(ofSize: 15.5, weight: .bold)
        startBtn.backgroundColor = UIColor(red: 0xC9 / 255.0, green: 0x3D / 255.0, blue: 0x27 / 255.0, alpha: 1.0)
        startBtn.layer.cornerRadius = 13
        startBtn.contentEdgeInsets = UIEdgeInsets(top: 13, left: 16, bottom: 13, right: 16)
        startBtn.addTarget(self, action: #selector(didTapStartCalFromIntro), for: .touchUpInside)

        let skipBtn = UIButton(type: .system)
        skipBtn.setTitle("Start in Manual Mode", for: .normal)
        skipBtn.setTitleColor(UIColor(red: 0xF5 / 255.0, green: 0xF1 / 255.0, blue: 0xEA / 255.0, alpha: 1.0), for: .normal)
        skipBtn.titleLabel?.font = .systemFont(ofSize: 14, weight: .semibold)
        skipBtn.backgroundColor = UIColor(white: 1, alpha: 0.14)
        skipBtn.layer.cornerRadius = 12
        skipBtn.contentEdgeInsets = UIEdgeInsets(top: 11, left: 16, bottom: 11, right: 16)
        skipBtn.addTarget(self, action: #selector(didTapSkipCalIntro), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [icon, title, body, startBtn, skipBtn])
        stack.axis = .vertical
        stack.alignment = .fill
        stack.spacing = 11
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)

        let prefWidth = card.widthAnchor.constraint(equalTo: calIntroOverlay.safeAreaLayoutGuide.widthAnchor, constant: -36)
        prefWidth.priority = .defaultHigh
        let fitHeight = scroll.heightAnchor.constraint(equalTo: scroll.contentLayoutGuide.heightAnchor)
        fitHeight.priority = .defaultHigh

        NSLayoutConstraint.activate([
            calIntroOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            calIntroOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            calIntroOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            calIntroOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            card.centerXAnchor.constraint(equalTo: calIntroOverlay.safeAreaLayoutGuide.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: calIntroOverlay.safeAreaLayoutGuide.centerYAnchor),
            card.widthAnchor.constraint(lessThanOrEqualToConstant: 360),
            card.leadingAnchor.constraint(greaterThanOrEqualTo: calIntroOverlay.safeAreaLayoutGuide.leadingAnchor, constant: 18),
            card.trailingAnchor.constraint(lessThanOrEqualTo: calIntroOverlay.safeAreaLayoutGuide.trailingAnchor, constant: -18),
            card.heightAnchor.constraint(lessThanOrEqualTo: calIntroOverlay.safeAreaLayoutGuide.heightAnchor, constant: -24),
            prefWidth,

            scroll.topAnchor.constraint(equalTo: card.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: card.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: card.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: card.trailingAnchor),
            fitHeight,

            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -18),
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 18),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -18),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -36)
        ])
    }

    private func showCalibrationIntroIfNeeded() {
        guard hasBootedCameraAndSensors, !hasSeenCalibrationIntro, !isThresholdCalibrated, !isPairingScan, !isSettingsOpen, !isStudioSheetOpen, stationOverlay.isHidden, phase == .idle else {
            return
        }
        guard motionManager.isDeviceMotionAvailable || motionManager.isGyroAvailable else { return }
        calIntroOverlay.isHidden = false
    }

    @objc private func didTapStartCalFromIntro() {
        hasSeenCalibrationIntro = true
        UserDefaults.standard.set(true, forKey: Keys.calIntroSeen)
        calIntroOverlay.isHidden = true
        startCalibration()
    }

    @objc private func didTapSkipCalIntro() {
        hasSeenCalibrationIntro = true
        UserDefaults.standard.set(true, forKey: Keys.calIntroSeen)
        calIntroOverlay.isHidden = true
        updateUIState()
        showToast("Manual Mode ready — tap ● Record or 🎯 Calibrate anytime.")
    }

    private func buildLockOverlay() {
        lockOverlay.backgroundColor = UIColor(white: 0.0, alpha: 0.86)
        lockOverlay.isHidden = true
        lockOverlay.translatesAutoresizingMaskIntoConstraints = false
        let lp = UILongPressGestureRecognizer(target: self, action: #selector(handleUnlockLongPress(_:)))
        lp.minimumPressDuration = 1.4
        lockOverlay.addGestureRecognizer(lp)
        view.addSubview(lockOverlay)

        lockStatusLabel.font = .monospacedDigitSystemFont(ofSize: 20, weight: .bold)
        lockStatusLabel.textColor = .white
        lockStatusLabel.textAlignment = .center
        lockStatusLabel.translatesAutoresizingMaskIntoConstraints = false
        lockOverlay.addSubview(lockStatusLabel)

        lockHintLabel.text = "Screen locked for spinning.\nPress & hold 1.5 s anywhere to unlock."
        lockHintLabel.font = .systemFont(ofSize: 14, weight: .medium)
        lockHintLabel.textColor = UIColor(white: 0.72, alpha: 1)
        lockHintLabel.textAlignment = .center
        lockHintLabel.numberOfLines = 0
        lockHintLabel.translatesAutoresizingMaskIntoConstraints = false
        lockOverlay.addSubview(lockHintLabel)

        NSLayoutConstraint.activate([
            lockOverlay.topAnchor.constraint(equalTo: view.topAnchor),
            lockOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            lockOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            lockOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            lockStatusLabel.centerXAnchor.constraint(equalTo: lockOverlay.centerXAnchor),
            lockStatusLabel.centerYAnchor.constraint(equalTo: lockOverlay.centerYAnchor, constant: -18),
            lockHintLabel.topAnchor.constraint(equalTo: lockStatusLabel.bottomAnchor, constant: 12),
            lockHintLabel.centerXAnchor.constraint(equalTo: lockOverlay.centerXAnchor)
        ])
    }

    private func updateQRScanVisibility() {
        qrOverlay.isHidden = !isPairingScan
        qrCancelBtn.isHidden = !isStandaloneMode && sendUrl.isEmpty
        refreshLiveOverlayPreview()
        updateUIState()
    }

    private func updateAeAfButtonUI() {
        aeLockBtn.setTitle(aeAfLocked ? "🔒 AE/AF" : "🔓 AE", for: .normal)
        aeLockBtn.backgroundColor = aeAfLocked
            ? UIColor(red: 0.72, green: 0.45, blue: 0.08, alpha: 0.9)
            : UIColor(white: 1, alpha: 0.14)
    }

    private func updateConnPill() {
        if isStandaloneMode {
            connPill.text = " 📱 Standalone 360 "
            connPill.backgroundColor = UIColor(red: 0.18, green: 0.65, blue: 0.42, alpha: 0.9)
            return
        }
        if sendUrl.isEmpty {
            connPill.text = " Not Paired "
            connPill.backgroundColor = UIColor(red: 0.72, green: 0.45, blue: 0.08, alpha: 0.9)
        } else if deskConnected {
            connPill.text = deskLaptopName.isEmpty ? " ✓ 360 Desk " : " ✓ \(deskLaptopName) "
            connPill.backgroundColor = UIColor(red: 0.18, green: 0.65, blue: 0.42, alpha: 0.9)
        } else {
            connPill.text = " ⏳ Reconnecting "
            connPill.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 0.9)
        }
    }

    private func updatePendingUI() {
        if isStandaloneMode {
            pendingBtn.isHidden = true
            settingsPendingBtn.isHidden = true
            return
        }
        let count = uploadQueue.count + (isUploadingNow ? 1 : 0)
        if isUploadingNow {
            pendingBtn.isHidden = false
            pendingBtn.setTitle("⬆ Uploading \(activeUploadPct)% (\(uploadQueue.count) queued)", for: .normal)
            settingsPendingBtn.isHidden = false
            settingsPendingBtn.setTitle("Uploading \(activeUploadPct)%…", for: .normal)
        } else if count > 0 {
            pendingBtn.isHidden = false
            pendingBtn.setTitle("↻ Retry pending (\(count))", for: .normal)
            settingsPendingBtn.isHidden = false
            settingsPendingBtn.setTitle("Retry pending uploads (\(count))", for: .normal)
        } else {
            pendingBtn.isHidden = true
            settingsPendingBtn.isHidden = true
        }
    }

    private func updateMeterLayout() {
        let w = meterTrack.bounds.width
        meterThreshMark.isHidden = !isThresholdCalibrated
        guard w > 10 else { return }
        let maxDps = 120.0
        let tx = CGFloat(min(1.0, max(0.0, startThresholdDps / maxDps))) * (w - 3)
        meterThreshLeading.constant = tx
    }

    private func updateMeterUI() {
        let w = meterTrack.bounds.width
        let autoArmed = isThresholdCalibrated && armConfig.trigger == "arm"
        meterThreshMark.isHidden = !isThresholdCalibrated
        if w > 10 {
            let maxDps = 120.0
            let fw = CGFloat(min(1.0, max(0.0, smoothedDps / maxDps))) * w
            meterFillWidth.constant = fw
        }
        meterFill.backgroundColor = (autoArmed && smoothedDps >= startThresholdDps)
            ? UIColor(red: 0.18, green: 0.80, blue: 0.44, alpha: 1)
            : UIColor(red: 0.35, green: 0.78, blue: 0.98, alpha: 1)
        let countLbl = isStandaloneMode ? "Clips" : "Sent"
        if !isThresholdCalibrated {
            meterValueLabel.text = String(format: "%.0f°/s  ·  Trigger: Not set  ·  %@: %d", smoothedDps, countLbl, sentCount)
        } else if armConfig.trigger != "arm" {
            meterValueLabel.text = String(format: "%.0f°/s  ·  Auto-Spin: Off (%.0f°/s)  ·  %@: %d", smoothedDps, startThresholdDps, countLbl, sentCount)
        } else {
            meterValueLabel.text = String(format: "%.0f°/s  ·  Trigger: %.0f°/s  ·  %@: %d", smoothedDps, startThresholdDps, countLbl, sentCount)
        }
        if !onlineTag.isEmpty && isStandaloneMode { meterValueLabel.text = (meterValueLabel.text ?? "") + onlineTag }
    }

    private func updateUIState() {
        updateReadyShareCard()
        updateConnPill()
        updatePendingUI()
        updateMeterLayout()
        updateMeterUI()

        if phase == .recording {
            if isCleanPreview { exitCleanPreview() }
            if isStudioSheetOpen { closeStudioSheet() }
        }

        lookQuickRow.isHidden = !isStandaloneMode
        layoutLivePreviewStage()
        if isStandaloneMode {
            let motIcon = SpinPresetCatalog.shared.motionItem(for: studioLook.preset)?.icon ?? "🎬"
            let motShort = SpinPresetCatalog.shared.motionShortLabel(for: studioLook.preset)
            let durTag = shownVideoSec() > 0 ? " · \(shownVideoSec())s" : ""
            let fxTag = (studioLook.fx != "none" && studioLook.fxOpacity > 0) ? " · ✨ \(SpinPresetCatalog.shared.fxName(for: studioLook.fx))" : ""
            let nameTag = studioLook.templateName.isEmpty ? "" : " · \(studioLook.templateName)"
            lookQuickBtn.setTitle("\(motIcon) \(motShort)\(durTag)\(nameTag)\(fxTag) ▾", for: .normal)
            pairBtn.setTitle("📱 Station", for: .normal)
        } else {
            pairBtn.setTitle("📷 Pair QR", for: .normal)
        }

        switch phase {
        case .calibrating:
            centerOverlay.isHidden = false
            centerCancelBtn.isHidden = false
            centerProg.isHidden = false
            if calStep == .still {
                centerIconLabel.text = "🎯"
                centerTitleLabel.text = "Step 1 of 2: Hold Still"
                centerSubLabel.text = "Measuring idle floor / stand vibration…"
            } else {
                centerIconLabel.text = "🔄"
                centerTitleLabel.text = "Step 2 of 2: Spin Arm Now!"
                centerSubLabel.text = "Start spinning your 360 arm at normal event speed."
            }
            stateBanner.text = "Calibrating sensitivity…"
            recBtn.isEnabled = false
            calBtn.isEnabled = false
        case .recording:
            centerOverlay.isHidden = false
            centerCancelBtn.isHidden = true
            centerProg.isHidden = false
            centerIconLabel.text = "🎥"
            let el = max(0.0, CACurrentMediaTime() - recordingStartedAt)
            let secs = Int(el)
            let tenths = Int((el - Double(secs)) * 10) % 10
            centerTitleLabel.text = String(format: "● REC %02d:%02d.%d", secs / 60, secs % 60, tenths)
            centerSubLabel.text = recHint
            stateBanner.text = "Recording 360 spin…"
            recBtn.setTitle("■ Stop", for: .normal)
            recBtn.backgroundColor = UIColor(red: 0.85, green: 0.18, blue: 0.12, alpha: 1)
            recBtn.isEnabled = true
            calBtn.isEnabled = false
            if isScreenLocked { lockStatusLabel.text = centerTitleLabel.text ?? "● REC" }
        case .rendering:
            centerOverlay.isHidden = false
            centerCancelBtn.isHidden = true
            centerProg.isHidden = false
            centerProg.progress = renderProgress
            centerIconLabel.text = "✨"
            centerTitleLabel.text = "Rendering \(Int((renderProgress * 100).rounded()))%"
            centerSubLabel.text = "Applying \(saMotion.shortLabel) & overlay… Next guest can spin now."
            stateBanner.text = "Rendering 360 video…"
            recBtn.setTitle("● Record", for: .normal)
            recBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
            recBtn.isEnabled = !isPairingScan
            calBtn.isEnabled = false
            if isScreenLocked { lockStatusLabel.text = "RENDERING 360…" }
        case .cooldown:
            centerOverlay.isHidden = false
            centerCancelBtn.isHidden = true
            centerProg.isHidden = true
            centerIconLabel.text = "⏳"
            if goproBusy {
                centerTitleLabel.text = goproCopyPct > 0 ? "Copying from GoPro \(goproCopyPct)%" : "Saving the GoPro clip…"
                centerSubLabel.text = "The next spin starts when the copy is done."
                stateBanner.text = "Copying the clip from the GoPro…"
            } else {
                centerTitleLabel.text = "Cooldown"
                centerSubLabel.text = "Waiting for arm to stop before re-arming…"
                stateBanner.text = "Cooldown — waiting for arm to stop"
            }
            recBtn.setTitle("● Record", for: .normal)
            recBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
            recBtn.isEnabled = true
            calBtn.isEnabled = true
            if isScreenLocked { lockStatusLabel.text = "COOLDOWN" }
        case .idle:
            centerOverlay.isHidden = true
            recBtn.setTitle("● Record", for: .normal)
            recBtn.backgroundColor = UIColor(red: 0.79, green: 0.24, blue: 0.15, alpha: 1)
            recBtn.isEnabled = !isPairingScan
            calBtn.isEnabled = true
            let autoArmed = isThresholdCalibrated && armConfig.trigger == "arm"
            if isPairingScan {
                stateBanner.text = "Scan the QR on your laptop's 360 Desk"
            } else if goproMode && !goproReady {
                stateBanner.text = "GoPro not connected yet — tap the screen for help"
            } else if isStandaloneMode {
                if autoArmed {
                    stateBanner.text = "● Standalone Armed — spin arm to auto-record"
                } else if !isThresholdCalibrated {
                    stateBanner.text = "Auto-Spin OFF — tap 🎯 Calibrate to set trigger, or tap ● Record"
                } else {
                    stateBanner.text = "Standalone Ready — tap ● Record (or switch to Auto Spin)"
                }
            } else if autoArmed {
                stateBanner.text = "● Armed — recording auto-starts when the 360 arm spins"
            } else if armConfig.trigger == "arm" && !isThresholdCalibrated {
                stateBanner.text = "Not calibrated — tap 🎯 Calibrate for Auto-Spin, or tap ● Record"
            } else if armConfig.trigger == "desk" {
                stateBanner.text = "Ready — press Start on the laptop 360 Desk (or Record)"
            } else {
                stateBanner.text = "Ready — tap Record or use remote"
            }
            if isScreenLocked {
                lockStatusLabel.text = autoArmed ? "● ARMED (MOTION)" : "READY"
            }
        }
    }

    private func showToast(_ text: String) {
        toastWorkItem?.cancel()
        toastLabel.layer.removeAllAnimations()
        toastLabel.text = "  \(text)  "
        toastLabel.alpha = 1
        let work = DispatchWorkItem { [weak self] in
            UIView.animate(withDuration: 0.35, delay: 0, options: [.allowUserInteraction]) {
                self?.toastLabel.alpha = 0
            }
        }
        toastWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.8, execute: work)
    }
}

// MARK: - GoPro over Wi-Fi

/// The GoPro as the 360 camera, over the GoPro's own Wi-Fi (it answers at 10.5.5.9 once this device has joined its network;
/// on the GoPro: Connections > Connect Device > GoPro App). An iPhone / iPad cannot use the GoPro's USB network.
/// Every call blocks, so SpinArmViewController runs them one at a time on its own queue.
final class SpinGoProCamera {

    struct Failure: Error {
        let message: String
    }

    private final class Box<T> {
        var value: T
        init(_ value: T) { self.value = value }
    }

    private struct Clip {
        let path: String      // "100GOPRO/GX010123.MP4"
        let created: Int
    }

    static let notFoundText = "No GoPro found. On the GoPro choose Connections > Connect Device > GoPro App, then join this device to the GoPro's Wi-Fi in Settings > Wi-Fi (name and password are on the GoPro's screen). If iOS asked to find devices on your network, tap Allow."

    private let base = "http://10.5.5.9:8080"
    private let session: URLSession
    private var known = Set<String>()
    private(set) var model = ""

    init() {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 20
        cfg.timeoutIntervalForResource = 900
        cfg.allowsCellularAccess = false
        session = URLSession(configuration: cfg)
    }

    /// The camera answers: remember its name and the clips already on its card, and switch it to the Video presets.
    func open() throws {
        let (code, _) = get("/gopro/camera/state", timeout: 4)
        guard code == 200 else { throw Failure(message: Self.notFoundText) }
        let (infoCode, info) = get("/gopro/camera/info", timeout: 4)
        if infoCode == 200,
           let j = try? JSONSerialization.jsonObject(with: info) as? [String: Any] {
            model = (j["model_name"] as? String) ?? ""
        }
        _ = get("/gopro/camera/presets/set_group?id=1000", timeout: 4)      // Video presets; a failure is ignored
        known = Set(listVideos().map { $0.path })
    }

    func ping() -> Bool {
        return get("/gopro/camera/state", timeout: 3).0 == 200
    }

    /// Starts the recording. A GoPro that says no is given time to get ready, put on its Video presets and asked again.
    func startRecording() throws {
        if shutterOn() { return }
        waitReady(6)
        if shutterOn() { return }
        _ = get("/gopro/camera/presets/set_group?id=1000", timeout: 5)
        Thread.sleep(forTimeInterval: 0.6)
        waitReady(6)
        if shutterOn() { return }
        throw Failure(message: "The GoPro did not start recording. Close any menu on its screen, check that its SD card has room, then try again. If it still will not, switch it off and on.")
    }

    /// No answer at all does not have to mean no: then the camera's own state decides.
    private func shutterOn() -> Bool {
        let (code, _) = get("/gopro/camera/shutter/start", timeout: 6)
        if code == 200 { return true }
        return code < 0 && camState()?.recording == true
    }

    /// GoPro asks apps to send a command only when the camera is neither busy (status 8) nor recording (status 10).
    private func camState() -> (busy: Bool, recording: Bool)? {
        let (code, data) = get("/gopro/camera/state", timeout: 3)
        guard code == 200,
              let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let st = j["status"] as? [String: Any] else { return nil }
        func on(_ key: String) -> Bool { (st[key] as? NSNumber)?.intValue == 1 }
        return (on("8"), on("10"))
    }

    /// A recording left running (the app was closed during it) is ended; its clip stays on the card.
    private func waitReady(_ seconds: TimeInterval) {
        let end = Date().addingTimeInterval(seconds)
        var stopSent = false
        while Date() < end {
            let st = camState()
            if let st = st, !st.busy, !st.recording { break }
            if st?.recording == true, !stopSent {
                stopSent = true
                _ = get("/gopro/camera/shutter/stop", timeout: 6)
            }
            Thread.sleep(forTimeInterval: 0.25)
        }
        if stopSent { known.formUnion(listVideos().map { $0.path }) }
    }

    /// Asked up to 3 times: a HERO13 can take a few seconds to answer after a recording. The media list still decides the outcome.
    func stopRecording() {
        for attempt in 0..<3 {
            let (code, _) = get("/gopro/camera/shutter/stop", timeout: 6)
            if code == 200 { return }
            if attempt < 2 { Thread.sleep(forTimeInterval: 0.8) }
        }
    }

    /// Waits (up to `timeout` seconds) for a clip that was not on the card before, and returns its path.
    func newClipPath(timeout: TimeInterval = 12) -> String? {
        Thread.sleep(forTimeInterval: 0.45)
        let end = Date().addingTimeInterval(timeout)
        repeat {
            let fresh = listVideos().filter { !known.contains($0.path) }
            if let best = fresh.max(by: { ($0.created, $0.path) < ($1.created, $1.path) }) {
                return best.path
            }
            Thread.sleep(forTimeInterval: 0.5)
        } while Date() < end
        return nil
    }

    func markKnown(_ path: String) {
        known.insert(path)
    }

    /// Copies the clip to `dest` (3 tries). `progress` gets bytes received and expected.
    func download(_ path: String, to dest: URL, progress: (Int64, Int64) -> Void) throws {
        guard let url = URL(string: base + "/videos/DCIM/" + path) else {
            throw Failure(message: "The GoPro clip has a name this app cannot read.")
        }
        let part = dest.appendingPathExtension("part")
        for attempt in 0..<3 {
            if let size = fetchFile(url, to: part, progress: progress), size > 2048 {
                try? FileManager.default.removeItem(at: dest)
                do {
                    try FileManager.default.moveItem(at: part, to: dest)
                    return
                } catch {
                    throw Failure(message: "Could not save the GoPro clip on this device.")
                }
            }
            try? FileManager.default.removeItem(at: part)
            if attempt < 2 { Thread.sleep(forTimeInterval: 1.0) }
        }
        throw Failure(message: "Copying the clip from the GoPro failed. The clip is still on the GoPro's card.")
    }

    // MARK: HTTP

    private func get(_ path: String, timeout: TimeInterval) -> (Int, Data) {
        guard let url = URL(string: base + path) else { return (-1, Data()) }
        var req = URLRequest(url: url)
        req.timeoutInterval = timeout
        let sem = DispatchSemaphore(value: 0)
        let code = Box<Int>(-1)
        let body = Box<Data>(Data())
        session.dataTask(with: req) { data, resp, _ in
            code.value = (resp as? HTTPURLResponse)?.statusCode ?? -1
            body.value = data ?? Data()
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + timeout + 2)
        return (code.value, body.value)
    }

    /// Downloads to `file`; returns the size, or nil when it failed, stalled for 25 s or ended short.
    private func fetchFile(_ url: URL, to file: URL, progress: (Int64, Int64) -> Void) -> Int64? {
        let done = DispatchSemaphore(value: 0)
        let result = Box<Int64?>(nil)
        try? FileManager.default.removeItem(at: file)
        let task = session.downloadTask(with: URLRequest(url: url)) { loc, resp, _ in
            defer { done.signal() }
            guard let loc = loc, (resp as? HTTPURLResponse)?.statusCode == 200 else { return }
            do {
                try FileManager.default.moveItem(at: loc, to: file)
                let n = (try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                result.value = Int64(n)
            } catch {
                result.value = nil
            }
        }
        task.resume()
        var lastBytes: Int64 = 0
        var lastMove = Date()
        while done.wait(timeout: .now() + 0.3) == .timedOut {
            let got = task.countOfBytesReceived
            progress(got, task.countOfBytesExpectedToReceive)
            if got != lastBytes {
                lastBytes = got
                lastMove = Date()
            } else if Date().timeIntervalSince(lastMove) > 25 {
                task.cancel()
                _ = done.wait(timeout: .now() + 3)
                return nil
            }
        }
        let expected = task.countOfBytesExpectedToReceive
        if let n = result.value, expected > 0, n != expected {
            try? FileManager.default.removeItem(at: file)
            return nil
        }
        return result.value
    }

    private func listVideos() -> [Clip] {
        let (code, data) = get("/gopro/media/list", timeout: 6)
        guard code == 200,
              let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let media = j["media"] as? [[String: Any]] else { return [] }
        var out: [Clip] = []
        for folder in media {
            let dir = (folder["d"] as? String) ?? ""
            guard let files = folder["fs"] as? [[String: Any]] else { continue }
            for f in files {
                guard let n = f["n"] as? String else { continue }
                let low = n.lowercased()
                guard low.hasSuffix(".mp4") || low.hasSuffix(".mov") || low.hasSuffix(".m4v") else { continue }
                let created = Int((f["cre"] as? String) ?? "") ?? ((f["cre"] as? Int) ?? 0)
                out.append(Clip(path: dir.isEmpty ? n : "\(dir)/\(n)", created: created))
            }
        }
        return out
    }
}
