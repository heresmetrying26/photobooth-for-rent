package com.photobooth4u.booth

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.TextUtils
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs

/**
 * RovingStudioController — Zero-lag Photoman Wireless Studio UI for Android.
 *
 * Designed for fast one-thumb event operation with zero button clutter:
 *   1. Clean Studio Stage: top Camera & Printer/Mode pills, swipeable framed shots,
 *      floating "✂️ Crop & Edit" + "🖨️ Print" quick pills, and bottom LIVE / Shutter / Print Modes dock.
 *   2. Dedicated 4-Tab Printing Processes Hub:
 *        - Tab 0 [🖨️ Print]    : Instant single-shot print (framed preview, copies, paper, Print Now + Add to Queue)
 *        - Tab 1 [⚡ Auto]     : Hands-free Auto-Print mode settings (master ON/OFF, default copies, paper, overlay)
 *        - Tab 2 [📋 Queue]    : Batch Print Queue manager (Print All, Retry Failed, Clear Done, per-job controls)
 *        - Tab 3 [📡 Printers] : Auto-connect printer hub (Wi-Fi Direct Epson L8050/SELPHY, Wi-Fi, USB, BT, Laptop)
 *   3. Full-Screen Snapseed-Style Editor:
 *        - Interactive 60fps pinch-zoom / 1-finger pan / rotate / straighten / aspect ratio crop canvas
 *          with rule-of-thirds grid & live PNG overlay alignment
 *        - Tune & Presets tab (Exposure, Contrast, Shadows, Saturation, Warmth, 1-tap Presets, Hold-to-Compare)
 */
class RovingStudioController(
    private val activity: RovingBridgeActivity,
    private val wirelessCam: WirelessCameraHelper,
    private val printerMgr: RovingPrinterManager,
    private val callbacks: Callbacks
) {
    interface Callbacks {
        fun isUsbCameraConnected(): Boolean
        fun usbCameraName(): String
        fun usbCameraBattery(): Int
        fun fetchUsbLiveFrame(): ByteArray?
        fun setUsbLiveView(on: Boolean)
        fun triggerAnyCapture(onDone: (ByteArray?, String?) -> Unit)
        fun onPickOverlayPng()
        fun onLaunchQrScanner()
        fun onLaunchPhoneCamera()
        fun onSendPhotoToLaptopDesk(file: File, edit: PhotoEdit)
        fun getDefaultBrightness(): Int
        /** The laptop desk's "My presets" (empty until the desk QR is scanned / the desk has none). */
        fun deskEditPresets(): List<DeskEditPreset>
        /** Asks the laptop for its current "My presets"; onDone runs on the main thread when they arrived. */
        fun refreshDeskEditPresets(onDone: () -> Unit)
    }

    data class StudioShot(
        val file: File,
        val timeStr: String,
        val orient: String,
        @Volatile var edit: PhotoEdit = PhotoEdit()
    )

    companion object {
        const val TAB_PRINT = 0
        const val TAB_AUTO = 1
        const val TAB_QUEUE = 2
        const val TAB_PRINTERS = 3
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val renderExec = Executors.newSingleThreadExecutor { r -> Thread(r, "pb-studio-render").also { it.isDaemon = true } }
    private val stageRenderGen = AtomicInteger(0)
    private val sheetRenderGen = AtomicInteger(0)

    private val shots = CopyOnWriteArrayList<StudioShot>()
    @Volatile private var currentIndex = 0
    @Volatile private var liveViewOn = false
    private val liveLoopRunning = AtomicBoolean(false)
    private var liveThread: Thread? = null

    // Reusable tone defaults for new shots (when photographer dials in venue lighting)
    @Volatile private var applyToneToNewShots = false
    @Volatile private var defaultToneTemplate = PhotoEdit()
    private var deskPresetHintShown = false

    // Main Studio Views
    lateinit var studioRoot: FrameLayout
        private set
    private lateinit var camPillBtn: Button
    private lateinit var printerPillBtn: Button
    private lateinit var stageImage: ImageView
    private lateinit var emptyStageBox: LinearLayout
    private lateinit var liveBadge: TextView
    private lateinit var editedBadge: TextView
    private lateinit var stageQuickRow: LinearLayout
    private lateinit var counterText: TextView
    private lateinit var liveViewToggleBtn: Button
    private lateinit var shutterBtn: Button
    private lateinit var modesDockBtn: Button

    // 4-Tab Printing Processes Hub
    private lateinit var printHubBackdrop: FrameLayout
    private var activeHubTab = TAB_PRINT
    private val hubTabBtns = ArrayList<Button>()
    private lateinit var tabPrintPane: LinearLayout
    private lateinit var tabAutoPane: LinearLayout
    private lateinit var tabQueuePane: LinearLayout
    private lateinit var tabPrintersPane: LinearLayout

    // Tab 0: Instant Print views
    private lateinit var instPreview: ImageView
    private lateinit var instMetaTxt: TextView
    private lateinit var instCopiesTxt: TextView
    private lateinit var instPaperRow: LinearLayout
    private lateinit var instOverlayTxt: TextView
    private lateinit var instPrinterChip: Button
    private var instCopies = 1
    private var instPaperKey = "4x6"
    private var instShot: StudioShot? = null

    // Tab 1: Auto-Print views
    private lateinit var autoMasterCard: LinearLayout
    private lateinit var autoMasterSwitch: Switch
    private lateinit var autoStatusTxt: TextView
    private lateinit var autoPrinterChip: Button
    private lateinit var autoCopiesRow: LinearLayout
    private lateinit var autoPaperRow: LinearLayout
    private lateinit var autoOverlayTxt: TextView

    // Tab 2: Queue views
    private lateinit var queueSummaryTxt: TextView
    private lateinit var queuePrintAllBtn: Button
    private lateinit var queueRetryFailedBtn: Button
    private lateinit var queueListBox: LinearLayout

    // Tab 3: Printers views
    private lateinit var printersStatusTxt: TextView
    private lateinit var printersListBox: LinearLayout

    // Snapseed-Style Editor Overlay
    private lateinit var editorOverlay: FrameLayout
    private lateinit var cropCanvas: SnapseedCropCanvasView
    private lateinit var editorTabCropBtn: Button
    private lateinit var editorTabTuneBtn: Button
    private lateinit var editorTabLookBtn: Button
    private lateinit var editorLookPane: LinearLayout
    private lateinit var editorCropPane: LinearLayout
    private lateinit var editorTunePane: LinearLayout
    private lateinit var straightenLabel: TextView
    private lateinit var straightenSeek: SeekBar
    private lateinit var aspectChipsRow: LinearLayout
    private lateinit var presetChipsRow: LinearLayout
    private lateinit var applyDefaultsSwitch: Switch
    private val tuneSeekBars = LinkedHashMap<String, Pair<TextView, SeekBar>>()
    private var editorShot: StudioShot? = null
    private var editorDraft: PhotoEdit = PhotoEdit()
    private var editorSyncingUi = false

    // Wireless Camera Modal
    private lateinit var cameraModalBackdrop: FrameLayout
    private lateinit var cameraModalStatus: TextView
    private lateinit var cameraModalList: LinearLayout
    private lateinit var cameraFtpInfo: TextView
    private lateinit var cameraFtpSwitch: Switch
    private lateinit var cameraFolderSwitch: Switch

    fun isVisible(): Boolean = ::studioRoot.isInitialized && studioRoot.visibility == View.VISIBLE

    fun isLiveViewActive(): Boolean = liveViewOn

    fun handleBackPressed(): Boolean {
        if (!isVisible()) return false
        if (::editorOverlay.isInitialized && editorOverlay.visibility == View.VISIBLE) {
            editorOverlay.visibility = View.GONE
            return true
        }
        if (::printHubBackdrop.isInitialized && printHubBackdrop.visibility == View.VISIBLE) {
            printHubBackdrop.visibility = View.GONE
            return true
        }
        if (::cameraModalBackdrop.isInitialized && cameraModalBackdrop.visibility == View.VISIBLE) {
            cameraModalBackdrop.visibility = View.GONE
            return true
        }
        hideStudio()
        return true
    }

    fun showStudio() {
        studioRoot.visibility = View.VISIBLE
        refreshTopPills()
        refreshStage()
    }

    fun hideStudio() {
        stopLiveView()
        if (::editorOverlay.isInitialized) editorOverlay.visibility = View.GONE
        if (::printHubBackdrop.isInitialized) printHubBackdrop.visibility = View.GONE
        if (::cameraModalBackdrop.isInitialized) cameraModalBackdrop.visibility = View.GONE
        studioRoot.visibility = View.GONE
    }

    fun showPrintHub(initialTab: Int = TAB_PRINT) {
        if (!isVisible()) showStudio()
        instShot = currentShot()
        instCopies = printerMgr.defaultCopies
        instPaperKey = printerMgr.activePaperKey
        printHubBackdrop.visibility = View.VISIBLE
        selectHubTab(initialTab)
        if (initialTab == TAB_PRINTERS && !printerMgr.isScanning()) {
            printerMgr.startAutoDiscovery { mainHandler.post { refreshHubUi(); refreshTopPills() } }
        }
    }

    fun showPrinterSheet() = showPrintHub(TAB_PRINTERS)

    fun showQueueSheet() = showPrintHub(TAB_QUEUE)

    fun showCameraSheet() {
        if (!isVisible()) showStudio()
        cameraModalBackdrop.visibility = View.VISIBLE
        refreshCameraModal()
        if (!wirelessCam.isScanning()) {
            wirelessCam.scanAsync(
                onUpdate = { mainHandler.post { refreshCameraModal() } },
                onDone = { mainHandler.post { refreshCameraModal(); refreshTopPills() } }
            )
        }
    }

    fun openSnapseedEditor(shot: StudioShot? = currentShot()) {
        val target = shot ?: return
        if (!isVisible()) showStudio()
        if (liveViewOn) stopLiveView()
        printHubBackdrop.visibility = View.GONE
        editorShot = target
        editorDraft = target.edit
        lookSel = -1; lookOverlay = false; lookSkinOpen = false; lookDrag = ""
        editorOverlay.visibility = View.VISIBLE
        selectEditorTab(0)

        val paper = printerMgr.paperFor(printerMgr.activePaperKey)
        cropCanvas.paperIsTwoUp = paper.twoUp
        cropCanvas.paperAspect = if (paper.twoUp) 1f / 3f else (minOf(paper.widthMm, paper.heightMm) / maxOf(paper.widthMm, paper.heightMm)).toFloat()
        cropCanvas.photoBitmap = null
        cropCanvas.edit = editorDraft
        cropCanvas.comparingOriginal = false
        syncEditorControls()
        // Presets saved on the laptop desk since the last check show up without restarting the app.
        callbacks.refreshDeskEditPresets { if (editorOverlay.visibility == View.VISIBLE) syncEditorControls() }

        val gen = sheetRenderGen.incrementAndGet()
        val ovPath = printerMgr.activeOverlayPath
        renderExec.execute {
            if (gen != sheetRenderGen.get()) return@execute
            val base = printerMgr.loadBasePreviewBitmap(target.file, 1280)
            val ov = printerMgr.loadOverlayPreviewBitmap(ovPath, 1280)
            mainHandler.post {
                if (gen != sheetRenderGen.get() || editorOverlay.visibility != View.VISIBLE) return@post
                cropCanvas.photoBitmap = base
                cropCanvas.overlayBitmap = ov
            }
        }
    }

    fun onOverlayPngPicked(uri: Uri) {
        renderExec.execute {
            try {
                val dir = File(activity.filesDir, "studio_overlays").apply { if (!exists()) mkdirs() }
                val dest = File(dir, "overlay_${System.currentTimeMillis()}.png")
                activity.contentResolver.openInputStream(uri)?.use { ins ->
                    dest.outputStream().use { out -> ins.copyTo(out) }
                }
                if (dest.exists() && dest.length() > 100) {
                    printerMgr.activeOverlayPath = dest.absolutePath
                    printerMgr.savePrefs()
                    val ovPreview = printerMgr.loadOverlayPreviewBitmap(dest.absolutePath, 1280)
                    mainHandler.post {
                        Toast.makeText(activity, "Overlay frame applied!", Toast.LENGTH_SHORT).show()
                        if (::cropCanvas.isInitialized && editorOverlay.visibility == View.VISIBLE) {
                            cropCanvas.overlayBitmap = ovPreview
                        }
                        refreshStage()
                        if (::printHubBackdrop.isInitialized && printHubBackdrop.visibility == View.VISIBLE) refreshHubUi()
                    }
                }
            } catch (e: Exception) {
                mainHandler.post {
                    Toast.makeText(activity, "Could not load overlay: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    fun onNewPhotoCaptured(fullFile: File, orient: String, defaultBrightness: Int) {
        val timeStr = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
        val initialEdit = if (applyToneToNewShots) {
            defaultToneTemplate.copy(zoom = 1f, panX = 0f, panY = 0f, rotate90 = 0, straightenDeg = 0f, flipH = false)
        } else {
            PhotoEdit(exposure = defaultBrightness)
        }
        val shot = StudioShot(fullFile, timeStr, orient, initialEdit)
        shots.add(0, shot)
        while (shots.size > 150) shots.removeAt(shots.size - 1)
        currentIndex = 0

        // Auto-Print immediately when enabled!
        if (printerMgr.autoPrintEnabled && printerMgr.activeTarget != null && !printerMgr.activeTarget!!.needsPin) {
            printerMgr.enqueuePrint(
                sourceFile = fullFile,
                label = "Shot $timeStr",
                copies = printerMgr.defaultCopies,
                paperKey = printerMgr.activePaperKey,
                brightness = initialEdit.exposure,
                overlayPath = printerMgr.activeOverlayPath,
                forcePrintNow = true,
                edit = initialEdit
            )
        }

        mainHandler.post {
            refreshTopPills()
            if (isVisible() && !liveViewOn) {
                refreshStage()
            } else if (isVisible()) {
                refreshCounter()
            }
        }
    }

    fun refreshAllUi() {
        mainHandler.post {
            refreshTopPills()
            if (::printHubBackdrop.isInitialized && printHubBackdrop.visibility == View.VISIBLE) refreshHubUi()
            if (::cameraModalBackdrop.isInitialized && cameraModalBackdrop.visibility == View.VISIBLE) refreshCameraModal()
        }
    }

    fun restoreExistingShots(dir: File) {
        if (!dir.exists()) return
        val files = dir.listFiles { f -> f.isFile && (f.name.endsWith(".jpg") || f.name.endsWith(".jpeg")) }
            ?.sortedByDescending { it.lastModified() }
            ?.take(80) ?: return
        val fmt = SimpleDateFormat("HH:mm:ss", Locale.getDefault())
        for (f in files) {
            if (shots.none { it.file.absolutePath == f.absolutePath }) {
                shots.add(StudioShot(f, fmt.format(Date(f.lastModified())), ""))
            }
        }
    }

    fun shutdown() {
        stopLiveView()
        stageRenderGen.incrementAndGet()
        sheetRenderGen.incrementAndGet()
        try { renderExec.shutdownNow() } catch (_: Exception) { }
    }

    private fun currentShot(): StudioShot? {
        if (shots.isEmpty()) return null
        return shots[currentIndex.coerceIn(0, shots.size - 1)]
    }

    // =========================================================================
    // UI Helpers
    // =========================================================================

    private fun dp(v: Int): Int = (v * activity.resources.displayMetrics.density).toInt()

    private fun pillBg(colorHex: String, radDp: Int = 14, strokeHex: String? = null): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radDp).toFloat()
            setColor(Color.parseColor(colorHex))
            if (strokeHex != null) setStroke(dp(1), Color.parseColor(strokeHex))
        }

    private fun makeBtn(
        label: String,
        bgHex: String,
        fgColor: Int = Color.WHITE,
        textSp: Float = 12.5f,
        radDp: Int = 11,
        heightDp: Int = 40,
        onClick: () -> Unit
    ): Button = Button(activity).apply {
        text = label
        textSize = textSp
        isAllCaps = false
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(fgColor)
        background = pillBg(bgHex, radDp)
        setPadding(dp(12), 0, dp(12), 0)
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(heightDp))
        setOnClickListener { onClick() }
    }

    // =========================================================================
    // Main Studio Overlay Builder
    // =========================================================================

    @SuppressLint("ClickableViewAccessibility")
    fun buildOverlay(): FrameLayout {
        studioRoot = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#0D0D10"))
            visibility = View.GONE
            isClickable = true
            isFocusable = true
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val mainCol = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        // --- Compact Top Status Bar (Back · Camera · Printer) ---
        val topBar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#13131A"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        val backBtn = makeBtn("←", "#252532", heightDp = 38, radDp = 12) { hideStudio() }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(42), dp(38)).apply { rightMargin = dp(8) }
        }
        topBar.addView(backBtn)

        camPillBtn = makeBtn("📡 Camera", "#4A2320", textSp = 12f, heightDp = 38, radDp = 12) { showCameraSheet() }.apply {
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply { rightMargin = dp(6) }
        }
        topBar.addView(camPillBtn)

        printerPillBtn = makeBtn("🖨️ Printer", "#4A2320", textSp = 12f, heightDp = 38, radDp = 12) { showPrintHub(TAB_PRINTERS) }.apply {
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1.15f)
        }
        topBar.addView(printerPillBtn)
        mainCol.addView(topBar)

        // --- Center Stage (Swipeable Framed Photo / Live View) ---
        val stageFrame = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#0A0A0D"))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }

        stageImage = ImageView(activity).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT).apply {
                setMargins(dp(8), dp(8), dp(8), dp(58))
            }
        }
        stageFrame.addView(stageImage)

        val gestureDetector = GestureDetector(activity, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent): Boolean = true
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                if (!liveViewOn && shots.isNotEmpty()) showPrintHub(TAB_PRINT)
                return true
            }
            override fun onFling(e1: MotionEvent?, e2: MotionEvent, vx: Float, vy: Float): Boolean {
                if (e1 == null || shots.size <= 1) return false
                val dx = e2.x - e1.x
                if (abs(dx) > 70f && abs(dx) > abs(e2.y - e1.y)) {
                    if (dx < 0 && currentIndex < shots.size - 1) {
                        currentIndex++
                        if (liveViewOn) stopLiveView() else refreshStage()
                    } else if (dx > 0 && currentIndex > 0) {
                        currentIndex--
                        if (liveViewOn) stopLiveView() else refreshStage()
                    }
                    return true
                }
                return false
            }
        })
        stageImage.setOnTouchListener { _, ev -> gestureDetector.onTouchEvent(ev) }

        // Empty Stage Welcome
        emptyStageBox = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(26), dp(20), dp(26), dp(20))
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        emptyStageBox.addView(TextView(activity).apply {
            text = "📸 Wireless Photoman Studio"
            textSize = 20f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        })
        emptyStageBox.addView(TextView(activity).apply {
            text = "Connect camera via Wi-Fi / FTP / USB and auto-connect any Wi-Fi Direct, USB, Bluetooth, or Laptop printer."
            textSize = 12.5f
            setTextColor(Color.parseColor("#A5A1AD"))
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, dp(16))
        })
        val emptyActions = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(dp(250), ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        fun addEmptyBtn(lbl: String, hex: String, act: () -> Unit) {
            emptyActions.addView(makeBtn(lbl, hex, textSp = 13f, heightDp = 44, radDp = 12, onClick = act).apply {
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(44)).apply { bottomMargin = dp(9) }
            })
        }
        addEmptyBtn("📡 Connect Camera (Wi-Fi / FTP)", "#C93D27") { showCameraSheet() }
        addEmptyBtn("🖨️ Printing Modes & Printers", "#1B7358") { showPrintHub(TAB_PRINTERS) }
        addEmptyBtn("🖼️ Pick PNG Event Frame", "#3B384A") { callbacks.onPickOverlayPng() }
        addEmptyBtn("📱 Shoot with Phone Camera", "#252532") { callbacks.onLaunchPhoneCamera() }
        emptyStageBox.addView(emptyActions)
        stageFrame.addView(emptyStageBox)

        // Floating Stage Badges
        liveBadge = TextView(activity).apply {
            text = "● LIVE VIEW"
            textSize = 11f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = pillBg("#CCDC2626", 10)
            setPadding(dp(10), dp(4), dp(10), dp(4))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
                setMargins(dp(12), dp(10), 0, 0)
            }
        }
        stageFrame.addView(liveBadge)

        editedBadge = TextView(activity).apply {
            text = "✨ Edited"
            textSize = 11f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = pillBg("#CC4F46E5", 10)
            setPadding(dp(10), dp(4), dp(10), dp(4))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
                setMargins(0, dp(10), dp(12), 0)
            }
        }
        stageFrame.addView(editedBadge)

        // Floating Quick 2-Button Pill Bar right above Bottom Dock: [✂️ Crop & Edit] [🖨️ Print]
        stageQuickRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
                bottomMargin = dp(10)
            }
        }
        stageQuickRow.addView(makeBtn("✂️ Crop & Edit", "#E62A2A3B", textSp = 12.5f, heightDp = 38, radDp = 19) {
            openSnapseedEditor(currentShot())
        }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(38)).apply { rightMargin = dp(10) }
        })
        stageQuickRow.addView(makeBtn("🖨️ Print Photo", "#E61B7358", textSp = 12.5f, heightDp = 38, radDp = 19) {
            showPrintHub(TAB_PRINT)
        })
        stageFrame.addView(stageQuickRow)
        mainCol.addView(stageFrame)

        // --- Clean Bottom Dock: [LIVE] · (Shutter) · [🖨️ Modes] ---
        val bottomDock = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundColor(Color.parseColor("#14141A"))
            setPadding(dp(16), dp(10), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        counterText = TextView(activity).apply {
            text = "0 / 0 · Swipe to browse"
            textSize = 11.5f
            setTextColor(Color.parseColor("#A5A1AD"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(8))
        }
        bottomDock.addView(counterText)

        val controlsRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        liveViewToggleBtn = Button(activity).apply {
            text = "LIVE\nOff"
            textSize = 12f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#D4D1DC"))
            background = pillBg("#242430", 14)
            layoutParams = LinearLayout.LayoutParams(0, dp(52), 1f)
            setOnClickListener { toggleLiveView() }
        }
        controlsRow.addView(liveViewToggleBtn)

        val shutterWrap = FrameLayout(activity).apply {
            layoutParams = LinearLayout.LayoutParams(dp(82), dp(82)).apply {
                leftMargin = dp(16)
                rightMargin = dp(16)
            }
        }
        shutterBtn = Button(activity).apply {
            text = ""
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.WHITE)
                setStroke(dp(4), Color.parseColor("#C93D27"))
            }
            layoutParams = FrameLayout.LayoutParams(dp(72), dp(72), Gravity.CENTER)
            setOnClickListener { onShutterClicked() }
        }
        shutterWrap.addView(shutterBtn)
        controlsRow.addView(shutterWrap)

        modesDockBtn = Button(activity).apply {
            text = "🖨️ Modes\nManual"
            textSize = 12f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = pillBg("#242430", 14)
            layoutParams = LinearLayout.LayoutParams(0, dp(52), 1f)
            setOnClickListener {
                val tab = when {
                    printerMgr.pendingQueueCount() > 0 -> TAB_QUEUE
                    printerMgr.autoPrintEnabled -> TAB_AUTO
                    shots.isNotEmpty() -> TAB_PRINT
                    else -> TAB_PRINTERS
                }
                showPrintHub(tab)
            }
        }
        controlsRow.addView(modesDockBtn)
        bottomDock.addView(controlsRow)
        mainCol.addView(bottomDock)

        studioRoot.addView(mainCol)

        // Build Dedicated Overlays
        buildPrintHubOverlay()
        buildSnapseedEditorOverlay()
        buildCameraModal()

        studioRoot.addView(printHubBackdrop)
        studioRoot.addView(editorOverlay)
        studioRoot.addView(cameraModalBackdrop)

        return studioRoot
    }

    // =========================================================================
    // 4-TAB PRINTING PROCESSES HUB ([🖨️ Print] [⚡ Auto] [📋 Queue] [📡 Printers])
    // =========================================================================

    private fun buildPrintHubOverlay() {
        printHubBackdrop = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#B8000000"))
            visibility = View.GONE
            isClickable = true
            setOnClickListener { visibility = View.GONE }
        }

        val maxH = (activity.resources.displayMetrics.heightPixels * 0.86f).toInt()
        val sheet = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#181822", 22)
            setPadding(dp(16), dp(14), dp(16), dp(18))
            isClickable = true
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
        }

        // Top Title + Close
        val head = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        head.addView(TextView(activity).apply {
            text = "🖨️ Printing Center"
            textSize = 18f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        head.addView(makeBtn("✕", "#2B2B38", heightDp = 34, radDp = 17) { printHubBackdrop.visibility = View.GONE }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(34), dp(34))
        })
        sheet.addView(head)

        // Clean 4-Tab Segmented Mode Bar
        val tabBar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            background = pillBg("#101017", 14)
            setPadding(dp(4), dp(4), dp(4), dp(4))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(10)
                bottomMargin = dp(10)
            }
        }
        hubTabBtns.clear()
        val tabLabels = listOf("🖨️ Print", "⚡ Auto", "📋 Queue", "📡 Printers")
        tabLabels.forEachIndexed { idx, lbl ->
            val b = Button(activity).apply {
                text = lbl
                textSize = 11.5f
                isAllCaps = false
                setTypeface(typeface, Typeface.BOLD)
                setPadding(dp(4), 0, dp(4), 0)
                layoutParams = LinearLayout.LayoutParams(0, dp(36), 1f).apply {
                    if (idx > 0) leftMargin = dp(4)
                }
                setOnClickListener { selectHubTab(idx) }
            }
            hubTabBtns.add(b)
            tabBar.addView(b)
        }
        sheet.addView(tabBar)

        // Scrollable Tab Body Container
        val scroll = ScrollView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, maxH - dp(125))
        }
        val bodyWrap = FrameLayout(activity).apply {
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        tabPrintPane = buildTabPrintPane()
        tabAutoPane = buildTabAutoPane()
        tabQueuePane = buildTabQueuePane()
        tabPrintersPane = buildTabPrintersPane()

        bodyWrap.addView(tabPrintPane)
        bodyWrap.addView(tabAutoPane)
        bodyWrap.addView(tabQueuePane)
        bodyWrap.addView(tabPrintersPane)
        scroll.addView(bodyWrap)
        sheet.addView(scroll)
        printHubBackdrop.addView(sheet)
    }

    // --- TAB 0: Instant Print (Single Photo) ---
    private fun buildTabPrintPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        // Preview + Quick Edit Row
        val topRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        instPreview = ImageView(activity).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            background = pillBg("#0D0D12", 12)
            layoutParams = LinearLayout.LayoutParams(dp(96), dp(124)).apply { rightMargin = dp(12) }
            setOnClickListener { openSnapseedEditor(instShot ?: currentShot()) }
        }
        topRow.addView(instPreview)

        val infoCol = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        instMetaTxt = TextView(activity).apply {
            text = "No photo selected yet"
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }
        infoCol.addView(instMetaTxt)

        infoCol.addView(makeBtn("✂️ Reframe, Crop & Tune", "#4F46E5", textSp = 12.5f, heightDp = 38, radDp = 10) {
            openSnapseedEditor(instShot ?: currentShot())
        }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(38)).apply { topMargin = dp(8) }
        })

        val ovRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) }
        }
        ovRow.addView(makeBtn("🖼️ PNG Frame", "#2C2C3C", textSp = 12f, heightDp = 34, radDp = 9) {
            callbacks.onPickOverlayPng()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f).apply { rightMargin = dp(6) }
        })
        ovRow.addView(makeBtn("Clear", "#262632", textSp = 12f, heightDp = 34, radDp = 9) {
            printerMgr.activeOverlayPath = ""
            printerMgr.savePrefs()
            refreshStage()
            refreshHubUi()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(68), dp(34))
        })
        infoCol.addView(ovRow)

        instOverlayTxt = TextView(activity).apply {
            text = "Frame: None"
            textSize = 11f
            setTextColor(Color.parseColor("#9A95A5"))
            setPadding(0, dp(4), 0, 0)
        }
        infoCol.addView(instOverlayTxt)
        topRow.addView(infoCol)
        pane.addView(topRow)

        // Active Printer Shortcut Chip
        instPrinterChip = makeBtn("🖨️ Choose Printer", "#232332", textSp = 12.5f, heightDp = 40, radDp = 10) {
            selectHubTab(TAB_PRINTERS)
        }.apply {
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(40)).apply { topMargin = dp(12) }
        }
        pane.addView(instPrinterChip)

        // Copies Stepper Row
        val copyRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = pillBg("#20202C", 12)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) }
        }
        copyRow.addView(TextView(activity).apply {
            text = "Copies"
            textSize = 14f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        copyRow.addView(makeBtn("−", "#2F2F40", textSp = 18f, heightDp = 36, radDp = 10) {
            instCopies = (instCopies - 1).coerceAtLeast(1)
            printerMgr.defaultCopies = instCopies
            printerMgr.savePrefs()
            refreshTabPrint()
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(42), dp(36)) })
        instCopiesTxt = TextView(activity).apply {
            text = "1"
            textSize = 17f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(44), ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        copyRow.addView(instCopiesTxt)
        copyRow.addView(makeBtn("+", "#2F2F40", textSp = 18f, heightDp = 36, radDp = 10) {
            instCopies = (instCopies + 1).coerceAtMost(10)
            printerMgr.defaultCopies = instCopies
            printerMgr.savePrefs()
            refreshTabPrint()
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(42), dp(36)) })
        pane.addView(copyRow)

        // Paper Size Horizontal Strip
        pane.addView(TextView(activity).apply {
            text = "Paper Size"
            textSize = 11.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#9A95A5"))
            setPadding(0, dp(10), 0, dp(5))
        })
        val pScroll = HorizontalScrollView(activity).apply { isHorizontalScrollBarEnabled = false }
        instPaperRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        pScroll.addView(instPaperRow)
        pane.addView(pScroll)

        // Crystal-Clear 2-Button Action Row: [🖨️ Print Now] + [➕ Add to Queue]
        val ctaRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(14) }
        }
        ctaRow.addView(makeBtn("🖨️ Print Now", "#2EA66B", textSp = 15f, heightDp = 50, radDp = 12) {
            dispatchCurrentShot(forcePrintNow = true)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(50), 1.35f).apply { rightMargin = dp(8) }
        })
        ctaRow.addView(makeBtn("➕ Add to Queue", "#D97706", textSp = 13.5f, heightDp = 50, radDp = 12) {
            dispatchCurrentShot(forcePrintNow = false)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(50), 1f)
        })
        pane.addView(ctaRow)

        pane.addView(makeBtn("💻 Send to Laptop Photographer Desk", "#252736", textSp = 12.5f, heightDp = 40, radDp = 10) {
            val s = instShot ?: currentShot()
            if (s == null) {
                Toast.makeText(activity, "Take a photo first", Toast.LENGTH_SHORT).show()
            } else {
                callbacks.onSendPhotoToLaptopDesk(s.file, s.edit)
                printHubBackdrop.visibility = View.GONE
            }
        }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(40)).apply { topMargin = dp(8) }
        })

        return pane
    }

    // --- TAB 1: Auto-Print Mode (Dedicated Hands-Free Workflow) ---
    private fun buildTabAutoPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        autoMasterCard = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg("#20202C", 14)
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        val mCol = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(10) }
        }
        mCol.addView(TextView(activity).apply {
            text = "⚡ Auto-Print Every New Shot"
            textSize = 15.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
        })
        autoStatusTxt = TextView(activity).apply {
            text = "OFF — photos wait until you tap Print."
            textSize = 12f
            setTextColor(Color.parseColor("#B5AFC4"))
            setPadding(0, dp(4), 0, 0)
        }
        mCol.addView(autoStatusTxt)
        @SuppressLint("UseSwitchCompatOrMaterialCode")
        autoMasterSwitch = Switch(activity).apply {
            setOnCheckedChangeListener { _, isChecked ->
                if (printerMgr.autoPrintEnabled == isChecked) return@setOnCheckedChangeListener
                printerMgr.autoPrintEnabled = isChecked
                printerMgr.savePrefs()
                refreshTopPills()
                refreshTabAuto()
                if (isChecked && printerMgr.activeTarget == null) {
                    Toast.makeText(activity, "Connect a printer in the Printers tab", Toast.LENGTH_SHORT).show()
                    selectHubTab(TAB_PRINTERS)
                }
            }
        }
        autoMasterCard.addView(mCol)
        autoMasterCard.addView(autoMasterSwitch)
        pane.addView(autoMasterCard)

        autoPrinterChip = makeBtn("🖨️ Target Printer", "#232332", textSp = 12.5f, heightDp = 42, radDp = 10) {
            selectHubTab(TAB_PRINTERS)
        }.apply {
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42)).apply { topMargin = dp(12) }
        }
        pane.addView(autoPrinterChip)

        pane.addView(TextView(activity).apply {
            text = "Auto-Print Copies per Shot"
            textSize = 12f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#9A95A5"))
            setPadding(0, dp(12), 0, dp(6))
        })
        autoCopiesRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        pane.addView(autoCopiesRow)

        pane.addView(TextView(activity).apply {
            text = "Default Paper Size"
            textSize = 12f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#9A95A5"))
            setPadding(0, dp(12), 0, dp(6))
        })
        val apScroll = HorizontalScrollView(activity).apply { isHorizontalScrollBarEnabled = false }
        autoPaperRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        apScroll.addView(autoPaperRow)
        pane.addView(apScroll)

        // Overlay Frame Card
        val ovCard = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg("#20202C", 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12) }
        }
        autoOverlayTxt = TextView(activity).apply {
            text = "Event PNG Frame: None"
            textSize = 12.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        ovCard.addView(autoOverlayTxt)
        ovCard.addView(makeBtn("Pick Frame", "#4F46E5", textSp = 12f, heightDp = 34, radDp = 9) { callbacks.onPickOverlayPng() })
        pane.addView(ovCard)

        return pane
    }

    // --- TAB 2: Print Queue Manager ---
    private fun buildTabQueuePane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        queueSummaryTxt = TextView(activity).apply {
            text = "Queue is empty"
            textSize = 12.5f
            setTextColor(Color.parseColor("#B5AFC4"))
            setPadding(0, 0, 0, dp(10))
        }
        pane.addView(queueSummaryTxt)

        val actRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
        }
        queuePrintAllBtn = makeBtn("▶ Print All", "#2EA66B", textSp = 12.5f, heightDp = 40, radDp = 10) {
            printerMgr.printAllQueued()
            refreshTabQueue()
            refreshTopPills()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(40), 1.2f).apply { rightMargin = dp(6) }
        }
        queueRetryFailedBtn = makeBtn("🔄 Retry Failed", "#D97706", textSp = 12f, heightDp = 40, radDp = 10) {
            printerMgr.retryAllFailed()
            refreshTabQueue()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f).apply { rightMargin = dp(6) }
        }
        val clearBtn = makeBtn("🧹 Clear", "#2B2B38", textSp = 12f, heightDp = 40, radDp = 10) {
            printerMgr.clearCompletedJobs()
            refreshTabQueue()
            refreshTopPills()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(80), dp(40))
        }
        actRow.addView(queuePrintAllBtn)
        actRow.addView(queueRetryFailedBtn)
        actRow.addView(clearBtn)
        pane.addView(actRow)

        queueListBox = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        pane.addView(queueListBox)
        return pane
    }

    // --- TAB 3: Auto-Connect Printers Hub ---
    private fun buildTabPrintersPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        printersStatusTxt = TextView(activity).apply {
            text = "Scanning Wi-Fi Direct (Epson L8050, Canon SELPHY), Wi-Fi LAN, USB OTG, Bluetooth & Laptop…"
            textSize = 12f
            setTextColor(Color.parseColor("#B5AFC4"))
            setPadding(0, 0, 0, dp(10))
        }
        pane.addView(printersStatusTxt)

        val btnRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
        }
        btnRow.addView(makeBtn("🔄 Scan All", "#1D4ED8", textSp = 12f, heightDp = 38, radDp = 10) {
            printerMgr.startAutoDiscovery { mainHandler.post { refreshTabPrinters(); refreshTopPills() } }
            refreshTabPrinters()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply { rightMargin = dp(6) } })
        btnRow.addView(makeBtn("📷 Station QR", "#C93D27", textSp = 12f, heightDp = 38, radDp = 10) {
            printHubBackdrop.visibility = View.GONE
            callbacks.onLaunchQrScanner()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(38), 1.1f).apply { rightMargin = dp(6) } })
        btnRow.addView(makeBtn("➕ IP", "#2B2B38", textSp = 12f, heightDp = 38, radDp = 10) {
            promptAddPrinterIp()
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(64), dp(38)) })
        pane.addView(btnRow)

        printersListBox = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        pane.addView(printersListBox)
        return pane
    }

    private fun selectHubTab(idx: Int) {
        activeHubTab = idx
        tabPrintPane.visibility = if (idx == TAB_PRINT) View.VISIBLE else View.GONE
        tabAutoPane.visibility = if (idx == TAB_AUTO) View.VISIBLE else View.GONE
        tabQueuePane.visibility = if (idx == TAB_QUEUE) View.VISIBLE else View.GONE
        tabPrintersPane.visibility = if (idx == TAB_PRINTERS) View.VISIBLE else View.GONE
        refreshHubUi()
    }

    private fun refreshHubUi() {
        if (!::printHubBackdrop.isInitialized) return
        val qCnt = printerMgr.pendingQueueCount()
        val labels = listOf(
            "🖨️ Print",
            if (printerMgr.autoPrintEnabled) "⚡ Auto ●" else "⚡ Auto",
            if (qCnt > 0) "📋 Queue ($qCnt)" else "📋 Queue",
            "📡 Printers"
        )
        hubTabBtns.forEachIndexed { i, btn ->
            btn.text = labels[i]
            val active = i == activeHubTab
            btn.background = pillBg(if (active) "#C93D27" else "#101017", 10)
            btn.setTextColor(if (active) Color.WHITE else Color.parseColor("#A5A1AD"))
        }
        when (activeHubTab) {
            TAB_PRINT -> refreshTabPrint()
            TAB_AUTO -> refreshTabAuto()
            TAB_QUEUE -> refreshTabQueue()
            TAB_PRINTERS -> refreshTabPrinters()
        }
    }

    private fun refreshTabPrint() {
        val shot = instShot ?: currentShot()
        instShot = shot
        if (shot == null) {
            instMetaTxt.text = "No photo captured yet"
            instPreview.setImageDrawable(null)
        } else {
            val edTag = if (shot.edit.hasAnyEdits()) " · ✨ Edited" else ""
            instMetaTxt.text = "Shot ${shot.timeStr}$edTag"
            val gen = sheetRenderGen.incrementAndGet()
            val ovPath = printerMgr.activeOverlayPath
            val ed = shot.edit
            renderExec.execute {
                if (gen != sheetRenderGen.get()) return@execute
                val bmp = printerMgr.renderPreviewBitmap(shot.file, ed, ovPath, 420)
                mainHandler.post {
                    if (gen == sheetRenderGen.get() && bmp != null) instPreview.setImageBitmap(bmp)
                }
            }
        }

        instCopiesTxt.text = "$instCopies"
        instOverlayTxt.text = if (printerMgr.activeOverlayPath.isEmpty()) "Frame: None" else "Frame: Active ✓"
        val pr = printerMgr.activeTarget
        instPrinterChip.text = if (pr != null) "🖨️ ${pr.name} (${pr.badge()})  ▸ Change" else "🖨️ No printer connected — Tap to Auto-Connect ▸"

        instPaperRow.removeAllViews()
        for (p in printerMgr.paperSizes) {
            val active = p.key == instPaperKey
            instPaperRow.addView(makeBtn(p.label, if (active) "#C93D27" else "#262634", textSp = 11.5f, heightDp = 34, radDp = 9) {
                instPaperKey = p.key
                printerMgr.activePaperKey = p.key
                printerMgr.savePrefs()
                refreshTabPrint()
            }.apply {
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)).apply { rightMargin = dp(6) }
            })
        }
    }

    private fun refreshTabAuto() {
        val on = printerMgr.autoPrintEnabled
        autoMasterSwitch.isChecked = on
        autoMasterCard.background = pillBg(if (on) "#173D2D" else "#20202C", 14, if (on) "#2EA66B" else null)
        val pr = printerMgr.activeTarget
        val paper = printerMgr.paperFor(printerMgr.activePaperKey)
        autoStatusTxt.text = if (on) {
            if (pr != null && !pr.needsPin) {
                "ON — Every shutter click prints ${printerMgr.defaultCopies}× ${paper.label} to ${pr.name}"
            } else {
                "ON — Connect a printer in the Printers tab to start printing automatically!"
            }
        } else {
            "OFF — New shots appear on screen so you can Crop, Edit, or Print manually."
        }
        autoPrinterChip.text = if (pr != null) "🖨️ ${pr.name} (${pr.badge()})  ▸ Change" else "🖨️ Tap to Auto-Connect Printer ▸"
        autoOverlayTxt.text = if (printerMgr.activeOverlayPath.isEmpty()) "Event PNG Frame: None" else "Event PNG Frame: Active ✓"

        autoCopiesRow.removeAllViews()
        for (c in listOf(1, 2, 3, 4)) {
            val active = printerMgr.defaultCopies == c
            autoCopiesRow.addView(makeBtn("${c}×", if (active) "#2EA66B" else "#262634", textSp = 13f, heightDp = 38, radDp = 10) {
                printerMgr.defaultCopies = c
                instCopies = c
                printerMgr.savePrefs()
                refreshTabAuto()
            }.apply {
                layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply { if (c > 1) leftMargin = dp(6) }
            })
        }

        autoPaperRow.removeAllViews()
        for (p in printerMgr.paperSizes) {
            val active = p.key == printerMgr.activePaperKey
            autoPaperRow.addView(makeBtn(p.label, if (active) "#2EA66B" else "#262634", textSp = 11.5f, heightDp = 34, radDp = 9) {
                printerMgr.activePaperKey = p.key
                instPaperKey = p.key
                printerMgr.savePrefs()
                refreshTabAuto()
            }.apply {
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)).apply { rightMargin = dp(6) }
            })
        }
    }

    private fun refreshTabQueue() {
        val jobs = printerMgr.printQueue.toList()
        val pending = printerMgr.pendingQueueCount()
        val failed = printerMgr.failedQueueCount()
        queueSummaryTxt.text = when {
            jobs.isEmpty() -> "No print jobs yet. Use ➕ Add to Queue on any photo to batch-print here!"
            pending > 0 -> "$pending waiting/printing · $failed failed · ${jobs.size} total"
            failed > 0 -> "$failed failed job(s) — tap Retry Failed"
            else -> "All ${jobs.size} print job(s) finished!"
        }
        queuePrintAllBtn.isEnabled = pending > 0
        queuePrintAllBtn.alpha = if (pending > 0) 1f else 0.45f
        queueRetryFailedBtn.visibility = if (failed > 0) View.VISIBLE else View.GONE

        queueListBox.removeAllViews()
        for (j in jobs.take(40)) {
            val row = LinearLayout(activity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = pillBg("#222230", 12)
                setPadding(dp(12), dp(10), dp(10), dp(10))
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
            }
            val stTxt = when (j.status) {
                RovingPrinterManager.JobStatus.QUEUED -> "⏳ Queued"
                RovingPrinterManager.JobStatus.PRINTING -> "🖨️ Printing…"
                RovingPrinterManager.JobStatus.DONE -> "✅ Printed"
                RovingPrinterManager.JobStatus.FAILED -> "❌ ${j.error.ifEmpty { "Failed" }}"
            }
            row.addView(TextView(activity).apply {
                text = "${j.label} (${j.copies}× ${j.paperKey}) → ${j.target.name}\n$stTxt"
                textSize = 12f
                setTextColor(Color.WHITE)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            })
            if (j.status == RovingPrinterManager.JobStatus.FAILED || j.status == RovingPrinterManager.JobStatus.QUEUED) {
                row.addView(makeBtn(if (j.status == RovingPrinterManager.JobStatus.FAILED) "Retry" else "Print", "#2EA66B", textSp = 11.5f, heightDp = 32, radDp = 8) {
                    printerMgr.retryJob(j)
                    refreshTabQueue()
                }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)).apply { rightMargin = dp(6) } })
            }
            if (j.status != RovingPrinterManager.JobStatus.PRINTING) {
                row.addView(makeBtn("✕", "#3A2830", textSp = 12f, heightDp = 32, radDp = 8) {
                    printerMgr.removeJob(j)
                    refreshTabQueue()
                    refreshTopPills()
                }.apply { layoutParams = LinearLayout.LayoutParams(dp(34), dp(32)) })
            }
            queueListBox.addView(row)
        }
    }

    private fun refreshTabPrinters() {
        val targets = printerMgr.getDiscoveredTargets()
        val activeId = printerMgr.activeTarget?.id ?: ""
        printersStatusTxt.text = when {
            printerMgr.isScanning() -> "🔍 Auto-discovering Wi-Fi Direct (Epson L8050, Canon SELPHY, Brother), Wi-Fi LAN, USB OTG, Bluetooth & Laptop Stations…"
            targets.isEmpty() -> "No printers found yet. Join Epson/SELPHY Wi-Fi Direct or booth Wi-Fi, plug USB OTG, pair Bluetooth, or tap Scan Station QR."
            else -> "Found ${targets.size} printer(s). Tap one to connect — auto-reconnects automatically!"
        }
        printersListBox.removeAllViews()
        for (t in targets) {
            val selected = t.id == activeId
            val b = Button(activity).apply {
                val mark = if (selected) "✓ " else ""
                text = "$mark${t.name}\n${t.badge()} · ${t.address}"
                textSize = 12.5f
                isAllCaps = false
                gravity = Gravity.START or Gravity.CENTER_VERTICAL
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.WHITE)
                background = pillBg(if (selected) "#1B7358" else "#232332", 12)
                setPadding(dp(14), dp(10), dp(14), dp(10))
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
                setOnClickListener {
                    if (t.kind == RovingPrinterManager.TargetKind.LAPTOP_STATION && t.needsPin) {
                        promptStationPin(t)
                    } else {
                        printerMgr.selectTarget(t)
                        Toast.makeText(activity, "✅ Connected: ${t.name}", Toast.LENGTH_SHORT).show()
                        refreshTabPrinters()
                        refreshTopPills()
                    }
                }
            }
            printersListBox.addView(b)
        }
    }

    private fun dispatchCurrentShot(forcePrintNow: Boolean) {
        val shot = instShot ?: currentShot()
        if (shot == null) {
            Toast.makeText(activity, "Take a photo first!", Toast.LENGTH_SHORT).show()
            return
        }
        val targetPr = printerMgr.activeTarget
        if (targetPr == null || targetPr.needsPin) {
            Toast.makeText(activity, if (targetPr?.needsPin == true) "Enter the 6-digit Print Station PIN first" else "Connect a printer first", Toast.LENGTH_SHORT).show()
            selectHubTab(TAB_PRINTERS)
            return
        }
        val prevHold = printerMgr.holdQueueManual
        printerMgr.holdQueueManual = !forcePrintNow
        printerMgr.enqueuePrint(
            sourceFile = shot.file,
            label = "Shot ${shot.timeStr}",
            copies = instCopies,
            paperKey = instPaperKey,
            brightness = shot.edit.exposure,
            overlayPath = printerMgr.activeOverlayPath,
            forcePrintNow = forcePrintNow,
            edit = shot.edit
        )
        printerMgr.holdQueueManual = prevHold
        if (forcePrintNow) {
            printHubBackdrop.visibility = View.GONE
        } else {
            Toast.makeText(activity, "➕ Added to Print Queue (${printerMgr.pendingQueueCount()} queued)", Toast.LENGTH_SHORT).show()
            selectHubTab(TAB_QUEUE)
        }
        refreshTopPills()
    }

    // =========================================================================
    // SNAPSEED-STYLE FULL-SCREEN REFRAME, CROP & TUNE EDITOR
    // =========================================================================

    @SuppressLint("ClickableViewAccessibility")
    private fun buildSnapseedEditorOverlay() {
        editorOverlay = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#0B0B0F"))
            visibility = View.GONE
            isClickable = true
            isFocusable = true
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }

        val col = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }

        // Top Bar: [Cancel] · [👁 Hold] · [↺ Reset] · [✓ Done] · [🖨️ Print]
        val topBar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#14141B"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
        }
        topBar.addView(makeBtn("Cancel", "#252532", textSp = 12f, heightDp = 36, radDp = 10) {
            editorOverlay.visibility = View.GONE
        }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)).apply { rightMargin = dp(6) } })

        val compareBtn = makeBtn("👁 Hold", "#252532", textSp = 12f, heightDp = 36, radDp = 10) { }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)).apply { rightMargin = dp(6) }
            setOnTouchListener { _, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> { cropCanvas.comparingOriginal = true; true }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> { cropCanvas.comparingOriginal = false; true }
                    else -> false
                }
            }
        }
        topBar.addView(compareBtn)

        topBar.addView(makeBtn("↺", "#252532", textSp = 14f, heightDp = 36, radDp = 10) {
            editorDraft = PhotoEdit()
            cropCanvas.edit = editorDraft
            lookSel = -1; lookSkinOpen = false
            syncEditorControls()
            refreshLookPane()
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(38), dp(36)) })

        topBar.addView(View(activity).apply { layoutParams = LinearLayout.LayoutParams(0, 1, 1f) })

        topBar.addView(makeBtn("✓ Save", "#1B7358", textSp = 12f, heightDp = 36, radDp = 10) {
            commitEditorChanges(openPrintAfter = false)
        }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)).apply { rightMargin = dp(6) } })

        topBar.addView(makeBtn("🖨️ Print", "#C93D27", textSp = 12f, heightDp = 36, radDp = 10) {
            commitEditorChanges(openPrintAfter = true)
        })
        col.addView(topBar)

        // Interactive Snapseed Crop & Reframe Canvas
        cropCanvas = SnapseedCropCanvasView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
            onEditChanged = { updated ->
                editorDraft = updated
            }
        }
        col.addView(cropCanvas)

        // Bottom Controls Dock (2-Tab Switcher: [✂️ Crop & Reframe] | [🎨 Tune & Presets])
        val bottomBox = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#14141C"))
            setPadding(dp(14), dp(10), dp(14), dp(14))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        val tabRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            background = pillBg("#0D0D13", 12)
            setPadding(dp(4), dp(4), dp(4), dp(4))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) }
        }
        editorTabCropBtn = makeBtn("✂️ Crop & Reframe", "#C93D27", textSp = 12.5f, heightDp = 34, radDp = 9) { selectEditorTab(0) }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f).apply { rightMargin = dp(4) }
        }
        editorTabTuneBtn = makeBtn("🎨 Tune", "#0D0D13", textSp = 12.5f, heightDp = 34, radDp = 9) { selectEditorTab(1) }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f).apply { rightMargin = dp(4) }
        }
        editorTabLookBtn = makeBtn("✨ Skin & Masks", "#0D0D13", textSp = 12.5f, heightDp = 34, radDp = 9) { selectEditorTab(2) }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f)
        }
        tabRow.addView(editorTabCropBtn)
        tabRow.addView(editorTabTuneBtn)
        tabRow.addView(editorTabLookBtn)
        bottomBox.addView(tabRow)

        // Pane 0: Crop & Reframe Controls
        editorCropPane = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        editorLookPane = buildLookPane()
        editorCropPane.addView(TextView(activity).apply {
            text = "Pinch to zoom · Drag with 1 finger to reframe · Double-tap to zoom"
            textSize = 11f
            setTextColor(Color.parseColor("#9A95A5"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(8))
        })

        val xformRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
        }
        xformRow.addView(makeBtn("↻ 90°", "#252534", textSp = 12f, heightDp = 36, radDp = 9) {
            editorDraft = editorDraft.copy(rotate90 = (editorDraft.rotate90 + 90) % 360)
            cropCanvas.edit = editorDraft
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(36), 1f).apply { rightMargin = dp(6) } })
        xformRow.addView(makeBtn("⇄ Flip", "#252534", textSp = 12f, heightDp = 36, radDp = 9) {
            editorDraft = editorDraft.copy(flipH = !editorDraft.flipH)
            cropCanvas.edit = editorDraft
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(36), 1f).apply { rightMargin = dp(6) } })
        xformRow.addView(makeBtn("Reset Crop", "#252534", textSp = 12f, heightDp = 36, radDp = 9) {
            editorDraft = editorDraft.resetCrop()
            cropCanvas.edit = editorDraft
            syncEditorControls()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(36), 1f) })
        editorCropPane.addView(xformRow)

        straightenLabel = TextView(activity).apply {
            text = "📐 Straighten: 0.0°"
            textSize = 11.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#E2DFEA"))
        }
        editorCropPane.addView(straightenLabel)
        straightenSeek = SeekBar(activity).apply {
            max = 300 // -15.0 .. +15.0 deg in 0.1 deg steps
            progress = 150
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (editorSyncingUi) return
                    val deg = (progress - 150) / 10f
                    straightenLabel.text = String.format(Locale.US, "📐 Straighten: %+.1f°", deg)
                    editorDraft = editorDraft.copy(straightenDeg = deg)
                    cropCanvas.edit = editorDraft
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {}
            })
        }
        editorCropPane.addView(straightenSeek)

        val aspectScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) }
        }
        aspectChipsRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        aspectScroll.addView(aspectChipsRow)
        editorCropPane.addView(aspectScroll)
        bottomBox.addView(editorCropPane)

        // Pane 1: Tune & Presets Controls
        editorTunePane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
        }
        val tuneScroll = ScrollView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(200))
        }
        val tuneCol = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }

        val pScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
        }
        presetChipsRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        pScroll.addView(presetChipsRow)
        tuneCol.addView(pScroll)

        tuneSeekBars.clear()
        fun addTuneSlider(key: String, title: String, minVal: Int, maxVal: Int, onChange: (Int) -> Unit) {
            val lbl = TextView(activity).apply {
                text = "$title: 0"
                textSize = 11.5f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#E2DFEA"))
            }
            val sb = SeekBar(activity).apply {
                max = maxVal - minVal
                progress = -minVal
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(s: SeekBar?, p: Int, fromUser: Boolean) {
                        if (editorSyncingUi) return
                        val v = p + minVal
                        lbl.text = "$title: ${if (v > 0) "+$v" else "$v"}"
                        onChange(v)
                        cropCanvas.edit = editorDraft
                    }
                    override fun onStartTrackingTouch(s: SeekBar?) {}
                    override fun onStopTrackingTouch(s: SeekBar?) {}
                })
            }
            tuneSeekBars[key] = lbl to sb
            tuneCol.addView(lbl)
            tuneCol.addView(sb)
        }
        addTuneSlider("exposure", "☀️ Exposure", -30, 40) { v -> editorDraft = editorDraft.copy(exposure = v, presetKey = "custom") }
        addTuneSlider("contrast", "◐ Contrast", -30, 40) { v -> editorDraft = editorDraft.copy(contrast = v, presetKey = "custom") }
        addTuneSlider("shadows", "🌗 Shadows Lift", 0, 40) { v -> editorDraft = editorDraft.copy(shadows = v, presetKey = "custom") }
        addTuneSlider("saturation", "🎨 Saturation", -50, 50) { v -> editorDraft = editorDraft.copy(saturation = v, presetKey = "custom") }
        addTuneSlider("warmth", "🌡️ Warmth", -30, 30) { v -> editorDraft = editorDraft.copy(warmth = v, presetKey = "custom") }

        val defRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(6), 0, 0)
        }
        defRow.addView(TextView(activity).apply {
            text = "Apply this tone to all new shots"
            textSize = 12f
            setTextColor(Color.parseColor("#C8C4D4"))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        @SuppressLint("UseSwitchCompatOrMaterialCode")
        applyDefaultsSwitch = Switch(activity).apply {
            isChecked = applyToneToNewShots
            setOnCheckedChangeListener { _, checked ->
                applyToneToNewShots = checked
                if (checked) defaultToneTemplate = editorDraft.copy(deskLook = DeskLook.forNewShots(editorDraft.deskLook))
            }
        }
        defRow.addView(applyDefaultsSwitch)
        tuneCol.addView(defRow)

        tuneScroll.addView(tuneCol)
        editorTunePane.addView(tuneScroll)
        bottomBox.addView(editorTunePane)
        bottomBox.addView(editorLookPane)

        col.addView(bottomBox)
        editorOverlay.addView(col)
    }

    private fun selectEditorTab(idx: Int) {
        editorCropPane.visibility = if (idx == 0) View.VISIBLE else View.GONE
        editorTunePane.visibility = if (idx == 1) View.VISIBLE else View.GONE
        editorTabCropBtn.background = pillBg(if (idx == 0) "#C93D27" else "#0D0D13", 9)
        editorTunePane.visibility = if (idx == 1) View.VISIBLE else View.GONE
        editorTabTuneBtn.background = pillBg(if (idx == 1) "#C93D27" else "#0D0D13", 9)
        editorLookPane.visibility = if (idx == 2) View.VISIBLE else View.GONE
        editorTabLookBtn.background = pillBg(if (idx == 2) "#C93D27" else "#0D0D13", 9)
        lookTab = idx == 2
        if (lookTab) refreshLookPane() else updateLookTouch()
    }

    private fun syncEditorControls() {
        editorSyncingUi = true
        try {
            straightenSeek.progress = ((editorDraft.straightenDeg * 10f).toInt() + 150).coerceIn(0, 300)
            straightenLabel.text = String.format(Locale.US, "📐 Straighten: %+.1f°", editorDraft.straightenDeg)

            fun setTune(key: String, title: String, value: Int, minVal: Int) {
                val pair = tuneSeekBars[key] ?: return
                pair.first.text = "$title: ${if (value > 0) "+$value" else "$value"}"
                pair.second.progress = (value - minVal).coerceIn(0, pair.second.max)
            }
            setTune("exposure", "☀️ Exposure", editorDraft.exposure, -30)
            setTune("contrast", "◐ Contrast", editorDraft.contrast, -30)
            setTune("shadows", "🌗 Shadows Lift", editorDraft.shadows, 0)
            setTune("saturation", "🎨 Saturation", editorDraft.saturation, -50)
            setTune("warmth", "🌡️ Warmth", editorDraft.warmth, -30)
            applyDefaultsSwitch.isChecked = applyToneToNewShots

            aspectChipsRow.removeAllViews()
            val aspects = listOf("frame" to "Frame", "4x6" to "4×6", "2x6" to "2×6", "5x7" to "5×7", "1x1" to "1:1", "3x4" to "3:4", "16x9" to "16:9")
            for ((k, lbl) in aspects) {
                val active = editorDraft.aspectKey == k
                aspectChipsRow.addView(makeBtn(lbl, if (active) "#4F46E5" else "#252534", textSp = 11.5f, heightDp = 32, radDp = 9) {
                    editorDraft = editorDraft.copy(aspectKey = k, panX = 0f, panY = 0f)
                    cropCanvas.edit = editorDraft
                    syncEditorControls()
                }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)).apply { rightMargin = dp(6) } })
            }

            presetChipsRow.removeAllViews()
            // The laptop Photographer Desk's "My presets" come first: one tap. The phone shows a close version; the laptop
            // applies the full preset (skin tone, noise, highlights) when the photo is sent to the desk.
            for (lp in callbacks.deskEditPresets()) {
                val active = editorDraft.laptopPresetId() == lp.id
                presetChipsRow.addView(makeBtn("💻 " + lp.name, if (active) "#2EA66B" else "#3A2F5C", textSp = 11.5f, heightDp = 32, radDp = 9) {
                    editorDraft = editorDraft.withDeskPreset(lp.id, lp.adj)
                    cropCanvas.edit = editorDraft
                    syncEditorControls()
                    if (!deskPresetHintShown) {
                        deskPresetHintShown = true
                        Toast.makeText(activity, "Laptop preset: the laptop applies the full look when you Send to Desk", Toast.LENGTH_LONG).show()
                    }
                }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)).apply { rightMargin = dp(6) } })
            }
            val presets = listOf("none" to "Original", "airy" to "Bright & Airy", "pop" to "Event Pop", "warm" to "Warm Glow", "bw" to "B&W")
            for ((k, lbl) in presets) {
                val active = editorDraft.presetKey == k
                presetChipsRow.addView(makeBtn(lbl, if (active) "#2EA66B" else "#252534", textSp = 11.5f, heightDp = 32, radDp = 9) {
                    editorDraft = editorDraft.withPreset(k)
                    cropCanvas.edit = editorDraft
                    syncEditorControls()
                }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)).apply { rightMargin = dp(6) } })
            }
        } finally {
            editorSyncingUi = false
        }
    }

// =========================================================================
    // "✨ Skin & Masks" editor tab (look in PhotoEdit.deskLook, see RovingSkinMasks.kt; the laptop applies it)
    // =========================================================================

    private lateinit var lookSkinSwitch: Switch
    private lateinit var lookSkinBox: LinearLayout
    private lateinit var lookMaskChips: LinearLayout
    private lateinit var lookMaskPanel: LinearLayout
    private var lookSkinOpen = false
    private var lookSel = -1
    private var lookOverlay = false
    private var lookErase = false
    private var lookDrag = ""
    private var lookDragDx = 0f
    private var lookDragDy = 0f
    private var lookTab = false

    private fun lookObj(): org.json.JSONObject = DeskLook.parse(editorDraft.deskLook)

    private fun setLook(o: org.json.JSONObject) {
        val mk = o.optJSONArray("mk")
        if (mk != null && mk.length() == 0) o.remove("mk")
        editorDraft = editorDraft.copy(deskLook = if (o.length() == 0) "" else o.toString())
        cropCanvas.edit = editorDraft
    }

    private fun lookSeek(parent: LinearLayout, title: String, minV: Int, maxV: Int, value: Int, fmt: (Int) -> String, onChange: (Int) -> Unit) {
        val lbl = TextView(activity).apply {
            text = "$title: ${fmt(value)}"; textSize = 11.5f
            setTypeface(typeface, Typeface.BOLD); setTextColor(Color.parseColor("#E2DFEA"))
        }
        val sb = SeekBar(activity).apply {
            max = maxV - minV; progress = (value - minV).coerceIn(0, maxV - minV)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(s: SeekBar?, p: Int, fromUser: Boolean) {
                    if (!fromUser) return
                    val v = p + minV
                    lbl.text = "$title: ${fmt(v)}"
                    onChange(v)
                }
                override fun onStartTrackingTouch(s: SeekBar?) {}
                override fun onStopTrackingTouch(s: SeekBar?) { refreshLookChips() }
            })
        }
        parent.addView(lbl); parent.addView(sb)
    }

    private fun signed(v: Int) = if (v > 0) "+$v" else "$v"
    private fun pctOff(v: Int) = if (v > 0) "$v%" else "Off"

    private fun buildLookPane(): LinearLayout {
        val pane = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }
        val scroll = ScrollView(activity).apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(230)) }
        val col = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        col.addView(TextView(activity).apply {
            text = "The laptop applies skin & masks when you Send to Desk (this screen shows a close preview; phone prints don't include them)."
            textSize = 10.5f; setTextColor(Color.parseColor("#9A95A5")); setPadding(0, 0, 0, dp(6))
        })
        val skinRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        skinRow.addView(TextView(activity).apply {
            text = "✨ Skin tone enhance"; textSize = 13f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        @SuppressLint("UseSwitchCompatOrMaterialCode")
        val sw = Switch(activity).apply {
            setOnCheckedChangeListener { _, on ->
                if (editorSyncingUi) return@setOnCheckedChangeListener
                val o = lookObj()
                if (on) {
                    lookSkinOpen = true
                    if (!DeskLook.skinActive(o)) { o.put("skb", 35); o.put("sks", 40) }
                } else {
                    lookSkinOpen = false
                    DeskLook.SKIN_KEYS.forEach { o.remove(it[0] as String) }
                }
                setLook(o); refreshLookPane()
            }
        }
        lookSkinSwitch = sw
        skinRow.addView(sw)
        col.addView(skinRow)
        lookSkinBox = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        col.addView(lookSkinBox)

        col.addView(TextView(activity).apply {
            text = "🎭 Masks: change only part of the photo"; textSize = 13f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.WHITE)
            setPadding(0, dp(10), 0, dp(4))
        })
        val addScroll = HorizontalScrollView(activity).apply { isHorizontalScrollBarEnabled = false }
        val addRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        val kinds = listOf("p0" to "👤 Person", "p1" to "🏞 Background", "b" to "🖌 Brush", "r" to "◯ Radial", "l" to "▤ Linear", "c" to "🎨 Colour", "y" to "☀ Brightness")
        for ((k, label) in kinds) {
            addRow.addView(makeBtn(label, "#3A2F5C", textSp = 11.5f, heightDp = 32, radDp = 9) { addLookMask(k) }
                .apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)).apply { rightMargin = dp(6) } })
        }
        addScroll.addView(addRow)
        col.addView(addScroll)
        val chipScroll = HorizontalScrollView(activity).apply { isHorizontalScrollBarEnabled = false; setPadding(0, dp(6), 0, 0) }
        lookMaskChips = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        chipScroll.addView(lookMaskChips)
        col.addView(chipScroll)
        lookMaskPanel = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(6), 0, 0) }
        col.addView(lookMaskPanel)
        scroll.addView(col)
        pane.addView(scroll)

        cropCanvas.onLookTouch = { action, u, v -> onLookTouch(action, u, v) }
        return pane
    }

    private fun addLookMask(kind: String) {
        val o = lookObj(); val mk = DeskLook.masks(o)
        if (mk.length() >= DeskLook.MAX_MASKS) { Toast.makeText(activity, "Up to ${DeskLook.MAX_MASKS} masks on one photo", Toast.LENGTH_SHORT).show(); return }
        val m = org.json.JSONObject().put("t", kind.substring(0, 1)).put("a", org.json.JSONObject())
        when (kind) {
            "p1" -> m.put("i", 1)
            "b" -> m.put("s", org.json.JSONArray())
            "r" -> m.put("x", 0.5).put("y", 0.42).put("rx", 0.2).put("ry", 0.28).put("f", 50)
            "l" -> m.put("x0", 0.5).put("y0", 0.0).put("x1", 0.5).put("y1", 0.45)
            "c" -> m.put("tol", 30)
            "y" -> m.put("lo", 70).put("hi", 100)
        }
        mk.put(m)
        lookSel = mk.length() - 1; lookOverlay = kind != "p0" && kind != "p1"
        setLook(o); refreshLookPane()
        if (kind == "p0" || kind == "p1") Toast.makeText(activity, "The laptop's AI finds the people when the photo arrives. Move a slider below.", Toast.LENGTH_LONG).show()
    }

    private fun selectedLookMask(o: org.json.JSONObject): org.json.JSONObject? = o.optJSONArray("mk")?.optJSONObject(lookSel)

    private fun updateLookTouch() {
        val m = selectedLookMask(lookObj())
        cropCanvas.lookTouchActive = lookTab && m != null && "brlcy".indexOf(m.optString("t")) >= 0
        cropCanvas.selectedMask = if (lookTab) lookSel else -1
        cropCanvas.showMaskOverlay = lookOverlay
        cropCanvas.brushFeather = brushFeather
        cropCanvas.brushRadius = brushRadius
    }

    private var brushRadius = 0.04f
    private var brushFeather = 50

    private fun refreshLookChips() {
        if (!::lookMaskChips.isInitialized) return
        lookMaskChips.removeAllViews()
        val mk = lookObj().optJSONArray("mk") ?: org.json.JSONArray()
        if (lookSel >= mk.length()) lookSel = mk.length() - 1
        for (i in 0 until mk.length()) {
            val m = mk.optJSONObject(i) ?: continue
            val label = "${i + 1} · ${DeskLook.maskName(m)}" + (if (DeskLook.maskEffective(m)) "" else " (no change yet)")
            lookMaskChips.addView(makeBtn(label, if (i == lookSel) "#C93D27" else "#252534", textSp = 11.5f, heightDp = 30, radDp = 9) {
                lookSel = if (lookSel == i) -1 else i
                lookOverlay = lookSel >= 0 && mk.optJSONObject(i)?.optString("t") != "p"
                refreshLookPane()
            }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)).apply { rightMargin = dp(6) } })
        }
        updateLookTouch()
    }

    private fun refreshLookPane() {
        if (!::lookSkinBox.isInitialized) return
        val o = lookObj()
        val skinOn = DeskLook.skinActive(o) || lookSkinOpen
        editorSyncingUi = true
        try { lookSkinSwitch.isChecked = skinOn } finally { editorSyncingUi = false }
        lookSkinBox.removeAllViews()
        if (skinOn) for (k in DeskLook.SKIN_KEYS) {
            val key = k[0] as String
            val fmt: (Int) -> String = if (key == "sks" || key == "skc" || key == "skrd") ({ x: Int -> pctOff(x) }) else ({ x: Int -> signed(x) })
            lookSeek(lookSkinBox, k[1] as String, k[2] as Int, k[3] as Int, o.optInt(key, 0), fmt) { v ->
                val n = lookObj(); if (v != 0) n.put(key, v) else n.remove(key); setLook(n)
            }
        }
        refreshLookChips()
        lookMaskPanel.removeAllViews()
        val m = selectedLookMask(o) ?: return
        val t = m.optString("t")
        val row = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        fun small(label: String, on: Boolean, click: () -> Unit) = makeBtn(label, if (on) "#4F46E5" else "#252534", textSp = 11f, heightDp = 30, radDp = 9, onClick = click)
            .apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)).apply { rightMargin = dp(5) } }
        fun editSel(change: (org.json.JSONObject) -> Unit) { val n = lookObj(); selectedLookMask(n)?.let(change); setLook(n) }
        row.addView(small("⇄ Invert", m.optInt("i", 0) != 0) { editSel { sm -> if (sm.optInt("i", 0) != 0) sm.remove("i") else sm.put("i", 1) }; refreshLookPane() })
        if (t != "p") row.addView(small(if (lookOverlay) "◉ Overlay" else "○ Overlay", lookOverlay) { lookOverlay = !lookOverlay; refreshLookPane() })
        if (t == "b") {
            row.addView(small(if (lookErase) "⌫ Erasing" else "⌫ Erase", lookErase) { lookErase = !lookErase; refreshLookPane() })
            row.addView(small("↶ Undo", false) { editSel { s -> val arr = s.optJSONArray("s"); if (arr != null && arr.length() > 0) arr.remove(arr.length() - 1) }; refreshLookChips() })
        }
        row.addView(small("🗑 Delete", false) {
            val n = lookObj(); val arr = n.optJSONArray("mk"); if (arr != null && lookSel in 0 until arr.length()) arr.remove(lookSel)
            lookSel = -1; setLook(n); refreshLookPane()
        })
        lookMaskPanel.addView(HorizontalScrollView(activity).apply { isHorizontalScrollBarEnabled = false; addView(row) })
        lookMaskPanel.addView(TextView(activity).apply {
            textSize = 10.5f; setTextColor(Color.parseColor("#9A95A5")); setPadding(0, dp(4), 0, dp(4))
            text = when (t) {
                "p" -> "The laptop's AI finds the people when the photo arrives (no preview here)."
                "b" -> "Paint on the photo with one finger. Erase takes paint away."
                "r" -> "Drag inside the oval to move it, its edge to resize, or outside to draw a new one."
                "l" -> "Drag from where the change is strongest to where it fades out."
                "c" -> if (m.optJSONArray("col") == null) "Tap the photo on the colour to change." else "Tap again to pick another colour."
                else -> "Tap a spot to pick parts just as bright, or set Darkest / Brightest."
            }
        })
        val pct: (Int) -> String = { "$it%" }
        when (t) {
            "b" -> {
                lookSeek(lookMaskPanel, "Brush size", 1, 40, (brushRadius * 200).toInt(), pct) { v -> brushRadius = v.coerceAtLeast(1) / 200f; updateLookTouch() }
                lookSeek(lookMaskPanel, "Feather (soft edge)", 0, 100, brushFeather, pct) { v -> brushFeather = v; updateLookTouch() }
            }
            "r" -> lookSeek(lookMaskPanel, "Feather (soft edge)", 0, 100, m.optInt("f", 50), pct) { v -> editSel { it.put("f", v) } }
            "c" -> lookSeek(lookMaskPanel, "Range (how similar)", 0, 100, m.optInt("tol", 30), pct) { v -> editSel { it.put("tol", v) } }
            "y" -> {
                lookSeek(lookMaskPanel, "Darkest", 0, 100, m.optInt("lo", 70), pct) { v -> editSel { it.put("lo", v) } }
                lookSeek(lookMaskPanel, "Brightest", 0, 100, m.optInt("hi", 100), pct) { v -> editSel { it.put("hi", v) } }
            }
        }
        lookMaskPanel.addView(TextView(activity).apply { text = "Changes inside this mask only:"; textSize = 10.5f; setTextColor(Color.parseColor("#9A95A5")); setPadding(0, dp(6), 0, 0) })
        val a = m.optJSONObject("a") ?: org.json.JSONObject()
        for (k in DeskLook.MASK_KEYS) {
            val key = k[0] as String
            val fmt: (Int) -> String = if (key == "sp" || key == "n") ({ x: Int -> pctOff(x) }) else ({ x: Int -> signed(x) })
            lookSeek(lookMaskPanel, k[1] as String, k[2] as Int, k[3] as Int, a.optInt(key, 0), fmt) { v ->
                editSel { sm -> val aa = sm.optJSONObject("a") ?: org.json.JSONObject().also { sm.put("a", it) }; if (v != 0) aa.put(key, v) else aa.remove(key) }
            }
        }
    }

    /** Touches on the photo while a Brush / Radial / Linear / Colour / Brightness mask is picked (u, v: 0..1 of the photo). */
    private fun onLookTouch(action: Int, u: Float, v: Float) {
        val o = lookObj(); val m = selectedLookMask(o) ?: return
        val bmp = cropCanvas.photoBitmap ?: return
        val bw = bmp.width.toFloat(); val bh = bmp.height.toFloat()
        fun r4(x: Float) = Math.round(x * 10000.0) / 10000.0
        when (action) {
            MotionEvent.ACTION_DOWN -> {
                when (m.optString("t")) {
                    "b" -> {
                        val st = org.json.JSONArray().put(r4(brushRadius)).put(brushFeather).put(if (lookErase) 1 else 0).put(r4(u)).put(r4(v))
                        (m.optJSONArray("s") ?: org.json.JSONArray().also { m.put("s", it) }).put(st)
                        lookDrag = "b"; cropCanvas.brushHover = floatArrayOf(u, v)
                    }
                    "r" -> {
                        val rx = m.optDouble("rx", .2).toFloat().coerceAtLeast(0.01f); val ry = m.optDouble("ry", .2).toFloat().coerceAtLeast(0.01f)
                        val cx = m.optDouble("x", .5).toFloat(); val cy = m.optDouble("y", .5).toFloat()
                        val d = Math.hypot(((u - cx) / rx).toDouble(), ((v - cy) / ry).toDouble())
                        when {
                            d < 0.75 -> { lookDrag = "move"; lookDragDx = u - cx; lookDragDy = v - cy }
                            d < 1.3 -> lookDrag = "size"
                            else -> { m.put("x", r4(u)).put("y", r4(v)).put("rx", 0.01).put("ry", r4(0.01f * bw / bh)); lookDrag = "size" }
                        }
                    }
                    "l" -> { m.put("x0", r4(u)).put("y0", r4(v)).put("x1", r4(u)).put("y1", r4(v + 0.01f)); lookDrag = "l" }
                    "c", "y" -> {
                        val x0 = (u * bw).toInt().coerceIn(2, bmp.width - 3); val y0 = (v * bh).toInt().coerceIn(2, bmp.height - 3)
                        var sr = 0; var sg = 0; var sb = 0
                        for (dy in -2..2) for (dx in -2..2) { val p = bmp.getPixel(x0 + dx, y0 + dy); sr += (p shr 16) and 255; sg += (p shr 8) and 255; sb += p and 255 }
                        sr /= 25; sg /= 25; sb /= 25
                        if (m.optString("t") == "c") m.put("col", org.json.JSONArray().put(sr).put(sg).put(sb))
                        else { val yv = ((0.299 * sr + 0.587 * sg + 0.114 * sb) / 2.55).toInt(); m.put("lo", (yv - 15).coerceAtLeast(0)).put("hi", (yv + 15).coerceAtMost(100)) }
                        lookOverlay = true
                        setLook(o); refreshLookPane(); return
                    }
                }
            }
            MotionEvent.ACTION_MOVE -> {
                when (lookDrag) {
                    "b" -> {
                        cropCanvas.brushHover = floatArrayOf(u, v)
                        val s = m.optJSONArray("s") ?: return
                        val st = s.optJSONArray(s.length() - 1) ?: return
                        val lx = st.optDouble(st.length() - 2).toFloat(); val ly = st.optDouble(st.length() - 1).toFloat()
                        if (Math.hypot(((u - lx) * bw).toDouble(), ((v - ly) * bh).toDouble()) < brushRadius * maxOf(bw, bh) * 0.3) return
                        if (st.length() > 4000) return
                        st.put(r4(u)).put(r4(v))
                    }
                    "move" -> m.put("x", r4(u - lookDragDx)).put("y", r4(v - lookDragDy))
                    "size" -> m.put("rx", r4(abs(u - m.optDouble("x", .5).toFloat()).coerceAtLeast(0.01f))).put("ry", r4(abs(v - m.optDouble("y", .5).toFloat()).coerceAtLeast(0.01f)))
                    "l" -> m.put("x1", r4(u)).put("y1", r4(v))
                    else -> return
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                if (lookDrag.isEmpty()) return
                lookDrag = ""; cropCanvas.brushHover = null
                setLook(o); refreshLookChips(); return
            }
            else -> return
        }
        setLook(o)
    }

    private fun commitEditorChanges(openPrintAfter: Boolean) {
        val shot = editorShot
        if (shot != null) {
            shot.edit = editorDraft
            if (applyToneToNewShots) defaultToneTemplate = editorDraft.copy(deskLook = DeskLook.forNewShots(editorDraft.deskLook))
        }
        editorOverlay.visibility = View.GONE
        refreshStage()
        if (openPrintAfter) {
            showPrintHub(TAB_PRINT)
        } else {
            Toast.makeText(activity, "✓ Edit saved for printing!", Toast.LENGTH_SHORT).show()
        }
    }

    // =========================================================================
    // WIRELESS CAMERA MODAL
    // =========================================================================

    private fun buildCameraModal() {
        cameraModalBackdrop = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#B8000000"))
            visibility = View.GONE
            isClickable = true
            setOnClickListener { visibility = View.GONE }
        }
        val maxH = (activity.resources.displayMetrics.heightPixels * 0.82f).toInt()
        val sheet = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#181822", 22)
            setPadding(dp(16), dp(14), dp(16), dp(18))
            isClickable = true
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
        }

        val head = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        head.addView(TextView(activity).apply {
            text = "📡 Wireless Camera"
            textSize = 18f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        head.addView(makeBtn("🔄 Scan", "#1D4ED8", textSp = 12f, heightDp = 34, radDp = 10) {
            wirelessCam.scanAsync(
                onUpdate = { mainHandler.post { refreshCameraModal() } },
                onDone = { mainHandler.post { refreshCameraModal(); refreshTopPills() } }
            )
            refreshCameraModal()
        }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)).apply { rightMargin = dp(6) } })
        head.addView(makeBtn("✕", "#2B2B38", heightDp = 34, radDp = 17) { cameraModalBackdrop.visibility = View.GONE }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(34), dp(34))
        })
        sheet.addView(head)

        val scroll = ScrollView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, maxH - dp(90)).apply { topMargin = dp(10) }
        }
        val body = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }

        cameraModalStatus = TextView(activity).apply {
            text = "Canon EOS (PTP/IP & CCAPI), Nikon Z/DSLR, Sony Alpha, Fujifilm X/GFX, GoPro & FTP."
            textSize = 12f
            setTextColor(Color.parseColor("#B5AFC4"))
            setPadding(0, 0, 0, dp(10))
        }
        body.addView(cameraModalStatus)

        val btnRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) }
        }
        btnRow.addView(makeBtn("➕ Camera IP", "#2B2B38", textSp = 12.5f, heightDp = 40, radDp = 10) { promptCameraIp() }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f).apply { rightMargin = dp(6) }
        })
        btnRow.addView(makeBtn("📱 Phone Camera", "#1B7358", textSp = 12.5f, heightDp = 40, radDp = 10) {
            cameraModalBackdrop.visibility = View.GONE
            callbacks.onLaunchPhoneCamera()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f) })
        body.addView(btnRow)

        cameraModalList = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        body.addView(cameraModalList)

        // Embedded FTP Card
        val ftpCard = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#1E2233", 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) }
        }
        val ftpRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        ftpRow.addView(TextView(activity).apply {
            text = "⚡ Embedded FTP Auto-Receive (:2121)"
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        @SuppressLint("UseSwitchCompatOrMaterialCode")
        cameraFtpSwitch = Switch(activity).apply {
            setOnCheckedChangeListener { _, on ->
                if (on == wirelessCam.ftpEnabled) return@setOnCheckedChangeListener
                if (on) {
                    val (ok, msg) = wirelessCam.startFtpServer()
                    Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
                    if (!ok) isChecked = false
                } else {
                    wirelessCam.stopFtpServer()
                }
                refreshCameraModal()
                refreshTopPills()
            }
        }
        ftpRow.addView(cameraFtpSwitch)
        ftpCard.addView(ftpRow)

        cameraFtpInfo = TextView(activity).apply {
            textSize = 11.5f
            setTextColor(Color.parseColor("#93C5FD"))
            setPadding(0, dp(4), 0, 0)
        }
        ftpCard.addView(cameraFtpInfo)
        body.addView(ftpCard)

        // Folder Watch Card
        val fwRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg("#20202C", 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) }
        }
        fwRow.addView(TextView(activity).apply {
            text = "📂 Watch Camera Connect / SnapBridge Folder"
            textSize = 12.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        @SuppressLint("UseSwitchCompatOrMaterialCode")
        cameraFolderSwitch = Switch(activity).apply {
            setOnCheckedChangeListener { _, on ->
                wirelessCam.setFolderWatchEnabled(on)
                refreshTopPills()
            }
        }
        fwRow.addView(cameraFolderSwitch)
        body.addView(fwRow)

        scroll.addView(body)
        sheet.addView(scroll)
        cameraModalBackdrop.addView(sheet)
    }

    private fun refreshCameraModal() {
        val cams = wirelessCam.getDiscoveredCameras()
        val active = wirelessCam.activeCamera()
        cameraModalStatus.text = when {
            active != null -> "✅ Connected: ${active.label()}"
            wirelessCam.isScanning() -> "🔍 Scanning Wi-Fi for Canon, Nikon, Sony, Fujifilm & GoPro…"
            cams.isEmpty() -> "Join camera Wi-Fi or connect camera & phone to the same router, then tap 🔄 Scan or turn ON FTP."
            else -> "Found ${cams.size} camera(s). Tap one to connect cable-free!"
        }
        cameraModalList.removeAllViews()
        if (active != null) {
            cameraModalList.addView(makeBtn("Disconnect ${active.name}", "#7F1D1D", textSp = 12.5f, heightDp = 38, radDp = 10) {
                stopLiveView()
                wirelessCam.disconnect()
                refreshCameraModal()
                refreshTopPills()
            }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(38)).apply { bottomMargin = dp(8) } })
        }
        for (c in cams) {
            val isCur = active?.id == c.id
            cameraModalList.addView(makeBtn((if (isCur) "✓ " else "📡 ") + c.label(), if (isCur) "#1B7358" else "#232332", textSp = 12.5f, heightDp = 42, radDp = 10) {
                Toast.makeText(activity, "Connecting to ${c.name}…", Toast.LENGTH_SHORT).show()
                Thread({
                    val (ok, msg) = wirelessCam.connect(c)
                    mainHandler.post {
                        Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
                        if (ok) cameraModalBackdrop.visibility = View.GONE
                        refreshCameraModal()
                        refreshTopPills()
                    }
                }, "pb-wcam-conn").start()
            }.apply {
                gravity = Gravity.START or Gravity.CENTER_VERTICAL
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42)).apply { bottomMargin = dp(8) }
            })
        }
        cameraFtpSwitch.isChecked = wirelessCam.ftpEnabled
        cameraFolderSwitch.isChecked = wirelessCam.folderWatchEnabled
        val ip = wirelessCam.localWifiIp().ifEmpty { "connect Wi-Fi" }
        cameraFtpInfo.text = if (wirelessCam.ftpEnabled) {
            "FTP ON · Host: $ip  Port: ${wirelessCam.ftpPort}\nUser: ${wirelessCam.ftpUser}  Pass: ${wirelessCam.ftpPass}  (Received: ${wirelessCam.ftpReceivedCount})"
        } else {
            "Instant physical-shutter wireless push from Canon R, Sony Alpha, Nikon Z & Fujifilm."
        }
    }

    // =========================================================================
    // Dialog Prompts
    // =========================================================================

    private fun promptAddPrinterIp() {
        val inp = EditText(activity).apply {
            hint = "192.168.223.1 (Epson) or 192.168.18.1 (SELPHY)"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        AlertDialog.Builder(activity)
            .setTitle("Add Wi-Fi / Wi-Fi Direct Printer IP")
            .setMessage("Epson L8050 Direct: 192.168.223.1\nCanon SELPHY Direct: 192.168.18.1\nBrother Direct: 192.168.118.1")
            .setView(inp)
            .setPositiveButton("Connect") { _, _ ->
                val ip = inp.text.toString().trim()
                Toast.makeText(activity, "Probing $ip…", Toast.LENGTH_SHORT).show()
                printerMgr.addDirectPrinterByIp(ip) { ok, msg ->
                    mainHandler.post {
                        Toast.makeText(activity, msg, Toast.LENGTH_LONG).show()
                        if (ok) { refreshTabPrinters(); refreshTopPills() }
                    }
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun promptStationPin(t: RovingPrinterManager.PrinterTarget) {
        val inp = EditText(activity).apply {
            hint = "6-digit PIN"
            inputType = InputType.TYPE_CLASS_NUMBER
        }
        val uri = try { Uri.parse(t.address) } catch (_: Exception) { null }
        val host = uri?.host ?: ""
        val port = uri?.port?.takeIf { it > 0 } ?: 47777
        AlertDialog.Builder(activity)
            .setTitle("Enter Print Station PIN")
            .setMessage("Shown on ${t.hostName} in Offline Print Station (or tap 📷 Station QR).")
            .setView(inp)
            .setPositiveButton("Pair") { _, _ ->
                printerMgr.pairLaptopStation(host, port, inp.text.toString().trim()) { ok, msg, _ ->
                    mainHandler.post {
                        Toast.makeText(activity, msg, Toast.LENGTH_LONG).show()
                        if (ok) { refreshTabPrinters(); refreshTopPills() }
                    }
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun promptCameraIp() {
        val inp = EditText(activity).apply {
            hint = "192.168.1.2 (Canon) · 192.168.1.1 (Nikon)"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        AlertDialog.Builder(activity)
            .setTitle("Connect Camera by IP")
            .setMessage("Canon: 192.168.1.2 · Nikon: 192.168.1.1 · Sony: 192.168.122.1 · Fuji: 192.168.0.1 · GoPro: 10.5.5.9")
            .setView(inp)
            .setPositiveButton("Connect") { _, _ ->
                val ip = inp.text.toString().trim()
                Toast.makeText(activity, "Connecting to $ip…", Toast.LENGTH_SHORT).show()
                Thread({
                    val (ok, msg) = wirelessCam.connectByIp(ip)
                    mainHandler.post {
                        Toast.makeText(activity, msg, Toast.LENGTH_LONG).show()
                        if (ok) cameraModalBackdrop.visibility = View.GONE
                        refreshCameraModal()
                        refreshTopPills()
                    }
                }, "pb-wcam-ip").start()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    // =========================================================================
    // Live View, Shutter & Stage Rendering (Zero Recycled-Bitmap Crashes!)
    // =========================================================================

    private fun toggleLiveView() {
        if (liveViewOn) {
            stopLiveView()
            return
        }
        val hasCam = wirelessCam.isConnected() || callbacks.isUsbCameraConnected()
        if (!hasCam) {
            Toast.makeText(activity, "Connect a wireless or USB camera first", Toast.LENGTH_SHORT).show()
            showCameraSheet()
            return
        }
        startLiveView()
    }

    private fun startLiveView() {
        if (liveViewOn) return
        liveViewOn = true
        liveLoopRunning.set(true)
        liveViewToggleBtn.text = "LIVE\nON"
        liveViewToggleBtn.background = pillBg("#1B7358", 14)
        liveViewToggleBtn.setTextColor(Color.WHITE)
        liveBadge.visibility = View.VISIBLE
        emptyStageBox.visibility = View.GONE
        stageQuickRow.visibility = View.GONE

        liveThread = Thread({
            try {
                if (wirelessCam.isConnected()) wirelessCam.setLiveView(true)
                else if (callbacks.isUsbCameraConnected()) callbacks.setUsbLiveView(true)

                while (liveLoopRunning.get() && liveViewOn) {
                    val frameBytes = try {
                        if (wirelessCam.isConnected()) wirelessCam.fetchLiveFrame()
                        else if (callbacks.isUsbCameraConnected()) callbacks.fetchUsbLiveFrame()
                        else null
                    } catch (_: Exception) { null }

                    if (frameBytes != null && frameBytes.isNotEmpty()) {
                        val bmp = BitmapFactory.decodeByteArray(frameBytes, 0, frameBytes.size)
                        if (bmp != null) {
                            mainHandler.post {
                                if (liveViewOn) {
                                    // Never manually recycle a bitmap still bound to HardwareRenderer!
                                    stageImage.setImageBitmap(bmp)
                                }
                            }
                        }
                    } else {
                        Thread.sleep(90)
                    }
                    Thread.sleep(45)
                }
            } catch (_: Exception) {
            } finally {
                try { if (wirelessCam.isConnected()) wirelessCam.setLiveView(false) } catch (_: Exception) { }
                try { if (callbacks.isUsbCameraConnected()) callbacks.setUsbLiveView(false) } catch (_: Exception) { }
            }
        }, "pb-studio-live").apply { isDaemon = true; start() }
    }

    fun stopLiveView() {
        liveViewOn = false
        liveLoopRunning.set(false)
        liveThread?.interrupt()
        liveThread = null
        if (::liveViewToggleBtn.isInitialized) {
            liveViewToggleBtn.text = "LIVE\nOff"
            liveViewToggleBtn.background = pillBg("#242430", 14)
            liveViewToggleBtn.setTextColor(Color.parseColor("#D4D1DC"))
            liveBadge.visibility = View.GONE
            refreshStage()
        }
    }

    private fun onShutterClicked() {
        val hasDslr = wirelessCam.isConnected() || callbacks.isUsbCameraConnected()
        if (!hasDslr) {
            callbacks.onLaunchPhoneCamera()
            return
        }
        shutterBtn.isEnabled = false
        shutterBtn.alpha = 0.55f
        if (liveViewOn) stopLiveView()
        callbacks.triggerAnyCapture { bytes, err ->
            mainHandler.post {
                shutterBtn.isEnabled = true
                shutterBtn.alpha = 1f
                if (bytes == null || bytes.isEmpty()) {
                    Toast.makeText(activity, err ?: "Camera did not return a photo", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    private fun refreshTopPills() {
        if (!::camPillBtn.isInitialized) return
        val wCam = wirelessCam.activeCamera()
        val usbOn = callbacks.isUsbCameraConnected()
        when {
            wCam != null -> {
                camPillBtn.text = "📡 ${wCam.name}"
                camPillBtn.background = pillBg("#1E3A2F", 12)
            }
            usbOn -> {
                camPillBtn.text = "🔌 ${callbacks.usbCameraName()}"
                camPillBtn.background = pillBg("#1E3A2F", 12)
            }
            wirelessCam.ftpEnabled -> {
                camPillBtn.text = "⚡ FTP :${wirelessCam.ftpPort}"
                camPillBtn.background = pillBg("#1E3A5F", 12)
            }
            else -> {
                camPillBtn.text = "📡 Camera"
                camPillBtn.background = pillBg("#4A2320", 12)
            }
        }

        val pr = printerMgr.activeTarget
        when {
            pr != null && !pr.needsPin -> {
                printerPillBtn.text = "🖨️ ${pr.name}"
                printerPillBtn.background = pillBg("#1E3A2F", 12)
            }
            printerMgr.isScanning() -> {
                printerPillBtn.text = "🖨️ Finding…"
                printerPillBtn.background = pillBg("#3B2E14", 12)
            }
            else -> {
                printerPillBtn.text = "🖨️ Connect Printer"
                printerPillBtn.background = pillBg("#4A2320", 12)
            }
        }

        val qCnt = printerMgr.pendingQueueCount()
        when {
            qCnt > 0 -> {
                modesDockBtn.text = "📋 Queue\n$qCnt waiting"
                modesDockBtn.background = pillBg("#D97706", 14)
            }
            printerMgr.autoPrintEnabled -> {
                modesDockBtn.text = "⚡ Auto\nPrint ON"
                modesDockBtn.background = pillBg("#1B7358", 14)
            }
            else -> {
                modesDockBtn.text = "🖨️ Modes\nManual"
                modesDockBtn.background = pillBg("#242430", 14)
            }
        }
    }

    private fun refreshCounter() {
        if (!::counterText.isInitialized) return
        if (shots.isEmpty()) {
            counterText.text = "0 / 0 · Take a shot or press camera shutter"
        } else {
            val idx = currentIndex.coerceIn(0, shots.size - 1)
            counterText.text = "${idx + 1} / ${shots.size} · Swipe to browse"
        }
    }

    private fun refreshStage() {
        if (!::stageImage.isInitialized || liveViewOn) return
        refreshCounter()
        val shot = currentShot()
        if (shot == null) {
            emptyStageBox.visibility = View.VISIBLE
            stageQuickRow.visibility = View.GONE
            editedBadge.visibility = View.GONE
            stageImage.setImageDrawable(null)
            return
        }
        emptyStageBox.visibility = View.GONE
        stageQuickRow.visibility = View.VISIBLE
        editedBadge.visibility = if (shot.edit.hasAnyEdits()) View.VISIBLE else View.GONE

        val gen = stageRenderGen.incrementAndGet()
        val ovPath = printerMgr.activeOverlayPath
        val ed = shot.edit
        renderExec.execute {
            if (gen != stageRenderGen.get()) return@execute
            val bmp = printerMgr.renderPreviewBitmap(shot.file, ed, ovPath, 1280)
            mainHandler.post {
                if (gen == stageRenderGen.get() && !liveViewOn && bmp != null) {
                    stageImage.setImageBitmap(bmp)
                }
            }
        }
    }
}
