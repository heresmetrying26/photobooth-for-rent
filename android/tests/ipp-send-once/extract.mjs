// Takes the app's real printing functions out of NetPrintBridge.kt and puts them in a class with a pretend USB port (Usb.kt) and a pretend
// clock, so the test runs the app's own code without Android and without waiting. usage: node extract.mjs NetPrintBridge.kt out.kt
import { readFileSync, writeFileSync } from 'node:fs';
const [, , from, to] = process.argv;
const src = readFileSync(from, 'utf8');
const lines = src.split(/\r?\n/);
const need = ['Entry', 'Opts', 'IppAttempt', 'Reply', 'NetFail', 'printIpp', 'decode', 'mediaSizeMm', 'awaitSelphyIppIdle', 'awaitIppJobComplete', 'sendIppJob', 'selphyCpModelRx',
  'isSelphy', 'selphyMedia', 'jpegAtDpi', 'usbDeviceLocks', 'usbLockFor', 'usbIfaces', 'hasBulkPair', 'usbIppIface', 'usbSession', 'usbWrite', 'usbPost', 'doPost', 'ippGetAttributes',
  'ippGetJobAttributes', 'indexOfCrlf', 'indexOfHeaderEnd', 'skip100Continue', 'decodeChunked', 'httpComplete', 'parseReply', 'ippPaths', 'fetchAttrs', 'fetchAttrsOnce',
  'formatPrinterReasons', 'queryPrinterStateReasons', 'ippPrintJob', 'ippUri', 'parseIppGrouped', 'extractJobId', 'extractUnsupported', 'extractStatusMessage', 'ippStatusName', 'ippValText'];
const maybe = ['NoReply', 'MAY_HAVE_PRINTED', 'sendSelphyOnce', 'queryPrinterState', 'usbUnanswered', 'usbRequestNo', 'ippRequestNo'];          // not in versions before the fix
const out = [];
for (const name of [...need, ...maybe]) {
  const rx = new RegExp('^    (?:private |internal )?(?:data )?(?:fun|val|class) (?:<T> )?' + name + '\\b');
  const i = lines.findIndex((l) => rx.test(l));
  if (i < 0) { if (need.includes(name)) throw new Error('NetPrintBridge.kt has no ' + name); continue; }
  let depth = 0, j = i;
  for (; j < lines.length; j++) {
    for (const ch of lines[j].replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'(?:[^'\\]|\\.)'/g, "' '").replace(/\/\/.*$/, '')) { if (ch === '{' || ch === '(') depth++; else if (ch === '}' || ch === ')') depth--; }
    if (depth === 0 && (lines[j] === '    }' || !/[=,+]\s*$|->\s*$|\b(?:else|or|and)\s*$/.test(lines[j].replace(/\/\/.*$/, '')) && !/^\s{8,}[?:.+]/.test(lines[j + 1] || '') && !(name === 'doPost' && j === i))) break;
  }
  out.push(lines.slice(i, j + 1).join('\n'));
}
const code = out.join('\n\n').replace(/System\.currentTimeMillis\(\)/g, 'Clock.now').replace(/Thread\.sleep\(/g, 'Clock.sleep(');
writeFileSync(to, `package com.photobooth4u.booth
import java.io.ByteArrayOutputStream
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONArray
import org.json.JSONObject
/** The app's own code on a pretend USB port. */
class AppUnderTest(port: UsbPort) {
    private val TAG = "PBNet"
    private class Now { fun execute(job: () -> Unit) = job() }
    private val pool = Now()
    private val usb: UsbManager? = UsbManager(port)
    private val found = ConcurrentHashMap<String, Entry>()
    private fun watchIppJob(e: Entry, path: String, jobId: Int) {}
    private fun usbIsSelphy(d: UsbDevice) = true
    private fun jpegToPdf(j: ByteArray, w: Double, h: Double) = j
    private fun pwgPage(e: Entry, j: ByteArray, w: Double, h: Double, o: Opts, mt: String = "", n: String? = null): ByteArray = throw IllegalStateException("This printer's raster mode (rgb_8) isn't supported yet.")
    // Wi-Fi only: not reached with a USB printer.
    private fun post(ip: String, port: Int, path: String, body: ByteArray, connectTimeoutMs: Int = 5000, readTimeoutMs: Int = 90_000): Reply = throw NotImplementedError()
    private fun probeInto(e: Entry, ms: Int) {}
    private fun open(ip: String, port: Int, ms: Int) = false
    private class Net(val addr: java.net.InetAddress, val prefix: Int)
    private fun currentNets() = emptyList<Net>()
    private fun matchLocalNet(ip: String): String? = null

${code}

    private val entry = Entry("usb:1").also { it.usbDev = UsbDevice(); it.ippPort = 1; it.name = "Canon SELPHY CP1500 (USB)" }
    private fun usbEntry(id: String) = entry
    var result: JSONObject = JSONObject()
    private fun deliver(r: JSONObject) { result = r }
    val report: String get() = entry.lastAttempts.joinToString("\\n")
}
`);
