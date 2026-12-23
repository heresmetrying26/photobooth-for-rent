package com.photobooth4u.booth

import android.content.Context
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/**
 * Online mode of the 360 camera (360 Settings > Online mode), in the standalone 360 Arm Cam app and in the photobooth4u app.
 * The iPhone and iPad have the same thing in SpinOnline.swift: change both.
 *
 * Admin decides per code (360 mode): "both" lets the operator switch it here, "online" keeps it on, "offline" keeps it off.
 * With "both" it is OFF until the operator turns it on.
 *
 * ON: every finished 360 video gets its own guest page (<site>/p/<code>) at once, so its QR is on the screen before the upload
 * starts. The guest can scan with their own mobile data and leave; the page shows the video when it has arrived. The uploads run
 * by themselves while the next guest spins: one video at a time gets the whole signal, and the next one starts as soon as the
 * last byte is out (Google is then still saving the first). The list is kept on the device, so a lost signal or a closed app
 * only delays a video: it goes on when the internet is back and the app is open.
 * OFF: no new uploads. Videos whose QR was already shown still finish, because their guests are waiting for them.
 *
 * Way of one video: /api/ticket (which folder may this code use) -> Drive relay (the file) -> /api/guestview (guest's page).
 */
object SpinOnline {
    private const val RELAY = "https://script.google.com/macros/s/AKfycbxv0WfF9rxFY9QlseCoSjrA7vePwHE-Uc8QTURZYyN6yIzcTj4SIlktEWT6Xnaw6Pv9OA/exec"
    private const val PREFS = "pb4u_spin_online"
    private const val KEY_ON = "on"
    private const val KEY_ALBUM = "album"
    /** The relay takes 40 MB of base64 text (30 MB of video). */
    private const val MAX_BYTES = 29L * 1024L * 1024L
    private const val MAX_AT_ONCE = 3
    /** How far a video is when all of it has been sent and only the saving is left. */
    private const val SENT = 0.95
    private const val KEEP_MS = 7L * 86_400_000L        // the online gallery keeps files 7 days
    private const val NO_NET = "No internet right now. Videos go up by themselves when it is back."
    private const val BUSY = "The online gallery is busy. Trying again by itself."
    /** After [FAILS] refused uploads in a row the online gallery counts as down: Wi-Fi QR, and one try after 1, 2, 4, 8, then every 10 minutes. */
    private const val FAILS = 3
    private const val HOLD_MS = 60_000L

    enum class Step { UPLOAD, LINK, DONE, TOO_BIG }
    enum class Mode { BOTH, ONLINE, OFFLINE }

    private class Item(
        val code: String,           // the guest page's secret
        val slug: String,           // local event folder
        val filename: String,       // local file
        val title: String,
        val album: String,          // the online album: the event's name and date
        val booth: String,          // the booth's own event folder, when the booth app opened the camera
        val at: Long
    ) {
        var step = Step.UPLOAD
        var folderKey = ""
        var folderId = ""
        var fileId = ""
        var tries = 0
        val open: Boolean get() = step == Step.UPLOAD || step == Step.LINK
    }

    class Status(
        val waiting: Int,           // videos not on their guest's page yet
        val percent: Int,           // of the ones going up now
        val problem: String,        // why uploads are not moving ("" = fine)
        val blocked: Boolean,       // the server said no (licence, Online mode not allowed)
        val ready: Boolean          // the last talk with the server worked
    )

    private class Ticket(val value: String, val exp: Long, val folderKey: String)
    private class Reply(val status: Int, val obj: JSONObject?)

    private val lock = Any()
    private var app: Context? = null
    private var items = ArrayList<Item>()
    private val tickets = HashMap<String, Ticket>()         // booth folder + album -> ticket
    private val albumFolders = HashMap<String, String>()    // folder name -> Drive folder id
    private val running = HashMap<String, Double>()         // code -> 0..1
    private val notBefore = HashMap<String, Long>()         // code -> do not try again before
    private var problem = ""
    private var blocked = false
    private var reachable = false
    private var warmingUp = false
    private var nextPing = 0L
    private var relayFails = 0                              // uploads refused in a row (having internet is not enough: see [FAILS])
    private var relayHold = 0L                              // no upload before this time, so a phone does not burn its data on refused videos
    private var relayProblem = ""
    private var mode = Mode.BOTH                            // what Admin allows (from the licence)
    private var nextModeRead = 0L
    private var lastCheckin = 0L
    private val clock by lazy { Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "pb-spin-online").apply { isDaemon = true } } }
    private var ticking = false

    // ---------- the switch ----------

    /** The code has the 360 (a device that is only paired to the laptop's 360 Desk has none). */
    val available: Boolean get() = PBLocal.spinContext.standaloneAllowed

    /** What Admin set for this code (360 mode). */
    val adminMode: Mode get() = synchronized(lock) { mode }

    private fun prefs() = app?.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun feat(): JSONObject? = app?.let { AppLicence(it).status().payload?.optJSONObject("feat") }

    private fun readMode() {
        val now = when (feat()?.optString("spin360Mode", "")) {
            "online" -> Mode.ONLINE
            "offline" -> Mode.OFFLINE
            else -> Mode.BOTH               // also licences from before this setting
        }
        synchronized(lock) { mode = now; nextModeRead = System.currentTimeMillis() + 20_000L }
    }

    var enabled: Boolean
        get() {
            if (!available) return false
            return when (adminMode) {
                Mode.ONLINE -> true
                Mode.OFFLINE -> false
                Mode.BOTH -> prefs()?.getBoolean(KEY_ON, false) == true
            }
        }
        set(on) {
            prefs()?.edit()?.putBoolean(KEY_ON, on)?.apply()
            synchronized(lock) { problem = ""; blocked = false; notBefore.clear(); relayFails = 0; relayHold = 0L; relayProblem = "" }
            if (on) app?.let { start(it, fresh = true) }
        }

    /** The operator's own name for the event. The date is always added, so two events never share one online album. */
    var albumName: String
        get() = prefs()?.getString(KEY_ALBUM, "") ?: ""
        set(v) {
            prefs()?.edit()?.putString(KEY_ALBUM, v.trim().take(40))?.apply()
            if (enabled) warmUp(false)
        }

    /** Lifetime codes get one online album per event. A booking has one fixed album, and inside the booth app the booth's own event is used. */
    val usesAlbumName: Boolean
        get() {
            val prefix = feat()?.optString("folderPrefix", "")?.takeIf { it.isNotBlank() && it != "null" } ?: return false
            return !PBLocal.spinContext.folderKey.startsWith("$prefix · ")
        }

    /** "Santos Wedding Dec 27 2026". A party that goes on after midnight stays in the same album until 6 in the morning. */
    val album: String
        get() {
            val day = SimpleDateFormat("MMM d yyyy", Locale.US).format(Date(System.currentTimeMillis() - 6L * 3_600_000L))
            return albumName.ifEmpty { "360" } + " " + day
        }

    /** The album as the server named it ("" until it has answered). */
    val albumOnline: String get() { val k = ticketKey(PBLocal.spinContext.folderKey, album); return synchronized(lock) { tickets[k]?.folderKey ?: "" } }

    private fun ticketKey(booth: String, album: String) = booth + "\n" + album

    /**
     * Call when the 360 screen opens or comes back to the front, and when the app starts (videos may be waiting from last time).
     * [fresh]: ask the server again even when there is a ticket, because Admin may have changed the code since.
     */
    fun start(ctx: Context, fresh: Boolean = false) {
        synchronized(lock) {
            if (app == null) { app = ctx.applicationContext; load() }
            if (!available && items.none { it.open }) return
            notBefore.clear()
        }
        readMode()
        val ask = askAdminMode()
        val first = synchronized(lock) { val f = !ticking; ticking = true; f }
        if (first) clock.scheduleWithFixedDelay({ try { tick() } catch (_: Throwable) { } }, 3, 3, TimeUnit.SECONDS)
        if (enabled) warmUp(fresh || ask)
        pump()
    }

    private fun tick() {
        if (synchronized(lock) { System.currentTimeMillis() >= nextModeRead }) readMode()
        pump()
        knockIfUnreachable()
    }

    /** Fetches the licence again when the 360 screen opens (at most every 10 minutes), so a change in Admin is there without waiting for the daily check. */
    private fun askAdminMode(): Boolean {
        val ctx = app ?: return false
        val now = System.currentTimeMillis()
        val due = synchronized(lock) { val d = now - lastCheckin > 600_000L; if (d) lastCheckin = now; d }
        if (!due) return false
        AppLicence(ctx).checkin(force = true) { res ->
            if (res == "ok") {
                val before = enabled
                readMode()
                if (enabled && !before) warmUp(true)
            }
        }
        return true
    }

    // ---------- what the screens ask ----------

    /** Queues a finished video. Returns at once; [link] then gives its guest page. */
    fun add(slug: String, filename: String, title: String) {
        if (!enabled || slug.isEmpty() || filename.isEmpty()) return
        val item = Item(newCode(), slug, filename, title, album, PBLocal.spinContext.folderKey, System.currentTimeMillis())
        synchronized(lock) {
            if (items.any { it.slug == slug && it.filename == filename }) return
            items.add(item)
        }
        save()
        pump()
    }

    private fun find(slug: String, filename: String) = items.lastOrNull { it.slug == slug && it.filename == filename }

    /**
     * The guest page of this video, or "" when the QR must stay on the booth Wi-Fi link: Online mode is off, or the server cannot
     * be reached right now. With no booth Wi-Fi either ([noWifi]), the guest page is still the best QR: the guest can open it later,
     * when the signal is back and the video has gone up.
     */
    fun link(slug: String, filename: String, noWifi: Boolean): String {
        if (!available) return ""
        val on = enabled
        synchronized(lock) {
            val it = find(slug, filename) ?: return ""
            if (it.step == Step.TOO_BIG) return ""
            val willArrive = on && !blocked && relayFails < FAILS && (reachable || (noWifi && tickets[ticketKey(it.booth, it.album)] != null))
            return if (it.step == Step.DONE || willArrive) "${AppLicence.SERVER}/p/${it.code}?v=1" else ""
        }
    }

    /** True when this video is on its guest page already. */
    fun isReady(slug: String, filename: String): Boolean = synchronized(lock) { find(slug, filename)?.step == Step.DONE }

    /** 0..100 while this video goes up, null when it waits for its turn. */
    fun percent(slug: String, filename: String): Int? =
        synchronized(lock) { find(slug, filename)?.let { running[it.code] }?.let { (it * 100).roundToInt() } }

    /** The online page with every video of the current event ("Guest QR: one for the whole event"). "" until the album exists. */
    fun eventLink(): String {
        if (!enabled) return ""
        val key = ticketKey(PBLocal.spinContext.folderKey, album)
        synchronized(lock) {
            if (!reachable || blocked || relayFails >= FAILS) return ""
            val id = tickets[key]?.let { albumFolders[it.folderKey] } ?: return ""
            return "${AppLicence.SERVER}/g/$id"
        }
    }

    fun status(): Status = synchronized(lock) {
        Status(items.count { it.open }, if (running.isEmpty()) 0 else (running.values.sum() / running.size * 100).roundToInt(), problem.ifEmpty { relayProblem }, blocked, reachable && relayFails < FAILS)
    }

    /** The guest code inside one of our /p/<code> links (the server's email needs it), or "". */
    fun guestCode(link: String): String = Regex("^https?://[^/]+/p/([A-Za-z0-9_-]{16,40})(?:[?#].*)?$").find(link)?.groupValues?.get(1) ?: ""

    // ---------- the queue ----------

    private fun storeFile(): File? = app?.let { File(it.filesDir, "spin-online.json") }

    private fun load() {
        val text = try { storeFile()?.takeIf { it.exists() }?.readText() } catch (_: Exception) { null } ?: return
        val arr = try { JSONArray(text) } catch (_: Exception) { return }
        val oldest = System.currentTimeMillis() - KEEP_MS
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val it = Item(o.optString("code"), o.optString("slug"), o.optString("filename"), o.optString("title"), o.optString("album"), o.optString("booth"), o.optLong("at"))
            it.step = try { Step.valueOf(o.optString("step")) } catch (_: Exception) { continue }
            it.folderKey = o.optString("folderKey"); it.folderId = o.optString("folderId"); it.fileId = o.optString("fileId"); it.tries = o.optInt("tries")
            if (it.at > oldest && it.code.isNotEmpty()) items.add(it)
        }
    }

    private fun save() {
        val f = storeFile() ?: return
        synchronized(lock) {
            val arr = JSONArray()
            for (it in items) arr.put(JSONObject().put("code", it.code).put("slug", it.slug).put("filename", it.filename).put("title", it.title)
                .put("album", it.album).put("booth", it.booth).put("at", it.at).put("step", it.step.name)
                .put("folderKey", it.folderKey).put("folderId", it.folderId).put("fileId", it.fileId).put("tries", it.tries))
            try {
                val tmp = File(f.parentFile, f.name + ".tmp")
                tmp.writeText(arr.toString())
                if (!tmp.renameTo(f)) { f.delete(); tmp.renameTo(f) }
            } catch (_: Exception) { }
        }
    }

    private fun setProblem(text: String, no: Boolean = false) = synchronized(lock) { problem = text; blocked = no; reachable = false }
    private fun setFine() = synchronized(lock) { problem = ""; blocked = false; reachable = true }

    /** Asks for the ticket and makes the album before the first guest, so their video does not wait for it. */
    private fun warmUp(fresh: Boolean) {
        val name = album
        val booth = PBLocal.spinContext.folderKey
        synchronized(lock) { if (warmingUp) return; warmingUp = true }
        thread(name = "pb-spin-online-warm", isDaemon = true) {
            try {
                val t = ticket(name, booth, fresh) ?: return@thread
                if (synchronized(lock) { albumFolders.containsKey(t.folderKey) }) return@thread
                val r = post(RELAY, JSONObject().put("ticket", t.value).put("resolveOnly", true), "text/plain;charset=utf-8", 40_000)
                folderId(r.obj)?.let { id -> synchronized(lock) { albumFolders[t.folderKey] = id } }
            } catch (_: Throwable) {
            } finally {
                synchronized(lock) { warmingUp = false }
            }
        }
    }

    /** Online mode is on but the last try failed: ask again now and then, so the QR goes back online by itself. */
    private fun knockIfUnreachable() {
        if (!enabled) return
        val now = System.currentTimeMillis()
        val key = ticketKey(PBLocal.spinContext.folderKey, album)
        val due = synchronized(lock) {
            val d = (!reachable || tickets[key] == null) && now >= nextPing
            if (d) nextPing = now + (if (blocked) 120_000L else 15_000L)
            d
        }
        if (due) warmUp(true)
    }

    /** Starts what can start. Called every 3 s, when a video is added, and when an upload ends. */
    private fun pump() {
        if (app == null) return
        val now = System.currentTimeMillis()
        val next = ArrayList<Item>()
        synchronized(lock) {
            for (it in items) {
                if (!it.open || running.containsKey(it.code) || (notBefore[it.code] ?: 0L) > now) continue
                if (running.size >= MAX_AT_ONCE) break
                if (it.step == Step.UPLOAD && (now < relayHold || running.values.any { p -> p < SENT } || (relayFails >= FAILS && running.isNotEmpty()))) continue
                running[it.code] = if (it.step == Step.LINK) SENT else 0.0
                next.add(it)
            }
        }
        for (it in next) thread(name = "pb-spin-online-up", isDaemon = true) {
            val ok = try { send(it) } catch (_: Throwable) { false }
            finished(it, ok)
        }
    }

    private fun finished(it: Item, ok: Boolean) {
        synchronized(lock) {
            running.remove(it.code)
            if (ok) notBefore.remove(it.code)
            else {
                it.tries++
                // 3, 6, 12, 24, 48, then every 60 s; a refused licence only every 5 minutes.
                val wait = if (blocked) 300.0 else min(60.0, 3.0 * 2.0.pow(min(it.tries, 6) - 1))
                notBefore[it.code] = System.currentTimeMillis() + (wait * 1000).toLong()
            }
        }
        save()
        pump()
    }

    /** One video, from where it stands. true = nothing left to do for it. */
    private fun send(it: Item): Boolean {
        val ctx = app ?: return false
        val t = ticket(it.album, it.booth, false) ?: return false
        if (it.step == Step.UPLOAD) {
            val local = PBLocal.ensureActive(ctx)
            val file = local.folderBySlug(it.slug)?.let { f -> local.findFile(local.dirOf(f), it.filename) }
            if (file == null || !file.exists() || file.length() <= 0L) {
                synchronized(lock) { items.remove(it) }         // the operator deleted the video: nothing to send any more
                return true
            }
            if (file.length() > MAX_BYTES) {
                synchronized(lock) { it.step = Step.TOO_BIG; problem = "One video is too long to send online. Its guest can still use the Wi-Fi QR or Save / Quick Share." }
                return true
            }
            val r = upload(file, it, t.value)
            val fileId = r.obj?.optString("fileId", "") ?: ""
            val folder = folderId(r.obj)
            if (r.status != 200 || r.obj?.optBoolean("ok", false) != true || fileId.isEmpty() || folder == null) {
                val said = r.obj?.optString("error", "") ?: ""
                if (said.contains("ticket")) synchronized(lock) { tickets.remove(ticketKey(it.booth, it.album)) }
                noteRelayRefusal(said, r.status)
                return false
            }
            synchronized(lock) {
                relayFails = 0; relayHold = 0L; relayProblem = ""
                albumFolders[t.folderKey] = folder
                it.fileId = fileId; it.folderId = folder; it.folderKey = t.folderKey; it.step = Step.LINK
            }
            save()
        }
        val r = post("${AppLicence.SERVER}/api/guestview", signIn().put("action", "link").put("folderKey", it.folderKey).put("folder", it.folderId).put("code", it.code)
            .put("name", it.title.ifEmpty { "Your 360 video" })
            .put("files", JSONArray().put(JSONObject().put("id", it.fileId).put("name", uploadName(it)).put("mime", "video/mp4"))), "application/json", 20_000)
        if (r.status != 200 || r.obj?.optBoolean("ok", false) != true) { noteRefusal(r); return false }
        setFine()
        synchronized(lock) { it.step = Step.DONE }
        return true
    }

    // ---------- talking to the server ----------

    private fun signIn(): JSONObject {
        val lic = AppLicence(app!!)
        val c = PBLocal.spinContext
        return JSONObject()
            .put("licence", lic.currentLicenceString() ?: c.licence)
            .put("mid", lic.machineId())
            .put("spin360", true)               // the 360 camera's own setting in Admin counts, not the booth's Online / Offline
    }

    /** A valid ticket for this album (kept for its 12 hours, so a video does not wait for one). */
    private fun ticket(album: String, booth: String, fresh: Boolean): Ticket? {
        val key = ticketKey(booth, album)
        if (!fresh) synchronized(lock) { tickets[key] }?.let { if (it.exp > System.currentTimeMillis() + 600_000L) return it }
        val r = post("${AppLicence.SERVER}/api/ticket", signIn().put("event", album).put("folderKey", booth), "application/json", 15_000)
        val v = r.obj?.optString("ticket", "") ?: ""
        val folder = r.obj?.optString("folderKey", "") ?: ""
        if (r.status != 200 || v.isEmpty() || folder.isEmpty()) { noteRefusal(r); return null }
        val t = Ticket(v, r.obj?.optLong("exp", 0L) ?: 0L, folder)
        synchronized(lock) { tickets[key] = t }
        setFine()
        return t
    }

    /**
     * The upload itself failed. One hiccup keeps the online QR (the next try is seconds away). A full Drive, or three failures in a
     * row, takes new guests back to the Wi-Fi QR: a page whose video never comes is worse than no page.
     */
    private fun noteRelayRefusal(said: String, status: Int) {
        if (status == 0) { setProblem(NO_NET); return }
        val full = Regex("quota|storage", RegexOption.IGNORE_CASE).containsMatchIn(said)
        synchronized(lock) {
            relayFails = if (full) maxOf(relayFails + 1, FAILS) else relayFails + 1
            relayProblem = if (full) "The online storage is full. Tell photobooth4u." else BUSY
            if (relayFails >= FAILS) relayHold = System.currentTimeMillis() + min(600_000L, HOLD_MS * (1L shl min(relayFails - FAILS, 4)))
        }
    }

    private fun noteRefusal(r: Reply) {
        val said = r.obj?.optString("error", "") ?: ""
        when (r.status) {
            401, 403 -> {
                synchronized(lock) { tickets.clear() }
                setProblem(if (said.isEmpty() || said == "locked") "This code cannot use Online mode right now. Ask photobooth4u." else said, true)
            }
            400 -> setProblem(said.ifEmpty { "The online album name was not accepted." }, true)
            0 -> setProblem(NO_NET)
            else -> setProblem(BUSY)
        }
    }

    private fun open(url: String, type: String, readMs: Int): HttpURLConnection = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 15_000
        readTimeout = readMs
        doOutput = true
        instanceFollowRedirects = false         // the relay answers with a redirect: followed by hand in answer()
        setRequestProperty("Content-Type", type)
    }

    /** Reads the reply, following the relay's redirect (its answer waits at another address and is fetched with a plain GET). */
    private fun answer(first: HttpURLConnection, readMs: Int): Reply {
        var c = first
        for (hop in 0 until 4) {
            val code = c.responseCode
            val to = if (code in 301..308) c.getHeaderField("Location") else null
            if (to.isNullOrEmpty()) {
                val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                c.disconnect()
                return Reply(code, try { JSONObject(text) } catch (_: Exception) { null })
            }
            val next = URL(c.url, to)
            c.disconnect()
            c = (next.openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = readMs; instanceFollowRedirects = false }
        }
        c.disconnect()
        return Reply(508, null)
    }

    /** Waits for the answer: never call it on the main thread. Status 0 = no connection. */
    private fun post(url: String, body: JSONObject, type: String, readMs: Int): Reply {
        return try {
            val bytes = body.toString().toByteArray(Charsets.UTF_8)
            val c = open(url, type, readMs)
            c.setFixedLengthStreamingMode(bytes.size)
            c.outputStream.use { it.write(bytes) }
            answer(c, readMs)
        } catch (_: IOException) {
            Reply(0, null)
        }
    }

    private fun folderId(obj: JSONObject?): String? =
        Regex("/folders/([A-Za-z0-9_-]{10,})").find(obj?.optString("folderUrl", "") ?: "")?.groupValues?.get(1)

    // ---------- the file ----------

    /** Two phones on one code both number their videos from 1: a bit of the guest's code keeps the names apart. */
    private fun uploadName(it: Item): String = it.filename.substringBeforeLast('.') + "_" + it.code.filter { c -> c.isLetterOrDigit() }.take(6) + ".mp4"

    private fun newCode(): String {
        val b = ByteArray(16)
        SecureRandom().nextBytes(b)
        return Base64.encodeToString(b, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    /** Sends the file straight from storage, piece by piece, so a video is never in memory as a whole next to a running render. */
    private fun upload(file: File, it: Item, ticket: String): Reply {
        val size = file.length()
        val head = (JSONObject().put("filename", uploadName(it)).put("mimeType", "video/mp4").put("ticket", ticket).toString().dropLast(1) + ",\"imageBase64\":\"").toByteArray(Charsets.UTF_8)
        val tail = "\"}".toByteArray(Charsets.UTF_8)
        val total = head.size + (size + 2) / 3 * 4 + tail.size
        return try {
            val c = open(RELAY, "text/plain;charset=utf-8", 120_000)
            c.setFixedLengthStreamingMode(total)
            c.outputStream.use { out ->
                out.write(head)
                var sent = head.size.toLong()
                val piece = ByteArray(3 * 16 * 1024)        // a multiple of 3: the pieces of base64 can simply follow each other
                file.inputStream().use { ins ->
                    while (true) {
                        var n = 0
                        while (n < piece.size) { val k = ins.read(piece, n, piece.size - n); if (k < 0) break; n += k }
                        if (n == 0) break
                        val b = Base64.encode(piece, 0, n, Base64.NO_WRAP)
                        out.write(b)
                        sent += b.size
                        synchronized(lock) { running[it.code] = min(SENT - 0.01, sent.toDouble() / total * SENT) }
                    }
                }
                out.write(tail)
                out.flush()
            }
            synchronized(lock) { running[it.code] = SENT }
            pump()                                          // the signal is free again: the next guest's video can go
            answer(c, 120_000)
        } catch (_: IOException) {
            Reply(0, null)
        }
    }
}
