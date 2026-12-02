package com.photobooth4u.booth

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Hybrid Android 360 Animated Effects Engine:
 * - Layer A: Deterministic, zero-allocation native procedural renderer for all 20 `FX_MOTION`
 *   particle effects (draws into ONE reused half-res Bitmap uploaded via GLUtils.texSubImage2D).
 * - Layer B: Resolves the 20 compact H.264 `.mp4` optical/border loops in `assets/spin-fx/`
 *   (2.28 MB total) for hardware MediaCodec + GLSL screen-blend compositing.
 */
object SpinFxEngine {

    val particleFxIds: Set<String> = setOf(
        "confetti_multi", "confetti_gold", "streamers_party", "champagne_bubbles",
        "balloons_pastel", "hearts_floating", "rose_petals_red", "petals_white_drift",
        "bokeh_golden", "fairy_dust", "sparkler_fountain", "gold_dust",
        "silver_shimmer", "ribbon_swirls_gold", "galaxy_stars", "cash_rain",
        "snow_blizzard", "halloween_bats", "autumn_leaves", "diamond_prism"
    )

    fun isParticleFx(fxId: String?): Boolean = particleFxIds.contains(SpinPresetCatalog.normalizeFxId(fxId))

    fun opticalAssetPath(ctx: Context, fxId: String?): String? {
        val norm = SpinPresetCatalog.normalizeFxId(fxId)
        if (norm == "none" || norm.isEmpty() || particleFxIds.contains(norm)) return null
        val file = SpinPresetCatalog.fxItem(norm)?.file?.ifEmpty { "$norm.mp4" } ?: "$norm.mp4"
        val path = "spin-fx/$file"
        return try {
            ctx.assets.openFd(path).use { path }
        } catch (_: Exception) {
            null
        }
    }

    private fun hash(seed: Int): Float {
        var x = seed * 747796405 + 2891336453.toInt()
        x = ((x ushr ((x ushr 28) + 4)) xor x) * 277803737
        x = (x ushr 22) xor x
        return (x and 0x00FFFFFF).toFloat() / 16777216f
    }

    /** Single reusable half-resolution Bitmap + Canvas for zero-allocation per-frame export rendering. */
    class ParticleBuffer(renderW: Int, renderH: Int) {
        val width: Int
        val height: Int
        val bitmap: Bitmap
        private val canvas: Canvas

        init {
            val shortSide = min(renderW, renderH)
            val ratio = if (shortSide > 540) 540.0 / shortSide.toDouble() else 1.0
            width = max(2, ((renderW * ratio).roundToInt() / 2) * 2)
            height = max(2, ((renderH * ratio).roundToInt() / 2) * 2)
            bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            canvas = Canvas(bitmap)
        }

        fun renderFrame(fxId: String, timeSec: Double, look: SpinStudioLook): Bitmap {
            bitmap.eraseColor(Color.TRANSPARENT)
            drawParticles(canvas, width.toFloat(), height.toFloat(), fxId, timeSec, look)
            return bitmap
        }

        fun release() {
            if (!bitmap.isRecycled) bitmap.recycle()
        }
    }

    fun drawParticles(c: Canvas, W: Float, H: Float, fxId: String, timeSec: Double, look: SpinStudioLook) {
        val id = SpinPresetCatalog.normalizeFxId(fxId)
        if (id == "none" || !particleFxIds.contains(id)) return
        val opFrac = (look.fxOpacity.coerceIn(0, 100)) / 100f
        if (opFrac <= 0.01f) return

        val minDim = min(W, H)
        val speedMult = (look.fxSpeed.coerceIn(20, 300)) / 100.0
        val scaleMult = (look.fxScale.coerceIn(40, 250)) / 100f
        val wobbleAmt = (look.fxWobble.coerceIn(0, 100)) / 100f
        val t = timeSec * speedMult
        val movement = look.fxMovement.lowercase()
        val location = look.fxLocation.lowercase()

        if (id == "sparkler_fountain") {
            drawSparklerFountains(c, W, H, minDim, t, scaleMult, opFrac)
            return
        }

        val count = when (id) {
            "gold_dust", "silver_shimmer", "fairy_dust", "galaxy_stars", "snow_blizzard" -> 70
            "bokeh_golden", "balloons_pastel", "ribbon_swirls_gold" -> 26
            "champagne_bubbles", "hearts_floating", "diamond_prism" -> 44
            else -> 50
        }

        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val tmpPath = Path()
        val tmpRect = RectF()
        for (i in 0 until count) {
            val r1 = hash(i * 17 + 3)
            val r2 = hash(i * 31 + 11)
            val r3 = hash(i * 47 + 23)
            val r4 = hash(i * 61 + 41)
            val r5 = hash(i * 79 + 59)

            var px: Float
            var py: Float
            val pSpeed = 0.22 + r3 * 0.42

            when (movement) {
                "rise" -> {
                    var prog = (r2 - t * pSpeed) % 1.0
                    if (prog < 0) prog += 1.0
                    py = prog.toFloat() * (H * 1.12f) - H * 0.06f
                    px = r1 * W + sin((t * 2.1).toFloat() + r4 * 6.28f) * minDim * 0.04f * (0.3f + wobbleAmt)
                }
                "vortex" -> {
                    val baseAng = r1 * 2.0 * PI
                    val radFrac = 0.14f + r2 * 0.46f
                    val ang = (baseAng + t * (0.65 + r3 * 0.6)).toFloat()
                    val rx = W * radFrac * (1f + 0.08f * wobbleAmt * sin((t * 2.2).toFloat() + r4 * 6.28f))
                    val ry = H * radFrac * 0.85f
                    px = W * 0.5f + cos(ang) * rx
                    py = H * 0.5f + sin(ang) * ry
                }
                "burst" -> {
                    val prog = ((r2 + t * pSpeed * 0.9) % 1.0).toFloat()
                    val ang = (r1 * 2.0 * PI).toFloat()
                    val rad = prog * max(W, H) * 0.65f
                    px = W * 0.5f + cos(ang) * rad
                    py = H * 0.5f + sin(ang) * rad
                }
                "beat_pulse" -> {
                    val pulse = 1f + 0.14f * abs(sin((t * 4.4).toFloat()))
                    px = W * 0.5f + (r1 - 0.5f) * W * pulse + sin((t * 1.8).toFloat() + r4 * 6.28f) * minDim * 0.025f * wobbleAmt
                    py = H * 0.5f + (r2 - 0.5f) * H * pulse + cos((t * 1.6).toFloat() + r5 * 6.28f) * minDim * 0.025f * wobbleAmt
                }
                "drift" -> {
                    val prog = ((r1 + t * pSpeed * 0.55) % 1.0).toFloat()
                    px = prog * (W * 1.12f) - W * 0.06f
                    py = r2 * H + sin((t * 1.9).toFloat() + r4 * 6.28f) * minDim * 0.05f * (0.3f + wobbleAmt)
                }
                else -> {
                    val prog = ((r2 + t * pSpeed) % 1.0).toFloat()
                    py = prog * (H * 1.12f) - H * 0.06f
                    px = r1 * W + sin((t * 2.2).toFloat() + r4 * 6.28f) * minDim * 0.05f * (0.3f + wobbleAmt)
                }
            }

            if (location == "top" && py > H * 0.52f) continue
            if (location == "bottom" && py < H * 0.48f) continue
            if (location == "edges" && px in (W * 0.2f)..(W * 0.8f) && py in (H * 0.2f)..(H * 0.8f)) continue
            if (location == "center" && (px !in (W * 0.2f)..(W * 0.8f) || py !in (H * 0.2f)..(H * 0.8f))) continue

            val sz = minDim * (0.012f + r4 * 0.024f) * scaleMult
            val rotRad = (t * (1.2 + r5 * 2.4) + r3 * 6.28).toFloat()
            val rotDeg = (rotRad * 180f / PI.toFloat())
            val twinkle = 0.55f + 0.45f * sin((t * (3.0 + r3 * 4.0) + r1 * 12.0).toFloat())

            when (id) {
                "confetti_multi" -> {
                    val cols = intArrayOf(0xFFFF4D8D.toInt(), 0xFFFFE14D.toInt(), 0xFF00F0FF.toInt(), 0xFF7CFF6B.toInt(), 0xFFFF7A00.toInt(), 0xFFB967FF.toInt(), Color.WHITE)
                    drawConfetti(c, paint, px, py, sz * 1.15f, sz * 0.55f, rotDeg, abs(cos(rotRad * 1.7f)), cols[i % cols.size], (opFrac * 235).toInt())
                }
                "confetti_gold" -> {
                    val cols = intArrayOf(0xFFFFF2A8.toInt(), 0xFFD4AF37.toInt(), 0xFFF7D774.toInt(), 0xFFC5A059.toInt(), Color.WHITE)
                    drawConfetti(c, paint, px, py, sz * 1.1f, sz * 0.6f, rotDeg, abs(cos(rotRad * 1.5f)), cols[i % cols.size], (opFrac * 235).toInt())
                }
                "streamers_party" -> {
                    val cols = intArrayOf(0xFFFF4D8D.toInt(), 0xFFFFE14D.toInt(), 0xFF00F0FF.toInt(), 0xFF7CFF6B.toInt(), 0xFFFF7A00.toInt())
                    drawStreamer(c, paint, tmpPath, px, py, sz * 2.6f, rotDeg * 0.5f, (t * 4.0).toFloat() + r4 * 6f, cols[i % cols.size], (opFrac * 230).toInt())
                }
                "rose_petals_red" -> {
                    val cols = intArrayOf(0xFFD81B60.toInt(), 0xFFB71C1C.toInt(), 0xFFE53935.toInt(), 0xFFC62828.toInt(), 0xFFF06292.toInt())
                    drawPetal(c, paint, tmpPath, px, py, sz * 1.1f, rotDeg * 0.6f, cols[i % cols.size], (opFrac * 230).toInt())
                }
                "petals_white_drift" -> {
                    val cols = intArrayOf(Color.WHITE, 0xFFFFF5F7.toInt(), 0xFFFFEAF0.toInt(), 0xFFF8E8EE.toInt())
                    drawPetal(c, paint, tmpPath, px, py, sz * 1.05f, rotDeg * 0.55f, cols[i % cols.size], (opFrac * 224).toInt())
                }
                "autumn_leaves" -> {
                    val cols = intArrayOf(0xFFD84315.toInt(), 0xFFEF6C00.toInt(), 0xFFF9A825.toInt(), 0xFFB71C1C.toInt(), 0xFFE65100.toInt())
                    drawPetal(c, paint, tmpPath, px, py, sz * 1.25f, rotDeg * 0.65f, cols[i % cols.size], (opFrac * 235).toInt())
                }
                "hearts_floating" -> {
                    val cols = intArrayOf(0xFFFF4D8D.toInt(), 0xFFFF85A2.toInt(), 0xFFE91E63.toInt(), 0xFFFFB3C7.toInt(), 0xFFFF1744.toInt())
                    drawHeart(c, paint, tmpPath, px, py, sz * 1.1f, sin(rotRad) * 14f, cols[i % cols.size], (opFrac * 212).toInt())
                }
                "balloons_pastel" -> {
                    val cols = intArrayOf(0xFFFFB3C7.toInt(), 0xFFA8D4F0.toInt(), 0xFFFFE9A8.toInt(), 0xFFC8F2D1.toInt(), 0xFFE0C3FC.toInt())
                    drawBalloon(c, paint, tmpPath, tmpRect, px, py, sz * 2.2f, cols[i % cols.size], opFrac)
                }
                "champagne_bubbles" -> {
                    drawBubble(c, paint, px, py, sz * 0.68f, if (i % 3 == 0) 0xFFFFF2A8.toInt() else Color.WHITE, opFrac * 0.62f * twinkle)
                }
                "bokeh_golden" -> {
                    drawGlowDisc(c, paint, px, py, sz * 2.4f, if (i % 2 == 0) 0xFFFFD97D.toInt() else 0xFFFFF2C2.toInt(), opFrac * 0.36f * twinkle)
                }
                "gold_dust", "fairy_dust" -> {
                    drawSparkle(c, paint, px, py, sz * 0.52f, if (i % 3 == 0) Color.WHITE else 0xFFFFF2A8.toInt(), 0xFFD4AF37.toInt(), opFrac * twinkle, i % 4 == 0)
                }
                "silver_shimmer" -> {
                    drawSparkle(c, paint, px, py, sz * 0.48f, Color.WHITE, 0xFFB8D4F5.toInt(), opFrac * twinkle, i % 3 == 0)
                }
                "galaxy_stars" -> {
                    val cols = intArrayOf(Color.WHITE, 0xFFC6D8FF.toInt(), 0xFFFFE4B5.toInt(), 0xFFD7B8FF.toInt())
                    drawSparkle(c, paint, px, py, sz * 0.56f, cols[i % cols.size], 0xFF8EA8FF.toInt(), opFrac * twinkle, i % 3 == 0)
                }
                "snow_blizzard" -> {
                    drawGlowDisc(c, paint, px, py, sz * 0.52f, Color.WHITE, opFrac * (0.45f + 0.45f * r3))
                }
                "ribbon_swirls_gold" -> {
                    drawStreamer(c, paint, tmpPath, px, py, sz * 3.4f, rotDeg * 0.4f, (t * 3.0).toFloat() + r2 * 6f, if (i % 2 == 0) 0xFFFFF2A8.toInt() else 0xFFD4AF37.toInt(), (opFrac * 230).toInt())
                }
                "cash_rain" -> {
                    drawCashBill(c, paint, px, py, sz * 2.1f, sz * 1.0f, rotDeg * 0.7f, (opFrac * 235).toInt())
                }
                "halloween_bats" -> {
                    drawBat(c, paint, tmpPath, px, py, sz * 1.3f, sin((t * 9.0).toFloat() + r1 * 12f), (opFrac * 230).toInt())
                }
                "diamond_prism" -> {
                    drawDiamond(c, paint, tmpPath, px, py, sz * 0.9f, rotDeg * 0.45f, opFrac * 0.78f * twinkle)
                }
            }
        }
    }

    private fun drawSparklerFountains(c: Canvas, W: Float, H: Float, minDim: Float, t: Double, scaleMult: Float, opFrac: Float) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val emitters = arrayOf(W * 0.14f to H * 0.97f, W * 0.86f to H * 0.97f)
        emitters.forEachIndexed { eIdx, (ex, ey) ->
            drawGlowDisc(c, paint, ex, ey, minDim * 0.14f * scaleMult, 0xFFFFD26B.toInt(), opFrac * 0.55f)
            paint.style = Paint.Style.STROKE
            paint.strokeCap = Paint.Cap.ROUND
            paint.shader = null
            for (s in 0 until 40) {
                val seed = eIdx * 500 + s * 29 + 7
                val life = 0.65 + hash(seed) * 0.85
                val age = (t + hash(seed + 1) * life) % life
                val p = (age / life).toFloat()
                val spread = (hash(seed + 2) - 0.5f) * 0.62f + if (eIdx == 0) 0.12f else -0.12f
                val spd = (0.36f + hash(seed + 3) * 0.38f) * H
                val vx = sin(spread) * spd * 0.45f
                val vy = -cos(spread) * spd
                val grav = H * 0.52f
                val ac = age.toFloat()
                val x = ex + vx * ac
                val y = ey + vy * ac + 0.5f * grav * ac * ac
                val prev = max(0f, ac - 0.045f)
                val px = ex + vx * prev
                val py = ey + vy * prev + 0.5f * grav * prev * prev
                val a = ((1f - p) * opFrac * 255f).toInt().coerceIn(0, 255)
                paint.color = if (s % 3 == 0) Color.argb(a, 255, 255, 255) else Color.argb(a, 255, 224, 130)
                paint.strokeWidth = max(1.4f, minDim * 0.004f * scaleMult * (1f - p * 0.5f))
                c.drawLine(px, py, x, y, paint)
            }
        }
    }

    private fun drawConfetti(c: Canvas, p: Paint, x: Float, y: Float, w: Float, h: Float, rotDeg: Float, flip: Float, col: Int, alpha: Int) {
        c.save(); c.translate(x, y); c.rotate(rotDeg); c.scale(1f, max(0.22f, flip))
        p.style = Paint.Style.FILL; p.shader = null; p.color = col; p.alpha = alpha
        c.drawRect(-w * 0.5f, -h * 0.5f, w * 0.5f, h * 0.5f, p); c.restore()
    }

    private fun drawStreamer(c: Canvas, p: Paint, path: Path, x: Float, y: Float, len: Float, rotDeg: Float, phase: Float, col: Int, alpha: Int) {
        c.save(); c.translate(x, y); c.rotate(rotDeg)
        p.style = Paint.Style.STROKE; p.shader = null; p.color = col; p.alpha = alpha
        p.strokeWidth = max(2f, len * 0.09f); p.strokeCap = Paint.Cap.ROUND
        path.reset()
        path.moveTo(0f, -len * 0.5f)
        path.cubicTo(sin(phase) * len * 0.35f, -len * 0.15f, -sin(phase) * len * 0.35f, len * 0.15f, 0f, len * 0.5f)
        c.drawPath(path, p); c.restore()
    }

    private fun drawPetal(c: Canvas, p: Paint, path: Path, x: Float, y: Float, sz: Float, rotDeg: Float, col: Int, alpha: Int) {
        c.save(); c.translate(x, y); c.rotate(rotDeg)
        p.style = Paint.Style.FILL; p.shader = null; p.color = col; p.alpha = alpha
        path.reset()
        path.moveTo(0f, -sz * 0.65f)
        path.quadTo(sz * 0.62f, 0f, 0f, sz * 0.65f)
        path.quadTo(-sz * 0.52f, sz * 0.1f, 0f, -sz * 0.65f)
        c.drawPath(path, p); c.restore()
    }

    private fun drawHeart(c: Canvas, p: Paint, path: Path, x: Float, y: Float, sz: Float, rotDeg: Float, col: Int, alpha: Int) {
        c.save(); c.translate(x, y); c.rotate(rotDeg)
        val s = sz * 0.55f
        p.style = Paint.Style.FILL; p.shader = null; p.color = col; p.alpha = alpha
        path.reset()
        path.moveTo(0f, s * 0.85f)
        path.cubicTo(-s * 0.9f, s * 0.35f, -s, -s * 0.1f, -s * 0.5f, -s * 0.65f)
        path.cubicTo(-s * 0.15f, -s * 0.9f, 0f, -s * 0.5f, 0f, -s * 0.3f)
        path.cubicTo(0f, -s * 0.5f, s * 0.15f, -s * 0.9f, s * 0.5f, -s * 0.65f)
        path.cubicTo(s, -s * 0.1f, s * 0.9f, s * 0.35f, 0f, s * 0.85f)
        c.drawPath(path, p); c.restore()
    }

    private fun drawBalloon(c: Canvas, p: Paint, path: Path, rect: RectF, x: Float, y: Float, sz: Float, col: Int, opFrac: Float) {
        c.save(); c.translate(x, y)
        val rx = sz * 0.42f; val ry = sz * 0.52f
        p.style = Paint.Style.FILL; p.shader = null; p.color = col; p.alpha = (opFrac * 200).toInt()
        rect.set(-rx, -ry, rx, ry)
        c.drawOval(rect, p)
        p.color = Color.WHITE; p.alpha = (opFrac * 110).toInt()
        rect.set(-rx * 0.55f, -ry * 0.62f, -rx * 0.1f, -ry * 0.24f)
        c.drawOval(rect, p)
        p.style = Paint.Style.STROKE; p.strokeWidth = 1.4f; p.alpha = (opFrac * 140).toInt()
        path.reset(); path.moveTo(0f, ry); path.quadTo(-rx * 0.25f, ry + sz * 0.35f, rx * 0.25f, ry + sz * 0.75f)
        c.drawPath(path, p)
        c.restore()
    }

    private fun drawBubble(c: Canvas, p: Paint, x: Float, y: Float, r: Float, col: Int, alphaFrac: Float) {
        val a = (alphaFrac * 255).toInt().coerceIn(0, 255)
        p.shader = null; p.color = col
        p.style = Paint.Style.FILL; p.alpha = (a * 0.22f).toInt(); c.drawCircle(x, y, r, p)
        p.style = Paint.Style.STROKE; p.strokeWidth = max(1.2f, r * 0.14f); p.alpha = a; c.drawCircle(x, y, r, p)
        p.style = Paint.Style.FILL; p.color = Color.WHITE; p.alpha = (a * 0.9f).toInt(); c.drawCircle(x - r * 0.3f, y - r * 0.3f, r * 0.18f, p)
    }

    private fun drawGlowDisc(c: Canvas, p: Paint, x: Float, y: Float, r: Float, col: Int, alphaFrac: Float) {
        if (r <= 0.5f) return
        val a = (alphaFrac * 255).toInt().coerceIn(0, 255)
        val c0 = Color.argb(a, Color.red(col), Color.green(col), Color.blue(col))
        val c1 = Color.argb(0, Color.red(col), Color.green(col), Color.blue(col))
        p.style = Paint.Style.FILL; p.alpha = 255
        p.shader = RadialGradient(x, y, r, c0, c1, Shader.TileMode.CLAMP)
        c.drawCircle(x, y, r, p)
        p.shader = null
    }

    private fun drawSparkle(c: Canvas, p: Paint, x: Float, y: Float, r: Float, col: Int, glowCol: Int, alphaFrac: Float, star: Boolean) {
        drawGlowDisc(c, p, x, y, r * 2.2f, glowCol, alphaFrac * 0.5f)
        val a = (alphaFrac * 255).toInt().coerceIn(0, 255)
        p.shader = null; p.style = Paint.Style.FILL; p.color = col; p.alpha = a
        c.drawCircle(x, y, r * 0.55f, p)
        if (star) {
            p.style = Paint.Style.STROKE; p.strokeWidth = max(1f, r * 0.22f); p.alpha = (a * 0.85f).toInt()
            c.drawLine(x - r * 1.8f, y, x + r * 1.8f, y, p)
            c.drawLine(x, y - r * 1.8f, x, y + r * 1.8f, p)
        }
    }

    private fun drawCashBill(c: Canvas, p: Paint, x: Float, y: Float, w: Float, h: Float, rotDeg: Float, alpha: Int) {
        c.save(); c.translate(x, y); c.rotate(rotDeg)
        p.shader = null; p.style = Paint.Style.FILL; p.color = 0xFF4CAF50.toInt(); p.alpha = alpha
        c.drawRect(-w * 0.5f, -h * 0.5f, w * 0.5f, h * 0.5f, p)
        p.style = Paint.Style.STROKE; p.strokeWidth = max(1.2f, h * 0.1f); p.color = 0xFF1B5E20.toInt(); p.alpha = alpha
        c.drawRect(-w * 0.43f, -h * 0.38f, w * 0.43f, h * 0.38f, p)
        p.style = Paint.Style.FILL; p.color = 0xFFE8F5E9.toInt(); p.alpha = (alpha * 0.85f).toInt()
        c.drawCircle(0f, 0f, h * 0.28f, p); c.restore()
    }

    private fun drawBat(c: Canvas, p: Paint, path: Path, x: Float, y: Float, sz: Float, flap: Float, alpha: Int) {
        c.save(); c.translate(x, y)
        val wy = flap * sz * 0.28f
        p.shader = null; p.style = Paint.Style.FILL; p.color = 0xFF140D1E.toInt(); p.alpha = alpha
        path.reset()
        path.moveTo(0f, -sz * 0.15f)
        path.quadTo(-sz * 0.5f, -sz * 0.5f + wy, -sz, wy)
        path.quadTo(-sz * 0.6f, sz * 0.2f, -sz * 0.35f, sz * 0.25f)
        path.lineTo(0f, sz * 0.35f)
        path.lineTo(sz * 0.35f, sz * 0.25f)
        path.quadTo(sz * 0.6f, sz * 0.2f, sz, wy)
        path.quadTo(sz * 0.5f, -sz * 0.5f + wy, 0f, -sz * 0.15f)
        c.drawPath(path, p); c.restore()
    }

    private fun drawDiamond(c: Canvas, p: Paint, path: Path, x: Float, y: Float, sz: Float, rotDeg: Float, alphaFrac: Float) {
        c.save(); c.translate(x, y); c.rotate(rotDeg)
        path.reset()
        path.moveTo(0f, -sz); path.lineTo(sz * 0.72f, 0f); path.lineTo(0f, sz); path.lineTo(-sz * 0.72f, 0f); path.close()
        val a = (alphaFrac * 255).toInt().coerceIn(0, 255)
        p.shader = null; p.style = Paint.Style.FILL; p.color = 0xFFE0F7FA.toInt(); p.alpha = (a * 0.65f).toInt()
        c.drawPath(path, p)
        p.style = Paint.Style.STROKE; p.strokeWidth = 1.3f; p.color = Color.WHITE; p.alpha = a
        c.drawPath(path, p); c.restore()
    }
}

/** Lightweight 24 fps live particle viewfinder overlay (auto-pauses during record, render, or heat). */
class SpinLiveFxPreviewView(ctx: Context) : View(ctx) {
    private val handler = Handler(Looper.getMainLooper())
    private var running = false
    private var startMs = SystemClock.uptimeMillis()
    private var look = SpinStudioLook()
    private var pausedForPerf = false

    private val tick = object : Runnable {
        override fun run() {
            if (!running || visibility != VISIBLE || pausedForPerf) {
                running = false
                return
            }
            invalidate()
            handler.postDelayed(this, 42L) // ~24 fps
        }
    }

    fun update(nextLook: SpinStudioLook, pausePerf: Boolean) {
        look = nextLook
        pausedForPerf = pausePerf
        val shouldRun = visibility == VISIBLE && !pausePerf && SpinFxEngine.isParticleFx(look.fx) && look.fxOpacity > 0
        if (shouldRun && !running) {
            running = true
            startMs = SystemClock.uptimeMillis()
            handler.post(tick)
        } else if (!shouldRun) {
            stop()
            invalidate()
        }
    }

    fun stop() {
        running = false
        handler.removeCallbacks(tick)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (visibility != VISIBLE || pausedForPerf || !SpinFxEngine.isParticleFx(look.fx) || look.fxOpacity <= 0) return
        val sec = (SystemClock.uptimeMillis() - startMs) / 1000.0
        SpinFxEngine.drawParticles(canvas, width.toFloat(), height.toFloat(), look.fx, sec, look)
    }

    override fun onDetachedFromWindow() {
        stop()
        super.onDetachedFromWindow()
    }
}
