// Minimal stand-ins for the Android classes EpsonL3210RasterJob.kt imports, so the real engine compiles and runs on a laptop JVM.
// Only the no-rescale path (source already the size of the print area) is exercised, so Canvas / Matrix just record nothing.
package android.graphics

class Bitmap(val width: Int, val height: Int, private val px: IntArray = IntArray(width * height)) {
    enum class Config { ARGB_8888 }
    companion object {
        fun createBitmap(w: Int, h: Int, c: Config): Bitmap = Bitmap(w, h)
    }
    fun getPixels(pixels: IntArray, offset: Int, stride: Int, x: Int, y: Int, w: Int, h: Int) {
        for (r in 0 until h) System.arraycopy(px, (y + r) * width + x, pixels, offset + r * stride, w)
    }
    fun eraseColor(c: Int) { java.util.Arrays.fill(px, c) }
    fun recycle() {}
}
class Canvas(val bmp: Bitmap) { fun drawBitmap(src: Bitmap, m: Matrix, p: Paint) { throw UnsupportedOperationException("scaling path not used in this run") } }
class Matrix {
    fun reset() {}
    fun postRotate(d: Float) {}
    fun postTranslate(x: Float, y: Float) {}
    fun postScale(x: Float, y: Float) {}
}
class Paint(val flags: Int = 0) {
    companion object { const val FILTER_BITMAP_FLAG = 2; const val ANTI_ALIAS_FLAG = 1 }
    var colorFilter: Any? = null
}
class RectF
