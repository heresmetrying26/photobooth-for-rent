package com.photobooth4u.booth

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONArray
import org.json.JSONObject

/**
 * Updates the app from inside the app, in two taps that are both on purpose: "Update" downloads the new APK with
 * a progress bar, then "Install now" hands it to Android's installer ("Do you want to update this app?" → Update
 * → Open). Nothing downloads or installs by itself. Nobody sees GitHub or the browser.
 *
 * The first time, Android must allow this app to "Install unknown apps"; we explain that, open the right
 * settings page, and carry on by ourselves when the person comes back (onResume).
 * The APK is saved in cache/updates/ and shared with the installer through the FileProvider in the manifest.
 */
class AppUpdater(private val activity: AppCompatActivity) {

    data class UpdateCheckResult(
        val ok: Boolean,
        val hasUpdate: Boolean,
        val currentVersion: String,
        val latestVersion: String,
        val downloadUrl: String,
        val error: String = ""
    )

    companion object {
        private const val UPDATES_API_URL = "https://photobooth4u.netlify.app/api/updates"
        private const val GITHUB_RELEASES_URL = "https://api.github.com/repos/heresmetrying26/photobooth-for-rent/releases?per_page=60"

        fun versionNewer(a: String, b: String): Boolean {
            val x = a.trim().removePrefix("v").split('.').map { it.toIntOrNull() ?: 0 }
            val y = b.trim().removePrefix("v").split('.').map { it.toIntOrNull() ?: 0 }
            for (i in 0 until maxOf(x.size, y.size)) {
                val p = x.getOrElse(i) { 0 }
                val q = y.getOrElse(i) { 0 }
                if (p != q) return p > q
            }
            return false
        }

        fun installedVersion(activity: AppCompatActivity): String = try {
            activity.packageManager.getPackageInfo(activity.packageName, 0).versionName ?: "1.0.0"
        } catch (_: Exception) {
            "1.0.0"
        }

        /** Checks /api/updates (with GitHub releases fallback) off the UI thread and invokes [onResult] on UI thread. */
        fun checkLatest(activity: AppCompatActivity, onResult: (UpdateCheckResult) -> Unit) {
            val pkg = activity.packageName
            val cur = installedVersion(activity)
            val isSpinArm = pkg == "com.photobooth4u.spinarm"
            val apiField = if (isSpinArm) "spinarmAndroid" else "android"
            val tagPrefix = if (isSpinArm) "spinarm-android-v" else "android-v"
            val assetName = if (isSpinArm) "photobooth4u-360-arm-cam-android.apk" else "photobooth4u-kiosk-android.apk"

            Thread {
                var latestVer = ""
                var dlUrl = ""
                var lastErr = ""

                // 1. Primary: photobooth4u /api/updates (server-cached, avoids GitHub API rate limits)
                try {
                    val c = URL(UPDATES_API_URL).openConnection() as HttpURLConnection
                    c.connectTimeout = 8_000
                    c.readTimeout = 8_000
                    c.setRequestProperty("Accept", "application/json")
                    try {
                        if (c.responseCode in 200..299) {
                            val body = c.inputStream.bufferedReader().use { it.readText() }
                            val obj = JSONObject(body).optJSONObject(apiField)
                            if (obj != null) {
                                val v = obj.optString("version", "").trim()
                                val u = obj.optString("url", "").trim()
                                if (v.isNotEmpty() && u.startsWith("https://")) {
                                    latestVer = v
                                    dlUrl = u
                                }
                            }
                        }
                    } finally {
                        try { c.disconnect() } catch (_: Exception) { }
                    }
                } catch (e: Exception) {
                    lastErr = e.message ?: "offline"
                }

                // 2. Fallback: GitHub Releases API (e.g. if /api/updates hasn't rolled out yet)
                if (latestVer.isEmpty() || dlUrl.isEmpty()) {
                    try {
                        val c = URL(GITHUB_RELEASES_URL).openConnection() as HttpURLConnection
                        c.connectTimeout = 8_000
                        c.readTimeout = 8_000
                        c.setRequestProperty("User-Agent", "photobooth4u-spinarm-android")
                        c.setRequestProperty("Accept", "application/vnd.github+json")
                        try {
                            if (c.responseCode in 200..299) {
                                val arr = JSONArray(c.inputStream.bufferedReader().use { it.readText() })
                                for (i in 0 until arr.length()) {
                                    val rel = arr.optJSONObject(i) ?: continue
                                    if (rel.optBoolean("draft", false)) continue
                                    val tag = rel.optString("tag_name", "")
                                    if (!tag.startsWith(tagPrefix)) continue
                                    val ver = tag.removePrefix(tagPrefix).trim()
                                    if (ver.isEmpty()) continue
                                    val assets = rel.optJSONArray("assets") ?: continue
                                    var foundUrl = ""
                                    for (j in 0 until assets.length()) {
                                        val a = assets.optJSONObject(j) ?: continue
                                        if (a.optString("name") == assetName) {
                                            val u = a.optString("browser_download_url", "")
                                            if (u.startsWith("https://")) {
                                                foundUrl = u
                                                break
                                            }
                                        }
                                    }
                                    if (foundUrl.isNotEmpty() && (latestVer.isEmpty() || versionNewer(ver, latestVer))) {
                                        latestVer = ver
                                        dlUrl = foundUrl
                                    }
                                }
                            }
                        } finally {
                            try { c.disconnect() } catch (_: Exception) { }
                        }
                    } catch (e: Exception) {
                        if (lastErr.isEmpty()) lastErr = e.message ?: "offline"
                    }
                }

                val res = if (latestVer.isNotEmpty() && dlUrl.isNotEmpty()) {
                    UpdateCheckResult(
                        ok = true,
                        hasUpdate = versionNewer(latestVer, cur),
                        currentVersion = cur,
                        latestVersion = latestVer,
                        downloadUrl = dlUrl
                    )
                } else {
                    UpdateCheckResult(
                        ok = false,
                        hasUpdate = false,
                        currentVersion = cur,
                        latestVersion = "",
                        downloadUrl = "",
                        error = lastErr.ifEmpty { "Could not reach update server" }
                    )
                }
                activity.runOnUiThread {
                    if (!activity.isFinishing && !activity.isDestroyed) onResult(res)
                }
            }.apply { isDaemon = true }.start()
        }
    }

    private val appLabel: String = try {
        activity.applicationInfo.loadLabel(activity.packageManager)?.toString()?.takeIf { it.isNotBlank() } ?: "photobooth4u"
    } catch (_: Exception) {
        "photobooth4u"
    }
    private val dir = File(activity.cacheDir, "updates")
    @Volatile private var downloading = false
    @Volatile private var cancelled = false
    @Volatile private var conn: HttpURLConnection? = null
    private var waitingForPermission: Pair<String, String>? = null   // (url, version) while the settings page is open
    private var dialog: AlertDialog? = null
    private var bar: ProgressBar? = null
    private var label: TextView? = null

    /** True while an update is downloading or waiting for the person, so no second "New version" prompt shows. */
    val busy: Boolean get() = downloading || waitingForPermission != null || dialog?.isShowing == true

    fun start(url: String, version: String) {
        if (downloading) return
        if (!canInstall()) { askPermission(url, version); return }
        val apk = apkFile(version)
        if (apk.exists() && checkApk(apk) == null) { install(apk, url, version); return }   // already downloaded
        download(url, version)
    }

    /** MainActivity.onResume: back from the "Install unknown apps" page. */
    fun onResume() {
        val w = waitingForPermission ?: return
        waitingForPermission = null
        if (canInstall()) start(w.first, w.second)
        else toast("Not updated: $appLabel still isn't allowed to install apps.")
    }

    fun cancel() {
        cancelled = true
        try { conn?.disconnect() } catch (e: Exception) { }
    }

    /** Deletes downloaded APKs that this app has already reached (keep = still newer than this app). */
    fun cleanUp(keep: (String) -> Boolean) {
        if (downloading) return
        dir.listFiles()?.forEach { f ->
            val v = f.name.removePrefix("photobooth4u-").removeSuffix(".apk")
            if (f.name.endsWith(".part") || !keep(v)) f.delete()
        }
    }

    private fun apkFile(version: String) = File(dir, "photobooth4u-$version.apk")

    private fun canInstall(): Boolean =
        Build.VERSION.SDK_INT < 26 || activity.packageManager.canRequestPackageInstalls()

    private fun askPermission(url: String, version: String) {
        if (!alive()) return
        dialog = AlertDialog.Builder(activity)
            .setTitle("Allow $appLabel to update itself")
            .setMessage("This is needed once. On the next screen, turn on \"Allow from this source\", then press Back. The update starts by itself.")
            .setCancelable(false)
            .setPositiveButton("Open settings") { _, _ ->
                waitingForPermission = url to version
                try {
                    activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)))
                } catch (e: Exception) {
                    waitingForPermission = null
                    openInBrowser(url)
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun download(url: String, version: String) {
        if (!alive()) return
        downloading = true; cancelled = false
        showProgressDialog(version)
        Thread {
            val part = File(dir, "photobooth4u-$version.apk.part")
            try {
                dir.mkdirs()
                // The same file is mirrored between GitHub Releases and Netlify CDN: used when one keeps dropping.
                val mirror = when {
                    url.endsWith("/downloads/photobooth4u-kiosk-android.apk") ->
                        "https://github.com/heresmetrying26/photobooth-for-rent/releases/download/android-v$version/photobooth4u-kiosk-android.apk"
                    url.endsWith("/photobooth4u-360-arm-cam-android.apk") && url.contains("github.com") ->
                        "https://photobooth4u.netlify.app/downloads/photobooth4u-360-arm-cam-android.apk"
                    url.endsWith("/downloads/photobooth4u-360-arm-cam-android.apk") ->
                        "https://github.com/heresmetrying26/photobooth-for-rent/releases/download/spinarm-android-v$version/photobooth4u-360-arm-cam-android.apk"
                    else -> null
                }
                val sources = listOfNotNull(url, mirror)
                var total = -1L
                var fails = 0; var idx = 0; var rounds = 0
                // A weak Wi-Fi often cuts a big download ("unexpected end of stream"). Don't start over: carry on from
                // what is already saved, and only give up after several tries in a row that got nowhere.
                while (true) {
                    if (cancelled) throw IOException("cancelled")
                    val before = part.length()
                    try {
                        total = fetch(sources[idx % sources.size], part)
                        break
                    } catch (e: IOException) {
                        if (cancelled) throw e
                        if (part.length() > before) fails = 0 else { fails++; idx++ }   // switch website <-> GitHub when a try got nowhere
                        if (fails >= 5 || ++rounds > 80) throw e
                        val d = part.length()
                        activity.runOnUiThread { label?.text = "Connection dropped (${mb(d)} MB saved). Trying again…" }
                        Thread.sleep(minOf(1000L * (fails + 1), 4000L))
                    }
                }
                val done = part.length()
                val apk = apkFile(version)
                apk.delete()
                if (!part.renameTo(apk)) throw IOException("the file couldn't be saved")
                checkApk(apk)?.let { apk.delete(); throw IOException(it) }
                // Downloaded. Nothing installs by itself: the person taps "Install now" (or "Later").
                activity.runOnUiThread { showProgress(done, if (total > 0) total else done); closeDialog(); showReady(apk, url, version) }
            } catch (e: Exception) {
                // The part already saved stays: "Try again" carries on from it.
                val why = e.message ?: "no connection"
                activity.runOnUiThread {
                    closeDialog()
                    if (!cancelled) showFailed(url, version, why)
                }
            } finally {
                conn?.disconnect(); conn = null
                downloading = false
            }
        }.start()
    }

    /**
     * One try at the download, carrying on from what [part] already holds (HTTP Range). Returns the file's full size
     * once all of it is saved; throws IOException when the connection ends early.
     */
    private fun fetch(src: String, part: File): Long {
        var have = if (part.exists()) part.length() else 0L
        val c = URL(src).openConnection() as HttpURLConnection   // follows GitHub's https redirect to its file server
        conn = c
        c.connectTimeout = 15_000; c.readTimeout = 30_000; c.instanceFollowRedirects = true
        c.setRequestProperty("Accept-Encoding", "identity")      // exact length, and a cut download can carry on where it stopped
        if (have > 0) c.setRequestProperty("Range", "bytes=$have-")
        try {
            val code = c.responseCode
            val total: Long
            when (code) {
                206 -> {
                    val m = Regex("""bytes (\d+)-\d+/(\d+)""").find(c.getHeaderField("Content-Range") ?: "")
                    val start = m?.groupValues?.get(1)?.toLongOrNull()
                    total = m?.groupValues?.get(2)?.toLongOrNull() ?: -1L
                    if (start != have) { part.delete(); throw IOException("the server couldn't carry on the download") }
                }
                200 -> { have = 0; total = c.contentLengthLong }   // the server sent the whole file again
                416 -> { part.delete(); throw IOException("the server couldn't carry on the download") }
                else -> throw IOException("the server answered $code")
            }
            var done = have; var lastUi = 0L
            c.inputStream.use { inp ->
                FileOutputStream(part, have > 0).use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        if (cancelled) throw IOException("cancelled")
                        val n = inp.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n); done += n
                        val t = System.currentTimeMillis()
                        if (t - lastUi > 200) { lastUi = t; val d = done; activity.runOnUiThread { showProgress(d, total) } }
                    }
                }
            }
            if (total > 0 && part.length() != total) throw IOException("the download was cut short")
            return total
        } finally {
            try { c.disconnect() } catch (e: Exception) { }
        }
    }

    /** null when the file is a newer build of this app; otherwise why it can't be installed. */
    @Suppress("DEPRECATION")
    private fun checkApk(apk: File): String? {
        val pm = activity.packageManager
        val info = pm.getPackageArchiveInfo(apk.path, 0) ?: return "the downloaded file is damaged"
        if (info.packageName != activity.packageName) return "the downloaded file is a different app"
        val mine = pm.getPackageInfo(activity.packageName, 0)
        if (PackageInfoCompat.getLongVersionCode(info) <= PackageInfoCompat.getLongVersionCode(mine))
            return "the download isn't newer than this app"
        return null
    }

    /** The update is saved on this device. Wait for "Install now"; "Later" keeps the file (Setup → App updates installs it). */
    private fun showReady(apk: File, url: String, version: String) {
        if (!alive()) return
        dialog = AlertDialog.Builder(activity)
            .setTitle("$appLabel $version is downloaded")
            .setMessage("Install it when the booth is not in use. Android asks you to confirm, and the app closes while it updates. Your activation, designs and photos stay.")
            .setCancelable(false)
            .setPositiveButton("Install now") { _, _ -> install(apk, url, version) }
            .setNegativeButton("Later") { _, _ -> toast("Saved. Open Setup → App updates and tap Install when you are ready.") }
            .show()
    }

    private fun install(apk: File, url: String, version: String) {
        if (!alive()) return
        try {
            val uri = FileProvider.getUriForFile(activity, activity.packageName + ".updates", apk)
            val i = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            activity.startActivity(i)
        } catch (e: Exception) {
            showFailed(url, version, "Android's installer didn't open")
        }
    }

    private fun showProgressDialog(version: String) {
        val pad = dp(24)
        val box = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, dp(8), pad, 0) }
        label = TextView(activity).apply { text = "Starting download…"; textSize = 16f }
        bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply { max = 1000; isIndeterminate = true }
        box.addView(label)
        box.addView(bar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12) })
        box.addView(TextView(activity).apply {
            text = "Keep the app open. When it is downloaded, you choose when to install it."
            textSize = 13f; alpha = 0.7f; setPadding(0, dp(12), 0, 0)
        })
        dialog = AlertDialog.Builder(activity)
            .setTitle("Downloading $appLabel $version")
            .setView(box)
            .setCancelable(false)
            .setNegativeButton("Cancel") { _, _ -> cancel() }
            .show()
    }

    private fun showProgress(done: Long, total: Long) {
        val b = bar ?: return; val l = label ?: return
        if (total > 0) {
            b.isIndeterminate = false
            b.progress = (done * 1000 / total).toInt()
            l.text = "Downloading… ${done * 100 / total}%  (${mb(done)} of ${mb(total)} MB)"
        } else {
            b.isIndeterminate = true
            l.text = "Downloading… ${mb(done)} MB"
        }
    }

    private fun showFailed(url: String, version: String, why: String) {
        if (!alive()) return
        dialog = AlertDialog.Builder(activity)
            .setTitle("Update didn't download")
            .setMessage("$appLabel $version couldn't be downloaded ($why). Check the Wi-Fi and try again.")
            .setPositiveButton("Try again") { _, _ -> start(url, version) }
            .setNeutralButton("Open in browser") { _, _ -> openInBrowser(url) }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun openInBrowser(url: String) {
        try { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (e: Exception) { }
    }

    private fun closeDialog() {
        try { dialog?.dismiss() } catch (e: Exception) { }
        dialog = null; bar = null; label = null
    }

    private fun alive() = !activity.isFinishing && !activity.isDestroyed
    private fun toast(s: String) { if (alive()) Toast.makeText(activity, s, Toast.LENGTH_LONG).show() }
    private fun dp(v: Int) = (v * activity.resources.displayMetrics.density).toInt()
    private fun mb(bytes: Long) = String.format("%.1f", bytes / 1_048_576.0)
}
