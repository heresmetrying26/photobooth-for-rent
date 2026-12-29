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
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * RovingStudioController — Pro Dark Studio + Lightroom-Style Mobile Editor for Android.
 *
 *   1. Clean Studio Stage: top Camera / Printer / Grid pills, swipeable framed shots,
 *      bottom filmstrip scrubber, direct [Edit] [Print] [Send to Desk] actions, and LIVE / Shutter / Print Hub dock.
 *   2. Dedicated 4-Tab Printing Processes Hub (Print · Auto · Queue · Printers).
 *   3. Full-Screen Lightroom-Style Mobile Editor:
 *        - Pinned photo canvas with live RGB histogram HUD, press-and-hold compare, Before/After split wipe
 *        - 60-step Undo/Redo, Auto Fix, Copy/Paste settings, Preset Strength (0-150%)
 *        - 8-tool bottom icon rail: Looks (live preview cards) · Light · Colour · HSL (8-colour mixer) ·
 *          Effects · Skin · Masks · Crop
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
        /** Opens the session gallery / grid view from the Studio stage. */
        fun onOpenSessionGallery() {}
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

        private const val TOOL_LOOKS = 0
        private const val TOOL_LIGHT = 1
        private const val TOOL_COLOR = 2
        private const val TOOL_HSL = 3
        private const val TOOL_EFFECTS = 4
        private const val TOOL_SKIN = 5
        private const val TOOL_MASKS = 6
        private const val TOOL_CROP = 7

        private const val MAX_HISTORY = 60
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val renderExec = Executors.newSingleThreadExecutor { r -> Thread(r, "pb-studio-render").also { it.isDaemon = true } }
    private val thumbExec = Executors.newSingleThreadExecutor { r -> Thread(r, "pb-studio-thumbs").also { it.isDaemon = true } }
    private val stageRenderGen = AtomicInteger(0)
    private val sheetRenderGen = AtomicInteger(0)
    private val lookCardsGen = AtomicInteger(0)
    private val filmstripGen = AtomicInteger(0)

    private val shots = CopyOnWriteArrayList<StudioShot>()
    @Volatile private var currentIndex = 0
    @Volatile private var liveViewOn = false
    private val liveLoopRunning = AtomicBoolean(false)
    private var liveThread: Thread? = null

    @Volatile private var applyToneToNewShots = false
    @Volatile private var defaultToneTemplate = PhotoEdit()
    @Volatile private var copiedLook: PhotoEdit? = null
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
    private lateinit var filmstripScroll: HorizontalScrollView
    private lateinit var filmstripRow: LinearLayout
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

    // Lightroom-Style Mobile Editor Overlay
    private lateinit var editorOverlay: FrameLayout
    private lateinit var cropCanvas: SnapseedCropCanvasView
    private lateinit var histogramView: RgbHistogramView
    private lateinit var histogramToggleBadge: TextView
    private var histogramVisible = true
    private lateinit var edUndoBtn: Button
    private lateinit var edRedoBtn: Button
    private lateinit var edSplitBtn: Button
    private lateinit var edAutoBtn: Button
    private lateinit var edToolPanesHost: FrameLayout
    private lateinit var edLooksPane: LinearLayout
    private lateinit var edLightPane: LinearLayout
    private lateinit var edColorPane: LinearLayout
    private lateinit var edHslPane: LinearLayout
    private lateinit var edEffectsPane: LinearLayout
    private lateinit var edSkinPane: LinearLayout
    private lateinit var edMasksPane: LinearLayout
    private lateinit var edCropPane: LinearLayout
    private val toolRailBtns = ArrayList<LinearLayout>()
    private var activeEditorTool = TOOL_LOOKS

    // Editor controls
    private lateinit var lookCardsRow: LinearLayout
    private lateinit var presetAmountHost: LinearLayout
    private lateinit var presetAmountSlider: StudioSliderRow
    private val developSliders = LinkedHashMap<String, StudioSliderRow>()
    private lateinit var hslDotsRow: LinearLayout
    private lateinit var hslBandTitle: TextView
    private lateinit var hslSlidersHost: LinearLayout
    private var activeHslBand = 0
    private lateinit var straightenSlider: StudioSliderRow
    private lateinit var aspectChipsRow: LinearLayout

    // Undo / Redo 60-step stack
    private val historyStack = ArrayList<PhotoEdit>()
    private var historyIndex = -1

    private var editorShot: StudioShot? = null
    private var editorDraft: PhotoEdit = PhotoEdit()
    private var editorSyncingUi = false
    private var lookThumbSource: Bitmap? = null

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
        studioRoot.bringToFront()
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

    /** Opens ANY session photo directly inside the Lightroom-style editor (e.g. from Gallery quick pencil button). */
    fun openEditorForFile(file: File, orient: String = "", initialBrightness: Int = 0) {
        if (!file.exists()) {
            Toast.makeText(activity, "Full-res photo is no longer on device", Toast.LENGTH_SHORT).show()
            return
        }
        val existingIdx = shots.indexOfFirst { it.file.absolutePath == file.absolutePath }
        val shot = if (existingIdx >= 0) {
            currentIndex = existingIdx
            shots[existingIdx]
        } else {
            val timeStr = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date(file.lastModified()))
            val created = StudioShot(file, timeStr, orient, PhotoEdit(exposure = initialBrightness))
            shots.add(0, created)
            currentIndex = 0
            created
        }
        openSnapseedEditor(shot)
    }

    fun openSnapseedEditor(shot: StudioShot? = currentShot()) {
        val target = shot ?: return
        if (!isVisible()) showStudio() else studioRoot.bringToFront()
        if (liveViewOn) stopLiveView()
        printHubBackdrop.visibility = View.GONE
        editorShot = target
        editorDraft = target.edit
        resetHistory(editorDraft)
        lookSel = -1; lookOverlay = false; lookSkinOpen = false; lookDrag = ""
        editorOverlay.visibility = View.VISIBLE

        val paper = printerMgr.paperFor(printerMgr.activePaperKey)
        cropCanvas.paperIsTwoUp = paper.twoUp
        cropCanvas.paperAspect = if (paper.twoUp) 1f / 3f else (minOf(paper.widthMm, paper.heightMm) / maxOf(paper.widthMm, paper.heightMm)).toFloat()
        cropCanvas.photoBitmap = null
        cropCanvas.splitCompare = false
        cropCanvas.splitPos = 0.5f
        cropCanvas.comparingOriginal = false
        cropCanvas.edit = editorDraft
        updateSplitButtonUi()
        updateHistogramVisibility()
        selectEditorTool(TOOL_LOOKS)
        syncEditorControls()
        callbacks.refreshDeskEditPresets {
            if (editorOverlay.visibility == View.VISIBLE) {
                syncEditorControls()
                rebuildLookPreviewCards()
            }
        }

        val gen = sheetRenderGen.incrementAndGet()
        val ovPath = printerMgr.activeOverlayPath
        renderExec.execute {
            if (gen != sheetRenderGen.get()) return@execute
            val base = printerMgr.loadBasePreviewBitmap(target.file, 1280)
            val ov = printerMgr.loadOverlayPreviewBitmap(ovPath, 1280)
            val thumbSrc = base?.let { makeSmallThumb(it, 160) }
            mainHandler.post {
                if (gen != sheetRenderGen.get() || editorOverlay.visibility != View.VISIBLE) return@post
                lookThumbSource = thumbSrc
                cropCanvas.photoBitmap = base
                cropCanvas.overlayBitmap = ov
                rebuildLookPreviewCards()
            }
        }
    }

    private fun makeSmallThumb(src: Bitmap, maxSide: Int): Bitmap {
        val k = min(1f, maxSide.toFloat() / max(src.width, src.height).coerceAtLeast(1))
        val w = max(2, (src.width * k).roundToInt())
        val h = max(2, (src.height * k).roundToInt())
        return Bitmap.createScaledBitmap(src, w, h, true)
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
                        Toast.makeText(activity, "Overlay frame applied", Toast.LENGTH_SHORT).show()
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
            defaultToneTemplate.copy(
                zoom = 1f, panX = 0f, panY = 0f, rotate90 = 0, straightenDeg = 0f, flipH = false,
                deskLook = DeskLook.forNewShots(defaultToneTemplate.deskLook)
            )
        } else {
            PhotoEdit(exposure = defaultBrightness)
        }
        val shot = StudioShot(fullFile, timeStr, orient, initialEdit)
        shots.add(0, shot)
        while (shots.size > 150) shots.removeAt(shots.size - 1)
        currentIndex = 0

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
                refreshFilmstrip()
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
        lookCardsGen.incrementAndGet()
        filmstripGen.incrementAndGet()
        try { renderExec.shutdownNow() } catch (_: Exception) { }
        try { thumbExec.shutdownNow() } catch (_: Exception) { }
    }

    private fun currentShot(): StudioShot? {
        if (shots.isEmpty()) return null
        return shots[currentIndex.coerceIn(0, shots.size - 1)]
    }

    // =========================================================================
    // UI Helpers (Disciplined Pro Dark Studio Palette)
    // =========================================================================

    private fun dp(v: Int): Int = (v * activity.resources.displayMetrics.density).toInt()

    private fun pillBg(colorHex: String, radDp: Int = 12, strokeHex: String? = null): GradientDrawable =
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
        radDp: Int = 10,
        heightDp: Int = 38,
        strokeHex: String? = null,
        onClick: () -> Unit
    ): Button = Button(activity).apply {
        text = label
        textSize = textSp
        isAllCaps = false
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(fgColor)
        background = pillBg(bgHex, radDp, strokeHex)
        setPadding(dp(11), 0, dp(11), 0)
        minWidth = 0
        minimumWidth = 0
        minHeight = 0
        minimumHeight = 0
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(heightDp))
        setOnClickListener { onClick() }
    }

    // =========================================================================
    // Main Studio Overlay Builder
    // =========================================================================

    @SuppressLint("ClickableViewAccessibility")
    fun buildOverlay(): FrameLayout {
        studioRoot = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#0C0C10"))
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

        // --- Compact Top Status Bar (Back · Camera · Printer · Grid) ---
        val topBar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#13131A"))
            setPadding(dp(10), dp(10), dp(10), dp(10))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        topBar.addView(makeBtn("←", "#1E1E2A", heightDp = 36, radDp = 10, strokeHex = "#2E2E3F") { hideStudio() }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(40), dp(36)).apply { rightMargin = dp(6) }
        })

        camPillBtn = makeBtn("Camera", "#2A1B1C", textSp = 11.5f, heightDp = 36, radDp = 10, strokeHex = "#5A2A28") { showCameraSheet() }.apply {
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, dp(36), 1f).apply { rightMargin = dp(6) }
        }
        topBar.addView(camPillBtn)

        printerPillBtn = makeBtn("Printer", "#2A1B1C", textSp = 11.5f, heightDp = 36, radDp = 10, strokeHex = "#5A2A28") { showPrintHub(TAB_PRINTERS) }.apply {
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, dp(36), 1.1f).apply { rightMargin = dp(6) }
        }
        topBar.addView(printerPillBtn)

        topBar.addView(makeBtn("Grid", "#1E1E2A", textSp = 11.5f, heightDp = 36, radDp = 10, strokeHex = "#2E2E3F") {
            callbacks.onOpenSessionGallery()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36))
        })
        mainCol.addView(topBar)

        // --- Center Stage (Swipeable Framed Photo / Live View) ---
        val stageFrame = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#09090D"))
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
                if (!liveViewOn && shots.isNotEmpty()) openSnapseedEditor(currentShot())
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
            text = "Photoman Studio"
            textSize = 21f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        })
        emptyStageBox.addView(TextView(activity).apply {
            text = "Connect your camera over Wi-Fi, FTP, or USB — grade shots in Lightroom-style mobile tools and print or send straight to Desk."
            textSize = 12.5f
            setTextColor(Color.parseColor("#9B97A8"))
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, dp(18))
        })
        val emptyActions = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(dp(260), ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        fun addEmptyBtn(lbl: String, hex: String, stroke: String? = null, act: () -> Unit) {
            emptyActions.addView(makeBtn(lbl, hex, textSp = 13f, heightDp = 44, radDp = 12, strokeHex = stroke, onClick = act).apply {
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(44)).apply { bottomMargin = dp(9) }
            })
        }
        addEmptyBtn("Connect Camera (Wi-Fi / FTP)", "#D9462F") { showCameraSheet() }
        addEmptyBtn("Printers & Auto-Print", "#1D4E3B", "#2EA66B") { showPrintHub(TAB_PRINTERS) }
        addEmptyBtn("Pick PNG Event Frame", "#1E1E2A", "#2F2F42") { callbacks.onPickOverlayPng() }
        addEmptyBtn("Shoot with Phone Camera", "#181822", "#2A2A38") { callbacks.onLaunchPhoneCamera() }
        emptyStageBox.addView(emptyActions)
        stageFrame.addView(emptyStageBox)

        // Floating Stage Badges
        liveBadge = TextView(activity).apply {
            text = "● LIVE"
            textSize = 11f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = pillBg("#D92626", 8)
            setPadding(dp(9), dp(4), dp(9), dp(4))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
                setMargins(dp(12), dp(10), 0, 0)
            }
        }
        stageFrame.addView(liveBadge)

        editedBadge = TextView(activity).apply {
            text = "Edited"
            textSize = 10.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = pillBg("#CC2B2B3A", 8, "#5A5A78")
            setPadding(dp(9), dp(3), dp(9), dp(3))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
                setMargins(0, dp(10), dp(12), 0)
            }
        }
        stageFrame.addView(editedBadge)

        // Direct 3-Action Pill Dock right above filmstrip: [✎ Edit] · [Print] · [Send to Desk]
        stageQuickRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            visibility = View.GONE
            background = pillBg("#E6161620", 22, "#2E2E40")
            setPadding(dp(6), dp(5), dp(6), dp(5))
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
                bottomMargin = dp(8)
            }
        }
        stageQuickRow.addView(makeBtn("✎ Edit", "#272738", textSp = 12.5f, heightDp = 36, radDp = 17, strokeHex = "#3E3E54") {
            openSnapseedEditor(currentShot())
        }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)).apply { rightMargin = dp(6) }
        })
        stageQuickRow.addView(makeBtn("Print", "#1F8A5B", textSp = 12.5f, heightDp = 36, radDp = 17) {
            showPrintHub(TAB_PRINT)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36)).apply { rightMargin = dp(6) }
        })
        stageQuickRow.addView(makeBtn("To Desk", "#D9462F", textSp = 12.5f, heightDp = 36, radDp = 17) {
            val s = currentShot()
            if (s != null) callbacks.onSendPhotoToLaptopDesk(s.file, s.edit)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(36))
        })
        stageFrame.addView(stageQuickRow)
        mainCol.addView(stageFrame)

        // --- Scrollable Filmstrip Scrubber ---
        filmstripScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            setBackgroundColor(Color.parseColor("#111118"))
            setPadding(dp(10), dp(6), dp(10), dp(4))
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        filmstripRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        filmstripScroll.addView(filmstripRow)
        mainCol.addView(filmstripScroll)

        // --- Clean Bottom Dock: [LIVE] · (Shutter) · [Print Hub] ---
        val bottomDock = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundColor(Color.parseColor("#13131A"))
            setPadding(dp(16), dp(6), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        counterText = TextView(activity).apply {
            text = "0 / 0 · Ready to shoot"
            textSize = 11f
            setTextColor(Color.parseColor("#8F8B9C"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(6))
        }
        bottomDock.addView(counterText)

        val controlsRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        liveViewToggleBtn = Button(activity).apply {
            text = "LIVE\nOff"
            textSize = 11.5f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#D4D1DC"))
            background = pillBg("#1E1E2A", 12, "#2E2E3F")
            layoutParams = LinearLayout.LayoutParams(0, dp(48), 1f)
            setOnClickListener { toggleLiveView() }
        }
        controlsRow.addView(liveViewToggleBtn)

        val shutterWrap = FrameLayout(activity).apply {
            layoutParams = LinearLayout.LayoutParams(dp(76), dp(76)).apply {
                leftMargin = dp(16)
                rightMargin = dp(16)
            }
        }
        shutterBtn = Button(activity).apply {
            text = ""
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.WHITE)
                setStroke(dp(4), Color.parseColor("#D9462F"))
            }
            layoutParams = FrameLayout.LayoutParams(dp(66), dp(66), Gravity.CENTER)
            setOnClickListener { onShutterClicked() }
        }
        shutterWrap.addView(shutterBtn)
        controlsRow.addView(shutterWrap)

        modesDockBtn = Button(activity).apply {
            text = "Print Hub\nManual"
            textSize = 11.5f
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = pillBg("#1E1E2A", 12, "#2E2E3F")
            layoutParams = LinearLayout.LayoutParams(0, dp(48), 1f)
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

        buildPrintHubOverlay()
        buildSnapseedEditorOverlay()
        buildCameraModal()

        studioRoot.addView(printHubBackdrop)
        studioRoot.addView(editorOverlay)
        studioRoot.addView(cameraModalBackdrop)

        return studioRoot
    }

    // =========================================================================
    // 4-TAB PRINTING PROCESSES HUB (Print · Auto · Queue · Printers)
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
            background = pillBg("#161620", 22, "#2A2A3A")
            setPadding(dp(16), dp(14), dp(16), dp(18))
            isClickable = true
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
        }

        val head = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        head.addView(TextView(activity).apply {
            text = "Printing Center"
            textSize = 17.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        head.addView(makeBtn("✕", "#242432", heightDp = 34, radDp = 17) { printHubBackdrop.visibility = View.GONE }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(34), dp(34))
        })
        sheet.addView(head)

        val tabBar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            background = pillBg("#0E0E14", 12, "#242432")
            setPadding(dp(4), dp(4), dp(4), dp(4))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(10)
                bottomMargin = dp(10)
            }
        }
        hubTabBtns.clear()
        val tabLabels = listOf("Print", "Auto", "Queue", "Printers")
        tabLabels.forEachIndexed { idx, lbl ->
            val b = Button(activity).apply {
                text = lbl
                textSize = 12f
                isAllCaps = false
                setTypeface(typeface, Typeface.BOLD)
                setPadding(dp(4), 0, dp(4), 0)
                layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f).apply {
                    if (idx > 0) leftMargin = dp(4)
                }
                setOnClickListener { selectHubTab(idx) }
            }
            hubTabBtns.add(b)
            tabBar.addView(b)
        }
        sheet.addView(tabBar)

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

    private fun buildTabPrintPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        val topRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        instPreview = ImageView(activity).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            background = pillBg("#0D0D12", 12, "#242432")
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

        infoCol.addView(makeBtn("✎ Edit, Grade & Crop", "#272738", textSp = 12.5f, heightDp = 38, radDp = 10, strokeHex = "#42425E") {
            openSnapseedEditor(instShot ?: currentShot())
        }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(38)).apply { topMargin = dp(8) }
        })

        val ovRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) }
        }
        ovRow.addView(makeBtn("PNG Frame", "#222230", textSp = 12f, heightDp = 34, radDp = 9, strokeHex = "#323246") {
            callbacks.onPickOverlayPng()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f).apply { rightMargin = dp(6) }
        })
        ovRow.addView(makeBtn("Clear", "#1E1E2A", textSp = 12f, heightDp = 34, radDp = 9, strokeHex = "#2E2E3F") {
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

        instPrinterChip = makeBtn("Choose Printer", "#1E1E2A", textSp = 12.5f, heightDp = 40, radDp = 10, strokeHex = "#2E2E3F") {
            selectHubTab(TAB_PRINTERS)
        }.apply {
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(40)).apply { topMargin = dp(12) }
        }
        pane.addView(instPrinterChip)

        val copyRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = pillBg("#1E1E2A", 12, "#2E2E3F")
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) }
        }
        copyRow.addView(TextView(activity).apply {
            text = "Copies"
            textSize = 13.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        copyRow.addView(makeBtn("−", "#2B2B3C", textSp = 18f, heightDp = 36, radDp = 10) {
            instCopies = (instCopies - 1).coerceAtLeast(1)
            printerMgr.defaultCopies = instCopies
            printerMgr.savePrefs()
            refreshTabPrint()
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(42), dp(36)) })
        instCopiesTxt = TextView(activity).apply {
            text = "1"
            textSize = 16f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(dp(44), ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        copyRow.addView(instCopiesTxt)
        copyRow.addView(makeBtn("+", "#2B2B3C", textSp = 18f, heightDp = 36, radDp = 10) {
            instCopies = (instCopies + 1).coerceAtMost(10)
            printerMgr.defaultCopies = instCopies
            printerMgr.savePrefs()
            refreshTabPrint()
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(42), dp(36)) })
        pane.addView(copyRow)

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

        val ctaRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(14) }
        }
        ctaRow.addView(makeBtn("Print Now", "#2EA66B", textSp = 14.5f, heightDp = 48, radDp = 12) {
            dispatchCurrentShot(forcePrintNow = true)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(48), 1.35f).apply { rightMargin = dp(8) }
        })
        ctaRow.addView(makeBtn("Add to Queue", "#272738", textSp = 13f, heightDp = 48, radDp = 12, strokeHex = "#42425E") {
            dispatchCurrentShot(forcePrintNow = false)
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(48), 1f)
        })
        pane.addView(ctaRow)

        pane.addView(makeBtn("Send to Laptop Photographer Desk", "#D9462F", textSp = 13f, heightDp = 42, radDp = 10) {
            val s = instShot ?: currentShot()
            if (s == null) {
                Toast.makeText(activity, "Take a photo first", Toast.LENGTH_SHORT).show()
            } else {
                callbacks.onSendPhotoToLaptopDesk(s.file, s.edit)
                printHubBackdrop.visibility = View.GONE
            }
        }.apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42)).apply { topMargin = dp(8) }
        })

        return pane
    }

    private fun buildTabAutoPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        autoMasterCard = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg("#1E1E2A", 14, "#2E2E3F")
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        val mCol = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(10) }
        }
        mCol.addView(TextView(activity).apply {
            text = "Auto-Print Every New Shot"
            textSize = 15f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
        })
        autoStatusTxt = TextView(activity).apply {
            text = "OFF — photos wait until you tap Print."
            textSize = 12f
            setTextColor(Color.parseColor("#9B97A8"))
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

        autoPrinterChip = makeBtn("Target Printer", "#1E1E2A", textSp = 12.5f, heightDp = 42, radDp = 10, strokeHex = "#2E2E3F") {
            selectHubTab(TAB_PRINTERS)
        }.apply {
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42)).apply { topMargin = dp(12) }
        }
        pane.addView(autoPrinterChip)

        pane.addView(TextView(activity).apply {
            text = "Auto-Print Copies per Shot"
            textSize = 11.5f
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
            textSize = 11.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#9A95A5"))
            setPadding(0, dp(12), 0, dp(6))
        })
        val apScroll = HorizontalScrollView(activity).apply { isHorizontalScrollBarEnabled = false }
        autoPaperRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        apScroll.addView(autoPaperRow)
        pane.addView(apScroll)

        val ovCard = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg("#1E1E2A", 12, "#2E2E3F")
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
        ovCard.addView(makeBtn("Pick Frame", "#D9462F", textSp = 12f, heightDp = 34, radDp = 9) { callbacks.onPickOverlayPng() })
        pane.addView(ovCard)

        return pane
    }

    private fun buildTabQueuePane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        queueSummaryTxt = TextView(activity).apply {
            text = "Queue is empty"
            textSize = 12.5f
            setTextColor(Color.parseColor("#9B97A8"))
            setPadding(0, 0, 0, dp(10))
        }
        pane.addView(queueSummaryTxt)

        val actRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
        }
        queuePrintAllBtn = makeBtn("Print All", "#2EA66B", textSp = 12.5f, heightDp = 40, radDp = 10) {
            printerMgr.printAllQueued()
            refreshTabQueue()
            refreshTopPills()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(40), 1.2f).apply { rightMargin = dp(6) }
        }
        queueRetryFailedBtn = makeBtn("Retry Failed", "#D97706", textSp = 12f, heightDp = 40, radDp = 10) {
            printerMgr.retryAllFailed()
            refreshTabQueue()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f).apply { rightMargin = dp(6) }
        }
        val clearBtn = makeBtn("Clear", "#242432", textSp = 12f, heightDp = 40, radDp = 10) {
            printerMgr.clearCompletedJobs()
            refreshTabQueue()
            refreshTopPills()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(76), dp(40))
        }
        actRow.addView(queuePrintAllBtn)
        actRow.addView(queueRetryFailedBtn)
        actRow.addView(clearBtn)
        pane.addView(actRow)

        queueListBox = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        pane.addView(queueListBox)
        return pane
    }

    private fun buildTabPrintersPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }

        printersStatusTxt = TextView(activity).apply {
            text = "Scanning Wi-Fi Direct (Epson L8050, Canon SELPHY), Wi-Fi LAN, USB OTG, Bluetooth & Laptop…"
            textSize = 12f
            setTextColor(Color.parseColor("#9B97A8"))
            setPadding(0, 0, 0, dp(10))
        }
        pane.addView(printersStatusTxt)

        val btnRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
        }
        btnRow.addView(makeBtn("Scan All", "#272738", textSp = 12f, heightDp = 38, radDp = 10, strokeHex = "#3E3E56") {
            printerMgr.startAutoDiscovery { mainHandler.post { refreshTabPrinters(); refreshTopPills() } }
            refreshTabPrinters()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply { rightMargin = dp(6) } })
        btnRow.addView(makeBtn("Station QR", "#D9462F", textSp = 12f, heightDp = 38, radDp = 10) {
            printHubBackdrop.visibility = View.GONE
            callbacks.onLaunchQrScanner()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(38), 1.1f).apply { rightMargin = dp(6) } })
        btnRow.addView(makeBtn("+ IP", "#242432", textSp = 12f, heightDp = 38, radDp = 10) {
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
            "Print",
            if (printerMgr.autoPrintEnabled) "Auto ●" else "Auto",
            if (qCnt > 0) "Queue ($qCnt)" else "Queue",
            "Printers"
        )
        hubTabBtns.forEachIndexed { i, btn ->
            btn.text = labels[i]
            val active = i == activeHubTab
            btn.background = pillBg(if (active) "#D9462F" else "#0E0E14", 9)
            btn.setTextColor(if (active) Color.WHITE else Color.parseColor("#9B97A8"))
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
            val edTag = if (shot.edit.hasVisualEdits()) " · Edited" else ""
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
        instPrinterChip.text = if (pr != null) "${pr.name} (${pr.badge()})  ▸ Change" else "No printer connected — Tap to Connect ▸"

        instPaperRow.removeAllViews()
        for (p in printerMgr.paperSizes) {
            val active = p.key == instPaperKey
            instPaperRow.addView(makeBtn(p.label, if (active) "#D9462F" else "#222230", textSp = 11.5f, heightDp = 34, radDp = 9) {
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
        autoMasterCard.background = pillBg(if (on) "#173A2B" else "#1E1E2A", 14, if (on) "#2EA66B" else "#2E2E3F")
        val pr = printerMgr.activeTarget
        val paper = printerMgr.paperFor(printerMgr.activePaperKey)
        autoStatusTxt.text = if (on) {
            if (pr != null && !pr.needsPin) {
                "ON — Every shutter click prints ${printerMgr.defaultCopies}× ${paper.label} to ${pr.name}"
            } else {
                "ON — Connect a printer in the Printers tab to start printing automatically."
            }
        } else {
            "OFF — New shots appear on screen so you can Edit, Grade, or Print manually."
        }
        autoPrinterChip.text = if (pr != null) "${pr.name} (${pr.badge()})  ▸ Change" else "Tap to Auto-Connect Printer ▸"
        autoOverlayTxt.text = if (printerMgr.activeOverlayPath.isEmpty()) "Event PNG Frame: None" else "Event PNG Frame: Active ✓"

        autoCopiesRow.removeAllViews()
        for (c in listOf(1, 2, 3, 4)) {
            val active = printerMgr.defaultCopies == c
            autoCopiesRow.addView(makeBtn("${c}×", if (active) "#2EA66B" else "#222230", textSp = 13f, heightDp = 38, radDp = 10) {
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
            autoPaperRow.addView(makeBtn(p.label, if (active) "#2EA66B" else "#222230", textSp = 11.5f, heightDp = 34, radDp = 9) {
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
            jobs.isEmpty() -> "No print jobs yet. Use Add to Queue on any photo to batch-print here."
            pending > 0 -> "$pending waiting/printing · $failed failed · ${jobs.size} total"
            failed > 0 -> "$failed failed job(s) — tap Retry Failed"
            else -> "All ${jobs.size} print job(s) finished."
        }
        queuePrintAllBtn.isEnabled = pending > 0
        queuePrintAllBtn.alpha = if (pending > 0) 1f else 0.45f
        queueRetryFailedBtn.visibility = if (failed > 0) View.VISIBLE else View.GONE

        queueListBox.removeAllViews()
        for (j in jobs.take(40)) {
            val row = LinearLayout(activity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = pillBg("#1E1E2A", 12, "#2C2C3C")
                setPadding(dp(12), dp(10), dp(10), dp(10))
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
            }
            val stTxt = when (j.status) {
                RovingPrinterManager.JobStatus.QUEUED -> "Queued"
                RovingPrinterManager.JobStatus.PRINTING -> "Printing…"
                RovingPrinterManager.JobStatus.DONE -> "Printed ✓"
                RovingPrinterManager.JobStatus.FAILED -> j.error.ifEmpty { "Failed" }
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
                row.addView(makeBtn("✕", "#36252B", textSp = 12f, heightDp = 32, radDp = 8) {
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
            printerMgr.isScanning() -> "Auto-discovering Wi-Fi Direct (Epson L8050, Canon SELPHY, Brother), Wi-Fi LAN, USB OTG, Bluetooth & Laptop Stations…"
            targets.isEmpty() -> "No printers found yet. Join Epson/SELPHY Wi-Fi Direct or booth Wi-Fi, plug USB OTG, pair Bluetooth, or tap Station QR."
            else -> "Found ${targets.size} printer(s). Tap one to connect — auto-reconnects automatically."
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
                background = pillBg(if (selected) "#173A2B" else "#1E1E2A", 12, if (selected) "#2EA66B" else "#2E2E3F")
                setPadding(dp(14), dp(10), dp(14), dp(10))
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) }
                setOnClickListener {
                    if (t.kind == RovingPrinterManager.TargetKind.LAPTOP_STATION && t.needsPin) {
                        promptStationPin(t)
                    } else {
                        printerMgr.selectTarget(t)
                        Toast.makeText(activity, "Connected: ${t.name}", Toast.LENGTH_SHORT).show()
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
            Toast.makeText(activity, "Take a photo first", Toast.LENGTH_SHORT).show()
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
            Toast.makeText(activity, "Added to Print Queue (${printerMgr.pendingQueueCount()} queued)", Toast.LENGTH_SHORT).show()
            selectHubTab(TAB_QUEUE)
        }
        refreshTopPills()
    }

    // =========================================================================
    // LIGHTROOM-STYLE FULL-SCREEN MOBILE EDITOR
    // =========================================================================

    private fun resetHistory(initial: PhotoEdit) {
        historyStack.clear()
        historyStack.add(initial)
        historyIndex = 0
        updateUndoRedoUi()
    }

    private fun pushHistory(state: PhotoEdit) {
        if (historyIndex in 0 until historyStack.size && historyStack[historyIndex] == state) return
        while (historyStack.size > historyIndex + 1) {
            historyStack.removeAt(historyStack.size - 1)
        }
        historyStack.add(state)
        if (historyStack.size > MAX_HISTORY) {
            historyStack.removeAt(0)
        }
        historyIndex = historyStack.size - 1
        updateUndoRedoUi()
    }

    private fun stepHistory(delta: Int) {
        val nextIdx = historyIndex + delta
        if (nextIdx !in 0 until historyStack.size) return
        historyIndex = nextIdx
        editorDraft = historyStack[historyIndex]
        cropCanvas.edit = editorDraft
        cropCanvas.requestFullQualityRender()
        syncEditorControls()
        if (activeEditorTool == TOOL_SKIN || activeEditorTool == TOOL_MASKS) refreshLookPane()
        updateUndoRedoUi()
    }

    private fun updateUndoRedoUi() {
        if (!::edUndoBtn.isInitialized) return
        val canUndo = historyIndex > 0
        val canRedo = historyIndex in 0 until (historyStack.size - 1)
        edUndoBtn.isEnabled = canUndo
        edUndoBtn.alpha = if (canUndo) 1f else 0.35f
        edRedoBtn.isEnabled = canRedo
        edRedoBtn.alpha = if (canRedo) 1f else 0.35f
    }

    private fun updateSplitButtonUi() {
        if (!::edSplitBtn.isInitialized) return
        val on = cropCanvas.splitCompare
        edSplitBtn.background = pillBg(if (on) "#D9462F" else "#1E1E2A", 9, if (on) "#D9462F" else "#2E2E3F")
    }

    private fun updateHistogramVisibility() {
        if (!::histogramView.isInitialized) return
        histogramView.visibility = if (histogramVisible) View.VISIBLE else View.GONE
        histogramToggleBadge.visibility = if (histogramVisible) View.GONE else View.VISIBLE
    }

    private fun runAutoFix() {
        val bmp = cropCanvas.photoBitmap ?: return
        edAutoBtn.isEnabled = false
        edAutoBtn.alpha = 0.5f
        renderExec.execute {
            val autoAdj = try { RovingDevelopEngine.autoFix(bmp) } catch (_: Exception) { emptyMap() }
            mainHandler.post {
                edAutoBtn.isEnabled = true
                edAutoBtn.alpha = 1f
                if (editorOverlay.visibility != View.VISIBLE) return@post
                val merged = LinkedHashMap(editorDraft.toAdjMap())
                for (k in listOf("b", "c", "hi", "sh", "wh", "bk", "tmp", "tnt", "vib")) merged.remove(k)
                merged.putAll(autoAdj)
                editorDraft = editorDraft.withAdjMap(merged, nextPresetKey = "custom", nextDeskPresetId = "")
                cropCanvas.edit = editorDraft
                cropCanvas.requestFullQualityRender()
                pushHistory(editorDraft)
                syncEditorControls()
                Toast.makeText(activity, "Auto Fix applied", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun showEditorMoreMenu() {
        val hasCopy = copiedLook != null
        val items = arrayOf(
            "Save & Open Print",
            if (histogramVisible) "Hide RGB Histogram" else "Show RGB Histogram",
            "Copy Settings",
            if (hasCopy) "Paste Settings" else "Paste Settings (empty)",
            if (applyToneToNewShots) "✓ Auto-apply look to new shots (ON)" else "Auto-apply look to new shots (OFF)",
            "Reset All Adjustments"
        )
        AlertDialog.Builder(activity)
            .setTitle("Editor Tools")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> commitEditorChanges(openPrintAfter = true)
                    1 -> {
                        histogramVisible = !histogramVisible
                        updateHistogramVisibility()
                    }
                    2 -> {
                        copiedLook = editorDraft.copy(
                            zoom = 1f, panX = 0f, panY = 0f, rotate90 = 0, straightenDeg = 0f, flipH = false,
                            deskLook = DeskLook.forNewShots(editorDraft.deskLook)
                        )
                        Toast.makeText(activity, "Settings copied", Toast.LENGTH_SHORT).show()
                    }
                    3 -> {
                        val c = copiedLook
                        if (c == null) {
                            Toast.makeText(activity, "Copy settings from a photo first", Toast.LENGTH_SHORT).show()
                        } else {
                            editorDraft = editorDraft.withAdjMap(
                                c.toAdjMap(),
                                nextPresetKey = c.presetKey,
                                nextDeskPresetId = c.deskPresetId,
                                nextAmount = c.presetAmount,
                                nextBase = c.presetBase
                            ).copy(deskLook = c.deskLook)
                            cropCanvas.edit = editorDraft
                            cropCanvas.requestFullQualityRender()
                            pushHistory(editorDraft)
                            syncEditorControls()
                            if (activeEditorTool == TOOL_SKIN || activeEditorTool == TOOL_MASKS) refreshLookPane()
                            Toast.makeText(activity, "Settings pasted", Toast.LENGTH_SHORT).show()
                        }
                    }
                    4 -> {
                        applyToneToNewShots = !applyToneToNewShots
                        if (applyToneToNewShots) {
                            defaultToneTemplate = editorDraft.copy(deskLook = DeskLook.forNewShots(editorDraft.deskLook))
                            Toast.makeText(activity, "New shots will auto-use this look", Toast.LENGTH_SHORT).show()
                        } else {
                            Toast.makeText(activity, "Auto-apply to new shots turned OFF", Toast.LENGTH_SHORT).show()
                        }
                    }
                    5 -> {
                        editorDraft = PhotoEdit()
                        cropCanvas.edit = editorDraft
                        cropCanvas.requestFullQualityRender()
                        lookSel = -1; lookSkinOpen = false
                        pushHistory(editorDraft)
                        syncEditorControls()
                        refreshLookPane()
                    }
                }
            }
            .show()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun buildSnapseedEditorOverlay() {
        editorOverlay = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#0A0A0E"))
            visibility = View.GONE
            isClickable = true
            isFocusable = true
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }

        val col = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }

        // --- Clean Lightroom-Style Top Bar: [✕] · [↶] [↷] [✦ Auto] [◫] [⋯] · [✓ Save] ---
        val topBar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#13131A"))
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }
        topBar.addView(makeBtn("✕", "#1E1E2A", textSp = 13f, heightDp = 34, radDp = 9, strokeHex = "#2E2E3F") {
            editorOverlay.visibility = View.GONE
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(36), dp(34)).apply { rightMargin = dp(6) } })

        edUndoBtn = makeBtn("↶", "#1E1E2A", textSp = 15f, heightDp = 34, radDp = 9, strokeHex = "#2E2E3F") {
            stepHistory(-1)
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(36), dp(34)).apply { rightMargin = dp(4) } }
        topBar.addView(edUndoBtn)

        edRedoBtn = makeBtn("↷", "#1E1E2A", textSp = 15f, heightDp = 34, radDp = 9, strokeHex = "#2E2E3F") {
            stepHistory(1)
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(36), dp(34)).apply { rightMargin = dp(6) } }
        topBar.addView(edRedoBtn)

        edAutoBtn = makeBtn("✦ Auto", "#1E1E2A", textSp = 11.5f, heightDp = 34, radDp = 9, strokeHex = "#3E3E56") {
            runAutoFix()
        }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)).apply { rightMargin = dp(4) } }
        topBar.addView(edAutoBtn)

        edSplitBtn = makeBtn("◫", "#1E1E2A", textSp = 14f, heightDp = 34, radDp = 9, strokeHex = "#2E2E3F") {
            cropCanvas.splitCompare = !cropCanvas.splitCompare
            updateSplitButtonUi()
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(36), dp(34)).apply { rightMargin = dp(4) } }
        topBar.addView(edSplitBtn)

        topBar.addView(makeBtn("⋯", "#1E1E2A", textSp = 15f, heightDp = 34, radDp = 9, strokeHex = "#2E2E3F") {
            showEditorMoreMenu()
        }.apply { layoutParams = LinearLayout.LayoutParams(dp(36), dp(34)) })

        topBar.addView(View(activity).apply { layoutParams = LinearLayout.LayoutParams(0, 1, 1f) })

        topBar.addView(makeBtn("✓ Save", "#D9462F", textSp = 12f, heightDp = 34, radDp = 9) {
            commitEditorChanges(openPrintAfter = false)
        })
        col.addView(topBar)

        // --- Pinned Photo Canvas + Floating Live RGB Histogram HUD ---
        val stageWrap = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#09090D"))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        cropCanvas = SnapseedCropCanvasView(activity).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            onEditChanged = { updated ->
                editorDraft = updated
            }
            onEditCommit = { updated ->
                editorDraft = updated
                pushHistory(updated)
            }
            onPreviewRendered = { bmp ->
                thumbExec.execute {
                    val h = try { RovingDevelopEngine.computeHistogram(bmp) } catch (_: Exception) { null }
                    if (h != null) mainHandler.post { if (::histogramView.isInitialized) histogramView.histogram = h }
                }
            }
        }
        stageWrap.addView(cropCanvas)

        histogramView = RgbHistogramView(activity).apply {
            layoutParams = FrameLayout.LayoutParams(dp(106), dp(46), Gravity.TOP or Gravity.END).apply {
                setMargins(0, dp(8), dp(10), 0)
            }
            setOnClickListener {
                histogramVisible = false
                updateHistogramVisibility()
            }
        }
        stageWrap.addView(histogramView)

        histogramToggleBadge = TextView(activity).apply {
            text = "RGB"
            textSize = 10f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#B5B0C4"))
            background = pillBg("#BF161620", 8, "#35354A")
            setPadding(dp(8), dp(4), dp(8), dp(4))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
                setMargins(0, dp(8), dp(10), 0)
            }
            setOnClickListener {
                histogramVisible = true
                updateHistogramVisibility()
            }
        }
        stageWrap.addView(histogramToggleBadge)
        col.addView(stageWrap)

        // --- Active Tool Panel Container (One Tool at a Time — Snapseed / Lightroom Mobile style) ---
        edToolPanesHost = FrameLayout(activity).apply {
            setBackgroundColor(Color.parseColor("#13131B"))
            setPadding(dp(12), dp(8), dp(12), dp(6))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(196))
        }

        edLooksPane = buildLooksPane()
        edLightPane = buildSliderGroupPane(RovingDevelopEngine.LIGHT_SLIDERS)
        edColorPane = buildSliderGroupPane(RovingDevelopEngine.COLOR_SLIDERS)
        edHslPane = buildHslMixerPane()
        edEffectsPane = buildSliderGroupPane(RovingDevelopEngine.EFFECTS_SLIDERS)
        edSkinPane = buildSkinPane()
        edMasksPane = buildMasksPane()
        edCropPane = buildCropPane()

        edToolPanesHost.addView(edLooksPane)
        edToolPanesHost.addView(edLightPane)
        edToolPanesHost.addView(edColorPane)
        edToolPanesHost.addView(edHslPane)
        edToolPanesHost.addView(edEffectsPane)
        edToolPanesHost.addView(edSkinPane)
        edToolPanesHost.addView(edMasksPane)
        edToolPanesHost.addView(edCropPane)
        col.addView(edToolPanesHost)

        // --- Bottom 8-Tool Icon Rail ---
        val railScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            setBackgroundColor(Color.parseColor("#0E0E14"))
            setPadding(dp(6), dp(6), dp(6), dp(10))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        val railRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        toolRailBtns.clear()
        val tools = listOf(
            "✦" to "Looks",
            "☀" to "Light",
            "◐" to "Colour",
            "◎" to "HSL",
            "❖" to "Effects",
            "☺" to "Skin",
            "◩" to "Masks",
            "✂" to "Crop"
        )
        tools.forEachIndexed { idx, (glyph, name) ->
            val tab = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setPadding(dp(11), dp(6), dp(11), dp(6))
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    rightMargin = dp(4)
                }
                addView(TextView(activity).apply {
                    tag = "icon"
                    text = glyph
                    textSize = 15f
                    gravity = Gravity.CENTER
                })
                addView(TextView(activity).apply {
                    tag = "lbl"
                    text = name
                    textSize = 10.5f
                    setTypeface(typeface, Typeface.BOLD)
                    gravity = Gravity.CENTER
                })
                setOnClickListener { selectEditorTool(idx) }
            }
            toolRailBtns.add(tab)
            railRow.addView(tab)
        }
        railScroll.addView(railRow)
        col.addView(railScroll)

        cropCanvas.onLookTouch = { action, u, v -> onLookTouch(action, u, v) }
        editorOverlay.addView(col)
    }

    private fun buildLooksPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val vScroll = ScrollView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val inner = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        inner.addView(TextView(activity).apply {
            text = "Tap a look · Hold photo to compare Original"
            textSize = 10.5f
            setTextColor(Color.parseColor("#8F8B9C"))
            setPadding(0, 0, 0, dp(6))
        })
        val scroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        lookCardsRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        scroll.addView(lookCardsRow)
        inner.addView(scroll)

        presetAmountHost = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(6)
            }
        }
        presetAmountSlider = StudioSliderRow(
            context = activity,
            title = "Preset Amount",
            minVal = 0,
            maxVal = 150,
            defaultVal = 100,
            unitSuffix = "%",
            accentColor = Color.parseColor("#D9462F"),
            onChange = { v, fromUser ->
                if (fromUser && !editorSyncingUi) {
                    cropCanvas.isSliderDragging = true
                    editorDraft = editorDraft.withPresetAmount(v)
                    cropCanvas.edit = editorDraft
                }
            },
            onRelease = {
                cropCanvas.requestFullQualityRender()
                pushHistory(editorDraft)
                syncEditorControls()
            }
        )
        presetAmountHost.addView(presetAmountSlider)
        inner.addView(presetAmountHost)
        vScroll.addView(inner)
        pane.addView(vScroll)
        return pane
    }

    private fun buildSliderGroupPane(specs: List<RovingDevelopEngine.SliderSpec>): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val scroll = ScrollView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val list = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        for (spec in specs) {
            val row = StudioSliderRow(
                context = activity,
                title = spec.label,
                minVal = spec.min,
                maxVal = spec.max,
                defaultVal = 0,
                leftColor = spec.leftColor,
                rightColor = spec.rightColor,
                accentColor = Color.parseColor("#E5E7EB"),
                onChange = { v, fromUser ->
                    if (fromUser && !editorSyncingUi) {
                        cropCanvas.isSliderDragging = true
                        editorDraft = editorDraft.withValue(spec.key, v)
                        cropCanvas.edit = editorDraft
                    }
                },
                onRelease = {
                    cropCanvas.requestFullQualityRender()
                    pushHistory(editorDraft)
                }
            )
            developSliders[spec.key] = row
            list.addView(row)
        }
        scroll.addView(list)
        pane.addView(scroll)
        return pane
    }

    private fun buildHslMixerPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val head = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(6) }
        }
        hslBandTitle = TextView(activity).apply {
            text = "Red Channel"
            textSize = 12.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        head.addView(hslBandTitle)
        head.addView(makeBtn("Reset band", "#222230", textSp = 11f, heightDp = 26, radDp = 8) {
            val code = RovingDevelopEngine.MIX_CODES[activeHslBand]
            editorDraft = editorDraft
                .withValue("m${code}h", 0)
                .withValue("m${code}s", 0)
                .withValue("m${code}l", 0)
            cropCanvas.edit = editorDraft
            cropCanvas.requestFullQualityRender()
            pushHistory(editorDraft)
            rebuildHslBandUi()
        })
        pane.addView(head)

        hslDotsRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(6) }
        }
        pane.addView(hslDotsRow)

        val scroll = ScrollView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        hslSlidersHost = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(hslSlidersHost)
        pane.addView(scroll)
        return pane
    }

    private fun rebuildHslBandUi() {
        if (!::hslDotsRow.isInitialized) return
        hslDotsRow.removeAllViews()
        for (i in 0 until 8) {
            val code = RovingDevelopEngine.MIX_CODES[i]
            val hex = RovingDevelopEngine.MIX_HEX[i]
            val selected = i == activeHslBand
            val edited = editorDraft.valueOf("m${code}h") != 0 || editorDraft.valueOf("m${code}s") != 0 || editorDraft.valueOf("m${code}l") != 0
            val dotWrap = FrameLayout(activity).apply {
                layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f)
                setOnClickListener {
                    activeHslBand = i
                    rebuildHslBandUi()
                }
            }
            val size = if (selected) dp(26) else dp(20)
            val dot = View(activity).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(Color.parseColor(hex))
                    if (selected) setStroke(dp(2), Color.WHITE)
                    else if (edited) setStroke(dp(2), Color.parseColor("#9CA3AF"))
                }
                layoutParams = FrameLayout.LayoutParams(size, size, Gravity.CENTER)
            }
            dotWrap.addView(dot)
            hslDotsRow.addView(dotWrap)
        }

        val code = RovingDevelopEngine.MIX_CODES[activeHslBand]
        val bandColor = Color.parseColor(RovingDevelopEngine.MIX_HEX[activeHslBand])
        hslBandTitle.text = "${RovingDevelopEngine.MIX_NAMES[activeHslBand]} · 8-Colour Mixer"
        hslSlidersHost.removeAllViews()
        val channels = listOf(
            "m${code}h" to "Hue",
            "m${code}s" to "Saturation",
            "m${code}l" to "Luminance"
        )
        for ((key, title) in channels) {
            val row = StudioSliderRow(
                context = activity,
                title = title,
                minVal = -100,
                maxVal = 100,
                defaultVal = 0,
                accentColor = bandColor,
                onChange = { v, fromUser ->
                    if (fromUser && !editorSyncingUi) {
                        cropCanvas.isSliderDragging = true
                        editorDraft = editorDraft.withValue(key, v)
                        cropCanvas.edit = editorDraft
                    }
                },
                onRelease = {
                    cropCanvas.requestFullQualityRender()
                    pushHistory(editorDraft)
                    rebuildHslBandUi()
                }
            )
            row.setValue(editorDraft.valueOf(key), notify = false)
            hslSlidersHost.addView(row)
        }
    }

    private fun buildCropPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val vScroll = ScrollView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val inner = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        val xformRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(6) }
        }
        xformRow.addView(makeBtn("↻ 90°", "#222230", textSp = 12f, heightDp = 34, radDp = 9, strokeHex = "#323246") {
            editorDraft = editorDraft.copy(rotate90 = (editorDraft.rotate90 + 90) % 360)
            cropCanvas.edit = editorDraft
            pushHistory(editorDraft)
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f).apply { rightMargin = dp(6) } })
        xformRow.addView(makeBtn("⇄ Flip", "#222230", textSp = 12f, heightDp = 34, radDp = 9, strokeHex = "#323246") {
            editorDraft = editorDraft.copy(flipH = !editorDraft.flipH)
            cropCanvas.edit = editorDraft
            pushHistory(editorDraft)
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f).apply { rightMargin = dp(6) } })
        xformRow.addView(makeBtn("Reset Crop", "#222230", textSp = 12f, heightDp = 34, radDp = 9, strokeHex = "#323246") {
            editorDraft = editorDraft.resetCrop()
            cropCanvas.edit = editorDraft
            pushHistory(editorDraft)
            syncEditorControls()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f) })
        inner.addView(xformRow)

        straightenSlider = StudioSliderRow(
            context = activity,
            title = "Straighten (tenths °)",
            minVal = -150,
            maxVal = 150,
            defaultVal = 0,
            accentColor = Color.parseColor("#6366F1"),
            onChange = { v, fromUser ->
                if (fromUser && !editorSyncingUi) {
                    editorDraft = editorDraft.copy(straightenDeg = v / 10f)
                    cropCanvas.edit = editorDraft
                }
            },
            onRelease = { pushHistory(editorDraft) }
        )
        inner.addView(straightenSlider)

        val aspectScroll = HorizontalScrollView(activity).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) }
        }
        aspectChipsRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        aspectScroll.addView(aspectChipsRow)
        inner.addView(aspectScroll)

        inner.addView(TextView(activity).apply {
            text = "Pinch to zoom · Drag photo to reframe · Double-tap to zoom"
            textSize = 10.5f
            setTextColor(Color.parseColor("#8F8B9C"))
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, 0)
        })
        vScroll.addView(inner)
        pane.addView(vScroll)
        return pane
    }

    private fun selectEditorTool(idx: Int) {
        activeEditorTool = idx
        edLooksPane.visibility = if (idx == TOOL_LOOKS) View.VISIBLE else View.GONE
        edLightPane.visibility = if (idx == TOOL_LIGHT) View.VISIBLE else View.GONE
        edColorPane.visibility = if (idx == TOOL_COLOR) View.VISIBLE else View.GONE
        edHslPane.visibility = if (idx == TOOL_HSL) View.VISIBLE else View.GONE
        edEffectsPane.visibility = if (idx == TOOL_EFFECTS) View.VISIBLE else View.GONE
        edSkinPane.visibility = if (idx == TOOL_SKIN) View.VISIBLE else View.GONE
        edMasksPane.visibility = if (idx == TOOL_MASKS) View.VISIBLE else View.GONE
        edCropPane.visibility = if (idx == TOOL_CROP) View.VISIBLE else View.GONE

        cropCanvas.cropMode = (idx == TOOL_CROP)
        lookTab = (idx == TOOL_MASKS)
        if (idx == TOOL_HSL) rebuildHslBandUi()
        if (idx == TOOL_SKIN || idx == TOOL_MASKS) refreshLookPane() else updateLookTouch()

        toolRailBtns.forEachIndexed { i, tab ->
            val active = i == idx
            tab.background = pillBg(if (active) "#242434" else "#0E0E14", 10, if (active) "#D9462F" else null)
            val icon = tab.findViewWithTag<TextView>("icon")
            val lbl = tab.findViewWithTag<TextView>("lbl")
            val fg = if (active) Color.WHITE else Color.parseColor("#8F8B9C")
            icon?.setTextColor(if (active) Color.parseColor("#F9735B") else fg)
            lbl?.setTextColor(fg)
        }
    }

    private fun rebuildLookPreviewCards() {
        if (!::lookCardsRow.isInitialized) return
        val gen = lookCardsGen.incrementAndGet()
        val thumbSrc = lookThumbSource
        val deskPresets = callbacks.deskEditPresets()
        lookCardsRow.removeAllViews()

        fun addCard(
            title: String,
            isActive: Boolean,
            isDesk: Boolean,
            adj: Map<String, Int>,
            onClick: () -> Unit
        ) {
            val card = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_HORIZONTAL
                background = pillBg(if (isActive) "#261B1D" else "#1B1B26", 11, if (isActive) "#D9462F" else "#2B2B3C")
                setPadding(dp(4), dp(4), dp(4), dp(5))
                layoutParams = LinearLayout.LayoutParams(dp(74), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    rightMargin = dp(7)
                }
                setOnClickListener { onClick() }
            }
            val iv = ImageView(activity).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                background = pillBg("#0D0D12", 8)
                clipToOutline = true
                layoutParams = LinearLayout.LayoutParams(dp(64), dp(64))
            }
            card.addView(iv)
            card.addView(TextView(activity).apply {
                text = if (isDesk) "★ $title" else title
                textSize = 10f
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(if (isActive) Color.WHITE else Color.parseColor("#C7C3D4"))
                gravity = Gravity.CENTER
                setPadding(dp(2), dp(4), dp(2), 0)
            })
            lookCardsRow.addView(card)

            if (thumbSrc != null && !thumbSrc.isRecycled) {
                if (adj.isEmpty()) {
                    iv.setImageBitmap(thumbSrc)
                } else {
                    thumbExec.execute {
                        if (gen != lookCardsGen.get()) return@execute
                        val graded = try { RovingDevelopEngine.applyToBitmap(thumbSrc, adj, mutateInPlace = false) } catch (_: Exception) { null }
                        if (graded != null) {
                            mainHandler.post {
                                if (gen == lookCardsGen.get()) iv.setImageBitmap(graded)
                            }
                        }
                    }
                }
            }
        }

        // Synced Laptop "My presets" first
        for (lp in deskPresets) {
            val active = editorDraft.presetKey == "desk" && editorDraft.deskPresetId == lp.id
            addCard(lp.name, active, true, lp.adj) {
                editorDraft = editorDraft.withDeskPreset(lp.id, lp.adj)
                cropCanvas.edit = editorDraft
                cropCanvas.requestFullQualityRender()
                pushHistory(editorDraft)
                syncEditorControls()
                rebuildLookPreviewCards()
                if (!deskPresetHintShown) {
                    deskPresetHintShown = true
                    Toast.makeText(activity, "Synced My preset applied (full AI/denoise also runs on Laptop Desk)", Toast.LENGTH_LONG).show()
                }
            }
        }
        // Built-in Lightroom Looks
        for (look in RovingDevelopEngine.BUILTIN_LOOKS) {
            val active = editorDraft.presetKey == look.key
            addCard(look.name, active, false, look.adj) {
                editorDraft = editorDraft.withPreset(look.key)
                cropCanvas.edit = editorDraft
                cropCanvas.requestFullQualityRender()
                pushHistory(editorDraft)
                syncEditorControls()
                rebuildLookPreviewCards()
            }
        }
    }

    private fun syncEditorControls() {
        editorSyncingUi = true
        try {
            for ((key, row) in developSliders) {
                row.setValue(editorDraft.valueOf(key), notify = false)
            }
            straightenSlider.setValue((editorDraft.straightenDeg * 10f).roundToInt(), notify = false)
            val showAmt = editorDraft.presetBase.isNotEmpty() && editorDraft.presetKey != "none" && editorDraft.presetKey != "custom"
            presetAmountHost.visibility = if (showAmt) View.VISIBLE else View.GONE
            if (showAmt) presetAmountSlider.setValue(editorDraft.presetAmount, notify = false)

            aspectChipsRow.removeAllViews()
            val aspects = listOf("frame" to "Frame", "4x6" to "4×6", "2x6" to "2×6", "5x7" to "5×7", "1x1" to "1:1", "3x4" to "3:4", "16x9" to "16:9")
            for ((k, lbl) in aspects) {
                val active = editorDraft.aspectKey == k
                aspectChipsRow.addView(makeBtn(lbl, if (active) "#D9462F" else "#222230", textSp = 11.5f, heightDp = 32, radDp = 9) {
                    editorDraft = editorDraft.copy(aspectKey = k, panX = 0f, panY = 0f)
                    cropCanvas.edit = editorDraft
                    pushHistory(editorDraft)
                    syncEditorControls()
                }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)).apply { rightMargin = dp(6) } })
            }
            if (activeEditorTool == TOOL_HSL) rebuildHslBandUi()
        } finally {
            editorSyncingUi = false
        }
    }

    // =========================================================================
    // Skin & Masks Tabs (synced via PB4U-LOOK1 to Laptop Desk)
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
    private var brushRadius = 0.04f
    private var brushFeather = 50

    private fun lookObj(): org.json.JSONObject = DeskLook.parse(editorDraft.deskLook)

    private fun setLook(o: org.json.JSONObject) {
        val mk = o.optJSONArray("mk")
        if (mk != null && mk.length() == 0) o.remove("mk")
        editorDraft = editorDraft.copy(deskLook = if (o.length() == 0) "" else o.toString())
        cropCanvas.edit = editorDraft
    }

    private fun buildSkinPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val scroll = ScrollView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val col = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        val skinRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(4))
        }
        skinRow.addView(TextView(activity).apply {
            text = "Skin Tone Enhance"
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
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
                setLook(o); pushHistory(editorDraft); refreshLookPane()
            }
        }
        lookSkinSwitch = sw
        skinRow.addView(sw)
        col.addView(skinRow)
        col.addView(TextView(activity).apply {
            text = "Close preview on phone; full render applied on Laptop Desk."
            textSize = 10.5f; setTextColor(Color.parseColor("#8F8B9C")); setPadding(0, 0, 0, dp(6))
        })
        lookSkinBox = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        col.addView(lookSkinBox)
        scroll.addView(col)
        pane.addView(scroll)
        return pane
    }

    private fun buildMasksPane(): LinearLayout {
        val pane = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val scroll = ScrollView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        val col = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }

        val addScroll = HorizontalScrollView(activity).apply { isHorizontalScrollBarEnabled = false }
        val addRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        val kinds = listOf(
            "fs" to "+ All skin", "p0" to "+ Person", "p1" to "+ Background",
            "ff" to "+ Face", "fk" to "+ Neck/Body", "fh" to "+ Hair", "fc" to "+ Clothes",
            "b" to "+ Brush", "r" to "+ Radial", "l" to "+ Linear", "c" to "+ Colour", "y" to "+ Luma"
        )
        for ((k, label) in kinds) {
            addRow.addView(makeBtn(label, "#222232", textSp = 11f, heightDp = 30, radDp = 8, strokeHex = "#34344A") { addLookMask(k) }
                .apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(30)).apply { rightMargin = dp(6) } })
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
        return pane
    }

    private fun addLookMask(kind: String) {
        val o = lookObj(); val mk = DeskLook.masks(o)
        if (mk.length() >= DeskLook.MAX_MASKS) { Toast.makeText(activity, "Up to ${DeskLook.MAX_MASKS} masks on one photo", Toast.LENGTH_SHORT).show(); return }
        val m = org.json.JSONObject().put("t", kind.substring(0, 1)).put("a", org.json.JSONObject())
        when (kind) {
            "p1" -> m.put("i", 1)
            "fs" -> m.put("pt", "s").put("sub", 1)
            "ff" -> m.put("pt", "f").put("sub", 1)
            "fk" -> m.put("pt", "k").put("sub", 1)
            "fh" -> m.put("pt", "h")
            "fc" -> m.put("pt", "c")
            "b" -> m.put("s", org.json.JSONArray())
            "r" -> m.put("x", 0.5).put("y", 0.42).put("rx", 0.2).put("ry", 0.28).put("f", 50)
            "l" -> m.put("x0", 0.5).put("y0", 0.0).put("x1", 0.5).put("y1", 0.45)
            "c" -> m.put("tol", 30)
            "y" -> m.put("lo", 70).put("hi", 100)
        }
        mk.put(m)
        lookSel = mk.length() - 1
        lookOverlay = kind != "p0" && kind != "p1" && !kind.startsWith("f")
        setLook(o); pushHistory(editorDraft); refreshLookPane()
        if (kind == "p0" || kind == "p1" || kind.startsWith("f")) {
            Toast.makeText(activity, "Laptop Desk AI finds this region automatically when sent.", Toast.LENGTH_LONG).show()
        }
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

    private fun refreshLookChips() {
        if (!::lookMaskChips.isInitialized) return
        lookMaskChips.removeAllViews()
        val mk = lookObj().optJSONArray("mk") ?: org.json.JSONArray()
        if (lookSel >= mk.length()) lookSel = mk.length() - 1
        for (i in 0 until mk.length()) {
            val m = mk.optJSONObject(i) ?: continue
            val label = "${i + 1} · ${DeskLook.maskName(m)}" + (if (DeskLook.maskEffective(m)) "" else " ·")
            lookMaskChips.addView(makeBtn(label, if (i == lookSel) "#D9462F" else "#222230", textSp = 11f, heightDp = 28, radDp = 8) {
                lookSel = if (lookSel == i) -1 else i
                val t = mk.optJSONObject(i)?.optString("t") ?: ""
                lookOverlay = lookSel >= 0 && t != "p" && t != "f"
                refreshLookPane()
            }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(28)).apply { rightMargin = dp(6) } })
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
        if (skinOn) {
            for (k in DeskLook.SKIN_KEYS) {
                val key = k[0] as String
                val row = StudioSliderRow(
                    context = activity,
                    title = k[1] as String,
                    minVal = k[2] as Int,
                    maxVal = k[3] as Int,
                    defaultVal = 0,
                    unitSuffix = if (key == "sks" || key == "skc" || key == "skrd") "%" else "",
                    accentColor = Color.parseColor("#F59E0B"),
                    onChange = { v, fromUser ->
                        if (fromUser) {
                            val n = lookObj(); if (v != 0) n.put(key, v) else n.remove(key); setLook(n)
                        }
                    },
                    onRelease = { pushHistory(editorDraft) }
                )
                row.setValue(o.optInt(key, 0), notify = false)
                lookSkinBox.addView(row)
            }
        }
        refreshLookChips()
        lookMaskPanel.removeAllViews()
        val m = selectedLookMask(o) ?: return
        val t = m.optString("t")
        val row = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
        fun small(label: String, on: Boolean, click: () -> Unit) = makeBtn(label, if (on) "#D9462F" else "#222230", textSp = 11f, heightDp = 28, radDp = 8, onClick = click)
            .apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(28)).apply { rightMargin = dp(5) } }
        fun editSel(change: (org.json.JSONObject) -> Unit) { val n = lookObj(); selectedLookMask(n)?.let(change); setLook(n) }

        row.addView(small("Invert", m.optInt("i", 0) != 0) { editSel { sm -> if (sm.optInt("i", 0) != 0) sm.remove("i") else sm.put("i", 1) }; pushHistory(editorDraft); refreshLookPane() })
        if (t != "p" && t != "f") row.addView(small(if (lookOverlay) "Overlay ON" else "Overlay", lookOverlay) { lookOverlay = !lookOverlay; refreshLookPane() })
        if (t == "b") {
            row.addView(small(if (lookErase) "Erasing" else "Erase", lookErase) { lookErase = !lookErase; refreshLookPane() })
            row.addView(small("Undo Stroke", false) { editSel { s -> val arr = s.optJSONArray("s"); if (arr != null && arr.length() > 0) arr.remove(arr.length() - 1) }; pushHistory(editorDraft); refreshLookChips() })
        }
        row.addView(small("Delete", false) {
            val n = lookObj(); val arr = n.optJSONArray("mk"); if (arr != null && lookSel in 0 until arr.length()) arr.remove(lookSel)
            lookSel = -1; setLook(n); pushHistory(editorDraft); refreshLookPane()
        })
        lookMaskPanel.addView(HorizontalScrollView(activity).apply { isHorizontalScrollBarEnabled = false; addView(row) })

        // Mask strength (0-100%)
        val amtSlider = StudioSliderRow(
            context = activity,
            title = "Mask Strength",
            minVal = 0,
            maxVal = 100,
            defaultVal = 100,
            unitSuffix = "%",
            accentColor = Color.parseColor("#D9462F"),
            onChange = { v, fromUser ->
                if (fromUser) {
                    editSel { if (v < 100) it.put("amt", v) else it.remove("amt") }
                }
            },
            onRelease = { pushHistory(editorDraft) }
        )
        amtSlider.setValue(m.optInt("amt", 100), notify = false)
        lookMaskPanel.addView(amtSlider)

        fun addMaskParamSlider(title: String, minV: Int, maxV: Int, def: Int, cur: Int, onChange: (Int) -> Unit) {
            val sr = StudioSliderRow(
                context = activity, title = title, minVal = minV, maxVal = maxV, defaultVal = def, unitSuffix = "%",
                onChange = { v, fromUser -> if (fromUser) onChange(v) },
                onRelease = { pushHistory(editorDraft); refreshLookChips() }
            )
            sr.setValue(cur, notify = false)
            lookMaskPanel.addView(sr)
        }
        when (t) {
            "b" -> {
                addMaskParamSlider("Brush Size", 1, 40, 8, (brushRadius * 200).toInt()) { v -> brushRadius = v.coerceAtLeast(1) / 200f; updateLookTouch() }
                addMaskParamSlider("Feather", 0, 100, 50, brushFeather) { v -> brushFeather = v; updateLookTouch() }
            }
            "r" -> addMaskParamSlider("Feather", 0, 100, 50, m.optInt("f", 50)) { v -> editSel { it.put("f", v) } }
            "c" -> addMaskParamSlider("Colour Tolerance", 0, 100, 30, m.optInt("tol", 30)) { v -> editSel { it.put("tol", v) } }
            "y" -> {
                addMaskParamSlider("Darkest", 0, 100, 70, m.optInt("lo", 70)) { v -> editSel { it.put("lo", v) } }
                addMaskParamSlider("Brightest", 0, 100, 100, m.optInt("hi", 100)) { v -> editSel { it.put("hi", v) } }
            }
        }
        val a = m.optJSONObject("a") ?: org.json.JSONObject()
        for (k in DeskLook.MASK_KEYS) {
            val key = k[0] as String
            val sr = StudioSliderRow(
                context = activity,
                title = k[1] as String,
                minVal = k[2] as Int,
                maxVal = k[3] as Int,
                defaultVal = 0,
                onChange = { v, fromUser ->
                    if (fromUser) {
                        if (lookOverlay) { lookOverlay = false; updateLookTouch() } // Hide red overlay while adjusting so change shows!
                        editSel { sm -> val aa = sm.optJSONObject("a") ?: org.json.JSONObject().also { sm.put("a", it) }; if (v != 0) aa.put(key, v) else aa.remove(key) }
                    }
                },
                onRelease = { pushHistory(editorDraft); refreshLookChips() }
            )
            sr.setValue(a.optInt(key, 0), notify = false)
            lookMaskPanel.addView(sr)
        }
    }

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
                        setLook(o); pushHistory(editorDraft); refreshLookPane(); return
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
                setLook(o); pushHistory(editorDraft); refreshLookChips(); return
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
            Toast.makeText(activity, "Edits saved", Toast.LENGTH_SHORT).show()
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
            background = pillBg("#161620", 22, "#2A2A3A")
            setPadding(dp(16), dp(14), dp(16), dp(18))
            isClickable = true
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
        }

        val head = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        head.addView(TextView(activity).apply {
            text = "Wireless Camera"
            textSize = 17.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        head.addView(makeBtn("Scan", "#272738", textSp = 12f, heightDp = 34, radDp = 10, strokeHex = "#3E3E56") {
            wirelessCam.scanAsync(
                onUpdate = { mainHandler.post { refreshCameraModal() } },
                onDone = { mainHandler.post { refreshCameraModal(); refreshTopPills() } }
            )
            refreshCameraModal()
        }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(34)).apply { rightMargin = dp(6) } })
        head.addView(makeBtn("✕", "#242432", heightDp = 34, radDp = 17) { cameraModalBackdrop.visibility = View.GONE }.apply {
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
            setTextColor(Color.parseColor("#9B97A8"))
            setPadding(0, 0, 0, dp(10))
        }
        body.addView(cameraModalStatus)

        val btnRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) }
        }
        btnRow.addView(makeBtn("+ Camera IP", "#222230", textSp = 12.5f, heightDp = 40, radDp = 10, strokeHex = "#323246") { promptCameraIp() }.apply {
            layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f).apply { rightMargin = dp(6) }
        })
        btnRow.addView(makeBtn("Phone Camera", "#1D4E3B", textSp = 12.5f, heightDp = 40, radDp = 10, strokeHex = "#2EA66B") {
            cameraModalBackdrop.visibility = View.GONE
            callbacks.onLaunchPhoneCamera()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f) })
        body.addView(btnRow)

        cameraModalList = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        body.addView(cameraModalList)

        val ftpCard = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#1C2030", 12, "#2D344E")
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) }
        }
        val ftpRow = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        ftpRow.addView(TextView(activity).apply {
            text = "Embedded FTP Auto-Receive (:2121)"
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

        val fwRow = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg("#1E1E2A", 12, "#2E2E3F")
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) }
        }
        fwRow.addView(TextView(activity).apply {
            text = "Watch Camera Connect / SnapBridge Folder"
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
            active != null -> "Connected: ${active.label()}"
            wirelessCam.isScanning() -> "Scanning Wi-Fi for Canon, Nikon, Sony, Fujifilm & GoPro…"
            cams.isEmpty() -> "Join camera Wi-Fi or connect camera & phone to the same router, then tap Scan or turn ON FTP."
            else -> "Found ${cams.size} camera(s). Tap one to connect cable-free."
        }
        cameraModalList.removeAllViews()
        if (active != null) {
            cameraModalList.addView(makeBtn("Disconnect ${active.name}", "#5C1B1B", textSp = 12.5f, heightDp = 38, radDp = 10) {
                stopLiveView()
                wirelessCam.disconnect()
                refreshCameraModal()
                refreshTopPills()
            }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(38)).apply { bottomMargin = dp(8) } })
        }
        for (c in cams) {
            val isCur = active?.id == c.id
            cameraModalList.addView(makeBtn((if (isCur) "✓ " else "") + c.label(), if (isCur) "#173A2B" else "#1E1E2A", textSp = 12.5f, heightDp = 42, radDp = 10, strokeHex = if (isCur) "#2EA66B" else "#2E2E3F") {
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
            .setMessage("Shown on ${t.hostName} in Offline Print Station (or tap Station QR).")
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
    // Live View, Shutter, Filmstrip & Stage Rendering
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
        liveViewToggleBtn.background = pillBg("#173A2B", 12, "#2EA66B")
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
                                if (liveViewOn) stageImage.setImageBitmap(bmp)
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
            liveViewToggleBtn.background = pillBg("#1E1E2A", 12, "#2E2E3F")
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
                camPillBtn.text = "● ${wCam.name}"
                camPillBtn.background = pillBg("#173A2B", 10, "#2EA66B")
            }
            usbOn -> {
                camPillBtn.text = "● ${callbacks.usbCameraName()}"
                camPillBtn.background = pillBg("#173A2B", 10, "#2EA66B")
            }
            wirelessCam.ftpEnabled -> {
                camPillBtn.text = "● FTP :${wirelessCam.ftpPort}"
                camPillBtn.background = pillBg("#1B2D48", 10, "#3B82F6")
            }
            else -> {
                camPillBtn.text = "Camera"
                camPillBtn.background = pillBg("#2A1B1C", 10, "#5A2A28")
            }
        }

        val pr = printerMgr.activeTarget
        when {
            pr != null && printerMgr.activeUsbMissing() && !printerMgr.isScanning() -> {
                printerPillBtn.text = "Printer unplugged"
                printerPillBtn.background = pillBg("#2A1B1C", 10, "#5A2A28")
            }
            pr != null && !pr.needsPin -> {
                printerPillBtn.text = "● ${pr.name}"
                printerPillBtn.background = pillBg("#173A2B", 10, "#2EA66B")
            }
            printerMgr.isScanning() -> {
                printerPillBtn.text = "Finding Printer…"
                printerPillBtn.background = pillBg("#312714", 10, "#B45309")
            }
            else -> {
                printerPillBtn.text = "Connect Printer"
                printerPillBtn.background = pillBg("#2A1B1C", 10, "#5A2A28")
            }
        }

        val qCnt = printerMgr.pendingQueueCount()
        when {
            qCnt > 0 -> {
                modesDockBtn.text = "Queue\n$qCnt waiting"
                modesDockBtn.background = pillBg("#3A2912", 12, "#D97706")
            }
            printerMgr.autoPrintEnabled -> {
                modesDockBtn.text = "Auto Print\nON"
                modesDockBtn.background = pillBg("#173A2B", 12, "#2EA66B")
            }
            else -> {
                modesDockBtn.text = "Print Hub\nManual"
                modesDockBtn.background = pillBg("#1E1E2A", 12, "#2E2E3F")
            }
        }
    }

    private fun refreshCounter() {
        if (!::counterText.isInitialized) return
        if (shots.isEmpty()) {
            counterText.text = "0 / 0 · Take a shot or tap shutter"
        } else {
            val idx = currentIndex.coerceIn(0, shots.size - 1)
            counterText.text = "${idx + 1} / ${shots.size} · Tap photo to edit · Swipe or pick below"
        }
    }

    private fun refreshFilmstrip() {
        if (!::filmstripRow.isInitialized) return
        if (shots.isEmpty()) {
            filmstripScroll.visibility = View.GONE
            return
        }
        filmstripScroll.visibility = View.VISIBLE
        filmstripRow.removeAllViews()
        val gen = filmstripGen.incrementAndGet()
        val shown = shots.take(24)
        shown.forEachIndexed { idx, s ->
            val selected = idx == currentIndex
            val cell = FrameLayout(activity).apply {
                background = pillBg("#181822", 8, if (selected) "#D9462F" else "#2B2B3C")
                setPadding(dp(2), dp(2), dp(2), dp(2))
                layoutParams = LinearLayout.LayoutParams(dp(48), dp(48)).apply { rightMargin = dp(6) }
                setOnClickListener {
                    currentIndex = idx
                    if (liveViewOn) stopLiveView() else refreshStage()
                }
            }
            val iv = ImageView(activity).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            }
            cell.addView(iv)
            if (s.edit.hasVisualEdits()) {
                val dot = View(activity).apply {
                    background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#D9462F")) }
                    layoutParams = FrameLayout.LayoutParams(dp(7), dp(7), Gravity.TOP or Gravity.END).apply {
                        setMargins(0, dp(3), dp(3), 0)
                    }
                }
                cell.addView(dot)
            }
            filmstripRow.addView(cell)
            thumbExec.execute {
                if (gen != filmstripGen.get()) return@execute
                val bmp = printerMgr.loadBasePreviewBitmap(s.file, 140)
                if (bmp != null) {
                    mainHandler.post { if (gen == filmstripGen.get()) iv.setImageBitmap(bmp) }
                }
            }
        }
    }

    private fun refreshStage() {
        if (!::stageImage.isInitialized || liveViewOn) return
        refreshCounter()
        refreshFilmstrip()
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
        editedBadge.visibility = if (shot.edit.hasVisualEdits()) View.VISIBLE else View.GONE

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
