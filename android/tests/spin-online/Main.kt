// Drives the real SpinOnline.kt against the stand-in server of the iPhone test. Run with android/tests/spin-online/run.sh.
// The same story as ios/tests/spin-online/main.swift.
package com.photobooth4u.booth

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.net.URL
import kotlin.random.Random
import kotlin.system.exitProcess

var failed = 0
fun check(name: String, ok: Boolean, extra: String = "") {
    println((if (ok) "PASS: " else "FAIL: ") + name + if (ok || extra.isEmpty()) "" else "  -> $extra")
    if (!ok) failed++
}
fun wait(sec: Double, done: () -> Boolean = { false }): Boolean {
    val end = System.currentTimeMillis() + (sec * 1000).toLong()
    while (System.currentTimeMillis() < end) { if (done()) return true; Thread.sleep(30) }
    return done()
}
fun ask(path: String) = JSONObject(URL(AppLicence.SERVER + path).readText())
fun makeVideo(name: String, bytes: Int) { File(Test.root, "ev").mkdirs(); File(Test.root, "ev/$name").writeBytes(Random.nextBytes(bytes)) }
fun st() = SpinOnline.status().let { "waiting ${it.waiting}, ${it.percent}%, problem '${it.problem}', blocked ${it.blocked}, ready ${it.ready}" }

fun main(args: Array<String>) {
    val ctx = Context(Test.root)
    val on = SpinOnline
    if (args.contains("resume")) {
        on.start(ctx)
        check("a video that was waiting is still there after the app was closed", on.status().waiting == 1, st())
        check("and it is sent by itself when the app opens", wait(40.0) { on.status().waiting == 0 }, st())
        exitProcess(if (failed == 0) 0 else 1)
    }
    makeVideo("1_360_spin.mp4", 7_340_043); makeVideo("2_360_spin.mp4", 3_000_001); makeVideo("3_360_spin.mp4", 3_000_002)
    on.start(ctx)
    on.add("ev", "1_360_spin.mp4", "Test360App")
    check("Online mode is off until it is turned on: nothing is queued", on.status().waiting == 0 && on.link("ev", "1_360_spin.mp4", true).isEmpty())

    on.albumName = "Santos Wedding"
    on.enabled = true
    check("turned on: the server is ready before the first guest", wait(15.0) { on.status().ready && on.eventLink().isNotEmpty() }, st())
    for (i in 1..3) on.add("ev", "${i}_360_spin.mp4", "Test360App")
    val first = on.link("ev", "1_360_spin.mp4", false)
    check("the guest's link is there at once, before anything was sent", first.startsWith(AppLicence.SERVER + "/p/") && first.endsWith("?v=1") && !on.isReady("ev", "1_360_spin.mp4"), first)
    check("its code can be read back for the email", Regex("[A-Za-z0-9_-]{22}").matches(on.guestCode(first)) && on.guestCode("http://192.168.1.5:47777/e/ev/").isEmpty(), on.guestCode(first))
    val seen = HashSet<Int>(); var mostSending = 0; var overlapped = false
    check("three videos in a row all arrive", wait(90.0) {
        on.percent("ev", "1_360_spin.mp4")?.let { seen.add(it) }
        val now = (1..3).mapNotNull { on.percent("ev", "${it}_360_spin.mp4") }
        mostSending = maxOf(mostSending, now.count { it < 95 })
        if (now.any { it < 95 } && now.contains(95)) overlapped = true
        on.status().waiting == 0
    }, st())
    check("progress moves while a video is sent", seen.size >= 3, "$seen")
    var log = ask("/log")
    check("every video arrived byte for byte, on its own guest page", log.getInt("good") == 3 && log.getInt("pages") == 3, "$log")
    check("one video at a time gets the signal", mostSending == 1, "$mostSending")
    check("the next one starts while the last is still being saved", overlapped)

    makeVideo("4_360_spin.mp4", 2_000_003)
    ask("/ctl?mode=down")
    on.add("ev", "4_360_spin.mp4", "Test360App")
    check("no signal: it says so", wait(15.0) { on.status().problem.contains("No internet") }, st())
    check("no signal but booth Wi-Fi: the QR goes back to the Wi-Fi link", on.link("ev", "4_360_spin.mp4", false).isEmpty())
    check("no signal and no Wi-Fi: the guest still gets a link that works later", on.link("ev", "4_360_spin.mp4", true).isNotEmpty())
    check("videos already sent keep their online link", on.link("ev", "1_360_spin.mp4", false) == first)
    ask("/ctl?mode=up")
    check("signal back: it goes up by itself", wait(60.0) { on.status().waiting == 0 && on.status().problem.isEmpty() }, st())

    makeVideo("5_360_spin.mp4", 1_000_003)
    ask("/ctl?mode=html1")
    on.add("ev", "5_360_spin.mp4", "Test360App")
    wait(2.0)
    check("one hiccup at Google does not take the online QR away", on.link("ev", "5_360_spin.mp4", false).isNotEmpty(), st())
    check("and the video is tried again and arrives", wait(30.0) { on.status().waiting == 0 }, st())

    makeVideo("6_360_spin.mp4", 1_000_007)
    ask("/ctl?mode=nolink1")
    on.add("ev", "6_360_spin.mp4", "Test360App")
    check("a refused guest page is tried again", wait(30.0) { on.status().waiting == 0 }, st())
    log = ask("/log")
    check("without sending the video twice", log.getInt("good") == 6 && log.getInt("pages") == 6, "$log")

    // Google's side is down for a while, although the phone has internet
    makeVideo("61_360_spin.mp4", 900_001); makeVideo("62_360_spin.mp4", 900_002)
    ask("/ctl?mode=google")
    val triesBefore = ask("/log").getInt("tries")
    on.add("ev", "61_360_spin.mp4", "Test360App")
    on.add("ev", "62_360_spin.mp4", "Test360App")
    check("Google down: after three refusals the QR goes back to the Wi-Fi link", wait(40.0) { on.link("ev", "62_360_spin.mp4", false).isEmpty() }, st())
    var flips = 0
    wait(20.0) { if (on.link("ev", "62_360_spin.mp4", false).isNotEmpty()) flips++; false }
    val triesNow = ask("/log").getInt("tries") - triesBefore
    check("and stays there, without jumping between the two", flips == 0, "$flips")
    check("and videos are not sent again and again meanwhile", triesNow <= 6, "$triesNow")
    check("the operator reads why", on.status().problem.contains("busy") && !on.status().ready, st())
    ask("/ctl?mode=up")
    check("Google back: both videos arrive and the QR is online again", wait(90.0) { on.status().waiting == 0 && on.status().ready && on.status().problem.isEmpty() }, st())

    on.enabled = false
    makeVideo("7_360_spin.mp4", 500_000)
    on.add("ev", "7_360_spin.mp4", "Test360App")
    check("turned off: new videos are not sent", on.status().waiting == 0 && on.link("ev", "7_360_spin.mp4", true).isEmpty())

    ask("/ctl?mode=refuse")
    on.enabled = true
    check("a code without online access says so in plain words", wait(25.0) { on.status().blocked && on.status().problem.contains("enabled for this code") }, st())
    ask("/ctl?mode=up")
    on.enabled = false
    on.enabled = true
    check("and works again after Admin allows it", wait(25.0) { on.status().ready }, st())

    on.enabled = false
    Test.adminMode = "online"; on.start(ctx)
    check("Admin says Online only: on, whatever the switch was", on.adminMode == SpinOnline.Mode.ONLINE && on.enabled)
    Test.adminMode = "offline"; on.start(ctx)
    on.enabled = true
    check("Admin says Offline only: off, and the switch cannot turn it on", on.adminMode == SpinOnline.Mode.OFFLINE && !on.enabled)
    check("videos that were already sent keep their link", on.link("ev", "1_360_spin.mp4", false) == first)
    Test.adminMode = "both"; on.start(ctx)
    check("Admin says Both: the switch decides again", on.adminMode == SpinOnline.Mode.BOTH && on.enabled)
    PBLocal.spinContext = PBLocal.SpinCloudContext(standaloneAllowed = false)
    check("a phone without the 360 on its code has no Online mode", !on.enabled)
    PBLocal.spinContext = PBLocal.SpinCloudContext()
    check("the event has a name of its own", on.usesAlbumName)
    PBLocal.spinContext = PBLocal.SpinCloudContext(folderKey = "Test360App · Lim Wedding")
    check("inside the booth app the booth's own event is used", !on.usesAlbumName)
    PBLocal.spinContext = PBLocal.SpinCloudContext()
    check("and it is ready again", wait(25.0) { on.status().ready }, st())

    makeVideo("8_360_spin.mp4", 600_000)
    ask("/ctl?mode=down")
    on.add("ev", "8_360_spin.mp4", "Test360App")
    wait(2.0)
    exitProcess(if (failed == 0) 0 else 1)
}
