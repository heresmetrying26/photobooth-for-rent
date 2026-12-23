// Stand-ins for the parts of the app that SpinOnline.kt talks to, so its real code can run on a computer.
package com.photobooth4u.booth

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

object Test {
    val root = File(System.getenv("PB_TEST_ROOT"))
    var adminMode: String? = null       // Admin > 360 mode in the licence (null = a licence from before that setting)
    val ui = Executors.newSingleThreadExecutor { r -> Thread(r).apply { isDaemon = true } }
}

class AppLicence(private val ctx: Context) {
    class LicStatus(val payload: JSONObject?)
    fun currentLicenceString(): String? = "LICENCE"
    fun machineId(): String = "ABCD-EFGH-JKLM-NPQR"
    fun status() = LicStatus(JSONObject().put("feat", JSONObject().put("folderPrefix", "Test360App").put("spin360Mode", Test.adminMode ?: "")))
    fun checkin(force: Boolean = false, cb: ((String) -> Unit)? = null) { Test.ui.execute { cb?.invoke("ok") } }
    companion object { val SERVER: String = System.getenv("PB_TEST_SERVER") }
}

class PBLocal {
    class Folder(val slug: String)
    data class SpinCloudContext(val folderKey: String = "Test360App", val licence: String = "", val standaloneAllowed: Boolean = true)
    fun folderBySlug(slug: String): Folder? = if (slug == "ev") Folder(slug) else null
    fun dirOf(f: Folder): File = File(Test.root, f.slug)
    fun findFile(dir: File, name: String): File? = File(dir, name).takeIf { it.exists() }
    companion object {
        @Volatile var spinContext = SpinCloudContext()
        private val one = PBLocal()
        fun ensureActive(ctx: Context): PBLocal = one
    }
}
