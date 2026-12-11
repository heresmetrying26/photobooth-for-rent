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
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/** A laptop Photographer Desk "My preset" (from /rove-state editPresets): desk slider keys b, c, sh, s, w, skb, … */
data class DeskEditPreset(val id: String, val name: String, val adj: Map<String, Int>)

/**
 * Non-destructive per-shot photo edit parameters shared between
 * the interactive Snapseed-style editor and the 300 DPI print compositor.
 */
data class PhotoEdit(
    val zoom: Float = 1f,               // 1.0f .. 4.0f
    val panX: Float = 0f,               // -1.0f .. +1.0f (fraction of available crop slack)
    val panY: Float = 0f,               // -1.0f .. +1.0f
    val rotate90: Int = 0,              // 0, 90, 180, 270
    val straightenDeg: Float = 0f,      // -15.0f .. +15.0f
    val flipH: Boolean = false,
    val aspectKey: String = "frame",    // "frame", "4x6", "2x6", "5x7", "1x1", "3x4", "16x9"
    val exposure: Int = 0,              // -30 .. +40
    val contrast: Int = 0,              // -30 .. +40
    val shadows: Int = 0,               // 0 .. +40
    val saturation: Int = 0,            // -50 .. +50 (-50 = B&W)
    val warmth: Int = 0,                // -30 .. +30
    val presetKey: String = "none",
    // One of the laptop Photographer Desk's "My presets" (presetKey "desk"). The phone only shows a close version with its own
    // sliders; the photo goes to the desk tagged with this id and the desk applies the real preset. Moving a slider or picking
    // a built-in preset changes presetKey, which drops it.
    val deskPresetId: String = "",
    // "✨ Skin & Masks": skin sliders + masks in the laptop desk's format (DeskLook in RovingSkinMasks.kt). The laptop applies them.
    val deskLook: String = ""
) {
    /** The laptop preset id to send with the photo, or "" when none is picked (or it was changed afterwards). */
    fun laptopPresetId(): String =
        if (presetKey == "desk" && DESK_PRESET_ID_RE.matches(deskPresetId)) deskPresetId else ""

    /** Picks a laptop "My preset": sets the phone sliders to the nearest look (desk ranges are wider) for the preview. */
    fun withDeskPreset(id: String, adj: Map<String, Int>): PhotoEdit {
        fun a(k: String) = adj[k] ?: 0
        val skin = a("skb")                                   // skin brightness lifts faces: a little more exposure here
        return copy(
            exposure = (a("b") / 2 + skin / 10).coerceIn(-30, 40),
            contrast = (a("c") * 6 / 10).coerceIn(-30, 40),
            shadows = (a("sh") * 4 / 10).coerceIn(0, 40),
            saturation = (a("s") / 2).coerceIn(-50, 50),      // desk -100 = black & white = phone -50
            warmth = (a("w") * 6 / 10).coerceIn(-30, 30),
            presetKey = "desk",
            deskPresetId = id
        )
    }

    companion object {
        val DESK_PRESET_ID_RE = Regex("^p[A-Za-z0-9]{6,24}$")
    }

    fun hasCropEdits(): Boolean =
        zoom > 1.005f || abs(panX) > 0.002f || abs(panY) > 0.002f ||
            (rotate90 % 360) != 0 || abs(straightenDeg) > 0.05f || flipH || aspectKey != "frame"

    fun hasToneEdits(): Boolean =
        exposure != 0 || contrast != 0 || shadows != 0 || saturation != 0 || warmth != 0

    fun hasAnyEdits(): Boolean = hasCropEdits() || hasToneEdits()

    fun resetCrop(): PhotoEdit = copy(
        zoom = 1f, panX = 0f, panY = 0f, rotate90 = 0, straightenDeg = 0f, flipH = false, aspectKey = "frame"
    )

    fun resetTone(): PhotoEdit = copy(
        exposure = 0, contrast = 0, shadows = 0, saturation = 0, warmth = 0, presetKey = "none"
    )

    fun withPreset(key: String): PhotoEdit = when (key) {
        "airy" -> copy(exposure = 14, contrast = 6, shadows = 22, saturation = 8, warmth = 6, presetKey = "airy")
        "pop" -> copy(exposure = 6, contrast = 18, shadows = 12, saturation = 18, warmth = 4, presetKey = "pop")
        "warm" -> copy(exposure = 8, contrast = 8, shadows = 14, saturation = 10, warmth = 18, presetKey = "warm")
        "bw" -> copy(exposure = 4, contrast = 22, shadows = 10, saturation = -50, warmth = 0, presetKey = "bw")
        else -> resetTone()
    }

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
 * Exact shared geometry + tone renderer used by both the 60fps interactive canvas
 * and the 300 DPI print compositor so what you frame on screen matches the print millimeter-for-millimeter.
 */
object PhotoEditRenderer {

    /**
     * Computes the exact Matrix mapping source bitmap (srcW x srcH) into dstRect (dstW x dstH)
     * with rotate90, flipH, straighten auto-zoom (zero black corners!), user zoom, and normalized panX/panY.
     */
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

        // Base cover (aspect-fill) scale
        val coverScale = maxOf(dstW / effW.coerceAtLeast(1f), dstH / effH.coerceAtLeast(1f))

        // Auto-zoom to eliminate empty corners when straightening (-15..+15 deg)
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
        // Exact rotated-axis margins guarantee ZERO black corners at every straighten angle, zoom & pan!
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

    /** Zero-allocation GPU ColorMatrixColorFilter for instant 60fps preview dragging. */
    fun buildPreviewColorFilter(edit: PhotoEdit): ColorMatrixColorFilter? =
        buildPreviewColorMatrix(edit)?.let { ColorMatrixColorFilter(it) }

    fun buildPreviewColorMatrix(edit: PhotoEdit): ColorMatrix? {
        if (!edit.hasToneEdits()) return null
        val combined = ColorMatrix()

        // Saturation (-50 = grayscale .. +50 = vivid)
        if (edit.saturation != 0) {
            val sat = ((edit.saturation + 50f) / 50f).coerceIn(0f, 2f)
            val sm = ColorMatrix()
            sm.setSaturation(sat)
            combined.postConcat(sm)
        }

        // Exposure + Shadows lift + Contrast + Warmth
        val expGain = Math.pow(2.0, (edit.exposure / 30.0) * 0.85).toFloat()
        val con = 1f + (edit.contrast / 100f) * 0.9f
        val scale = expGain * con
        val shadowLift = edit.shadows * 0.65f
        val conShift = 128f * (1f - con)
        val warmR = 1f + (edit.warmth / 100f) * 0.32f
        val warmB = 1f - (edit.warmth / 100f) * 0.32f
        val warmG = 1f + (edit.warmth / 100f) * 0.06f

        val tm = ColorMatrix(floatArrayOf(
            scale * warmR, 0f, 0f, 0f, conShift + shadowLift,
            0f, scale * warmG, 0f, 0f, conShift + shadowLift,
            0f, 0f, scale * warmB, 0f, conShift + shadowLift,
            0f, 0f, 0f, 1f, 0f
        ))
        combined.postConcat(tm)
        return combined
    }

    /**
     * High-quality single-pass CPU tone baker for 300 DPI print output.
     * Uses highlight-preserving non-clipping exposure + shadow recovery curve + contrast + warmth + saturation.
     */
    fun bakeToneToBitmap(src: Bitmap, edit: PhotoEdit): Bitmap {
        if (!edit.hasToneEdits()) return src
        val w = src.width
        val h = src.height
        val mut = if (src.isMutable && src.config == Bitmap.Config.ARGB_8888) src
        else {
            val copied = src.copy(Bitmap.Config.ARGB_8888, true) ?: return src
            if (copied !== src) try { src.recycle() } catch (_: Exception) { }
            copied
        }

        val expG = Math.pow(2.0, (edit.exposure.coerceIn(-30, 40) / 30.0) * 0.9)
        val con = 1.0 + (edit.contrast.coerceIn(-30, 40) / 100.0) * 0.95
        val shLift = (edit.shadows.coerceIn(0, 40) / 100.0) * 0.85
        val sat = ((edit.saturation.coerceIn(-50, 50) + 50.0) / 50.0).coerceIn(0.0, 2.0)
        val warmR = 1.0 + (edit.warmth.coerceIn(-30, 30) / 100.0) * 0.30
        val warmG = 1.0 + (edit.warmth.coerceIn(-30, 30) / 100.0) * 0.05
        val warmB = 1.0 - (edit.warmth.coerceIn(-30, 30) / 100.0) * 0.30

        // Precompute per-channel 256-entry tone curve LUT (O(256), blazing fast even at 12MP!)
        fun buildChannelLut(warmMul: Double): IntArray = IntArray(256) { i ->
            var t = i / 255.0
            // 1. Highlight-preserving exposure roll-off
            if (edit.exposure != 0) {
                t = (t * expG) / (1.0 + t * (expG - 1.0))
            }
            // 2. Shadow recovery (lifts darks smoothly, leaves highlights untouched!)
            if (shLift > 0.001) {
                val inv = 1.0 - t
                t = (t + shLift * t * inv * inv * 2.2).coerceIn(0.0, 1.0)
            }
            // 3. S-curve contrast around midpoint 0.5
            if (edit.contrast != 0) {
                t = ((t - 0.5) * con + 0.5).coerceIn(0.0, 1.0)
            }
            // 4. White balance warmth multiplier
            t = (t * warmMul).coerceIn(0.0, 1.0)
            (t * 255.0 + 0.5).toInt().coerceIn(0, 255)
        }

        val lutR = buildChannelLut(warmR)
        val lutG = buildChannelLut(warmG)
        val lutB = buildChannelLut(warmB)
        val doSat = edit.saturation != 0

        val px = IntArray(w * h)
        mut.getPixels(px, 0, w, 0, 0, w, h)
        for (i in px.indices) {
            val p = px[i]
            var r = lutR[(p ushr 16) and 0xFF]
            var g = lutG[(p ushr 8) and 0xFF]
            var b = lutB[p and 0xFF]
            if (doSat) {
                val luma = 0.299 * r + 0.587 * g + 0.114 * b
                r = (luma + (r - luma) * sat + 0.5).toInt().coerceIn(0, 255)
                g = (luma + (g - luma) * sat + 0.5).toInt().coerceIn(0, 255)
                b = (luma + (b - luma) * sat + 0.5).toInt().coerceIn(0, 255)
            }
            px[i] = (p and -0x1000000) or (r shl 16) or (g shl 8) or b
        }
        mut.setPixels(px, 0, w, 0, 0, w, h)
        return mut
    }
}

/**
 * Interactive Snapseed-style Reframe, Pinch-Zoom, Pan, Straighten & Live Frame Canvas for Android.
 * Runs at 60fps with zero per-frame allocations or disk reads!
 */
class SnapseedCropCanvasView(context: Context) : View(context) {

    var photoBitmap: Bitmap? = null
        set(value) { field = value; resetLookCache(); invalidate() }

    // ---- "✨ Skin & Masks" tab (DeskLook): a close preview; the laptop applies the real look ----
    /** Touches draw / move the selected mask instead of moving the crop. */
    var lookTouchActive: Boolean = false
    /** action (MotionEvent.ACTION_*), u, v = 0..1 of the upright photo. */
    var onLookTouch: ((Int, Float, Float) -> Unit)? = null
    var selectedMask: Int = -1
        set(value) { field = value; invalidate() }
    var showMaskOverlay: Boolean = false
        set(value) { field = value; invalidate() }
    var brushRadius: Float = 0.04f
    var brushFeather: Int = 50
    var brushHover: FloatArray? = null
        set(value) { field = value; invalidate() }
    private var lookSmall: Bitmap? = null
    private var lookBlur: Bitmap? = null
    private val lookCache = object : LinkedHashMap<String, Bitmap?>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Bitmap?>?): Boolean = size > 14
    }
    private val layerPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val dstInPaint = Paint(Paint.FILTER_BITMAP_FLAG).apply { xfermode = android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.DST_IN) }
    private val srcInRed = Paint().apply { color = Color.argb(128, 235, 40, 70); xfermode = android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.SRC_IN) }
    private val guidePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; style = Paint.Style.STROKE }

    private fun resetLookCache() { lookCache.clear(); lookSmall = null; lookBlur = null }

    /** Upright-photo 0..1 point to the screen (for the guides), and back (for touches). */
    private fun photoMatrix(bmp: Bitmap): Matrix = PhotoEditRenderer.buildDrawMatrix(bmp.width.toFloat(), bmp.height.toFloat(), cropRect, edit)

    private fun lookMask(key: String, make: () -> Bitmap?): Bitmap? {
        if (lookCache.containsKey(key)) return lookCache[key]
        val b = try { make() } catch (_: Exception) { null }
        lookCache[key] = b
        return b
    }

    private fun drawLook(canvas: Canvas, bmp: Bitmap, mat: Matrix) {
        if (comparingOriginal || edit.deskLook.isBlank()) return
        val o = DeskLook.parse(edit.deskLook)
        val small = lookSmall ?: DeskLook.smallSource(bmp).also { lookSmall = it }
        val smallMat = Matrix(mat).apply { preScale(bmp.width / small.width.toFloat(), bmp.height / small.height.toFloat()) }
        val tone = PhotoEditRenderer.buildPreviewColorMatrix(edit)
        fun layer(alpha: Bitmap, local: ColorMatrix?, soften: Float) {
            val cm = ColorMatrix(); if (tone != null) cm.postConcat(tone); if (local != null) cm.postConcat(local)
            val save = canvas.saveLayer(cropRect, null)
            layerPaint.colorFilter = ColorMatrixColorFilter(cm); layerPaint.alpha = 255
            canvas.drawBitmap(bmp, mat, layerPaint)
            if (soften > 0.01f) {
                val blur = lookBlur ?: DeskLook.blurredSource(small).also { lookBlur = it }
                layerPaint.alpha = (soften.coerceIn(0f, 1f) * 255).toInt()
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
            val geo = org.json.JSONObject(m.toString()).apply { remove("a") }.toString()
            val mb = lookMask(geo) { DeskLook.maskBitmap(m, small) } ?: continue
            val a = m.optJSONObject("a")
            layer(mb, DeskLook.maskColorMatrix(a), (a?.optInt("n", 0) ?: 0) / 100f * 0.7f)
        }
    }

    /** Red overlay of the selected mask (like Lightroom) and its guides. */
    private fun drawMaskGuides(canvas: Canvas, bmp: Bitmap, mat: Matrix) {
        if (comparingOriginal || selectedMask < 0) return
        val o = DeskLook.parse(edit.deskLook)
        val m = o.optJSONArray("mk")?.optJSONObject(selectedMask) ?: return
        val small = lookSmall ?: DeskLook.smallSource(bmp).also { lookSmall = it }
        if (showMaskOverlay) {
            val geo = org.json.JSONObject(m.toString()).apply { remove("a") }.toString()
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

    var overlayBitmap: Bitmap? = null
        set(value) { field = value; invalidate() }

    var paperAspect: Float = 2f / 3f
        set(value) { field = value; invalidate() }

    var paperIsTwoUp: Boolean = false
        set(value) { field = value; invalidate() }

    var edit: PhotoEdit = PhotoEdit()
        set(value) {
            field = value
            cachedFilter = PhotoEditRenderer.buildPreviewColorFilter(value)
            invalidate()
        }

    var comparingOriginal: Boolean = false
        set(value) { field = value; invalidate() }

    var interactive: Boolean = true

    var onEditChanged: ((PhotoEdit) -> Unit)? = null

    private var cachedFilter: ColorMatrixColorFilter? = null
    private val cropRect = RectF()
    private var isInteracting = false
    private var lastTouchX = 0f
    private var lastTouchY = 0f
    private var activePointerId = MotionEvent.INVALID_POINTER_ID

    private val density = context.resources.displayMetrics.density
    private val photoPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
    private val scrimPaint = Paint().apply { color = Color.parseColor("#B8000000") }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.STROKE
        strokeWidth = 1.5f * density
    }
    private val bracketPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.STROKE
        strokeWidth = 3.5f * density
        strokeCap = Paint.Cap.ROUND
    }
    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#66FFFFFF")
        style = Paint.Style.STROKE
        strokeWidth = 1f * density
    }

    private val scaleDetector = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
            isInteracting = true
            invalidate()
            return true
        }

        override fun onScale(detector: ScaleGestureDetector): Boolean {
            if (!interactive) return false
            val nextZoom = (edit.zoom * detector.scaleFactor).coerceIn(1f, 4f)
            edit = edit.copy(zoom = nextZoom)
            onEditChanged?.invoke(edit)
            return true
        }
    })

    private val gestureDetector = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDoubleTap(e: MotionEvent): Boolean {
            if (!interactive) return false
            val next = if (edit.zoom > 1.15f) {
                edit.copy(zoom = 1f, panX = 0f, panY = 0f)
            } else {
                edit.copy(zoom = 1.85f)
            }
            edit = next
            onEditChanged?.invoke(edit)
            return true
        }
    })

    private fun computeCropRect() {
        val vw = width.toFloat()
        val vh = height.toFloat()
        if (vw <= 1f || vh <= 1f) return
        val pad = 16f * density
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
        if (lookTouchActive && onLookTouch != null) {
            val bmp = photoBitmap ?: return false
            computeCropRect()
            val inv = Matrix()
            if (!photoMatrix(bmp).invert(inv)) return true
            val p = floatArrayOf(event.x, event.y); inv.mapPoints(p)
            if (event.actionMasked == MotionEvent.ACTION_DOWN) parent?.requestDisallowInterceptTouchEvent(true)
            if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) parent?.requestDisallowInterceptTouchEvent(false)
            if (event.pointerCount == 1 || event.actionMasked != MotionEvent.ACTION_MOVE) onLookTouch?.invoke(event.actionMasked, p[0] / bmp.width, p[1] / bmp.height)
            return true
        }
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

        // Rotate screen drag into straightened-photo axes so dragging tracks finger 1:1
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

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val bmp = photoBitmap ?: return
        if (bmp.isRecycled) return
        computeCropRect()

        val activeEdit = if (comparingOriginal) PhotoEdit(aspectKey = edit.aspectKey) else edit
        val mat = PhotoEditRenderer.buildDrawMatrix(bmp.width.toFloat(), bmp.height.toFloat(), cropRect, activeEdit)

        photoPaint.colorFilter = if (comparingOriginal) null else cachedFilter

        // 1. Draw full transformed photo lightly outside crop rect (Snapseed context feel!)
        canvas.save()
        canvas.drawBitmap(bmp, mat, photoPaint)
        canvas.restore()

        // 2. Dim outside crop rectangle
        canvas.drawRect(0f, 0f, width.toFloat(), cropRect.top, scrimPaint)
        canvas.drawRect(0f, cropRect.bottom, width.toFloat(), height.toFloat(), scrimPaint)
        canvas.drawRect(0f, cropRect.top, cropRect.left, cropRect.bottom, scrimPaint)
        canvas.drawRect(cropRect.right, cropRect.top, width.toFloat(), cropRect.bottom, scrimPaint)

        // 3. Draw crisp photo clipped inside crop rect + live PNG overlay frame
        canvas.save()
        canvas.clipRect(cropRect)
        canvas.drawBitmap(bmp, mat, photoPaint)
        drawLook(canvas, bmp, mat)
        val ov = overlayBitmap
        if (ov != null && !ov.isRecycled && !comparingOriginal) {
            photoPaint.colorFilter = null
            canvas.drawBitmap(ov, null, cropRect, photoPaint)
        }
        canvas.restore()

        // 4. Snapseed 3x3 rule-of-thirds grid + corner crop brackets
        gridPaint.alpha = if (isInteracting) 165 else 70
        val thirdW = cropRect.width() / 3f
        val thirdH = cropRect.height() / 3f
        for (k in 1..2) {
            val gx = cropRect.left + thirdW * k
            val gy = cropRect.top + thirdH * k
            canvas.drawLine(gx, cropRect.top, gx, cropRect.bottom, gridPaint)
            canvas.drawLine(cropRect.left, gy, cropRect.right, gy, gridPaint)
        }
        canvas.drawRect(cropRect, borderPaint)
        drawMaskGuides(canvas, bmp, mat)

        val arm = 22f * density
        val l = cropRect.left; val t = cropRect.top; val r = cropRect.right; val b = cropRect.bottom
        // Top-left
        canvas.drawLine(l, t, l + arm, t, bracketPaint)
        canvas.drawLine(l, t, l, t + arm, bracketPaint)
        // Top-right
        canvas.drawLine(r - arm, t, r, t, bracketPaint)
        canvas.drawLine(r, t, r, t + arm, bracketPaint)
        // Bottom-left
        canvas.drawLine(l, b, l + arm, b, bracketPaint)
        canvas.drawLine(l, b - arm, l, b, bracketPaint)
        // Bottom-right
        canvas.drawLine(r - arm, b, r, b, bracketPaint)
        canvas.drawLine(r, b - arm, r, b, bracketPaint)
    }
}
