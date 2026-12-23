// The two Android classes SpinOnline.kt uses, for a computer without Android.
package android.content

import java.io.File
import java.util.Properties

interface SharedPreferences {
    interface Editor { fun putBoolean(k: String, v: Boolean): Editor; fun putString(k: String, v: String?): Editor; fun apply() }
    fun getBoolean(k: String, d: Boolean): Boolean
    fun getString(k: String, d: String?): String?
    fun edit(): Editor
}

class Context(val filesDir: File) {
    val applicationContext: Context get() = this
    fun getSharedPreferences(name: String, mode: Int): SharedPreferences = object : SharedPreferences {
        private val f = File(filesDir, "$name.prefs")
        private fun all() = Properties().apply { if (f.exists()) f.inputStream().use { load(it) } }
        override fun getBoolean(k: String, d: Boolean) = all().getProperty(k)?.toBoolean() ?: d
        override fun getString(k: String, d: String?) = all().getProperty(k) ?: d
        override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
            private val p = all()
            override fun putBoolean(k: String, v: Boolean): SharedPreferences.Editor { p.setProperty(k, v.toString()); return this }
            override fun putString(k: String, v: String?): SharedPreferences.Editor { p.setProperty(k, v ?: ""); return this }
            override fun apply() { f.outputStream().use { p.store(it, null) } }
        }
    }
    companion object { const val MODE_PRIVATE = 0 }
}
