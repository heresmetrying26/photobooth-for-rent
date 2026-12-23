package android.content
import java.io.File
open class Context { fun getSystemService(s:String):Any?=null; val applicationContext get()=this; val filesDir=File("/tmp/simfiles").apply{mkdirs()}; val cacheDir=filesDir
 companion object{const val USB_SERVICE="u";const val CONNECTIVITY_SERVICE="c"} }
