package com.photobooth4u.booth

import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sqrt

/**
 * Skin tone enhance + Lightroom-style masks for the roving phone editor ("✨ Skin & Masks" tab).
 *
 * The look is kept as JSON in the laptop Photographer Desk's own format (PhotoEdit.deskLook):
 *   { "skb": 35, "sks": 40, ..., "mk": [ { "t": "r", "i": 1, "a": { "b": 20 }, "x": .5, ... }, ... ] }
 * (see protected/src/ui/desk-masks.js in the booth page). While editing, mask positions are 0..1 of the upright photo.
 * When the photo is sent to the desk they are moved onto the sent (cropped) photo and the JSON rides in a JPEG comment
 * "PB4U-LOOK1:{json}"; the laptop applies the real skin + masks (the phone only shows a close preview).
 * The phone's own prints do not include skin + masks.
 */
object DeskLook {
    /** key, label, min, max: same as the desk's DESK_SKIN_KEYS. */
    val SKIN_KEYS = listOf(
        arrayOf("skb", "Skin fairness (darker ↔ brighter)", -50, 100),
        arrayOf("sks", "Smooth skin (keep detail)", 0, 100),
        arrayOf("ske", "Even skin tone (unify colour)", 0, 100),
        arrayOf("skrd", "Even out redness", 0, 100),
        arrayOf("sksh", "Tame shine (oil / flash)", 0, 100),
        arrayOf("skh", "Skin hue (pinker ↔ golden)", -50, 50),
        arrayOf("sksa", "Skin saturation", -100, 50),
        arrayOf("skc", "Soft glow", 0, 100),
        arrayOf("skr", "Skin range (narrow ↔ wide)", -50, 50)
    )
    /** The desk's DESK_MASK_LOCAL_KEYS (all local mask adjustments including skin retouch, texture & bokeh). */
    val MASK_KEYS = listOf(
        arrayOf("b", "Exposure", -60, 60), arrayOf("c", "Contrast", -50, 50), arrayOf("hi", "Highlights", -100, 40),
        arrayOf("sh", "Shadows", -40, 100), arrayOf("wh", "Whites", -100, 100), arrayOf("bk", "Blacks", -100, 100),
        arrayOf("tmp", "Temp", -100, 100), arrayOf("tnt", "Tint", -100, 100),
        arrayOf("w", "Warmth", -50, 50), arrayOf("vib", "Vibrance", -100, 100), arrayOf("s", "Saturation", -100, 60),
        arrayOf("tex", "Texture", -100, 100), arrayOf("cla", "Clarity", -100, 100), arrayOf("dhz", "Dehaze", -100, 100),
        arrayOf("sp", "Sharpness", 0, 100), arrayOf("n", "Soften", 0, 100), arrayOf("blr", "Background blur (bokeh)", 0, 100),
        arrayOf("skb", "Skin fairness", -50, 100), arrayOf("sks", "Smooth skin", 0, 100),
        arrayOf("ske", "Even skin tone", 0, 100), arrayOf("skrd", "Even redness", 0, 100),
        arrayOf("sksh", "Tame shine", 0, 100), arrayOf("skh", "Skin hue", -50, 50), arrayOf("sksa", "Skin saturation", -100, 50)
    )
    const val MAX_MASKS = 8
    private const val HAND = "brl"

    fun parse(json: String): JSONObject = try { if (json.isBlank()) JSONObject() else JSONObject(json) } catch (_: Exception) { JSONObject() }
    fun masks(o: JSONObject): JSONArray = o.optJSONArray("mk") ?: JSONArray().also { o.put("mk", it) }

    fun skinActive(o: JSONObject): Boolean = listOf("skb", "sks", "skc", "skh", "sksa", "skrd", "ske", "sksh").any { o.optInt(it, 0) != 0 }

    fun maskName(m: JSONObject): String = when (m.optString("t")) {
        "p" -> if (m.optInt("i", 0) != 0) "Background" else "Person"
        "f" -> when (m.optString("pt", "f")) {
            "s", "fk" -> "All skin (Face + Neck)"
            "k" -> "Neck & body skin"; "h" -> "Hair"; "c" -> "Clothes"; else -> "Face skin"
        }
        "b" -> "Brush"; "r" -> "Radial"; "l" -> "Linear"; "c" -> "Colour"; "y" -> "Brightness"
        else -> "Mask"
    }

    /** True when the mask changes something (some slider moved, and it has an area). */
    fun maskEffective(m: JSONObject): Boolean {
        val a = m.optJSONObject("a") ?: return false
        if (MASK_KEYS.none { a.optInt(it[0] as String, 0) != 0 }) return false
        return when (m.optString("t")) {
            "c" -> m.optJSONArray("col")?.length() == 3
            "b" -> m.optInt("i", 0) != 0 || (m.optJSONArray("s")?.let { s -> (0 until s.length()).any { s.optJSONArray(it)?.optInt(2, 0) == 0 } } ?: false)
            else -> true
        }
    }

    /** Anything for the laptop to do. */
    fun hasLook(json: String): Boolean {
        if (json.isBlank()) return false
        val o = parse(json)
        if (skinActive(o)) return true
        val mk = o.optJSONArray("mk") ?: return false
        return (0 until mk.length()).any { mk.optJSONObject(it)?.let(::maskEffective) == true }
    }

    /** For "apply this tone to all new shots": brush / radial / linear belong to one photo. */
    fun forNewShots(json: String): String {
        if (json.isBlank()) return ""
        val o = parse(json)
        val mk = o.optJSONArray("mk")
        if (mk != null) {
            val keep = JSONArray()
            for (i in 0 until mk.length()) { val m = mk.optJSONObject(i) ?: continue; if (HAND.indexOf(m.optString("t")) < 0) keep.put(m) }
            if (keep.length() > 0) o.put("mk", keep) else o.remove("mk")
        }
        return if (o.length() == 0) "" else o.toString()
    }

    /**
     * The look for the desk: only what changes something, with positions moved from the upright photo (srcW x srcH)
     * onto the sent photo (outW x outH). cropped = the sent photo was drawn with PhotoEditRenderer.buildDrawMatrix.
     */
    fun forDesk(json: String, edit: PhotoEdit, srcW: Int, srcH: Int, outW: Int, outH: Int, cropped: Boolean): String {
        if (!hasLook(json)) return ""
        val o = parse(json)
        val res = JSONObject()
        for (k in SKIN_KEYS) { val v = o.optInt(k[0] as String, 0); if (v != 0) res.put(k[0] as String, v) }
        val mk = o.optJSONArray("mk")
        val outMk = JSONArray()
        val sw = srcW.coerceAtLeast(1).toFloat(); val sh = srcH.coerceAtLeast(1).toFloat()
        val ow = outW.coerceAtLeast(1).toFloat(); val oh = outH.coerceAtLeast(1).toFloat()
        val mat = if (cropped) PhotoEditRenderer.buildDrawMatrix(sw, sh, RectF(0f, 0f, ow, oh), edit) else Matrix().apply { setScale(ow / sw, oh / sh) }
        val scale = mat.mapRadius(1f)
        val rot = ((edit.rotate90 % 360) + 360) % 360
        val swapped = cropped && (rot == 90 || rot == 270)
        fun pt(x: Double, y: Double): FloatArray { val p = floatArrayOf((x * sw).toFloat(), (y * sh).toFloat()); mat.mapPoints(p); return floatArrayOf(p[0] / ow, p[1] / oh) }
        fun r4(v: Float): Double = Math.round(v * 10000.0) / 10000.0
        if (mk != null) for (i in 0 until min(mk.length(), MAX_MASKS)) {
            val m = mk.optJSONObject(i) ?: continue
            if (!maskEffective(m)) continue
            val c = JSONObject(m.toString())
            when (m.optString("t")) {
                "r" -> {
                    val p = pt(m.optDouble("x", .5), m.optDouble("y", .5))
                    val ax = (m.optDouble("rx", .2) * sw).toFloat() * scale; val ay = (m.optDouble("ry", .2) * sh).toFloat() * scale
                    c.put("x", r4(p[0])); c.put("y", r4(p[1]))
                    c.put("rx", r4((if (swapped) ay else ax) / ow)); c.put("ry", r4((if (swapped) ax else ay) / oh))
                }
                "l" -> {
                    val a = pt(m.optDouble("x0", .5), m.optDouble("y0", 0.0)); val b = pt(m.optDouble("x1", .5), m.optDouble("y1", .5))
                    c.put("x0", r4(a[0])); c.put("y0", r4(a[1])); c.put("x1", r4(b[0])); c.put("y1", r4(b[1]))
                }
                "b" -> {
                    val strokes = m.optJSONArray("s") ?: JSONArray()
                    val outS = JSONArray()
                    val rk = max(sw, sh) * scale / max(ow, oh)
                    for (j in 0 until strokes.length()) {
                        val st = strokes.optJSONArray(j) ?: continue
                        if (st.length() < 5) continue
                        val ns = JSONArray()
                        ns.put(r4((st.optDouble(0, .04) * rk).toFloat())); ns.put(st.optInt(1, 50)); ns.put(st.optInt(2, 0))
                        var k = 3
                        while (k + 1 < st.length()) { val p = pt(st.optDouble(k), st.optDouble(k + 1)); ns.put(r4(p[0])); ns.put(r4(p[1])); k += 2 }
                        outS.put(ns)
                    }
                    c.put("s", outS)
                }
            }
            outMk.put(c)
        }
        if (outMk.length() > 0) res.put("mk", outMk)
        return if (res.length() == 0) "" else res.toString()
    }

    /** Puts "PB4U-LOOK1:{look}" in a JPEG comment after the APP segments (EXIF stays first). */
    fun embedInJpeg(jpeg: ByteArray, look: String): ByteArray {
        if (look.isBlank() || jpeg.size < 4 || jpeg[0] != 0xFF.toByte() || jpeg[1] != 0xD8.toByte()) return jpeg
        val payload = ("PB4U-LOOK1:" + look).toByteArray(Charsets.ISO_8859_1)
        if (payload.size > 65000) return jpeg
        var i = 2
        while (i + 4 <= jpeg.size && jpeg[i] == 0xFF.toByte()) {
            val mk = jpeg[i + 1].toInt() and 0xFF
            if (mk < 0xE0 || mk > 0xEF) break
            val len = ((jpeg[i + 2].toInt() and 0xFF) shl 8) or (jpeg[i + 3].toInt() and 0xFF)
            if (len < 2 || i + 2 + len > jpeg.size) break
            i += 2 + len
        }
        val segLen = payload.size + 2
        val seg = ByteArray(4 + payload.size)
        seg[0] = 0xFF.toByte(); seg[1] = 0xFE.toByte(); seg[2] = (segLen shr 8).toByte(); seg[3] = (segLen and 0xFF).toByte()
        System.arraycopy(payload, 0, seg, 4, payload.size)
        val out = ByteArray(jpeg.size + seg.size)
        System.arraycopy(jpeg, 0, out, 0, i)
        System.arraycopy(seg, 0, out, i, seg.size)
        System.arraycopy(jpeg, i, out, i + seg.size, jpeg.size - i)
        return out
    }

    // ---------------------------------------------------------------- preview (close, not exact: the laptop renders)

    /** The desk's deskSkinWeight (tightened against warm indoor walls/straps): 0..1 how much this colour is skin. */
    fun skinWeight(r: Int, g: Int, b: Int, rng: Int): Float {
        if (r <= g || r <= b) return 0f
        val mn = min(g, b); val ch = (r - mn).toFloat()
        if (ch < 14f) return 0f
        val f = 1f + rng.coerceIn(-50, 50) / 100f
        val y = 0.299f * r + 0.587f * g + 0.114f * b; val ylo = 40f - (f - 1f) * 30f
        if (y < ylo || y > 248f) return 0f
        val hue = 60f * (g - b) / ch
        val hLo = 8f * f; val hCore = 31f + (f - 1f) * 10f; val hFall = 5f * f
        val wh = if (hue < 0f) (if (hue > -hLo) 1f + hue / hLo else 0f) else if (hue <= hCore) 1f else if (hue < hCore + hFall) (hCore + hFall - hue) / hFall else 0f
        if (wh <= 0f) return 0f
        val sat = ch / r; val sMin = 0.13f / f; val sFull = 0.20f / f; val sTop = 0.62f + (f - 1f) * 0.36f
        val ws = if (sat < sFull) max(0f, (sat - sMin) / (sFull - sMin)) else if (sat <= sTop) 1f else max(0f, (sTop + 0.12f - sat) / 0.12f)
        if (ws <= 0f) return 0f
        val cr = 0.5f * r - 0.4187f * g - 0.0813f * b; val crMin = 8.5f / f; val crFull = 14.0f / f
        val wcr = if (cr < crFull) max(0f, (cr - crMin) / (crFull - crMin)) else 1f
        if (wcr <= 0f) return 0f
        val wy = if (y < ylo + 30f) (y - ylo) / 30f else if (y > 235f) (248f - y) / 13f else 1f
        return wh * ws * wcr * wy
    }

    /** A small copy (long side 512) of the upright photo: masks and skin are found on it. */
    fun smallSource(src: Bitmap): Bitmap {
        val k = min(1f, 512f / max(src.width, src.height))
        return Bitmap.createScaledBitmap(src, max(2, (src.width * k).toInt()), max(2, (src.height * k).toInt()), true)
    }

    /** A blurred copy for the Texture / Clarity / Soften preview. */
    fun blurredSource(small: Bitmap): Bitmap {
        val tiny = Bitmap.createScaledBitmap(small, max(2, small.width / 6), max(2, small.height / 6), true)
        val up = Bitmap.createScaledBitmap(tiny, small.width, small.height, true)
        if (tiny != up) tiny.recycle()
        return up
    }

    private fun smooth(a: Float, b: Float, x: Float): Float { val t = ((x - a) / (b - a)).coerceIn(0f, 1f); return t * t * (3f - 2f * t) }

    /** ALPHA_8-like mask (ARGB, alpha used) at the size of small, in upright-photo space. null = no area to show. */
    fun maskBitmap(m: JSONObject, small: Bitmap, skinRange: Int = 0): Bitmap? {
        val w = small.width; val h = small.height
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(out)
        val black = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK }
        when (m.optString("t")) {
            "skin" -> {
                val px = IntArray(w * h); small.getPixels(px, 0, w, 0, 0, w, h)
                for (i in px.indices) { val p = px[i]; val a = (skinWeight((p shr 16) and 255, (p shr 8) and 255, p and 255, skinRange) * 255f).toInt(); px[i] = a shl 24 }
                out.setPixels(px, 0, w, 0, 0, w, h)
            }
            "p", "f" -> { out.recycle(); return null }   // people / face / hair / clothes are found by the laptop's AI
            "c", "y" -> {
                val px = IntArray(w * h); small.getPixels(px, 0, w, 0, 0, w, h)
                if (m.optString("t") == "c") {
                    val col = m.optJSONArray("col") ?: run { out.recycle(); return null }
                    val tr = col.optInt(0); val tg = col.optInt(1); val tb = col.optInt(2)
                    val tY = 0.299f * tr + 0.587f * tg + 0.114f * tb; val tCb = -0.1687f * tr - 0.3313f * tg + 0.5f * tb; val tCr = 0.5f * tr - 0.4187f * tg - 0.0813f * tb
                    val tol = 6f + m.optInt("tol", 30) * 0.9f; val soft = 10f + tol * 0.5f
                    for (i in px.indices) {
                        val p = px[i]; val r = (p shr 16) and 255; val g = (p shr 8) and 255; val b = p and 255
                        val dy = (0.299f * r + 0.587f * g + 0.114f * b - tY) * 0.35f
                        val dcb = -0.1687f * r - 0.3313f * g + 0.5f * b - tCb; val dcr = 0.5f * r - 0.4187f * g - 0.0813f * b - tCr
                        px[i] = ((1f - smooth(tol, tol + soft, sqrt(dy * dy + dcb * dcb + dcr * dcr))) * 255f).toInt() shl 24
                    }
                } else {
                    val lo = m.optInt("lo", 70).toFloat(); val hi = m.optInt("hi", 100).toFloat()
                    for (i in px.indices) {
                        val p = px[i]; val y = (0.299f * ((p shr 16) and 255) + 0.587f * ((p shr 8) and 255) + 0.114f * (p and 255)) / 2.55f
                        px[i] = (smooth(lo - 6f, lo, y) * (1f - smooth(hi, hi + 6f, y)) * 255f).toInt() shl 24
                    }
                }
                out.setPixels(px, 0, w, 0, 0, w, h)
            }
            "r" -> {
                val cx = (m.optDouble("x", .5) * w).toFloat(); val cy = (m.optDouble("y", .5) * h).toFloat()
                val rx = max(0.5f, (m.optDouble("rx", .2) * w).toFloat()); val ry = max(0.5f, (m.optDouble("ry", .2) * h).toFloat())
                val inner = (1f - m.optInt("f", 50) / 100f).coerceIn(0f, 0.995f)
                val g = RadialGradient(0f, 0f, 1f, intArrayOf(Color.BLACK, Color.BLACK, Color.TRANSPARENT), floatArrayOf(0f, inner, 1f), Shader.TileMode.CLAMP)
                c.save(); c.translate(cx, cy); c.scale(rx, ry)
                c.drawCircle(0f, 0f, 1f, Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = g })
                c.restore()
            }
            "l" -> {
                val g = LinearGradient((m.optDouble("x0", .5) * w).toFloat(), (m.optDouble("y0", 0.0) * h).toFloat(),
                    (m.optDouble("x1", .5) * w).toFloat(), (m.optDouble("y1", .5) * h).toFloat(), Color.BLACK, Color.TRANSPARENT, Shader.TileMode.CLAMP)
                c.drawRect(0f, 0f, w.toFloat(), h.toFloat(), Paint().apply { shader = g })
            }
            "b" -> {
                val strokes = m.optJSONArray("s") ?: JSONArray()
                val L = max(w, h).toFloat()
                for (j in 0 until strokes.length()) {
                    val st = strokes.optJSONArray(j) ?: continue
                    if (st.length() < 5) continue
                    val r = (st.optDouble(0, .04) * L).toFloat(); val blur = r * st.optInt(1, 50) / 100f
                    val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
                        strokeWidth = max(1f, r * 2f); color = Color.BLACK
                        if (blur > 0.5f) maskFilter = BlurMaskFilter(blur, BlurMaskFilter.Blur.NORMAL)
                        if (st.optInt(2, 0) != 0) xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_OUT)
                    }
                    val path = Path()
                    path.moveTo((st.optDouble(3) * w).toFloat(), (st.optDouble(4) * h).toFloat())
                    if (st.length() <= 5) path.lineTo((st.optDouble(3) * w).toFloat() + 0.01f, (st.optDouble(4) * h).toFloat())
                    var k = 5
                    while (k + 1 < st.length()) { path.lineTo((st.optDouble(k) * w).toFloat(), (st.optDouble(k + 1) * h).toFloat()); k += 2 }
                    c.drawPath(path, p)
                }
            }
            else -> { out.recycle(); return null }
        }
        if (m.optInt("i", 0) != 0) {
            val inv = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            val ic = Canvas(inv); ic.drawColor(Color.BLACK)
            ic.drawBitmap(out, 0f, 0f, Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_OUT) })
            out.recycle(); return inv
        }
        return out
    }

    /** A close colour preview of a mask's sliders (all 13 tone/colour keys; Sharpness / Soften are rendered by the laptop). */
    fun maskColorMatrix(a: JSONObject?): ColorMatrix? {
        if (a == null) return null
        val b = a.optInt("b", 0); val con = a.optInt("c", 0); val hi = a.optInt("hi", 0); val sh = a.optInt("sh", 0)
        val wh = a.optInt("wh", 0); val bk = a.optInt("bk", 0)
        val tmp = a.optInt("tmp", 0); val tnt = a.optInt("tnt", 0); val w = a.optInt("w", 0)
        val vib = a.optInt("vib", 0); val s = a.optInt("s", 0)
        val cla = a.optInt("cla", 0); val dhz = a.optInt("dhz", 0)
        if (b == 0 && con == 0 && hi == 0 && sh == 0 && wh == 0 && bk == 0 &&
            tmp == 0 && tnt == 0 && w == 0 && vib == 0 && s == 0 && cla == 0 && dhz == 0) return null
        val m = ColorMatrix()
        val satF = (1f + (s + vib * 0.6f) / 100f).coerceIn(0f, 2f)
        if (satF != 1f) m.postConcat(ColorMatrix().apply { setSaturation(satF) })
        val gain = 2.0.pow(b / 60.0 * 0.9).toFloat() * (1f + (hi + wh * 0.7f) / 400f)
        val cf = (1f + (con + cla * 0.25f + dhz * 0.3f) / 100f).coerceAtLeast(0.3f)
        val off = 128f * (1f - cf) + sh * 0.35f + bk * 0.2f - (if (hi < 0) 0f else hi * 0.2f)
        val rMul = (1f + w / 150f + tmp / 360f + tnt / 700f).coerceAtLeast(0.2f)
        val gMul = (1f - tnt / 340f).coerceAtLeast(0.2f)
        val bMul = (1f - w / 150f - tmp / 360f + tnt / 700f).coerceAtLeast(0.2f)
        m.postConcat(ColorMatrix(floatArrayOf(
            gain * cf * rMul, 0f, 0f, 0f, off,
            0f, gain * cf * gMul, 0f, 0f, off,
            0f, 0f, gain * cf * bMul, 0f, off,
            0f, 0f, 0f, 1f, 0f)))
        return m
    }

    /** A close colour preview of the skin sliders. */
    fun skinColorMatrix(o: JSONObject): ColorMatrix? {
        val lum = o.optInt("skb", 0); val hue = o.optInt("skh", 0); val sat = o.optInt("sksa", 0); val red = o.optInt("skrd", 0)
        if (lum == 0 && hue == 0 && sat == 0 && red == 0) return null
        val m = ColorMatrix()
        val satF = (1f + sat / 100f - red / 400f).coerceIn(0f, 2f)
        if (satF != 1f) m.postConcat(ColorMatrix().apply { setSaturation(satF) })
        val gain = 1f + lum / 280f; val off = lum * 0.12f
        val gold = max(0, hue) / 50f; val pink = max(0, -hue) / 50f
        m.postConcat(ColorMatrix(floatArrayOf(
            gain * (1f + 0.03f * gold + 0.03f * pink), 0f, 0f, 0f, off,
            0f, gain * (1f + 0.02f * gold - 0.05f * pink + red / 1200f), 0f, 0f, off,
            0f, 0f, gain * (1f - 0.08f * gold + 0.02f * pink), 0f, off,
            0f, 0f, 0f, 1f, 0f)))
        return m
    }
}
