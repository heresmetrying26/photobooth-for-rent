package com.photobooth4u.booth

import java.io.ByteArrayOutputStream
import kotlin.system.exitProcess

/** How the pretend CP1500 behaves. sheets = what would be on the table. */
class PretendPrinter(
    val answersPrint: String = "ok",          // what it says to a photo: ok, refuse, unreadable, empty, silent, http500
    val printsAnyway: Boolean = false,        // it prints the photo whatever it answered
    val knowsCheck: Boolean = true,           // Validate-Job
    val refuses: (Ask) -> Boolean = { false },
    val printsRefused: Boolean = false,       // a photo it refuses still comes out
    val copiesDefault: Int = 1,
    var busyFor: Int = 0,                     // the sheet before this one: that many questions about its state until it is done
    val stopped: Boolean = false
) {
    class Ask(val op: Int, val copies: Int, val named: String, val scaling: String, val hasPage: Boolean, val docBytes: Int)
    var sheets = 0
    var photos = 0
    private var printing = 0
    private var job = 0

    fun request(path: String, b: ByteArray): ByteArray? {
        val a = read(b)
        if (a.op == 0x000B) {                                         // Get-Printer-Attributes
            val st = if (stopped) 5 else if (busyFor > 0) { busyFor--; 4 } else if (printing > 0) 4 else 3
            return http(ipp(0, attrs(st)))
        }
        if (a.op == 0x0009) { printing = 0; return http(ipp(0, intAttr(0x23, "job-state", 9))) }      // Get-Job-Attributes: done
        if (a.op == 0x0004) return http(ipp(if (!knowsCheck) 0x0501 else if (refuses(a)) 0x040B else 0))
        if (a.op != 0x0002) return http(ipp(0x0501))
        photos++
        if (busyFor > 0) { busyFor--; return http(ipp(0x0507)) }
        if (stopped) return http(ipp(0x0504))
        val no = refuses(a)
        if (if (no) printsRefused else answersPrint == "ok" || printsAnyway) { sheets += if (a.copies > 0) a.copies else copiesDefault; printing = 1 }
        if (no) return http(ipp(0x040B))
        return when (answersPrint) {
            "ok" -> http(ipp(0x0001, intAttr(0x21, "job-id", ++job)))
            "refuse" -> http(ipp(0x040B))
            "unreadable" -> http(byteArrayOf())
            "http500" -> "HTTP/1.1 500 Error\r\nContent-Length: 0\r\n\r\n".toByteArray()
            else -> null
        }
    }

    private fun http(body: ByteArray) = "HTTP/1.1 200 OK\r\nContent-Type: application/ipp\r\nContent-Length: ${body.size}\r\n\r\n".toByteArray() + body
    private fun ipp(status: Int, attrs: ByteArray = ByteArray(0)) = byteArrayOf(2, 0, (status shr 8).toByte(), status.toByte(), 0, 0, 0, 1, 1) +
        strAttr(0x47, "attributes-charset", "utf-8") + byteArrayOf(2) + attrs + byteArrayOf(3)
    private fun strAttr(tag: Int, name: String, v: String) = byteArrayOf(tag.toByte()) + len(name.length) + name.toByteArray() + len(v.length) + v.toByteArray()
    private fun intAttr(tag: Int, name: String, v: Int) = byteArrayOf(tag.toByte()) + len(name.length) + name.toByteArray() + len(4) + byteArrayOf(0, 0, (v shr 8).toByte(), v.toByte())
    private fun len(n: Int) = byteArrayOf((n shr 8).toByte(), n.toByte())
    // What a client's CP1500 reports (USB & IPP report, 2027-01-01).
    private fun attrs(state: Int) = strAttr(0x41, "printer-make-and-model", "Canon SELPHY CP1500 HTTP") + strAttr(0x49, "document-format-supported", "image/urf") +
        strAttr(0x49, "", "application/octet-stream") + strAttr(0x49, "", "image/jpeg") + strAttr(0x49, "", "image/pwg-raster") +
        strAttr(0x44, "media-ready", "jpn_hagaki_100x148mm") + strAttr(0x44, "media-supported", "jpn_hagaki_100x148mm") +
        intAttr(0x23, "printer-state", state) + intAttr(0x21, "copies-default", copiesDefault)

    private fun read(b: ByteArray): Ask {
        var i = 8; var copies = 0; var named = ""; var scaling = ""; var page = false
        val op = ((b[2].toInt() and 255) shl 8) or (b[3].toInt() and 255)
        while (i < b.size) {
            val tag = b[i++].toInt() and 255
            if (tag == 3) break
            if (tag < 0x10) continue
            val nl = ((b[i].toInt() and 255) shl 8) or (b[i + 1].toInt() and 255); i += 2
            val name = String(b, i, nl); i += nl
            val vl = ((b[i].toInt() and 255) shl 8) or (b[i + 1].toInt() and 255); i += 2
            if (name == "copies") { check(tag == 0x21 && vl == 4) { "copies is not an integer" }; copies = b[i + 3].toInt() and 255 }
            if (name == "media") named = String(b, i, vl)
            if (name == "print-scaling") scaling = String(b, i, vl)
            if (name == "media-col") page = true
            i += vl
        }
        return Ask(op, copies, named, scaling, page, b.size - i)
    }
}

private var bad = 0
private fun test(name: String, p: PretendPrinter, copies: Int, sheets: Int, error: String?, more: (AppUnderTest) -> String? = { null }) {
    val app = AppUnderTest(p)
    val err = app.print(copies)
    val why = when {
        p.sheets != sheets -> "expected $sheets sheet(s), got ${p.sheets}"
        error == null && err != null -> "error: $err"
        error != null && (err == null || !Regex(error).containsMatchIn(err)) -> "expected an error like /$error/, got: $err"
        else -> more(app)
    }
    println((if (why == null) "ok    " else "WRONG ") + name + ": copies $copies -> ${p.sheets} sheet(s), photo sent ${p.photos} x" + (if (why == null) "" else "  <<< $why"))
    if (why != null) { bad++; println(app.report.prependIndent("        ")) }
}

fun main() {
    val maybe = "stopped answering while printing"                    // the words booth.src.html looks for (printMayBeOut)
    for (n in 1..3) test("a normal print", PretendPrinter(), n, n, null)
    for (n in 1..3) test("printer's own number of copies is 2", PretendPrinter(copiesDefault = 2), n, n, null)
    test("prints, answer cannot be read", PretendPrinter("unreadable", printsAnyway = true), 1, 1, maybe)
    test("prints, no answer at all", PretendPrinter("silent", printsAnyway = true), 1, 1, maybe)
    test("prints, answers HTTP 500", PretendPrinter("http500", printsAnyway = true), 1, 1, maybe)
    test("prints, but says it refused", PretendPrinter("refuse", printsAnyway = true), 1, 1, maybe)
    test("the same, without Validate-Job", PretendPrinter("refuse", printsAnyway = true, knowsCheck = false), 1, 1, maybe)
    test("says no to the first way of asking but prints it", PretendPrinter(refuses = { it.hasPage && it.scaling == "fill" }, printsRefused = true), 1, 1, null)
    test("the same, without Validate-Job", PretendPrinter(refuses = { it.hasPage && it.scaling == "fill" }, printsRefused = true, knowsCheck = false), 1, 1, maybe)
    test("refuses the first two ways of asking", PretendPrinter(refuses = { !it.hasPage || it.scaling.isNotEmpty() }), 2, 2, null) {
        if (it.report.contains("photo sent (page 100.0x148.0 mm, margins 0 mm, scaling not set, 1 copy)")) null else "not the borderless page" }
    test("the same, without Validate-Job", PretendPrinter(refuses = { !it.hasPage || it.scaling.isNotEmpty() }, knowsCheck = false), 2, 2, null)
    test("refuses a job that gives a number of copies", PretendPrinter(refuses = { it.copies > 0 }), 1, 1, null)
    test("still on the sheet before", PretendPrinter(busyFor = 4), 1, 1, null)
    test("out of paper", PretendPrinter(stopped = true), 1, 0, "refused the photo")
    if (bad > 0) { println("$bad WRONG"); exitProcess(1) }
    println("OK: one photo, one sheet")
}
