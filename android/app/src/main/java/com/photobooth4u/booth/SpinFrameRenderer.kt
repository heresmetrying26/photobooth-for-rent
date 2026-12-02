package com.photobooth4u.booth

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Renders the 4 built-in 360 designer frames (`floral_gold`, `gilded_art_deco`, `neon_cyberpunk`,
 * `classic_box`), custom uploaded PNG overlays, and full styled multi-line event text matching
 * Desktop 360 Studio (`booth.src.html`) and iOS (`SpinFrameRenderer.swift`).
 */
object SpinFrameRenderer {

    @Volatile private var cachedFrameSig = ""
    @Volatile private var cachedFrameBmp: Bitmap? = null
    @Volatile private var cachedTextSig = ""
    @Volatile private var cachedTextBmp: Bitmap? = null

    fun clearCache() {
        synchronized(this) {
            cachedFrameSig = ""
            cachedFrameBmp = null
            cachedTextSig = ""
            cachedTextBmp = null
        }
    }

    fun renderFrameBitmap(
        width: Int,
        height: Int,
        look: SpinStudioLook,
        customOverlay: Bitmap?,
        customOverlayKey: String = ""
    ): Bitmap? {
        if (!look.overlay || look.frameStyle == "none") return null
        if (look.frameStyle == "custom" && (customOverlay == null || customOverlay.isRecycled)) return null

        val sig = "${width}x${height}|${look.frameCacheSignature(customOverlayKey)}"
        synchronized(this) {
            val hit = cachedFrameBmp
            if (sig == cachedFrameSig && hit != null && !hit.isRecycled) return hit
        }

        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        drawFrame(canvas, width.toFloat(), height.toFloat(), look, customOverlay)

        synchronized(this) {
            cachedFrameSig = sig
            cachedFrameBmp = bmp
        }
        return bmp
    }

    fun renderTextBitmap(ctx: Context, width: Int, height: Int, look: SpinStudioLook): Bitmap? {
        val t1 = look.text1.trim()
        val t2 = look.text2.trim()
        if (!look.textOn || (t1.isEmpty() && t2.isEmpty())) return null

        val sig = "${width}x${height}|${look.textCacheSignature()}"
        synchronized(this) {
            val hit = cachedTextBmp
            if (sig == cachedTextSig && hit != null && !hit.isRecycled) return hit
        }

        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        drawStyledText(ctx, canvas, width.toFloat(), height.toFloat(), look)

        synchronized(this) {
            cachedTextSig = sig
            cachedTextBmp = bmp
        }
        return bmp
    }

    fun renderCombinedPreview(
        ctx: Context,
        width: Int,
        height: Int,
        look: SpinStudioLook,
        customOverlay: Bitmap?,
        customOverlayKey: String = ""
    ): Bitmap? {
        val fBmp = renderFrameBitmap(width, height, look, customOverlay, customOverlayKey)
        val tBmp = renderTextBitmap(ctx, width, height, look)
        if (fBmp == null && tBmp == null) return null
        val out = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val c = Canvas(out)
        val p = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        if (fBmp != null && !fBmp.isRecycled) c.drawBitmap(fBmp, 0f, 0f, p)
        if (tBmp != null && !tBmp.isRecycled) c.drawBitmap(tBmp, 0f, 0f, p)
        return out
    }

    fun renderPresetTile(ctx: Context, width: Int, height: Int, preset: SpinBuiltinPreset, sampleTitle: String): Bitmap {
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val c1 = SpinPresetCatalog.parseColor(preset.sw.firstOrNull() ?: "#3a3440")
        val c2 = SpinPresetCatalog.parseColor(preset.sw.lastOrNull() ?: "#8a7f70")
        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(0f, 0f, width.toFloat(), height.toFloat(), c1, c2, Shader.TileMode.CLAMP)
        }
        c.drawRect(0f, 0f, width.toFloat(), height.toFloat(), bgPaint)
        val look = preset.appliedOnto(SpinStudioLook()).apply {
            text1 = sampleTitle.trim().ifEmpty { "Name" }
            text2 = ""
            textOn = true
        }
        drawFrame(c, width.toFloat(), height.toFloat(), look, null)
        drawStyledText(ctx, c, width.toFloat(), height.toFloat(), look)
        return bmp
    }

    fun drawFrame(c: Canvas, W: Float, H: Float, look: SpinStudioLook, customOverlay: Bitmap?) {
        if (!look.overlay) return
        when (look.frameStyle) {
            "custom" -> {
                if (customOverlay != null && !customOverlay.isRecycled) {
                    c.drawBitmap(customOverlay, null, RectF(0f, 0f, W, H), Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
                }
            }
            "floral_gold" -> drawWeddingFloralFrame(c, W, H)
            "gilded_art_deco" -> drawArtDecoGalaFrame(c, W, H)
            "neon_cyberpunk" -> drawNeonCyberpunkFrame(c, W, H)
            "classic_box" -> drawClassicBoxFrame(c, W, H, look)
        }
    }

    // MARK: - 1. Wedding Floral & Gold

    private fun drawWeddingFloralFrame(c: Canvas, W: Float, H: Float) {
        val minDim = min(W, H)
        val margin = (minDim * 0.038f).roundToInt().toFloat()
        val gap = (minDim * 0.016f).roundToInt().toFloat()
        val outer = RectF(margin, margin, W - margin, H - margin)
        val inner = RectF(margin + gap, margin + gap, W - margin - gap, H - margin - gap)

        val outerP = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = max(2f, minDim * 0.0025f)
            shader = LinearGradient(
                0f, 0f, W, 0f,
                intArrayOf(
                    Color.parseColor("#C5A059"), Color.parseColor("#FFF2A8"), Color.parseColor("#D4AF37"),
                    Color.parseColor("#996515"), Color.parseColor("#FFF2A8"), Color.parseColor("#C5A059")
                ),
                floatArrayOf(0f, 0.2f, 0.4f, 0.65f, 0.85f, 1f),
                Shader.TileMode.CLAMP
            )
            setShadowLayer(minDim * 0.008f, 0f, 0f, Color.argb(115, 212, 175, 55))
        }
        c.drawRect(outer, outerP)

        val innerP = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = max(3f, minDim * 0.0038f)
            shader = LinearGradient(
                0f, 0f, 0f, H,
                intArrayOf(
                    Color.parseColor("#D4AF37"), Color.parseColor("#FFF2A8"), Color.parseColor("#996515"),
                    Color.parseColor("#FFF2A8"), Color.parseColor("#D4AF37")
                ),
                floatArrayOf(0f, 0.25f, 0.5f, 0.75f, 1f),
                Shader.TileMode.CLAMP
            )
            setShadowLayer(minDim * 0.008f, 0f, 0f, Color.argb(115, 212, 175, 55))
        }
        c.drawRect(inner, innerP)

        // Corner diamonds
        val ds = max(4f, gap * 0.55f)
        val dFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#FFF2A8") }
        val dStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 1.5f; color = Color.parseColor("#996515") }
        val pts = listOf(inner.left to inner.top, inner.right to inner.top, inner.left to inner.bottom, inner.right to inner.bottom)
        for ((px, py) in pts) {
            val path = Path().apply {
                moveTo(px, py - ds); lineTo(px + ds, py); lineTo(px, py + ds); lineTo(px - ds, py); close()
            }
            c.drawPath(path, dFill)
            c.drawPath(path, dStroke)
        }

        // Botanical clusters
        val trX = W - margin; val trY = margin
        drawEucalyptus(c, minDim, trX - minDim * 0.04f, trY + minDim * 0.02f, -1f, 0.2f, minDim * 0.32f, minDim * 0.038f)
        drawEucalyptus(c, minDim, trX - minDim * 0.02f, trY + minDim * 0.04f, -0.2f, 1f, minDim * 0.32f, minDim * 0.038f)
        drawEucalyptus(c, minDim, trX - minDim * 0.06f, trY + minDim * 0.06f, -0.7f, 0.7f, minDim * 0.22f, minDim * 0.032f)
        drawBerries(c, minDim, trX - minDim * 0.08f, trY + minDim * 0.03f, -PI.toFloat() * 0.95f, minDim * 0.18f)
        drawBerries(c, minDim, trX - minDim * 0.03f, trY + minDim * 0.08f, PI.toFloat() * 0.45f, minDim * 0.18f)
        drawRose(c, trX - minDim * 0.05f, trY + minDim * 0.06f, minDim * 0.088f, true)
        drawRose(c, trX - minDim * 0.14f, trY + minDim * 0.03f, minDim * 0.068f, false)
        drawRose(c, trX - minDim * 0.03f, trY + minDim * 0.14f, minDim * 0.052f, true)

        val blX = margin; val blY = H - margin
        drawEucalyptus(c, minDim, blX + minDim * 0.04f, blY - minDim * 0.02f, 1f, -0.2f, minDim * 0.30f, minDim * 0.036f)
        drawEucalyptus(c, minDim, blX + minDim * 0.02f, blY - minDim * 0.04f, 0.2f, -1f, minDim * 0.30f, minDim * 0.036f)
        drawBerries(c, minDim, blX + minDim * 0.08f, blY - minDim * 0.03f, -0.15f, minDim * 0.18f)
        drawBerries(c, minDim, blX + minDim * 0.03f, blY - minDim * 0.08f, -PI.toFloat() * 0.55f, minDim * 0.18f)
        drawRose(c, blX + minDim * 0.06f, blY - minDim * 0.06f, minDim * 0.082f, false)
        drawRose(c, blX + minDim * 0.14f, blY - minDim * 0.03f, minDim * 0.065f, true)
        drawRose(c, blX + minDim * 0.03f, blY - minDim * 0.14f, minDim * 0.048f, false)

        drawEucalyptus(c, minDim, margin + minDim * 0.02f, margin + minDim * 0.02f, 0.8f, 0.6f, minDim * 0.22f, minDim * 0.032f)
        drawRose(c, margin + minDim * 0.05f, margin + minDim * 0.05f, minDim * 0.052f, false)

        drawEucalyptus(c, minDim, W - margin - minDim * 0.02f, H - margin - minDim * 0.02f, -0.8f, -0.6f, minDim * 0.22f, minDim * 0.032f)
        drawBerries(c, minDim, W - margin - minDim * 0.05f, H - margin - minDim * 0.04f, -PI.toFloat() * 0.8f, minDim * 0.15f)
        drawRose(c, W - margin - minDim * 0.05f, H - margin - minDim * 0.05f, minDim * 0.046f, true)
    }

    private fun drawLeaf(c: Canvas, lx: Float, ly: Float, rx: Float, ry: Float, angRad: Float, color: Int) {
        c.save()
        c.translate(lx, ly)
        c.rotate((angRad * 180.0 / PI).toFloat())
        val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }
        c.drawOval(RectF(-rx, -ry, rx, ry), fill)
        val vein = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = Color.argb(90, 255, 255, 255); strokeWidth = max(1f, ry * 0.1f) }
        c.drawLine(-rx * 0.7f, 0f, rx * 0.7f, 0f, vein)
        c.restore()
    }

    private fun drawEucalyptus(c: Canvas, minDim: Float, sx: Float, sy: Float, dx: Float, dy: Float, len: Float, leafScale: Float) {
        val tones = intArrayOf(Color.parseColor("#4A6B53"), Color.parseColor("#688E71"), Color.parseColor("#8BAF91"), Color.parseColor("#A6C5AA"), Color.parseColor("#7A9E80"))
        val ex = sx + dx * len; val ey = sy + dy * len
        val cx = sx + dx * len * 0.5f + (-dy) * len * 0.18f
        val cy = sy + dy * len * 0.5f + dx * len * 0.18f
        val stemP = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = Color.parseColor("#5E7A60"); strokeWidth = max(1.5f, minDim * 0.002f) }
        c.drawPath(Path().apply { moveTo(sx, sy); quadTo(cx, cy, ex, ey) }, stemP)
        for (i in 1..7) {
            val t = i / 8f
            val mt = 1f - t
            val px = mt * mt * sx + 2 * mt * t * cx + t * t * ex
            val py = mt * mt * sy + 2 * mt * t * cy + t * t * ey
            val ang = atan2(2 * mt * (cy - sy) + 2 * t * (ey - cy), 2 * mt * (cx - sx) + 2 * t * (ex - cx))
            val lSz = (0.6f + 0.4f * sin(t * PI).toFloat()) * leafScale
            drawLeaf(c, px, py, lSz, lSz * 0.58f, ang + 0.7f, tones[i % tones.size])
            drawLeaf(c, px, py, lSz * 0.95f, lSz * 0.55f, ang - 0.7f, tones[(i + 2) % tones.size])
        }
    }

    private fun drawBerries(c: Canvas, minDim: Float, bx: Float, by: Float, angRad: Float, len: Float) {
        c.save()
        c.translate(bx, by)
        c.rotate((angRad * 180.0 / PI).toFloat())
        val lineP = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#B38728"); strokeWidth = max(1.2f, minDim * 0.0018f) }
        c.drawLine(0f, 0f, len, 0f, lineP)
        val br = max(3f, minDim * 0.007f)
        for (b in 1..4) {
            val dist = (b / 5f) * len
            val side = (if (b % 2 == 0) 1f else -1f) * (minDim * 0.009f)
            c.drawLine(dist, 0f, dist + minDim * 0.004f, side, lineP)
            val bPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                shader = RadialGradient(
                    dist + minDim * 0.002f, side - br * 0.3f, br,
                    intArrayOf(Color.WHITE, Color.parseColor("#FFF2A8"), Color.parseColor("#D4AF37"), Color.parseColor("#996515")),
                    floatArrayOf(0f, 0.3f, 0.7f, 1f), Shader.TileMode.CLAMP
                )
            }
            c.drawCircle(dist + minDim * 0.004f, side, br, bPaint)
        }
        c.restore()
    }

    private fun drawRose(c: Canvas, cx: Float, cy: Float, radius: Float, isPeach: Boolean) {
        c.save()
        c.translate(cx, cy)
        val outer = (if (isPeach) listOf("#FBE2D5", "#FAD5C0", "#FCE5D8", "#F9C9B0") else listOf("#FCE4EC", "#F8BBD0", "#FEEBF0", "#F5A9BC")).map { Color.parseColor(it) }
        val mid = (if (isPeach) listOf("#F8B195", "#F59E7C", "#F7B797", "#EE886E") else listOf("#F48FB1", "#EC407A", "#F06292", "#E91E63")).map { Color.parseColor(it) }
        val inner = (if (isPeach) listOf("#EE7354", "#D95338", "#E65100", "#BF360C") else listOf("#D81B60", "#C2185B", "#AD1457", "#880E4F")).map { Color.parseColor(it) }
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        for (i in 0 until 7) {
            val a = (i / 7f) * (2f * PI.toFloat())
            c.save(); c.translate(cos(a) * radius * 0.65f, sin(a) * radius * 0.65f); c.rotate((a * 180f / PI.toFloat()) + 90f)
            p.color = outer[i % outer.size]; p.alpha = 217
            c.drawOval(RectF(-radius * 0.52f, -radius * 0.38f, radius * 0.52f, radius * 0.38f), p); c.restore()
        }
        for (i in 0 until 6) {
            val a = (i / 6f) * (2f * PI.toFloat()) + 0.4f
            c.save(); c.translate(cos(a) * radius * 0.42f, sin(a) * radius * 0.42f); c.rotate((a * 180f / PI.toFloat()) + 90f)
            p.color = mid[i % mid.size]; p.alpha = 230
            c.drawOval(RectF(-radius * 0.40f, -radius * 0.28f, radius * 0.40f, radius * 0.28f), p); c.restore()
        }
        for (i in 0 until 5) {
            val a = (i / 5f) * (2f * PI.toFloat()) + 0.8f
            c.save(); c.translate(cos(a) * radius * 0.22f, sin(a) * radius * 0.22f); c.rotate((a * 180f / PI.toFloat()) + 90f)
            p.color = inner[i % inner.size]; p.alpha = 242
            c.drawOval(RectF(-radius * 0.25f, -radius * 0.18f, radius * 0.25f, radius * 0.18f), p); c.restore()
        }
        p.color = Color.parseColor("#FFF2A8"); p.alpha = 255
        for (s in 0 until 7) {
            val sa = (s / 7f) * (2f * PI.toFloat())
            c.drawCircle(cos(sa) * radius * 0.10f, sin(sa) * radius * 0.10f, max(1.5f, radius * 0.04f), p)
        }
        c.restore()
    }

    // MARK: - 2. Gilded Art Deco / Gala

    private fun drawArtDecoGalaFrame(c: Canvas, W: Float, H: Float) {
        val minDim = min(W, H)
        val margin = (minDim * 0.04f).roundToInt().toFloat()
        val gap = (minDim * 0.018f).roundToInt().toFloat()
        val shader = LinearGradient(
            0f, 0f, W, H,
            intArrayOf(Color.parseColor("#D4AF37"), Color.parseColor("#FFF2A8"), Color.parseColor("#AA771C"), Color.parseColor("#FFF2A8"), Color.parseColor("#D4AF37")),
            floatArrayOf(0f, 0.25f, 0.5f, 0.75f, 1f), Shader.TileMode.CLAMP
        )
        val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            this.shader = shader
            setShadowLayer(minDim * 0.01f, 0f, 0f, Color.argb(128, 212, 175, 55))
        }
        val offsets = listOf(0f, gap * 0.6f, gap * 1.4f)
        offsets.forEachIndexed { idx, off ->
            stroke.strokeWidth = if (idx == 1) max(3f, minDim * 0.004f) else max(1.5f, minDim * 0.002f)
            c.drawRect(margin + off, margin + off, W - margin - off, H - margin - off, stroke)
        }

        val cSize = gap * 2.8f
        val corners = listOf(
            floatArrayOf(margin, margin, 1f, 1f),
            floatArrayOf(W - margin, margin, -1f, 1f),
            floatArrayOf(margin, H - margin, 1f, -1f),
            floatArrayOf(W - margin, H - margin, -1f, -1f)
        )
        val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#FFF2A8") }
        stroke.strokeWidth = max(1.8f, minDim * 0.0022f)
        for (arr in corners) {
            val cx = arr[0]; val cy = arr[1]; val dx = arr[2]; val dy = arr[3]
            c.drawLine(cx, cy + dy * cSize, cx + dx * cSize, cy, stroke)
            c.drawLine(cx + dx * cSize * 0.4f, cy, cx, cy + dy * cSize * 0.4f, stroke)
            val dm = cSize * 0.25f
            val path = Path().apply {
                moveTo(cx + dx * dm, cy)
                lineTo(cx, cy + dy * dm)
                lineTo(cx - dx * dm * 0.3f, cy)
                lineTo(cx, cy - dy * dm * 0.3f)
                close()
            }
            c.drawPath(path, fill)
        }
    }

    // MARK: - 3. Neon Cyberpunk

    private fun drawNeonCyberpunkFrame(c: Canvas, W: Float, H: Float) {
        val minDim = min(W, H)
        val margin = (minDim * 0.038f).roundToInt().toFloat()
        val gap = (minDim * 0.015f).roundToInt().toFloat()
        val r1 = RectF(margin, margin, W - margin, H - margin)
        val r2 = RectF(margin + gap, margin + gap, W - margin - gap, H - margin - gap)

        val cyan = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; color = Color.parseColor("#00F0FF")
            strokeWidth = max(2.5f, minDim * 0.003f)
            setShadowLayer(minDim * 0.02f, 0f, 0f, Color.parseColor("#00F0FF"))
        }
        c.drawRect(r1, cyan)

        val mag = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; color = Color.parseColor("#FF007F")
            strokeWidth = max(3f, minDim * 0.0035f)
            setShadowLayer(minDim * 0.018f, 0f, 0f, Color.parseColor("#FF007F"))
        }
        c.drawRect(r2, mag)

        val br = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; color = Color.WHITE
            strokeWidth = max(3.5f, minDim * 0.004f)
            setShadowLayer(minDim * 0.025f, 0f, 0f, Color.parseColor("#00F0FF"))
        }
        val bLen = minDim * 0.08f
        val corners = listOf(
            floatArrayOf(r1.left - 4f, r1.top - 4f, 1f, 1f),
            floatArrayOf(r1.right + 4f, r1.top - 4f, -1f, 1f),
            floatArrayOf(r1.left - 4f, r1.bottom + 4f, 1f, -1f),
            floatArrayOf(r1.right + 4f, r1.bottom + 4f, -1f, -1f)
        )
        for (b in corners) {
            val path = Path().apply {
                moveTo(b[0] + b[2] * bLen, b[1])
                lineTo(b[0], b[1])
                lineTo(b[0], b[1] + b[3] * bLen)
            }
            c.drawPath(path, br)
        }
    }

    // MARK: - 4. Classic Box & Label Band

    private fun drawClassicBoxFrame(c: Canvas, W: Float, H: Float, look: SpinStudioLook) {
        val minDim = min(W, H)
        val margin = (minDim * 0.035f).roundToInt().toFloat()
        val bColor = SpinPresetCatalog.parseColor(look.classicBorderColor)
        val bWidth = max(2f, minDim * 0.005f)
        val borderP = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; color = bColor; strokeWidth = bWidth
            setShadowLayer(minDim * 0.01f, 0f, 0f, Color.argb(115, 0, 0, 0))
        }
        c.drawRect(margin, margin, W - margin, H - margin, borderP)

        if (look.classicBandOn) {
            val bandH = H * 0.125f
            val alpha = (look.classicBandAlpha.coerceIn(0, 100) * 255) / 100
            val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = SpinPresetCatalog.parseColor(look.classicBandColor, alpha)
            }
            c.drawRect(margin, H - margin - bandH, W - margin, H - margin, fill)
            val div = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = bColor; strokeWidth = max(1f, bWidth * 0.6f) }
            c.drawLine(margin, H - margin - bandH, W - margin, H - margin - bandH, div)
        }
    }

    // MARK: - Styled Multi-Line Event Text

    fun drawStyledText(ctx: Context, c: Canvas, W: Float, H: Float, look: SpinStudioLook) {
        val l1 = look.text1.trim()
        val l2 = look.text2.trim()
        if (!look.textOn || (l1.isEmpty() && l2.isEmpty())) return

        val baseScale = min(W, H) / 1080f
        val alignment = when (look.textAlign.lowercase()) {
            "left" -> Layout.Alignment.ALIGN_NORMAL
            "right" -> Layout.Alignment.ALIGN_OPPOSITE
            else -> Layout.Alignment.ALIGN_CENTER
        }

        fun drawLine(text: String, fontKey: String, ptSize: Int, hexCol: String, xPct: Double, yPct: Double) {
            if (text.isEmpty()) return
            val fontSize = max(12f, ptSize * baseScale)
            val tf = SpinPresetCatalog.typeface(ctx, fontKey)
            val padX = W * 0.06f
            val maxW = max(60, (W - padX * 2f).toInt())

            val strokePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                typeface = tf
                textSize = fontSize
                style = Paint.Style.STROKE
                strokeWidth = max(2.5f, fontSize * 0.12f)
                strokeJoin = Paint.Join.ROUND
                color = Color.argb(218, 0, 0, 0)
            }
            val fillPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                typeface = tf
                textSize = fontSize
                style = Paint.Style.FILL
                color = SpinPresetCatalog.parseColor(hexCol)
                setShadowLayer(max(2f, fontSize * 0.22f), fontSize * 0.04f, fontSize * 0.04f, Color.argb(166, 0, 0, 0))
            }

            @Suppress("DEPRECATION")
            val strokeLayout = StaticLayout(text, strokePaint, maxW, alignment, 1.0f, 0f, false)
            @Suppress("DEPRECATION")
            val fillLayout = StaticLayout(text, fillPaint, maxW, alignment, 1.0f, 0f, false)

            val centerY = H * (yPct / 100.0).toFloat()
            val drawY = centerY - fillLayout.height * 0.5f
            val drawX = when (alignment) {
                Layout.Alignment.ALIGN_NORMAL -> W * (xPct / 100.0).toFloat()
                Layout.Alignment.ALIGN_OPPOSITE -> W * (xPct / 100.0).toFloat() - maxW
                else -> (W * (xPct / 100.0).toFloat() - maxW * 0.5f).coerceIn(padX, W - padX - maxW)
            }

            c.save()
            c.translate(drawX, drawY)
            strokeLayout.draw(c)
            fillLayout.draw(c)
            c.restore()
        }

        if (l1.isNotEmpty()) drawLine(l1, look.text1Font, look.text1Size, look.text1Color, look.text1X, look.text1Y)
        if (l2.isNotEmpty()) drawLine(l2, look.text2Font, look.text2Size, look.text2Color, look.text2X, look.text2Y)
    }
}
