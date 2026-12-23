package android.graphics
object ImageFormat{const val NV21=17}
class Rect(val left:Int,val top:Int,val right:Int,val bottom:Int){fun width()=right-left;fun height()=bottom-top}
class YuvImage(val d:ByteArray,f:Int,val w:Int,val h:Int,s:IntArray?){fun compressToJpeg(r:Rect,q:Int,o:java.io.OutputStream):Boolean{Thread.sleep(12);o.write(d,0,2000);return true}}
