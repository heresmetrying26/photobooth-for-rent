package com.photobooth4u.booth

import android.Manifest
import android.content.ContentValues
import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Collections
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import androidx.core.content.ContextCompat

/**
 * Photos on this tablet, and the bridge the booth page uses to save them (window.__PBLocal).
 *
 * Mirrors desktop/lib/photos.mjs: the booth "uploads" each photo exactly like it uploads to Google Drive on
 * the web, but here the photo is saved in an event folder on the tablet. Guests on the same Wi-Fi open it
 * from the tablet through LocalShareServer. Nothing goes to the internet.
 *
 * Files live in the app's own storage (no permission needed):
 *   <app files>/Pictures/photobooth4u/<event folder>/<n>_<layout>.jpg
 * and a copy also goes to the shared Pictures/photobooth4u/<event folder> so the operator can find every photo in the
 * Gallery / Files app after the event: through MediaStore on Android 10+, and on Android 9 and lower straight into the
 * folder (needs the storage permission there) followed by a media scan (see legacyCopy).
 */
class PBLocal(private val ctx: Context) {

    // lastN: the highest session number used before photos were deleted, so a deleted session's number (and file name) never comes back
    // for another guest: the first guest's old link would open that guest's photo.
    class Folder(val slug: String, val id: String, val name: String, val sub: String, var at: Long, var lastN: Int = 0)

    data class SpinCloudContext(
        val folderKey: String = "",
        val eventName: String = "",
        val driveFolderId: String = "",
        val opKey: String = "",
        val licence: String = "",
        val mid: String = "",
        val standaloneAllowed: Boolean = false
    )

    data class SavedVideoResult(
        val ok: Boolean,
        val slug: String,
        val eventTitle: String,
        val filename: String,
        val destFile: File?,
        val url: String,
        val pageUrl: String,
        val sessionUrl: String,
        val error: String?
    )

    companion object {
        private const val TAG = "PBLocal"
        /** 360 videos recorded but not yet on the Sharing Station (rendering or waiting); shown on the station. */
        @Volatile var spinPendingVideos = 0
        val IMG_RE = Regex("\\.(jpe?g|png|webp|gif|mp4|webm|mov|m4v)$", RegexOption.IGNORE_CASE)
        val VIDEO_RE = Regex("\\.(mp4|webm|mov|m4v)$", RegexOption.IGNORE_CASE)
        val SOLO_RE = Regex("_solo_\\d+", RegexOption.IGNORE_CASE)
        val SUBDIRS = listOf("Prints", "Solo Shots", "GIFs", "360 Videos", "OK to post")

        @Volatile
        var activeInstance: PBLocal? = null

        @Volatile
        var activeShareServer: LocalShareServer? = null

        @Volatile
        var spinContext: SpinCloudContext = SpinCloudContext()

        /** The guest's own page of a 360 video (360 Settings > Online mode), ready before the upload has finished. "" = use the Wi-Fi link. */
        fun onlineShareUrl(slug: String, filename: String): String =
            SpinOnline.link(slug, filename, activeInstance?.lanBase().isNullOrEmpty())

        fun ensureActive(ctx: Context): PBLocal {
            activeInstance?.let { return it }
            return synchronized(this) {
                activeInstance ?: PBLocal(ctx.applicationContext).also { activeInstance = it }
            }
        }

        fun ensureShareServer(ctx: Context): LocalShareServer {
            val local = ensureActive(ctx)
            activeShareServer?.let { srv ->
                if (local.sharePort <= 0) srv.start()
                return srv
            }
            return synchronized(this) {
                activeShareServer?.also { if (local.sharePort <= 0) it.start() }
                    ?: LocalShareServer(local).also { srv ->
                        srv.start()
                        activeShareServer = srv
                    }
            }
        }

        private val GIF_TAG_RE = Regex("_gif[._]", RegexOption.IGNORE_CASE)
        private val OK_POST_RE = Regex("_OK-TO-POST", RegexOption.IGNORE_CASE)
        private val MASTER_RE = Regex("_master\\.png$", RegexOption.IGNORE_CASE)

        fun isGifFile(name: String): Boolean =
            name.endsWith(".gif", ignoreCase = true) || (VIDEO_RE.containsMatchIn(name) && GIF_TAG_RE.containsMatchIn(name))

        fun categoryOf(name: String): String {
            // The guest ticked "OK to post on social media": all of that session's files go in one folder (masters excluded, as on the laptop).
            if (OK_POST_RE.containsMatchIn(name) && !MASTER_RE.containsMatchIn(name)) return "OK to post"
            if (isGifFile(name) || GIF_TAG_RE.containsMatchIn(name)) return "GIFs"
            if (VIDEO_RE.containsMatchIn(name) || name.startsWith("360_", ignoreCase = true)) return "360 Videos"
            if (SOLO_RE.containsMatchIn(name)) return "Solo Shots"
            return "Prints"
        }

        private val SESSION_RE = Regex("^(?:BONUS_)?(\\d+)_")
        private val BAD_CHARS = Regex("[\\\\/:*?\"<>|\\x00-\\x1f]")
        private val SPACES = Regex("\\s+")
        private val EXT_RE = Regex("(\\.[a-z0-9]+)$", RegexOption.IGNORE_CASE)
        private val PRIVATE_172 = Regex("^172\\.(1[6-9]|2\\d|3[01])\\.")
        private val ROVE_RE = Regex("\\.(jpe?g|png|webp)$", RegexOption.IGNORE_CASE)
        private val GCODE_RE = Regex("^[A-Za-z0-9_-]{16,40}$")
        private const val ROVE_MAX_REQUESTS = 200
        private const val DELETE_MAX = 200
        private const val ROVE_RATE_N = 8
        private const val ROVE_RATE_MS = 600000L

        /**
         * Picks the address guests' phones can reach out of (interface name, IPv4) pairs: a private address
         * on a Wi-Fi / hotspot / Ethernet interface; mobile data, VPN and virtual interfaces lose.
         */
        private val GOPRO_USB = Regex("^172\\.2\\d\\.1\\d\\d\\.5\\d$")

        /** The tablet's own address on a GoPro's USB network (172.2X.1YZ.5x) or on the GoPro's Wi-Fi (10.5.5.x). */
        fun isGoProLink(name: String, ip: String): Boolean =
            ip.startsWith("10.5.5.") || (GOPRO_USB.matches(ip) && !name.startsWith("wlan") && !name.startsWith("swlan") && !name.startsWith("ap"))

        fun pickLanAddress(candidates: List<Pair<String, String>>): String? {
            var best: String? = null
            var bestScore = -100
            for ((rawName, ip) in candidates) {
                val name = rawName.lowercase(Locale.ROOT)
                if (isGoProLink(name, ip)) continue     // the cable to a GoPro (or its own Wi-Fi): guests can never reach the tablet there
                var score = when {
                    ip.startsWith("192.168.") -> 3
                    ip.startsWith("10.") -> 2
                    PRIVATE_172.containsMatchIn(ip) -> 1
                    else -> continue            // not a private address: not a booth network
                }
                if (name.startsWith("wlan") || name.startsWith("swlan") || name.startsWith("ap") || name.startsWith("eth")) score += 2
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun") ||
                    name.startsWith("ppp") || name.startsWith("dummy") || name.startsWith("v4-") ||
                    name.startsWith("clat") || name.startsWith("tap") ||
                    // mobile data has other names on Unisoc, Intel and some other phones: guests can never open a QR with that address
                    name.startsWith("seth") || name.startsWith("wwan") || name.startsWith("pdp") || name.startsWith("usb_rmnet")
                ) score -= 10
                if (score > bestScore) {
                    bestScore = score
                    best = ip
                }
            }
            return if (bestScore > -5) best else null
        }
    }

    private val lock = Any()
    private val folders = LinkedHashMap<String, Folder>()
    private var activeSlug: String = ""
    private val indexFile = File(ctx.filesDir, "folders.json")
    private val random = SecureRandom()

    // What guests see after scanning (Setup > Share > "After guests scan their QR"): "all", "mine" or "only".
    // A guest's own page is /o/<code>; the booth sends the code with every file it saves, so the page knows which are theirs.
    class GuestCode(val slug: String, val files: MutableList<String>, val first: Long)

    @Volatile
    var guestView: String = "all"
    private val codes = LinkedHashMap<String, GuestCode>()
    private val codesFile = File(ctx.filesDir, "guestcodes.json")

    // The Gallery copy of each photo, so a photo deleted in the Gallery is deleted in the app too (see GalleryLinks).
    // noBackupFilesDir is left out of Android's cloud backup on purpose: restored onto another tablet these links would point at
    // Gallery items that were never there, and the restored photos would be taken for deleted ones.
    private val galleryLinks: GalleryLinks by lazy { GalleryLinks(ctx, root, File(ctx.noBackupFilesDir, "gallery-links.tsv")) }

    /** Where the event folders are. */
    val root: File = File(
        ctx.getExternalFilesDir(Environment.DIRECTORY_PICTURES) ?: File(ctx.filesDir, "Pictures"),
        "photobooth4u"
    )

    /** The port LocalShareServer listens on (0 = not running). */
    @Volatile
    var sharePort: Int = 0

    /** This tablet's address on the booth Wi-Fi it makes itself (BoothWifi), or null when it isn't making one. */
    @Volatile
    var ownAddress: String? = null

    /** Orientation change listener for dynamic landscape/portrait locking */
    @Volatile
    var onOrientationChange: ((String) -> Unit)? = null

    init {
        activeInstance = this
        try { root.mkdirs() } catch (e: Exception) { Log.w(TAG, "Could not create $root", e) }
        loadIndex()
        loadCodes()
    }

    // ---------- the bridge the booth page calls ----------

    /**
     * The booth's "Drive script" call (same request and reply shape as the Apps Script relay).
     * body = the JSON the booth would POST; returns the JSON reply as text.
     */
    @JavascriptInterface
    fun drive(body: String?): String {
        return try {
            driveInner(body ?: "")
        } catch (e: Throwable) {
            Log.w(TAG, "drive failed", e)
            err("Could not save the photo: " + (e.message ?: e.javaClass.simpleName))
        }
    }

    /** "http://<tablet address>:<port>" for guests' phones, or "" when the tablet is not on a Wi-Fi network. */
    @JavascriptInterface
    fun lanBase(): String {
        val ip = lanAddress()
        val port = sharePort
        return if (ip != null && port > 0) "http://$ip:$port" else ""
    }

    /** "http://127.0.0.1:<port>" for the tablet itself (operator loopback), available even offline without Wi-Fi. */
    @JavascriptInterface
    fun localBase(): String {
        val port = sharePort
        return if (port > 0) "http://127.0.0.1:$port" else ""
    }

    /** Returns true if this tablet has an active internet-capable network connection. */
    @JavascriptInterface
    fun isOnline(): Boolean {
        return try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return false
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
        } catch (_: Throwable) {
            false
        }
    }

    var authProvider: (() -> String)? = null

    /** Returns JSON {"licence":"...","mid":"..."} for authenticating /api/setup cloud sync while online. */
    @JavascriptInterface
    fun appAuth(): String = try { authProvider?.invoke() ?: "{}" } catch (_: Throwable) { "{}" }

    // ---------- phone photos and guests' print requests (mirror desktop/lib/photos.mjs) ----------

    class PrintReq(val id: String, val slug: String, val file: String, val event: String, val t: Long)

    /** Set from the booth's Print settings: may guests ask for a print from their photo page? */
    @Volatile
    var guestPrintOn: Boolean = false

    private val printReqs = ArrayList<PrintReq>()
    private val askedBefore = HashSet<String>()
    private val reqHits = HashMap<String, MutableList<Long>>()
    private var sendToken: String? = null

    /** The random part of the phone upload address (kept between runs, so a printed QR keeps working). */
    fun roveToken(): String = synchronized(lock) {
        val cached = sendToken
        if (cached != null) return@synchronized cached
        val f = File(ctx.filesDir, "rove-token.txt")
        var t = try { if (f.exists()) f.readText().trim() else "" } catch (e: Exception) { "" }
        if (t.length < 8) {
            val chars = "abcdefghijklmnopqrstuvwxyz0123456789"
            val sb = StringBuilder()
            for (i in 0 until 12) sb.append(chars[random.nextInt(chars.length)])
            t = sb.toString()
            try { f.writeText(t) } catch (e: Exception) { Log.w(TAG, "Could not keep the phone upload token", e) }
        }
        sendToken = t
        t
    }

    fun roveDir(): File {
        val d = File(root, "Roving inbox")
        d.mkdirs()
        return d
    }

    /** Saves a photo a phone sent (exactly [length] bytes from [input]); returns its file name, or null. */
    fun saveRovePhoto(rawName: String, input: InputStream, length: Long): String? {
        return try {
            var name = File(safeName(rawName).ifEmpty { "photo.jpg" }).name
            if (!ROVE_RE.containsMatchIn(name)) name = name.replace(Regex("\\.[A-Za-z0-9]{1,5}$"), "") + ".jpg"
            name = java.lang.Long.toString(System.currentTimeMillis(), 36) + "_" + name
            val dir = roveDir()
            var out = name
            var i = 2
            while (File(dir, out).exists()) {
                out = name.replace(EXT_RE, " ($i)$1")
                i++
            }
            val part = File(dir, ".$out.part")
            var ok = true
            part.outputStream().use { os ->
                val buf = ByteArray(65536)
                var left = length
                while (left > 0) {
                    val n = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
                    if (n < 0) { ok = false; break }
                    os.write(buf, 0, n)
                    left -= n.toLong()
                }
            }
            if (!ok || !part.renameTo(File(dir, out))) {
                part.delete()
                null
            } else out
        } catch (e: Exception) {
            Log.w(TAG, "Could not save a phone photo", e)
            null
        }
    }

    /** A guest asked for a print: the HTTP status and JSON reply (same answers as the laptop app). */
    fun addPrintRequest(slug: String, file: String, ip: String): Pair<Int, String> = synchronized(lock) {
        if (!guestPrintOn) return@synchronized Pair(403, "{\"ok\":false,\"error\":\"off\"}")
        val f = folders[slug] ?: return@synchronized Pair(404, "{\"ok\":false,\"error\":\"event\"}")
        val dir = dirOf(f)
        if (file.isEmpty() || file != File(file).name || file.startsWith(".") || !ROVE_RE.containsMatchIn(file) || findFile(dir, file) == null) {
            return@synchronized Pair(404, "{\"ok\":false,\"error\":\"photo\"}")
        }
        val key = "$slug/$file"
        if (printReqs.any { it.slug == slug && it.file == file }) return@synchronized Pair(200, "{\"ok\":true,\"waiting\":true}")
        if (askedBefore.contains(key)) return@synchronized Pair(200, "{\"ok\":true,\"done\":true}")
        if (printReqs.size >= ROVE_MAX_REQUESTS) return@synchronized Pair(429, "{\"ok\":false,\"error\":\"busy\"}")
        val now = System.currentTimeMillis()
        val recent = (reqHits[ip] ?: ArrayList<Long>()).filter { now - it < ROVE_RATE_MS }.toMutableList()
        if (recent.size >= ROVE_RATE_N) return@synchronized Pair(429, "{\"ok\":false,\"error\":\"rate\"}")
        recent.add(now)
        reqHits[ip] = recent
        val bytes = ByteArray(6)
        random.nextBytes(bytes)
        val id = bytes.joinToString("") { String.format(Locale.US, "%02x", it) }
        printReqs.add(PrintReq(id, slug, file, galleryTitle(f), now))
        askedBefore.add(key)
        Pair(200, "{\"ok\":true,\"waiting\":true}")
    }

    /** The address a phone opens to send photos here ("" when the tablet is not on a Wi-Fi network). */
    @JavascriptInterface
    fun roveInfo(): String {
        val ip = lanAddress() ?: return ""
        val port = sharePort
        return if (port > 0) "http://$ip:$port/send/${roveToken()}/photos" else ""
    }

    /** The photos phones sent that the booth has not taken yet, as JSON: [{name, size, mtime}]. */
    @JavascriptInterface
    fun roveScan(): String {
        val arr = JSONArray()
        try {
            val list = roveDir().listFiles() ?: return "[]"
            val sorted = list
                .filter { it.isFile && !it.name.startsWith(".") && ROVE_RE.containsMatchIn(it.name) }
                .sortedBy { it.lastModified() }
            for (f in sorted.take(200)) {
                arr.put(JSONObject().put("name", f.name).put("size", f.length()).put("mtime", f.lastModified()))
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not list the phone photos", e)
        }
        return arr.toString()
    }

    /** One phone photo as base64 (and it moves to done/ so it is never taken twice); "" when it is not there. */
    @JavascriptInterface
    fun roveTake(name: String?): String {
        return try {
            val n = File(name ?: "").name
            if (n.isEmpty() || n.startsWith(".") || !ROVE_RE.containsMatchIn(n)) return ""
            val src = File(roveDir(), n)
            if (!src.isFile) return ""
            val b64 = Base64.encodeToString(src.readBytes(), Base64.NO_WRAP)
            val done = File(roveDir(), "done")
            done.mkdirs()
            var out = n
            var i = 2
            while (File(done, out).exists()) {
                out = n.replace(EXT_RE, " ($i)$1")
                i++
            }
            if (!src.renameTo(File(done, out))) src.delete()
            b64
        } catch (e: Exception) {
            Log.w(TAG, "Could not read a phone photo", e)
            ""
        }
    }

    fun spinDir(): File {
        val d = File(root, "360 inbox")
        d.mkdirs()
        return d
    }

    /** The address a phone opens to send 360 videos here ("" when the tablet is not on a Wi-Fi network). */
    @JavascriptInterface
    fun spinInfo(): String {
        val ip = lanAddress() ?: return ""
        val port = sharePort
        return if (port > 0) "http://$ip:$port/send/${roveToken()}" else ""
    }

    /** The 360 videos sent to this tablet, as JSON: [{name, size, mtime}]. */
    @JavascriptInterface
    fun spinScan(): String {
        val arr = JSONArray()
        try {
            val list = spinDir().listFiles() ?: return "[]"
            val sorted = list
                .filter { it.isFile && !it.name.startsWith(".") && VIDEO_RE.containsMatchIn(it.name) }
                .sortedByDescending { it.lastModified() }
            for (f in sorted.take(300)) {
                arr.put(JSONObject().put("name", f.name).put("size", f.length()).put("mtime", f.lastModified()))
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not list the 360 videos", e)
        }
        return arr.toString()
    }

    /** Copies a 360 clip from the inbox into an event folder (matching desktop PBX.spinShare). */
    @JavascriptInterface
    fun spinShare(name: String?, folderKey: String?, subfolder: String?, outName: String?): String {
        val rel = name ?: ""
        val d = if (rel.startsWith("edited/")) File(spinDir(), "edited") else spinDir()
        val n = File(rel).name
        if (!VIDEO_RE.containsMatchIn(n)) return err("No video")
        val src = File(d, n)
        if (!src.isFile) return err("That video is no longer in the inbox")
        val f = folderFor(folderKey, subfolder)
        val dir = dirOf(f)
        var base = File(safeName(outName).ifEmpty { n }).name
        if (!VIDEO_RE.containsMatchIn(base)) {
            val ext = n.substringAfterLast('.', "mp4")
            base += ".$ext"
        }
        val out: String
        synchronized(lock) {
            var candidate = base
            var i = 2
            while (File(dir, candidate).exists()) {
                candidate = base.replace(EXT_RE, " ($i)$1")
                i++
            }
            val dest = File(dir, candidate)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    android.system.Os.link(src.absolutePath, dest.absolutePath)
                } else {
                    src.copyTo(dest, overwrite = true)
                }
            } catch (_: Throwable) {
                // Tablet storage has no hard links, so this is the usual way: a whole copy or none.
                try {
                    writeWhole(dest) { os -> src.inputStream().use { ins -> ins.copyTo(os, 65536) } }
                } catch (e: Exception) {
                    return err("Could not copy that video: " + (e.message ?: "storage error"))
                }
            }
            out = candidate
        }
        val folderUrl = "pb4u-local:" + f.slug
        val shownName = if (f.sub.isNotEmpty()) f.name + " / " + f.sub else f.name
        return JSONObject()
            .put("ok", true)
            .put("fileId", f.slug + "/" + out)
            .put("downloadUrl", "pb4u-local:" + f.slug + "/" + out)
            .put("folderUrl", folderUrl)
            .put("folderName", shownName)
            .put("folderPath", dir.absolutePath)
            .toString()
    }

    /** Saves a 360 video a phone sent (up to length bytes from input); returns its file name, or null. */
    fun saveSpinVideo(rawName: String, input: InputStream, length: Long): String? {
        return try {
            val want = safeName(rawName).ifEmpty { "clip-" + System.currentTimeMillis() + ".mp4" }
            var name = File(want).name
            if (!VIDEO_RE.containsMatchIn(name)) name = name.replace(Regex("\\.[A-Za-z0-9]{1,5}$"), "") + ".mp4"
            val dir = spinDir()
            var out = name
            var i = 2
            while (File(dir, out).exists()) {
                out = name.replace(EXT_RE, " ($i)$1")
                i++
            }
            val part = File(dir, ".$out.part")
            var ok = true
            part.outputStream().use { os ->
                val buf = ByteArray(65536)
                var left = length
                while (left > 0) {
                    val n = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
                    if (n < 0) { ok = false; break }
                    os.write(buf, 0, n)
                    left -= n.toLong()
                }
            }
            if (!ok || !part.renameTo(File(dir, out))) {
                part.delete()
                null
            } else out
        } catch (e: Exception) {
            Log.w(TAG, "Could not save a 360 video", e)
            null
        }
    }

    @JavascriptInterface
    fun guestPrintSet(on: Boolean) {
        guestPrintOn = on
    }

    /** Set from the booth's Setup: "all", "mine" or "only" (guests see only their own photos). */
    @JavascriptInterface
    fun guestViewSet(mode: String?): String {
        guestView = if (mode == "mine" || mode == "only") mode else "all"
        return guestView
    }

    /** Setup → Offline Mode / Online Mode (self-trials only; MainActivity checks the licence and opens the booth again). */
    var onBoothModeChange: ((Boolean) -> Unit)? = null

    @JavascriptInterface
    fun setBoothMode(mode: String?) {
        onBoothModeChange?.invoke(mode == "online")
    }

    /** Changes screen orientation: "landscape", "vertical" / "portrait", or "either" / "auto" */
    @JavascriptInterface
    fun setOrientation(mode: String?): String {
        val m = mode?.lowercase() ?: "landscape"
        onOrientationChange?.invoke(m)
        return m
    }

    /** A guest's own page: the files the booth saved for that code, or null when nothing was saved under it. */
    fun guestCode(code: String): GuestCode? = synchronized(lock) {
        val c = codes[code] ?: return@synchronized null
        GuestCode(c.slug, c.files.toMutableList(), c.first)
    }

    private fun noteGuestFile(code: String, slug: String, file: String) {
        if (!GCODE_RE.matches(code)) return
        synchronized(lock) {
            val c = codes.getOrPut(code) { GuestCode(slug, ArrayList(), System.currentTimeMillis()) }
            if (c.slug == slug && !c.files.contains(file) && c.files.size < 40) c.files.add(file)
            while (codes.size > 2000) codes.remove(codes.keys.first())
            saveCodes()
        }
    }

    /** Is this request from the tablet itself (the operator), not a guest's phone? */
    fun isOwnAddress(ip: String): Boolean {
        if (ip.isEmpty()) return false
        try {
            val clean = ip.trimStart('/').substringBefore('%').removePrefix("::ffff:")
            if (clean == "127.0.0.1" || clean == "::1" || clean == "localhost") return true
            if (java.net.InetAddress.getByName(clean).isLoopbackAddress) return true   // a literal address: no name lookup
            val nets = NetworkInterface.getNetworkInterfaces() ?: return false
            for (ni in Collections.list(nets)) {
                for (ia in Collections.list(ni.inetAddresses)) {
                    val host = ia.hostAddress?.trimStart('/')?.substringBefore('%')?.removePrefix("::ffff:")
                    if (host == clean) return true
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not tell who is asking", e)
        }
        return false
    }

    // ---------- deleting photos (Browse & Reprint, and the gallery page opened on this tablet) ----------

    /**
     * Deletes these files of one event: the app's copy, its small preview and the Gallery copy this app made.
     * [namesJson] = ["1_grid.jpg", ...]. Returns {"ok":true,"deleted":[...],"failed":[...]}, with "error" when something was left.
     */
    @JavascriptInterface
    fun deletePhotos(slug: String?, namesJson: String?): String {
        return try {
            val arr = JSONArray(namesJson ?: "[]")
            val names = LinkedHashSet<String>()
            for (i in 0 until minOf(arr.length(), DELETE_MAX)) names.add(arr.optString(i))
            deleteFiles(slug ?: "", names)
        } catch (e: Throwable) {
            Log.w(TAG, "delete failed", e)
            err("Could not delete the photos: " + (e.message ?: e.javaClass.simpleName))
        }
    }

    private fun deleteFiles(slug: String, names: Set<String>): String {
        val f = folderBySlug(slug) ?: return err("This event is not on this tablet anymore.")
        if (names.isEmpty()) return err("No photos were chosen.")
        val dir = dirOf(f)
        val pmBase = photomanDirOf(f).absolutePath + File.separator
        val used = nextSession(dir, f) - 1
        val gone = LinkedHashSet<String>()
        val failed = JSONArray()
        var leftInGallery = 0
        for (n in names) {
            if (n.isEmpty() || n != File(n).name || n.startsWith(".") || !IMG_RE.containsMatchIn(n)) { failed.put(n); continue }
            val file = findFile(dir, n)
            if (file != null) {
                val size = file.length()
                if (!file.delete() && file.exists()) { failed.put(n); continue }
                val video = VIDEO_RE.containsMatchIn(n)
                val eventDir = if (file.absolutePath.startsWith(pmBase)) "Photoman/${f.name}" else f.name
                val relPath = (if (video) Environment.DIRECTORY_MOVIES else "Pictures") + "/photobooth4u/$eventDir/${categoryOf(n)}"
                val clean = try {
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) { galleryLinks.removeCopy(file, relPath, size, video); removeLegacyCopy(file, relPath, size) }
                    else galleryLinks.removeCopy(file, relPath, size, video)
                } catch (e: Exception) { Log.w(TAG, "Gallery copy of $n not removed", e); false }
                if (!clean) leftInGallery++
            }
            gone.add(n)
        }
        if (gone.isNotEmpty()) {
            synchronized(lock) {
                if (used > f.lastN) { f.lastN = used; saveIndex() }
                var changed = false      // guests' own pages (/o/<code>) forget the files too
                for (c in codes.values) if (c.slug == slug && c.files.removeAll { gone.contains(it) }) changed = true
                if (changed) saveCodes()
                printReqs.removeAll { it.slug == slug && gone.contains(it.file) }
            }
        }
        val o = JSONObject().put("ok", true).put("deleted", JSONArray(gone.toList())).put("failed", failed)
        if (failed.length() > 0) o.put("error", "Some files could not be deleted. Try again in a moment.")
        else if (leftInGallery > 0) o.put("error", "$leftInGallery of them could not be removed from the tablet\u2019s Gallery. Delete those in the Gallery app.")
        return o.toString()
    }

    /** Android 9 and lower: the copy legacyCopy() made, only when it is the same size as the photo that was just deleted. */
    private fun removeLegacyCopy(appFile: File, relPath: String, size: Long): Boolean {
        if (!isLegacyDone(appFile)) return true
        if (!legacyGalleryAllowed()) return false
        @Suppress("DEPRECATION")
        val base = Environment.getExternalStoragePublicDirectory(relPath.substringBefore('/'))
        val parts = relPath.substringAfter('/').split('/').map { safeName(it) }.filter { it.isNotEmpty() }
        val copy = File(File(base, parts.joinToString("/")), appFile.name)
        if (!copy.exists()) return true
        if (copy.length() != size || !copy.delete()) return false
        MediaScannerConnection.scanFile(ctx, arrayOf(copy.absolutePath), null, null)
        return true
    }

    private fun loadCodes() {
        try {
            if (!codesFile.exists()) return
            val o = JSONObject(codesFile.readText())
            val keys = o.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val x = o.optJSONObject(k) ?: continue
                val arr = x.optJSONArray("files") ?: continue
                val files = ArrayList<String>()
                for (i in 0 until arr.length()) files.add(arr.optString(i))
                codes[k] = GuestCode(x.optString("slug", ""), files, x.optLong("first", 0L))
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not read the guests' pages", e)
        }
    }

    private fun saveCodes() {
        try {
            val o = JSONObject()
            for ((k, c) in codes) {
                o.put(k, JSONObject().put("slug", c.slug).put("first", c.first).put("files", JSONArray(c.files)))
            }
            val tmp = File(codesFile.path + ".tmp")
            tmp.writeText(o.toString())
            if (!tmp.renameTo(codesFile)) {
                codesFile.delete()
                tmp.renameTo(codesFile)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not save the guests' pages", e)
        }
    }

    /** The guests' print requests that wait for the attendant, as JSON: [{id, slug, file, event, t}]. */
    @JavascriptInterface
    fun printReqList(): String {
        val arr = JSONArray()
        synchronized(lock) {
            for (r in printReqs) {
                arr.put(JSONObject().put("id", r.id).put("slug", r.slug).put("file", r.file).put("event", r.event).put("t", r.t))
            }
        }
        return arr.toString()
    }

    @JavascriptInterface
    fun printReqDone(id: String?): Boolean = synchronized(lock) { printReqs.removeAll { it.id == id } }

    /** The photo of a print request as base64 ("" when it is gone). */
    @JavascriptInterface
    fun printReqRead(id: String?): String {
        val r = synchronized(lock) { printReqs.firstOrNull { it.id == id } } ?: return ""
        val f = folderBySlug(r.slug) ?: return ""
        return try {
            val target = findFile(dirOf(f), r.file) ?: File(dirOf(f), r.file)
            Base64.encodeToString(target.readBytes(), Base64.NO_WRAP)
        } catch (e: Exception) {
            ""
        }
    }

    /** Where the photos are kept, for the Setup screen. */
    @JavascriptInterface
    fun photosPath(): String = root.absolutePath

    /** Returns true if auto-open on device boot is enabled */
    @JavascriptInterface
    fun isAutoBootEnabled(): Boolean {
        return ctx.getSharedPreferences("photobooth_prefs", Context.MODE_PRIVATE).getBoolean("pref_auto_boot", true)
    }

    /** Enables or disables auto-open on device boot */
    @JavascriptInterface
    fun setAutoBootEnabled(enabled: Boolean): Boolean {
        ctx.getSharedPreferences("photobooth_prefs", Context.MODE_PRIVATE).edit().putBoolean("pref_auto_boot", enabled).apply()
        return true
    }

    /**
     * Synchronous native persistence for the operator's last chosen camera (JSON from booth.html).
     * Chromium WebView's localStorage flushes asynchronously to disk and can lose a change if the
     * kiosk app is force-closed right after picking a camera.
     */
    @JavascriptInterface
    fun getCameraPref(): String {
        return try {
            ctx.getSharedPreferences("photobooth_prefs", Context.MODE_PRIVATE).getString("pb_saved_camera", "") ?: ""
        } catch (_: Throwable) {
            ""
        }
    }

    @JavascriptInterface
    fun setCameraPref(json: String?): Boolean {
        return try {
            val prefs = ctx.getSharedPreferences("photobooth_prefs", Context.MODE_PRIVATE)
            if (json.isNullOrBlank()) {
                prefs.edit().remove("pb_saved_camera").commit()
            } else {
                prefs.edit().putString("pb_saved_camera", json.take(2048)).commit()
            }
        } catch (_: Throwable) {
            false
        }
    }

    /**
     * Lists Android Camera2 cameras with their facing ("front" | "back" | "external").
     * On Huawei MatePad / HarmonyOS WebViews, navigator.mediaDevices.enumerateDevices() often
     * strips camera labels (showing only "Camera 1", "Camera 2") and rotates hashed deviceIds
     * across app restarts. Exposing Camera2 facing metadata lets the booth label cameras clearly,
     * auto-mirror accurately, and stick to the operator's chosen camera across restarts.
     */
    @JavascriptInterface
    fun listAndroidCameras(): String {
        val arr = JSONArray()
        try {
            val cm = ctx.getSystemService(Context.CAMERA_SERVICE) as? CameraManager ?: return "[]"
            for (id in cm.cameraIdList) {
                try {
                    val chars = cm.getCameraCharacteristics(id)
                    val caps = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES)
                    if (caps != null && !caps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_BACKWARD_COMPATIBLE)) continue
                    val facing = when (chars.get(CameraCharacteristics.LENS_FACING)) {
                        CameraCharacteristics.LENS_FACING_FRONT -> "front"
                        CameraCharacteristics.LENS_FACING_BACK -> "back"
                        CameraCharacteristics.LENS_FACING_EXTERNAL -> "external"
                        else -> ""
                    }
                    arr.put(JSONObject().put("id", id).put("facing", facing))
                } catch (_: Throwable) { }
            }
        } catch (_: Throwable) { }
        return arr.toString()
    }

    /**
     * A picture the booth page made (the Wi-Fi sign ...), saved in the Gallery under Pictures/photobooth4u.
     * The WebView cannot download a blob: link, so without this the sign never reached the tablet.
     * Android 10+ only (no storage permission needed there); older tablets get ok=false and the page says so.
     */
    @JavascriptInterface
    fun saveImage(fileName: String?, base64: String?): String {
        val out = JSONObject()
        val name = (fileName ?: "").replace(Regex("[^A-Za-z0-9._ -]"), "_").take(80).ifEmpty { "photobooth4u.png" }
        val mime = when (name.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            else -> return out.put("ok", false).put("error", "Only PNG or JPEG pictures can be saved.").toString()
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            // Android 9 and lower: straight into Pictures/photobooth4u when storage is allowed; otherwise the page says so.
            val bytes = try { Base64.decode(base64 ?: "", Base64.DEFAULT) } catch (_: Exception) { ByteArray(0) }
            if (bytes.isNotEmpty() && legacyCopy(name, "", false, null) { it.write(bytes) }) {
                return out.put("ok", true).put("dir", "Pictures/photobooth4u").toString()
            }
            return out.put("ok", false).put("error", "old-android").toString()
        }
        return try {
            val bytes = Base64.decode(base64 ?: "", Base64.DEFAULT)
            if (bytes.isEmpty()) throw IllegalArgumentException("The picture is empty.")
            val values = ContentValues()
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime)
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/photobooth4u")
            addToGallery(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values, false) { it.write(bytes) }
                ?: throw IllegalStateException("The Gallery did not accept the picture.")
            out.put("ok", true).put("dir", "Pictures/photobooth4u").toString()
        } catch (e: Exception) {
            Log.w(TAG, "Could not save $name to the Gallery", e)
            out.put("ok", false).put("error", e.message ?: "Could not save the picture.").toString()
        }
    }

    // ---------- folders and files (also used by the server) ----------

    fun folderBySlug(slug: String): Folder? = synchronized(lock) { folders[slug] }

    fun latestFolder(): Folder? = synchronized(lock) {
        (if (activeSlug.isNotEmpty()) folders[activeSlug] else null) ?: folders.values.maxByOrNull { it.at }
    }

    fun dirOf(f: Folder): File = if (f.sub.isNotEmpty()) File(File(root, f.name), f.sub) else File(root, f.name)

    fun photomanDirOf(f: Folder): File {
        val pmRoot = File(root, "Photoman")
        return if (f.sub.isNotEmpty()) File(File(pmRoot, f.name), f.sub) else File(pmRoot, f.name)
    }

    private fun photomanDirFor(dir: File): File? {
        val rootPath = root.absolutePath.trimEnd(File.separatorChar) + File.separator
        val dirPath = dir.absolutePath
        if (!dirPath.startsWith(rootPath)) return null
        val rel = dirPath.substring(rootPath.length).trimStart(File.separatorChar)
        if (rel.isEmpty() || rel.startsWith("Photoman" + File.separator)) return null
        return File(File(root, "Photoman"), rel)
    }

    /** The name shown for the event on the guests' pages. */
    fun galleryTitle(f: Folder): String = if (f.sub.isNotEmpty()) f.name + " · " + f.sub else f.name

    private fun findInBase(baseDir: File, name: String): File? {
        val rootFile = File(baseDir, name)
        if (rootFile.isFile) return rootFile
        val catFile = File(File(baseDir, categoryOf(name)), name)
        if (catFile.isFile) return catFile
        for (sub in SUBDIRS) {
            val f = File(File(baseDir, sub), name)
            if (f.isFile) return f
        }
        return null
    }

    /** Finds a file in the event folder (booth or companion Photoman folder, root or category subfolder). */
    fun findFile(dir: File, name: String): File? {
        if (name.isEmpty() || name != File(name).name || name.startsWith(".")) return null
        findInBase(dir, name)?.let { return it }
        val pmDir = photomanDirFor(dir)
        if (pmDir != null) findInBase(pmDir, name)?.let { return it }
        return null
    }

    /** The photos, GIFs and videos in an event folder (including companion Photoman folder), newest first. */
    fun photosIn(dir: File): List<File> {
        // Photos the operator deleted in the Gallery go from the app too, before anyone is shown the list (at most every few seconds).
        try { syncGalleryDeletes() } catch (e: Throwable) { Log.w(TAG, "Gallery check failed", e) }
        val out = mutableListOf<File>()
        val seen = mutableSetOf<String>()
        fun scanRoot(rootDir: File) {
            fun scan(d: File) {
                val list = d.listFiles() ?: return
                for (f in list) {
                    if (f.name.startsWith(".") || f.name == "done" || f.name == ".thumbs") continue
                    if (f.isDirectory) {
                        if (d == rootDir && SUBDIRS.contains(f.name)) scan(f)
                    } else if (f.isFile && IMG_RE.containsMatchIn(f.name)) {
                        if (seen.add(f.name)) out.add(f)
                    }
                }
            }
            scan(rootDir)
        }
        scanRoot(dir)
        val pmDir = photomanDirFor(dir)
        if (pmDir != null && pmDir.isDirectory) scanRoot(pmDir)
        return out.sortedByDescending { it.lastModified() }
    }

    fun readAsset(name: String): ByteArray? {
        return try {
            ctx.assets.open(name).use { it.readBytes() }
        } catch (e: Exception) {
            Log.w(TAG, "Missing asset $name", e)
            null
        }
    }

    // ---------- inside ----------

    private fun err(message: String): String =
        JSONObject().put("ok", false).put("error", message).toString()

    private fun str(o: JSONObject, key: String): String =
        if (o.isNull(key)) "" else o.optString(key, "")

    private fun safeName(v: String?): String {
        var s = (v ?: "").replace(BAD_CHARS, " ").replace(SPACES, " ").trim()
        s = s.trim { it == '.' || it == ' ' }
        if (s.length > 80) s = s.substring(0, 80).trim()
        return s
    }

    private fun today(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    private fun nextSession(dir: File, f: Folder): Int {
        var max = f.lastN
        for (f in photosIn(dir)) {
            val m = SESSION_RE.find(f.name) ?: continue
            val n = m.groupValues[1].toIntOrNull() ?: continue
            if (n > max) max = n
        }
        return max + 1
    }

    // folderKey (+ subfolder) -> the event folder (made when it is new)
    private fun folderFor(folderKey: String?, subfolder: String?): Folder = synchronized(lock) {
        val name = safeName(folderKey).ifEmpty { "Photobooth " + today() }
        val sub = safeName(subfolder)
        val id = (name + (if (sub.isNotEmpty()) "/$sub" else "")).lowercase(Locale.ROOT)
        val now = System.currentTimeMillis()
        var f = folders.values.firstOrNull { it.id == id }
        var dirty = false
        if (f == null) {
            val bytes = ByteArray(8)
            random.nextBytes(bytes)
            val slug = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
                .replace('-', 'x').replace('_', 'x')
            f = Folder(slug, id, name, sub, now)
            folders[slug] = f
            dirty = true
        } else if (activeSlug != f.slug || now - f.at > 1000L) {
            f.at = now
            dirty = true
        }
        if (activeSlug != f.slug) {
            activeSlug = f.slug
            dirty = true
        }
        if (dirty) saveIndex()
        dirOf(f).mkdirs()
        f
    }

    private fun driveInner(body: String): String {
        val o = try { JSONObject(body) } catch (e: Exception) { return err("Bad request") }
        val f = folderFor(str(o, "folderKey"), str(o, "subfolder"))
        val dir = dirOf(f)
        val folderUrl = "pb4u-local:" + f.slug
        val shownName = if (f.sub.isNotEmpty()) f.name + " / " + f.sub else f.name

        if (o.optBoolean("resolveOnly", false)) {
            return JSONObject()
                .put("ok", true)
                .put("folderUrl", folderUrl)
                .put("folderName", shownName)
                .put("nextSessionNumber", nextSession(dir, f))
                .put("folderPath", dir.absolutePath)
                .toString()
        }

        val b64 = str(o, "imageBase64")
        if (b64.isEmpty()) return err("No photo")
        val bytes = try { Base64.decode(b64, Base64.DEFAULT) } catch (e: IllegalArgumentException) { return err("No photo") }
        if (bytes.isEmpty()) return err("No photo")

        var name = File(safeName(str(o, "filename")).ifEmpty { "photo-" + System.currentTimeMillis() + ".jpg" }).name
        if (!IMG_RE.containsMatchIn(name)) name += ".jpg"

        val isPhotoman = o.optBoolean("photoman", false) ||
            str(o, "photoman") == "1" ||
            str(o, "source").equals("photoman", ignoreCase = true)
        val pmDir = photomanDirOf(f)
        val baseDir = if (isPhotoman) pmDir else dir
        val cat = categoryOf(name)
        val targetDir = File(baseDir, cat)
        targetDir.mkdirs()

        val out: String
        synchronized(lock) {
            // Never overwrite an earlier photo with the same name (across both booth and Photoman folders).
            var candidate = name
            var i = 2
            while (
                File(targetDir, candidate).exists() ||
                File(baseDir, candidate).exists() ||
                File(dir, candidate).exists() ||
                File(File(dir, cat), candidate).exists() ||
                File(pmDir, candidate).exists() ||
                File(File(pmDir, cat), candidate).exists() ||
                findFile(dir, candidate) != null
            ) {
                candidate = name.replace(EXT_RE, " ($i)$1")
                i++
            }
            writeWhole(File(targetDir, candidate)) { it.write(bytes) }
            out = candidate
        }
        noteGuestFile(str(o, "guestCode"), f.slug, out)
        val galleryEventDir = if (isPhotoman) "Photoman/${f.name}" else f.name
        copyToGallery(out, galleryEventDir, bytes, cat, File(targetDir, out))

        val reply = JSONObject()
            .put("ok", true)
            .put("fileId", f.slug + "/" + out)
            .put("downloadUrl", "pb4u-local:" + f.slug + "/" + out)
            .put("folderUrl", folderUrl)
            .put("folderName", shownName)
            .put("folderPath", dir.absolutePath)
        return addSaveStatus(reply).toString()
    }

    // Written to a ".part" file first (photo lists skip names that start with "."), so a full tablet or a closed app never
    // leaves half a picture under a real name.
    private fun writeWhole(dest: File, write: (OutputStream) -> Unit) {
        val part = File(dest.parentFile, ".${dest.name}.part")
        try {
            part.outputStream().use(write)
            if (!part.renameTo(dest)) throw IllegalStateException("Could not finish ${dest.name}")
        } finally {
            part.delete()      // nothing is there after a successful rename
        }
    }

    // Gallery copies that could not be made since the app started, and the last reason.
    private val galleryFailed = java.util.concurrent.atomic.AtomicInteger(0)
    @Volatile
    private var galleryError = ""

    private fun noteGalleryFailure(why: String) {
        galleryError = why.take(200)
        galleryFailed.incrementAndGet()
    }

    // Android 10+: adds one item to the Gallery. A write that fails takes its half-made item away again, then one more try.
    // counted = false for pictures that are not booth photos (the Wi-Fi sign): the caller says so itself.
    private fun addToGallery(collection: android.net.Uri, values: ContentValues, counted: Boolean = true, write: (OutputStream) -> Unit): android.net.Uri? {
        var why = "The Gallery did not accept the file."
        for (attempt in 1..2) {
            var uri: android.net.Uri? = null
            try {
                uri = ctx.contentResolver.insert(collection, values)
                if (uri != null) {
                    val os = ctx.contentResolver.openOutputStream(uri)
                    if (os != null) {
                        os.use(write)
                        return uri
                    }
                }
            } catch (e: Exception) {
                why = e.message ?: e.javaClass.simpleName
                Log.w(TAG, "Gallery copy failed", e)
            }
            if (uri != null) try { ctx.contentResolver.delete(uri, null, null) } catch (_: Exception) { }
            if (attempt == 1) Thread.sleep(400)
        }
        if (counted) noteGalleryFailure(why)
        return null
    }

    // Sent with each saved photo, for the booth's warnings (booth.html tabletSaveNotes; the iPad app sends the same names):
    // whether the Gallery copy is allowed (only Android 9 and lower ask), how many copies failed, and the room left.
    private fun addSaveStatus(reply: JSONObject): JSONObject {
        val denied = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && !legacyGalleryAllowed()
        reply.put("photosAccess", if (denied) "denied" else "ok")
        reply.put("photosFailed", galleryFailed.get())
        reply.put("photosLastError", galleryError)
        if (root.exists()) reply.put("freeMB", root.usableSpace / 1048576)
        return reply
    }

    // Android 10+: also put a copy in the shared Pictures (or Movies for MP4 GIFs/videos) folder, so the operator finds every file in the Gallery.
    private fun copyToGallery(fileName: String, eventDir: String, bytes: ByteArray, category: String = "Prints", appFile: File? = null) {
        val ext = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        val isVideo = ext == "mp4" || ext == "webm" || ext == "mov" || ext == "m4v"
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            if (IMG_RE.containsMatchIn(fileName)) {
                val copied = legacyCopy(fileName, "$eventDir/$category", isVideo, appFile) { it.write(bytes) }
                if (!copied && legacyGalleryAllowed()) noteGalleryFailure("The Gallery folder could not be written.")
            }
            return
        }
        val mime = when (ext) {
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "mp4", "m4v" -> "video/mp4"
            "webm" -> "video/webm"
            "mov" -> "video/quicktime"
            else -> return
        }
        try {
            val values = ContentValues()
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime)
            val relRoot = if (isVideo) Environment.DIRECTORY_MOVIES else "Pictures"
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, "$relRoot/photobooth4u/$eventDir/$category")
            val collection = if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            val uri = addToGallery(collection, values) { it.write(bytes) } ?: return
            if (appFile != null) galleryLinks.remember(appFile, uri)      // written in full: now the two copies belong together
        } catch (e: Exception) {
            Log.w(TAG, "Could not copy $fileName to the Gallery", e)   // the photo itself is safe in the app folder
        }
    }

    private fun loadIndex() {
        try {
            if (!indexFile.exists()) return
            val rootObj = JSONObject(indexFile.readText())
            activeSlug = rootObj.optString("activeSlug", "")
            val fs = rootObj.optJSONObject("folders") ?: return
            val keys = fs.keys()
            while (keys.hasNext()) {
                val slug = keys.next()
                val x = fs.optJSONObject(slug) ?: continue
                folders[slug] = Folder(slug, x.optString("id", ""), x.optString("name", ""), x.optString("sub", ""), x.optLong("at", 0L), x.optInt("lastN", 0))
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not read the folder list", e)
        }
    }

    private fun saveIndex() {
        try {
            val fs = JSONObject()
            for (x in folders.values) {
                fs.put(x.slug, JSONObject().put("id", x.id).put("name", x.name).put("sub", x.sub).put("at", x.at).put("lastN", x.lastN))
            }
            val tmp = File(indexFile.path + ".tmp")
            tmp.writeText(JSONObject().put("activeSlug", activeSlug).put("folders", fs).toString())
            if (!tmp.renameTo(indexFile)) {
                indexFile.delete()
                tmp.renameTo(indexFile)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not save the folder list", e)
        }
    }

    // ---------- this tablet's address on the booth Wi-Fi ----------

    /**
     * The tablet's IPv4 address on the booth Wi-Fi (or its own hotspot), or null when it has none.
     * Mobile-data and VPN interfaces are skipped, so the QR never points guests at an address they can't reach.
     */
    fun lanAddress(): String? {
        // The Wi-Fi this tablet makes itself wins: that is the network guests were told to join.
        ownAddress?.let { return it }
        val found = ArrayList<Pair<String, String>>()
        try {
            val nets = NetworkInterface.getNetworkInterfaces() ?: return null
            for (ni in Collections.list(nets)) {
                if (!ni.isUp || ni.isLoopback) continue
                for (ia in Collections.list(ni.inetAddresses)) {
                    if (ia !is Inet4Address || ia.isLoopbackAddress || ia.isLinkLocalAddress) continue
                    val ip = ia.hostAddress ?: continue
                    found.add(Pair(ni.name, ip))
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Could not read the network address", e)
        }
        return pickLanAddress(found)
    }

    /** Launches the Standalone 360 Booth / Arm Camera activity with active event context. */
    @JavascriptInterface
    fun openSpinArm(optsJson: String?) {
        try {
            val o = if (!optsJson.isNullOrBlank()) try { JSONObject(optsJson) } catch (_: Throwable) { JSONObject() } else JSONObject()
            var licStr = ""
            var midStr = ""
            try {
                val rawAuth = appAuth()
                if (rawAuth.isNotBlank()) {
                    val a = JSONObject(rawAuth)
                    licStr = a.optString("licence", "")
                    midStr = a.optString("mid", "")
                }
            } catch (_: Throwable) { }
            val lic = AppLicence(ctx.applicationContext)
            if (midStr.isEmpty()) midStr = lic.machineId()
            val st = lic.status()
            val exObj = if (st.ok) st.payload?.optJSONObject("feat")?.optJSONObject("extras") else null
            val allowStandalone = exObj?.optBoolean("spin360", false) == true
            spinContext = SpinCloudContext(
                folderKey = o.optString("folderKey", "").trim(),
                eventName = o.optString("eventName", "").trim(),
                driveFolderId = o.optString("driveFolderId", "").trim(),
                opKey = o.optString("opKey", "").trim(),
                licence = licStr,
                mid = midStr,
                standaloneAllowed = allowStandalone
            )
            val i = android.content.Intent(ctx, SpinArmActivity::class.java).apply {
                flags = android.content.Intent.FLAG_ACTIVITY_NEW_TASK
            }
            ctx.startActivity(i)
        } catch (e: Exception) {
            Log.w(TAG, "Could not open SpinArmActivity", e)
        }
    }

    /** Opens the Laptop Guest Screen + Camera Bridge (Setup ⋯ menu), so no long-press on the booth screen is needed. */
    @JavascriptInterface
    fun openGuestBridge() {
        try {
            val i = android.content.Intent(ctx, GuestBridgeActivity::class.java).apply {
                flags = android.content.Intent.FLAG_ACTIVITY_NEW_TASK
            }
            ctx.startActivity(i)
        } catch (e: Exception) {
            Log.w(TAG, "Could not open GuestBridgeActivity", e)
        }
    }

    /** Opens the dedicated Roving DSLR Bridge activity */
    @JavascriptInterface
    fun openRoveBridge() {
        try {
            val i = android.content.Intent(ctx, RovingBridgeActivity::class.java).apply {
                flags = android.content.Intent.FLAG_ACTIVITY_NEW_TASK
            }
            ctx.startActivity(i)
        } catch (e: Exception) {
            Log.w(TAG, "Could not open RovingBridgeActivity", e)
        }
    }

    // ---------- Standalone 360 Booth helpers ----------

    fun stationUrl(): String {
        val base = lanBase()
        return if (base.isNotEmpty()) "$base/station" else ""
    }

    /** 360 Settings > Guest QR. false = one QR per video (the default), true = one QR for the whole event. */
    var spinQrWholeEvent: Boolean
        get() = ctx.getSharedPreferences("pb4u_spin_qr", Context.MODE_PRIVATE).getBoolean("whole_event", false)
        set(value) { ctx.getSharedPreferences("pb4u_spin_qr", Context.MODE_PRIVATE).edit().putBoolean("whole_event", value).apply() }

    /**
     * Where "one QR for the whole event" points: first the booth Wi-Fi event page (opens on a phone on the booth Wi-Fi),
     * second the online event gallery (opens on any phone; only while Online mode is on and the internet works).
     * Either is "" when it is not available.
     */
    fun spinEventLinks(slug: String): Pair<String, String> {
        val lan = lanBase()
        val local = if (lan.isEmpty() || slug.isEmpty()) "" else "$lan/e/$slug/"
        return local to SpinOnline.eventLink()
    }

    // Booth Wi-Fi for guests, set in the 360 Sharing Station card. The Sharing Station shows it as a Wi-Fi join QR
    // (step 1, before the video QR), so guests of an offline booth join the right network with one scan.
    private fun guestWifiPrefs() = ctx.getSharedPreferences("photobooth_prefs", Context.MODE_PRIVATE)

    fun guestWifiSsid(): String = (guestWifiPrefs().getString("pb_guest_wifi_ssid", "") ?: "").trim()

    fun guestWifiPass(): String = if (guestWifiSsid().isEmpty()) "" else (guestWifiPrefs().getString("pb_guest_wifi_pass", "") ?: "")

    fun setGuestWifi(ssid: String, pass: String) {
        val s = ssid.trim().take(32)
        guestWifiPrefs().edit()
            .putString("pb_guest_wifi_ssid", s)
            .putString("pb_guest_wifi_pass", if (s.isEmpty()) "" else pass.take(63))
            .apply()
    }

    fun overlaysDirectory(): File {
        val dir = File(root, "_360_assets")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    fun ensureDefaultEventFolder(): Folder {
        val ctxKey = safeName(spinContext.folderKey)
        if (ctxKey.isNotEmpty()) return folderFor(ctxKey, null)
        return latestFolder() ?: folderFor("Event " + today(), null)
    }

    fun findSessionFiles(dir: File, prefix: String): List<File> {
        return photosIn(dir).filter {
            it.name.startsWith(prefix + "_") || it.name.startsWith(prefix + ".")
        }
    }

    fun saveVideoFile(sourceFile: File, folderKey: String?, subfolder: String?, filename: String?, saveToGallery: Boolean): SavedVideoResult {
        val cleanKey = safeName(folderKey)
        val f = if (cleanKey.isNotEmpty()) folderFor(cleanKey, subfolder) else ensureDefaultEventFolder()
        val dir = dirOf(f)
        val targetDir = File(dir, "360 Videos")
        targetDir.mkdirs()

        val sessionNum = nextSession(dir, f)
        var rawName = safeName(filename).ifEmpty { "${sessionNum}_360_spin.mp4" }
        rawName = File(rawName).name
        if (!VIDEO_RE.containsMatchIn(rawName)) rawName += ".mp4"

        val outName: String
        val destFile: File
        synchronized(lock) {
            var candidate = rawName
            var idx = 2
            while (File(targetDir, candidate).exists() || File(dir, candidate).exists()) {
                candidate = rawName.replace(EXT_RE, " ($idx)$1")
                idx++
            }
            outName = candidate
            destFile = File(targetDir, outName)
            try {
                writeWhole(destFile) { out -> sourceFile.inputStream().use { ins -> ins.copyTo(out, 65536) } }
            } catch (e: Exception) {
                return SavedVideoResult(false, f.slug, galleryTitle(f), "", null, "", "", "", e.message ?: "Save failed")
            }
        }

        if (saveToGallery) {
            copyVideoToGallery(outName, f.name, destFile)
        }
        // (the app copy and its Gallery copy are linked inside copyVideoToGallery)

        val prefix = outName.substringBefore('_')
        val encName = android.net.Uri.encode(outName)
        val encPref = android.net.Uri.encode(prefix)
        return SavedVideoResult(
            ok = true,
            slug = f.slug,
            eventTitle = galleryTitle(f),
            filename = outName,
            destFile = destFile,
            url = "/e/${f.slug}/f/$encName",
            pageUrl = "/e/${f.slug}/p/$encName",
            sessionUrl = "/e/${f.slug}/s/$encPref",
            error = null
        )
    }

    private fun copyVideoToGallery(fileName: String, eventDir: String, src: File) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            legacyCopy(fileName, "$eventDir/360 Videos", true, src) { out -> src.inputStream().use { ins -> ins.copyTo(out, 65536) } }
            return
        }
        val mime = when (fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
            "mov" -> "video/quicktime"
            "webm" -> "video/webm"
            else -> "video/mp4"
        }
        try {
            val values = ContentValues()
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime)
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/photobooth4u/$eventDir/360 Videos")
            val uri = addToGallery(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) { out ->
                src.inputStream().use { ins -> ins.copyTo(out, 65536) }
            } ?: return
            galleryLinks.remember(src, uri)      // `src` is the app's own copy (destFile): from now on they go together
        } catch (e: Exception) {
            Log.w(TAG, "Could not copy $fileName to Video Gallery", e)
        }
    }

    // ---------- Android 9 and lower: the Gallery copy goes straight into the shared folders ----------
    // MediaStore's RELATIVE_PATH (used above) only exists on Android 10+. Older Android needs the storage permission
    // (asked once in MainActivity.checkAndRequestPermissions), a plain file in Pictures/ or Movies/, and a media scan so the
    // Gallery lists it. Which app files already have their copy is kept in legacy-gallery-done.txt (one path per line,
    // relative to root), so the copy of earlier photos (copyOldPhotosToGallery) never makes a second one.

    private val legacyDoneFile = File(ctx.noBackupFilesDir, "legacy-gallery-done.txt")
    private val legacyDone: MutableSet<String> by lazy {
        val set = HashSet<String>()
        try { if (legacyDoneFile.exists()) legacyDoneFile.forEachLine { if (it.isNotBlank()) set.add(it) } } catch (_: Exception) { }
        set
    }
    private val legacyBackfilling = AtomicBoolean(false)

    private fun legacyGalleryAllowed(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

    private fun relOfRoot(f: File): String? {
        val base = root.absolutePath.trimEnd(File.separatorChar) + File.separator
        val p = f.absolutePath
        return if (p.startsWith(base)) p.substring(base.length).replace(File.separatorChar, '/') else null
    }

    private fun markLegacyDone(appFile: File) {
        val rel = relOfRoot(appFile) ?: return
        synchronized(legacyDone) {
            if (!legacyDone.add(rel)) return
            try { legacyDoneFile.appendText(rel + "\n") } catch (e: Exception) { Log.w(TAG, "Could not note the Gallery copy", e) }
        }
    }

    private fun isLegacyDone(appFile: File): Boolean {
        val rel = relOfRoot(appFile) ?: return false
        return synchronized(legacyDone) { legacyDone.contains(rel) }
    }

    /**
     * Android 9 and lower: writes Pictures (or Movies) /photobooth4u/<relDir>/<fileName>, never over an earlier file, and asks
     * the media scanner to list it. False when storage isn't allowed or the write failed (the app copy is safe either way).
     */
    private fun legacyCopy(fileName: String, relDir: String, isVideo: Boolean, appFile: File?, write: (OutputStream) -> Unit): Boolean {
        if (!legacyGalleryAllowed()) return false
        var part: File? = null
        return try {
            @Suppress("DEPRECATION")
            val base = Environment.getExternalStoragePublicDirectory(if (isVideo) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES)
            val clean = relDir.split('/').map { safeName(it) }.filter { it.isNotEmpty() }.joinToString("/")
            val dir = if (clean.isEmpty()) File(base, "photobooth4u") else File(File(base, "photobooth4u"), clean)
            dir.mkdirs()
            var dest = File(dir, fileName)
            var i = 2
            while (dest.exists()) { dest = File(dir, fileName.replace(EXT_RE, " ($i)$1")); i++ }
            val tmp = File(dir, ".${dest.name}.part")
            part = tmp
            tmp.outputStream().use(write)
            if (!tmp.renameTo(dest)) throw IllegalStateException("Could not finish ${dest.name}")
            part = null
            if (appFile != null) markLegacyDone(appFile)
            MediaScannerConnection.scanFile(ctx, arrayOf(dest.absolutePath), null, null)
            true
        } catch (e: Exception) {
            part?.delete()
            Log.w(TAG, "Could not copy $fileName to the Gallery (Android 9 or lower)", e)
            false
        }
    }

    /**
     * Android 9 and lower with storage allowed: every photo, GIF and video in the event folders that has no Gallery copy yet
     * (taken before this update, or while storage wasn't allowed) gets one now, in the same folder layout. Returns how many.
     */
    fun copyOldPhotosToGallery(): Int {
        if (!legacyGalleryAllowed()) return 0
        if (!legacyBackfilling.compareAndSet(false, true)) return 0
        var n = 0
        try {
            val skipTop = setOf("Roving inbox", "360 inbox")
            fun walk(d: File) {
                val list = d.listFiles() ?: return
                for (f in list.sortedBy { it.name }) {
                    if (f.name.startsWith(".") || f.name == "done") continue
                    if (f.isDirectory) {
                        if (d == root && skipTop.contains(f.name)) continue
                        walk(f)
                    } else if (f.isFile && IMG_RE.containsMatchIn(f.name) && !isLegacyDone(f) &&
                        System.currentTimeMillis() - f.lastModified() > 60_000L     // a photo saved just now gets its copy from copyToGallery
                    ) {
                        val rel = relOfRoot(f) ?: continue
                        val relDir = rel.substringBeforeLast('/', "")
                        if (legacyCopy(f.name, relDir, VIDEO_RE.containsMatchIn(f.name), f) { out -> f.inputStream().use { it.copyTo(out, 65536) } }) n++
                    }
                }
            }
            walk(root)
            if (n > 0) Log.i(TAG, "Copied $n earlier photos/videos to the Gallery")
        } finally {
            legacyBackfilling.set(false)
        }
        return n
    }

    // ---------- the Gallery copy and the app copy go together (see GalleryLinks) ----------

    /** Removes the app copy of every photo, GIF or video that was deleted from the Gallery. [force] looks now, otherwise at most every few seconds. */
    fun syncGalleryDeletes(force: Boolean = false): Int = galleryLinks.sync(force)

    // ---------- Event videos (360 app: Select all, then Share or Save all to the Gallery) ----------

    private val gifVideoRe = Regex("_gif[._]", RegexOption.IGNORE_CASE)

    /** The finished videos of one event, newest first. GIF clips ("..._gif.mp4") are left out: this list is for the videos a client takes home. */
    fun videoFiles(f: Folder): List<File> =
        photosIn(dirOf(f)).filter { VIDEO_RE.containsMatchIn(it.name) && !gifVideoRe.containsMatchIn(it.name) }

    /** Every event that has at least one video, newest event first (an empty event is not worth a line). */
    fun foldersWithVideos(): List<Pair<Folder, List<File>>> {
        val all = synchronized(lock) { folders.values.toList() }.sortedByDescending { it.at }
        val out = ArrayList<Pair<Folder, List<File>>>()
        for (f in all) {
            val vids = videoFiles(f)
            if (vids.isNotEmpty()) out.add(f to vids)
        }
        return out
    }

    /** What "Save all to Gallery" did: new Gallery copies, videos that already had one, failures, and (Android 9 or lower) storage not allowed. */
    class GalleryCopyResult(val added: Int, val already: Int, val failed: Int, val needsPermission: Boolean)

    /** True on Android 9 and lower when the storage permission is still missing (the Gallery copy cannot be written without it). */
    fun galleryNeedsPermission(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && !legacyGalleryAllowed()

    /**
     * Puts these app videos in the phone's Gallery (Movies/photobooth4u/<event>/360 Videos), the same place the
     * "Save rendered clips to Phone Gallery" switch uses. A video that already has its Gallery copy is skipped, so pressing
     * it twice never makes duplicates. Slow (big files): call it from a background thread; [progress] is called after each file.
     */
    fun copyVideosToGallery(files: List<File>, progress: (done: Int, total: Int) -> Unit): GalleryCopyResult {
        if (galleryNeedsPermission()) return GalleryCopyResult(0, 0, files.size, true)
        var added = 0
        var already = 0
        var failed = 0
        for ((i, f) in files.withIndex()) {
            try {
                val old = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                val has = if (old) isLegacyDone(f) else galleryLinks.hasCopy(f)
                if (!f.isFile) {
                    failed++
                } else if (has) {
                    already++
                } else {
                    val relDir = (relOfRoot(f) ?: "").substringBeforeLast('/', "")
                    val ok = if (old) {
                        legacyCopy(f.name, relDir, true, f) { out -> f.inputStream().use { it.copyTo(out, 65536) } }
                    } else {
                        val mime = when (f.extension.lowercase(Locale.ROOT)) {
                            "mov" -> "video/quicktime"
                            "webm" -> "video/webm"
                            else -> "video/mp4"
                        }
                        val values = ContentValues()
                        values.put(MediaStore.MediaColumns.DISPLAY_NAME, f.name)
                        values.put(MediaStore.MediaColumns.MIME_TYPE, mime)
                        val rel = if (relDir.isEmpty()) "" else "/$relDir"
                        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/photobooth4u" + rel)
                        val uri = addToGallery(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) { out ->
                            f.inputStream().use { it.copyTo(out, 65536) }
                        }
                        if (uri != null) galleryLinks.remember(f, uri)      // written in full: the two copies now go together
                        uri != null
                    }
                    if (ok) added++ else failed++
                }
            } catch (e: Exception) {
                Log.w(TAG, "Could not copy ${f.name} to the Gallery", e)
                failed++
            }
            progress(i + 1, files.size)
        }
        return GalleryCopyResult(added, already, failed, false)
    }
}
