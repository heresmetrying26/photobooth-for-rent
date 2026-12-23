package com.photobooth4u.booth

import android.content.Context
import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.hardware.usb.UsbManager
import android.media.Image
import android.media.MediaCodec
import android.media.MediaFormat
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Process
import android.util.Log
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.SocketAddress
import java.net.SocketTimeoutException
import java.net.URL
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * A GoPro (HERO9 Black and newer) used as the booth camera, through the Open GoPro HTTP API (https://github.com/gopro/OpenGoPro).
 * It answers the same few calls as the DSLR code in [UsbCameraHelper] (open, live, frame, capture, battery, close), which
 * serves them to the booth page at http://127.0.0.1:17321/camera/..., so the booth treats it like any other camera.
 *
 * How the tablet reaches the camera:
 *  - USB:   plugged in with a USB-C data cable the GoPro makes a network adapter. The camera is at 172.2X.1YZ.51 (X, Y, Z = the last
 *           three digits of its serial number); the tablet gets 172.2X.1YZ.5x. This needs a tablet whose Android brings up USB network
 *           adapters (many do not: then use Wi-Fi).
 *  - Wi-Fi: the tablet joined to the camera's own Wi-Fi (camera: Connections > Connect Device > GoPro App). The camera is 10.5.5.9.
 *
 * Live view and photos: the camera sends H.264 video in MPEG-TS to UDP port 8554 of the tablet. A small demuxer here splits the stream, the
 * tablet's own video decoder (MediaCodec) decodes it and each picture is turned into a JPEG. "frame" is the newest JPEG; "capture" is the
 * first JPEG after the call, so a photo is a 1080p still taken from the live picture (no slow switch between video and photo mode).
 */
class GoProCamera(private val ctx: Context) {

    class GoErr(val code: String, message: String) : Exception(message)

    class Found(val host: String, val mode: String, val network: Network?, val name: String, val serial: String, val firmware: String)

    companion object {
        private const val TAG = "PBGoPro"
        private const val HTTP_PORT = 8080
        private const val STREAM_PORT = 8554
        private const val RES_1080 = 12      // Open GoPro webcam resolution: 4 = 480p, 7 = 720p, 12 = 1080p
        private const val FOV_LINEAR = 4     // 0 wide, 2 narrow, 3 superview, 4 linear (no fish-eye)
        private const val WIFI_HOST = "10.5.5.9"
        private const val VENDOR_GOPRO = 0x2672   // GoPro's USB vendor number
        private const val MIN_FRAME_GAP_MS = 80L
        private const val LIVE_FRAME_GAP_MS = 45L     // the lighter viewfinder picture: every second one, about 15 a second
        private const val QUEUE_MAX = 60          // about 2 seconds of pictures
        private val USB_RE = Regex("^172\\.(2\\d)\\.(1\\d\\d)\\.\\d{1,3}$")
        private val VIDEO_RE = Regex("\\.(mp4|mov|m4v)$", RegexOption.IGNORE_CASE)

        private fun webcamError(code: Int): String = when (code) {
            1 -> "the camera could not switch preset"
            2 -> "the camera could not set the window size"
            3 -> "the camera could not start streaming"
            4 -> "the camera is busy with the shutter"
            5 -> "the camera did not answer in time"
            6 -> "a setting is not valid for this camera"
            7 -> "the camera is not available for webcam use right now (is it recording, or updating its firmware?)"
            8 -> "the camera could not leave webcam mode"
            else -> "error $code"
        }
    }

    private class Http(val code: Int, val body: ByteArray)
    private class Cand(val host: String, val mode: String, val network: Network?)

    private val lock = Any()
    @Volatile private var opened = false
    @Volatile private var host = ""
    @Volatile private var net: Network? = null
    @Volatile private var mode = ""
    @Volatile private var name = "GoPro"
    @Volatile private var serial = ""
    @Volatile private var battery = -1
    @Volatile private var jpeg: ByteArray? = null
    @Volatile private var jpegAt = 0L
    @Volatile private var rx: Rx? = null
    @Volatile private var keepGen = 0
    @Volatile private var firmware = ""
    @Volatile private var lastRestartAt = 0L
    /** A recording is about to start: do not keep it waiting for the live picture. */
    @Volatile private var movieWanted = false

    /**
     * Set by the 360 screen before [open]: use the camera's viewfinder picture, which goes on while the camera records to its card. GoPro
     * supports that from the HERO12 on. Older models (and the photo booth, which wants the 1080p webcam picture) keep webcam mode.
     */
    @Volatile var liveWhileRecording = false
    @Volatile private var viewfinder = false          // the picture that runs now is the viewfinder one, not webcam mode
    @Volatile private var viewfinderFailed = false    // this connection: it did not work, use webcam mode
    /** From the start of a recording until its clip is copied. */
    @Volatile private var movieBusy = false
    @Volatile private var movieLive = false           // the live picture goes on during this recording
    @Volatile private var recPictures = 0
    @Volatile private var recGapMs = 0L
    @Volatile private var recTries = 0
    @Volatile private var recTriedAt = 0L

    private fun recordsWithPicture(): Boolean =
        (Regex("HERO\\s?(\\d+)", RegexOption.IGNORE_CASE).find(name)?.groupValues?.get(1)?.toIntOrNull() ?: 0) >= 12 || name.contains("Mission", true)

    private fun wantsViewfinder(): Boolean = liveWhileRecording && !viewfinderFailed && recordsWithPicture()

    /** True when the live picture keeps moving while this camera records. */
    fun liveDuringRecording(): Boolean = opened && viewfinder && wantsViewfinder()

    fun isOpen(): Boolean = opened
    fun name(): String = name

    // ================================================================ finding the camera

    private fun candidates(): List<Cand> {
        val out = ArrayList<Cand>()
        val seen = HashSet<String>()
        fun add(local: String, network: Network?) {
            val m = USB_RE.matchEntire(local)
            if (m != null) {
                val h = "172." + m.groupValues[1] + "." + m.groupValues[2] + ".51"
                if (seen.add(h)) out.add(Cand(h, "usb", network))
            } else if (local.startsWith("10.5.5.") && seen.add(WIFI_HOST)) {
                out.add(Cand(WIFI_HOST, "wifi", network))
            }
        }
        try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            @Suppress("DEPRECATION")
            val all = cm.allNetworks
            for (n in all) {
                val lp = cm.getLinkProperties(n) ?: continue
                for (la in lp.linkAddresses) {
                    val a = la.address
                    if (a is Inet4Address) {
                        val s = a.hostAddress
                        if (s != null) add(s, n)
                    }
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "network scan failed", e)
        }
        try {
            val en = NetworkInterface.getNetworkInterfaces()
            while (en != null && en.hasMoreElements()) {
                val ni = en.nextElement()
                val ias = ni.inetAddresses
                while (ias.hasMoreElements()) {
                    val a = ias.nextElement()
                    if (a is Inet4Address) {
                        val s = a.hostAddress
                        if (s != null) add(s, null)
                    }
                }
            }
        } catch (_: Exception) { }
        return out
    }

    private fun http(h: String, n: Network?, path: String, timeoutMs: Int): Http {
        val url = URL("http://" + h + ":" + HTTP_PORT + path)
        val c = (if (n != null) n.openConnection(url) else url.openConnection()) as HttpURLConnection
        c.connectTimeout = timeoutMs
        c.readTimeout = timeoutMs
        c.useCaches = false
        c.setRequestProperty("Connection", "close")
        try {
            val code = c.responseCode
            val s = if (code >= 400) c.errorStream else c.inputStream
            val bytes = if (s != null) s.use { it.readBytes() } else ByteArray(0)
            return Http(code, bytes)
        } finally {
            c.disconnect()
        }
    }

    private fun get(path: String, timeoutMs: Int = 4000): Http = http(host, net, path, timeoutMs)

    private fun getJson(path: String, timeoutMs: Int = 4000): JSONObject {
        val r = get(path, timeoutMs)
        if (r.code >= 400) throw GoErr("ERROR", "The GoPro refused " + path.substringBefore('?') + " (HTTP " + r.code + ").")
        val text = String(r.body, Charsets.UTF_8).trim()
        return try { JSONObject(if (text.isEmpty()) "{}" else text) } catch (_: Exception) { JSONObject() }
    }

    /** The GoPro the tablet can reach right now, or null. Quick when there is no camera network at all. */
    fun detect(): Found? {
        for (c in candidates()) {
            try {
                val r = http(c.host, c.network, "/gopro/camera/info", 2500)
                if (r.code != 200) continue
                val root = JSONObject(String(r.body, Charsets.UTF_8))
                val info = root.optJSONObject("info") ?: root
                val model = info.optString("model_name", "").replace(Regex("^GoPro\\s*", RegexOption.IGNORE_CASE), "").trim()
                return Found(c.host, c.mode, c.network, "GoPro " + (if (model.isEmpty()) "camera" else model), info.optString("serial_number", ""), info.optString("firmware_version", ""))
            } catch (_: Exception) { }
        }
        return null
    }

    /**
     * For when no GoPro answered: what the tablet can see of a GoPro on its USB port, in plain words. Null when no GoPro is plugged in.
     * The commonest reason on a tablet is that the GoPro is seen but Android never switches its USB network on (the Open GoPro
     * project's issue tracker has Moto and Xperia phones that do this, while Pixel and Samsung phones work). Android lets an app read a
     * USB device's maker and interface types without asking the user, so no permission is needed here.
     */
    fun usbProblem(): String? {
        try {
            val um = ctx.getSystemService(Context.USB_SERVICE) as? UsbManager ?: return null
            val gp = um.deviceList.values.firstOrNull { it.vendorId == VENDOR_GOPRO } ?: return null
            var network = false
            var rndis = false
            for (i in 0 until gp.interfaceCount) {
                val f = gp.getInterface(i)
                val c = f.interfaceClass
                val s = f.interfaceSubclass
                if (c == 2 && (s == 0x0D || s == 0x06)) network = true                              // USB network (NCM / ECM)
                if (c == 0xE0 || (c == 2 && s == 2 && f.interfaceProtocol == 0xFF)) rndis = true     // RNDIS, the older USB network
            }
            return when {
                network ->
                    "The tablet can see the GoPro's USB network but has not switched it on. Wait a few seconds, then unplug and replug the GoPro or try " +
                        "another USB-C port. If it stays like this, this tablet cannot use a GoPro over USB: use the GoPro's Wi-Fi instead " +
                        "(on the GoPro choose Connections > Connect Device > GoPro App, then join the tablet to its Wi-Fi)."
                rndis ->
                    "This GoPro uses an older kind of USB network (as the HERO9 does) that tablets usually cannot use. " +
                        "Use the GoPro's Wi-Fi instead, or a HERO10 or newer."
                else ->
                    "The GoPro is plugged in but is not offering its USB network (it may be in file-transfer mode). On the GoPro open " +
                        "Preferences > Connections > USB Connection, choose GoPro Connect, then unplug and replug it. " +
                        "Works with HERO9 Black (firmware 1.70 or newer) and newer; not with HERO8 and older, MAX or the 2024 HERO."
            }
        } catch (_: Exception) {
            return null
        }
    }

    // ================================================================ the booth's calls

    fun open(): JSONObject = synchronized(lock) {
        if (opened) {
            try { get("/gopro/camera/keep_alive", 2500); return@synchronized infoJson() } catch (_: Exception) { markGone() }
        }
        val f = detect() ?: throw GoErr("NOCAMERA", usbProblem() ?:
            ("No GoPro found. Switch the GoPro on and plug it into the tablet with a USB-C data cable (not charge-only). " +
                "If the tablet does not show the GoPro as a network adapter, use Wi-Fi instead: on the GoPro choose Connections > Connect Device > GoPro App, " +
                "then join the tablet to the GoPro's Wi-Fi (name and password are on the camera's screen)."))
        host = f.host; net = f.network; mode = f.mode; name = f.name; serial = f.serial; firmware = f.firmware
        if (mode == "usb") { try { getJson("/gopro/camera/control/wired_usb?p=1") } catch (_: Exception) { } }
        try { getJson("/gopro/camera/analytics/set_client_info", 3000) } catch (_: Exception) { }
        opened = true
        viewfinderFailed = false
        startKeep()
        battery = readBattery()
        SpinDiag.init(ctx)
        SpinDiag.log("Connected: " + name + " by " + mode + ", firmware " + f.firmware + ", battery " + battery + "%")
        try {
            startStream()
        } catch (e: Exception) {
            opened = false
            keepGen++
            throw e
        }
        infoJson()
    }

    private fun infoJson(): JSONObject = JSONObject().put("name", name).put("battery", battery).put("gopro", true).put("mode", mode).put("serial", serial)

    fun live(on: Boolean) {
        needOpen()
        synchronized(lock) { if (on) startStream() else stopStream() }
    }

    /** The newest picture (JPEG), or null when none has arrived yet. */
    fun frame(): ByteArray? {
        needOpen()
        if (movieRec || movieBusy) return frameWhileRecording()
        val r = rx
        if (r == null || !r.alive) synchronized(lock) {
            // A recording may have begun while this waited for its turn: starting a picture now would disturb it.
            if (movieRec || movieBusy) return frameWhileRecording()
            startStream()
        }
        val f = jpeg
        val age = System.currentTimeMillis() - jpegAt
        if (f != null && age < 4000) return f
        // The picture stopped but the camera may be fine: start the picture again once before the camera is called gone.
        if (f != null && age > 5000 && System.currentTimeMillis() - lastRestartAt > 30000L) {
            lastRestartAt = System.currentTimeMillis()
            SpinDiag.restarts++
            SpinDiag.log("GoPro picture stood still for " + age + " ms: starting it again")
            try {
                synchronized(lock) { if (!movieRec && !movieBusy && !movieWanted) { stopStream(); startStream() } }
                return jpeg
            } catch (e: Exception) {
                SpinDiag.log("GoPro picture did not come back: " + (e.message ?: ""))
                markGone()
                throw GoErr("GONE", "The GoPro picture stopped. Check the USB cable and that the camera is on.")
            }
        }
        if (f != null && age > 6000) { markGone(); throw GoErr("GONE", "The GoPro picture stopped. Check the USB cable and that the camera is on.") }
        return null
    }

    /** A photo: the first picture that arrives after the call. */
    fun capture(): ByteArray {
        needOpen()
        val r0 = rx
        if (r0 == null || !r0.alive) synchronized(lock) { startStream() }
        val after = System.currentTimeMillis() - 20
        val t0 = System.currentTimeMillis()
        while (true) {
            val f = jpeg
            if (f != null && jpegAt >= after) return f
            if (rx?.alive != true) { markGone(); throw GoErr("GONE", "The GoPro picture stopped. Check the USB cable and that the camera is on.") }
            if (System.currentTimeMillis() - t0 > 3500) {
                if (f != null && System.currentTimeMillis() - jpegAt < 2500) return f
                throw GoErr("CAPTURE", "The GoPro picture did not arrive. Try again.")
            }
            Thread.sleep(40)
        }
    }

    fun batteryNow(): Int {
        if (!opened) return -1
        battery = readBattery()
        return battery
    }

    fun close() {
        keepGen++
        val was = opened
        opened = false
        stopRx()
        known = null
        movieBusy = false
        if (was) {
            if (movieRec) {
                movieRec = false
                try { getJson("/gopro/camera/shutter/stop", 3000) } catch (_: Exception) { }
            }
            try {
                if (mode == "usb" && !viewfinder) { getJson("/gopro/webcam/stop", 3000); getJson("/gopro/webcam/exit", 3000) }
                else getJson("/gopro/camera/stream/stop", 3000)
            } catch (_: Exception) { }
        }
    }

    fun release() { close() }

    private fun needOpen() {
        if (!opened) throw GoErr("GONE", "The GoPro isn't connected.")
    }

    /** During a recording and the copy after it: never closes or restarts the camera, that would lose the clip. */
    private fun frameWhileRecording(): ByteArray? {
        if (!movieLive) return null
        val f = jpeg
        val now = System.currentTimeMillis()
        val age = now - jpegAt
        if (movieRec && age > 2500 && recTries < 2 && now - recTriedAt > 4000) {
            recTries++
            recTriedAt = now
            SpinDiag.log("Live picture stopped while recording: asking for it again")
            try {
                if (rx?.alive != true) { stopRx(); val r = Rx(STREAM_PORT, net); r.begin(); rx = r }
                getJson("/gopro/camera/stream/start?port=" + STREAM_PORT, 4000)
            } catch (_: Exception) { }
        }
        return if (f != null && age < 4000) f else null
    }

    private fun markGone() {
        movieBusy = false
        if (opened) { SpinDiag.disconnects++; SpinDiag.log("GoPro connection lost") }
        opened = false
        movieRec = false
        keepGen++
        stopRx()
    }

    private fun readBattery(): Int {
        try {
            val st = getJson("/gopro/camera/state", 4000).optJSONObject("status") ?: return -1
            val pct = st.optInt("70", -1)                    // status 70 = internal battery percentage
            if (pct in 0..100) return pct
            val bars = st.optInt("2", -1)                    // status 2 = battery bars (0..4)
            if (bars in 0..4) return bars * 25
        } catch (_: Exception) { }
        return -1
    }

    /** Keeps the camera awake and notices when it was unplugged. */
    private fun startKeep() {
        val gen = ++keepGen
        Thread({
            var fails = 0
            while (keepGen == gen && opened) {
                try { Thread.sleep(3000) } catch (_: InterruptedException) { }
                if (keepGen != gen || !opened) break
                // While it records, a HERO13 holds back its answers. Calling it gone then would lose the clip.
                if (movieRec || copying || movieBusy) { fails = 0; continue }      // a clip is being copied: a slow answer then does not mean the camera is gone
                try {
                    get("/gopro/camera/keep_alive", 2500)
                    fails = 0
                } catch (_: Exception) {
                    fails++
                    if (System.currentTimeMillis() - jpegAt < 3000L) fails = 0      // the picture still arrives: the camera is there
                    if (fails >= 3) { Log.i(TAG, "Camera stopped answering"); markGone(); break }
                }
            }
        }, "pb-gopro-keep").also { it.isDaemon = true; it.start() }
    }

    // ================================================================ recording to the camera's card (360 booth)
    //
    // The same way the laptop app does it (desktop/lib/cam-gopro.mjs): the camera records a normal video on its own card, at whatever
    // resolution and frame rate is set on the camera (so 60 / 120 / 240 fps slow motion works, which the live webcam picture
    // cannot do: it is 1080p at 30 fps), and when the spin ends the new clip is copied to the tablet over the same link.

    @Volatile private var movieRec = false
    @Volatile private var moviePrev: Set<String>? = null
    /** What is on the camera's card, as last read. */
    @Volatile private var known: Set<String>? = null
    @Volatile private var movieWasStreaming = false
    @Volatile private var copying = false

    /** Bytes of the clip copied so far, and its total size (0 until the camera says), while [movieStop] copies it to the tablet. */
    @Volatile var movieBytes = 0L
        private set
    @Volatile var movieTotal = 0L
        private set

    fun isRecording(): Boolean = movieRec

    private class MediaFile(val dir: String, val name: String, val created: Long) {
        val key: String get() = "$dir/$name"
    }

    private fun listMedia(): List<MediaFile> {
        val out = ArrayList<MediaFile>()
        val dirs = getJson("/gopro/media/list", 5000).optJSONArray("media") ?: return out
        for (i in 0 until dirs.length()) {
            val d = dirs.optJSONObject(i) ?: continue
            val dirName = d.optString("d", "")
            val files = d.optJSONArray("fs") ?: continue
            for (k in 0 until files.length()) {
                val fo = files.optJSONObject(k)
                val name = fo?.optString("n", "") ?: ""
                if (name.isNotEmpty()) out.add(MediaFile(dirName, name, fo?.optString("cre", "0")?.toLongOrNull() ?: 0L))
            }
        }
        return out
    }

    /**
     * Starts a video on the camera's own card. A HERO12 or newer goes on sending its viewfinder picture meanwhile. Webcam mode (older
     * models) cannot run during a recording, so that picture is switched off first; [movieStop] puts it back.
     */
    fun movieStart() {
        needOpen()
        movieWanted = true
        synchronized(lock) {
            movieWanted = false
            if (movieRec) return
            movieWasStreaming = rx?.alive == true
            var live = movieWasStreaming && liveDuringRecording()
            if (mode == "usb" && !live) {
                stopStream()
                try { Thread.sleep(350) } catch (_: InterruptedException) { }
            }
            // The list was read when the camera connected or after the last clip: reading it now, from a full card, would hold up the start.
            moviePrev = known ?: try { listMedia().map { it.key }.toHashSet() } catch (_: Exception) { null }
            // Make sure the camera is on its Video presets (a shutter press in Photo mode would take a photo, not a video).
            videoMode(live)
            try {
                live = pressShutter(live)
            } catch (e: Exception) {
                SpinDiag.startFailed++
                val card = storageProblem()
                SpinDiag.log("Recording NOT started: " + card.ifEmpty { e.message ?: e.javaClass.simpleName })
                if (movieWasStreaming) {
                    movieWasStreaming = false
                    try { startStream() } catch (_: Exception) { }
                }
                throw GoErr("CAPTURE", card.ifEmpty { "The GoPro would not start recording. Close any menu on its screen and try again. If it still will not, unplug its cable and plug it in again." })
            }
            movieLive = live
            recPictures = 0; recGapMs = 0L; recTries = 0; recTriedAt = 0L
            movieBusy = true
            movieRec = true
            SpinDiag.log("Recording started on the GoPro, live picture " + (if (live) "stays on" else "off"))
        }
    }

    /** What the camera says about itself. GoPro asks apps to send a command only when it is neither busy nor recording. */
    private class CamState(val busy: Boolean, val recording: Boolean, val group: Int) {
        override fun toString() = "busy $busy, recording $recording, preset group $group"
    }

    private fun camState(): CamState? = try {
        getJson("/gopro/camera/state", 2500).optJSONObject("status")?.let { CamState(it.optInt("8", 0) == 1, it.optInt("10", 0) == 1, it.optInt("96", 0)) }
    } catch (_: Exception) { null }

    /** Waits until the camera takes commands. A recording left running (the app was closed during it) is ended; its clip stays on the card. */
    private fun waitReady(ms: Long) {
        val end = System.currentTimeMillis() + ms
        var stopSent = false
        while (true) {
            val st = camState()
            if (st != null && !st.busy && !st.recording) break
            if (st != null && st.recording && !stopSent) {
                stopSent = true
                SpinDiag.log("The GoPro was still recording from before: ending that first")
                try { getJson("/gopro/camera/shutter/stop", 6000) } catch (_: Exception) { }
            }
            if (System.currentTimeMillis() >= end) break
            try { Thread.sleep(250) } catch (_: InterruptedException) { }
        }
        if (stopSent) moviePrev = try { listMedia().map { it.key }.toHashSet() } catch (_: Exception) { moviePrev }
    }

    /** null = it records. No answer at all does not have to mean no: then the camera's own state decides. */
    private fun shutterOn(): Exception? = try {
        getJson("/gopro/camera/shutter/start", 6000)
        null
    } catch (e: GoErr) { e } catch (e: Exception) { if (camState()?.recording == true) null else e }

    /**
     * Starts the recording and says whether the live picture goes on. A HERO12 was seen to refuse (HTTP 500) every start after the 360
     * screen had been closed and opened again, with and without the picture, until its cable was unplugged. So a refusal is followed by
     * what that does: wait until it is ready, picture off, then give up control of the camera and take it again.
     */
    private fun pressShutter(withPicture: Boolean): Boolean {
        val first = shutterOn() ?: return withPicture
        SpinDiag.startRefused++
        val st = camState()
        SpinDiag.log("The GoPro refused to start recording (" + (first.message ?: first.javaClass.simpleName) + " " + (st ?: "no state") + ")")
        if (st != null && (st.busy || st.recording)) {
            waitReady(6000)
            if (shutterOn() == null) { SpinDiag.log("It records after waiting for it"); return withPicture }
        }
        stopStream()
        try { Thread.sleep(400) } catch (_: InterruptedException) { }
        if (withPicture) {
            // It may not record with the picture on: record without it, as before 1.0.17.
            if (shutterOn() == null) {
                viewfinderFailed = true         // only when that helped; a full card, for example, has nothing to do with the picture
                SpinDiag.log("It records with the live picture off")
                return false
            }
        }
        if (storageProblem().let { it.isNotEmpty() && !it.contains("almost") }) throw first      // no card, or a full one: nothing below helps
        SpinDiag.log("Taking control of the GoPro again")
        fun ask(path: String) { try { getJson(path, 5000) } catch (_: Exception) { } }
        if (mode == "usb") {
            ask("/gopro/webcam/stop")
            ask("/gopro/webcam/exit")
            ask("/gopro/camera/control/wired_usb?p=0")
            try { Thread.sleep(600) } catch (_: InterruptedException) { }
            ask("/gopro/camera/control/wired_usb?p=1")
        }
        ask("/gopro/camera/presets/set_group?id=1000")
        try { Thread.sleep(500) } catch (_: InterruptedException) { }
        waitReady(6000)
        shutterOn()?.let { throw it }
        SpinDiag.log("It records after taking control again")
        return false
    }

    /** Puts the camera on its Video presets. With the live picture on only when needed, because changing presets makes it stop for a moment. */
    private fun videoMode(onlyIfNeeded: Boolean) {
        try {
            if (onlyIfNeeded) {
                val g = getJson("/gopro/camera/state", 2500).optJSONObject("status")?.optInt("96", 0) ?: 0
                if (g == 1000) return
            }
            getJson("/gopro/camera/presets/set_group?id=1000", 4000)
            try { Thread.sleep(250) } catch (_: InterruptedException) { }
        } catch (_: Exception) { }
    }

    /**
     * Stops the video, waits for the new clip to show up on the camera and copies it to [destDir] as [fileName].
     * Takes as long as the copy does (a 15 second 1080p clip is a few seconds over USB). Returns the finished file.
     * The clip is left on the camera's card too, as a back-up.
     */
    fun movieStop(destDir: File, fileName: String): File {
        needOpen()
        try {
            // A HERO13 was seen to hold its web server for a few seconds around the end of a recording, so a stop that gets no
            // answer is asked again (stopping twice does no harm); if none is answered the media list below still decides.
            try {
                for (n in 1..3) {
                    try { getJson("/gopro/camera/shutter/stop", 6000); break } catch (e: Exception) {
                        SpinDiag.log("Stop recording, try " + n + ": no answer (" + (e.message ?: e.javaClass.simpleName) + ")")
                        relink()
                        if (n < 3) { try { Thread.sleep(800) } catch (_: InterruptedException) { } }
                    }
                }
            } finally { movieRec = false }
            if (movieLive) {
                SpinDiag.log("Live picture while recording: " + recPictures + " pictures, longest stop " + recGapMs + " ms")
                if (recPictures < 5) SpinDiag.liveRecMissing++ else SpinDiag.liveRecGood++
            }
            try { Thread.sleep(450) } catch (_: InterruptedException) { }
            val prev = moviePrev
            var pick: MediaFile? = null
            val t0 = System.currentTimeMillis()
            while (System.currentTimeMillis() - t0 < 12000) {
                try {
                    val videos = listMedia().filter { VIDEO_RE.containsMatchIn(it.name) }
                    val fresh = if (prev != null) videos.filter { it.key !in prev } else videos
                    if (fresh.isNotEmpty()) {
                        // The newest one, by the camera's own time (names do not sort by age when H.264 and HEVC clips are mixed).
                        pick = fresh.last().let { l -> fresh.maxByOrNull { it.created }?.takeIf { it.created > l.created } ?: l }
                        known = videos.map { it.key }.toHashSet()
                        break
                    }
                } catch (_: Exception) { relink() }
                try { Thread.sleep(450) } catch (_: InterruptedException) { }
            }
            val clip = pick ?: throw GoErr("CAPTURE", "The GoPro stopped recording, but no new video appeared on it. " + storageProblem().ifEmpty { "Check its SD card and that it is in Video mode." })
            copying = true
            try { return copyClip(clip, destDir, fileName) } finally { copying = false }
        } finally {
            moviePrev = null
            if (movieWasStreaming && opened && movieLive) {
                movieWasStreaming = false
                // Usually it simply goes on. If it stopped at the end of the recording (no new picture for 1.2 s), start it again.
                val from = System.currentTimeMillis()
                while (rx?.alive == true && jpegAt < from && System.currentTimeMillis() - from < 1200L) {
                    try { Thread.sleep(40) } catch (_: InterruptedException) { }
                }
                if (jpegAt < from) {
                    SpinDiag.log("Live picture did not go on after the recording: starting it again")
                    try { synchronized(lock) { stopStream(); startStream() } } catch (_: Exception) { }
                }
            }
            if (movieWasStreaming && opened) {
                movieWasStreaming = false
                try { Thread.sleep(300) } catch (_: InterruptedException) { }
                try { synchronized(lock) { startStream() } } catch (_: Exception) { }
            }
            movieBusy = false
        }
    }

    /** What is wrong with the camera's SD card, or "". */
    private fun storageProblem(): String = try {
        val st = getJson("/gopro/camera/state", 4000).optJSONObject("status") ?: JSONObject()
        val left = st.optLong("54", -1L)       // KB
        when (st.optInt("33", 0)) {
            1 -> "The GoPro's SD card is full."
            2 -> "The GoPro has no SD card."
            3 -> "The GoPro's SD card has a problem: format it in the GoPro."
            else -> if (left in 0L..2_000_000L) "The GoPro's SD card is almost full." else ""
        }
    } catch (_: Exception) { "" }

    /** Read once after connecting: a warning for the operator, or "". Also reads the card's list, so the first spin starts quickly. */
    fun readiness(): String {
        if (!opened || movieRec || copying) return ""
        val out = ArrayList<String>()
        try { known = listMedia().map { it.key }.toHashSet() } catch (_: Exception) { }
        storageProblem().let { if (it.isNotEmpty()) out.add(it) }
        try {
            val st = getJson("/gopro/camera/state", 4000).optJSONObject("status") ?: JSONObject()
            if (st.optInt("6", 0) == 1) out.add("The GoPro is too hot: let it cool down.")
            if (st.optInt("70", 100) in 1..15) out.add("The GoPro's battery is almost empty.")
        } catch (_: Exception) { }
        return out.joinToString(" ")
    }

    /** Android said the GoPro's cable was pulled out: do not wait for the slow time-outs. */
    fun unplugged() {
        if (mode == "usb" && !movieRec && !copying && !movieBusy) markGone()
    }

    /** The USB network can come back under a new number after a short break: find the same camera again, so a clip is not lost. */
    private fun relink() {
        try {
            val f = detect() ?: return
            if (serial.isNotEmpty() && f.serial.isNotEmpty() && f.serial != serial) return
            host = f.host; net = f.network; mode = f.mode
        } catch (_: Exception) { }
    }

    /**
     * Camera settings that matter for the picture, for Diagnostics (numbers as in the Open GoPro documentation). Asks the camera, so not
     * for the main thread.
     */
    fun diagLines(): List<String> {
        if (!opened) return listOf("GoPro: not connected" + (usbProblem()?.let { ". $it" } ?: ""))
        val out = ArrayList<String>()
        out.add("GoPro: $name, firmware $firmware, by $mode, picture " + (if (jpegAt > 0L) "${System.currentTimeMillis() - jpegAt} ms old" else "none"))
        if (movieRec || copying) { out.add("GoPro is recording or copying"); return out }
        try {
            val j = getJson("/gopro/camera/state", 4000)
            val st = j.optJSONObject("status") ?: JSONObject()
            val se = j.optJSONObject("settings") ?: JSONObject()
            val flicker = when (val v = se.optInt("134", -1)) { 0, 2 -> "60Hz"; 1, 3 -> "50Hz"; else -> "value $v" }
            out.add("battery " + st.optInt("70", -1) + "%, too hot " + (st.optInt("6", 0) == 1) + ", SD space " + (st.optLong("54", 0L) / 1024L / 1024L) + " GB")
            out.add("resolution setting " + se.optInt("2", -1) + ", frame rate setting " + se.optInt("3", -1) + ", Anti-Flicker " + flicker + ", Auto Power Off setting " + se.optInt("59", -1))
        } catch (e: Exception) {
            out.add("GoPro did not answer: " + (e.message ?: e.javaClass.simpleName))
        }
        return out
    }

    /** Copies one clip from the camera into [destDir]; a half-copied clip is never left under the final name. */
    private fun copyClip(clip: MediaFile, destDir: File, fileName: String): File {
        destDir.mkdirs()
        val finalFile = File(destDir, fileName)
        val part = File(destDir, "$fileName.part")
        var last: Exception? = null
        for (attempt in 1..3) {
            val n = net
            val url = URL("http://" + host + ":" + HTTP_PORT + "/videos/DCIM/" + Uri.encode(clip.dir) + "/" + Uri.encode(clip.name))
            val t0 = System.currentTimeMillis()
            movieBytes = 0L
            movieTotal = 0L
            val c = (if (n != null) n.openConnection(url) else url.openConnection()) as HttpURLConnection
            c.connectTimeout = 5000
            c.readTimeout = 20000
            c.useCaches = false
            c.setRequestProperty("Connection", "close")
            try {
                val code = c.responseCode
                if (code >= 400) throw GoErr("CAPTURE", "The GoPro refused the clip download (HTTP " + code + ").")
                movieTotal = c.contentLengthLong.coerceAtLeast(0L)
                c.inputStream.use { ins ->
                    part.outputStream().use { os ->
                        val buf = ByteArray(65536)
                        while (true) {
                            val r = ins.read(buf)
                            if (r < 0) break
                            os.write(buf, 0, r)
                            movieBytes += r
                        }
                    }
                }
                if (movieBytes < 1024L) throw GoErr("CAPTURE", "The GoPro sent an empty video.")
                if (movieTotal > 0L && movieBytes < movieTotal) throw GoErr("CAPTURE", "The clip copy from the GoPro was cut short.")
                if (finalFile.exists()) finalFile.delete()
                if (!part.renameTo(finalFile)) throw GoErr("CAPTURE", "The clip could not be saved on the tablet.")
                SpinDiag.log("Clip copied: " + (movieBytes / 1024) + " KB in " + (System.currentTimeMillis() - t0) + " ms")
                return finalFile
            } catch (e: Exception) {
                last = e
                try { part.delete() } catch (_: Exception) { }
                SpinDiag.log("Clip copy, try " + attempt + " failed: " + (e.message ?: e.javaClass.simpleName))
                relink()
                if (attempt < 3) { try { Thread.sleep(1000) } catch (_: InterruptedException) { } }
            } finally {
                c.disconnect()
            }
        }
        throw (last as? GoErr) ?: GoErr("CAPTURE", "The clip could not be copied from the GoPro: " + (last?.message ?: "unknown error"))
    }

    // ================================================================ live view

    private fun startStream() {
        val r0 = rx
        if (r0 != null && r0.alive && jpeg != null) return
        if (mode == "usb" && wantsViewfinder()) {
            try {
                runStream(true)
                return
            } catch (e: Exception) {
                viewfinderFailed = true
                SpinDiag.log("Viewfinder picture did not start (" + (e.message ?: e.javaClass.simpleName) + "): using webcam mode, the picture will stand still while it records")
                try { getJson("/gopro/camera/stream/stop", 3000) } catch (_: Exception) { }
            }
        }
        runStream(mode != "usb")
    }

    private fun runStream(vf: Boolean) {
        stopRx()
        jpeg = null
        jpegAt = 0L
        viewfinder = vf
        val r = Rx(STREAM_PORT, net)
        r.begin()
        rx = r
        try {
            if (vf && mode == "usb") {
                var st = 0
                try { st = getJson("/gopro/webcam/status", 4000).optInt("status", 0) } catch (_: Exception) { }
                if (st >= 2) { try { getJson("/gopro/webcam/stop", 5000) } catch (_: Exception) { } }
                if (st >= 1) { try { getJson("/gopro/webcam/exit", 5000); Thread.sleep(300) } catch (_: Exception) { } }
                videoMode(true)
                try {
                    getJson("/gopro/camera/stream/start?port=" + STREAM_PORT, 6000)
                } catch (_: Exception) {        // left running by an earlier app: stop it and start again
                    try { getJson("/gopro/camera/stream/stop", 4000) } catch (_: Exception) { }
                    Thread.sleep(400)
                    getJson("/gopro/camera/stream/start?port=" + STREAM_PORT, 6000)
                }
            } else if (mode == "usb") {
                // The camera's webcam mode: leave any earlier stream, enter preview, then start at 1080p with the Linear lens.
                var st = 0
                try { st = getJson("/gopro/webcam/status", 4000).optInt("status", 0) } catch (_: Exception) { }
                if (st >= 2) { try { getJson("/gopro/webcam/stop", 6000); Thread.sleep(400) } catch (_: Exception) { } }
                try { getJson("/gopro/webcam/preview", 8000); Thread.sleep(300) } catch (_: Exception) { }
                val j = getJson("/gopro/webcam/start?res=" + RES_1080 + "&fov=" + FOV_LINEAR + "&port=" + STREAM_PORT + "&protocol=TS", 10000)
                val code = j.optInt("error", 0)
                if (code > 0) throw GoErr("ERROR", "The GoPro would not start its webcam picture: " + webcamError(code) + ".")
            } else {
                getJson("/gopro/camera/stream/start?port=" + STREAM_PORT, 8000)
            }
            val t0 = System.currentTimeMillis()
            while (jpeg == null && System.currentTimeMillis() - t0 < (if (vf && mode == "usb") 9000 else 14000)) {
                if (movieWanted) return
                if (!r.alive) throw GoErr("ERROR", "The tablet could not decode the GoPro picture" + (if (r.err.isNotEmpty()) " (" + r.err + ")" else "") + ".")
                Thread.sleep(120)
            }
            if (jpeg == null && !movieWanted) throw GoErr("ERROR", "The GoPro started, but no picture reached the tablet. Close photobooth4u and any other app that uses the GoPro, unplug and replug it, then try again.")
            if (jpeg != null) SpinDiag.log("Live picture: " + (if (vf) "viewfinder" else "webcam mode"))
        } catch (e: Exception) {
            stopRx()
            throw e
        }
    }

    private fun stopStream() {
        stopRx()
        try {
            if (mode == "usb" && !viewfinder) { getJson("/gopro/webcam/stop", 5000); getJson("/gopro/webcam/exit", 5000) }
            else getJson("/gopro/camera/stream/stop", 5000)
        } catch (_: Exception) { }
    }

    private fun stopRx() {
        val r = rx
        rx = null
        r?.stop()
    }

    /**
     * Receives the camera's UDP video and shows it. Three threads, so none of them ever holds up the one that empties the network buffer
     * (before 1.0.16 one thread did everything; while it made a JPEG the buffer could overflow, and lost data gives broken pictures):
     *  1. receive: takes the packets and puts the pictures together
     *  2. decode:  lets only good pictures through ([GoProPictureGate]) and decodes them
     *  3. jpeg:    turns the newest decoded picture into a JPEG
     */
    private inner class Rx(val port: Int, val network: Network?) {
        @Volatile var alive = true
        @Volatile var err = ""
        private var sock: DatagramSocket? = null
        private val queue = ArrayBlockingQueue<GoProPicture>(QUEUE_MAX)
        private val queueLoss = AtomicBoolean(false)
        private val newest = ArrayBlockingQueue<Yuv>(1)

        fun begin() {
            val s = DatagramSocket(null as SocketAddress?)
            try {
                s.reuseAddress = true
                try { network?.bindSocket(s) } catch (_: Exception) { }
                try { s.receiveBufferSize = 4 shl 20 } catch (_: Exception) { }
                s.bind(InetSocketAddress(port))
                s.soTimeout = 1000
                SpinDiag.receiveBuffer = try { s.receiveBufferSize } catch (_: Exception) { 0 }
            } catch (e: Exception) {
                try { s.close() } catch (_: Exception) { }
                throw GoErr("ERROR", "The tablet could not listen for the GoPro picture on port " + port + ": " + (e.message ?: e.javaClass.simpleName))
            }
            sock = s
            Thread({ receive(s) }, "pb-gopro-rx").also { it.isDaemon = true; it.start() }
            Thread({ decode() }, "pb-gopro-dec").also { it.isDaemon = true; it.start() }
            Thread({ jpegs() }, "pb-gopro-jpg").also { it.isDaemon = true; it.start() }
        }

        fun stop() {
            alive = false
            try { sock?.close() } catch (_: Exception) { }
        }

        private fun receive(s: DatagramSocket) {
            try { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_DISPLAY) } catch (_: Throwable) { }
            val demux = GoProTsDemux()
            val buf = ByteArray(2048)
            val pkt = DatagramPacket(buf, buf.size)
            var packetsSeen = 0L
            var gapsSeen = 0L
            try {
                while (alive) {
                    pkt.length = buf.size
                    try { s.receive(pkt) } catch (_: SocketTimeoutException) { continue }
                    demux.feed(buf, pkt.length) { p ->
                        SpinDiag.pictures++
                        if (!queue.offer(p)) {              // the decoder fell far behind: start again at the next full picture
                            queue.clear()
                            queueLoss.set(true)
                            SpinDiag.overflows++
                        }
                        val n = queue.size
                        if (n > SpinDiag.queueMax) SpinDiag.queueMax = n
                        SpinDiag.packets += demux.packets - packetsSeen; packetsSeen = demux.packets
                        SpinDiag.gaps += demux.gaps - gapsSeen; gapsSeen = demux.gaps
                    }
                }
            } catch (e: Exception) {
                if (alive) { err = e.message ?: e.javaClass.simpleName; SpinDiag.log("GoPro picture stopped: " + err) }
            } finally {
                alive = false
                try { s.close() } catch (_: Exception) { }
            }
        }

        private fun decode() {
            val gate = GoProPictureGate()
            var dec = Decoder()
            var errors = 0
            var holdsSeen = 0L
            var forcedSeen = 0L
            var lastNote = System.currentTimeMillis()
            var notePictures = SpinDiag.pictures
            var noteHolds = SpinDiag.holds
            try {
                while (alive) {
                    val p = queue.poll(500, TimeUnit.MILLISECONDS)
                    val now = System.currentTimeMillis()
                    if (p != null) {
                        if (queueLoss.getAndSet(false)) gate.loss(now)
                        val kind = GoProPictureGate.kind(p.data, p.h264)
                        if (gate.accept(p, kind, now) && (dec.started() || kind == GoProPictureGate.KEY_WITH_SETTINGS)) {
                            try {
                                if (!dec.put(p) { alive }) { SpinDiag.decoderBusy++; gate.loss(now) }
                                errors = 0
                            } catch (e: Exception) {        // a decoder that failed is replaced; the new one starts at the next full picture
                                SpinDiag.decoderErrors++
                                SpinDiag.log("GoPro picture decoder error: " + (e.message ?: e.javaClass.simpleName))
                                dec.release()
                                if (++errors >= 5) throw e
                                dec = Decoder()
                                gate.loss(now)
                            }
                        }
                        SpinDiag.holds += gate.holds - holdsSeen; holdsSeen = gate.holds
                        SpinDiag.forced += gate.forced - forcedSeen; forcedSeen = gate.forced
                        if (gate.keyGapMs > 0) SpinDiag.keyGapMs = gate.keyGapMs
                    }
                    if (now - lastNote > 30000L) {
                        if (SpinDiag.holds > noteHolds) SpinDiag.log("GoPro picture: data lost " + (SpinDiag.holds - noteHolds) + " times in " + (SpinDiag.pictures - notePictures) + " pictures")
                        lastNote = now; notePictures = SpinDiag.pictures; noteHolds = SpinDiag.holds
                    }
                }
            } catch (e: Exception) {
                if (alive) err = e.message ?: e.javaClass.simpleName
            } finally {
                stop()
                dec.release()
            }
        }

        private fun jpegs() {
            try {
                while (alive) {
                    val y = newest.poll(500, TimeUnit.MILLISECONDS) ?: continue
                    val out = ByteArrayOutputStream(y.w * y.h / 4)
                    if (YuvImage(y.nv21, ImageFormat.NV21, y.w, y.h, null).compressToJpeg(Rect(0, 0, y.w, y.h), 90, out) && alive) {
                        if (movieRec) { recPictures++; if (jpegAt > 0L && y.at - jpegAt > recGapMs) recGapMs = y.at - jpegAt }
                        jpeg = out.toByteArray()
                        jpegAt = y.at        // when it was taken, so a photo is never a picture from before the button
                        SpinDiag.shown++
                    }
                }
            } catch (e: Exception) {
                if (alive) SpinDiag.log("GoPro picture could not be converted: " + (e.message ?: e.javaClass.simpleName))
                stop()
            }
        }

        /** The tablet's video decoder. */
        private inner class Decoder {
            private var codec: MediaCodec? = null
            private var ptsUs = 0L
            private var lastTakenAt = 0L
            private val info = MediaCodec.BufferInfo()

            fun started(): Boolean = codec != null

            /** False when the decoder had no room for the picture: it was not decoded, so the ones after it would come out broken. */
            fun put(p: GoProPicture, go: () -> Boolean): Boolean {
                val c = codec ?: create(p.h264)
                var i = -1
                val until = System.currentTimeMillis() + 600L
                while (i < 0 && go() && System.currentTimeMillis() < until) {
                    i = c.dequeueInputBuffer(10000)
                    drain(c)
                }
                if (i < 0) return false
                val ib = c.getInputBuffer(i)
                if (ib == null || ib.capacity() < p.data.size) {
                    c.queueInputBuffer(i, 0, 0, ptsUs, 0)
                    return false
                }
                ib.clear()
                ib.put(p.data)
                c.queueInputBuffer(i, 0, p.data.size, ptsUs, 0)
                ptsUs += 33333L
                drain(c)
                return true
            }

            private fun create(h264: Boolean): MediaCodec {
                val mime = if (h264) "video/avc" else "video/hevc"
                val fmt = MediaFormat.createVideoFormat(mime, 1920, 1080)
                fmt.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 2 * 1024 * 1024)
                try { fmt.setInteger("low-latency", 1) } catch (_: Exception) { }
                val c = MediaCodec.createDecoderByType(mime)
                codec = c
                c.configure(fmt, null, null, 0)
                c.start()
                return c
            }

            private fun drain(c: MediaCodec) {
                while (true) {
                    val o = c.dequeueOutputBuffer(info, 0)
                    if (o >= 0) {
                        val now = System.currentTimeMillis()
                        if (info.size > 0 && now - lastTakenAt >= (if (viewfinder && liveWhileRecording) LIVE_FRAME_GAP_MS else MIN_FRAME_GAP_MS) && newest.isEmpty()) {
                            try {
                                val img = c.getOutputImage(o)
                                if (img != null) {
                                    try {
                                        val y = copyYuv(img)
                                        if (y != null && newest.offer(y)) lastTakenAt = now
                                    } finally {
                                        img.close()
                                    }
                                }
                            } catch (e: Exception) {
                                Log.w(TAG, "could not read a picture", e)
                            }
                        }
                        c.releaseOutputBuffer(o, false)
                    } else if (o == MediaCodec.INFO_TRY_AGAIN_LATER) {
                        break
                    }
                }
            }

            fun release() {
                val c = codec
                codec = null
                if (c != null) {
                    try { c.stop() } catch (_: Exception) { }
                    try { c.release() } catch (_: Exception) { }
                }
            }
        }
    }

    private class Yuv(val nv21: ByteArray, val w: Int, val h: Int) { val at = System.currentTimeMillis() }

    /** Copies a decoded picture out of the decoder's buffer (row by row, so the decoder gets the buffer back quickly). */
    private fun copyYuv(img: Image): Yuv? {
        val crop = img.cropRect
        val w = crop.width() and 1.inv()
        val h = crop.height() and 1.inv()
        val planes = img.planes
        if (w <= 0 || h <= 0 || planes.size < 3) return null
        val nv21 = ByteArray(w * h * 3 / 2)
        val yp = planes[0]
        val yb = yp.buffer
        var o = 0
        for (r in 0 until h) {
            val base = (crop.top + r) * yp.rowStride + crop.left * yp.pixelStride
            if (yp.pixelStride == 1) {
                yb.position(base)
                yb.get(nv21, o, w)
            } else {
                for (x in 0 until w) nv21[o + x] = yb.get(base + x * yp.pixelStride)
            }
            o += w
        }
        val up = planes[1]
        val vp = planes[2]
        val ub = up.buffer
        val vb = vp.buffer
        val us = up.pixelStride
        val vs = vp.pixelStride
        val half = w / 2
        val uRow = ByteArray((half - 1) * us + 1)
        val vRow = ByteArray((half - 1) * vs + 1)
        for (r in 0 until h / 2) {
            ub.position((crop.top / 2 + r) * up.rowStride + (crop.left / 2) * us)
            ub.get(uRow)
            vb.position((crop.top / 2 + r) * vp.rowStride + (crop.left / 2) * vs)
            vb.get(vRow)
            for (x in 0 until half) {
                nv21[o++] = vRow[x * vs]
                nv21[o++] = uRow[x * us]
            }
        }
        return Yuv(nv21, w, h)
    }
}
