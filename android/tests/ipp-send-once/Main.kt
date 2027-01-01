package com.photobooth4u.booth

import java.util.Random
import kotlin.system.exitProcess

/** What the pretend printer says to a request. */
enum class Says { OK, OK_IGNORED, OK_LATE_CODE, REFUSES, REFUSES_SETTINGS, CANCELS, NOT_KNOWN, BUSY, HTTP500, EMPTY, GARBAGE, CUT_SHORT, CONTINUE_THEN_OK, CHUNKED, SILENT, LATE }

/**
 * A pretend Canon SELPHY CP1500. sheets = what lies on the table. It is honest about one thing only: while it prints, it says so.
 * Everything else it can get wrong: what it answers, when it answers, and whether it prints a photo it just refused.
 */
class PretendPrinter(
    val toPhoto: (nr: Int, ask: Ask) -> Says = { _, _ -> Says.OK_IGNORED },
    val prints: (nr: Int, says: Says) -> Boolean = { _, s -> s.takes },
    val toCheck: (ask: Ask) -> Says = { Says.OK },                       // Validate-Job
    val toState: (nr: Int) -> Says = { Says.OK },
    val copiesDefault: Int = 1,
    val warmUpMs: Long = 300,                                            // from taking a photo to "I am printing"
    busyForMs: Long = 0,                                                 // the sheet of the guest before this one
    val outOfPaper: Boolean = false,
    val hangsUpAt: (photo: Int) -> Int = { 0 },                          // the cable gives up after that many bytes of a photo
    val echoes: Boolean = true,                                          // repeats the number of the request in its answer, as it should
    val alwaysSaysPrinting: Boolean = false,
    val knowsJobs: Boolean = true                                        // Get-Job-Attributes
) {
    class Ask(val op: Int, val copies: Int, val named: String, val scaling: String, val hasPage: Boolean, val docBytes: Int)
    var sheets = 0
    var photos = 0
    var checks = 0
    private var states = 0
    private var from = 0L
    private var until = Clock.now + busyForMs
    private var job = 0
    private var no = ByteArray(4)                                        // the request's number, repeated in the answer
    private val printing get() = Clock.now in from until until

    fun cutsOff(got: Int): Boolean { val at = hangsUpAt(photos + 1); if (at in 1..got && got > 3000) { photos++; return true }; return false }

    fun answer(b: ByteArray): List<Pair<Long, ByteArray>> {
        val a = read(b)
        no = b.copyOfRange(4, 8)
        return when (a.op) {
            0x000B -> reply(toState(++states), attrs(if (outOfPaper) 5 else if (printing || alwaysSaysPrinting) 4 else 3))
            0x0009 -> if (!knowsJobs) reply(Says.NOT_KNOWN, ByteArray(0)) else reply(Says.OK, intAttr(0x23, "job-state", if (Clock.now < until) 5 else 9))
            0x0004 -> { checks++; reply(toCheck(a), ByteArray(0)) }
            0x0002 -> {
                photos++
                check(a.docBytes > 0) { "a Print-Job without the photo" }
                if (printing) return reply(Says.BUSY, ByteArray(0))
                if (outOfPaper) return reply(Says.REFUSES, ByteArray(0))
                val s = toPhoto(photos, a)
                if (prints(photos, s)) {
                    val n = if (a.copies > 0) a.copies else copiesDefault
                    sheets += n
                    from = Clock.now + warmUpMs; until = from + 45_000L * n
                }
                reply(s, intAttr(0x21, "job-id", ++job))
            }
            else -> reply(Says.NOT_KNOWN, ByteArray(0))
        }
    }

    private fun reply(s: Says, attrs: ByteArray): List<Pair<Long, ByteArray>> = when (s) {
        Says.OK -> listOf(80L to http(ipp(0x0000, attrs)))
        Says.OK_IGNORED -> listOf(80L to http(ipp(0x0001, attrs)))
        Says.OK_LATE_CODE -> listOf(80L to http(ipp(0x0005, attrs)))
        Says.REFUSES -> listOf(80L to http(ipp(0x0504)))
        Says.REFUSES_SETTINGS -> listOf(80L to http(ipp(0x040B)))
        Says.CANCELS -> listOf(80L to http(ipp(0x0508)))
        Says.NOT_KNOWN -> listOf(80L to http(ipp(0x0501)))
        Says.BUSY -> listOf(80L to http(ipp(0x0507)))
        Says.HTTP500 -> listOf(80L to "HTTP/1.1 500 Error\r\nContent-Length: 0\r\n\r\n".toByteArray())
        Says.EMPTY -> listOf(80L to http(ByteArray(0)))
        Says.GARBAGE -> listOf(80L to ByteArray(40) { 0x5A })
        Says.CUT_SHORT -> listOf(80L to http(ipp(0x0000, attrs)).let { it.copyOf(it.size - 9) })
        Says.CONTINUE_THEN_OK -> listOf(20L to "HTTP/1.1 100 Continue\r\n\r\n".toByteArray(), 4_000L to http(ipp(0x0000, attrs)))
        Says.CHUNKED -> listOf(80L to ipp(0x0000, attrs).let { "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n${it.size.toString(16)}\r\n".toByteArray() + it + "\r\n0\r\n\r\n".toByteArray() })
        Says.SILENT -> emptyList()
        Says.LATE -> listOf(100_000L to http(ipp(0x0000, attrs)))
    }
    private fun http(body: ByteArray) = "HTTP/1.1 200 OK\r\nContent-Type: application/ipp\r\nContent-Length: ${body.size}\r\n\r\n".toByteArray() + body
    private fun ipp(status: Int, attrs: ByteArray = ByteArray(0)) = byteArrayOf(2, 0, (status shr 8).toByte(), status.toByte()) + (if (echoes) no else byteArrayOf(0, 0, 0, 1)) + byteArrayOf(1) +
        strAttr(0x47, "attributes-charset", "utf-8") + byteArrayOf(2) + attrs + byteArrayOf(3)
    private fun strAttr(tag: Int, name: String, v: String) = byteArrayOf(tag.toByte()) + len(name.length) + name.toByteArray() + len(v.length) + v.toByteArray()
    private fun intAttr(tag: Int, name: String, v: Int) = byteArrayOf(tag.toByte()) + len(name.length) + name.toByteArray() + len(4) + byteArrayOf(0, 0, (v shr 8).toByte(), v.toByte())
    private fun len(n: Int) = byteArrayOf((n shr 8).toByte(), n.toByte())
    // What a client's CP1500 reports (USB & IPP report, 2027-01-01).
    private fun attrs(state: Int) = strAttr(0x41, "printer-make-and-model", "Canon SELPHY CP1500 HTTP") + strAttr(0x49, "document-format-supported", "image/urf") +
        strAttr(0x49, "document-format-supported", "application/octet-stream") + strAttr(0x49, "document-format-supported", "image/jpeg") + strAttr(0x49, "document-format-supported", "image/pwg-raster") +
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
val Says.takes get() = this in setOf(Says.OK, Says.OK_IGNORED, Says.OK_LATE_CODE, Says.EMPTY, Says.GARBAGE, Says.CUT_SHORT, Says.CONTINUE_THEN_OK, Says.CHUNKED, Says.SILENT, Says.LATE, Says.HTTP500)

private val PHOTO = "[\"data:image/jpeg;base64," + java.util.Base64.getEncoder().encodeToString(ByteArray(60_000) { 7 }) + "\"]"
/** One press of Print, the way the booth page asks for it. Returns the error, or null when the app says it printed. */
private fun AppUnderTest.print(copies: Int): String? {
    printIpp("j1", "usb:1", 101.6, 152.4, copies, PHOTO, "{\"borderless\":false}")
    return if (result.optBoolean("ok")) null else result.optString("error")
}

private var bad = 0
private fun test(name: String, p: PretendPrinter, copies: Int, sheets: Int, error: String?, more: (AppUnderTest) -> String? = { null }) {
    val app = AppUnderTest(UsbPort(p))
    val t = Clock.now
    val err = app.print(copies)
    val (gotSheets, gotPhotos, took) = Triple(p.sheets, p.photos, (Clock.now - t) / 1000)
    val why = when {
        p.sheets != sheets -> "expected $sheets sheet(s)"
        error == null && err != null -> "error: $err"
        error != null && (err == null || !Regex(error).containsMatchIn(err)) -> "expected an error like /$error/, got: $err"
        else -> more(app)
    }
    println((if (why == null) "ok    " else "WRONG ") + "copies set $copies, sheets $gotSheets, photo sent $gotPhotos x, $took s: $name" + (if (why == null) "" else "  <<< $why"))
    if (why != null) { bad++; println(app.report.prependIndent("        ")) }
}

private const val MAYBE = "stopped answering while printing"          // the words booth.src.html looks for (printMayBeOut)

private fun named() {
    for (n in 1..3) test("a normal print", PretendPrinter(), n, n, null)
    for (n in 1..3) test("the printer's own number of copies is 2", PretendPrinter(copiesDefault = 2), n, n, null)
    val straightOn = { app: AppUnderTest -> (1..3).mapNotNull { app.print(1) }.let { if (it.isEmpty()) null else "the next prints: $it" } }
    test("four photos queued straight after each other", PretendPrinter(warmUpMs = 2_000), 1, 1, null) { a -> straightOn(a) }
    test("the same, slow to say that it is printing", PretendPrinter(warmUpMs = 9_000), 1, 1, null) { a -> straightOn(a) }
    test("the same, and it does not tell about jobs", PretendPrinter(warmUpMs = 9_000, knowsJobs = false), 1, 1, null) { a -> straightOn(a) }
    test("a good print with a slow two-part answer", PretendPrinter({ _, _ -> Says.CONTINUE_THEN_OK }), 2, 2, null)
    test("a good print with an answer in pieces", PretendPrinter({ _, _ -> Says.CHUNKED }), 2, 2, null)
    for (s in listOf(Says.EMPTY, Says.GARBAGE, Says.CUT_SHORT, Says.HTTP500, Says.SILENT, Says.LATE))
        test("prints, answer: $s", PretendPrinter({ _, _ -> s }), 1, 1, if (s == Says.CUT_SHORT) null else MAYBE)
    for (s in listOf(Says.REFUSES, Says.REFUSES_SETTINGS, Says.CANCELS)) test("prints, but says it did not: $s", PretendPrinter({ _, _ -> s }, prints = { _, _ -> true }), 1, 1, MAYBE)
    test("the same, and slow to say that it is printing", PretendPrinter({ _, _ -> Says.REFUSES }, prints = { _, _ -> true }, warmUpMs = 9_000), 1, 1, MAYBE)
    test("says busy, but prints it", PretendPrinter({ _, _ -> Says.BUSY }, prints = { _, _ -> true }, warmUpMs = 3_000), 1, 1, MAYBE)
    test("says busy once although it is idle", PretendPrinter({ nr, _ -> if (nr == 1) Says.BUSY else Says.OK }), 1, 1, null)
    val noFill = { a: PretendPrinter.Ask -> a.hasPage && a.scaling == "fill" }
    test("says no to the first way of asking, but prints it", PretendPrinter({ _, a -> if (noFill(a)) Says.REFUSES_SETTINGS else Says.OK }, prints = { _, _ -> true }, toCheck = { if (noFill(it)) Says.REFUSES_SETTINGS else Says.OK }), 1, 1, null)
    test("the same, without Validate-Job", PretendPrinter({ _, a -> if (noFill(a)) Says.REFUSES_SETTINGS else Says.OK }, prints = { _, _ -> true }, toCheck = { Says.NOT_KNOWN }), 1, 1, MAYBE)
    val only3rd = { a: PretendPrinter.Ask -> if (!a.hasPage || a.scaling.isNotEmpty()) Says.REFUSES_SETTINGS else Says.OK }
    test("refuses the first two ways of asking", PretendPrinter({ _, a -> only3rd(a) }, toCheck = only3rd), 2, 2, null) { if (it.report.contains("margins 0 mm, scaling not set, 1 copy")) null else "not the borderless page" }
    test("the same, without Validate-Job", PretendPrinter({ _, a -> only3rd(a) }, toCheck = { Says.NOT_KNOWN }), 2, 2, null)
    test("refuses a job that gives a number of copies", PretendPrinter({ _, a -> if (a.copies > 0) Says.REFUSES_SETTINGS else Says.OK }, toCheck = { if (it.copies > 0) Says.REFUSES_SETTINGS else Says.OK }), 1, 1, null)
    test("yes without the photo, a real no with it", PretendPrinter({ _, a -> only3rd(a) }), 1, 0, "refused the photo") { app ->
        val errs = listOf(app.print(1), app.print(1))                     // the operator presses Print again: another way each time
        if (errs[0] != null && errs[1] == null) null else "the next prints: $errs" }
    test("trouble in the printer, put right after one try: borderless as before", PretendPrinter({ nr, _ -> if (nr == 1) Says.REFUSES else Says.OK }), 1, 0, "refused the photo") { app ->
        val e2 = app.print(1); if (e2 == null && app.report.contains("margins 0 mm, scaling fill, 1 copy): successful-ok")) null else "$e2" }
    test("refuses everything for a long time, then works again", PretendPrinter({ nr, _ -> if (nr <= 30) Says.REFUSES_SETTINGS else Says.OK }), 1, 0, "refused the photo") { app ->
        val errs = (1..40).map { app.print(1) }; val ok = errs.count { it == null }; if (ok >= 8 && errs.last() == null) null else "printed $ok of 40, last: ${errs.last()}" }
    test("a hiccup does not change the way of asking that works", PretendPrinter({ nr, _ -> if (nr == 2) Says.REFUSES else Says.OK }), 1, 1, null) { app ->
        Clock.now += 60_000; val e2 = app.print(1); Clock.now += 60_000; val e3 = app.print(1)
        if (e2 != null && e3 == null && app.report.contains("margins 0 mm, scaling fill, 1 copy): successful-ok")) null else "$e2 / $e3" }
    test("always says it is printing", PretendPrinter(alwaysSaysPrinting = true), 1, 1, null) { app ->
        val t = Clock.now; val err = app.print(1); if (err == null && Clock.now - t < 60_000) null else "the next print: $err after ${(Clock.now - t) / 1000} s" }
    test("does not repeat request numbers", PretendPrinter(echoes = false), 2, 2, null)
    test("answers Validate-Job far too late", PretendPrinter({ _, _ -> Says.REFUSES_SETTINGS }, toCheck = { Says.LATE }), 1, 0, "refused the photo")
    test("no answer to Validate-Job", PretendPrinter(toCheck = { Says.SILENT }), 2, 2, null)
    test("the guest before is still printing", PretendPrinter(busyForMs = 40_000), 1, 1, null)
    test("out of paper", PretendPrinter(outOfPaper = true), 1, 0, "refused the photo")
    test("the cable gives up halfway", PretendPrinter(hangsUpAt = { 20_000 }), 1, 0, "timed out")
}

/** Printers that get anything wrong, at random, and a few presses of Print in a row. Never more sheets than the copies that were set; a good printer always exactly those. */
private fun chaos(runs: Int) {
    val n = IntArray(6); val names = listOf("exact", "stopped and told the operator", "printed too many", "said printed but did not", "of a good printer went wrong", "without request numbers, one too few")
    var worst = 0; var presses = 0
    for (seed in 1..runs) {
        val r = Random(seed.toLong())
        val all = Says.values()
        val steady = r.nextInt(3) > 0                                      // most printers make the same mistake every time
        val fixed = all[r.nextInt(all.size)]; val fixedCheck = all[r.nextInt(all.size)]
        val lies = r.nextInt(100)                                         // how often it prints a photo it says it did not take
        val stateFails = r.nextInt(4) == 0
        val cut = if (r.nextInt(12) == 0) 4_000 + r.nextInt(50_000) else 0
        val good = steady && fixed in setOf(Says.OK, Says.OK_IGNORED, Says.OK_LATE_CODE, Says.CONTINUE_THEN_OK, Says.CHUNKED, Says.CUT_SHORT) && !stateFails && cut == 0
        val p = PretendPrinter(
            toPhoto = { _, _ -> if (steady) fixed else all[r.nextInt(all.size)] },
            prints = { _, s -> if (s.takes) true else r.nextInt(100) < lies },
            toCheck = { if (steady) fixedCheck else all[r.nextInt(all.size)] },
            toState = { nr -> if (stateFails && nr > 1 && r.nextBoolean()) all[r.nextInt(all.size)] else Says.OK },
            copiesDefault = 1 + r.nextInt(3), warmUpMs = r.nextInt(10_000).toLong(), busyForMs = if (r.nextInt(4) == 0) r.nextInt(55_000).toLong() else 0L,
            hangsUpAt = { if (cut > 0 && r.nextBoolean()) cut else 0 }, echoes = r.nextInt(10) > 0, alwaysSaysPrinting = !good && r.nextInt(30) == 0, knowsJobs = r.nextInt(5) > 0)
        val app = AppUnderTest(UsbPort(p))
        for (press in 1..1 + r.nextInt(4)) {
            presses++
            if (press > 1 && r.nextBoolean()) Clock.now += r.nextInt(80_000)     // or straight after the one before
            val copies = 1 + r.nextInt(3); val before = p.sheets
            val err = app.print(copies)
            val got = p.sheets - before
            val what = if (got > copies) 2 else if (good && (err != null || got != copies) && p.echoes) 4 else if (err != null) 1 else if (got == copies) 0 else if (p.echoes) 3 else 5
            n[what]++; worst = maxOf(worst, got - copies)
            if (what in 2..4 && n[what] <= 2) println("WRONG seed $seed, press $press: copies set $copies, sheets $got, ${err ?: "said printed"} (${if (steady) "always " + fixed else "mixed"})\n" + app.report.prependIndent("        "))
        }
    }
    println("$runs printers with random faults, $presses prints: " + names.indices.filter { it < 5 || n[it] > 0 }.joinToString(", ") { "${n[it]} ${names[it]}" } + (if (worst > 0) " (up to $worst extra)" else ""))
    bad += n[2] + n[3] + n[4]
}

fun main(a: Array<String>) {
    named()
    chaos(a.firstOrNull()?.toInt() ?: 20_000)
    if (bad > 0) { println("$bad WRONG"); exitProcess(1) }
    println("OK: never more sheets than the copies that are set")
}
