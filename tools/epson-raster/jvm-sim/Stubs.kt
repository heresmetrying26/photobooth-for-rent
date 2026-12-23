// Minimal stand-ins for the Android classes EpsonL3210RasterJob.kt imports, so the real engine compiles and runs on a laptop JVM.
// Canvas / Matrix do a real (nearest pixel) affine draw, so PlacementTest.kt can check how a page is turned, scaled and placed.
package android.graphics

class Bitmap(val width: Int, val height: Int, private val px: IntArray = IntArray(width * height)) {
    enum class Config { ARGB_8888 }
    fun getPixels(pixels: IntArray, offset: Int, stride: Int, x: Int, y: Int, w: Int, h: Int) {
        for (r in 0 until h) System.arraycopy(px, (y + r) * width + x, pixels, offset + r * stride, w)
        onRead?.invoke(this, pixels)
    }
    fun eraseColor(c: Int) { java.util.Arrays.fill(px, c) }
    fun get(x: Int, y: Int): Int = px[y * width + x]
    fun set(x: Int, y: Int, c: Int) { px[y * width + x] = c }
    companion object Hooks {
        fun createBitmap(w: Int, h: Int, c: Config): Bitmap = Bitmap(w, h)
        var onRead: ((Bitmap, IntArray) -> Unit)? = null   // lets a test see each raster row the engine reads
    }
    fun recycle() {}
}
class Canvas(val bmp: Bitmap) {
    fun drawBitmap(src: Bitmap, m: Matrix, p: Paint) {
        val det = m.a * m.d - m.b * m.c
        for (y in 0 until bmp.height) for (x in 0 until bmp.width) {
            val px = x + 0.5f - m.tx
            val py = y + 0.5f - m.ty
            val sx = (m.d * px - m.b * py) / det
            val sy = (-m.c * px + m.a * py) / det
            if (sx >= 0f && sy >= 0f && sx < src.width && sy < src.height) bmp.set(x, y, src.get(sx.toInt(), sy.toInt()))
        }
    }
}
/** x' = a x + b y + tx, y' = c x + d y + ty, with Android's "post" order (each call is applied after what is already there). */
class Matrix {
    var a = 1f; var b = 0f; var tx = 0f
    var c = 0f; var d = 1f; var ty = 0f
    fun reset() { a = 1f; b = 0f; tx = 0f; c = 0f; d = 1f; ty = 0f }
    private fun post(pa: Float, pb: Float, ptx: Float, pc: Float, pd: Float, pty: Float) {
        val na = pa * a + pb * c; val nb = pa * b + pb * d; val ntx = pa * tx + pb * ty + ptx
        val nc = pc * a + pd * c; val nd = pc * b + pd * d; val nty = pc * tx + pd * ty + pty
        a = na; b = nb; tx = ntx; c = nc; d = nd; ty = nty
    }
    fun postRotate(deg: Float) {
        val r = Math.toRadians(deg.toDouble())
        val cs = Math.cos(r).toFloat(); val sn = Math.sin(r).toFloat()
        post(cs, -sn, 0f, sn, cs, 0f)
    }
    fun postTranslate(x: Float, y: Float) = post(1f, 0f, x, 0f, 1f, y)
    fun postScale(x: Float, y: Float) = post(x, 0f, 0f, 0f, y, 0f)
}
class Paint(val flags: Int = 0) {
    companion object { const val FILTER_BITMAP_FLAG = 2; const val ANTI_ALIAS_FLAG = 1 }
    var colorFilter: Any? = null
}
class RectF
