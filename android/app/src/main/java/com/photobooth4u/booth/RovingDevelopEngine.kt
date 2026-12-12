package com.photobooth4u.booth

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * RovingDevelopEngine — Lightroom-style Develop math matching protected/src/camera/develop-engine.js (pbDevRef)
 * plus Auto Fix, built-in Looks, Preset Strength scaling, RGB Histogram, and custom Pro sliders for Android.
 */
object RovingDevelopEngine {

    data class SliderSpec(
        val key: String,
        val label: String,
        val min: Int,
        val max: Int,
        val leftColor: Int = 0,
        val rightColor: Int = 0
    )

    data class LookPreset(
        val key: String,
        val name: String,
        val adj: Map<String, Int>
    )

    data class LumaMap(val w: Int, val h: Int, val data: ByteArray)

    data class RgbHistogram(
        val r: IntArray,
        val g: IntArray,
        val b: IntArray,
        val luma: IntArray,
        val maxVal: Int,
        val clipDark: Boolean,
        val clipBright: Boolean
    )

    val MIX_CODES = arrayOf("r", "o", "y", "g", "a", "b", "p", "m")
    val MIX_NAMES = arrayOf("Red", "Orange", "Yellow", "Green", "Aqua", "Blue", "Purple", "Magenta")
    val MIX_HEX = arrayOf("#EF4444", "#F97316", "#EAB308", "#22C55E", "#06B6D4", "#3B82F6", "#A855F7", "#EC4899")
    private val CEN = floatArrayOf(0f, 30f, 60f, 120f, 180f, 240f, 270f, 300f)
    private val SPL = floatArrayOf(60f, 30f, 30f, 60f, 60f, 60f, 30f, 30f)
    private val SPR = floatArrayOf(30f, 30f, 60f, 60f, 60f, 30f, 30f, 60f)
    private const val MAP_SIDE = 160

    val LIGHT_SLIDERS = listOf(
        SliderSpec("b", "Exposure", -60, 60),
        SliderSpec("c", "Contrast", -50, 50),
        SliderSpec("hi", "Highlights", -100, 40),
        SliderSpec("sh", "Shadows", -40, 100),
        SliderSpec("wh", "Whites", -100, 100),
        SliderSpec("bk", "Blacks", -100, 100)
    )

    val COLOR_SLIDERS = listOf(
        SliderSpec("tmp", "Temp", -100, 100, Color.parseColor("#3B82F6"), Color.parseColor("#F59E0B")),
        SliderSpec("tnt", "Tint", -100, 100, Color.parseColor("#22C55E"), Color.parseColor("#EC4899")),
        SliderSpec("w", "Warmth", -50, 50, Color.parseColor("#38BDF8"), Color.parseColor("#FB923C")),
        SliderSpec("vib", "Vibrance", -100, 100, Color.parseColor("#64748B"), Color.parseColor("#F97316")),
        SliderSpec("s", "Saturation", -100, 60, Color.parseColor("#64748B"), Color.parseColor("#EF4444"))
    )

    val EFFECTS_SLIDERS = listOf(
        SliderSpec("cla", "Clarity", -100, 100),
        SliderSpec("dhz", "Dehaze", -100, 100),
        SliderSpec("vig", "Vignette", -100, 100),
        SliderSpec("grn", "Grain", 0, 100)
    )

    val BUILTIN_LOOKS = listOf(
        LookPreset("none", "Original", emptyMap()),
        LookPreset("vivid", "Vivid", mapOf("c" to 8, "vib" to 32, "cla" to 14)),
        LookPreset("soft_airy", "Soft & airy", mapOf("b" to 14, "c" to -10, "hi" to -18, "sh" to 20, "dhz" to -14)),
        LookPreset("moody", "Moody", mapOf("b" to -6, "c" to 16, "bk" to -14, "s" to -14, "vig" to -30)),
        LookPreset("film", "Film", mapOf("c" to -6, "w" to 8, "s" to -10, "bk" to 10, "grn" to 26)),
        LookPreset("airy", "Bright & Airy", mapOf("b" to 20, "c" to 6, "sh" to 26, "s" to 8, "w" to 6)),
        LookPreset("pop", "Event Pop", mapOf("b" to 8, "c" to 18, "sh" to 14, "vib" to 24, "cla" to 10)),
        LookPreset("warm", "Warm Glow", mapOf("b" to 8, "w" to 24, "s" to 10)),
        LookPreset("cool", "Cool Crisp", mapOf("c" to 10, "tmp" to -16, "w" to -14)),
        LookPreset("bw", "B&W", mapOf("c" to 16, "s" to -100))
    )

    fun rangeFor(key: String): Pair<Int, Int> = when (key) {
        "b" -> -60 to 60
        "c" -> -50 to 50
        "hi" -> -100 to 40
        "sh" -> -40 to 100
        "w" -> -50 to 50
        "s" -> -100 to 60
        "grn" -> 0 to 100
        else -> -100 to 100
    }

    fun clampKey(key: String, v: Int): Int {
        val (lo, hi) = rangeFor(key)
        return v.coerceIn(lo, hi)
    }

    fun scaleAdj(base: Map<String, Int>, amountPct: Int): Map<String, Int> {
        if (base.isEmpty() || amountPct == 0) return emptyMap()
        val f = amountPct.coerceIn(0, 150) / 100f
        val out = LinkedHashMap<String, Int>()
        for ((k, v) in base) {
            val scaled = clampKey(k, (v * f).roundToInt())
            if (scaled != 0) out[k] = scaled
        }
        return out
    }

    private class Params(adj: Map<String, Int>) {
        val b = adj["b"] ?: 0
        val hasExp = b != 0
        val g = if (hasExp) 2.0.pow((b / 32.0) * 1.15).toFloat() else 1f
        val sh = (adj["sh"] ?: 0) / 100f
        val hi = (adj["hi"] ?: 0) / 100f
        val wh = (adj["wh"] ?: 0) / 100f
        val bk = (adj["bk"] ?: 0) / 100f
        val cf = 1f + (adj["c"] ?: 0) / 100f
        val sf = 1f + (adj["s"] ?: 0) / 100f
        val vib = (adj["vib"] ?: 0) / 100f
        val wo = (adj["w"] ?: 0) * 0.4f / 255f
        val tmp = (adj["tmp"] ?: 0) / 100f
        val tnt = (adj["tnt"] ?: 0) / 100f
        val hasWb = tmp != 0f || tnt != 0f
        val wbR: Float
        val wbG: Float
        val wbB: Float
        val cla = (adj["cla"] ?: 0) / 100f
        val dhz = (adj["dhz"] ?: 0) / 100f
        val vig = (adj["vig"] ?: 0) / 100f
        val grn = max(0f, (adj["grn"] ?: 0) / 100f)
        val needMap = cla != 0f || dhz != 0f
        val mh = FloatArray(8)
        val ms = FloatArray(8)
        val ml = FloatArray(8)
        val mixOn: Boolean

        init {
            val gr = 1f + 0.28f * tmp + 0.12f * tnt
            val gg = 1f - 0.30f * tnt
            val gb = 1f - 0.28f * tmp + 0.12f * tnt
            val luma = (0.2126f * gr + 0.7152f * gg + 0.0722f * gb).coerceAtLeast(0.001f)
            wbR = gr / luma
            wbG = gg / luma
            wbB = gb / luma
            var anyMix = false
            for (i in 0 until 8) {
                val c = MIX_CODES[i]
                mh[i] = (adj["m${c}h"] ?: 0) / 100f
                ms[i] = (adj["m${c}s"] ?: 0) / 100f
                ml[i] = (adj["m${c}l"] ?: 0) / 100f
                if (mh[i] != 0f || ms[i] != 0f || ml[i] != 0f) anyMix = true
            }
            mixOn = anyMix
        }

        fun isActive(): Boolean =
            hasExp || sh != 0f || hi != 0f || wh != 0f || bk != 0f || cf != 1f ||
                sf != 1f || vib != 0f || wo != 0f || hasWb || cla != 0f ||
                dhz != 0f || vig != 0f || grn > 0f || mixOn
    }

    private fun clamp01(v: Float): Float = if (v < 0f) 0f else if (v > 1f) 1f else v

    private fun smooth(a: Float, b: Float, x: Float): Float {
        val t = clamp01((x - a) / (b - a))
        return t * t * (3f - 2f * t)
    }

    private fun wbVal(v: Int, gain: Float): Float {
        val lin = (max(0f, v / 255f).toDouble().pow(2.2) * gain).coerceAtMost(1.0)
        return (lin.pow(1.0 / 2.2) * 255.0).toFloat()
    }

    private fun toneCurve(tIn: Float, p: Params): Float {
        var t = tIn
        if (p.hasExp) t = (t * p.g) / (1f + t * (p.g - 1f))
        if (p.sh != 0f) {
            val inv = max(0f, 1f - t)
            t += p.sh * 0.48f * inv.toDouble().pow(2.2).toFloat() * (1f - exp((-t * 14f).toDouble()).toFloat())
        }
        if (p.hi != 0f) t += p.hi * 0.30f * (t * t) * (1f - t * 0.15f)
        if (p.wh != 0f) t += p.wh * 0.30f * t * t * t
        if (p.bk != 0f) {
            val inv = max(0f, 1f - t)
            t += p.bk * 0.20f * inv * inv * inv
        }
        t = clamp01(t)
        if (p.cf != 1f) t = (t - 0.5f) * p.cf + 0.5f
        return clamp01(t)
    }

    private fun hue2rgb(p: Float, q: Float, tIn: Float): Float {
        val t = tIn - floor(tIn)
        return when {
            t < 1f / 6f -> p + (q - p) * 6f * t
            t < 0.5f -> q
            t < 2f / 3f -> p + (q - p) * (2f / 3f - t) * 6f
            else -> p
        }
    }

    private fun applyMixer(rgb: FloatArray, p: Params) {
        val r = rgb[0]
        val g = rgb[1]
        val b = rgb[2]
        val mx = max(r, max(g, b))
        val mn = min(r, min(g, b))
        val d = mx - mn
        if (d <= 1e-6f) return
        var l = (mx + mn) * 0.5f
        var s = if (l > 0.5f) d / (2f - mx - mn) else d / (mx + mn)
        var h = when (mx) {
            r -> ((g - b) / d + (if (g < b) 6f else 0f)) * 60f
            g -> ((b - r) / d + 2f) * 60f
            else -> ((r - g) / d + 4f) * 60f
        }
        var dh = 0f
        var ds = 0f
        var dl = 0f
        for (i in 0 until 8) {
            var e = h - CEN[i]
            e -= 360f * floor((e + 180f) / 360f)
            val w = if (e < 0f) 1f + e / SPL[i] else 1f - e / SPR[i]
            if (w > 0f) {
                dh += w * p.mh[i]
                ds += w * p.ms[i]
                dl += w * p.ml[i]
            }
        }
        val sw = min(1f, s * 4f)
        h += dh * 30f * sw
        s = clamp01(s * (1f + ds * sw))
        l = clamp01(l + dl * 0.3f * sw * min(1f, 4f * l * (1f - l)))
        val hNorm = h / 360f
        val q = if (l < 0.5f) l * (1f + s) else l + s - l * s
        val pp = 2f * l - q
        rgb[0] = hue2rgb(pp, q, hNorm + 1f / 3f)
        rgb[1] = hue2rgb(pp, q, hNorm)
        rgb[2] = hue2rgb(pp, q, hNorm - 1f / 3f)
    }

    fun buildLumaMap(src: Bitmap): LumaMap {
        val w = src.width
        val h = src.height
        val k = min(1f, MAP_SIDE.toFloat() / max(w, h).coerceAtLeast(1))
        val mw = max(2, (w * k).roundToInt())
        val mh = max(2, (h * k).roundToInt())
        val small = Bitmap.createScaledBitmap(src, mw, mh, true)
        val px = IntArray(mw * mh)
        small.getPixels(px, 0, mw, 0, 0, mw, mh)
        if (small !== src) try { small.recycle() } catch (_: Exception) { }

        val a = FloatArray(mw * mh)
        val bb = FloatArray(mw * mh)
        for (i in px.indices) {
            val c = px[i]
            a[i] = 0.299f * ((c ushr 16) and 0xFF) + 0.587f * ((c ushr 8) and 0xFF) + 0.114f * (c and 0xFF)
        }
        boxBlur(a, bb, mw, mh, 3)
        boxBlur(bb, a, mw, mh, 3)
        val out = ByteArray(mw * mh)
        for (i in a.indices) out[i] = a[i].roundToInt().coerceIn(0, 255).toByte()
        return LumaMap(mw, mh, out)
    }

    private fun boxBlur(src: FloatArray, dst: FloatArray, w: Int, h: Int, r: Int) {
        val tmp = FloatArray(w * h)
        val n = (2 * r + 1).toFloat()
        for (y in 0 until h) {
            val row = y * w
            for (x in 0 until w) {
                var sum = 0f
                for (k in -r..r) {
                    val xx = (x + k).coerceIn(0, w - 1)
                    sum += src[row + xx]
                }
                tmp[row + x] = sum / n
            }
        }
        for (y in 0 until h) {
            for (x in 0 until w) {
                var sum = 0f
                for (k in -r..r) {
                    val yy = (y + k).coerceIn(0, h - 1)
                    sum += tmp[yy * w + x]
                }
                dst[y * w + x] = sum / n
            }
        }
    }

    private fun sampleMap(m: LumaMap, u: Float, v: Float): Float {
        val fx = (u * m.w - 0.5f).coerceIn(0f, (m.w - 1).toFloat())
        val fy = (v * m.h - 0.5f).coerceIn(0f, (m.h - 1).toFloat())
        val x0 = fx.toInt()
        val y0 = fy.toInt()
        val x1 = if (x0 + 1 < m.w) x0 + 1 else x0
        val y1 = if (y0 + 1 < m.h) y0 + 1 else y0
        val tx = fx - x0
        val ty = fy - y0
        val d = m.data
        val d00 = d[y0 * m.w + x0].toInt() and 0xFF
        val d10 = d[y0 * m.w + x1].toInt() and 0xFF
        val d01 = d[y1 * m.w + x0].toInt() and 0xFF
        val d11 = d[y1 * m.w + x1].toInt() and 0xFF
        val top = d00 + (d10 - d00) * tx
        val bot = d01 + (d11 - d01) * tx
        return (top + (bot - top) * ty) / 255f
    }

    private fun grainHash(x: Int, y: Int): Float {
        var a = x * 0.1031f
        var b = y * 0.1031f
        var c = x * 0.1031f
        a -= floor(a)
        b -= floor(b)
        c -= floor(c)
        val dd = a * (b + 33.33f) + b * (c + 33.33f) + c * (a + 33.33f)
        a += dd
        b += dd
        c += dd
        val r = (a + b) * c
        return r - floor(r)
    }

    /**
     * Applies the full Lightroom develop pass to `src`, returning a new ARGB_8888 Bitmap (never recycles `src` unless mutateInPlace=true).
     */
    fun applyToBitmap(
        src: Bitmap,
        adj: Map<String, Int>,
        cachedMap: LumaMap? = null,
        mutateInPlace: Boolean = false
    ): Bitmap {
        val p = Params(adj)
        if (!p.isActive()) {
            return if (mutateInPlace) src else src.copy(Bitmap.Config.ARGB_8888, true) ?: src
        }
        val w = src.width
        val h = src.height
        val out = if (mutateInPlace && src.isMutable && src.config == Bitmap.Config.ARGB_8888) src
        else {
            val c = src.copy(Bitmap.Config.ARGB_8888, true) ?: return src
            if (mutateInPlace && c !== src) try { src.recycle() } catch (_: Exception) { }
            c
        }

        val tR = FloatArray(256)
        val tG = FloatArray(256)
        val tB = FloatArray(256)
        for (i in 0..255) {
            val rv = if (p.hasWb) wbVal(i, p.wbR) else i.toFloat()
            val gv = if (p.hasWb) wbVal(i, p.wbG) else i.toFloat()
            val bv = if (p.hasWb) wbVal(i, p.wbB) else i.toFloat()
            tR[i] = toneCurve(rv / 255f, p)
            tG[i] = toneCurve(gv / 255f, p)
            tB[i] = toneCurve(bv / 255f, p)
        }

        val map = if (p.needMap) (cachedMap ?: buildLumaMap(out)) else null
        val useMap = map != null
        val cla = p.cla
        val dhz = p.dhz
        val mixOn = p.mixOn
        val sf = p.sf
        val vib = p.vib
        val wo = p.wo
        val vig = p.vig
        val grn = p.grn
        val gs = max(1, (max(w, h) / 1800f).roundToInt())
        val grnAmt = grn * 0.18f

        val vx = if (vig != 0f) FloatArray(w) { x ->
            val dx = ((x + 0.5f) / w - 0.5f) * 2f
            dx * dx
        } else null

        val px = IntArray(w * h)
        out.getPixels(px, 0, w, 0, 0, w, h)
        val rgb = FloatArray(3)
        val invW = 1f / w
        val invH = 1f / h

        for (y in 0 until h) {
            val vv = (y + 0.5f) * invH
            val dyv = (vv - 0.5f) * 2f
            val dy2 = dyv * dyv
            val rowOff = y * w
            val cy = if (grn > 0f) y / gs else 0

            for (x in 0 until w) {
                val idx = rowOff + x
                val pix = px[idx]
                val rIn = (pix ushr 16) and 0xFF
                val gIn = (pix ushr 8) and 0xFF
                val bIn = pix and 0xFF

                var c0 = tR[rIn]
                var c1 = tG[gIn]
                var c2 = tB[bIn]

                if (useMap) {
                    val bm = sampleMap(map!!, (x + 0.5f) * invW, vv)
                    if (cla != 0f) {
                        val lIn = (0.299f * rIn + 0.587f * gIn + 0.114f * bIn) / 255f
                        val lt = 0.299f * c0 + 0.587f * c1 + 0.114f * c2
                        val dc = cla * 0.8f * (lIn - bm) * min(1f, 4f * lt * (1f - lt))
                        c0 += dc; c1 += dc; c2 += dc
                    }
                    if (dhz > 0f) {
                        val k = dhz * 0.3f * bm
                        val ik = 1f / (1f - k).coerceAtLeast(0.05f)
                        val sf2 = 1f + 0.3f * dhz
                        c0 = (c0 - k) * ik; c1 = (c1 - k) * ik; c2 = (c2 - k) * ik
                        val yl = 0.299f * c0 + 0.587f * c1 + 0.114f * c2
                        c0 = yl + (c0 - yl) * sf2; c1 = yl + (c1 - yl) * sf2; c2 = yl + (c2 - yl) * sf2
                    } else if (dhz < 0f) {
                        val fog = 0.72f + 0.25f * bm
                        val fa = -dhz * 0.35f
                        c0 += (fog - c0) * fa; c1 += (fog - c1) * fa; c2 += (fog - c2) * fa
                    }
                    c0 = clamp01(c0); c1 = clamp01(c1); c2 = clamp01(c2)
                }

                if (mixOn) {
                    rgb[0] = c0; rgb[1] = c1; rgb[2] = c2
                    applyMixer(rgb, p)
                    c0 = rgb[0]; c1 = rgb[1]; c2 = rgb[2]
                }

                if (sf != 1f) {
                    val yl = 0.299f * c0 + 0.587f * c1 + 0.114f * c2
                    c0 = yl + (c0 - yl) * sf; c1 = yl + (c1 - yl) * sf; c2 = yl + (c2 - yl) * sf
                }

                if (vib != 0f) {
                    val mx = max(c0, max(c1, c2))
                    val mn = min(c0, min(c1, c2))
                    val st = if (mx > 0f) (mx - mn) / mx else 0f
                    val f = if (vib > 0f) 1f + vib * (1f - min(st, 1f)) else 1f + vib
                    val yl = 0.299f * c0 + 0.587f * c1 + 0.114f * c2
                    c0 = yl + (c0 - yl) * f; c1 = yl + (c1 - yl) * f; c2 = yl + (c2 - yl) * f
                }

                if (wo != 0f) {
                    c0 += wo
                    c2 -= wo
                }

                if (vig != 0f) {
                    val m = smooth(0.30f, 1.0f, sqrt(vx!![x] + dy2) / 1.41421356f)
                    val vm = vig * 0.75f * m
                    c0 = clamp01(c0); c1 = clamp01(c1); c2 = clamp01(c2)
                    if (vig < 0f) {
                        val k = 1f + vm
                        c0 *= k; c1 *= k; c2 *= k
                    } else {
                        c0 += (1f - c0) * vm; c1 += (1f - c1) * vm; c2 += (1f - c2) * vm
                    }
                }

                if (grn > 0f) {
                    c0 = clamp01(c0); c1 = clamp01(c1); c2 = clamp01(c2)
                    val luma = 0.299f * c0 + 0.587f * c1 + 0.114f * c2
                    val nz = (grainHash(x / gs, cy) - 0.5f) * grnAmt * (0.35f + 2.6f * luma * (1f - luma))
                    c0 += nz; c1 += nz; c2 += nz
                }

                val rOut = (clamp01(c0) * 255f + 0.5f).toInt().coerceIn(0, 255)
                val gOut = (clamp01(c1) * 255f + 0.5f).toInt().coerceIn(0, 255)
                val bOut = (clamp01(c2) * 255f + 0.5f).toInt().coerceIn(0, 255)
                px[idx] = (pix and -0x1000000) or (rOut shl 16) or (gOut shl 8) or bOut
            }
        }
        out.setPixels(px, 0, w, 0, 0, w, h)
        return out
    }

    /**
     * One-tap Auto Fix matching Photographer Desk's deskEdAutoValues().
     */
    fun autoFix(src: Bitmap): Map<String, Int> {
        val sw = min(240, src.width).coerceAtLeast(2)
        val sh = max(2, (src.height * sw.toFloat() / max(1, src.width)).roundToInt())
        val small = Bitmap.createScaledBitmap(src, sw, sh, true)
        val px = IntArray(sw * sh)
        small.getPixels(px, 0, sw, 0, 0, sw, sh)
        if (small !== src) try { small.recycle() } catch (_: Exception) { }

        val n = px.size
        val lumas = FloatArray(n)
        var sumR = 0.0
        var sumG = 0.0
        var sumB = 0.0
        var nm = 0
        for (i in 0 until n) {
            val c = px[i]
            val r = (c ushr 16) and 0xFF
            val g = (c ushr 8) and 0xFF
            val b = c and 0xFF
            val l = (0.299f * r + 0.587f * g + 0.114f * b) / 255f
            lumas[i] = l
            val mx = max(r, max(g, b))
            val mn = min(r, min(g, b))
            if (l > 0.2f && l < 0.85f && mx > 0 && (mx - mn).toFloat() / mx < 0.35f) {
                sumR += r; sumG += g; sumB += b; nm++
            }
        }
        lumas.sort()
        fun q(p: Float): Float = lumas[(p * (n - 1)).roundToInt().coerceIn(0, n - 1)]

        val med = q(0.5f)
        var best = 0
        var bestErr = 9f
        var bv = -60
        while (bv <= 60) {
            val p0 = Params(mapOf("b" to bv))
            val err = abs(toneCurve(med, p0) - 0.46f)
            if (err < bestErr) {
                bestErr = err
                best = bv
            }
            bv += 2
        }

        val pBest = Params(mapOf("b" to best))
        fun tBest(v: Float) = toneCurve(v, pBest)
        val out = LinkedHashMap<String, Int>()
        if (best != 0) out["b"] = best

        var clipHi = 0
        for (i in n - 1 downTo 0) {
            if (lumas[i] > 0.94f) clipHi++ else break
        }
        val clipFrac = clipHi.toFloat() / max(1, n)
        if (clipFrac > 0.01f || tBest(q(0.98f)) > 0.97f) {
            val hi = -min(70f, 20f + clipFrac * 900f).roundToInt()
            if (hi != 0) out["hi"] = hi
        }
        val p25 = tBest(q(0.25f))
        if (p25 < 0.2f) {
            val shVal = min(60f, (0.2f - p25) * 300f).roundToInt()
            if (shVal != 0) out["sh"] = shVal
        }
        val p995 = tBest(q(0.995f))
        if (p995 < 0.93f) {
            val whVal = ((0.96f - p995) * 250f).roundToInt().coerceIn(-40, 60)
            if (whVal != 0) out["wh"] = whVal
        }
        val p005 = tBest(q(0.005f))
        val bkVal = ((0.03f - p005) * 400f).roundToInt().coerceIn(-40, 30)
        if (bkVal != 0) out["bk"] = bkVal

        if (tBest(q(0.95f)) - tBest(q(0.05f)) < 0.55f) out["c"] = 10

        if (nm > 50) {
            val qb = sumB / max(1.0, sumR)
            val tmp = (qb - 1.0) / (0.28 * (qb + 1.0)) * 100.0 * 0.6
            val m = ((sumR + sumB) * 0.5) / max(1.0, sumG)
            val tnt = (1.0 - m) / 0.30 * 100.0 * 0.5
            if (abs(tmp) > 3.0) out["tmp"] = tmp.roundToInt().coerceIn(-40, 40)
            if (abs(tnt) > 3.0) out["tnt"] = tnt.roundToInt().coerceIn(-30, 30)
        }
        out["vib"] = 12
        return out
    }

    /** Computes a fast 64-bin RGB + Luminance histogram for the live HUD overlay. */
    fun computeHistogram(bmp: Bitmap): RgbHistogram {
        val bins = 64
        val rH = IntArray(bins)
        val gH = IntArray(bins)
        val bH = IntArray(bins)
        val yH = IntArray(bins)
        val w = bmp.width
        val h = bmp.height
        val step = max(1, (max(w, h) / 140))
        val rowPx = IntArray(w)
        var total = 0
        var darkClip = 0
        var brightClip = 0
        var y = 0
        while (y < h) {
            bmp.getPixels(rowPx, 0, w, 0, y, w, 1)
            var x = 0
            while (x < w) {
                val c = rowPx[x]
                val r = (c ushr 16) and 0xFF
                val g = (c ushr 8) and 0xFF
                val b = c and 0xFF
                val luma = (77 * r + 150 * g + 29 * b) ushr 8
                rH[r ushr 2]++
                gH[g ushr 2]++
                bH[b ushr 2]++
                yH[luma ushr 2]++
                if (luma <= 3) darkClip++
                if (luma >= 252) brightClip++
                total++
                x += step
            }
            y += step
        }
        // Ignore extreme edge spikes when normalizing height so midtones stay readable
        var mx = 1
        for (i in 2 until bins - 2) {
            if (rH[i] > mx) mx = rH[i]
            if (gH[i] > mx) mx = gH[i]
            if (bH[i] > mx) mx = bH[i]
            if (yH[i] > mx) mx = yH[i]
        }
        val thresh = max(1, (total * 0.025f).toInt())
        return RgbHistogram(rH, gH, bH, yH, mx, darkClip > thresh, brightClip > thresh)
    }
}

/**
 * Compact live RGB Histogram HUD overlay (Lightroom-style) for the pinned photo canvas.
 */
class RgbHistogramView(context: Context) : View(context) {
    private val density = context.resources.displayMetrics.density
    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(190, 14, 14, 20) }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(90, 255, 255, 255)
        style = Paint.Style.STROKE
        strokeWidth = 1f * density
    }
    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(38, 255, 255, 255)
        strokeWidth = 1f * density
    }
    private val rFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(120, 239, 68, 68) }
    private val gFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(115, 34, 197, 94) }
    private val bFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(125, 59, 130, 246) }
    private val yStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(215, 245, 245, 250)
        style = Paint.Style.STROKE
        strokeWidth = 1.25f * density
    }
    private val clipPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#F59E0B") }
    private val path = Path()
    private val rect = RectF()

    var histogram: RovingDevelopEngine.RgbHistogram? = null
        set(value) { field = value; invalidate() }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w < 10f || h < 10f) return
        val rad = 9f * density
        rect.set(0.5f, 0.5f, w - 0.5f, h - 0.5f)
        canvas.drawRoundRect(rect, rad, rad, bgPaint)
        canvas.drawRoundRect(rect, rad, rad, borderPaint)

        val padX = 5f * density
        val padY = 5f * density
        val plotW = (w - padX * 2f).coerceAtLeast(1f)
        val plotH = (h - padY * 2f).coerceAtLeast(1f)

        // Subtle exposure quarter guides
        for (q in 1..3) {
            val gx = padX + plotW * (q / 4f)
            canvas.drawLine(gx, padY, gx, padY + plotH, gridPaint)
        }

        val hist = histogram ?: return
        val bins = hist.r.size
        val denom = hist.maxVal.coerceAtLeast(1).toFloat()

        fun drawChannel(arr: IntArray, paint: Paint, fill: Boolean) {
            path.reset()
            if (fill) path.moveTo(padX, padY + plotH)
            for (i in 0 until bins) {
                val x = padX + (i.toFloat() / (bins - 1)) * plotW
                val norm = (arr[i] / denom).coerceIn(0f, 1f)
                val y = padY + plotH * (1f - norm)
                if (!fill && i == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            if (fill) {
                path.lineTo(padX + plotW, padY + plotH)
                path.close()
            }
            canvas.drawPath(path, paint)
        }

        drawChannel(hist.b, bFill, true)
        drawChannel(hist.g, gFill, true)
        drawChannel(hist.r, rFill, true)
        drawChannel(hist.luma, yStroke, false)

        if (hist.clipDark) canvas.drawCircle(padX + 4f * density, padY + 4f * density, 2.5f * density, clipPaint)
        if (hist.clipBright) canvas.drawCircle(w - padX - 4f * density, padY + 4f * density, 2.5f * density, clipPaint)
    }
}

/**
 * Lightroom-style touch slider with bipolar center-origin fill, optional color gradient track,
 * numeric value badge, reset arrow, and double-tap-to-reset.
 */
class StudioSliderRow(
    context: Context,
    val title: String,
    val minVal: Int,
    val maxVal: Int,
    private val defaultVal: Int = 0,
    private val unitSuffix: String = "",
    private val leftColor: Int = 0,
    private val rightColor: Int = 0,
    private val accentColor: Int = Color.parseColor("#E5E7EB"),
    private val onChange: (Int, Boolean) -> Unit,
    private val onRelease: () -> Unit = {}
) : LinearLayout(context) {

    private val density = context.resources.displayMetrics.density
    private fun dp(v: Int) = (v * density).toInt()

    private val valueLabel: TextView
    private val resetLabel: TextView
    private val trackView: BipolarTrackView

    var value: Int = defaultVal
        private set

    init {
        orientation = VERTICAL
        setPadding(0, dp(3), 0, dp(5))

        val header = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        val titleView = TextView(context).apply {
            text = title
            textSize = 12f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#DFDCE8"))
            layoutParams = LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        resetLabel = TextView(context).apply {
            text = "↺"
            textSize = 13f
            setTextColor(Color.parseColor("#9B97A8"))
            setPadding(dp(8), dp(2), dp(6), dp(2))
            visibility = View.INVISIBLE
            setOnClickListener { setValue(defaultVal, notify = true); onRelease() }
        }
        valueLabel = TextView(context).apply {
            text = formatVal(defaultVal)
            textSize = 11.5f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.parseColor("#9B97A8"))
            gravity = Gravity.END
            minWidth = dp(42)
        }
        header.addView(titleView)
        header.addView(resetLabel)
        header.addView(valueLabel)
        addView(header)

        trackView = BipolarTrackView(context).apply {
            layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(32))
        }
        addView(trackView)
        updateReadout()
    }

    private fun formatVal(v: Int): String = when {
        unitSuffix.isNotEmpty() -> "$v$unitSuffix"
        minVal < 0 && v > 0 -> "+$v"
        else -> "$v"
    }

    fun setValue(v: Int, notify: Boolean = false) {
        val clamped = v.coerceIn(minVal, maxVal)
        value = clamped
        updateReadout()
        trackView.invalidate()
        if (notify) onChange(clamped, true)
    }

    private fun updateReadout() {
        val active = value != defaultVal
        valueLabel.text = formatVal(value)
        valueLabel.setTextColor(if (active) Color.WHITE else Color.parseColor("#8E899B"))
        resetLabel.visibility = if (active) View.VISIBLE else View.INVISIBLE
    }

    private inner class BipolarTrackView(ctx: Context) : View(ctx) {
        private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#2A2A38") }
        private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = accentColor }
        private val gradPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val tickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#6B677B") }
        private val thumbPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
        private val thumbStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#14141C")
            style = Paint.Style.STROKE
            strokeWidth = 2f * density
        }
        private val rect = RectF()
        private var lastGradW = -1f

        private val dblTap = GestureDetector(ctx, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDoubleTap(e: MotionEvent): Boolean {
                setValue(defaultVal, notify = true)
                onRelease()
                return true
            }
        })

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(event: MotionEvent): Boolean {
            dblTap.onTouchEvent(event)
            val pad = 12f * density
            val usable = (width - pad * 2f).coerceAtLeast(1f)
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    parent?.requestDisallowInterceptTouchEvent(true)
                    updateFromX(event.x, pad, usable)
                    return true
                }
                MotionEvent.ACTION_MOVE -> {
                    updateFromX(event.x, pad, usable)
                    return true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    parent?.requestDisallowInterceptTouchEvent(false)
                    onRelease()
                    return true
                }
            }
            return super.onTouchEvent(event)
        }

        private fun updateFromX(x: Float, pad: Float, usable: Float) {
            val frac = ((x - pad) / usable).coerceIn(0f, 1f)
            var next = (minVal + frac * (maxVal - minVal)).roundToInt()
            // Gentle magnetic snap to default zero
            if (minVal < defaultVal && maxVal > defaultVal && abs(next - defaultVal) <= 1) {
                next = defaultVal
            }
            if (next != value) {
                value = next
                updateReadout()
                invalidate()
                onChange(next, true)
            }
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val w = width.toFloat()
            val h = height.toFloat()
            if (w <= 4f || h <= 4f) return
            val pad = 12f * density
            val trackH = 4.5f * density
            val cy = h * 0.5f
            val left = pad
            val right = w - pad
            val span = (right - left).coerceAtLeast(1f)
            val range = (maxVal - minVal).coerceAtLeast(1).toFloat()

            rect.set(left, cy - trackH * 0.5f, right, cy + trackH * 0.5f)
            if (leftColor != 0 && rightColor != 0) {
                if (lastGradW != w) {
                    lastGradW = w
                    gradPaint.shader = LinearGradient(left, cy, right, cy, leftColor, rightColor, Shader.TileMode.CLAMP)
                }
                canvas.drawRoundRect(rect, trackH, trackH, gradPaint)
            } else {
                canvas.drawRoundRect(rect, trackH, trackH, bgPaint)
            }

            val valFrac = (value - minVal) / range
            val tx = left + span * valFrac
            val defFrac = (defaultVal - minVal) / range
            val cx = left + span * defFrac

            if (leftColor == 0 && rightColor == 0) {
                val fL = min(cx, tx)
                val fR = max(cx, tx)
                if (fR - fL > 1f) {
                    rect.set(fL, cy - trackH * 0.5f, fR, cy + trackH * 0.5f)
                    canvas.drawRoundRect(rect, trackH, trackH, fillPaint)
                }
            }

            // Center / default notch tick
            if (minVal < defaultVal && maxVal > defaultVal) {
                canvas.drawCircle(cx, cy, 2.5f * density, tickPaint)
            }

            val thumbR = 9f * density
            canvas.drawCircle(tx, cy, thumbR, thumbPaint)
            canvas.drawCircle(tx, cy, thumbR, thumbStroke)
        }
    }
}
