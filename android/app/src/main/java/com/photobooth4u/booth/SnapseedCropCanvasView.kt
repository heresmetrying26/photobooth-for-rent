package com.photobooth4u.booth

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/** A laptop Photographer Desk "My preset" (from /rove-state editPresets): desk slider keys b, c, hi, sh, wh, bk, tmp, tnt, w, vib, s, cla, dhz, vig, grn, m*h/s/l, skb, … */
data class DeskEditPreset(val id: String, val name: String, val adj: Map<String, Int>)

/**
 * Non-destructive per-shot photo edit parameters shared between
 * the Lightroom-style mobile editor, the 300 DPI print compositor, and Laptop Desk sync.
 */
data class PhotoEdit(
    val zoom: Float = 1f,               // 1.0f .. 4.0f
    val panX: Float = 0f,               // -1.0f .. +1.0f (fraction of available crop slack)
    val panY: Float = 0f,               // -1.0f .. +1.0f
    val rotate90: Int = 0,              // 0, 90, 180, 270
    val straightenDeg: Float = 0f,      // -15.0f .. +15.0f
    val flipH: Boolean = false,
    val aspectKey: String = "frame",    // "frame", "4x6", "2x6", "5x7", "1x1", "3x4", "16x9"
    val exposure: Int = 0,              // -60 .. +60 (Desk key: b)
    val contrast: Int = 0,              // -50 .. +50 (Desk key: c)
    val shadows: Int = 0,               // -40 .. +100 (Desk key: sh)
    val saturation: Int = 0,            // -100 .. +60 (-100 = B&W) (Desk key: s)
    val warmth: Int = 0,                // -50 .. +50 (Desk key: w)
    val presetKey: String = "none",
    val deskPresetId: String = "",
    val deskLook: String = "",
    // New Lightroom-style Develop controls (synced with Desk keys)
    val highlights: Int = 0,            // -100 .. +40 (hi)
    val whites: Int = 0,                // -100 .. +100 (wh)
    val blacks: Int = 0,                // -100 .. +100 (bk)
    val temp: Int = 0,                  // -100 .. +100 (tmp)
    val tint: Int = 0,                  // -100 .. +100 (tnt)
    val vibrance: Int = 0,              // -100 .. +100 (vib)
    val clarity: Int = 0,               // -100 .. +100 (cla)
    val dehaze: Int = 0,                // -100 .. +100 (dhz)
    val vignette: Int = 0,              // -100 .. +100 (vig)
    val grain: Int = 0,                 // 0 .. +100 (grn)
    val hsl: Map<String, Int> = emptyMap(), // 8-colour mixer keys: mrh, mrs, mrl .. mmh, mms, mml
    val presetAmount: Int = 100,        // 0 .. 150 (%)
    val presetBase: Map<String, Int> = emptyMap()
) {
    /** The laptop preset id to send with the photo, or "" when none is picked (or it was changed afterwards). */
    fun laptopPresetId(): String =
        if (presetKey == "desk" && presetAmount == 100 && DESK_PRESET_ID_RE.matches(deskPresetId)) deskPresetId else ""

    fun toAdjMap(): Map<String, Int> {
        val m = LinkedHashMap<String, Int>()
        if (exposure != 0) m["b"] = exposure
        if (contrast != 0) m["c"] = contrast
        if (highlights != 0) m["hi"] = highlights
        if (shadows != 0) m["sh"] = shadows
        if (whites != 0) m["wh"] = whites
        if (blacks != 0) m["bk"] = blacks
        if (temp != 0) m["tmp"] = temp
        if (tint != 0) m["tnt"] = tint
        if (warmth != 0) m["w"] = warmth
        if (vibrance != 0) m["vib"] = vibrance
        if (saturation != 0) m["s"] = saturation
        if (clarity != 0) m["cla"] = clarity
        if (dehaze != 0) m["dhz"] = dehaze
        if (vignette != 0) m["vig"] = vignette
        if (grain > 0) m["grn"] = grain
        for ((k, v) in hsl) {
            if (v != 0) m[k] = v
        }
        return m
    }

    fun valueOf(key: String): Int = when (key) {
        "b" -> exposure
        "c" -> contrast
        "hi" -> highlights
        "sh" -> shadows
        "wh" -> whites
        "bk" -> blacks
        "tmp" -> temp
        "tnt" -> tint
        "w" -> warmth
        "vib" -> vibrance
        "s" -> saturation
        "cla" -> clarity
        "dhz" -> dehaze
        "vig" -> vignette
        "grn" -> grain
        else -> hsl[key] ?: 0
    }

    fun withValue(key: String, rawVal: Int): PhotoEdit {
        val v = RovingDevelopEngine.clampKey(key, rawVal)
        return when (key) {
            "b" -> copy(exposure = v, presetKey = "custom", deskPresetId = "")
            "c" -> copy(contrast = v, presetKey = "custom", deskPresetId = "")
            "hi" -> copy(highlights = v, presetKey = "custom", deskPresetId = "")
            "sh" -> copy(shadows = v, presetKey = "custom", deskPresetId = "")
            "wh" -> copy(whites = v, presetKey = "custom", deskPresetId = "")
            "bk" -> copy(blacks = v, presetKey = "custom", deskPresetId = "")
            "tmp" -> copy(temp = v, presetKey = "custom", deskPresetId = "")
            "tnt" -> copy(tint = v, presetKey = "custom", deskPresetId = "")
            "w" -> copy(warmth = v, presetKey = "custom", deskPresetId = "")
            "vib" -> copy(vibrance = v, presetKey = "custom", deskPresetId = "")
            "s" -> copy(saturation = v, presetKey = "custom", deskPresetId = "")
            "cla" -> copy(clarity = v, presetKey = "custom", deskPresetId = "")
            "dhz" -> copy(dehaze = v, presetKey = "custom", deskPresetId = "")
            "vig" -> copy(vignette = v, presetKey = "custom", deskPresetId = "")
            "grn" -> copy(grain = v, presetKey = "custom", deskPresetId = "")
            else -> {
                val nextHsl = LinkedHashMap(hsl)
                if (v == 0) nextHsl.remove(key) else nextHsl[key] = v
                copy(hsl = nextHsl, presetKey = "custom", deskPresetId = "")
            }
        }
    }

    fun withAdjMap(
        adj: Map<String, Int>,
        nextPresetKey: String = "custom",
        nextDeskPresetId: String = "",
        nextAmount: Int = 100,
        nextBase: Map<String, Int> = emptyMap()
    ): PhotoEdit {
        fun g(k: String) = RovingDevelopEngine.clampKey(k, adj[k] ?: 0)
        val nextHsl = LinkedHashMap<String, Int>()
        for (c in RovingDevelopEngine.MIX_CODES) {
            for (ch in arrayOf("h", "s", "l")) {
                val key = "m$c$ch"
                val v = (adj[key] ?: 0).coerceIn(-100, 100)
                if (v != 0) nextHsl[key] = v
            }
        }
        return copy(
            exposure = g("b"),
            contrast = g("c"),
            highlights = g("hi"),
            shadows = g("sh"),
            whites = g("wh"),
            blacks = g("bk"),
            temp = g("tmp"),
            tint = g("tnt"),
            warmth = g("w"),
            vibrance = g("vib"),
            saturation = g("s"),
            clarity = g("cla"),
            dehaze = g("dhz"),
            vignette = g("vig"),
            grain = g("grn"),
            hsl = nextHsl,
            presetKey = nextPresetKey,
            deskPresetId = nextDeskPresetId,
            presetAmount = nextAmount.coerceIn(0, 150),
            presetBase = nextBase
        )
    }

    /** Picks a laptop "My preset": applies all matching Lightroom develop keys for an accurate phone preview! */
    fun withDeskPreset(id: String, adj: Map<String, Int>): PhotoEdit {
        val base = LinkedHashMap<String, Int>()
        for ((k, v) in adj) {
            if (v != 0 && k != "skb" && k != "sks" && k != "skc" && k != "skh" && k != "sksa" && k != "skrd" && k != "skr") {
                base[k] = v
            }
        }
        return withAdjMap(base, nextPresetKey = "desk", nextDeskPresetId = id, nextAmount = 100, nextBase = base)
    }

    fun withPreset(key: String): PhotoEdit {
        val look = RovingDevelopEngine.BUILTIN_LOOKS.firstOrNull { it.key == key }
        if (look == null || look.key == "none") return resetTone()
        return withAdjMap(look.adj, nextPresetKey = look.key, nextDeskPresetId = "", nextAmount = 100, nextBase = look.adj)
    }

    fun withPresetAmount(amountPct: Int): PhotoEdit {
        if (presetBase.isEmpty()) return copy(presetAmount = amountPct.coerceIn(0, 150))
        val scaled = RovingDevelopEngine.scaleAdj(presetBase, amountPct)
        return withAdjMap(
            scaled,
            nextPresetKey = presetKey,
            nextDeskPresetId = if (amountPct == 100) deskPresetId else "",
            nextAmount = amountPct.coerceIn(0, 150),
            nextBase = presetBase
        )
    }

    companion object {
        val DESK_PRESET_ID_RE = Regex("^p[A-Za-z0-9]{6,24}$")
    }

    fun hasCropEdits(): Boolean =
        zoom > 1.005f || abs(panX) > 0.002f || abs(panY) > 0.002f ||
            (rotate90 % 360) != 0 || abs(straightenDeg) > 0.05f || flipH || aspectKey != "frame"

    fun hasToneEdits(): Boolean =
        exposure != 0 || contrast != 0 || highlights != 0 || shadows != 0 ||
            whites != 0 || blacks != 0 || temp != 0 || tint != 0 || warmth != 0 ||
            vibrance != 0 || saturation != 0 || clarity != 0 || dehaze != 0 ||
            vignette != 0 || grain > 0 || hsl.any { it.value != 0 }

    fun hasAnyEdits(): Boolean = hasCropEdits() || hasToneEdits()

    fun hasVisualEdits(): Boolean = hasAnyEdits() || DeskLook.hasLook(deskLook)

    fun toneSignature(): String {
        val sb = StringBuilder(96)
        sb.append(exposure).append('|').append(contrast).append('|').append(highlights).append('|')
            .append(shadows).append('|').append(whites).append('|').append(blacks).append('|')
            .append(temp).append('|').append(tint).append('|').append(warmth).append('|')
            .append(vibrance).append('|').append(saturation).append('|').append(clarity).append('|')
            .append(dehaze).append('|').append(vignette).append('|').append(grain)
        if (hsl.isNotEmpty()) {
            sb.append('|')
            for (k in hsl.keys.sorted()) {
                val v = hsl[k] ?: 0
                if (v != 0) sb.append(k).append('=').append(v).append(',')
            }
        }
        return sb.toString()
    }

    fun resetCrop(): PhotoEdit = copy(
        zoom = 1f, panX = 0f, panY = 0f, rotate90 = 0, straightenDeg = 0f, flipH = false, aspectKey = "frame"
    )

    fun resetTone(): PhotoEdit = copy(
        exposure = 0, contrast = 0, highlights = 0, shadows = 0, whites = 0, blacks = 0,
        temp = 0, tint = 0, warmth = 0, vibrance = 0, saturation = 0,
        clarity = 0, dehaze = 0, vignette = 0, grain = 0, hsl = emptyMap(),
        presetKey = "none", deskPresetId = "", presetAmount = 100, presetBase = emptyMap()
    )

    /** Resolves target crop aspect ratio (width / height), honoring 90° rotation & paper orientation. */
    fun targetAspect(
        overlayAspect: Float?,
        paperAspect: Float,
        photoAspect: Float,
        paperIsTwoUp: Boolean = false
    ): Float {
        val rot = ((rotate90 % 360) + 360) % 360
        val swapped = (rot == 90 || rot == 270)
        val safePhoto = photoAspect.coerceIn(0.2f, 5.0f)
        val effPhotoAspect = if (swapped) 1f / safePhoto else safePhoto
        val portraitPhoto = effPhotoAspect < 1f
        return when (aspectKey) {
            "4x6" -> if (portraitPhoto) 2f / 3f else 3f / 2f
            "2x6" -> 1f / 3f
            "5x7" -> if (portraitPhoto) 5f / 7f else 7f / 5f
            "1x1" -> 1f
            "3x4" -> if (portraitPhoto) 3f / 4f else 4f / 3f
            "16x9" -> if (portraitPhoto) 9f / 16f else 16f / 9f
            else -> {
                if (overlayAspect != null) overlayAspect
                else if (paperIsTwoUp) 1f / 3f
                else {
                    val p = paperAspect.coerceIn(0.25f, 4.0f)
                    val shortRatio = minOf(p, 1f / p)
                    val longRatio = maxOf(p, 1f / p)
                    if (portraitPhoto) shortRatio else longRatio
                }
            }
        }
    }
}

/**
 * Exact shared geometry + Lightroom develop renderer used by both the interactive mobile editor
 * and the 300 DPI print compositor so what you frame and colour-grade on screen matches the print.
 */
object PhotoEditRenderer {

    fun buildDrawMatrix(
        srcW: Float,
        srcH: Float,
        dst: RectF,
        edit: PhotoEdit
    ): Matrix {
        val dstW = dst.width().coerceAtLeast(1f)
        val dstH = dst.height().coerceAtLeast(1f)
        val rot = ((edit.rotate90 % 360) + 360) % 360
        val swapped = (rot == 90 || rot == 270)
        val effW = if (swapped) srcH else srcW
        val effH = if (swapped) srcW else srcH

        val coverScale = maxOf(dstW / effW.coerceAtLeast(1f), dstH / effH.coerceAtLeast(1f))

        val rad = Math.toRadians(abs(edit.straightenDeg.toDouble()))
        val s = if (rad > 0.0001) sin(rad).toFloat() else 0f
        val c = if (rad > 0.0001) cos(rad).toFloat() else 1f
        val needW = dstW * c + dstH * s
        val needH = dstW * s + dstH * c
        val straightenBoost = if (rad > 0.0001) {
            val bw = (effW * coverScale).coerceAtLeast(1f)
            val bh = (effH * coverScale).coerceAtLeast(1f)
            maxOf(needW / bw, needH / bh, 1f)
        } else 1f

        val userZoom = edit.zoom.coerceIn(1f, 4f)
        val totalScale = coverScale * straightenBoost * userZoom

        val scaledW = effW * totalScale
        val scaledH = effH * totalScale
        val maxPanX = ((scaledW - needW) * 0.5f).coerceAtLeast(0f)
        val maxPanY = ((scaledH - needH) * 0.5f).coerceAtLeast(0f)
        val tx = edit.panX.coerceIn(-1f, 1f) * maxPanX
        val ty = edit.panY.coerceIn(-1f, 1f) * maxPanY

        val m = Matrix()
        m.postTranslate(-srcW * 0.5f, -srcH * 0.5f)
        if (edit.flipH) m.postScale(-1f, 1f)
        if (rot != 0) m.postRotate(rot.toFloat())
        m.postScale(totalScale, totalScale)
        m.postTranslate(tx, ty)
        if (abs(edit.straightenDeg) > 0.01f) m.postRotate(edit.straightenDeg)
        m.postTranslate(dst.centerX(), dst.centerY())
        return m
    }

    /** Lightweight approximation ColorMatrix kept for skin/mask overlay compositing. */
    fun buildPreviewColorFilter(edit: PhotoEdit): ColorMatrixColorFilter? =
        buildPreviewColorMatrix(edit)?.let { ColorMatrixColorFilter(it) }

    fun buildPreviewColorMatrix(edit: PhotoEdit): ColorMatrix? {
        if (!edit.hasToneEdits()) return null
        val combined = ColorMatrix()
        if (edit.saturation != 0) {
            val sat = (1f + edit.saturation / 100f).coerceIn(0f, 2f)
            combined.postConcat(ColorMatrix().apply { setSaturation(sat) })
        }
        val expGain = Math.pow(2.0, (edit.exposure / 32.0) * 0.85).toFloat()
        val con = 1f + (edit.contrast / 100f) * 0.9f
        val scale = expGain * con
        val shadowLift = edit.shadows * 0.45f
        val conShift = 128f * (1f - con)
        val warmR = 1f + ((edit.warmth + edit.temp * 0.5f) / 100f) * 0.28f
        val warmB = 1f - ((edit.warmth + edit.temp * 0.5f) / 100f) * 0.28f
        val warmG = 1f - (edit.tint / 100f) * 0.20f
        combined.postConcat(ColorMatrix(floatArrayOf(
            scale * warmR, 0f, 0f, 0f, conShift + shadowLift,
            0f, scale * warmG, 0f, 0f, conShift + shadowLift,
            0f, 0f, scale * warmB, 0f, conShift + shadowLift,
            0f, 0f, 0f, 1f, 0f
        )))
        return combined
    }

    /** Full Lightroom Develop pass (exact pbDevRef math) for 300 DPI prints, Send-to-Desk, and previews. */
    fun bakeToneToBitmap(src: Bitmap, edit: PhotoEdit, cachedMap: RovingDevelopEngine.LumaMap? = null): Bitmap {
        if (!edit.hasToneEdits()) return src
        return RovingDevelopEngine.applyToBitmap(src, edit.toAdjMap(), cachedMap = cachedMap, mutateInPlace = true)
    }
}

/**
 * Interactive Lightroom / Snapseed Canvas for Android:
 *   - Coalesced background full Develop engine (fast drag preview + crisp full-res release)
 *   - Press-and-hold photo to compare Original (when not on Crop/Mask-draw mode)
 *   - Draggable Before / After split curtain
 *   - Pinch-zoom, 1-finger pan, double-tap zoom, live PNG frame overlay, and Skin & Masks guides
 */
class SnapseedCropCanvasView(context: Context) : View(context) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val developExec = Executors.newSingleThreadExecutor { r -> Thread(r, "pb-dev-render").also { it.isDaemon = true } }
    private val renderGen = AtomicInteger(0)

    var photoBitmap: Bitmap? = null
        set(value) {
            field = value
            resetLookCache()
            lumaMap = null
            dragBaseBitmap = value?.let { makeDragSource(it) }
            developedBitmap = value
            developedSig = ""
            scheduleDevelopRender(fastDrag = false)
            invalidate()
        }

    var overlayBitmap: Bitmap? = null
        set(value) { field = value; invalidate() }

    var paperAspect: Float = 2f / 3f
        set(value) { field = value; invalidate() }

    var paperIsTwoUp: Boolean = false
        set(value) { field = value; invalidate() }

    /** When true (Crop tab), pan/pinch/double-tap edits framing and shows 3x3 crop grid. When false, press-and-hold compares Original. */
    var cropMode: Boolean = false
        set(value) { field = value; invalidate() }

    /** Before / After vertical split curtain. */
    var splitCompare: Boolean = false
        set(value) { field = value; invalidate() }

    var splitPos: Float = 0.5f
        set(value) { field = value.coerceIn(0.05f, 0.95f); invalidate() }

    var isSliderDragging: Boolean = false

    var edit: PhotoEdit = PhotoEdit()
        set(value) {
            val prevSig = field.toneSignature()
            field = value
            val nextSig = value.toneSignature()
            if (nextSig != prevSig || developedSig != nextSig) {
                scheduleDevelopRender(fastDrag = isSliderDragging)
            }
            invalidate()
        }

    var comparingOriginal: Boolean = false
        set(value) { field = value; invalidate() }

    var interactive: Boolean = true
    var onEditChanged: ((PhotoEdit) -> Unit)? = null
    var onEditCommit: ((PhotoEdit) -> Unit)? = null
    var onPreviewRendered: ((Bitmap) -> Unit)? = null

    // ---- Skin & Masks preview + touch ----
    var lookTouchActive: Boolean = false
    var onLookTouch: ((Int, Float, Float) -> Unit)? = null
    var selectedMask: Int = -1
        set(value) { field = value; invalidate() }
    var showMaskOverlay: Boolean = false
        set(value) { field = value; invalidate() }
    var brushRadius: Float = 0.04f
    var brushFeather: Int = 50
    var brushHover: FloatArray? = null
        set(value) { field = value; invalidate() }

    private var dragBaseBitmap: Bitmap? = null
    @Volatile private var lumaMap: RovingDevelopEngine.LumaMap? = null
    @Volatile private var developedBitmap: Bitmap? = null
    @Volatile private var developedSig: String = ""
    private var lookSmall: Bitmap? = null
    private var lookBlur: Bitmap? = null
    private val lookCache = object : LinkedHashMap<String, Bitmap?>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Bitmap?>?): Boolean = size > 14
    }

    private val density = context.resources.displayMetrics.density
    private val photoPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
    private val layerPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val dstInPaint = Paint(Paint.FILTER_BITMAP_FLAG).apply { xfermode = android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.DST_IN) }
    private val srcInRed = Paint().apply { color = Color.argb(128, 235, 40, 70); xfermode = android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.SRC_IN) }
    private val guidePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; style = Paint.Style.STROKE }
    private val scrimPaint = Paint().apply { color = Color.parseColor("#C2000000") }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(180, 255, 255, 255)
        style = Paint.Style.STROKE
        strokeWidth = 1.2f * density
    }
    private val bracketPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.STROKE
        strokeWidth = 3f * density
        strokeCap = Paint.Cap.ROUND
    }
    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#66FFFFFF")
        style = Paint.Style.STROKE
        strokeWidth = 1f * density
    }
    private val splitLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        strokeWidth = 2f * density
        setShadowLayer(4f * density, 0f, 0f, Color.argb(180, 0, 0, 0))
    }
    private val splitKnobFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(235, 20, 20, 28) }
    private val splitKnobStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.STROKE
        strokeWidth = 2f * density
    }
    private val badgeBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(185, 14, 14, 20) }
    private val badgeTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = 10.5f * density
        typeface = Typeface.DEFAULT_BOLD
        textAlign = Paint.Align.CENTER
    }

    private val cropRect = RectF()
    private var isInteracting = false
    private var draggingSplit = false
    private var holdComparing = false
    private var lastTouchX = 0f
    private var lastTouchY = 0f
    private var activePointerId = MotionEvent.INVALID_POINTER_ID

    private fun makeDragSource(src: Bitmap): Bitmap {
        val longSide = max(src.width, src.height)
        if (longSide <= 540) return src
        val k = 540f / longSide
        return Bitmap.createScaledBitmap(src, max(2, (src.width * k).roundToInt()), max(2, (src.height * k).roundToInt()), true)
    }

    fun requestFullQualityRender() {
        isSliderDragging = false
        scheduleDevelopRender(fastDrag = false)
    }

    private fun scheduleDevelopRender(fastDrag: Boolean) {
        val srcFull = photoBitmap ?: return
        val curEdit = edit
        val sig = curEdit.toneSignature()
        if (!curEdit.hasToneEdits()) {
            developedSig = sig
            developedBitmap = srcFull
            invalidate()
            onPreviewRendered?.invoke(srcFull)
            return
        }
        val adj = curEdit.toAdjMap()
        val src = if (fastDrag) (dragBaseBitmap ?: srcFull) else srcFull
        val gen = renderGen.incrementAndGet()
        developExec.execute {
            if (gen != renderGen.get()) return@execute
            try {
                val needMap = (adj["cla"] ?: 0) != 0 || (adj["dhz"] ?: 0) != 0
                val map = if (needMap) (lumaMap ?: RovingDevelopEngine.buildLumaMap(srcFull).also { lumaMap = it }) else null
                if (gen != renderGen.get()) return@execute
                val rendered = RovingDevelopEngine.applyToBitmap(src, adj, cachedMap = map, mutateInPlace = false)
                mainHandler.post {
                    if (gen != renderGen.get()) return@post
                    developedBitmap = rendered
                    developedSig = sig
                    invalidate()
                    if (!fastDrag) onPreviewRendered?.invoke(rendered)
                }
            } catch (_: Throwable) { }
        }
    }

    private fun resetLookCache() { lookCache.clear(); lookSmall = null; lookBlur = null }

    private fun photoMatrix(bmp: Bitmap): Matrix = PhotoEditRenderer.buildDrawMatrix(bmp.width.toFloat(), bmp.height.toFloat(), cropRect, edit)

    private fun lookMask(key: String, make: () -> Bitmap?): Bitmap? {
        if (lookCache.containsKey(key)) return lookCache[key]
        val b = try { make() } catch (_: Exception) { null }
        lookCache[key] = b
        return b
    }

    private fun drawLook(canvas: Canvas, base: Bitmap, toned: Bitmap, mat: Matrix) {
        if (comparingOriginal || edit.deskLook.isBlank()) return
        val o = DeskLook.parse(edit.deskLook)
        val small = lookSmall ?: DeskLook.smallSource(base).also { lookSmall = it }
        val smallMat = Matrix(mat).apply { preScale(base.width / small.width.toFloat(), base.height / small.height.toFloat()) }
        val tonedMat = if (toned.width == base.width && toned.height == base.height) mat
        else Matrix(mat).apply { preScale(base.width / toned.width.toFloat(), base.height / toned.height.toFloat()) }

        fun layer(alpha: Bitmap, local: ColorMatrix?, soften: Float, layerAlpha: Float = 1f) {
            val save = canvas.saveLayer(cropRect, null)
            layerPaint.colorFilter = local?.let { ColorMatrixColorFilter(it) }
            layerPaint.alpha = (layerAlpha.coerceIn(0f, 1f) * 255).toInt()
            canvas.drawBitmap(toned, tonedMat, layerPaint)
            if (soften > 0.01f) {
                val blur = lookBlur ?: DeskLook.blurredSource(small).also { lookBlur = it }
                layerPaint.alpha = (soften.coerceIn(0f, 1f) * layerAlpha.coerceIn(0f, 1f) * 255).toInt()
                canvas.drawBitmap(blur, smallMat, layerPaint)
                layerPaint.alpha = 255
            }
            canvas.drawBitmap(alpha, smallMat, dstInPaint)
            canvas.restoreToCount(save)
        }
        if (DeskLook.skinActive(o)) {
            val rng = o.optInt("skr", 0)
            lookMask("skin|$rng") { DeskLook.maskBitmap(org.json.JSONObject().put("t", "skin"), small, rng) }?.let {
                layer(it, DeskLook.skinColorMatrix(o), (o.optInt("sks", 0) + o.optInt("skc", 0)) / 200f * 0.8f)
            }
        }
        val mk = o.optJSONArray("mk") ?: return
        for (i in 0 until minOf(mk.length(), DeskLook.MAX_MASKS)) {
            val m = mk.optJSONObject(i) ?: continue
            if (!DeskLook.maskEffective(m)) continue
            val geo = org.json.JSONObject(m.toString()).apply { remove("a"); remove("amt") }.toString()
            val mb = lookMask(geo) { DeskLook.maskBitmap(m, small) } ?: continue
            val a = m.optJSONObject("a")
            val amt = m.optInt("amt", 100).coerceIn(0, 100) / 100f
            layer(mb, DeskLook.maskColorMatrix(a), (a?.optInt("n", 0) ?: 0) / 100f * 0.7f, amt)
        }
    }

    private fun drawMaskGuides(canvas: Canvas, bmp: Bitmap, mat: Matrix) {
        if (comparingOriginal || selectedMask < 0) return
        val o = DeskLook.parse(edit.deskLook)
        val m = o.optJSONArray("mk")?.optJSONObject(selectedMask) ?: return
        val small = lookSmall ?: DeskLook.smallSource(bmp).also { lookSmall = it }
        if (showMaskOverlay) {
            val geo = org.json.JSONObject(m.toString()).apply { remove("a"); remove("amt") }.toString()
            val mb = lookMask(geo) { DeskLook.maskBitmap(m, small) }
            if (mb != null) {
                val smallMat = Matrix(mat).apply { preScale(bmp.width / small.width.toFloat(), bmp.height / small.height.toFloat()) }
                val save = canvas.saveLayer(cropRect, null)
                canvas.drawBitmap(mb, smallMat, layerPaint.apply { colorFilter = null; alpha = 255 })
                canvas.drawRect(cropRect, srcInRed)
                canvas.restoreToCount(save)
            }
        }
        val bw = bmp.width.toFloat(); val bh = bmp.height.toFloat()
        val sc = mat.mapRadius(1f).coerceAtLeast(0.0001f)
        guidePaint.strokeWidth = 2f * density / sc
        guidePaint.setShadowLayer(3f * density / sc, 0f, 0f, Color.BLACK)
        canvas.save(); canvas.clipRect(cropRect); canvas.concat(mat)
        when (m.optString("t")) {
            "r" -> {
                val cx = (m.optDouble("x", .5) * bw).toFloat(); val cy = (m.optDouble("y", .5) * bh).toFloat()
                val rx = (m.optDouble("rx", .2) * bw).toFloat(); val ry = (m.optDouble("ry", .2) * bh).toFloat()
                canvas.drawOval(RectF(cx - rx, cy - ry, cx + rx, cy + ry), guidePaint)
                val k = (1f - m.optInt("f", 50) / 100f).coerceAtLeast(0.02f)
                canvas.drawOval(RectF(cx - rx * k, cy - ry * k, cx + rx * k, cy + ry * k), guidePaint)
                canvas.drawCircle(cx, cy, 5f * density / sc, guidePaint)
            }
            "l" -> {
                val ax = (m.optDouble("x0", .5) * bw).toFloat(); val ay = (m.optDouble("y0", 0.0) * bh).toFloat()
                val bx = (m.optDouble("x1", .5) * bw).toFloat(); val by = (m.optDouble("y1", .5) * bh).toFloat()
                val dx = bx - ax; val dy = by - ay; val len = Math.hypot(dx.toDouble(), dy.toDouble()).toFloat().coerceAtLeast(1f)
                val px = -dy / len * (bw + bh); val py = dx / len * (bw + bh)
                for (t in listOf(0f, 0.5f, 1f)) { val x = ax + dx * t; val y = ay + dy * t; canvas.drawLine(x - px, y - py, x + px, y + py, guidePaint) }
                canvas.drawCircle(ax, ay, 5f * density / sc, guidePaint)
            }
            "b" -> brushHover?.let { h ->
                val L = maxOf(bw, bh); val r = brushRadius * L
                canvas.drawCircle(h[0] * bw, h[1] * bh, r, guidePaint)
                canvas.drawCircle(h[0] * bw, h[1] * bh, (r * (1f - brushFeather / 100f)).coerceAtLeast(1f), guidePaint)
            }
        }
        canvas.restore()
        guidePaint.clearShadowLayer()
    }

    private val scaleDetector = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
            if (!cropMode) return false
            isInteracting = true
            invalidate()
            return true
        }
        override fun onScale(detector: ScaleGestureDetector): Boolean {
            if (!interactive || !cropMode) return false
            val nextZoom = (edit.zoom * detector.scaleFactor).coerceIn(1f, 4f)
            edit = edit.copy(zoom = nextZoom)
            onEditChanged?.invoke(edit)
            return true
        }
        override fun onScaleEnd(detector: ScaleGestureDetector) {
            if (interactive && cropMode) onEditCommit?.invoke(edit)
        }
    })

    private val gestureDetector = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDoubleTap(e: MotionEvent): Boolean {
            if (!interactive || !cropMode) return false
            val next = if (edit.zoom > 1.15f) edit.copy(zoom = 1f, panX = 0f, panY = 0f) else edit.copy(zoom = 1.85f)
            edit = next
            onEditChanged?.invoke(edit)
            onEditCommit?.invoke(edit)
            return true
        }
    })

    private fun computeCropRect() {
        val vw = width.toFloat()
        val vh = height.toFloat()
        if (vw <= 1f || vh <= 1f) return
        val pad = if (cropMode) 14f * density else 8f * density
        val availW = (vw - pad * 2f).coerceAtLeast(10f)
        val availH = (vh - pad * 2f).coerceAtLeast(10f)

        val bmp = photoBitmap
        val photoRatio = if (bmp != null && bmp.height > 0) bmp.width.toFloat() / bmp.height.toFloat() else (2f / 3f)
        val ov = overlayBitmap
        val ovRatio = if (ov != null && ov.height > 0) ov.width.toFloat() / ov.height.toFloat() else null
        val targetRatio = edit.targetAspect(ovRatio, paperAspect, photoRatio, paperIsTwoUp).coerceIn(0.25f, 3.0f)

        val rw: Float
        val rh: Float
        if (availW / availH > targetRatio) {
            rh = availH
            rw = rh * targetRatio
        } else {
            rw = availW
            rh = rw / targetRatio
        }
        val left = (vw - rw) * 0.5f
        val top = (vh - rh) * 0.5f
        cropRect.set(left, top, left + rw, top + rh)
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (!interactive || photoBitmap == null) return false
        computeCropRect()

        // 1. Draggable Before / After split curtain works in any tab
        if (splitCompare) {
            val splitX = cropRect.left + cropRect.width() * splitPos
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    if (abs(event.x - splitX) <= 34f * density || !cropMode) {
                        draggingSplit = true
                        parent?.requestDisallowInterceptTouchEvent(true)
                        splitPos = ((event.x - cropRect.left) / cropRect.width().coerceAtLeast(1f)).coerceIn(0.05f, 0.95f)
                        return true
                    }
                }
                MotionEvent.ACTION_MOVE -> {
                    if (draggingSplit) {
                        splitPos = ((event.x - cropRect.left) / cropRect.width().coerceAtLeast(1f)).coerceIn(0.05f, 0.95f)
                        return true
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (draggingSplit) {
                        draggingSplit = false
                        parent?.requestDisallowInterceptTouchEvent(false)
                        return true
                    }
                }
            }
        }

        // 2. Mask painting / radial / linear / colour picker touches
        if (lookTouchActive && onLookTouch != null) {
            val bmp = photoBitmap ?: return false
            val inv = Matrix()
            if (!photoMatrix(bmp).invert(inv)) return true
            val p = floatArrayOf(event.x, event.y); inv.mapPoints(p)
            if (event.actionMasked == MotionEvent.ACTION_DOWN) parent?.requestDisallowInterceptTouchEvent(true)
            if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) parent?.requestDisallowInterceptTouchEvent(false)
            if (event.pointerCount == 1 || event.actionMasked != MotionEvent.ACTION_MOVE) onLookTouch?.invoke(event.actionMasked, p[0] / bmp.width, p[1] / bmp.height)
            return true
        }

        // 3. Non-crop tabs: press-and-hold anywhere on photo to compare Original
        if (!cropMode) {
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    holdComparing = true
                    comparingOriginal = true
                    parent?.requestDisallowInterceptTouchEvent(true)
                    return true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (holdComparing) {
                        holdComparing = false
                        comparingOriginal = false
                        parent?.requestDisallowInterceptTouchEvent(false)
                    }
                    return true
                }
            }
            return true
        }

        // 4. Crop tab: 60fps pinch-zoom, pan & double-tap
        scaleDetector.onTouchEvent(event)
        gestureDetector.onTouchEvent(event)

        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                parent?.requestDisallowInterceptTouchEvent(true)
                activePointerId = event.getPointerId(0)
                lastTouchX = event.x
                lastTouchY = event.y
                isInteracting = true
                invalidate()
            }
            MotionEvent.ACTION_MOVE -> {
                if (!scaleDetector.isInProgress) {
                    val idx = event.findPointerIndex(activePointerId)
                    if (idx >= 0) {
                        val x = event.getX(idx)
                        val y = event.getY(idx)
                        val dx = x - lastTouchX
                        val dy = y - lastTouchY
                        lastTouchX = x
                        lastTouchY = y
                        applyPanDelta(dx, dy)
                    }
                }
            }
            MotionEvent.ACTION_POINTER_UP -> {
                val pIdx = event.actionIndex
                if (event.getPointerId(pIdx) == activePointerId) {
                    val newIdx = if (pIdx == 0) 1 else 0
                    if (newIdx < event.pointerCount) {
                        activePointerId = event.getPointerId(newIdx)
                        lastTouchX = event.getX(newIdx)
                        lastTouchY = event.getY(newIdx)
                    }
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                activePointerId = MotionEvent.INVALID_POINTER_ID
                isInteracting = false
                parent?.requestDisallowInterceptTouchEvent(false)
                invalidate()
                onEditCommit?.invoke(edit)
            }
        }
        return true
    }

    private fun applyPanDelta(dx: Float, dy: Float) {
        val bmp = photoBitmap ?: return
        computeCropRect()
        val dstW = cropRect.width().coerceAtLeast(1f)
        val dstH = cropRect.height().coerceAtLeast(1f)
        val rot = ((edit.rotate90 % 360) + 360) % 360
        val swapped = (rot == 90 || rot == 270)
        val effW = (if (swapped) bmp.height else bmp.width).toFloat().coerceAtLeast(1f)
        val effH = (if (swapped) bmp.width else bmp.height).toFloat().coerceAtLeast(1f)
        val coverScale = maxOf(dstW / effW, dstH / effH)

        val absRad = Math.toRadians(abs(edit.straightenDeg.toDouble()))
        val sAbs = if (absRad > 0.0001) sin(absRad).toFloat() else 0f
        val cAbs = if (absRad > 0.0001) cos(absRad).toFloat() else 1f
        val needW = dstW * cAbs + dstH * sAbs
        val needH = dstW * sAbs + dstH * cAbs
        val straightenBoost = if (absRad > 0.0001) {
            maxOf(needW / (effW * coverScale).coerceAtLeast(1f), needH / (effH * coverScale).coerceAtLeast(1f), 1f)
        } else 1f

        val totalScale = coverScale * straightenBoost * edit.zoom.coerceIn(1f, 4f)
        val maxPanX = ((effW * totalScale - needW) * 0.5f).coerceAtLeast(0f)
        val maxPanY = ((effH * totalScale - needH) * 0.5f).coerceAtLeast(0f)

        val signedRad = Math.toRadians(-edit.straightenDeg.toDouble())
        val rc = cos(signedRad).toFloat()
        val rs = sin(signedRad).toFloat()
        val adx = dx * rc - dy * rs
        val ady = dx * rs + dy * rc

        val nextPanX = if (maxPanX > 1f) (edit.panX + adx / maxPanX).coerceIn(-1f, 1f) else 0f
        val nextPanY = if (maxPanY > 1f) (edit.panY + ady / maxPanY).coerceIn(-1f, 1f) else 0f
        if (nextPanX != edit.panX || nextPanY != edit.panY) {
            edit = edit.copy(panX = nextPanX, panY = nextPanY)
            onEditChanged?.invoke(edit)
        }
    }

    private fun drawBadge(canvas: Canvas, text: String, cx: Float, cy: Float) {
        val tw = badgeTextPaint.measureText(text)
        val padX = 9f * density
        val padY = 5f * density
        val fm = badgeTextPaint.fontMetrics
        val th = fm.descent - fm.ascent
        val r = RectF(cx - tw * 0.5f - padX, cy - th * 0.5f - padY, cx + tw * 0.5f + padX, cy + th * 0.5f + padY)
        canvas.drawRoundRect(r, 99f, 99f, badgeBgPaint)
        canvas.drawText(text, cx, cy - (fm.ascent + fm.descent) * 0.5f, badgeTextPaint)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val base = photoBitmap ?: return
        if (base.isRecycled) return
        computeCropRect()

        val activeToned = developedBitmap?.takeIf { !it.isRecycled } ?: base
        val matEdit = PhotoEditRenderer.buildDrawMatrix(base.width.toFloat(), base.height.toFloat(), cropRect, edit)
        val tonedMat = if (activeToned.width == base.width && activeToned.height == base.height) matEdit
        else PhotoEditRenderer.buildDrawMatrix(activeToned.width.toFloat(), activeToned.height.toFloat(), cropRect, edit)
        val origMat = PhotoEditRenderer.buildDrawMatrix(base.width.toFloat(), base.height.toFloat(), cropRect, PhotoEdit(aspectKey = edit.aspectKey))

        photoPaint.colorFilter = null

        // 1. Outside-crop context (Crop tab only)
        if (cropMode) {
            canvas.save()
            canvas.drawBitmap(if (comparingOriginal) base else activeToned, if (comparingOriginal) origMat else tonedMat, photoPaint)
            canvas.restore()
            canvas.drawRect(0f, 0f, width.toFloat(), cropRect.top, scrimPaint)
            canvas.drawRect(0f, cropRect.bottom, width.toFloat(), height.toFloat(), scrimPaint)
            canvas.drawRect(0f, cropRect.top, cropRect.left, cropRect.bottom, scrimPaint)
            canvas.drawRect(cropRect.right, cropRect.top, width.toFloat(), cropRect.bottom, scrimPaint)
        }

        // 2. Main photo inside cropRect (normal, hold-original, or Before/After split)
        if (splitCompare && !comparingOriginal) {
            val splitX = cropRect.left + cropRect.width() * splitPos
            // Left: Before (Original, keeping crop framing so tones compare apples-to-apples)
            canvas.save()
            canvas.clipRect(cropRect.left, cropRect.top, splitX, cropRect.bottom)
            canvas.drawBitmap(base, matEdit, photoPaint)
            canvas.restore()
            // Right: After (Developed + Skin & Masks)
            canvas.save()
            canvas.clipRect(splitX, cropRect.top, cropRect.right, cropRect.bottom)
            canvas.drawBitmap(activeToned, tonedMat, photoPaint)
            drawLook(canvas, base, activeToned, matEdit)
            canvas.restore()

            val ov = overlayBitmap
            if (ov != null && !ov.isRecycled) {
                canvas.save(); canvas.clipRect(cropRect)
                canvas.drawBitmap(ov, null, cropRect, photoPaint)
                canvas.restore()
            }

            // Divider line + drag handle
            canvas.drawLine(splitX, cropRect.top, splitX, cropRect.bottom, splitLinePaint)
            val ky = cropRect.centerY()
            val kr = 14f * density
            canvas.drawCircle(splitX, ky, kr, splitKnobFill)
            canvas.drawCircle(splitX, ky, kr, splitKnobStroke)
            val fm = badgeTextPaint.fontMetrics
            canvas.drawText("◀▶", splitX, ky - (fm.ascent + fm.descent) * 0.5f, badgeTextPaint)
            drawBadge(canvas, "BEFORE", cropRect.left + 36f * density, cropRect.top + 18f * density)
            drawBadge(canvas, "AFTER", cropRect.right - 34f * density, cropRect.top + 18f * density)
        } else {
            canvas.save()
            canvas.clipRect(cropRect)
            if (comparingOriginal) {
                canvas.drawBitmap(base, if (cropMode) origMat else matEdit, photoPaint)
            } else {
                canvas.drawBitmap(activeToned, tonedMat, photoPaint)
                drawLook(canvas, base, activeToned, matEdit)
                val ov = overlayBitmap
                if (ov != null && !ov.isRecycled) {
                    canvas.drawBitmap(ov, null, cropRect, photoPaint)
                }
            }
            canvas.restore()
            if (comparingOriginal) {
                drawBadge(canvas, "ORIGINAL", cropRect.centerX(), cropRect.top + 20f * density)
            }
        }

        // 3. Crop guides (prominent on Crop tab, subtle border elsewhere)
        if (cropMode) {
            gridPaint.alpha = if (isInteracting) 165 else 75
            val thirdW = cropRect.width() / 3f
            val thirdH = cropRect.height() / 3f
            for (k in 1..2) {
                val gx = cropRect.left + thirdW * k
                val gy = cropRect.top + thirdH * k
                canvas.drawLine(gx, cropRect.top, gx, cropRect.bottom, gridPaint)
                canvas.drawLine(cropRect.left, gy, cropRect.right, gy, gridPaint)
            }
            canvas.drawRect(cropRect, borderPaint)
            val arm = 20f * density
            val l = cropRect.left; val t = cropRect.top; val r = cropRect.right; val b = cropRect.bottom
            canvas.drawLine(l, t, l + arm, t, bracketPaint)
            canvas.drawLine(l, t, l, t + arm, bracketPaint)
            canvas.drawLine(r - arm, t, r, t, bracketPaint)
            canvas.drawLine(r, t, r, t + arm, bracketPaint)
            canvas.drawLine(l, b, l + arm, b, bracketPaint)
            canvas.drawLine(l, b - arm, l, b, bracketPaint)
            canvas.drawLine(r - arm, b, r, b, bracketPaint)
            canvas.drawLine(r, b - arm, r, b, bracketPaint)
        } else {
            drawMaskGuides(canvas, base, matEdit)
        }
    }
}
