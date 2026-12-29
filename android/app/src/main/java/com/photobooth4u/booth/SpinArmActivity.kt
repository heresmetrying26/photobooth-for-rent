package com.photobooth4u.booth

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraConstrainedHighSpeedCaptureSession
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.params.MeteringRectangle
import android.media.AudioManager
import android.media.MediaRecorder
import android.media.ToneGenerator
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.PowerManager
import android.provider.OpenableColumns
import android.util.Log
import android.util.Range
import android.util.Size
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Native Android Standalone 360 Booth & Arm Camera Companion.
 * Mounts on the spinning 360 arm, reads hardware gyroscope at ~50 Hz, supports guided
 * 2-step calibration, captures 30/60/120 fps clips on Camera2, and either renders
 * on-device (Slow-Mo, Speed Ramp, Boomerang, PNG overlay, titles, color look, music -> Sharing Station)
 * or streams clips over Wi-Fi to the desktop 360 Desk.
 */
class SpinArmActivity : AppCompatActivity(), SensorEventListener {

    companion object {
        private const val TAG = "SpinArm360"
        private const val PREFS = "pb4u_spin_arm"
        private const val KEY_SEND_URL = "send_url"
        private const val KEY_START_THRESH = "start_thresh"
        private const val KEY_STOP_THRESH = "stop_thresh"
        private const val KEY_THRESH_CALIBRATED = "thresh_calibrated"
        private const val KEY_CAL_INTRO_SEEN = "cal_intro_seen"
        private const val KEY_GOPRO_GUIDE_SEEN = "gopro_guide_seen"
        private const val GOPRO_GUIDE =
            "1. Camera: a HERO10 Black or newer (also the HERO11 Mini, HERO12 and HERO13). A HERO9 Black needs firmware 1.70 and usually works only over Wi-Fi. " +
                "HERO8 and older, the MAX and the 2024 HERO do not work.\n\n" +
                "2. On the GoPro: choose Video mode, 1080p at 60 fps, Bit Depth 8-bit, and the H.264 choice if your GoPro has one. Set Auto Power Off to Never, " +
                "and use an SD card with free space. The clip is also kept on the GoPro's card.\n\n" +
                "3. Switch the GoPro on and plug it into the tablet with a USB-C data cable (not a charge-only cable). The live picture shows in a few seconds.\n\n" +
                "4. For a portrait video, stand the GoPro on its side on the arm. If the live picture is lying down, tap ↻ Rotate until it is upright. " +
                "The finished video turns the same way.\n\n" +
                "5. Spin the arm as usual. The GoPro records, and when the spin ends the clip is copied to the tablet and made into your video. " +
                "On a HERO12 or newer the live picture stays on while the arm spins; on a HERO10 or HERO11 it stands still. The next spin has to wait until the copy is done.\n\n" +
                "6. If the GoPro is not found: unplug and replug it, or try another USB-C port. Some tablets cannot use a GoPro over USB. " +
                "Then use another tablet, or the GoPro's own Wi-Fi (on the GoPro: Connections > Connect Device > GoPro App, then join the tablet to its Wi-Fi), " +
                "but guests cannot get their QR share while the tablet is on the GoPro's Wi-Fi.\n\n" +
                "If the note about the GoPro is on the screen, tap it to see this guide again."
        private const val KEY_GOPRO_ROTATE = "gopro_rotate"
        /** Rotate setting kept in a raw clip's name, so a clip rendered later (queue, app closed and reopened) keeps the turn it was recorded with. */
        private val RAW_ROTATE_RE = Regex("_r(90|180|270)\\.mp4$")
        private const val KEY_LENS = "lens"
        private const val KEY_FPS = "fps"
        private const val KEY_SAVE_GALLERY = "save_gallery"
        private const val KEY_STANDALONE = "standalone_mode"
        private const val KEY_MOTION = "sa_motion"
        private const val KEY_ASPECT = "sa_aspect"
        private const val KEY_LOOK = "sa_look"
        private const val KEY_OVERLAY_FILE = "sa_overlay"
        private const val KEY_MUSIC_FILE = "sa_music"
        private const val KEY_INTRO_FILE = "sa_intro_file"
        private const val KEY_INTRO_NAME = "sa_intro_name"
        private const val KEY_OUTRO_FILE = "sa_outro_file"
        private const val KEY_OUTRO_NAME = "sa_outro_name"
        private const val KEY_TITLE = "sa_title"
        private const val KEY_SUBTITLE = "sa_sub"
        private const val KEY_TRIGGER = "sa_trigger"
        private const val KEY_STOP_MODE = "sa_stop"
        private const val KEY_FIXED_SEC = "sa_fixed"
        private const val KEY_TAIL_SEC = "sa_tail"
        private const val KEY_SKIP_SHARE = "sa_skip_share"

        private val SEND_URL_RE = Regex("^(https?://[^/\\s]+/send/[A-Za-z0-9]+)")

        // Back-to-back guests (2026-12-13: videos were lost when guests spun one after another). See handleNextSpinSample.
        private const val MIN_GAP_AFTER_STOP_MS = 1000L
        /** Raw clips queued or rendering, across screens, so a reopened screen never renders one twice. */
        private val rawClipsInFlight: MutableSet<String> = java.util.Collections.synchronizedSet(mutableSetOf())
    }

    private enum class ArmPhase { IDLE, CALIBRATING, RECORDING, RENDERING, COOLDOWN }
    private enum class CalStep { STILL, SPIN }
    private enum class LensChoice(val id: String, val label: String) {
        ULTRAWIDE("ultrawide", "0.5×"),
        WIDE("wide", "1×"),
        FRONT("front", "Front"),
        GOPRO("gopro", "GoPro")
    }

    private data class ArmConfig(
        var trigger: String = "arm",
        var stopMode: String = "follow",
        var fixedSec: Double = 10.0,
        var tailSec: Double = 1.5,
        var maxSec: Double = 30.0,
        var cooldownSec: Double = 4.0,
        var fps: Int = 60
    )

    private data class CamCandidate(val id: String, val facing: Int, val minFocal: Float)

    private val mainHandler = Handler(Looper.getMainLooper())
    private var camThread: HandlerThread? = null
    private var camHandler: Handler? = null

    private lateinit var store: PBLocal
    private lateinit var sensorManager: SensorManager
    private var gyroSensor: Sensor? = null
    private var hasGyro: Boolean = false

    // Config & State
    private var isStandaloneMode: Boolean = true
    private var studioLook: SpinStudioLook = SpinStudioLook()
    private var savedPresets: List<SpinSavedPreset> = emptyList()
    private var syncStatusLabel: String = ""
    private var isCloudSyncing: Boolean = false
    private var lastAutoPullAt: Long = 0L
    private var saOverlayFilename: String = ""
    private var saOverlayBitmap: Bitmap? = null
    private var saMusicFilename: String = ""
    private var saMusicDisplayName: String = ""
    private var saTrigger: String = "manual"
    private var saStopMode: String = "follow"
    private var saFixedSec: Double = 8.0
    // Worked out when a recording starts (planRecordingLength): a time button decides by itself, in Follow the look's video length helps.
    private var recFixedSec: Double = 8.0
    private var recMaxSec: Double = 30.0
    private var recHint: String = ""
    private var recNeedSec: Double = 0.0       // what the look's video length needs; 0 = Auto
    private var recArmTurned: Boolean = false  // Follow: this recording has seen the arm turn
    private var recTurnSince: Long = 0L
    private var saTailSec: Double = 1.5    // follow-arm stop: seconds recorded after the arm stops (0.5 = busy events)
    private lateinit var tailLabel: TextView
    private lateinit var tailRow: LinearLayout
    private lateinit var tailNormalBtn: Button
    private lateinit var tailQuickBtn: Button

    /** A saved video whose QR screen the guest has not seen: it finished rendering in the background, or a new spin
     *  closed its QR screen. The "Show QR" button opens it (only useful between spins: the phone is on the arm). */
    private data class ReadyShare(val videoPath: String, val pageUrl: String, val eventTitle: String, val slug: String, val filename: String)
    private var readyShare: ReadyShare? = null    // newest one waiting behind the button
    private var shownShare: ReadyShare? = null    // the one the last opened QR screen showed
    private lateinit var readyShareBtn: Button
    private var skipQuickSharePopup: Boolean = false
    private var saveToGallery: Boolean = false

    private var sendUrl: String = ""
    private var deskConnected: Boolean = false
    private var deskLaptopName: String = ""
    private var armConfig = ArmConfig()
    private var lastConfigSig: String = ""

    private var lensChoice: LensChoice = LensChoice.ULTRAWIDE
    private var ultrawideId: String? = null
    private var wideId: String? = null
    private var frontId: String? = null
    private var targetFps: Int = 60
    private var activeFps: Int = 30

    private var phase: ArmPhase = ArmPhase.IDLE
    private var isSettingsOpen: Boolean = false
    private var isStudioSheetOpen: Boolean = false
    private var isCleanPreview: Boolean = false
    private var cleanPreviewReturnToStudio: Boolean = false
    private var lastStageLayoutSig: String = ""
    private var isScreenLocked: Boolean = false
    private var aeAfLocked: Boolean = false
    private var isThermallyThrottled: Boolean = false
    private var thermalListener: Any? = null
    private var renderProgress: Float = 0f
    private var sentCount: Int = 0

    // Non-blocking background render queue (used when skipQuickSharePopup is ON)
    private data class BgRenderJob(
        val rawFile: File,
        val look: SpinStudioLook,
        val customOverlay: Bitmap?,
        val customOverlayKey: String,
        val musicFile: File?
    )
    private val bgRenderQueue = ArrayDeque<BgRenderJob>()
    private var isBgRendering: Boolean = false
    private var bgRenderPct: Int = 0
    private var lastPreviewRenderSig: String = ""
    private var cachedSyncedOverlayId: String = ""
    private var cachedSyncedOverlayBmp: Bitmap? = null
    private val previewGen = java.util.concurrent.atomic.AtomicInteger(0)
    private val previewExecutor = java.util.concurrent.Executors.newSingleThreadExecutor { r ->
        Thread(r, "pb-spin-preview").apply { isDaemon = true }
    }

    // Motion state
    private var startThresholdDps: Double = 25.0
    private var stopThresholdDps: Double = 11.0
    private var isThresholdCalibrated: Boolean = false
    private var hasSeenCalibrationIntro: Boolean = false
    private var smoothedDps: Double = 0.0
    private var aboveThresholdSince: Long = 0L
    private var recordingStartedAt: Long = 0L
    private var belowStopSince: Long = 0L
    private var tailStartAt: Long = 0L
    private var cooldownStartedAt: Long = 0L
    private var stillSince: Long = 0L
    private var lastStopAt: Long = 0L
    private var armSlowedSinceStop: Boolean = true
    private var onScreenRenderMovedToBackground: Boolean = false

    private var calStep: CalStep = CalStep.STILL
    private var calStepStartedAt: Long = 0L
    private val calStillSamples = mutableListOf<Double>()
    private val calSpinSamples = mutableListOf<Double>()

    // Upload queue for Laptop Desk mode
    private val uploadQueue = ArrayDeque<File>()
    private var isUploadingNow: Boolean = false
    private var activeUploadPct: Int = 0
    private var currentUploadFile: File? = null
    private var currentUploadRetries: Int = 0

    // GoPro as the 360 camera (lens "GoPro"): it records on its own card; the clip is copied to the tablet when the spin ends,
    // then goes through the same render / share steps as a clip recorded by the tablet's own camera (see GoProCamera.movieStart).
    private var gopro: GoProCamera? = null
    private var goproConnecting = false
    @Volatile private var goproBusy = false        // from the start of a GoPro recording until its clip is on the tablet
    @Volatile private var goproSaving = false      // the clip is being copied from the camera
    @Volatile private var goproPollGen = 0
    @Volatile private var spinVisible = false
    private var lastGoproBusyToastAt = 0L
    private var lastGoproMsg = ""
    /** The GoPro really is recording (it needs a second or two after the start signal). */
    private var goproRolling = false
    private var goproClipWarned = false
    private var goproUsbReceiver: android.content.BroadcastReceiver? = null
    private val goproExec = Executors.newSingleThreadExecutor { r -> Thread(r, "pb-spin-gopro").also { it.isDaemon = true } }
    private lateinit var goproBox: FrameLayout      // black, whole screen: hides the tablet-camera preview behind the GoPro picture
    private lateinit var goproView: ImageView       // the GoPro picture, laid over the area the finished video keeps
    private lateinit var goproRotateBtn: Button
    private val goproLetGo = Runnable { if (!spinVisible) releaseGoPro() }
    /** GoPro Rotate button: clockwise turn (0 / 90 / 180 / 270) of the live picture and the finished video. 0 = the clip's own direction. */
    private var goproRotateDeg: Int = 0
    private lateinit var goproNote: TextView
    private val goproMode: Boolean get() = lensChoice == LensChoice.GOPRO
    private val goproReady: Boolean get() = gopro?.isOpen() == true

    // Camera2 & Recorder
    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var mediaRecorder: MediaRecorder? = null
    private var currentRecordingFile: File? = null
    private var videoSize: Size = Size(1920, 1080)
    private var activeCamId: String = ""
    private var sensorOrientation: Int = 90
    private var activeIsFront: Boolean = false
    private var supportsVideoStab: Boolean = false
    private var previewFpsRange: Range<Int> = Range(30, 30)
    private var activeFpsRange: Range<Int> = Range(30, 30)
    private var activeIsHighSpeed: Boolean = false
    private var activePreviewSurface: Surface? = null
    private var activeRecorderSurface: Surface? = null
    private var hasAudioPermission: Boolean = false
    private var toneGen: ToneGenerator? = null

    // UI Elements
    private lateinit var rootContainer: FrameLayout
    private lateinit var previewTex: TextureView
    private lateinit var previewStageBox: FrameLayout
    private lateinit var liveFxView: SpinLiveFxPreviewView
    private lateinit var overlayPreviewImg: ImageView
    private lateinit var topBar: LinearLayout
    private lateinit var bottomBar: LinearLayout
    private lateinit var connPill: TextView
    private lateinit var lensBtns: MutableMap<LensChoice, Button>
    private lateinit var fpsBadge: TextView
    private lateinit var aeLockBtn: Button
    private lateinit var stateBanner: TextView
    private lateinit var meterTrack: FrameLayout
    private lateinit var meterFill: View
    private lateinit var meterThreshMark: View
    private lateinit var meterValueLabel: TextView
    private lateinit var calBtn: Button
    private lateinit var recBtn: Button
    private lateinit var lockBtn: Button
    private lateinit var pairBtn: Button
    private lateinit var lookQuickRow: LinearLayout
    private lateinit var lookQuickBtn: Button
    private lateinit var previewHudBtn: Button
    private lateinit var cleanPreviewOverlay: FrameLayout
    private lateinit var bgRenderPill: TextView
    private lateinit var pendingBtn: Button
    private lateinit var toastLabel: TextView

    private lateinit var centerOverlay: LinearLayout
    private lateinit var centerIconLabel: TextView
    private lateinit var centerTitleLabel: TextView
    private lateinit var centerSubLabel: TextView
    private lateinit var centerProg: ProgressBar
    private lateinit var centerCancelBtn: Button

    // 360 Studio Sheet (Creative controls: Presets, Motion, Frame & FX, Text, Music)
    private lateinit var studioSheet: SpinStudioSheet

    // Arm & Hardware Settings UI
    private lateinit var settingsOverlay: FrameLayout
    private lateinit var modeSaBtn: Button
    private lateinit var modeDeskBtn: Button
    private lateinit var standaloneSettingsBox: LinearLayout
    private lateinit var deskSettingsBox: LinearLayout
    private lateinit var trigAutoBtn: Button
    private lateinit var trigManualBtn: Button
    private lateinit var stopFollowBtn: Button
    private lateinit var stop8Btn: Button
    private lateinit var stop12Btn: Button
    private lateinit var stop15Btn: Button
    private lateinit var stop20Btn: Button
    private lateinit var stop25Btn: Button
    private lateinit var stop30Btn: Button
    private lateinit var stop45Btn: Button
    private lateinit var lengthNote: TextView
    private lateinit var fps60Btn: Button
    private lateinit var fps120Btn: Button
    private lateinit var skipShareSwitch: Switch
    private lateinit var threshSeek: SeekBar
    private lateinit var threshReadoutLabel: TextView
    private lateinit var liveGyroLabel: TextView
    private lateinit var saveGallerySwitch: Switch
    private lateinit var deskSummaryLabel: TextView
    private lateinit var settingsPendingBtn: Button
    private lateinit var gearBtn: Button
    private lateinit var appUpdater: AppUpdater
    private lateinit var updateStatusLabel: TextView
    private lateinit var checkUpdateBtn: Button
    private lateinit var installUpdateBtn: Button
    private var pendingUpdateInfo: Pair<String, String>? = null   // (url, version)
    private var isCheckingUpdate: Boolean = false

    // Station QR Modal & Shield
    private lateinit var stationOverlay: FrameLayout
    private lateinit var stationQrImg: ImageView
    private lateinit var stationEmptyLabel: TextView    // in the Station QR's place when there is no address yet

    // Online mode (see SpinOnline.kt)
    private lateinit var onlineBox: LinearLayout
    private lateinit var onlineSwitch: Switch
    private lateinit var onlineNote: TextView
    private lateinit var onlineNameBtn: Button
    private lateinit var onlineStatusLabel: TextView
    private var onlineTag = ""                          // the cloud on the camera screen's bottom line
    private val onlineTick = object : Runnable {
        override fun run() {
            if (isFinishing || isDestroyed) return
            refreshOnlineStatus()
            // The booth page behind this screen was closed by Android and stopped the server with it: the Sharing Station lost us.
            if (store.sharePort <= 0) PBLocal.ensureShareServer(applicationContext)
            if (spinVisible) mainHandler.postDelayed(this, 1000L)
        }
    }
    private lateinit var stationUrlLabel: TextView
    private lateinit var stationWifiBtn: Button
    private lateinit var lockOverlay: FrameLayout
    private lateinit var lockStatusLabel: TextView
    private lateinit var calIntroOverlay: FrameLayout

    private var heartbeatRunnable: Runnable? = null
    private var recClockRunnable: Runnable? = null
    private var toastHideRunnable: Runnable? = null

    // Pickers & Permissions
    private val permLauncher = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        bootCameraAndSensors()
    }

    private val qrLauncher = registerForActivityResult(ScanContract()) { res ->
        val raw = res?.contents ?: return@registerForActivityResult
        val norm = normalizeSendUrl(raw)
        if (norm == null) {
            showToast("Not a valid 360 Desk pairing QR.")
            return@registerForActivityResult
        }
        verifyPairAndFetchConfig(norm, silent = false)
    }

    private val overlayPickerLauncher = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) handlePickedOverlay(uri)
    }

    private val musicPickerLauncher = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) handlePickedMusic(uri)
    }

    private val introPickerLauncher = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) handlePickedEndClip(uri, intro = true)
    }

    private val outroPickerLauncher = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) handlePickedEndClip(uri, intro = false)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        store = PBLocal.ensureActive(applicationContext)
        PBLocal.ensureShareServer(applicationContext)
        holdWifi()
        SpinDiag.init(this)
        watchGoProCable()
        SpinDiag.log("360 screen opened, v" + AppUpdater.installedVersion(this))
        appUpdater = AppUpdater(this)
        val curVer = AppUpdater.installedVersion(this)
        appUpdater.cleanUp { AppUpdater.versionNewer(it, curVer) }
        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        gyroSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
        hasGyro = gyroSensor != null
        try { toneGen = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 85) } catch (_: Throwable) { }

        discoverCameras()
        SpinPresetCatalog.ensureLoaded(applicationContext)
        loadPreferences()
        buildUI()
        registerThermalGuard()
        refreshPendingQueueFromDisk()
        updateUIState()
        requestPermissionsAndBoot()
        pullCloudTemplates(silent = true, forceApply = false)
        checkAppUpdate(manual = false)
        SpinOnline.start(applicationContext)
        // After the camera has started, so the first render does not compete with camera start-up.
        mainHandler.postDelayed({ queueLeftoverStandaloneClips() }, 4000L)
    }

    override fun onResume() {
        super.onResume()
        if (SpinQuickShareActivity.closedBySpin) {
            SpinQuickShareActivity.closedBySpin = false
            if (readyShare == null) readyShare = shownShare
            updateReadyShareCard()
        }
        if (::appUpdater.isInitialized) appUpdater.onResume()
        spinVisible = true
        SpinOnline.start(applicationContext)
        mainHandler.removeCallbacks(onlineTick)
        mainHandler.post(onlineTick)
        mainHandler.removeCallbacks(goproLetGo)
        if (hasGyro && gyroSensor != null) {
            sensorManager.registerListener(this, gyroSensor, SensorManager.SENSOR_DELAY_GAME)
        }
        startHeartbeatIfNeeded()
        if (previewTex.isAvailable && (goproMode || hasCameraPermission()) && cameraDevice == null) {
            openSelectedCamera()
        }
        refreshOverlayPreview()
        if (System.currentTimeMillis() - lastAutoPullAt > 15_000L) {
            pullCloudTemplates(silent = true, forceApply = false)
        }
    }

    override fun onPause() {
        super.onPause()
        sensorManager.unregisterListener(this)
        stopHeartbeat()
        liveFxView.stop()
        if (::studioSheet.isInitialized) studioSheet.stopMusicPreview()
        spinVisible = false
        if (phase == ArmPhase.RECORDING) stopRecording("background")
        closeCamera()
        // Keep the GoPro for a while: a QR screen over this one used to cut it off, with "Looking for the GoPro" after every guest.
        mainHandler.removeCallbacks(goproLetGo)
        if (isFinishing || !goproMode) releaseGoPro() else { goproPollGen++; mainHandler.postDelayed(goproLetGo, 90_000L) }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        studioSheet.updateLayoutForOrientation()
        lastPreviewRenderSig = ""
        lastStageLayoutSig = ""
        mainHandler.post {
            updatePreviewStageLayout()
            refreshOverlayPreview()
        }
    }

    private var wifiLock: android.net.wifi.WifiManager.WifiLock? = null

    /** Keeps the Wi-Fi out of power saving while the 360 screen is open: the Sharing Station and the laptop talk to this phone all evening. */
    @Suppress("DEPRECATION")
    private fun holdWifi() {
        try {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? android.net.wifi.WifiManager ?: return
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) android.net.wifi.WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                else android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF
            wifiLock = wm.createWifiLock(mode, "photobooth4u:Spin360").apply { setReferenceCounted(false); acquire() }
        } catch (_: Exception) { }
    }

    override fun onDestroy() {
        try { wifiLock?.release() } catch (_: Exception) { }
        wifiLock = null
        unregisterThermalGuard()
        stopHeartbeat()
        recClockRunnable?.let { mainHandler.removeCallbacks(it) }
        toastHideRunnable?.let { mainHandler.removeCallbacks(it) }
        liveFxView.stop()
        studioSheet.release()
        try { previewExecutor.shutdownNow() } catch (_: Exception) { }
        closeCamera()
        goproUsbReceiver?.let { try { unregisterReceiver(it) } catch (_: Exception) { } }
        goproUsbReceiver = null
        mainHandler.removeCallbacks(goproLetGo)
        releaseGoPro()
        goproExec.shutdown()      // lets a clip that is still being copied finish; it is rendered the next time the app opens
        stopCamThread()
        try { toneGen?.release() } catch (_: Exception) { }
        super.onDestroy()
    }

    private fun registerThermalGuard() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            isThermallyThrottled = pm.currentThermalStatus >= PowerManager.THERMAL_STATUS_SEVERE
            val listener = PowerManager.OnThermalStatusChangedListener { status ->
                val hot = status >= PowerManager.THERMAL_STATUS_SEVERE
                if (hot != isThermallyThrottled) {
                    isThermallyThrottled = hot
                    mainHandler.post {
                        if (!isFinishing && !isDestroyed) {
                            refreshOverlayPreview()
                            if (hot) showToast("Device warm — pausing live FX & capping render at 720p")
                        }
                    }
                }
            }
            pm.addThermalStatusListener(listener)
            thermalListener = listener
        } catch (_: Throwable) { }
    }

    private fun unregisterThermalGuard() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        try {
            val l = thermalListener as? PowerManager.OnThermalStatusChangedListener ?: return
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            pm.removeThermalStatusListener(l)
        } catch (_: Throwable) { }
        thermalListener = null
    }

    // MARK: - Helpers

    private fun px(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun pillBg(hex: String, radiusDp: Int = 12, strokeHex: String? = null): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = px(radiusDp).toFloat()
            setColor(Color.parseColor(hex))
            if (strokeHex != null) setStroke(px(1), Color.parseColor(strokeHex))
        }
    }

    private fun playTone(tone: Int = ToneGenerator.TONE_PROP_BEEP) {
        try { toneGen?.startTone(tone, 130) } catch (_: Exception) { }
    }

    private fun hasCameraPermission(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    private fun requestPermissionsAndBoot() {
        hasAudioPermission = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (hasCameraPermission()) {
            bootCameraAndSensors()
        } else {
            val need = mutableListOf(Manifest.permission.CAMERA)
            if (!hasAudioPermission) need.add(Manifest.permission.RECORD_AUDIO)
            permLauncher.launch(need.toTypedArray())
        }
    }

    private fun bootCameraAndSensors() {
        hasAudioPermission = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!hasCameraPermission()) {
            showToast("Camera permission needed for 360 Video.")
            return
        }
        if (hasGyro && gyroSensor != null) {
            sensorManager.registerListener(this, gyroSensor, SensorManager.SENSOR_DELAY_GAME)
        }
        if (previewTex.isAvailable) openSelectedCamera()
        if (!isStandaloneMode && sendUrl.isNotEmpty()) {
            verifyPairAndFetchConfig(sendUrl, silent = true)
            startHeartbeatIfNeeded()
        }
        showCalibrationIntroIfNeeded()
    }

    // MARK: - Preferences

    private fun loadPreferences() {
        val sp = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        sendUrl = normalizeSendUrl(sp.getString(KEY_SEND_URL, "") ?: "") ?: ""
        isThresholdCalibrated = if (sp.contains(KEY_THRESH_CALIBRATED)) {
            sp.getBoolean(KEY_THRESH_CALIBRATED, false)
        } else {
            sp.contains(KEY_START_THRESH)
        }
        hasSeenCalibrationIntro = sp.getBoolean(KEY_CAL_INTRO_SEEN, false) || isThresholdCalibrated
        startThresholdDps = sp.getFloat(KEY_START_THRESH, 25f).toDouble().coerceIn(10.0, 120.0)
        val rawStop = sp.getFloat(KEY_STOP_THRESH, (startThresholdDps * 0.45).toFloat()).toDouble()
        stopThresholdDps = if (rawStop >= 4.0 && rawStop < startThresholdDps) rawStop else max(5.0, startThresholdDps * 0.45)

        goproRotateDeg = sp.getInt(KEY_GOPRO_ROTATE, 0).let { if (it == 90 || it == 180 || it == 270) it else 0 }
        val rawLens = sp.getString(KEY_LENS, LensChoice.ULTRAWIDE.id) ?: LensChoice.ULTRAWIDE.id
        lensChoice = LensChoice.values().firstOrNull { it.id == rawLens } ?: LensChoice.ULTRAWIDE
        if (lensChoice == LensChoice.ULTRAWIDE && ultrawideId == null) lensChoice = LensChoice.WIDE
        if (lensChoice == LensChoice.WIDE && wideId == null && frontId != null) lensChoice = LensChoice.FRONT

        targetFps = sp.getInt(KEY_FPS, 60)
        if (targetFps !in listOf(30, 60, 120)) targetFps = 60
        saveToGallery = sp.getBoolean(KEY_SAVE_GALLERY, false)

        isStandaloneMode = if (!PBLocal.spinContext.standaloneAllowed) {
            false
        } else if (sp.contains(KEY_STANDALONE)) {
            sp.getBoolean(KEY_STANDALONE, true)
        } else {
            sendUrl.isEmpty()
        }

        saOverlayFilename = sp.getString(KEY_OVERLAY_FILE, "") ?: ""
        if (saOverlayFilename.isNotEmpty()) {
            val f = File(store.overlaysDirectory(), saOverlayFilename)
            if (f.isFile) saOverlayBitmap = BitmapFactory.decodeFile(f.absolutePath)
            if (saOverlayBitmap == null) saOverlayFilename = ""
        }
        saMusicFilename = sp.getString(KEY_MUSIC_FILE, "") ?: ""
        if (saMusicFilename.isNotEmpty() && !File(store.overlaysDirectory(), saMusicFilename).isFile) {
            saMusicFilename = ""
        }

        savedPresets = SpinCloudSync.loadSavedPresets(this)
        val storedLook = SpinCloudSync.loadLocalLook(this)
        if (storedLook != null) {
            studioLook = storedLook
        } else {
            // One-time migration from legacy SharedPreferences keys
            val migrated = SpinStudioLook()
            val legacyMotion = sp.getString(KEY_MOTION, null)
            if (!legacyMotion.isNullOrEmpty()) migrated.applyMotionPreset(legacyMotion)
            val legacyAspect = sp.getString(KEY_ASPECT, null)
            if (!legacyAspect.isNullOrEmpty()) migrated.orient = legacyAspect
            val legacyLut = sp.getString(KEY_LOOK, null)
            if (!legacyLut.isNullOrEmpty()) migrated.lut = SpinStudioLook.normalizeLutId(legacyLut)
            val legacyTitle = sp.getString(KEY_TITLE, "") ?: ""
            migrated.text1 = legacyTitle.ifEmpty { PBLocal.spinContext.eventName }
            migrated.text2 = sp.getString(KEY_SUBTITLE, "") ?: ""
            if (saOverlayBitmap != null) {
                migrated.overlay = true
                migrated.frameStyle = "custom"
            }
            if (saMusicFilename.isNotEmpty()) {
                migrated.audio = "music"
                migrated.musicName = saMusicFilename
            }
            studioLook = migrated
            SpinCloudSync.saveLocalLook(this, studioLook)
        }
        if (studioLook.text1.isEmpty() && PBLocal.spinContext.eventName.isNotEmpty()) {
            studioLook.text1 = PBLocal.spinContext.eventName
        }
        val lastSynced = SpinCloudSync.lastSyncLabel(this)
        if (lastSynced.isNotEmpty()) syncStatusLabel = "Synced: $lastSynced"

        val trig = sp.getString(KEY_TRIGGER, "manual") ?: "manual"
        saTrigger = if (trig == "arm" && hasGyro && isThresholdCalibrated) "arm" else "manual"
        val stop = sp.getString(KEY_STOP_MODE, "follow") ?: "follow"
        saStopMode = if (stop in listOf("follow", "fixed")) stop else "follow"
        saFixedSec = sp.getFloat(KEY_FIXED_SEC, 8f).toDouble().coerceIn(4.0, 45.0)
        skipQuickSharePopup = sp.getBoolean(KEY_SKIP_SHARE, false)
        saTailSec = if (sp.getFloat(KEY_TAIL_SEC, 1.5f) == 0.5f) 0.5 else 1.5

        if (isStandaloneMode) {
            armConfig.trigger = saTrigger
            armConfig.stopMode = saStopMode
            armConfig.fixedSec = saFixedSec
            armConfig.tailSec = saTailSec
        }
    }

    private fun resolveActiveOverlayBitmap(): Bitmap? {
        val aid = studioLook.customFrameAssetId
        if (aid.isNotEmpty()) {
            val cached = cachedSyncedOverlayBmp
            if (aid == cachedSyncedOverlayId && cached != null && !cached.isRecycled) return cached
            val decoded = SpinCloudSync.cachedOverlayBitmap(store, aid)
            if (decoded != null) {
                cachedSyncedOverlayId = aid
                cachedSyncedOverlayBmp = decoded
                return decoded
            }
        }
        return saOverlayBitmap?.takeIf { !it.isRecycled }
    }

    private fun activeOverlayKey(): String {
        if (studioLook.customFrameAssetId.isNotEmpty()) return studioLook.customFrameAssetId
        return saOverlayFilename
    }

    private fun resolveActiveMusicFile(): File? {
        if (studioLook.musicAssetId.isNotEmpty()) {
            SpinCloudSync.existingMusicFile(store, studioLook.musicAssetId)?.let { return it }
        }
        if (saMusicFilename.isNotEmpty()) {
            val f = File(store.overlaysDirectory(), saMusicFilename)
            if (f.isFile) return f
        }
        return null
    }

    /** The intro or outro video chosen on this device (one pair, used with every look), or null. */
    private fun endClipFile(intro: Boolean): File? {
        val name = prefs().getString(if (intro) KEY_INTRO_FILE else KEY_OUTRO_FILE, "") ?: ""
        if (name.isEmpty()) return null
        return File(store.overlaysDirectory(), name).takeIf { it.isFile }
    }

    private fun endClipDisplayLabel(intro: Boolean): String {
        val what = if (intro) "Intro" else "Outro"
        if (endClipFile(intro) == null) return "$what: none"
        val name = prefs().getString(if (intro) KEY_INTRO_NAME else KEY_OUTRO_NAME, "") ?: ""
        return "$what: 🎬 ${name.ifEmpty { "video chosen" }}"
    }

    private fun removeEndClip(intro: Boolean) {
        val old = endClipFile(intro)
        prefs().edit().remove(if (intro) KEY_INTRO_FILE else KEY_OUTRO_FILE).remove(if (intro) KEY_INTRO_NAME else KEY_OUTRO_NAME).apply()
        try { old?.delete() } catch (_: Exception) { }
        if (::studioSheet.isInitialized) studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, isCloudSyncing)
    }

    /** Copies the picked video into the app (the gallery's permission ends with the app) and checks it can be used. */
    private fun handlePickedEndClip(uri: Uri, intro: Boolean) {
        val what = if (intro) "Intro" else "Outro"
        val name = queryDisplayName(uri) ?: "${what.lowercase()}.mp4"
        showToast("Adding the ${what.lowercase()}…")
        Thread({
            val dest = File(store.overlaysDirectory(), "endclip_${if (intro) "intro" else "outro"}_${System.currentTimeMillis()}.mp4")
            val ok = try {
                contentResolver.openInputStream(uri)?.use { ins ->
                    dest.outputStream().use { outs -> ins.copyTo(outs, 65536) }
                }
                SpinRenderer.isUsableEndClip(dest)
            } catch (_: Exception) { false }
            mainHandler.post {
                if (!ok) {
                    dest.delete()
                    showToast("That video cannot be used. Choose an MP4 of 2 to 5 seconds.")
                } else {
                    val old = endClipFile(intro)
                    prefs().edit()
                        .putString(if (intro) KEY_INTRO_FILE else KEY_OUTRO_FILE, dest.name)
                        .putString(if (intro) KEY_INTRO_NAME else KEY_OUTRO_NAME, name)
                        .apply()
                    if (old != null && old != dest) old.delete()
                    if (::studioSheet.isInitialized) studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, isCloudSyncing)
                    showToast("✓ $what added")
                }
            }
        }, "pb-endclip").start()
    }

    private fun activeMusicDisplayLabel(): String {
        val f = resolveActiveMusicFile()
        if (f == null) return "No music selected"
        val name = studioLook.musicName.ifEmpty { saMusicDisplayName }.ifEmpty { f.name }
        return "🎵 $name"
    }

    private fun pullCloudTemplates(silent: Boolean, forceApply: Boolean) {
        if (isCloudSyncing) return
        if (!SpinCloudSync.canSyncToCloud(this)) {
            if (!silent) showToast("Activate with your -360 code to sync templates.")
            return
        }
        isCloudSyncing = true
        lastAutoPullAt = System.currentTimeMillis()
        if (::studioSheet.isInitialized) {
            studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, syncing = true)
        }
        SpinCloudSync.pullFromCloud(this, store, studioLook, forceApplyRemote = forceApply) { res ->
            isCloudSyncing = false
            if (isFinishing || isDestroyed) return@pullFromCloud
            savedPresets = res.presets
            if (res.ok) {
                if (res.appliedRemoteLook && res.syncedLook != null) {
                    studioLook = res.syncedLook
                    SpinCloudSync.saveLocalLook(this, studioLook)
                    syncStatusLabel = "Synced: ${studioLook.templateName}"
                    lastPreviewRenderSig = ""
                    showToast("☁ Loaded template: ${studioLook.templateName}")
                } else {
                    val lbl = res.syncedLook?.templateName?.takeIf { it.isNotEmpty() } ?: studioLook.templateName
                    syncStatusLabel = "Synced: $lbl"
                    if (!silent) showToast("☁ Templates up to date (${savedPresets.size} saved)")
                }
            } else if (!silent) {
                showToast(res.error ?: "Offline — using cached template.")
            }
            if (::studioSheet.isInitialized) {
                studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, syncing = false)
            }
            updateUIState()
        }
    }

    private fun saveCurrentAsPresetAndSync(name: String) {
        val cleanName = name.trim()
        if (cleanName.isEmpty()) return
        val now = System.currentTimeMillis()
        val id = cleanName.lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "_").trim('_').ifEmpty { "preset_$now" }
        val snap = studioLook.copy(
            templateName = cleanName,
            activeDesignPreset = "custom:$cleanName",
            updatedAt = now,
            source = "android"
        )
        studioLook = snap
        SpinCloudSync.saveLocalLook(this, studioLook)
        val next = savedPresets.filterNot { it.id == id || it.name.equals(cleanName, ignoreCase = true) }.toMutableList()
        next.add(0, SpinSavedPreset(id, cleanName, now, snap))
        savedPresets = next.take(30)
        SpinCloudSync.saveLocalPresets(this, savedPresets)
        val tombs = SpinCloudSync.loadDeletedTombs(this)
        if (tombs.remove(id) != null) SpinCloudSync.saveDeletedTombs(this, tombs)
        studioSheet.refreshState(studioLook, savedPresets, "Syncing $cleanName…", syncing = true)
        updateUIState()
        SpinCloudSync.pushToCloud(this, store, studioLook, resolveActiveOverlayBitmap(), forceActiveLook = true) { ok, err ->
            if (isFinishing || isDestroyed) return@pushToCloud
            savedPresets = SpinCloudSync.loadSavedPresets(this)
            SpinCloudSync.loadLocalLook(this)?.let { studioLook = it }
            syncStatusLabel = if (ok) "Synced: $cleanName" else "Saved locally ($cleanName)"
            studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, syncing = false)
            showToast(if (ok) "☁ Saved & synced \"$cleanName\"" else (err ?: "Saved locally — will sync when online."))
        }
    }

    private fun deleteSavedPresetAndSync(preset: SpinSavedPreset) {
        val now = System.currentTimeMillis()
        savedPresets = savedPresets.filterNot { it.id == preset.id }
        SpinCloudSync.saveLocalPresets(this, savedPresets)
        val tombs = SpinCloudSync.loadDeletedTombs(this)
        tombs[preset.id] = now
        SpinCloudSync.saveDeletedTombs(this, tombs)
        studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, syncing = true)
        SpinCloudSync.pushToCloud(this, store, studioLook, resolveActiveOverlayBitmap(), forceActiveLook = false) { ok, _ ->
            if (isFinishing || isDestroyed) return@pushToCloud
            studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, syncing = false)
            showToast(if (ok) "Deleted \"${preset.name}\" across devices" else "Deleted locally")
        }
    }

    private fun prefs() = getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun normalizeSendUrl(raw: String): String? {
        var s = raw.trim()
        if (s.isEmpty()) return null
        if (!s.startsWith("http://", ignoreCase = true) && !s.startsWith("https://", ignoreCase = true)) {
            s = "http://$s"
        }
        val m = SEND_URL_RE.find(s) ?: return null
        return m.groupValues[1]
    }

    private fun pendingDirectory(): File {
        val d = File(filesDir, "pb360_pending")
        if (!d.exists()) d.mkdirs()
        return d
    }

    private fun refreshPendingQueueFromDisk() {
        val files = pendingDirectory().listFiles()
            ?.filter { it.isFile && PBLocal.VIDEO_RE.containsMatchIn(it.name) }
            ?.sortedBy { it.name } ?: emptyList()
        for (f in files) {
            if (f != currentUploadFile && !uploadQueue.contains(f)) uploadQueue.addLast(f)
        }
    }

    // MARK: - Camera Discovery & Capture2

    private fun discoverCameras() {
        val cm = getSystemService(Context.CAMERA_SERVICE) as? CameraManager ?: return
        val backs = mutableListOf<CamCandidate>()
        try {
            for (id in cm.cameraIdList) {
                val chars = cm.getCameraCharacteristics(id)
                val caps = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: continue
                if (!caps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_BACKWARD_COMPATIBLE)) continue
                val facing = chars.get(CameraCharacteristics.LENS_FACING) ?: continue
                val focals = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)
                val minF = focals?.minOrNull() ?: 4.0f
                if (facing == CameraCharacteristics.LENS_FACING_BACK) {
                    backs.add(CamCandidate(id, facing, minF))
                } else if (facing == CameraCharacteristics.LENS_FACING_FRONT && frontId == null) {
                    frontId = id
                }
            }
        } catch (_: Throwable) { }

        if (backs.size >= 2) {
            val sorted = backs.sortedBy { it.minFocal }
            // Widest back lens is 0.5x when noticeably wider than standard wide lens
            if (sorted.first().minFocal < sorted.last().minFocal * 0.78f) {
                ultrawideId = sorted.first().id
                wideId = sorted[1].id
            } else {
                wideId = sorted.first().id
            }
        } else if (backs.size == 1) {
            wideId = backs[0].id
        }
    }

    private fun ensureCamThread() {
        if (camThread != null) return
        val t = HandlerThread("pb-spin-cam").apply { start() }
        camThread = t
        camHandler = Handler(t.looper)
    }

    private fun stopCamThread() {
        try { camThread?.quitSafely() } catch (_: Exception) { }
        camThread = null
        camHandler = null
    }

    private fun selectActiveCameraId(): String? {
        return when (lensChoice) {
            LensChoice.ULTRAWIDE -> ultrawideId ?: wideId ?: frontId
            LensChoice.WIDE -> wideId ?: ultrawideId ?: frontId
            LensChoice.FRONT -> frontId ?: wideId ?: ultrawideId
            LensChoice.GOPRO -> null      // the GoPro is not a Camera2 camera (see startGoPro)
        }
    }

    private fun closeCamera() {
        try { captureSession?.close() } catch (_: Exception) { }
        captureSession = null
        try { cameraDevice?.close() } catch (_: Exception) { }
        cameraDevice = null
        try { mediaRecorder?.release() } catch (_: Exception) { }
        mediaRecorder = null
        try { activePreviewSurface?.release() } catch (_: Exception) { }
        activePreviewSurface = null
        activeRecorderSurface = null
    }

    @SuppressLint("MissingPermission")
    private fun openSelectedCamera() {
        if (goproMode) { closeCamera(); startGoPro(); return }
        releaseGoPro()
        if (!hasCameraPermission() || !previewTex.isAvailable) return
        val cm = getSystemService(Context.CAMERA_SERVICE) as? CameraManager ?: return
        val camId = selectActiveCameraId() ?: return
        closeCamera()
        activeCamId = camId
        ensureCamThread()

        try {
            val chars = cm.getCameraCharacteristics(camId)
            sensorOrientation = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
            activeIsFront = (chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT)
            val stabModes = chars.get(CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES) ?: intArrayOf()
            supportsVideoStab = stabModes.contains(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE_ON)
            val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            if (map != null) {
                val recSizes = map.getOutputSizes(MediaRecorder::class.java) ?: arrayOf(Size(1920, 1080))
                // Pick 1920x1080 or closest 16:9 HD/FHD size so encoding/rendering is crisp & fast
                videoSize = recSizes
                    .filter { it.width <= 1920 && it.height <= 1080 && it.width >= 720 }
                    .minWithOrNull(compareBy<Size> {
                        abs(it.width.toDouble() / max(1, it.height) - (16.0 / 9.0))
                    }.thenByDescending { it.width * it.height })
                    ?: Size(1920, 1080)

                val fpsList = chars.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES) ?: emptyArray()
                val pvWant = targetFps.coerceIn(30, 60)
                previewFpsRange = fpsList.firstOrNull { it.upper == pvWant && it.lower >= 30 }
                    ?: fpsList.filter { it.upper in 30..pvWant }.maxByOrNull { it.upper * 100 + it.lower }
                    ?: Range(30, 30)

                val highRanges = try { map.highSpeedVideoFpsRanges } catch (_: Throwable) { emptyArray<Range<Int>>() }
                val hsMatch = if (targetFps >= 120) {
                    highRanges.firstOrNull { it.upper >= 120 && it.lower >= 60 }
                } else null
                if (hsMatch != null) {
                    val hsSizes = map.getHighSpeedVideoSizesFor(hsMatch)
                    val bestHs = hsSizes?.firstOrNull { it.width <= 1920 && it.height <= 1080 } ?: hsSizes?.firstOrNull()
                    if (bestHs != null) {
                        videoSize = bestHs
                        activeFpsRange = hsMatch
                        activeFps = hsMatch.upper
                        activeIsHighSpeed = true
                    } else {
                        activeIsHighSpeed = false
                    }
                } else {
                    activeIsHighSpeed = false
                }
                if (!activeIsHighSpeed) {
                    activeFpsRange = previewFpsRange
                    activeFps = activeFpsRange.upper
                }
            }

            cm.openCamera(camId, object : CameraDevice.StateCallback() {
                override fun onOpened(dev: CameraDevice) {
                    if (isFinishing || isDestroyed) { dev.close(); return }
                    cameraDevice = dev
                    startPreviewSession(forRecording = false)
                }
                override fun onDisconnected(dev: CameraDevice) { dev.close(); if (cameraDevice == dev) cameraDevice = null }
                override fun onError(dev: CameraDevice, err: Int) { dev.close(); if (cameraDevice == dev) cameraDevice = null }
            }, camHandler)
        } catch (e: Exception) {
            Log.e(TAG, "openSelectedCamera error", e)
            showToast("Camera error: ${e.message}")
        }
    }

    private fun startPreviewSession(forRecording: Boolean) {
        val dev = cameraDevice ?: return
        val st = previewTex.surfaceTexture ?: return
        st.setDefaultBufferSize(videoSize.width, videoSize.height)
        val previewSurface = Surface(st)
        try { captureSession?.close() } catch (_: Exception) { }
        try { activePreviewSurface?.release() } catch (_: Exception) { }
        activePreviewSurface = previewSurface
        mainHandler.post { configurePreviewTransform(previewTex.width, previewTex.height) }

        val targets = mutableListOf(previewSurface)
        if (forRecording) {
            activeRecorderSurface?.let { targets.add(it) }
        }

        val useHighSpeed = forRecording && activeIsHighSpeed
        val tmpl = if (forRecording) CameraDevice.TEMPLATE_RECORD else CameraDevice.TEMPLATE_PREVIEW
        val builder = dev.createCaptureRequest(tmpl).apply {
            addTarget(previewSurface)
            if (forRecording) activeRecorderSurface?.let { addTarget(it) }
            set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_AUTO)
            set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, if (useHighSpeed) activeFpsRange else previewFpsRange)
            if (aeAfLocked) {
                set(CaptureRequest.CONTROL_AE_LOCK, true)
                set(CaptureRequest.CONTROL_AWB_LOCK, true)
            } else {
                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
                set(CaptureRequest.CONTROL_AE_LOCK, false)
                set(CaptureRequest.CONTROL_AWB_LOCK, false)
            }
            if (supportsVideoStab && !useHighSpeed) {
                set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE_ON)
            }
        }
        try {
            if (useHighSpeed) {
                @Suppress("DEPRECATION")
                dev.createConstrainedHighSpeedCaptureSession(targets, object : CameraCaptureSession.StateCallback() {
                    override fun onConfigured(session: CameraCaptureSession) {
                        captureSession = session
                        val hs = session as? CameraConstrainedHighSpeedCaptureSession
                        try {
                            if (hs != null) {
                                hs.setRepeatingBurst(hs.createHighSpeedRequestList(builder.build()), null, camHandler)
                            } else {
                                session.setRepeatingRequest(builder.build(), null, camHandler)
                            }
                        } catch (_: Exception) { }
                        if (forRecording) beginMediaRecorderStart()
                    }
                    override fun onConfigureFailed(session: CameraCaptureSession) {
                        activeIsHighSpeed = false
                        startPreviewSession(forRecording)
                    }
                }, camHandler)
            } else {
                @Suppress("DEPRECATION")
                dev.createCaptureSession(targets, object : CameraCaptureSession.StateCallback() {
                    override fun onConfigured(session: CameraCaptureSession) {
                        captureSession = session
                        try { session.setRepeatingRequest(builder.build(), null, camHandler) } catch (_: Exception) { }
                        if (forRecording) beginMediaRecorderStart()
                    }
                    override fun onConfigureFailed(session: CameraCaptureSession) {
                        if (forRecording) {
                            mainHandler.post {
                                phase = ArmPhase.IDLE
                                updateUIState()
                                showToast("Could not start video recorder.")
                            }
                        }
                    }
                }, camHandler)
            }
        } catch (e: Exception) {
            Log.e(TAG, "createCaptureSession failed", e)
        }
    }

    private fun configurePreviewTransform(viewW: Int, viewH: Int) {
        if (viewW <= 0 || viewH <= 0) return
        val matrix = Matrix()
        val viewRect = RectF(0f, 0f, viewW.toFloat(), viewH.toFloat())
        val cx = viewRect.centerX()
        val cy = viewRect.centerY()

        val displayRot = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display?.rotation ?: Surface.ROTATION_0
        else @Suppress("DEPRECATION") windowManager.defaultDisplay.rotation
        val rotDeg = when (displayRot) {
            Surface.ROTATION_90 -> 90
            Surface.ROTATION_180 -> 180
            Surface.ROTATION_270 -> 270
            else -> 0
        }

        // Aspect-fill scaling so preview always covers full screen without stretching
        val swap = (sensorOrientation == 90 || sensorOrientation == 270) xor (rotDeg == 90 || rotDeg == 270)
        val bufW = (if (swap) videoSize.height else videoSize.width).toFloat()
        val bufH = (if (swap) videoSize.width else videoSize.height).toFloat()
        val bufRatio = bufW / max(1f, bufH)
        val viewRatio = viewW.toFloat() / max(1f, viewH.toFloat())

        if (rotDeg == 90 || rotDeg == 270) {
            val bufRect = RectF(0f, 0f, videoSize.height.toFloat(), videoSize.width.toFloat())
            bufRect.offset(cx - bufRect.centerX(), cy - bufRect.centerY())
            matrix.setRectToRect(viewRect, bufRect, Matrix.ScaleToFit.FILL)
            val scale = max(viewH.toFloat() / max(1f, videoSize.height.toFloat()), viewW.toFloat() / max(1f, videoSize.width.toFloat()))
            matrix.postScale(scale, scale, cx, cy)
            matrix.postRotate(90f * (rotDeg / 90 - 2), cx, cy)
        } else {
            val sx = if (bufRatio > viewRatio) bufRatio / viewRatio else 1f
            val sy = if (bufRatio < viewRatio) viewRatio / bufRatio else 1f
            matrix.setScale(sx, sy, cx, cy)
            if (rotDeg == 180) matrix.postRotate(180f, cx, cy)
        }
        previewTex.setTransform(matrix)
        mainHandler.post { fpsBadge.text = "${activeFps} fps" }
    }

    private fun computeVideoOrientationHint(): Int {
        val displayRot = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display?.rotation ?: Surface.ROTATION_0
        else @Suppress("DEPRECATION") windowManager.defaultDisplay.rotation
        val deg = when (displayRot) {
            Surface.ROTATION_90 -> 90
            Surface.ROTATION_180 -> 180
            Surface.ROTATION_270 -> 270
            else -> 0
        }
        return if (activeIsFront) {
            (sensorOrientation + deg) % 360
        } else {
            (sensorOrientation - deg + 360) % 360
        }
    }

    /** Laptop Desk mode: 0, the laptop edits the video and sets the time. */
    private fun lookRecordSec(): Double =
        if (isStandaloneMode && armConfig.stopMode != "fixed") SpinRenderer.recordSecondsFor(studioLook) else 0.0

    /** A time button stops the recording at exactly its seconds. In Follow the arm stops it, or the look's video length when no turning is felt. */
    private fun planRecordingLength() {
        val fixed = armConfig.stopMode == "fixed"
        val need = lookRecordSec()
        recNeedSec = need
        recArmTurned = false
        recTurnSince = 0L
        val plain = need > 0.0 && SpinRenderer.MotionPreset.fromId(studioLook.preset) == SpinRenderer.MotionPreset.ORIGINAL
        recFixedSec = armConfig.fixedSec
        recMaxSec = when {
            fixed && isStandaloneMode -> max(armConfig.maxSec, armConfig.fixedSec)
            plain -> need      // Original speed: what is over the chosen length would be left out
            else -> max(armConfig.maxSec, need)
        }
        recHint = if (fixed) {
            "Fixed ${armConfig.fixedSec.toInt()}s · ${if (goproMode) "GoPro" else "$activeFps fps"}"
        } else {
            val turn = followTurnSec()
            "Auto-stops when arm stops + ${armConfig.tailSec}s tail" +
                if (need > 0.0 && turn > 0) "\nFor a ${studioLook.targetDuration}s video keep the arm turning for ${turn}s or longer" else ""
        }
    }

    /** The video length to show: a time button decides it, unless the look is on Auto. 0 = Auto. */
    private fun shownVideoSec(): Int =
        if (studioLook.targetDuration <= 0) 0 else if (armConfig.stopMode == "fixed") armConfig.fixedSec.toInt() else studioLook.targetDuration

    private fun beginRecording(reason: String) {
        // RENDERING allowed: the next guest records while the last video keeps rendering in the background.
        if (phase == ArmPhase.RECORDING || phase == ArmPhase.CALIBRATING) return
        if (!isStandaloneMode && sendUrl.isEmpty() && !PBLocal.spinContext.standaloneAllowed) {
            showToast("Tap 📷 Pair QR to connect to Laptop 360 Desk first.")
            return
        }
        if (goproMode) {
            if (!goproReady) { showToast("GoPro not connected yet."); return }
            if (goproBusy) {
                val t = System.currentTimeMillis()
                if (t - lastGoproBusyToastAt > 4000L) { lastGoproBusyToastAt = t; showToast("The GoPro is still saving the last clip.") }
                return
            }
        } else if (cameraDevice == null) {
            showToast("Camera not ready yet.")
            return
        }

        val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
        val target = if (isStandaloneMode) {
            // Kept apart from the cache (Android may clear it) so a clip left by a closed screen still renders later.
            val turn = if (goproMode && goproRotateDeg != 0) "_r$goproRotateDeg" else ""
            File(standaloneRawDir(), "raw_360_${SimpleDateFormat("yyyyMMdd_HHmmss_SSS", Locale.US).format(Date())}$turn.mp4")
        } else {
            val fKey = PBLocal.spinContext.folderKey.ifEmpty { "360" }.replace(Regex("[^A-Za-z0-9_-]"), "_")
            File(pendingDirectory(), "${stamp}_${fKey}.mp4")
        }
        try { if (target.exists()) target.delete() } catch (_: Exception) { }
        currentRecordingFile = target
        planRecordingLength()

        if (goproMode) { beginGoProRecording(); return }

        try {
            mediaRecorder?.release()
        } catch (_: Exception) { }

        val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) MediaRecorder(this) else @Suppress("DEPRECATION") MediaRecorder()
        mr.apply {
            setVideoSource(MediaRecorder.VideoSource.SURFACE)
            setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            setOutputFile(target.absolutePath)
            setVideoEncodingBitRate(if (activeFps >= 60) 18_000_000 else 12_000_000)
            setVideoFrameRate(activeFps)
            setVideoSize(videoSize.width, videoSize.height)
            setVideoEncoder(MediaRecorder.VideoEncoder.H264)
            setOrientationHint(computeVideoOrientationHint())
            prepare()
        }
        mediaRecorder = mr
        activeRecorderSurface = mr.surface

        if (phase == ArmPhase.RENDERING) moveOnScreenRenderToBackground()
        phase = ArmPhase.RECORDING
        recordingStartedAt = System.currentTimeMillis()
        belowStopSince = 0L
        tailStartAt = 0L
        aboveThresholdSince = 0L
        playTone(ToneGenerator.TONE_PROP_BEEP)
        updateUIState()
        startRecClock()

        val ch = camHandler
        if (ch != null) ch.post { startPreviewSession(forRecording = true) }
        else startPreviewSession(forRecording = true)
    }

    private fun beginMediaRecorderStart() {
        try {
            mediaRecorder?.start()
        } catch (e: Exception) {
            Log.e(TAG, "MediaRecorder start failed", e)
            mainHandler.post {
                phase = ArmPhase.IDLE
                stopRecClock()
                updateUIState()
                showToast("Could not start recording: ${e.message}")
            }
        }
    }

    private fun stopRecording(reason: String) {
        if (phase != ArmPhase.RECORDING) return
        if (goproMode) { stopGoProRecording(); return }
        lastStopAt = System.currentTimeMillis()
        armSlowedSinceStop = smoothedDps < startThresholdDps * 0.85
        stopRecClock()
        playTone(ToneGenerator.TONE_PROP_BEEP2)

        val out = currentRecordingFile
        currentRecordingFile = null

        val mr = mediaRecorder
        mediaRecorder = null
        activeRecorderSurface = null
        var recordedOk = false
        try {
            mr?.stop()
            recordedOk = (out != null && out.exists() && out.length() > 1024L)
        } catch (e: Exception) {
            Log.w(TAG, "MediaRecorder stop err: ${e.message}")
        } finally {
            try { mr?.release() } catch (_: Exception) { }
        }

        camHandler?.post { startPreviewSession(forRecording = false) }

        if (!recordedOk || out == null) {
            try { out?.delete() } catch (_: Exception) { }
            phase = ArmPhase.IDLE
            updateUIState()
            showToast("Recording too short — skipped.")
            return
        }

        if (isStandaloneMode) {
            renderAndSaveStandaloneClip(out)
        } else {
            sentCount++
            phase = ArmPhase.COOLDOWN
            cooldownStartedAt = System.currentTimeMillis()
            stillSince = 0L
            uploadQueue.addLast(out)
            updateUIState()
            processNextUploadIfNeeded()
        }
    }

    // MARK: - GoPro as the 360 camera
    //
    // Pick the "GoPro" lens. The tablet finds the GoPro (USB-C data cable first, else the camera's own Wi-Fi) and shows its live picture.
    // When the arm spins (or ● Record is tapped) the GoPro records on its own card, at the resolution and frame rate set on the
    // camera, so 60 / 120 fps slow motion works. When the spin ends the clip is copied to the tablet and goes through the same
    // render / share steps as a clip from the tablet's own camera. The tablet's gyro still decides when to start and stop.

    private fun setGoProNote(msg: String) {
        mainHandler.post {
            goproNote.text = if (msg.isEmpty()) "" else msg + "\n\nTap here for the GoPro guide."
            goproNote.visibility = if (msg.isEmpty()) View.GONE else View.VISIBLE
        }
    }

    /** The how-to for a client using a GoPro as the 360 camera. Shown the first time the GoPro lens is chosen, and when the grey note is tapped. */
    private fun showGoProGuide() {
        if (isFinishing || isDestroyed) return
        prefs().edit().putBoolean(KEY_GOPRO_GUIDE_SEEN, true).apply()
        AlertDialog.Builder(this)
            .setTitle("Using a GoPro as your 360 camera")
            .setMessage(GOPRO_GUIDE)
            .setPositiveButton("Got it", null)
            .show()
    }

    private fun goproErrorText(e: Exception): String =
        if (e is GoProCamera.GoErr) (e.message ?: "GoPro problem") else "GoPro problem: " + (e.message ?: e.javaClass.simpleName)

    private fun goproSaveText(): String {
        val g = gopro ?: return "Copying the clip from the GoPro…"
        val total = g.movieTotal
        return if (total > 0L) "Copying the clip from the GoPro… ${(g.movieBytes * 100L / total).coerceIn(0L, 99L)}%"
        else "Copying the clip from the GoPro…"
    }

    /** Finds the GoPro and shows its live picture. Tapping the GoPro lens again retries; a lost camera is also retried by itself. */
    private fun startGoPro() {
        if (goproConnecting || goproBusy) return
        val g = gopro ?: GoProCamera(applicationContext).also { it.liveWhileRecording = true; gopro = it }
        goproBox.visibility = View.VISIBLE
        updatePreviewStageLayout()
        if (g.isOpen()) {
            setGoProNote("")
            startGoProPreview()
            return
        }
        goproConnecting = true
        setGoProNote("Looking for the GoPro…\nSwitch it on and plug it in with a USB-C data cable.")
        goproRun {
            var msg = ""
            try { g.open() } catch (e: Exception) { msg = goproErrorText(e) }
            mainHandler.post {
                goproConnecting = false
                if (!goproMode || isFinishing || isDestroyed || gopro !== g) {
                    if (msg.isEmpty()) goproRun { try { g.close() } catch (_: Exception) { } }
                    return@post
                }
                if (msg.isNotEmpty() && msg != lastGoproMsg) SpinDiag.log("GoPro: $msg")
                lastGoproMsg = msg
                if (msg.isEmpty()) {
                    setGoProNote("")
                    startGoProPreview()
                    showToast(g.name() + " connected")
                    goproRun {
                        val warn = g.readiness().ifEmpty { if (filesDir.usableSpace < 1_000_000_000L) "This tablet is almost full: free some storage." else "" }
                        if (warn.isNotEmpty()) {
                            SpinDiag.log("Warning: $warn")
                            mainHandler.post { if (!isFinishing && !isDestroyed) showToast("⚠ $warn") }
                        }
                    }
                } else {
                    setGoProNote(msg + "\n\nTap GoPro again to retry.")
                    scheduleGoProRetry()
                }
                updateUIState()
            }
        }
    }

    /**
     * Runs a GoPro call (connect, close, record, copy) on the one GoPro worker, so a close and the open that follows it run in order
     * and never overlap. Falls back to a plain thread once the screen is gone and the worker has been shut down.
     */
    private fun goproRun(task: () -> Unit) {
        try {
            goproExec.execute { task() }
        } catch (_: Exception) {
            Thread({ task() }, "pb-spin-gopro-x").also { it.isDaemon = true; it.start() }
        }
    }

    private fun scheduleGoProRetry() {
        mainHandler.postDelayed({
            if (goproMode && spinVisible && !goproReady && !goproBusy && !goproConnecting && !isFinishing && !isDestroyed) startGoPro()
        }, 5000L)
    }

    /** The live picture while the arm waits: 10 to 15 JPEGs a second. Goes on while a HERO12 or newer records; stands still with older models. */
    private fun startGoProPreview() {
        val g = gopro ?: return
        val gen = ++goproPollGen
        goproBox.visibility = View.VISIBLE
        Thread({
            val opts = BitmapFactory.Options().apply { inSampleSize = 2 }
            val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            var last: ByteArray? = null
            while (goproPollGen == gen && !isFinishing && !isDestroyed) {
                // A HERO12 or newer keeps its picture on while it records; with older ones the picture stands still until the clip is here.
                if (goproBusy && !g.liveDuringRecording()) {
                    try { Thread.sleep(200) } catch (_: InterruptedException) { }
                    continue
                }
                try {
                    val f = g.frame()
                    if (f != null && f !== last) {
                        last = f
                        BitmapFactory.decodeByteArray(f, 0, f.size, size)
                        opts.inSampleSize = if (size.outWidth > 1400) 2 else 1
                        val bmp = BitmapFactory.decodeByteArray(f, 0, f.size, opts)
                        if (bmp != null) mainHandler.post { if (goproPollGen == gen) { goproView.setImageBitmap(bmp); applyGoProMatrix() } }
                    }
                    Thread.sleep(if (g.liveDuringRecording() && !isThermallyThrottled) 25L else 90L)
                } catch (e: GoProCamera.GoErr) {
                    if (goproPollGen != gen) break
                    if (e.code == "GONE" || !g.isOpen()) {
                        setGoProNote((e.message ?: "The GoPro picture stopped.") + "\n\nReconnecting…")
                        mainHandler.post { updateUIState(); scheduleGoProRetry() }
                        break
                    }
                    try { Thread.sleep(1000) } catch (_: InterruptedException) { }      // a hiccup in the picture: keep trying
                } catch (_: Exception) {
                    try { Thread.sleep(300) } catch (_: InterruptedException) { }
                }
            }
        }, "pb-spin-gopro-pv").also { it.isDaemon = true; it.start() }
    }

    /**
     * Turns the live picture by the Rotate setting and fills its area with it, cut the same way SpinRenderer cuts the clip (middle of the
     * picture, no stretching). Laptop Desk mode shows the whole picture as it is: there the laptop makes the video.
     */
    private fun applyGoProMatrix() {
        val d = goproView.drawable ?: return
        val bw = d.intrinsicWidth.toFloat()
        val bh = d.intrinsicHeight.toFloat()
        val vw = goproView.width.toFloat()
        val vh = goproView.height.toFloat()
        if (bw <= 0f || bh <= 0f || vw <= 0f || vh <= 0f) return
        // A picture that already comes in upright is not turned on its side (SpinRenderer.resolveClipRotation does the same with the clip).
        val deg = if (!isStandaloneMode || (bh > bw && goproRotateDeg != 180)) 0 else goproRotateDeg
        val swap = deg == 90 || deg == 270
        val w = if (swap) bh else bw
        val h = if (swap) bw else bh
        val scale = if (isStandaloneMode) max(vw / w, vh / h) else min(vw / w, vh / h)
        goproView.imageMatrix = Matrix().apply {
            postTranslate(-bw / 2f, -bh / 2f)
            postRotate(deg.toFloat())
            postScale(scale, scale)
            postTranslate(vw / 2f, vh / 2f)
        }
    }

    /** Rotate button: 0 → 90 → 180 → 270 → 0, remembered on this tablet. */
    private fun cycleGoProRotate() {
        if (phase == ArmPhase.RECORDING) { showToast("Stop recording first."); return }
        goproRotateDeg = (goproRotateDeg + 90) % 360
        prefs().edit().putInt(KEY_GOPRO_ROTATE, goproRotateDeg).apply()
        applyGoProMatrix()
        updateUIState()
        showToast(if (goproRotateDeg == 0) "Rotate off: the video follows the GoPro's own direction" else "GoPro rotated $goproRotateDeg° (live picture and finished video)")
    }

    /** Size, frame rate and direction of a GoPro clip, for Diagnostics. */
    private fun logClip(f: File) {
        val m = android.media.MediaMetadataRetriever()
        try {
            m.setDataSource(f.absolutePath)
            fun g(k: Int) = m.extractMetadata(k) ?: "?"
            val frames = if (Build.VERSION.SDK_INT >= 28) m.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)?.toDoubleOrNull() else null
            val ms = m.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull() ?: 0.0
            val fps = if (frames != null && ms > 0) String.format(Locale.US, "%.1f fps", frames * 1000.0 / ms) else "fps ?"
            SpinDiag.log("Clip: " + g(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH) + "x" + g(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT) +
                ", $fps, ${ms.toLong()} ms, saved direction " + g(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) + ", Rotate button ${rawClipRotate(f)}")
        } catch (e: Exception) {
            SpinDiag.log("Clip could not be read: ${e.message}")
        } finally {
            try { m.release() } catch (_: Exception) { }
        }
    }

    /** Says once when the GoPro's settings make clips this tablet cannot decode, or that render slowly. */
    private fun warnAboutClip(f: File) {
        if (goproClipWarned) return
        val ex = android.media.MediaExtractor()
        var msg = ""
        try {
            ex.setDataSource(f.absolutePath)
            for (i in 0 until ex.trackCount) {
                val fmt = ex.getTrackFormat(i)
                val mime = fmt.getString(android.media.MediaFormat.KEY_MIME) ?: continue
                if (!mime.startsWith("video/")) continue
                val w = fmt.getInteger(android.media.MediaFormat.KEY_WIDTH)
                val h = fmt.getInteger(android.media.MediaFormat.KEY_HEIGHT)
                val profile = if (fmt.containsKey(android.media.MediaFormat.KEY_PROFILE)) fmt.getInteger(android.media.MediaFormat.KEY_PROFILE) else -1
                fmt.setString(android.media.MediaFormat.KEY_FRAME_RATE, null)
                val ok = try { android.media.MediaCodecList(android.media.MediaCodecList.REGULAR_CODECS).findDecoderForFormat(fmt) != null } catch (_: Exception) { true }
                SpinDiag.log("Clip format: $mime profile $profile, this tablet can decode it: $ok")
                msg = when {
                    !ok -> "This tablet may not read the GoPro's clips. On the GoPro set 1080p, 60 fps, Bit Depth 8-bit."
                    max(w, h) > 2000 -> "The GoPro records in ${w}x$h: set it to 1080p so videos are ready faster."
                    else -> ""
                }
                break
            }
        } catch (_: Exception) {
        } finally {
            try { ex.release() } catch (_: Exception) { }
        }
        if (msg.isEmpty()) return
        goproClipWarned = true
        SpinDiag.log("Warning: $msg")
        mainHandler.post { if (!isFinishing && !isDestroyed) showToast("⚠ $msg") }
    }

    /** A pulled GoPro cable is noticed at once, instead of after 15 to 30 seconds of a frozen picture. */
    private fun watchGoProCable() {
        val r = object : android.content.BroadcastReceiver() {
            override fun onReceive(c: Context?, i: Intent?) {
                @Suppress("DEPRECATION")
                val d = i?.getParcelableExtra<android.hardware.usb.UsbDevice>(android.hardware.usb.UsbManager.EXTRA_DEVICE) ?: return
                if (d.vendorId != 0x2672) return
                SpinDiag.log("GoPro cable: Android says unplugged (recording or copying: $goproBusy)")
                if (goproBusy) return        // a short break while it records: the clip is on its card, movieStop looks for the camera again
                gopro?.unplugged()
            }
        }
        try {
            androidx.core.content.ContextCompat.registerReceiver(this, r, android.content.IntentFilter(android.hardware.usb.UsbManager.ACTION_USB_DEVICE_DETACHED), androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED)
            goproUsbReceiver = r
        } catch (_: Exception) { }
    }

    private fun logRender(startedAt: Long, res: Result<File>) {
        SpinDiag.renders++
        val err = res.exceptionOrNull()
        if (err != null) SpinDiag.renderErrors++
        SpinDiag.log("Render " + (if (err == null) "done" else "FAILED (${err.javaClass.simpleName}: ${err.message})") + " in ${System.currentTimeMillis() - startedAt} ms")
    }

    /** Settings > Diagnostics: says in plain words what it found and lets the client send us the report. */
    private fun openDiagnostics() {
        showToast("Checking…")
        val mode = "Mode: " + (if (isStandaloneMode) "Standalone 360" else "Laptop Desk") + ", camera ${lensChoice.label}, step $phase"
        val look = "Look: ${studioLook.preset}, shape ${studioLook.orient}, quality ${studioLook.quality}, effect ${studioLook.fx}, Beat Flash ${studioLook.flash}, Rotate $goproRotateDeg\n" +
            "Video length ${if (shownVideoSec() > 0) "${shownVideoSec()} s" else "Auto"} (look: ${studioLook.targetDuration} s), recording stops by ${if (armConfig.stopMode == "fixed") "the ${armConfig.fixedSec.toInt()}s button" else "the arm (Follow)"}"
        val busy = "Waiting renders ${bgRenderQueue.size}, tablet warm $isThermallyThrottled"
        val g = gopro
        val inGoPro = goproMode
        val app = (if (packageName == "com.photobooth4u.spinarm") "360 Arm Cam" else "photobooth4u") + " v" + AppUpdater.installedVersion(this)
        Thread({
            val cam = if (inGoPro) (try { g?.diagLines() } catch (_: Exception) { null } ?: (gopro ?: GoProCamera(applicationContext)).diagLines()) else emptyList()
            val free = "Free storage on the tablet: ${filesDir.usableSpace / 1024L / 1024L} MB"
            val connected = g?.isOpen() == true
            val report = SpinDiag.report(app, listOf(mode, look, busy, free) + cam, inGoPro, connected)
            val short = SpinDiag.verdict(inGoPro, connected) + "\n\n" + cam.joinToString("\n")
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                AlertDialog.Builder(this)
                    .setTitle("Diagnostics")
                    .setMessage(short.trim() + "\n\nThe report has no access codes, Wi-Fi details or guest videos.")
                    .setPositiveButton("📤 Send report") { _, _ -> shareDiagnostics(report) }
                    .setNeutralButton("📋 Copy") { _, _ ->
                        (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("360 diagnostics", report))
                        showToast("✓ Report copied. Paste it in Messenger.")
                    }
                    .setNegativeButton("Close", null)
                    .show()
            }
        }, "pb-spin-diag").start()
    }

    private fun shareDiagnostics(report: String) {
        try {
            val dir = File(cacheDir, "diag").apply { mkdirs() }
            dir.listFiles()?.forEach { try { it.delete() } catch (_: Exception) { } }
            val f = File(dir, "360-diagnostics-" + SimpleDateFormat("MMdd-HHmm", Locale.US).format(Date()) + ".txt")
            f.writeText(report)
            val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.updates", f)
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }, "Send the 360 report"))
        } catch (e: Exception) {
            showToast("Could not open Share. Use Copy instead.")
        }
    }

    /** The Rotate setting a raw clip was recorded with, from its name; 0 for clips from the tablet's own camera. */
    private fun rawClipRotate(f: File): Int = RAW_ROTATE_RE.find(f.name)?.groupValues?.get(1)?.toIntOrNull() ?: 0

    /** Lets the GoPro go (other lens chosen, app in the background). A GoPro that is recording or copying a clip is closed when that is done. */
    private fun releaseGoPro() {
        goproPollGen++
        goproBox.visibility = View.GONE
        goproNote.visibility = View.GONE
        val g = gopro ?: return
        if (goproBusy || goproConnecting) return
        gopro = null
        goproRun { try { g.close() } catch (_: Exception) { } }
    }

    private fun beginGoProRecording() {
        val g = gopro ?: return
        goproBusy = true
        goproRolling = false
        if (phase == ArmPhase.RENDERING) moveOnScreenRenderToBackground()
        phase = ArmPhase.RECORDING
        recordingStartedAt = System.currentTimeMillis()
        belowStopSince = 0L
        tailStartAt = 0L
        aboveThresholdSince = 0L
        playTone(ToneGenerator.TONE_PROP_BEEP)
        updateUIState()
        startRecClock()
        // One worker for start and stop, so a stop that comes before the camera has started is queued behind it.
        goproRun {
            try {
                g.movieStart()
                // Count from the moment the camera records: with a fixed 8 s the clip used to be 1 to 2 seconds too short.
                mainHandler.post {
                    goproRolling = true
                    if (phase == ArmPhase.RECORDING) { recordingStartedAt = System.currentTimeMillis(); updateUIState() }
                }
            } catch (e: Exception) {
                val msg = goproErrorText(e)
                mainHandler.post {
                    goproBusy = false
                    currentRecordingFile = null
                    if (phase == ArmPhase.RECORDING) {
                        stopRecClock()
                        phase = ArmPhase.IDLE
                    }
                    updateUIState()
                    showToast(msg)
                }
            }
        }
    }

    private fun stopGoProRecording() {
        lastStopAt = System.currentTimeMillis()
        armSlowedSinceStop = smoothedDps < startThresholdDps * 0.85
        stopRecClock()
        playTone(ToneGenerator.TONE_PROP_BEEP2)

        val out = currentRecordingFile
        currentRecordingFile = null
        val g = gopro
        if (g == null || out == null) {
            goproBusy = false
            phase = ArmPhase.IDLE
            updateUIState()
            return
        }
        phase = ArmPhase.COOLDOWN
        cooldownStartedAt = System.currentTimeMillis()
        stillSince = 0L
        goproSaving = true
        updateUIState()
        val tick = object : Runnable {
            override fun run() {
                if (!goproSaving || isFinishing || isDestroyed) return
                updateUIState()
                mainHandler.postDelayed(this, 500L)
            }
        }
        mainHandler.postDelayed(tick, 500L)

        goproRun {
            var err = ""
            val done: File? = try {
                g.movieStop(out.parentFile ?: standaloneRawDir(), out.name)
            } catch (e: Exception) {
                err = goproErrorText(e)
                SpinDiag.clipErrors++
                SpinDiag.log("Clip not saved: $err")
                null
            }
            if (done != null) { SpinDiag.clips++; logClip(done); warnAboutClip(done) }
            val errText = err
            mainHandler.post {
                goproSaving = false
                goproBusy = false
                if (!spinVisible) releaseGoPro()
                // A clip left on the tablet when the screen was closed is rendered the next time the app opens (queueLeftoverStandaloneClips).
                if (isFinishing || isDestroyed) return@post
                if (done != null) {
                    finishGoProClip(done)
                } else {
                    if (phase == ArmPhase.COOLDOWN) phase = ArmPhase.IDLE
                    updateUIState()
                    showToast(errText.ifEmpty { "The GoPro clip could not be saved." })
                }
            }
        }
    }

    /** The same last steps as stopRecording() for a clip from the tablet's own camera. */
    private fun finishGoProClip(out: File) {
        if (!out.exists() || out.length() <= 1024L) {
            try { out.delete() } catch (_: Exception) { }
            phase = ArmPhase.IDLE
            updateUIState()
            showToast("Recording too short — skipped.")
            return
        }
        if (isStandaloneMode) {
            renderAndSaveStandaloneClip(out)
        } else {
            sentCount++
            phase = ArmPhase.COOLDOWN
            cooldownStartedAt = System.currentTimeMillis()
            stillSince = 0L
            uploadQueue.addLast(out)
            updateUIState()
            processNextUploadIfNeeded()
        }
    }

    private fun renderAndSaveStandaloneClip(rawFile: File) {
        rawClipsInFlight.add(rawFile.absolutePath)
        publishPendingVideos()
        val snapLook = studioLook.copy()
        if (isThermallyThrottled && snapLook.quality > 720) {
            snapLook.quality = 720
        }
        val overlayBmp = resolveActiveOverlayBitmap()
        val overlayKey = activeOverlayKey()
        val musicFile = resolveActiveMusicFile()

        // High-throughput mode: when Quick Share popup is skipped (or a background render is already in flight),
        // serialize renders in the background queue so ONLY ONE OpenGL/MediaCodec pipeline runs at once!
        if ((skipQuickSharePopup && bgRenderQueue.size < 3) || isBgRendering) {
            bgRenderQueue.addLast(BgRenderJob(rawFile, snapLook, overlayBmp, overlayKey, musicFile))
            phase = ArmPhase.COOLDOWN
            cooldownStartedAt = System.currentTimeMillis()
            stillSince = 0L
            updateUIState()
            processNextBgRenderIfNeeded()
            return
        }

        phase = ArmPhase.RENDERING
        renderProgress = 0f
        onScreenRenderMovedToBackground = false
        updateUIState()

        val opts = SpinRenderer.Options(
            look = snapLook,
            customOverlayBitmap = overlayBmp,
            customOverlayKey = overlayKey,
            musicFile = musicFile,
            rotateOverrideDeg = rawClipRotate(rawFile),
            introFile = endClipFile(intro = true),
            outroFile = endClipFile(intro = false),
            fixedTime = armConfig.stopMode == "fixed"
        )

        val renderStart = System.currentTimeMillis()
        SpinRenderer.render(applicationContext, rawFile, opts, onProgress = { p ->
            if (onScreenRenderMovedToBackground) {
                bgRenderPct = (p * 100f).roundToInt()
                updateBgRenderUI()
            } else if (phase == ArmPhase.RENDERING) {
                renderProgress = p
                centerProg.progress = (p * 100f).roundToInt()
                centerTitleLabel.text = "Rendering ${(p * 100f).roundToInt()}%"
            }
        }) { res ->
            logRender(renderStart, res)
            val cleanupList = mutableListOf(rawFile)
            val finalSrc = res.getOrElse { err ->
                showToast("Render fallback (raw saved): ${err.message}")
                rawFile
            }
            if (res.isSuccess) {
                cleanupList.add(finalSrc)
            }
            rawClipsInFlight.remove(rawFile.absolutePath)
            // After the save in finishSaveAndShare, so the station lists the video before the count drops.
            mainHandler.post { publishPendingVideos() }
            if (onScreenRenderMovedToBackground) {
                // The next guest started spinning during this render: finish it like a background render (no QR screen).
                onScreenRenderMovedToBackground = false
                isBgRendering = false
                finishSaveAndShare(finalSrc, cleanupList, fromBgQueue = true)
                processNextBgRenderIfNeeded()
            } else {
                finishSaveAndShare(finalSrc, cleanupList, fromBgQueue = false)
            }
        }
    }

    /** The next guest started spinning while the last video rendered on screen: keep that render going as the
     *  background render (the next clip waits its turn) and free the screen to record. */
    private fun moveOnScreenRenderToBackground() {
        if (phase != ArmPhase.RENDERING || onScreenRenderMovedToBackground) return
        onScreenRenderMovedToBackground = true
        isBgRendering = true
        bgRenderPct = (renderProgress * 100f).roundToInt()
        updateBgRenderUI()
    }

    private fun standaloneRawDir(): File = File(filesDir, "pb360_standalone_raw").apply { mkdirs() }

    /** Renders raw clips left from an earlier session (screen closed or app killed before they rendered). A clip
     *  that cannot be read (recording cut off by a crash) is removed instead of being sent to the station. */
    private fun queueLeftoverStandaloneClips() {
        if (!isStandaloneMode || isFinishing || isDestroyed) return
        // Half-copied GoPro clips from a closed app (the whole clip is still on the GoPro's card).
        if (!goproBusy) standaloneRawDir().listFiles()?.filter { it.name.endsWith(".part") }?.forEach { try { it.delete() } catch (_: Exception) { } }
        val leftovers = standaloneRawDir().listFiles()
            ?.filter { it.isFile && it.name.startsWith("raw_360_") && it.name.endsWith(".mp4") }
            ?.filter { it != currentRecordingFile && !rawClipsInFlight.contains(it.absolutePath) }
            ?.sortedBy { it.name } ?: emptyList()
        val usable = leftovers.filter { f ->
            val ok = try {
                val mmr = android.media.MediaMetadataRetriever()
                try {
                    mmr.setDataSource(f.absolutePath)
                    (mmr.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L) > 500L
                } finally { try { mmr.release() } catch (_: Exception) { } }
            } catch (_: Exception) { false }
            if (!ok) { try { f.delete() } catch (_: Exception) { } }
            ok
        }
        if (usable.isEmpty()) return
        val snapLook = studioLook.copy()
        if (isThermallyThrottled && snapLook.quality > 720) snapLook.quality = 720
        val overlayBmp = resolveActiveOverlayBitmap()
        val overlayKey = activeOverlayKey()
        val musicFile = resolveActiveMusicFile()
        for (f in usable) {
            rawClipsInFlight.add(f.absolutePath)
            publishPendingVideos()
            bgRenderQueue.addLast(BgRenderJob(f, snapLook, overlayBmp, overlayKey, musicFile))
        }
        showToast("Finishing ${usable.size} 360 video${if (usable.size == 1) "" else "s"} from earlier…")
        processNextBgRenderIfNeeded()
    }

    private fun processNextBgRenderIfNeeded() {
        updateBgRenderUI()
        if (isBgRendering) return
        val job = bgRenderQueue.removeFirstOrNull() ?: return
        isBgRendering = true
        bgRenderPct = 0
        updateBgRenderUI()

        val opts = SpinRenderer.Options(
            look = job.look,
            customOverlayBitmap = job.customOverlay,
            customOverlayKey = job.customOverlayKey,
            musicFile = job.musicFile,
            rotateOverrideDeg = rawClipRotate(job.rawFile),
            introFile = endClipFile(intro = true),
            outroFile = endClipFile(intro = false),
            fixedTime = armConfig.stopMode == "fixed"
        )
        val renderStart = System.currentTimeMillis()
        SpinRenderer.render(applicationContext, job.rawFile, opts, onProgress = { p ->
            bgRenderPct = (p * 100f).roundToInt()
            updateBgRenderUI()
        }) { res ->
            isBgRendering = false
            logRender(renderStart, res)
            val cleanupList = mutableListOf(job.rawFile)
            val finalSrc = res.getOrElse { err ->
                if (!isFinishing && !isDestroyed) showToast("Render fallback (raw saved): ${err.message}")
                job.rawFile
            }
            if (res.isSuccess) cleanupList.add(finalSrc)
            rawClipsInFlight.remove(job.rawFile.absolutePath)
            finishSaveAndShare(finalSrc, cleanupList, fromBgQueue = true)
            publishPendingVideos()
            processNextBgRenderIfNeeded()
        }
    }

    private fun updateBgRenderUI() {
        if (!::bgRenderPill.isInitialized) return
        val queued = bgRenderQueue.size
        if (!isBgRendering && queued == 0) {
            bgRenderPill.visibility = View.GONE
            return
        }
        val qTag = if (queued > 0) " (+$queued queued)" else ""
        bgRenderPill.text = "✨ Rendering $bgRenderPct%$qTag"
        bgRenderPill.visibility = View.VISIBLE
    }

    private fun finishSaveAndShare(source: File, cleanupFiles: List<File>, fromBgQueue: Boolean = false) {
        val ctx = PBLocal.spinContext
        val saved = store.saveVideoFile(source, ctx.folderKey.ifEmpty { null }, null, null, saveToGallery)
        for (f in cleanupFiles) {
            // Save failed: keep the raw clip so the guest's video renders again when the screen next opens.
            if (!saved.ok && f.name.startsWith("raw_360_")) continue
            try { f.delete() } catch (_: Exception) { }
        }

        if (!saved.ok || saved.destFile == null) {
            if (!fromBgQueue) {
                phase = ArmPhase.IDLE
                updateUIState()
            }
            if (!isFinishing && !isDestroyed) showToast("Could not save 360 video: ${saved.error ?: "error"}")
            return
        }

        PBLocal.ensureShareServer(applicationContext)
        sentCount++
        if (!fromBgQueue) {
            phase = ArmPhase.COOLDOWN
            cooldownStartedAt = System.currentTimeMillis()
            stillSince = 0L
        }
        updateUIState()

        val share = ReadyShare(saved.destFile.absolutePath, saved.pageUrl, saved.eventTitle, saved.slug, saved.filename)
        SpinOnline.add(saved.slug, saved.filename, saved.eventTitle)     // before the QR is drawn: it can then be the online one

        if (fromBgQueue || skipQuickSharePopup || isFinishing || isDestroyed) {
            if (!isFinishing && !isDestroyed) {
                if (!skipQuickSharePopup) {    // QR screens are on: offer this one on the button instead of interrupting
                    readyShare = share
                    updateReadyShareCard()
                }
                showToast("✓ 360 video ready on Sharing Station ($sentCount)")
            }
            return
        }

        if (isScreenLocked) {
            isScreenLocked = false
            lockOverlay.visibility = View.GONE
        }

        openQuickShare(share)
    }

    // MARK: - Gyroscope Listener & State Machine (~50 Hz)

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) { }

    override fun onSensorChanged(event: SensorEvent?) {
        if (event == null || event.sensor.type != Sensor.TYPE_GYROSCOPE) return
        val rx = event.values[0].toDouble()
        val ry = event.values[1].toDouble()
        val rz = event.values[2].toDouble()
        val instDps = sqrt(rx * rx + ry * ry + rz * rz) * (180.0 / PI)
        smoothedDps = smoothedDps * 0.72 + instDps * 0.28
        mainHandler.post { processGyroSample(smoothedDps) }
    }

    private fun processGyroSample(dps: Double) {
        val now = System.currentTimeMillis()
        updateMeterUI()
        if (isSettingsOpen) {
            liveGyroLabel.text = if (isThresholdCalibrated) {
                String.format(Locale.US, "Live gyro: %.1f°/s (trigger %.0f°/s)", dps, startThresholdDps)
            } else {
                String.format(Locale.US, "Live gyro: %.1f°/s (trigger not set)", dps)
            }
        }

        when (phase) {
            ArmPhase.CALIBRATING -> {
                val elapsed = (now - calStepStartedAt) / 1000.0
                if (calStep == CalStep.STILL) {
                    calStillSamples.add(dps)
                    centerProg.progress = ((elapsed / 1.8).coerceIn(0.0, 1.0) * 100).roundToInt()
                    if (elapsed >= 1.8) {
                        calStep = CalStep.SPIN
                        calStepStartedAt = now
                        playTone(ToneGenerator.TONE_PROP_BEEP)
                        updateUIState()
                    }
                } else {
                    calSpinSamples.add(dps)
                    centerProg.progress = ((elapsed / 3.2).coerceIn(0.0, 1.0) * 100).roundToInt()
                    if (elapsed >= 3.2) finishCalibration()
                }
            }
            ArmPhase.IDLE -> {
                if (!isThresholdCalibrated || isSettingsOpen || isStudioSheetOpen || isCleanPreview || stationOverlay.visibility == View.VISIBLE || calIntroOverlay.visibility == View.VISIBLE || armConfig.trigger != "arm" || (goproMode && (!goproReady || goproBusy))) {
                    aboveThresholdSince = 0L
                    return
                }
                if (dps >= startThresholdDps) {
                    if (aboveThresholdSince == 0L) aboveThresholdSince = now
                    else if (now - aboveThresholdSince >= 180L) beginRecording("motion")
                } else {
                    aboveThresholdSince = 0L
                }
            }
            ArmPhase.RECORDING -> {
                if (goproMode && !goproRolling) return
                val recElapsed = (now - recordingStartedAt) / 1000.0
                if (recElapsed >= recMaxSec) {
                    stopRecording("max_duration")
                    return
                }
                if (armConfig.stopMode == "fixed") {
                    if (recElapsed >= recFixedSec) stopRecording("fixed_timer")
                    return
                }
                // "The arm stopped" needs an arm that turned. A tablet that is not on the arm (a GoPro is) never sees it turn, and
                // every recording ended after 4 s: go by the chosen video length instead.
                if (!recArmTurned && recNeedSec > 0.0) {
                    if (dps >= startThresholdDps) {
                        if (recTurnSince == 0L) recTurnSince = now
                        else if (now - recTurnSince >= 180L) recArmTurned = true
                    } else recTurnSince = 0L
                    if (!recArmTurned) {
                        if (recElapsed >= recNeedSec) stopRecording("video_length")
                        return
                    }
                }
                if (recElapsed < 1.8) return
                if (dps <= stopThresholdDps) {
                    if (belowStopSince == 0L) belowStopSince = now
                    else if (now - belowStopSince >= 750L) {
                        if (tailStartAt == 0L) tailStartAt = now
                        else if ((now - tailStartAt) / 1000.0 >= armConfig.tailSec) stopRecording("motion_stopped")
                    }
                } else {
                    belowStopSince = 0L
                    tailStartAt = 0L
                }
            }
            ArmPhase.RENDERING -> handleNextSpinSample(dps, now)
            ArmPhase.COOLDOWN -> {
                if (goproSaving) return      // the clip is still being copied from the GoPro: stay in cooldown until it is on the tablet
                val coolElapsed = (now - cooldownStartedAt) / 1000.0
                if (dps <= stopThresholdDps) {
                    if (stillSince == 0L) stillSince = now
                } else {
                    stillSince = 0L
                }
                if (coolElapsed >= armConfig.cooldownSec && stillSince != 0L && (now - stillSince) >= 800L) {
                    phase = ArmPhase.IDLE
                    updateUIState()
                } else if (coolElapsed >= 12.0) {
                    phase = ArmPhase.IDLE
                    updateUIState()
                }
                if (phase == ArmPhase.COOLDOWN) handleNextSpinSample(dps, now)
            }
        }
    }

    /** Cooldown or an on-screen render: the next guest's spin may start a video now instead of waiting for the full
     *  cooldown (4 s + arm still, up to 12 s), which skipped back-to-back guests. Needs 1 s since the stop, the camera
     *  open, and the arm to have slowed down once since the stop, so a Fixed/Max stop while the arm still turns does not
     *  record the same guest twice. scripts/simulate-360-back-to-back.mjs models the iPhone version of this rule. */
    private fun handleNextSpinSample(dps: Double, now: Long) {
        if (dps < startThresholdDps * 0.85) armSlowedSinceStop = true
        if (!isThresholdCalibrated || isSettingsOpen || isStudioSheetOpen || isCleanPreview ||
            stationOverlay.visibility == View.VISIBLE || calIntroOverlay.visibility == View.VISIBLE ||
            armConfig.trigger != "arm" || (if (goproMode) (!goproReady || goproBusy) else cameraDevice == null) ||
            !armSlowedSinceStop || now - lastStopAt < MIN_GAP_AFTER_STOP_MS
        ) {
            aboveThresholdSince = 0L
            return
        }
        if (dps >= startThresholdDps) {
            if (aboveThresholdSince == 0L) aboveThresholdSince = now
            else if (now - aboveThresholdSince >= 180L) beginRecording("motion")
        } else {
            aboveThresholdSince = 0L
        }
    }

    private fun startCalibration() {
        if (!hasGyro) { showToast("This phone has no hardware gyroscope sensor."); return }
        if (phase == ArmPhase.RECORDING || phase == ArmPhase.RENDERING) return
        if (isCleanPreview) exitCleanPreview()
        if (isStudioSheetOpen) closeStudioSheet()
        if (isSettingsOpen) closeSettings()
        calIntroOverlay.visibility = View.GONE
        if (!hasSeenCalibrationIntro) {
            hasSeenCalibrationIntro = true
            prefs().edit().putBoolean(KEY_CAL_INTRO_SEEN, true).apply()
        }
        calStillSamples.clear()
        calSpinSamples.clear()
        calStep = CalStep.STILL
        calStepStartedAt = System.currentTimeMillis()
        phase = ArmPhase.CALIBRATING
        updateUIState()
    }

    private fun finishCalibration() {
        val noise = if (calStillSamples.isEmpty()) 2.0 else (calStillSamples.sorted()[(calStillSamples.size * 0.90).toInt().coerceAtMost(calStillSamples.lastIndex)])
        val topSpin = calSpinSamples.sortedDescending()
        val spinPeak = if (topSpin.isEmpty()) 45.0 else topSpin.take(max(1, topSpin.size / 4)).average()

        if (spinPeak <= noise + 8.0) {
            phase = ArmPhase.IDLE
            updateUIState()
            val msg = if (isThresholdCalibrated) {
                "Did not feel enough spin motion — keeping trigger at ${startThresholdDps.roundToInt()}°/s."
            } else {
                "No spin detected — clamp phone on the 360 arm, tap Calibrate, and spin."
            }
            showToast(msg)
            return
        }
        val mid = noise + (spinPeak - noise) * 0.35
        startThresholdDps = mid.coerceIn(12.0, 90.0)
        stopThresholdDps = max(6.0, min(startThresholdDps * 0.45, noise + (startThresholdDps - noise) * 0.30))
        isThresholdCalibrated = true
        hasSeenCalibrationIntro = true
        val ed = prefs().edit()
            .putFloat(KEY_START_THRESH, startThresholdDps.toFloat())
            .putFloat(KEY_STOP_THRESH, stopThresholdDps.toFloat())
            .putBoolean(KEY_THRESH_CALIBRATED, true)
            .putBoolean(KEY_CAL_INTRO_SEEN, true)
        if (isStandaloneMode) {
            saTrigger = "arm"
            armConfig.trigger = "arm"
            ed.putString(KEY_TRIGGER, "arm")
        }
        ed.apply()
        threshSeek.progress = (startThresholdDps.roundToInt() - 10).coerceIn(0, 90)
        threshReadoutLabel.text = "Trigger threshold: ${startThresholdDps.roundToInt()}°/s"
        syncSettingsUI()
        playTone(ToneGenerator.TONE_PROP_ACK)
        phase = ArmPhase.IDLE
        updateUIState()
        val autoNow = isStandaloneMode || armConfig.trigger == "arm"
        val msg = if (autoNow) {
            "✓ Calibrated & Auto-Spin ON! Triggers at ${startThresholdDps.roundToInt()}°/s."
        } else {
            "✓ Calibrated! Trigger set to ${startThresholdDps.roundToInt()}°/s."
        }
        showToast(msg)
    }

    // MARK: - Laptop 360 Desk Networking (Arm Telemetry + Remote Commands)

    private fun readBatteryPct(): Int {
        return try {
            val bm = getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
            val pct = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
            if (pct in 0..100) pct else -1
        } catch (_: Throwable) { -1 }
    }

    private fun deviceLabel(): String {
        val mfg = (Build.MANUFACTURER ?: "").trim()
        val mdl = (Build.MODEL ?: "Android").trim()
        return (if (mfg.isNotEmpty() && !mdl.startsWith(mfg, ignoreCase = true)) "$mfg $mdl" else mdl).take(48)
    }

    private fun armStateString(): String = when {
        isUploadingNow -> "uploading"
        phase == ArmPhase.CALIBRATING -> "calibrating"
        phase == ArmPhase.RECORDING -> "recording"
        phase == ArmPhase.COOLDOWN -> "cooldown"
        else -> "idle"
    }

    private fun verifyPairAndFetchConfig(baseSendUrl: String, silent: Boolean) {
        val recSec = if (phase == ArmPhase.RECORDING) max(0.0, (System.currentTimeMillis() - recordingStartedAt) / 1000.0) else 0.0
        val payload = JSONObject()
            .put("device", deviceLabel())
            .put("state", armStateString())
            .put("gyroDps", (smoothedDps * 10.0).roundToInt() / 10.0)
            .put("thresholdDps", startThresholdDps.roundToInt())
            .put("battery", readBatteryPct())
            .put("fps", activeFps)
            .put("recSec", (recSec * 10.0).roundToInt() / 10.0)
            .put("uploadPct", activeUploadPct)
            .put("lens", lensChoice.label)
            .toString()

        Thread({
            var ok = false
            var obj: JSONObject? = null
            var conn: HttpURLConnection? = null
            try {
                conn = LanRoute.open(applicationContext, "$baseSendUrl/arm-state").apply {
                    requestMethod = "POST"
                    connectTimeout = 4500
                    readTimeout = 4500
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }
                conn.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
                val code = conn.responseCode
                if (code == 200) {
                    val txt = conn.inputStream.bufferedReader().readText()
                    val j = JSONObject(txt)
                    if (j.optBoolean("ok", false)) {
                        ok = true
                        obj = j
                    }
                } else if (code == 404 || code == 405) {
                    try { conn.disconnect() } catch (_: Exception) { }
                    conn = LanRoute.open(applicationContext, "$baseSendUrl/hello?r=1").apply {
                        connectTimeout = 4500
                        readTimeout = 4500
                    }
                    if (conn.responseCode == 200) {
                        val j = JSONObject(conn.inputStream.bufferedReader().readText())
                        if (j.optBoolean("ok", false)) {
                            ok = true
                            obj = j
                        }
                    }
                }
            } catch (_: Exception) {
            } finally {
                try { conn?.disconnect() } catch (_: Exception) { }
            }

            val parsedObj = obj
            mainHandler.post {
                if (isFinishing || isDestroyed) return@post
                if (ok && parsedObj != null) {
                    val urlChanged = sendUrl != baseSendUrl
                    sendUrl = baseSendUrl
                    deskConnected = true
                    val cfg = parsedObj.optJSONObject("config")
                    val rawName = cfg?.optString("laptop", "")?.ifBlank { null }
                        ?: parsedObj.optString("name", "").ifBlank { null }
                    deskLaptopName = rawName ?: "Laptop 360 Desk"
                    prefs().edit().putString(KEY_SEND_URL, baseSendUrl).apply()
                    if (urlChanged) {
                        isStandaloneMode = false
                        prefs().edit().putBoolean(KEY_STANDALONE, false).apply()
                    }
                    if (!isStandaloneMode) {
                        val armObj = cfg?.optJSONObject("arm") ?: parsedObj.optJSONObject("arm")
                        armObj?.let { applyDeskConfig(it) }
                        handleDeskCommands(parsedObj.optJSONArray("cmds"))
                    }
                    if (!silent) {
                        playTone(ToneGenerator.TONE_PROP_ACK)
                        showToast("✓ Paired with $deskLaptopName")
                        showCalibrationIntroIfNeeded()
                    }
                    startHeartbeatIfNeeded()
                    processNextUploadIfNeeded()
                } else {
                    deskConnected = false
                    if (!silent) showToast("Cannot reach Laptop 360 Desk — check Wi-Fi.")
                }
                updateUIState()
            }
        }, "pb-arm-hello").start()
    }

    private fun handleDeskCommands(cmds: JSONArray?) {
        if (cmds == null || cmds.length() == 0) return
        for (i in 0 until cmds.length()) {
            val cObj = cmds.optJSONObject(i) ?: continue
            when (cObj.optString("cmd", "")) {
                "start" -> {
                    if (phase == ArmPhase.IDLE || phase == ArmPhase.COOLDOWN || phase == ArmPhase.RENDERING) {
                        if (phase == ArmPhase.COOLDOWN) phase = ArmPhase.IDLE
                        beginRecording("desk")
                    }
                }
                "stop" -> {
                    if (phase == ArmPhase.RECORDING) stopRecording("desk")
                }
                "calibrate" -> {
                    if (hasGyro && (phase == ArmPhase.IDLE || phase == ArmPhase.COOLDOWN)) {
                        if (phase == ArmPhase.COOLDOWN) phase = ArmPhase.IDLE
                        startCalibration()
                    }
                }
            }
        }
    }

    private fun applyDeskConfig(arm: JSONObject) {
        val prevFps = armConfig.fps
        armConfig.trigger = arm.optString("trigger", armConfig.trigger)
        armConfig.stopMode = arm.optString("stopMode", armConfig.stopMode)
        armConfig.fixedSec = arm.optDouble("fixedSec", armConfig.fixedSec).coerceIn(3.0, 60.0)
        armConfig.tailSec = arm.optDouble("tailSec", armConfig.tailSec).coerceIn(0.5, 5.0)
        armConfig.maxSec = arm.optDouble("maxSec", armConfig.maxSec).coerceIn(5.0, 60.0)
        armConfig.cooldownSec = arm.optDouble("cooldownSec", armConfig.cooldownSec).coerceIn(2.0, 10.0)
        val newFps = arm.optInt("fps", armConfig.fps)
        armConfig.fps = if (newFps in listOf(30, 60, 120)) newFps else armConfig.fps

        val sig = "${armConfig.trigger}|${armConfig.stopMode}|${armConfig.fixedSec}|${armConfig.fps}"
        if (sig != lastConfigSig) {
            lastConfigSig = sig
            if (armConfig.fps != prevFps && phase == ArmPhase.IDLE) {
                targetFps = armConfig.fps
                openSelectedCamera()
            }
            updateUIState()
        }
    }

    private fun startHeartbeatIfNeeded() {
        stopHeartbeat()
        if (isStandaloneMode || sendUrl.isEmpty()) return
        val r = object : Runnable {
            override fun run() {
                if (isFinishing || isDestroyed || isStandaloneMode || sendUrl.isEmpty()) return
                verifyPairAndFetchConfig(sendUrl, silent = true)
                mainHandler.postDelayed(this, 1500L)
            }
        }
        heartbeatRunnable = r
        mainHandler.postDelayed(r, 1500L)
    }

    private fun stopHeartbeat() {
        heartbeatRunnable?.let { mainHandler.removeCallbacks(it) }
        heartbeatRunnable = null
    }

    private fun processNextUploadIfNeeded() {
        if (isUploadingNow || sendUrl.isEmpty()) {
            updateUIState()
            return
        }
        val next = uploadQueue.removeFirstOrNull()
        if (next == null) {
            updateUIState()
            return
        }
        if (!next.isFile) {
            processNextUploadIfNeeded()
            return
        }
        currentUploadFile = next
        isUploadingNow = true
        activeUploadPct = 0
        updateUIState()

        Thread({
            var ok = false
            var conn: HttpURLConnection? = null
            try {
                conn = LanRoute.open(applicationContext, "$sendUrl/upload?name=${Uri.encode(next.name)}").apply {
                    requestMethod = "POST"
                    connectTimeout = 12000
                    readTimeout = 120000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/octet-stream")
                    setFixedLengthStreamingMode(next.length())
                }
                val total = max(1L, next.length())
                var sent = 0L
                val buf = ByteArray(65536)
                FileInputStream(next).use { fis ->
                    conn.outputStream.use { os ->
                        while (true) {
                            val n = fis.read(buf)
                            if (n <= 0) break
                            os.write(buf, 0, n)
                            sent += n
                            val pct = ((sent * 100L) / total).toInt().coerceIn(0, 100)
                            if (pct != activeUploadPct) {
                                activeUploadPct = pct
                                mainHandler.post { updatePendingUI() }
                            }
                        }
                    }
                }
                ok = conn.responseCode in 200..299
            } catch (_: Exception) {
            } finally {
                try { conn?.disconnect() } catch (_: Exception) { }
            }

            mainHandler.post {
                isUploadingNow = false
                if (ok) {
                    try { next.delete() } catch (_: Exception) { }
                    currentUploadFile = null
                    currentUploadRetries = 0
                    showToast("✓ Clip delivered to Laptop 360 Desk")
                    processNextUploadIfNeeded()
                } else {
                    currentUploadRetries++
                    uploadQueue.addFirst(next)
                    currentUploadFile = null
                    updateUIState()
                    if (currentUploadRetries <= 4) {
                        mainHandler.postDelayed({ processNextUploadIfNeeded() }, 2000L)
                    }
                }
            }
        }, "pb-arm-upload").start()
    }

    // MARK: - Pickers (Overlay PNG & Music Audio)

    private fun handlePickedOverlay(uri: Uri) {
        try {
            val raw = contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) }
            if (raw == null) { showToast("Could not read PNG overlay."); return }
            val safeName = "ov_${System.currentTimeMillis()}.png"
            val dest = File(store.overlaysDirectory(), safeName)
            dest.outputStream().use { raw.compress(Bitmap.CompressFormat.PNG, 100, it) }
            saOverlayFilename = safeName
            saOverlayBitmap = raw
            prefs().edit().putString(KEY_OVERLAY_FILE, safeName).apply()
            studioLook = studioLook.copy(
                overlay = true,
                frameStyle = "custom",
                customFrameAssetId = "",
                updatedAt = System.currentTimeMillis(),
                source = "android"
            )
            SpinCloudSync.saveLocalLook(this, studioLook)
            lastPreviewRenderSig = ""
            if (::studioSheet.isInitialized) studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, isCloudSyncing)
            refreshOverlayPreview()
            updateUIState()
            showToast("✓ Custom PNG Frame active")
        } catch (e: Exception) {
            showToast("Overlay error: ${e.message}")
        }
    }

    private fun handlePickedMusic(uri: Uri) {
        try {
            val name = queryDisplayName(uri) ?: "track_${System.currentTimeMillis()}.mp3"
            val clean = name.replace(Regex("[^A-Za-z0-9._-]"), "_")
            val safeName = "mus_${System.currentTimeMillis()}_$clean"
            val dest = File(store.overlaysDirectory(), safeName)
            contentResolver.openInputStream(uri)?.use { ins ->
                dest.outputStream().use { outs -> ins.copyTo(outs, 65536) }
            } ?: run { showToast("Could not read audio file."); return }
            saMusicFilename = safeName
            saMusicDisplayName = name
            prefs().edit().putString(KEY_MUSIC_FILE, safeName).apply()
            studioLook = studioLook.copy(
                audio = "music",
                musicAssetId = "",
                musicName = name,
                updatedAt = System.currentTimeMillis(),
                source = "android"
            )
            SpinCloudSync.saveLocalLook(this, studioLook)
            if (::studioSheet.isInitialized) studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, isCloudSyncing)
            updateUIState()
            showToast("✓ Music attached: $name")
        } catch (e: Exception) {
            showToast("Music error: ${e.message}")
        }
    }

    private fun queryDisplayName(uri: Uri): String? {
        return try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        } catch (_: Exception) { null }
    }

    // MARK: - UI Construction

    private fun buildUI() {
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addOnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
                if (r - l != or - ol || b - t != ob - ot) {
                    updatePreviewStageLayout()
                }
            }
        }
        rootContainer = root
        setContentView(root)

        previewTex = TextureView(this).apply {
            layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
            surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
                    if (hasCameraPermission()) openSelectedCamera()
                }
                override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {
                    configurePreviewTransform(width, height)
                }
                override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean = true
                override fun onSurfaceTextureUpdated(surface: SurfaceTexture) { }
            }
        }
        root.addView(previewTex)

        // GoPro lens: the camera's live picture (a JPEG about 10 times a second) and a note for "looking for the GoPro / not found".
        // Both sit over the (then empty) tablet-camera preview and under the controls added after this.
        goproBox = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }
        goproView = ImageView(this).apply {
            layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
            scaleType = ImageView.ScaleType.MATRIX      // see applyGoProMatrix
            addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> applyGoProMatrix() }
        }
        goproBox.addView(goproView)
        root.addView(goproBox)
        goproNote = TextView(this).apply {
            layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER).apply {
                leftMargin = px(32); rightMargin = px(32)
            }
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = Gravity.CENTER
            setPadding(px(20), px(14), px(20), px(14))
            background = pillBg("#B3000000", 14)
            visibility = View.GONE
            setOnClickListener { showGoProGuide() }
        }
        root.addView(goproNote)

        // Tap-to-focus gesture on preview
        val detector = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapUp(e: MotionEvent): Boolean {
                handleTapFocus(e.x, e.y)
                return true
            }
        })
        previewTex.setOnTouchListener { _, ev -> detector.onTouchEvent(ev) }

        // Aspect-accurate unobstructed preview stage holding Live FX + Frame + Text overlay
        previewStageBox = FrameLayout(this).apply {
            isClickable = false
            isFocusable = false
            clipToOutline = true
            visibility = View.GONE
        }
        liveFxView = SpinLiveFxPreviewView(this).apply {
            visibility = View.GONE
        }
        previewStageBox.addView(liveFxView, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER))

        overlayPreviewImg = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            alpha = 0.96f
            visibility = View.GONE
        }
        previewStageBox.addView(overlayPreviewImg, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER))
        root.addView(previewStageBox, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.TOP or Gravity.START))

        // Top Bar
        topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg("#AA0D0C10", 16)
            setPadding(px(10), px(8), px(10), px(8))
            addOnLayoutChangeListener { _, _, t, _, b, _, ot, _, ob ->
                if (t != ot || b != ob) updatePreviewStageLayout()
            }
        }
        val topLp = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP).apply {
            topMargin = px(12); leftMargin = px(12); rightMargin = px(12)
        }
        root.addView(topBar, topLp)

        connPill = TextView(this).apply {
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(px(10), px(5), px(10), px(5))
            setOnClickListener { openSettings() }
        }
        topBar.addView(connPill)

        val lensWrap = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = px(6) }
            gravity = Gravity.CENTER
        }
        lensBtns = linkedMapOf()
        for (lc in LensChoice.values()) {
            val b = Button(this).apply {
                text = lc.label
                textSize = 11f
                isAllCaps = false
                setPadding(px(8), px(3), px(8), px(3))
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(30)).apply { rightMargin = px(4) }
                setOnClickListener { switchLens(lc) }
            }
            lensBtns[lc] = b
            lensWrap.addView(b)
        }
        topBar.addView(lensWrap)

        fpsBadge = TextView(this).apply {
            text = "30 fps"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#6CE6A4"))
            background = pillBg("#26FFFFFF", 10)
            setPadding(px(8), px(4), px(8), px(4))
        }
        topBar.addView(fpsBadge)

        aeLockBtn = Button(this).apply {
            text = "AE/AF"
            textSize = 10.5f
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = pillBg("#26FFFFFF", 10)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(30)).apply { leftMargin = px(5) }
            setPadding(px(8), 0, px(8), 0)
            setOnClickListener {
                aeAfLocked = !aeAfLocked
                aeLockBtn.background = pillBg(if (aeAfLocked) "#C93D27" else "#26FFFFFF", 10)
                startPreviewSession(phase == ArmPhase.RECORDING)
                showToast(if (aeAfLocked) "AE/AF Locked" else "Auto Focus/Exposure")
            }
        }
        topBar.addView(aeLockBtn)

        gearBtn = Button(this).apply {
            text = "⚙"
            textSize = 14f
            setTextColor(Color.WHITE)
            background = pillBg("#26FFFFFF", 14)
            layoutParams = LinearLayout.LayoutParams(px(32), px(32)).apply { leftMargin = px(5) }
            setOnClickListener { openSettings() }
        }
        topBar.addView(gearBtn)

        val closeBtn = Button(this).apply {
            text = "✕"
            textSize = 14f
            setTextColor(Color.WHITE)
            background = pillBg("#26FFFFFF", 14)
            layoutParams = LinearLayout.LayoutParams(px(32), px(32)).apply { leftMargin = px(5) }
            setOnClickListener { finish() }
        }
        topBar.addView(closeBtn)

        // Center Status / Calibration / Render Card
        centerOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = pillBg("#D9121018", 20, "#33FFFFFF")
            setPadding(px(22), px(18), px(22), px(18))
            visibility = View.GONE
        }
        centerIconLabel = TextView(this).apply { textSize = 30f; gravity = Gravity.CENTER }
        centerTitleLabel = TextView(this).apply {
            textSize = 19f; setTypeface(null, Typeface.BOLD); setTextColor(Color.WHITE); gravity = Gravity.CENTER
        }
        centerSubLabel = TextView(this).apply {
            textSize = 13f; setTextColor(Color.parseColor("#C7C2CC")); gravity = Gravity.CENTER
            setPadding(0, px(4), 0, px(10))
        }
        centerProg = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            layoutParams = LinearLayout.LayoutParams(px(220), LinearLayout.LayoutParams.WRAP_CONTENT)
        }
        centerCancelBtn = Button(this).apply {
            text = "Cancel"
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = pillBg("#33FFFFFF", 10)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(36)).apply { topMargin = px(10) }
            setOnClickListener {
                if (phase == ArmPhase.CALIBRATING) { phase = ArmPhase.IDLE; updateUIState() }
            }
        }
        centerOverlay.addView(centerIconLabel)
        centerOverlay.addView(centerTitleLabel)
        centerOverlay.addView(centerSubLabel)
        centerOverlay.addView(centerProg)
        centerOverlay.addView(centerCancelBtn)
        root.addView(centerOverlay, FrameLayout.LayoutParams(px(310), FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER))

        // Toast label
        toastLabel = TextView(this).apply {
            textSize = 12.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = pillBg("#CC16141C", 14)
            setPadding(px(14), px(7), px(14), px(7))
            visibility = View.GONE
        }
        root.addView(toastLabel, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply {
            topMargin = px(68)
        })

        // Bottom HUD
        bottomBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#CC0D0C10", 18)
            setPadding(px(12), px(10), px(12), px(12))
            addOnLayoutChangeListener { _, _, t, _, b, _, ot, _, ob ->
                if (t != ot || b != ob) updatePreviewStageLayout()
            }
        }
        val botLp = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply {
            bottomMargin = px(12); leftMargin = px(12); rightMargin = px(12)
        }
        root.addView(bottomBar, botLp)

        pendingBtn = Button(this).apply {
            textSize = 12f
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = pillBg("#99C96827", 10)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(34)).apply { bottomMargin = px(6) }
            visibility = View.GONE
            setOnClickListener { currentUploadRetries = 0; processNextUploadIfNeeded() }
        }
        bottomBar.addView(pendingBtn)

        readyShareBtn = hudBtn("✓ Video ready — Show QR", "#1C7A45") {
            val share = readyShare
            if (share != null && phase != ArmPhase.RECORDING && phase != ArmPhase.CALIBRATING && phase != ArmPhase.RENDERING) {
                readyShare = null
                updateReadyShareCard()
                openQuickShare(share)
            }
        }
        readyShareBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(42)).apply { bottomMargin = px(6) }
        readyShareBtn.visibility = View.GONE
        bottomBar.addView(readyShareBtn)

        bgRenderPill = TextView(this).apply {
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            background = pillBg("#B32B3A67", 10, "#4D5FA8FF")
            setPadding(px(10), px(5), px(10), px(5))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
            visibility = View.GONE
        }
        bottomBar.addView(bgRenderPill)

        lookQuickRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        lookQuickBtn = Button(this).apply {
            textSize = 12f
            isAllCaps = false
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            setTextColor(Color.WHITE)
            background = pillBg("#29FFFFFF", 10)
            layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply { rightMargin = px(6) }
            setOnClickListener { openStudioSheet() }
        }
        previewHudBtn = Button(this).apply {
            text = "👁"
            textSize = 14f
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = pillBg("#B32B3A67", 10, "#4DFFFFFF")
            contentDescription = "Full-Screen Clean Preview"
            layoutParams = LinearLayout.LayoutParams(px(44), px(36))
            setOnClickListener { enterCleanPreview(returnToStudio = false) }
        }
        goproRotateBtn = Button(this).apply {
            textSize = 12f
            isAllCaps = false
            maxLines = 1
            setTextColor(Color.WHITE)
            background = pillBg("#B32B3A67", 10, "#4DFFFFFF")
            contentDescription = "Rotate the GoPro picture and video"
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(36)).apply { rightMargin = px(6) }
            setPadding(px(12), 0, px(12), 0)
            visibility = View.GONE
            setOnClickListener { cycleGoProRotate() }
        }
        lookQuickRow.addView(lookQuickBtn)
        lookQuickRow.addView(goproRotateBtn)
        lookQuickRow.addView(previewHudBtn)
        bottomBar.addView(lookQuickRow)

        stateBanner = TextView(this).apply {
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, px(6))
        }
        bottomBar.addView(stateBanner)

        meterTrack = FrameLayout(this).apply {
            background = pillBg("#29FFFFFF", 5)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(10))
        }
        meterFill = View(this).apply {
            background = pillBg("#5AC8FA", 5)
            layoutParams = FrameLayout.LayoutParams(px(4), FrameLayout.LayoutParams.MATCH_PARENT)
        }
        meterThreshMark = View(this).apply {
            setBackgroundColor(Color.parseColor("#FFD60A"))
            layoutParams = FrameLayout.LayoutParams(px(3), FrameLayout.LayoutParams.MATCH_PARENT)
        }
        meterTrack.addView(meterFill)
        meterTrack.addView(meterThreshMark)
        bottomBar.addView(meterTrack)

        meterValueLabel = TextView(this).apply {
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#B8B4BE"))
            gravity = Gravity.CENTER
            setPadding(0, px(4), 0, px(8))
        }
        bottomBar.addView(meterValueLabel)

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        calBtn = hudBtn("🎯 Calibrate", "#29FFFFFF") { startCalibration() }
        recBtn = hudBtn("● Record", "#C93D27") {
            when (phase) {
                // RENDERING falls through to beginRecording: the render moves to the background.
                ArmPhase.RECORDING -> stopRecording("manual")
                else -> {
                    if (phase == ArmPhase.COOLDOWN) phase = ArmPhase.IDLE
                    beginRecording("manual")
                }
            }
        }
        lockBtn = hudBtn("🔒 Lock", "#29FFFFFF") {
            isScreenLocked = true
            lockOverlay.visibility = View.VISIBLE
            val autoArmed = isThresholdCalibrated && armConfig.trigger == "arm"
            lockStatusLabel.text = if (phase == ArmPhase.RECORDING) centerTitleLabel.text else if (autoArmed) "● ARMED (MOTION)" else "READY (MANUAL)"
        }
        pairBtn = hudBtn("📱 Station", "#29FFFFFF") {
            if (isStandaloneMode) openStationModal()
            else promptPairMethod()
        }
        for (b in listOf(calBtn, recBtn, lockBtn, pairBtn)) {
            b.layoutParams = LinearLayout.LayoutParams(0, px(42), 1f).apply { leftMargin = px(3); rightMargin = px(3) }
            btnRow.addView(b)
        }
        bottomBar.addView(btnRow)

        buildStudioSheet(root)
        buildCleanPreviewOverlay(root)
        buildSettingsOverlay(root)
        buildStationOverlay(root)
        buildCalibrationIntroOverlay(root)
        buildLockOverlay(root)
    }

    private fun buildCleanPreviewOverlay(root: FrameLayout) {
        cleanPreviewOverlay = FrameLayout(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            visibility = View.GONE
            setOnClickListener { exitCleanPreview() }
        }
        val cleanPill = TextView(this).apply {
            text = "👁 Clean Preview  ·  Tap anywhere to return"
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = pillBg("#C8141219", 16, "#55FFFFFF")
            setPadding(px(14), px(7), px(14), px(7))
        }
        cleanPreviewOverlay.addView(
            cleanPill,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.CENTER_HORIZONTAL
            ).apply {
                topMargin = px(10)
            }
        )
        root.addView(cleanPreviewOverlay, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    }

    private fun buildStudioSheet(root: FrameLayout) {
        studioSheet = SpinStudioSheet(this, object : SpinStudioSheet.Callbacks {
            override fun onLookChanged(look: SpinStudioLook) {
                studioLook = look
                SpinCloudSync.saveLocalLook(this@SpinArmActivity, studioLook)
                lastPreviewRenderSig = ""
                updateUIState()
            }
            override fun onRequestPickPng() {
                overlayPickerLauncher.launch("image/*")
            }
            override fun onRequestClearPng() {
                saOverlayFilename = ""
                saOverlayBitmap = null
                prefs().edit().remove(KEY_OVERLAY_FILE).apply()
                studioLook = studioLook.copy(
                    customFrameAssetId = "",
                    frameStyle = if (studioLook.frameStyle == "custom") "none" else studioLook.frameStyle,
                    overlay = if (studioLook.frameStyle == "custom") false else studioLook.overlay,
                    updatedAt = System.currentTimeMillis(),
                    source = "android"
                )
                SpinCloudSync.saveLocalLook(this@SpinArmActivity, studioLook)
                lastPreviewRenderSig = ""
                studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, isCloudSyncing)
                updateUIState()
            }
            override fun onRequestPickMusic() {
                musicPickerLauncher.launch("audio/*")
            }
            override fun onRequestClearMusic() {
                saMusicFilename = ""
                saMusicDisplayName = ""
                prefs().edit().remove(KEY_MUSIC_FILE).apply()
                studioLook = studioLook.copy(
                    musicAssetId = "",
                    musicName = "",
                    updatedAt = System.currentTimeMillis(),
                    source = "android"
                )
                SpinCloudSync.saveLocalLook(this@SpinArmActivity, studioLook)
                studioSheet.refreshState(studioLook, savedPresets, syncStatusLabel, isCloudSyncing)
                updateUIState()
            }
            override fun onRequestPickEndClip(intro: Boolean) {
                (if (intro) introPickerLauncher else outroPickerLauncher).launch("video/*")
            }
            override fun onRequestClearEndClip(intro: Boolean) = removeEndClip(intro)
            override fun endClipLabel(intro: Boolean): String = endClipDisplayLabel(intro)
            override fun onRequestCloudSync() {
                pullCloudTemplates(silent = false, forceApply = false)
            }
            override fun onRequestSavePreset(name: String) {
                saveCurrentAsPresetAndSync(name)
            }
            override fun onRequestDeletePreset(preset: SpinSavedPreset) {
                deleteSavedPresetAndSync(preset)
            }
            override fun onRequestCleanPreview() {
                enterCleanPreview(returnToStudio = true)
            }
            override fun onClose() {
                closeStudioSheet()
            }
            override fun resolveActiveMusicFile(): File? = this@SpinArmActivity.resolveActiveMusicFile()
            override fun activeCustomOverlayLabel(): String {
                return if (resolveActiveOverlayBitmap() != null) "Custom PNG ✓ (Change)" else "Pick Custom PNG Overlay"
            }
            override fun activeMusicLabel(): String = activeMusicDisplayLabel()
        })
        // One number for both: a length chosen in Studio also moves the time button (in Follow there is no button to move)
        studioSheet.onLengthPicked = { sec ->
            if (saStopMode == "fixed" && sec > 0 && sec != saFixedSec.toInt()) {
                setStandaloneStop("fixed", sec.toDouble())
                showToast("Recording time is now ${sec}s too.")
            }
        }
        studioSheet.onSheetLayoutChanged = { mainHandler.post { updatePreviewStageLayout() } }
        root.addView(studioSheet, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    }

    private fun hudBtn(label: String, bgHex: String, onClick: () -> Unit): Button = Button(this).apply {
        text = label
        textSize = 12f
        isAllCaps = false
        setTypeface(null, Typeface.BOLD)
        setTextColor(Color.WHITE)
        background = pillBg(bgHex, 12)
        setPadding(px(4), 0, px(4), 0)
        setOnClickListener { onClick() }
    }

    private fun buildSettingsOverlay(root: FrameLayout) {
        settingsOverlay = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#B3000000"))
            visibility = View.GONE
            setOnClickListener { closeSettings() }
        }
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#18161E", 20, "#24FFFFFF")
            setPadding(px(16), px(14), px(16), px(14))
            setOnClickListener { /* absorb backdrop tap */ }
        }
        val hdr = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val hTitle = TextView(this).apply {
            text = "Arm & Hardware Settings"
            textSize = 17f; setTypeface(null, Typeface.BOLD); setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val hDone = Button(this).apply {
            text = "Done"
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = pillBg("#C93D27", 10)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(34))
            setOnClickListener { closeSettings() }
        }
        hdr.addView(hTitle); hdr.addView(hDone)
        card.addView(hdr)

        val scroll = ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f).apply { topMargin = px(10) }
        }
        val body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(body)
        card.addView(scroll)

        // Mode Switcher
        val modeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        modeSaBtn = hudBtn("Standalone 360", "#C93D27") { setMode(true) }
        modeDeskBtn = hudBtn("Laptop Desk", "#26FFFFFF") { setMode(false) }
        modeSaBtn.layoutParams = LinearLayout.LayoutParams(0, px(38), 1f).apply { rightMargin = px(4) }
        modeDeskBtn.layoutParams = LinearLayout.LayoutParams(0, px(38), 1f).apply { leftMargin = px(4) }
        modeRow.addView(modeSaBtn); modeRow.addView(modeDeskBtn)
        body.addView(modeRow)

        body.addView(buildOnlineSettings())

        // Standalone Hardware Section (Creative controls live in the translucent 360 Studio Sheet)
        standaloneSettingsBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, px(10), 0, 0)
        }
        val openStudioShortcut = hudBtn("✨ Open 360 Studio (Presets, Motion, FX, Text, Music)", "#2B3A67") {
            closeSettings()
            openStudioSheet()
        }
        openStudioShortcut.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(42)).apply { bottomMargin = px(10) }
        standaloneSettingsBox.addView(openStudioShortcut)

        // Trigger row
        val trigRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        trigAutoBtn = hudBtn("Auto Spin", "#C93D27") {
            if (!hasGyro) { showToast("No gyro sensor on this phone"); return@hudBtn }
            if (!isThresholdCalibrated) {
                AlertDialog.Builder(this)
                    .setTitle("Calibrate 360 Arm First")
                    .setMessage("Auto-Spin needs your 360 arm's rotation speed so normal bumps won't trigger recording.\n\nClamp your phone on the 360 arm and run the 5-second calibration, or enable it now with the default 25°/s threshold.")
                    .setPositiveButton("🎯 Calibrate Now") { _, _ -> startCalibration() }
                    .setNeutralButton("Use 25°/s Default") { _, _ ->
                        isThresholdCalibrated = true
                        hasSeenCalibrationIntro = true
                        saTrigger = "arm"; armConfig.trigger = "arm"
                        prefs().edit()
                            .putFloat(KEY_START_THRESH, startThresholdDps.toFloat())
                            .putFloat(KEY_STOP_THRESH, stopThresholdDps.toFloat())
                            .putBoolean(KEY_THRESH_CALIBRATED, true)
                            .putBoolean(KEY_CAL_INTRO_SEEN, true)
                            .putString(KEY_TRIGGER, "arm")
                            .apply()
                        syncSettingsUI(); updateUIState()
                    }
                    .setNegativeButton("Cancel", null)
                    .show()
                return@hudBtn
            }
            saTrigger = "arm"; armConfig.trigger = "arm"
            prefs().edit().putString(KEY_TRIGGER, "arm").apply(); syncSettingsUI(); updateUIState()
        }
        trigManualBtn = hudBtn("Manual", "#26FFFFFF") {
            saTrigger = "manual"; armConfig.trigger = "manual"
            prefs().edit().putString(KEY_TRIGGER, "manual").apply(); syncSettingsUI(); updateUIState()
        }
        trigAutoBtn.layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply { rightMargin = px(4) }
        trigManualBtn.layoutParams = LinearLayout.LayoutParams(0, px(36), 1f)
        trigRow.addView(trigAutoBtn); trigRow.addView(trigManualBtn)
        standaloneSettingsBox.addView(trigRow)

        // Stop mode row
        val stopRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        stopFollowBtn = hudBtn("Follow", "#C93D27") { setStandaloneStop("follow", 8.0) }
        stop8Btn = hudBtn("8s", "#26FFFFFF") { setStandaloneStop("fixed", 8.0) }
        stop12Btn = hudBtn("12s", "#26FFFFFF") { setStandaloneStop("fixed", 12.0) }
        stop15Btn = hudBtn("15s", "#26FFFFFF") { setStandaloneStop("fixed", 15.0) }
        for (b in listOf(stopFollowBtn, stop8Btn, stop12Btn, stop15Btn)) {
            b.layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply { rightMargin = px(4) }
            stopRow.addView(b)
        }
        standaloneSettingsBox.addView(stopRow)
        val stopRow2 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        stop20Btn = hudBtn("20s", "#26FFFFFF") { setStandaloneStop("fixed", 20.0) }
        stop25Btn = hudBtn("25s", "#26FFFFFF") { setStandaloneStop("fixed", 25.0) }
        stop30Btn = hudBtn("30s", "#26FFFFFF") { setStandaloneStop("fixed", 30.0) }
        stop45Btn = hudBtn("45s", "#26FFFFFF") { setStandaloneStop("fixed", 45.0) }
        for (b in listOf(stop20Btn, stop25Btn, stop30Btn, stop45Btn)) {
            b.layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply { rightMargin = px(4) }
            stopRow2.addView(b)
        }
        standaloneSettingsBox.addView(stopRow2)

        // Says what the button does, or how long the arm has to turn in Follow
        lengthNote = TextView(this).apply {
            textSize = 11.5f
            setTextColor(Color.parseColor("#8CE2A8"))
            setPadding(0, 0, 0, px(6))
        }
        standaloneSettingsBox.addView(lengthNote)

        // Follow mode only: how long to keep recording once the arm stops
        tailLabel = TextView(this).apply {
            text = "After the arm stops, keep recording (Quick: guests can follow each other 2 s apart)"
            textSize = 11.5f
            setTextColor(Color.parseColor("#D1D1D1"))
            setPadding(0, 0, 0, px(4))
        }
        standaloneSettingsBox.addView(tailLabel)
        tailRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        tailNormalBtn = hudBtn("Normal 1.5s", "#C93D27") { setStandaloneTail(1.5) }
        tailQuickBtn = hudBtn("Quick 0.5s", "#26FFFFFF") { setStandaloneTail(0.5) }
        for (b in listOf(tailNormalBtn, tailQuickBtn)) {
            b.layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply { rightMargin = px(4) }
            tailRow.addView(b)
        }
        standaloneSettingsBox.addView(tailRow)

        // FPS row
        val fpsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(8) }
        }
        fps60Btn = hudBtn("60 FPS", "#C93D27") { setTargetFps(60) }
        fps120Btn = hudBtn("120 FPS", "#26FFFFFF") { setTargetFps(120) }
        fps60Btn.layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply { rightMargin = px(4) }
        fps120Btn.layoutParams = LinearLayout.LayoutParams(0, px(36), 1f)
        fpsRow.addView(fps60Btn); fpsRow.addView(fps120Btn)
        standaloneSettingsBox.addView(fpsRow)

        skipShareSwitch = Switch(this).apply {
            text = "Skip Quick Share popup (send straight to Sharing Station)"
            setTextColor(Color.WHITE)
            isChecked = skipQuickSharePopup
            setOnCheckedChangeListener { _, checked ->
                skipQuickSharePopup = checked
                prefs().edit().putBoolean(KEY_SKIP_SHARE, checked).apply()
            }
        }
        standaloneSettingsBox.addView(skipShareSwitch)
        body.addView(standaloneSettingsBox)

        // Desk Section
        deskSettingsBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, px(10), 0, 0)
        }
        deskSummaryLabel = TextView(this).apply { textSize = 12.5f; setTextColor(Color.parseColor("#C7C2CC")) }
        val pairBtns = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(8) }
        }
        val scanB = hudBtn("📷 Scan Desk QR", "#C93D27") { closeSettings(); launchQrScanner() }
        val typeB = hudBtn("Type URL", "#26FFFFFF") { promptManualUrl() }
        scanB.layoutParams = LinearLayout.LayoutParams(0, px(40), 1f).apply { rightMargin = px(6) }
        typeB.layoutParams = LinearLayout.LayoutParams(0, px(40), 1f)
        pairBtns.addView(scanB); pairBtns.addView(typeB)

        settingsPendingBtn = hudBtn("Retry Pending Uploads", "#99C96827") { currentUploadRetries = 0; processNextUploadIfNeeded() }
        settingsPendingBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(38)).apply { topMargin = px(8) }
        deskSettingsBox.addView(deskSummaryLabel); deskSettingsBox.addView(pairBtns); deskSettingsBox.addView(settingsPendingBtn)
        body.addView(deskSettingsBox)

        // Shared Gyro Sensitivity + Save Gallery
        threshReadoutLabel = TextView(this).apply {
            text = if (isThresholdCalibrated) "Trigger threshold: ${startThresholdDps.roundToInt()}°/s" else "Trigger threshold: Not set (calibrate or drag slider)"
            setTextColor(Color.WHITE)
            setPadding(0, px(12), 0, px(4))
        }
        threshSeek = SeekBar(this).apply {
            max = 90
            progress = (startThresholdDps.roundToInt() - 10).coerceIn(0, 90)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, p: Int, fromUser: Boolean) {
                    if (!fromUser) return
                    startThresholdDps = (p + 10).toDouble()
                    stopThresholdDps = max(5.0, startThresholdDps * 0.45)
                    isThresholdCalibrated = true
                    hasSeenCalibrationIntro = true
                    threshReadoutLabel.text = "Trigger threshold: ${startThresholdDps.roundToInt()}°/s"
                    prefs().edit()
                        .putFloat(KEY_START_THRESH, startThresholdDps.toFloat())
                        .putFloat(KEY_STOP_THRESH, stopThresholdDps.toFloat())
                        .putBoolean(KEY_THRESH_CALIBRATED, true)
                        .putBoolean(KEY_CAL_INTRO_SEEN, true)
                        .apply()
                    updateUIState()
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {}
            })
        }
        liveGyroLabel = TextView(this).apply { textSize = 11.5f; setTextColor(Color.parseColor("#A49FA9")) }
        val calInSettingsBtn = hudBtn("🎯 Run Calibration Wizard", "#1E3B52") { startCalibration() }
        calInSettingsBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(40)).apply { topMargin = px(8); bottomMargin = px(8) }
        saveGallerySwitch = Switch(this).apply {
            text = "Save rendered clips to Phone Gallery"
            setTextColor(Color.WHITE)
            isChecked = saveToGallery
            setOnCheckedChangeListener { _, c ->
                saveToGallery = c
                prefs().edit().putBoolean(KEY_SAVE_GALLERY, c).apply()
            }
        }
        body.addView(threshReadoutLabel); body.addView(threshSeek); body.addView(liveGyroLabel); body.addView(calInSettingsBtn); body.addView(saveGallerySwitch)

        // Guest QR: one per video (default) or one for the whole event (the event page with every video of this event).
        val qrEventSwitch = Switch(this).apply {
            text = "Guest QR: one for the whole event"
            setTextColor(Color.WHITE)
            isChecked = store.spinQrWholeEvent
            setOnCheckedChangeListener { _, c ->
                store.spinQrWholeEvent = c
                showToast(if (c) "✓ One QR for the whole event" else "✓ One QR per video")
            }
        }
        val qrEventNote = TextView(this).apply {
            text = "Off: each guest scans their own video. On: one QR opens every video of this event (everyone sees every video), handy for the client."
            textSize = 11.5f
            setTextColor(Color.parseColor("#A49FA9"))
            setPadding(0, px(2), 0, px(6))
        }
        body.addView(qrEventSwitch); body.addView(qrEventNote)

        // All saved videos of an event in one list: Select all, then Share or Save all to the Gallery.
        val eventVideosBtn = hudBtn("📁 Event videos: share or save a whole event", "#1F5238") { SpinEventVideosActivity.open(this) }
        eventVideosBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(44)).apply { topMargin = px(10) }
        body.addView(eventVideosBtn)

        val diagBtn = hudBtn("🩺 Diagnostics: check and send a report", "#1E3B52") { openDiagnostics() }
        diagBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(44)).apply { topMargin = px(8) }
        body.addView(diagBtn)

        // In-App Update Card (Check & Install directly without uninstalling)
        val curVer = AppUpdater.installedVersion(this)
        val updateCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#1AFFFFFF", 14, "#2EFFFFFF")
            setPadding(px(12), px(10), px(12), px(10))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                topMargin = px(12)
            }
        }
        val updTitle = TextView(this).apply {
            val name = if (packageName == "com.photobooth4u.spinarm") "360 Arm Cam" else "photobooth4u"
            text = "App Update · $name v$curVer"
            textSize = 13f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }
        updateStatusLabel = TextView(this).apply {
            text = "Updates install right over this app (keeps activation, presets & clips)."
            textSize = 11.5f
            setTextColor(Color.parseColor("#B8B4BE"))
            setPadding(0, px(3), 0, px(8))
        }
        val updRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        }
        checkUpdateBtn = hudBtn("🔄 Check for Update", "#26FFFFFF") { checkAppUpdate(manual = true) }.apply {
            layoutParams = LinearLayout.LayoutParams(0, px(38), 1f)
        }
        installUpdateBtn = hudBtn("⬇ Install Update", "#1F8E4D") {
            val info = pendingUpdateInfo
            if (info != null) {
                appUpdater.start(info.first, info.second)
            } else {
                checkAppUpdate(manual = true)
            }
        }.apply {
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(0, px(38), 1.15f).apply { leftMargin = px(6) }
        }
        updRow.addView(checkUpdateBtn)
        updRow.addView(installUpdateBtn)
        updateCard.addView(updTitle)
        updateCard.addView(updateStatusLabel)
        updateCard.addView(updRow)
        body.addView(updateCard)

        val cardW = min(px(390), max(px(280), resources.displayMetrics.widthPixels - px(24)))
        val cardH = min(px(560), max(px(260), resources.displayMetrics.heightPixels - px(24)))
        val cardLp = FrameLayout.LayoutParams(cardW, cardH, Gravity.CENTER)
        settingsOverlay.addView(card, cardLp)
        root.addView(settingsOverlay)
    }

    private fun buildStationOverlay(root: FrameLayout) {
        stationOverlay = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#CC000000"))
            visibility = View.GONE
            setOnClickListener { stationOverlay.visibility = View.GONE }
        }
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = pillBg("#18161E", 20, "#24FFFFFF")
            setPadding(px(20), px(20), px(20), px(18))
            setOnClickListener { }
        }
        val title = TextView(this).apply {
            text = "Sharing Station"; textSize = 19f; setTypeface(null, Typeface.BOLD); setTextColor(Color.WHITE)
        }
        val sub = TextView(this).apply {
            text = "Open on any iPad, tablet or laptop on the same Wi-Fi to auto-show finished 360 clips with QR, WhatsApp & Email."
            textSize = 12.5f; setTextColor(Color.parseColor("#B8B4BE")); gravity = Gravity.CENTER
            setPadding(0, px(4), 0, px(12))
        }
        // The white box hugs the QR and sits in the middle (it used to stretch to the card's width with the QR stuck at its left).
        val stCardW = min(px(340), max(px(260), resources.displayMetrics.widthPixels - px(24)))
        val qrSide = min(px(210), stCardW - px(40) - px(20))   // card padding 20+20, box padding 10+10
        val qrWrap = FrameLayout(this).apply {
            background = pillBg("#FFFFFF", 14); setPadding(px(10), px(10), px(10), px(10))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.CENTER_HORIZONTAL }
        }
        stationQrImg = ImageView(this).apply {
            layoutParams = FrameLayout.LayoutParams(qrSide, qrSide, Gravity.CENTER)
            scaleType = ImageView.ScaleType.FIT_CENTER
        }
        qrWrap.addView(stationQrImg)
        stationEmptyLabel = TextView(this).apply {
            text = "No QR yet\n\nJoin a Wi-Fi or turn on the hotspot, then open this again."
            textSize = 13f; setTypeface(null, Typeface.BOLD); setTextColor(Color.parseColor("#404040")); gravity = Gravity.CENTER
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(qrSide, qrSide, Gravity.CENTER)
        }
        qrWrap.addView(stationEmptyLabel)
        stationUrlLabel = TextView(this).apply {
            textSize = 11.5f; typeface = Typeface.MONOSPACE; setTextColor(Color.WHITE); gravity = Gravity.CENTER
            setPadding(0, px(10), 0, px(10))
        }
        val copyBtn = hudBtn("📋 Copy URL", "#C93D27") {
            val url = store.stationUrl()
            if (url.isNotEmpty()) {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Station", url))
                showToast("✓ Sharing Station URL copied!")
            } else {
                showToast("Join this device to a Wi-Fi network first, then copy the address.")
            }
        }
        val closeBtn = hudBtn("Close", "#26FFFFFF") { stationOverlay.visibility = View.GONE }
        // Guest Wi-Fi: the Sharing Station shows it as a "1 Join Wi-Fi" QR next to each video QR (offline booths).
        stationWifiBtn = hudBtn("📶 Add guest Wi-Fi QR", "#1F5238") { promptGuestWifi() }
        stationWifiBtn.isSingleLine = true
        stationWifiBtn.ellipsize = android.text.TextUtils.TruncateAt.END
        refreshStationWifiButton()
        copyBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(42)).apply { bottomMargin = px(8) }
        stationWifiBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(42)).apply { bottomMargin = px(8) }
        closeBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(40))
        card.addView(title); card.addView(sub); card.addView(qrWrap); card.addView(stationUrlLabel); card.addView(copyBtn); card.addView(stationWifiBtn); card.addView(closeBtn)
        stationOverlay.addView(card, FrameLayout.LayoutParams(stCardW, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        root.addView(stationOverlay)
    }

    private fun buildCalibrationIntroOverlay(root: FrameLayout) {
        calIntroOverlay = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#B8000000"))
            visibility = View.GONE
            setOnClickListener { /* keep modal deliberate */ }
        }
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = pillBg("#1C1A1E", 20, "#3A3540")
            setPadding(px(20), px(20), px(20), px(18))
            setOnClickListener { }
        }
        val icon = TextView(this).apply {
            text = "🎯"
            textSize = 34f
            gravity = Gravity.CENTER
        }
        val title = TextView(this).apply {
            text = "Calibrate Your 360 Arm"
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#F5F1EA"))
            gravity = Gravity.CENTER
            setPadding(0, px(6), 0, px(8))
        }
        val body = TextView(this).apply {
            text = "Auto-Spin is OFF right now so moving your phone won't accidentally start recording.\n\n" +
                "Run a 5-second calibration once your phone is clamped on the 360 arm:\n" +
                "• Step 1 (Hold Still): checks resting vibration so bumps won't trigger it.\n" +
                "• Step 2 (Spin Arm): measures your arm's speed and sets the trigger threshold automatically.\n\n" +
                "Or start in Manual Mode now and tap 🎯 Calibrate anytime later."
            textSize = 13.5f
            setTextColor(Color.parseColor("#D4CEC8"))
            setLineSpacing(px(2).toFloat(), 1.15f)
            setPadding(0, 0, 0, px(16))
        }
        val startCalBtn = hudBtn("🎯 Start Calibration", "#C93D27") {
            hasSeenCalibrationIntro = true
            prefs().edit().putBoolean(KEY_CAL_INTRO_SEEN, true).apply()
            calIntroOverlay.visibility = View.GONE
            startCalibration()
        }
        startCalBtn.textSize = 14.5f
        startCalBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(46)).apply { bottomMargin = px(8) }

        val manualBtn = hudBtn("Start in Manual Mode", "#26FFFFFF") {
            hasSeenCalibrationIntro = true
            prefs().edit().putBoolean(KEY_CAL_INTRO_SEEN, true).apply()
            calIntroOverlay.visibility = View.GONE
            updateUIState()
            showToast("Manual Mode ready — tap ● Record or 🎯 Calibrate anytime.")
        }
        manualBtn.textSize = 13.5f
        manualBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(42))

        card.addView(icon)
        card.addView(title)
        card.addView(body)
        card.addView(startCalBtn)
        card.addView(manualBtn)

        val cardW = min(px(360), max(px(270), resources.displayMetrics.widthPixels - px(28)))
        val scroll = ScrollView(this).apply {
            isFillViewport = false
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            addView(card, FrameLayout.LayoutParams(cardW, FrameLayout.LayoutParams.WRAP_CONTENT))
        }
        val scrollLp = FrameLayout.LayoutParams(cardW, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER).apply {
            topMargin = px(16)
            bottomMargin = px(16)
        }
        calIntroOverlay.addView(scroll, scrollLp)
        root.addView(calIntroOverlay)
    }

    private fun showCalibrationIntroIfNeeded() {
        if (!hasGyro || hasSeenCalibrationIntro || isThresholdCalibrated) return
        if (!isStandaloneMode && sendUrl.isEmpty()) return
        if (phase != ArmPhase.IDLE || isSettingsOpen || isStudioSheetOpen || stationOverlay.visibility == View.VISIBLE) return
        calIntroOverlay.visibility = View.VISIBLE
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        when {
            isScreenLocked -> showToast("Long-press the lock screen to unlock.")
            phase == ArmPhase.RECORDING -> showToast("Tap ■ Stop before closing.")
            calIntroOverlay.visibility == View.VISIBLE -> {
                hasSeenCalibrationIntro = true
                prefs().edit().putBoolean(KEY_CAL_INTRO_SEEN, true).apply()
                calIntroOverlay.visibility = View.GONE
                updateUIState()
            }
            isCleanPreview -> exitCleanPreview()
            isStudioSheetOpen -> closeStudioSheet()
            isSettingsOpen -> closeSettings()
            stationOverlay.visibility == View.VISIBLE -> stationOverlay.visibility = View.GONE
            else -> super.onBackPressed()
        }
    }

    private fun buildLockOverlay(root: FrameLayout) {
        lockOverlay = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#F008070B"))
            visibility = View.GONE
        }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
        lockStatusLabel = TextView(this).apply { text = "● ARMED"; textSize = 24f; setTypeface(null, Typeface.BOLD); setTextColor(Color.WHITE) }
        val hint = TextView(this).apply {
            text = "Touch Shield active — Press & hold for 1.5s to unlock"
            textSize = 13f; setTextColor(Color.parseColor("#A49FA9")); setPadding(0, px(8), 0, 0)
        }
        col.addView(lockStatusLabel); col.addView(hint)
        lockOverlay.addView(col, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        lockOverlay.setOnLongClickListener {
            playTone(ToneGenerator.TONE_PROP_ACK)
            isScreenLocked = false
            lockOverlay.visibility = View.GONE
            showToast("Screen unlocked")
            true
        }
        root.addView(lockOverlay)
    }

    // MARK: - UI Actions & Updates

    private fun setMode(standalone: Boolean) {
        if (standalone && !PBLocal.spinContext.standaloneAllowed) {
            showToast("Standalone 360 is off by default — enable 360 on this code in Admin.")
            isStandaloneMode = false
            syncSettingsUI()
            updateUIState()
            return
        }
        isStandaloneMode = standalone
        prefs().edit().putBoolean(KEY_STANDALONE, standalone).apply()
        if (standalone) {
            stopHeartbeat()
            armConfig.trigger = saTrigger
            armConfig.stopMode = saStopMode
            armConfig.fixedSec = saFixedSec
            armConfig.tailSec = saTailSec
        } else {
            startHeartbeatIfNeeded()
        }
        refreshOverlayPreview()
        syncSettingsUI()
        updateUIState()
    }

    private fun setStandaloneStop(mode: String, fixed: Double) {
        saStopMode = mode; saFixedSec = fixed
        armConfig.stopMode = mode; armConfig.fixedSec = fixed
        prefs().edit().putString(KEY_STOP_MODE, mode).putFloat(KEY_FIXED_SEC, fixed.toFloat()).apply()
        syncSettingsUI(); updateUIState()
    }

    private fun setStandaloneTail(sec: Double) {
        saTailSec = sec
        armConfig.tailSec = sec
        prefs().edit().putFloat(KEY_TAIL_SEC, sec.toFloat()).apply()
        syncSettingsUI(); updateUIState()
    }

    private fun setTargetFps(fps: Int) {
        targetFps = fps
        prefs().edit().putInt(KEY_FPS, fps).apply()
        syncSettingsUI()
        openSelectedCamera()
    }

    private fun switchLens(lc: LensChoice) {
        if (phase == ArmPhase.RECORDING) { showToast("Stop recording first."); return }
        if (goproBusy) { showToast("Wait: the GoPro clip is still being copied."); return }
        if (lc == LensChoice.ULTRAWIDE && ultrawideId == null) return
        if (lc == LensChoice.WIDE && wideId == null) return
        if (lc == LensChoice.FRONT && frontId == null) return
        lensChoice = lc
        prefs().edit().putString(KEY_LENS, lc.id).apply()
        updateUIState()
        openSelectedCamera()
        if (lc == LensChoice.GOPRO && !prefs().getBoolean(KEY_GOPRO_GUIDE_SEEN, false)) showGoProGuide()   // first time: how to set it up
    }

    private fun handleTapFocus(x: Float, y: Float) {
        val sess = captureSession ?: return
        val dev = cameraDevice ?: return
        val pvSurf = activePreviewSurface ?: return
        if (phase == ArmPhase.RECORDING && activeIsHighSpeed) return
        if (previewTex.width <= 0 || previewTex.height <= 0) return
        val nx = (x / previewTex.width).coerceIn(0f, 1f)
        val ny = (y / previewTex.height).coerceIn(0f, 1f)
        val cm = getSystemService(Context.CAMERA_SERVICE) as? CameraManager ?: return
        try {
            val rect = cm.getCameraCharacteristics(activeCamId).get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE) ?: return
            if (rect.width() <= 140 || rect.height() <= 140) return
            val fx = (ny * rect.width()).toInt().coerceIn(0, rect.width() - 121)
            val fy = ((1f - nx) * rect.height()).toInt().coerceIn(0, rect.height() - 121)
            val region = MeteringRectangle(fx, fy, 120, 120, MeteringRectangle.METERING_WEIGHT_MAX - 1)
            val useRec = (phase == ArmPhase.RECORDING)
            val b = dev.createCaptureRequest(if (useRec) CameraDevice.TEMPLATE_RECORD else CameraDevice.TEMPLATE_PREVIEW)
            b.addTarget(pvSurf)
            if (useRec) activeRecorderSurface?.let { b.addTarget(it) }
            b.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, previewFpsRange)
            b.set(CaptureRequest.CONTROL_AE_REGIONS, arrayOf(region))
            b.set(CaptureRequest.CONTROL_AF_REGIONS, arrayOf(region))
            b.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_AUTO)
            b.set(CaptureRequest.CONTROL_AF_TRIGGER, CameraMetadata.CONTROL_AF_TRIGGER_START)
            sess.capture(b.build(), null, camHandler)
        } catch (_: Exception) { }
    }

    private fun openStudioSheet() {
        if (!isStandaloneMode) { openSettings(); return }
        if (isSettingsOpen) closeSettings()
        if (isCleanPreview) {
            isCleanPreview = false
            cleanPreviewReturnToStudio = false
            cleanPreviewOverlay.visibility = View.GONE
        }
        isStudioSheetOpen = true
        studioSheet.fixedTimeSec = if (saStopMode == "fixed") saFixedSec.toInt() else 0
        studioSheet.show(studioLook, savedPresets, syncStatusLabel)
        lastStageLayoutSig = ""
        updatePreviewStageLayout()
        mainHandler.post { updatePreviewStageLayout() }
        refreshOverlayPreview()
    }

    private fun closeStudioSheet() {
        isStudioSheetOpen = false
        isCleanPreview = false
        cleanPreviewReturnToStudio = false
        if (::cleanPreviewOverlay.isInitialized) cleanPreviewOverlay.visibility = View.GONE
        studioSheet.hide()
        lastStageLayoutSig = ""
        updatePreviewStageLayout()
        refreshOverlayPreview()
    }

    private fun enterCleanPreview(returnToStudio: Boolean) {
        if (!isStandaloneMode) return
        if (isSettingsOpen) closeSettings()
        cleanPreviewReturnToStudio = returnToStudio
        isCleanPreview = true
        if (isStudioSheetOpen) {
            studioSheet.stopMusicPreview()
            studioSheet.visibility = View.GONE
        }
        cleanPreviewOverlay.visibility = View.VISIBLE
        lastStageLayoutSig = ""
        updatePreviewStageLayout()
        refreshOverlayPreview()
    }

    private fun exitCleanPreview() {
        if (!isCleanPreview) return
        isCleanPreview = false
        cleanPreviewOverlay.visibility = View.GONE
        if (cleanPreviewReturnToStudio && isStudioSheetOpen) {
            studioSheet.visibility = View.VISIBLE
        }
        cleanPreviewReturnToStudio = false
        lastStageLayoutSig = ""
        updatePreviewStageLayout()
        mainHandler.post { updatePreviewStageLayout() }
        refreshOverlayPreview()
    }

    private fun openSettings() {
        if (isCleanPreview) exitCleanPreview()
        if (isStudioSheetOpen) closeStudioSheet()
        isSettingsOpen = true
        syncSettingsUI()
        settingsOverlay.visibility = View.VISIBLE
    }
    private fun closeSettings() { isSettingsOpen = false; settingsOverlay.visibility = View.GONE }

    /**
     * Positions `previewStageBox` (live FX + frame + Top/Middle/Bottom text) inside the 100%
     * unobstructed viewport area so NO HUD button or Studio sheet ever covers the overlay text.
     */
    private fun updatePreviewStageLayout() {
        if (!::rootContainer.isInitialized || !::previewStageBox.isInitialized) return
        val rootW = rootContainer.width
        val rootH = rootContainer.height
        if (rootW <= 0 || rootH <= 0) return

        val hideHud = isCleanPreview || isStudioSheetOpen
        if (::topBar.isInitialized) topBar.visibility = if (hideHud) View.GONE else View.VISIBLE
        if (::bottomBar.isInitialized) bottomBar.visibility = if (hideHud) View.GONE else View.VISIBLE

        if (!isStandaloneMode) {
            previewStageBox.visibility = View.GONE
            placeGoProView(0, 0, rootW, rootH)
            return
        }

        val hasOverlayVisual = overlayPreviewImg.visibility == View.VISIBLE || liveFxView.visibility == View.VISIBLE
        val showEmptyGuide = isStudioSheetOpen || isCleanPreview
        previewStageBox.visibility = if (hasOverlayVisual || showEmptyGuide) View.VISIBLE else View.GONE

        val aspectRatio = when (SpinRenderer.OutputAspect.fromId(studioLook.orient)) {
            SpinRenderer.OutputAspect.SQUARE_1X1 -> 1.0f
            SpinRenderer.OutputAspect.LANDSCAPE_16X9 -> 16f / 9f
            else -> 9f / 16f
        }

        var availL = px(10)
        var availR = rootW - px(10)
        var availT = px(10)
        var availB = rootH - px(10)
        var modeKey = "hud"

        when {
            isCleanPreview -> {
                modeKey = "clean"
                availT = px(50) // clear of top edge pill
                availB = rootH - px(12)
            }
            isStudioSheetOpen -> {
                modeKey = "studio"
                if (studioSheet.isLandscapeLayout()) {
                    val sheetLeft = studioSheet.sheetLeftInParentPx()
                    availR = max(availL + px(72), sheetLeft - px(10))
                } else {
                    val sheetTop = studioSheet.sheetTopInParentPx()
                    availB = max(availT + px(72), sheetTop - px(8))
                }
            }
            phase == ArmPhase.RECORDING -> {
                modeKey = "rec"
                availL = 0; availT = 0; availR = rootW; availB = rootH
            }
            else -> {
                // Camera HUD Idle: place cleanly BELOW topBar and ABOVE bottomBar so text is never covered
                val topEnd = if (::topBar.isInitialized && topBar.visibility == View.VISIBLE && topBar.bottom > 0) topBar.bottom + px(6) else px(68)
                val botStart = if (::bottomBar.isInitialized && bottomBar.visibility == View.VISIBLE && bottomBar.top > 0) bottomBar.top - px(6) else rootH - px(210)
                if (botStart - topEnd >= px(96)) {
                    availT = topEnd
                    availB = botStart
                }
            }
        }

        val availW = max(1, availR - availL)
        val availH = max(1, availB - availT)
        val stageW: Int
        val stageH: Int
        if (availW.toFloat() / availH.toFloat() > aspectRatio) {
            stageH = availH
            stageW = max(1, (availH * aspectRatio).roundToInt())
        } else {
            stageW = availW
            stageH = max(1, (availW / aspectRatio).roundToInt())
        }
        val stageX = availL + (availW - stageW) / 2
        val stageY = availT + (availH - stageH) / 2

        placeGoProView(stageX, stageY, stageW, stageH)      // the GoPro picture fills exactly the area of the finished video

        val sig = "$modeKey|$stageX,$stageY,${stageW}x$stageH|${studioLook.orient}"
        if (sig == lastStageLayoutSig) return
        lastStageLayoutSig = sig

        previewStageBox.background = when (modeKey) {
            "studio" -> pillBg("#520A090E", 12, "#80FFFFFF")
            "clean" -> pillBg("#400A090E", 12, "#73FFFFFF")
            "hud" -> pillBg("#1F0A090E", 10, "#40FFFFFF")
            else -> null
        }

        val lp = (previewStageBox.layoutParams as? FrameLayout.LayoutParams)
            ?: FrameLayout.LayoutParams(stageW, stageH, Gravity.TOP or Gravity.START)
        lp.gravity = Gravity.TOP or Gravity.START
        lp.width = stageW
        lp.height = stageH
        lp.leftMargin = stageX
        lp.topMargin = stageY
        previewStageBox.layoutParams = lp
    }

    private var centerCompact = false

    /** While the GoPro's picture goes on during a recording, the box with the time is a small one at the top, so it does not cover the guests. */
    private fun setCenterCompact(on: Boolean) {
        if (on == centerCompact) return
        centerCompact = on
        centerIconLabel.visibility = if (on) View.GONE else View.VISIBLE
        centerSubLabel.visibility = if (on) View.GONE else View.VISIBLE
        val p = if (on) px(7) else px(18)
        centerOverlay.setPadding(px(22), p, px(22), p)
        val lp = centerOverlay.layoutParams as FrameLayout.LayoutParams
        lp.width = if (on) FrameLayout.LayoutParams.WRAP_CONTENT else px(310)
        lp.gravity = if (on) Gravity.TOP or Gravity.CENTER_HORIZONTAL else Gravity.CENTER
        lp.topMargin = if (on) max(topBar.bottom, px(56)) + px(8) else 0
        centerOverlay.layoutParams = lp
    }

    private fun placeGoProView(x: Int, y: Int, w: Int, h: Int) {
        if (!::goproView.isInitialized) return
        val lp = goproView.layoutParams as FrameLayout.LayoutParams
        if (lp.leftMargin == x && lp.topMargin == y && lp.width == w && lp.height == h) return
        lp.gravity = Gravity.TOP or Gravity.START
        lp.leftMargin = x
        lp.topMargin = y
        lp.width = w
        lp.height = h
        goproView.layoutParams = lp      // the new size is followed by applyGoProMatrix (layout listener)
    }

    private fun checkAppUpdate(manual: Boolean) {
        if (isCheckingUpdate) return
        isCheckingUpdate = true
        if (manual && ::updateStatusLabel.isInitialized) {
            updateStatusLabel.text = "Checking for updates…"
            updateStatusLabel.setTextColor(Color.parseColor("#B8B4BE"))
            checkUpdateBtn.isEnabled = false
        }
        AppUpdater.checkLatest(this) { res ->
            isCheckingUpdate = false
            if (::checkUpdateBtn.isInitialized) checkUpdateBtn.isEnabled = true
            if (!res.ok) {
                if (manual && ::updateStatusLabel.isInitialized) {
                    updateStatusLabel.text = "Offline — connect to Wi-Fi and tap Check for Update."
                    updateStatusLabel.setTextColor(Color.parseColor("#F4A261"))
                }
                return@checkLatest
            }
            if (res.hasUpdate) {
                pendingUpdateInfo = res.downloadUrl to res.latestVersion
                if (::gearBtn.isInitialized) {
                    gearBtn.text = "⚙•"
                    gearBtn.background = pillBg("#26FFFFFF", 14, "#34C759")
                }
                if (::updateStatusLabel.isInitialized) {
                    updateStatusLabel.text = "🚀 Update ready: v${res.latestVersion} (you have v${res.currentVersion}). Tap Install to update without uninstalling."
                    updateStatusLabel.setTextColor(Color.parseColor("#34C759"))
                    installUpdateBtn.text = "⬇ Install v${res.latestVersion}"
                    installUpdateBtn.visibility = View.VISIBLE
                }
                if (!manual) {
                    showToast("Update v${res.latestVersion} available — open ⚙ Settings to install")
                }
            } else {
                pendingUpdateInfo = null
                if (::gearBtn.isInitialized) {
                    gearBtn.text = "⚙"
                    gearBtn.background = pillBg("#26FFFFFF", 14)
                }
                if (::updateStatusLabel.isInitialized) {
                    updateStatusLabel.text = "✓ Up to date (v${res.currentVersion})."
                    updateStatusLabel.setTextColor(Color.parseColor("#B8B4BE"))
                    installUpdateBtn.visibility = View.GONE
                }
                if (manual) showToast("Already on latest version (v${res.currentVersion})")
            }
        }
    }

    private fun promptPairMethod() {
        AlertDialog.Builder(this)
            .setTitle("Pair with Laptop 360 Desk")
            .setItems(arrayOf("📷 Scan Laptop QR Code", "⌨️ Type / Paste Laptop URL")) { _, which ->
                if (which == 0) launchQrScanner() else promptManualUrl()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun launchQrScanner() {
        val opts = ScanOptions().apply {
            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            setPrompt("Scan the QR code on your Laptop's 360 Desk")
            setBeepEnabled(true)
            setOrientationLocked(false)
        }
        qrLauncher.launch(opts)
    }

    private fun promptManualUrl() {
        val input = EditText(this).apply {
            hint = "192.168.1.50:47777/send/xxxx"
            setText(sendUrl)
            isSingleLine = true
        }
        AlertDialog.Builder(this)
            .setTitle("Enter Laptop 360 Desk URL")
            .setMessage("Type or paste the Send URL shown on your laptop's 360 Desk.")
            .setView(input)
            .setPositiveButton("Connect") { _, _ ->
                val norm = normalizeSendUrl(input.text?.toString() ?: "")
                if (norm == null) {
                    showToast("Invalid URL — copy from 360 Desk.")
                } else {
                    if (isSettingsOpen) closeSettings()
                    verifyPairAndFetchConfig(norm, silent = false)
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    // ---------- Online mode (Settings) ----------

    private val onlineNoteText = "On: videos go to your online gallery by themselves, and guests open their QR with their own mobile data. No Wi-Fi needed. It uses this device's internet: about 10 MB for a 20-second video. Videos stay online for 7 days. Off: guests need the booth Wi-Fi."

    private fun buildOnlineSettings(): View {
        onlineSwitch = Switch(this).apply {
            text = "☁️ Online mode"
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            // A tap, not every change: refreshOnlineStatus() also moves the switch.
            setOnClickListener {
                SpinOnline.enabled = isChecked
                refreshOnlineStatus()
                showToast(if (isChecked) "☁️ Online mode on: guests can use their own data" else "Online mode off: guests need the booth Wi-Fi")
            }
        }
        onlineNote = TextView(this).apply { textSize = 11.5f; setTextColor(Color.parseColor("#C2BEC8")); setPadding(0, px(2), 0, px(6)) }
        onlineNameBtn = hudBtn("Event name", "#26FFFFFF") { promptOnlineName() }
        onlineNameBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(38)).apply { bottomMargin = px(6) }
        onlineStatusLabel = TextView(this).apply { textSize = 12f; setTypeface(null, Typeface.BOLD) }
        onlineBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, px(10), 0, px(4))
            addView(onlineSwitch); addView(onlineNote); addView(onlineNameBtn); addView(onlineStatusLabel)
        }
        return onlineBox
    }

    private fun promptOnlineName() {
        val input = EditText(this).apply {
            hint = "e.g. Santos Wedding"
            setText(SpinOnline.albumName)
            isSingleLine = true
        }
        AlertDialog.Builder(this)
            .setTitle("Event name for the online album")
            .setMessage("The date is added by itself, so every event has its own album.")
            .setView(input)
            .setPositiveButton("Save") { _, _ ->
                SpinOnline.albumName = input.text?.toString() ?: ""
                refreshOnlineStatus()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    /** The line under the switch, and the little cloud on the camera screen. */
    private fun refreshOnlineStatus() {
        val on = SpinOnline.enabled
        val s = SpinOnline.status()
        onlineTag = if (!on && s.waiting == 0) "" else "  ·  ☁️" + (if (s.problem.isEmpty()) "" else "⚠️") + (if (s.waiting > 0) " ${s.waiting}" else "")
        if (!::onlineBox.isInitialized) return
        onlineBox.visibility = if (SpinOnline.available && isStandaloneMode) View.VISIBLE else View.GONE
        if (!isSettingsOpen || onlineBox.visibility != View.VISIBLE) return
        // Admin > 360 mode can keep it on or off for this code: the switch then only shows it.
        val mode = SpinOnline.adminMode
        onlineSwitch.isEnabled = mode == SpinOnline.Mode.BOTH
        if (onlineSwitch.isChecked != on) onlineSwitch.isChecked = on
        onlineNote.text = when (mode) {
            SpinOnline.Mode.BOTH -> onlineNoteText
            SpinOnline.Mode.ONLINE -> "Always on for this code. Videos go to your online gallery by themselves, and guests open their QR with their own mobile data. If there is no internet, guests can still use the booth Wi-Fi. Videos stay online for 7 days."
            SpinOnline.Mode.OFFLINE -> "Not switched on for this code, so guests need the booth Wi-Fi. Message photobooth4u if you want it."
        }
        onlineNameBtn.visibility = if (on && SpinOnline.usesAlbumName) View.VISIBLE else View.GONE
        onlineNameBtn.text = "Event name: " + SpinOnline.albumName.ifEmpty { "not set (tap to add)" }
        val left = if (s.waiting == 1) "1 video" else "${s.waiting} videos"
        val bad = s.problem.isNotEmpty() && (on || s.waiting > 0)
        onlineStatusLabel.text = when {
            bad -> "⚠️ ${s.problem}" + (if (s.waiting > 0) " Still to send: $left." else "")
            s.waiting > 0 -> "☁️ Sending $left… ${s.percent}%. Keep the app open until it is done."
            on -> if (s.ready) "✓ Ready. Online album: ${SpinOnline.albumOnline.ifEmpty { SpinOnline.album }}" else "Connecting…"
            else -> ""
        }
        onlineStatusLabel.setTextColor(Color.parseColor(if (bad) "#F5B84D" else "#8CD9AD"))
        onlineStatusLabel.visibility = if (onlineStatusLabel.text.isNullOrEmpty()) View.GONE else View.VISIBLE
    }

    private fun openStationModal() {
        PBLocal.ensureShareServer(applicationContext)
        val url = store.stationUrl()
        if (url.isEmpty()) {
            stationUrlLabel.text = "Connect this phone to Wi-Fi or Hotspot first, then open Sharing Station on any tablet or laptop."
            stationQrImg.setImageBitmap(null)
            stationEmptyLabel.visibility = View.VISIBLE
        } else {
            stationUrlLabel.text = url
            stationQrImg.setImageBitmap(SpinQuickShareActivity.generateQrBitmap(url, 480))
            stationEmptyLabel.visibility = View.GONE
        }
        refreshStationWifiButton()
        stationOverlay.visibility = View.VISIBLE
    }

    private fun refreshStationWifiButton() {
        if (!::stationWifiBtn.isInitialized) return
        val ssid = store.guestWifiSsid()
        stationWifiBtn.text = if (ssid.isEmpty()) "📶 Add guest Wi-Fi QR" else "📶 Guest Wi-Fi QR: $ssid"
    }

    // The Sharing Station then shows "1 Join Wi-Fi" (a Wi-Fi QR) before "2 Save your video", plus an Android
    // "turn Mobile Data off" line: an offline booth's guests must be on its Wi-Fi to open the video QR.
    private fun promptGuestWifi() {
        val hasWifi = store.guestWifiSsid().isNotEmpty()
        val nameIn = EditText(this).apply {
            hint = "Wi-Fi name"
            setText(store.guestWifiSsid())
            isSingleLine = true
        }
        val passIn = EditText(this).apply {
            hint = "Password (empty if none)"
            setText(store.guestWifiPass())
            isSingleLine = true
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(20), px(4), px(20), 0)
            addView(nameIn); addView(passIn)
        }
        val b = AlertDialog.Builder(this)
            .setTitle("Guest Wi-Fi QR")
            .setMessage("Type the Wi-Fi or hotspot name and password your guests should join, exactly as written. The Sharing Station shows a QR that joins it in one scan, next to each video QR.")
            .setView(box)
            .setPositiveButton("Save") { _, _ ->
                val ssid = nameIn.text?.toString() ?: ""
                store.setGuestWifi(ssid, passIn.text?.toString() ?: "")
                refreshStationWifiButton()
                showToast(if (ssid.isBlank()) "Guest Wi-Fi QR turned off" else "✓ Sharing Station now shows the Wi-Fi QR")
            }
            .setNegativeButton("Cancel", null)
        if (hasWifi) {
            b.setNeutralButton("Turn off") { _, _ ->
                store.setGuestWifi("", "")
                refreshStationWifiButton()
                showToast("Guest Wi-Fi QR turned off")
            }
        }
        b.show()
    }

    private fun refreshOverlayPreview() {
        if (!isStandaloneMode) {
            overlayPreviewImg.visibility = View.GONE
            liveFxView.visibility = View.GONE
            liveFxView.stop()
            updatePreviewStageLayout()
            return
        }

        // Update live 24 fps procedural particle preview (auto-pauses during record, render, lock, or heat)
        val pauseFx = phase == ArmPhase.RECORDING || phase == ArmPhase.RENDERING || isThermallyThrottled || isScreenLocked
        val hasParticleFx = SpinFxEngine.isParticleFx(studioLook.fx) && studioLook.fxOpacity > 0
        liveFxView.visibility = if (hasParticleFx) View.VISIBLE else View.GONE
        liveFxView.update(studioLook, pauseFx)
        updatePreviewStageLayout()

        // Render pre-baked designer frame + styled text overlay OFF the main thread so typing & tapping stay 60/120Hz smooth
        val aspect = SpinRenderer.OutputAspect.fromId(studioLook.orient)
        val (pw, ph) = aspect.dimensions(540)
        val ovKey = activeOverlayKey()
        val sig = "${pw}x${ph}|${studioLook.frameCacheSignature(ovKey)}|${studioLook.textCacheSignature()}"
        if (sig != lastPreviewRenderSig) {
            lastPreviewRenderSig = sig
            val gen = previewGen.incrementAndGet()
            val lookSnap = studioLook.copy()
            val appCtx = applicationContext
            try {
                previewExecutor.execute {
                    val customOv = resolveActiveOverlayBitmap()
                    val bmp = SpinFrameRenderer.renderCombinedPreview(appCtx, pw, ph, lookSnap, customOv, ovKey)
                    mainHandler.post {
                        if (isFinishing || isDestroyed || previewGen.get() != gen) return@post
                        if (bmp != null) {
                            overlayPreviewImg.setImageBitmap(bmp)
                            overlayPreviewImg.visibility = View.VISIBLE
                        } else {
                            overlayPreviewImg.setImageBitmap(null)
                            overlayPreviewImg.visibility = View.GONE
                        }
                        updatePreviewStageLayout()
                    }
                }
            } catch (_: Exception) { }
        }
    }

    private fun syncSettingsUI() {
        modeSaBtn.background = pillBg(if (isStandaloneMode) "#C93D27" else "#26FFFFFF", 10)
        modeSaBtn.alpha = if (PBLocal.spinContext.standaloneAllowed) 1.0f else 0.45f
        modeDeskBtn.background = pillBg(if (!isStandaloneMode) "#C93D27" else "#26FFFFFF", 10)
        standaloneSettingsBox.visibility = if (isStandaloneMode) View.VISIBLE else View.GONE
        deskSettingsBox.visibility = if (isStandaloneMode) View.GONE else View.VISIBLE
        refreshOnlineStatus()

        trigAutoBtn.background = pillBg(if (saTrigger == "arm" && isThresholdCalibrated) "#C93D27" else "#26FFFFFF", 10)
        trigManualBtn.background = pillBg(if (saTrigger == "manual" || !isThresholdCalibrated) "#C93D27" else "#26FFFFFF", 10)
        threshReadoutLabel.text = if (isThresholdCalibrated) {
            "Trigger threshold: ${startThresholdDps.roundToInt()}°/s"
        } else {
            "Trigger threshold: Not set (calibrate or drag slider)"
        }
        stopFollowBtn.background = pillBg(if (saStopMode == "follow") "#C93D27" else "#26FFFFFF", 10)
        stop8Btn.background = pillBg(if (saStopMode == "fixed" && saFixedSec < 10.0) "#C93D27" else "#26FFFFFF", 10)
        stop12Btn.background = pillBg(if (saStopMode == "fixed" && saFixedSec >= 10.0 && saFixedSec < 14.0) "#C93D27" else "#26FFFFFF", 10)
        stop15Btn.background = pillBg(if (saStopMode == "fixed" && saFixedSec >= 14.0 && saFixedSec < 18.0) "#C93D27" else "#26FFFFFF", 10)
        stop20Btn.background = pillBg(if (saStopMode == "fixed" && saFixedSec >= 18.0 && saFixedSec < 23.0) "#C93D27" else "#26FFFFFF", 10)
        stop25Btn.background = pillBg(if (saStopMode == "fixed" && saFixedSec >= 23.0 && saFixedSec < 28.0) "#C93D27" else "#26FFFFFF", 10)
        stop30Btn.background = pillBg(if (saStopMode == "fixed" && saFixedSec >= 28.0 && saFixedSec < 38.0) "#C93D27" else "#26FFFFFF", 10)
        stop45Btn.background = pillBg(if (saStopMode == "fixed" && saFixedSec >= 38.0) "#C93D27" else "#26FFFFFF", 10)
        syncLengthNote()
        tailNormalBtn.background = pillBg(if (saTailSec != 0.5) "#C93D27" else "#26FFFFFF", 10)
        tailQuickBtn.background = pillBg(if (saTailSec == 0.5) "#C93D27" else "#26FFFFFF", 10)
        val tailVis = if (saStopMode == "fixed") View.GONE else View.VISIBLE
        tailLabel.visibility = tailVis
        tailRow.visibility = tailVis
        fps60Btn.background = pillBg(if (targetFps == 60) "#C93D27" else "#26FFFFFF", 10)
        fps120Btn.background = pillBg(if (targetFps == 120) "#C93D27" else "#26FFFFFF", 10)
        deskSummaryLabel.text = if (sendUrl.isEmpty()) "Not paired with Laptop 360 Desk yet."
        else if (deskConnected) "Connected to $deskLaptopName\n$sendUrl" else "Paired ($sendUrl) — Offline / waiting"
    }

    /** How long the arm has to turn in Follow mode for the look's video length; the recording goes on for 0.75 s plus the tail after it stops. */
    private fun followTurnSec(): Int =
        if (!isStandaloneMode) 0 else max(0, kotlin.math.ceil(SpinRenderer.shortestRecordSecondsFor(studioLook) - armConfig.tailSec - 0.75).toInt())

    private fun syncLengthNote() {
        val len = studioLook.targetDuration
        val sec = saFixedSec.toInt()
        val turn = followTurnSec()
        lengthNote.text = when {
            !isStandaloneMode -> ""
            saStopMode == "fixed" && len > 0 -> "Recording stops at ${sec}s, and the video is ${sec}s long, without intro and outro."
            saStopMode == "fixed" -> "Recording stops at ${sec}s. Final Video Length is on Auto, so the speed style decides how long the video is."
            len > 0 && turn > 0 -> "For a ${len}s video keep the arm turning for ${turn}s or longer. A shorter turn gives a shorter video. If this device is not on the arm, it records for the full length."
            else -> ""
        }
        lengthNote.visibility = if (lengthNote.text.isNullOrEmpty()) View.GONE else View.VISIBLE
    }

    private fun updateMeterUI() {
        val w = meterTrack.width
        val autoArmed = isThresholdCalibrated && armConfig.trigger == "arm"
        meterThreshMark.visibility = if (isThresholdCalibrated) View.VISIBLE else View.GONE
        if (w > 10) {
            val maxDps = 120.0
            val flp = meterFill.layoutParams
            flp.width = max(4, ((smoothedDps / maxDps).coerceIn(0.0, 1.0) * w).roundToInt())
            meterFill.layoutParams = flp
            if (isThresholdCalibrated) {
                val tlp = meterThreshMark.layoutParams as FrameLayout.LayoutParams
                tlp.leftMargin = ((startThresholdDps / maxDps).coerceIn(0.0, 1.0) * (w - px(4))).roundToInt()
                meterThreshMark.layoutParams = tlp
            }
        }
        meterFill.background = pillBg(if (autoArmed && smoothedDps >= startThresholdDps) "#2EA66B" else "#5AC8FA", 5)
        val lbl = if (isStandaloneMode) "Clips" else "Sent"
        val gyroTxt = if (!hasGyro) {
            "No gyro"
        } else if (!isThresholdCalibrated) {
            String.format(Locale.US, "%.0f°/s · Trigger: Not set", smoothedDps)
        } else if (armConfig.trigger != "arm") {
            String.format(Locale.US, "%.0f°/s · Auto-Spin: Off (%.0f°/s)", smoothedDps, startThresholdDps)
        } else {
            String.format(Locale.US, "%.0f°/s · Trigger: %.0f°/s", smoothedDps, startThresholdDps)
        }
        meterValueLabel.text = "$gyroTxt  ·  $lbl: $sentCount" + (if (isStandaloneMode) onlineTag else "")
    }

    private fun updatePendingUI() {
        val count = uploadQueue.size + if (isUploadingNow) 1 else 0
        if (isStandaloneMode || count == 0) {
            pendingBtn.visibility = View.GONE
            settingsPendingBtn.visibility = View.GONE
            return
        }
        pendingBtn.visibility = View.VISIBLE
        settingsPendingBtn.visibility = View.VISIBLE
        if (isUploadingNow) {
            pendingBtn.text = "⬆ Uploading $activeUploadPct% (${uploadQueue.size} queued)"
            settingsPendingBtn.text = "Uploading $activeUploadPct%…"
        } else {
            pendingBtn.text = "↻ Retry pending ($count)"
            settingsPendingBtn.text = "Retry pending ($count)"
        }
    }

    private fun updateReadyShareCard() {
        if (!::readyShareBtn.isInitialized) return
        // Hidden while the arm may be moving or the screen is busy: nobody can tap the phone then anyway.
        val busy = phase == ArmPhase.RECORDING || phase == ArmPhase.CALIBRATING || phase == ArmPhase.RENDERING
        readyShareBtn.visibility = if (readyShare != null && isStandaloneMode && !busy) View.VISIBLE else View.GONE
    }

    private fun openQuickShare(share: ReadyShare) {
        val lanBase = store.lanBase()
        // Settings > Guest QR: "whole event" shows the event page (every video of the event) instead of this one video's page.
        val wholeEvent = store.spinQrWholeEvent
        val eventLinks = store.spinEventLinks(share.slug)
        shownShare = share
        SpinQuickShareActivity.closedBySpin = false
        val i = Intent(this, SpinQuickShareActivity::class.java).apply {
            putExtra(SpinQuickShareActivity.EXTRA_VIDEO_PATH, share.videoPath)
            putExtra(SpinQuickShareActivity.EXTRA_WHOLE_EVENT, wholeEvent)
            putExtra(SpinQuickShareActivity.EXTRA_LOCAL_PAGE_URL, if (wholeEvent) eventLinks.first else if (lanBase.isNotEmpty()) "$lanBase${share.pageUrl}" else "")
            putExtra(SpinQuickShareActivity.EXTRA_LOCAL_PATH, share.pageUrl)
            putExtra(SpinQuickShareActivity.EXTRA_STATION_URL, store.stationUrl())
            putExtra(SpinQuickShareActivity.EXTRA_EVENT_TITLE, share.eventTitle)
            putExtra(SpinQuickShareActivity.EXTRA_SLUG, share.slug)
            putExtra(SpinQuickShareActivity.EXTRA_FILENAME, share.filename)
            putExtra(SpinQuickShareActivity.EXTRA_ONLINE_URL, if (wholeEvent) eventLinks.second else PBLocal.onlineShareUrl(share.slug, share.filename))
            putExtra(SpinQuickShareActivity.EXTRA_SPIN_START_DPS, if (isThresholdCalibrated && armConfig.trigger == "arm") startThresholdDps else 0.0)
        }
        startActivity(i)
    }

    /** Videos recorded but not on the Sharing Station yet; the station shows "N more videos on the way". */
    private fun publishPendingVideos() {
        PBLocal.spinPendingVideos = rawClipsInFlight.size
    }

    private fun updateUIState() {
        updateReadyShareCard()
        connPill.text = if (isStandaloneMode) "● Standalone 360" else if (deskConnected) "● $deskLaptopName" else if (sendUrl.isEmpty()) "○ Not paired" else "○ Reconnecting…"
        connPill.background = pillBg(if (isStandaloneMode) "#333A8EFA" else if (deskConnected) "#332EA66B" else "#33C96827", 10)

        for ((lc, b) in lensBtns) {
            val avail = when (lc) {
                LensChoice.ULTRAWIDE -> ultrawideId != null
                LensChoice.WIDE -> wideId != null
                LensChoice.FRONT -> frontId != null
                LensChoice.GOPRO -> true
            }
            b.visibility = if (avail) View.VISIBLE else View.GONE
            b.background = pillBg(if (lc == lensChoice) "#C93D27" else "#26FFFFFF", 8)
            b.setTextColor(Color.WHITE)
        }
        if (goproMode) fpsBadge.text = "GoPro"      // its frame rate is set on the camera, not here

        if (phase == ArmPhase.RECORDING) {
            if (isCleanPreview) exitCleanPreview()
            if (isStudioSheetOpen) closeStudioSheet()
        }

        lookQuickRow.visibility = if (isStandaloneMode) View.VISIBLE else View.GONE
        goproRotateBtn.visibility = if (goproMode) View.VISIBLE else View.GONE
        goproRotateBtn.text = if (goproRotateDeg == 0) "↻ Rotate" else "↻ $goproRotateDeg°"
        if (isStandaloneMode) {
            val motionTag = SpinRenderer.MotionPreset.fromId(studioLook.preset).shortLabel
            val durTag = if (shownVideoSec() > 0) " · ${shownVideoSec()}s" else ""
            val fxTag = if (SpinPresetCatalog.normalizeFxId(studioLook.fx) != "none" && studioLook.fxOpacity > 0) " · FX ✓" else ""
            val nameTag = studioLook.templateName.takeIf { it.isNotEmpty() }?.take(16) ?: "Studio"
            lookQuickBtn.text = "✨ $nameTag · $motionTag$durTag$fxTag ▾"
            pairBtn.text = "📱 Station"
        } else {
            pairBtn.text = "📷 Pair QR"
        }

        refreshOverlayPreview()
        updateBgRenderUI()
        updatePendingUI()
        updateMeterUI()
        setCenterCompact(goproMode && gopro?.liveDuringRecording() == true && (phase == ArmPhase.RECORDING || (phase == ArmPhase.COOLDOWN && goproSaving)))

        when (phase) {
            ArmPhase.CALIBRATING -> {
                centerOverlay.visibility = View.VISIBLE; centerCancelBtn.visibility = View.VISIBLE; centerProg.visibility = View.VISIBLE
                centerIconLabel.text = if (calStep == CalStep.STILL) "🎯" else "🔄"
                centerTitleLabel.text = if (calStep == CalStep.STILL) "Step 1 of 2: Hold Still" else "Step 2 of 2: Spin Arm Now!"
                centerSubLabel.text = if (calStep == CalStep.STILL) "Measuring idle vibration…" else "Spin your 360 arm at event speed."
                stateBanner.text = "Calibrating sensitivity…"
                recBtn.isEnabled = false; calBtn.isEnabled = false
            }
            ArmPhase.RECORDING -> {
                centerOverlay.visibility = View.VISIBLE; centerCancelBtn.visibility = View.GONE; centerProg.visibility = View.GONE
                centerIconLabel.text = "🎥"
                val el = max(0L, System.currentTimeMillis() - recordingStartedAt)
                val sec = el / 1000
                val tenth = (el % 1000) / 100
                centerTitleLabel.text = if (goproMode && !goproRolling) "Starting the GoPro…" else String.format(Locale.US, "● REC %02d:%02d.%d", sec / 60, sec % 60, tenth) +
                    (if (armConfig.stopMode == "fixed") " / ${recFixedSec.roundToInt()}s" else "")
                centerSubLabel.text = recHint
                stateBanner.text = "Recording 360 spin…"
                recBtn.text = "■ Stop"; recBtn.background = pillBg("#D92E1F", 12)
                recBtn.isEnabled = true; calBtn.isEnabled = false
                if (isScreenLocked) lockStatusLabel.text = centerTitleLabel.text
            }
            ArmPhase.RENDERING -> {
                centerOverlay.visibility = View.VISIBLE; centerCancelBtn.visibility = View.GONE; centerProg.visibility = View.VISIBLE
                centerIconLabel.text = "✨"
                centerTitleLabel.text = "Rendering ${(renderProgress * 100f).roundToInt()}%"
                centerSubLabel.text = "Applying ${SpinRenderer.MotionPreset.fromId(studioLook.preset).shortLabel} & studio look… Next guest can spin now."
                stateBanner.text = "Rendering 360 video…"
                recBtn.text = "● Record"; recBtn.background = pillBg("#C93D27", 12)
                recBtn.isEnabled = true; calBtn.isEnabled = false
                if (isScreenLocked) lockStatusLabel.text = "RENDERING 360…"
            }
            ArmPhase.COOLDOWN -> {
                centerOverlay.visibility = View.VISIBLE; centerCancelBtn.visibility = View.GONE; centerProg.visibility = View.GONE
                centerIconLabel.text = "⏳"; centerTitleLabel.text = if (goproSaving) "Saving GoPro clip" else "Cooldown"
                centerSubLabel.text = if (goproSaving) goproSaveText() else "Waiting for arm to stop…"
                stateBanner.text = if (goproSaving) "Copying the clip from the GoPro…" else "Cooldown — waiting for arm to stop"
                recBtn.text = "● Record"; recBtn.background = pillBg("#C93D27", 12)
                recBtn.isEnabled = true; calBtn.isEnabled = true
            }
            ArmPhase.IDLE -> {
                centerOverlay.visibility = View.GONE
                recBtn.text = "● Record"; recBtn.background = pillBg("#C93D27", 12)
                recBtn.isEnabled = true; calBtn.isEnabled = hasGyro
                val autoArmed = isThresholdCalibrated && armConfig.trigger == "arm"
                stateBanner.text = if (isStandaloneMode) {
                    if (autoArmed) "● Standalone Armed — spin arm to auto-record"
                    else if (!isThresholdCalibrated && hasGyro) "Auto-Spin OFF — tap 🎯 Calibrate to set trigger, or tap ● Record"
                    else "Standalone Ready — tap ● Record"
                } else {
                    if (autoArmed) "● Armed — auto-starts on spin"
                    else if (armConfig.trigger == "arm" && !isThresholdCalibrated && hasGyro) "Not calibrated — tap 🎯 Calibrate for Auto-Spin, or tap ● Record"
                    else "Ready — tap ● Record or start on Laptop"
                }
                if (isScreenLocked) lockStatusLabel.text = if (autoArmed) "● ARMED (MOTION)" else "READY"
            }
        }
    }

    private fun startRecClock() {
        stopRecClock()
        val r = object : Runnable {
            override fun run() {
                if (phase != ArmPhase.RECORDING || isFinishing || isDestroyed) return
                // With a motion sensor its samples end the recording (processGyroSample); without one nothing else would.
                if (!hasGyro && (!goproMode || goproRolling)) {
                    val sec = (System.currentTimeMillis() - recordingStartedAt) / 1000.0
                    if (sec >= recMaxSec || (armConfig.stopMode == "fixed" && sec >= recFixedSec) || (armConfig.stopMode != "fixed" && recNeedSec > 0.0 && sec >= recNeedSec)) { stopRecording("timer"); return }
                }
                updateUIState()
                mainHandler.postDelayed(this, 100L)
            }
        }
        recClockRunnable = r
        mainHandler.postDelayed(r, 100L)
    }

    private fun stopRecClock() {
        recClockRunnable?.let { mainHandler.removeCallbacks(it) }
        recClockRunnable = null
    }

    private fun showToast(text: String) {
        toastHideRunnable?.let { mainHandler.removeCallbacks(it) }
        toastLabel.text = "  $text  "
        toastLabel.visibility = View.VISIBLE
        val r = Runnable { toastLabel.visibility = View.GONE }
        toastHideRunnable = r
        mainHandler.postDelayed(r, 2800L)
    }
}
