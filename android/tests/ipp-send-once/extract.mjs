// Takes the real IPP functions out of NetPrintBridge.kt and puts them in a class that talks to a pretend printer (Main.kt), so the test runs
// the app's own code without Android. usage: node extract.mjs NetPrintBridge.kt out.kt
import { readFileSync, writeFileSync } from 'node:fs';
const [, , from, to] = process.argv;
const src = readFileSync(from, 'utf8');
const lines = src.split(/\r?\n/);
const need = ['Entry', 'Opts', 'IppAttempt', 'Reply', 'NetFail', 'mediaSizeMm', 'awaitSelphyIppIdle', 'sendIppJob', 'selphyCpModelRx', 'isSelphy', 'selphyMedia',
  'jpegAtDpi', 'ippGetAttributes', 'ippGetJobAttributes', 'indexOfCrlf', 'indexOfHeaderEnd', 'skip100Continue', 'decodeChunked', 'parseReply', 'ippPaths', 'fetchAttrs',
  'fetchAttrsOnce', 'formatPrinterReasons', 'queryPrinterStateReasons', 'ippPrintJob', 'ippUri', 'parseIppGrouped', 'parseIpp', 'extractJobId', 'extractUnsupported',
  'extractStatusMessage', 'ippStatusName', 'ippValText'];
const maybe = ['NoReply', 'MAY_HAVE_PRINTED', 'sendSelphyOnce', 'queryPrinterState'];          // not in versions before the fix
const out = [];
for (const name of [...need, ...maybe]) {
  const rx = new RegExp('^    (?:private |internal )?(?:data )?(?:fun|val|class) ' + name + '\\b');
  const i = lines.findIndex((l) => rx.test(l));
  if (i < 0) { if (need.includes(name) && name !== 'parseIpp') throw new Error('NetPrintBridge.kt has no ' + name); continue; }
  let depth = 0, j = i;
  for (; j < lines.length; j++) {
    for (const ch of lines[j].replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'(?:[^'\\]|\\.)'/g, "' '").replace(/\/\/.*$/, '')) { if (ch === '{' || ch === '(') depth++; else if (ch === '}' || ch === ')') depth--; }
    if (depth === 0 && (lines[j] === '    }' || !/[=,+]\s*$|->\s*$/.test(lines[j].replace(/\/\/.*$/, '')) && !/^\s{8,}[?:.+]/.test(lines[j + 1] || ''))) break;
  }
  out.push(lines.slice(i, j + 1).join('\n'));
}
const quiet = /class NoReply/.test(src) ? 'NoReply("Printer did not respond to status request.")' : 'IllegalStateException("Printer did not respond to status request.")';
writeFileSync(to, `package com.photobooth4u.booth
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
class UsbDevice
object Log { fun i(t: String, m: String) {}; fun w(t: String, m: String, e: Throwable? = null) {} }
object EpsonLModels { fun isKnown(d: UsbDevice) = false }
object CanonSelphyJob { fun bleedJpeg(j: ByteArray, w: Double, h: Double) = j }
/** The app's own code, with the pretend printer on its USB port. */
class AppUnderTest(private val printer: PretendPrinter) {
    private val TAG = "PBNet"
    private val pool = Executors.newSingleThreadExecutor { r -> Thread(r).also { it.isDaemon = true } }
    private fun watchIppJob(e: Entry, path: String, jobId: Int) {}
    private fun usbIsSelphy(d: UsbDevice) = true
    private fun jpegToPdf(j: ByteArray, w: Double, h: Double) = j
    private fun pwgPage(e: Entry, j: ByteArray, w: Double, h: Double, o: Opts, mt: String = "", n: String? = null): ByteArray = throw IllegalStateException("This printer's raster mode (rgb_8) isn't supported yet.")
    private fun doPost(e: Entry, path: String, body: ByteArray, replyMs: Long = 90_000L): Reply {
        val raw = printer.request(path, body) ?: throw ${quiet}
        return parseReply(raw)
    }
${out.join('\n\n')}

    private val e = Entry("usb:1").also { it.usbDev = UsbDevice(); it.ippPort = 1; it.name = "Canon SELPHY CP1500 (USB)" }
    val report: String get() = e.lastAttempts.joinToString("\\n") + "\\n" + e.lastSent
    /** The same loop as printIpp: every copy is a job of its own. Returns the error, or null. */
    fun print(copies: Int): String? = try {
        for (c in 1..copies) {
            val (jid, path) = sendIppJob(e, "job", ByteArray(5000) { 7 }, 101.6, 152.4, Opts("", "", "", false, 0))
            if (c < copies) awaitSelphyIppIdle(e, path, jid)
        }
        null
    } catch (ex: Exception) { ex.message }
}
`);
