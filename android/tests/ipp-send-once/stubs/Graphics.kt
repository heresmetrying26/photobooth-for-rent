package android.graphics
class Bitmap { enum class CompressFormat { JPEG }; fun compress(f: CompressFormat, q: Int, o: java.io.OutputStream) = true; fun recycle() {} }
object BitmapFactory { fun decodeByteArray(b: ByteArray, o: Int, n: Int): Bitmap? = null }
