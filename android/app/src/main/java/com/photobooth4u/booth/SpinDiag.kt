package com.photobooth4u.booth

import android.content.Context
import android.os.Build
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Diagnostics of the 360 screen (Settings > Diagnostics): a short log of what the GoPro, the recordings and the renders did, kept in a
 * file so it survives a crash or a restart, plus the counters of the GoPro's live picture. The client sends it to us from the app.
 * Never put in here: access codes, licence text, Wi-Fi names or passwords, event or guest names, the GoPro's serial number.
 */
object SpinDiag {
    private const val TAG = "PB360Diag"
    private const val MAX_FILE = 160L * 1024L
    private val lock = Any()
    private var file: File? = null
    private var crashHooked = false

    // Live picture counters since the app was started
    @Volatile var pictures = 0L
    @Volatile var shown = 0L
    @Volatile var packets = 0L
    @Volatile var gaps = 0L
    @Volatile var holds = 0L
    @Volatile var forced = 0L
    @Volatile var overflows = 0L
    @Volatile var decoderBusy = 0L
    @Volatile var decoderErrors = 0L
    @Volatile var restarts = 0L
    @Volatile var disconnects = 0L
    @Volatile var keyGapMs = 0L
    @Volatile var queueMax = 0
    @Volatile var receiveBuffer = 0
    // Recordings and renders
    @Volatile var clips = 0
    @Volatile var liveRecGood = 0         // recordings during which the live picture went on
    @Volatile var liveRecMissing = 0      // ... during which it should have, but stopped
    @Volatile var clipErrors = 0
    @Volatile var startRefused = 0        // the GoPro said no to a recording the first time
    @Volatile var startFailed = 0         // ... and also after everything the app tries then
    @Volatile var renders = 0
    @Volatile var renderErrors = 0

    fun init(ctx: Context) {
        synchronized(lock) {
            if (file == null) file = File(File(ctx.applicationContext.filesDir, "diag").apply { mkdirs() }, "spin360.log")
            if (!crashHooked) {
                crashHooked = true
                val before = Thread.getDefaultUncaughtExceptionHandler()
                Thread.setDefaultUncaughtExceptionHandler { t, e ->
                    try { log("CRASH in " + t.name + ": " + Log.getStackTraceString(e).take(3000)) } catch (_: Throwable) { }
                    before?.uncaughtException(t, e)
                }
            }
        }
    }

    fun log(msg: String) {
        Log.i(TAG, msg)
        synchronized(lock) {
            val f = file ?: return
            try {
                if (f.length() > MAX_FILE) {       // keep the newer half
                    val keep = f.readText().takeLast((MAX_FILE / 2).toInt())
                    f.writeText(keep.substringAfter('\n'))
                }
                f.appendText(SimpleDateFormat("MM-dd HH:mm:ss", Locale.US).format(Date()) + "  " + msg + "\n")
            } catch (_: Exception) { }
        }
    }

    private fun lines(max: Int): String = synchronized(lock) {
        try { file?.takeIf { it.exists() }?.readLines()?.takeLast(max)?.joinToString("\n") ?: "" } catch (_: Exception) { "" }
    }

    /** What the numbers mean, in plain words. */
    fun verdict(goproMode: Boolean, connected: Boolean): String {
        val out = ArrayList<String>()
        if (goproMode && !connected) out.add("⚠ The GoPro is not connected right now.")
        if (disconnects > 0) out.add("⚠ The GoPro connection dropped $disconnects time${if (disconnects == 1L) "" else "s"}. Try another USB-C data cable or port, and set Auto Power Off to Never.")
        val lost = holds + overflows
        if (pictures > 0) {
            when {
                lost == 0L -> out.add("✓ GoPro live picture: no data lost.")
                lost * 200 < pictures -> out.add("✓ GoPro live picture: a little data was lost ($lost times). The app held the last good picture.")
                else -> out.add("⚠ GoPro live picture: data was lost $lost times. Use a short, good USB-C data cable straight into the tablet, not through a hub.")
            }
        }
        if (liveRecGood > 0) out.add("✓ The live picture stayed on during $liveRecGood recording${if (liveRecGood == 1) "" else "s"}.")
        if (liveRecMissing > 0) out.add("⚠ The live picture stopped during $liveRecMissing recording${if (liveRecMissing == 1) "" else "s"}. The videos are not affected. Update the GoPro's firmware.")
        if (decoderErrors > 0) out.add("⚠ The tablet's video decoder had $decoderErrors error${if (decoderErrors == 1L) "" else "s"}.")
        if (startFailed > 0) out.add("⚠ The GoPro would not start $startFailed recording${if (startFailed == 1) "" else "s"}. Unplug its cable, plug it in again, and set Auto Power Off to Never.")
        if (startRefused > startFailed) (startRefused - startFailed).let { n -> out.add("✓ The GoPro first refused to start $n recording${if (n == 1) "" else "s"}. The app tried again and it recorded.") }
        if (clipErrors > 0) out.add("⚠ $clipErrors recording${if (clipErrors == 1) "" else "s"} could not be saved from the GoPro.")
        if (renderErrors > 0) out.add("⚠ $renderErrors video${if (renderErrors == 1) "" else "s"} could not be rendered with effects.")
        if (out.isEmpty()) out.add("✓ No problems noted yet. Record one test spin, then check again.")
        return out.joinToString("\n")
    }

    fun report(app: String, state: List<String>, goproMode: Boolean, connected: Boolean): String = buildString {
        append("360 DIAGNOSTICS\n").append(SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())).append('\n')
        append(app).append('\n')
        append(Build.MANUFACTURER).append(' ').append(Build.MODEL).append(", Android ").append(Build.VERSION.RELEASE).append(" (").append(Build.VERSION.SDK_INT).append(")\n\n")
        append("SUMMARY\n").append(verdict(goproMode, connected)).append("\n\n")
        append("NOW\n")
        for (s in state) append(s).append('\n')
        append("\nGOPRO LIVE PICTURE (since the app started)\n")
        append("pictures ").append(pictures).append(", shown ").append(shown).append(", packets ").append(packets).append('\n')
        append("lost data ").append(gaps).append(", held ").append(holds).append(", held too long ").append(forced).append(", queue full ").append(overflows).append('\n')
        append("decoder busy ").append(decoderBusy).append(", decoder errors ").append(decoderErrors).append('\n')
        append("picture restarts ").append(restarts).append(", disconnects ").append(disconnects).append('\n')
        append("full picture every ").append(keyGapMs).append(" ms, longest queue ").append(queueMax).append(", receive buffer ").append(receiveBuffer / 1024).append(" KB\n")
        append("\nVIDEOS\n")
        append("live picture during recordings: good ").append(liveRecGood).append(", stopped ").append(liveRecMissing).append('\n')
        append("GoPro clips ").append(clips).append(" (failed ").append(clipErrors).append("), starts refused ").append(startRefused).append(" (failed ").append(startFailed).append("), renders ").append(renders).append(" (failed ").append(renderErrors).append(")\n")
        append("\nLOG\n").append(lines(250)).append('\n')
    }
}
