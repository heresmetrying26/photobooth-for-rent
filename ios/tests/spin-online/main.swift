// Drives the real SpinOnline.swift against scripts in server.mjs. Run with ios/tests/spin-online/run.sh on a Mac.
import Foundation

setbuf(stdout, nil)
var failed = 0
func check(_ name: String, _ ok: Bool, _ extra: String = "") {
    print((ok ? "PASS: " : "FAIL: ") + name + (ok || extra.isEmpty ? "" : "  -> " + extra))
    if !ok { failed += 1 }
}
@discardableResult func wait(_ seconds: Double, until done: () -> Bool = { false }) -> Bool {
    let end = Date().addingTimeInterval(seconds)
    while Date() < end { if done() { return true }; RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
    return done()
}
func ask(_ path: String) -> [String: Any] {
    var out: [String: Any] = [:]
    let sem = DispatchSemaphore(value: 0)
    URLSession.shared.dataTask(with: URL(string: testServer + path)!) { d, _, _ in
        if let d = d, let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] { out = o }
        sem.signal()
    }.resume()
    sem.wait()
    return out
}
func makeVideo(_ name: String, _ bytes: Int) {
    let dir = testRoot.appendingPathComponent("ev")
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    var d = Data(count: bytes)
    d.withUnsafeMutableBytes { arc4random_buf($0.baseAddress!, bytes) }
    try! d.write(to: dir.appendingPathComponent(name))
}
let on = SpinOnline.shared

if CommandLine.arguments.contains("resume") {
    // The app was closed with a video waiting. It opens again, with Online mode still on.
    let s0 = on.status()
    check("a video that was waiting is still there after the app was closed", s0.waiting == 1, "\(s0)")
    on.start()
    check("and it is sent by itself when the app opens", wait(40) { on.status().waiting == 0 }, "\(on.status())")
    on.enabled = false
    exit(failed == 0 ? 0 : 1)
}

UserDefaults.standard.removeObject(forKey: "pb4u_spin_online_mode")
makeVideo("1_360_spin.mp4", 7_340_043); makeVideo("2_360_spin.mp4", 3_000_001); makeVideo("3_360_spin.mp4", 3_000_002)
on.add(slug: "ev", filename: "1_360_spin.mp4", title: "Test360App")
check("Online mode is off until it is turned on: nothing is queued", on.status().waiting == 0 && on.link(slug: "ev", filename: "1_360_spin.mp4", noWifi: true) == nil)

on.albumName = "Santos Wedding"
on.enabled = true
check("turned on: the server is ready before the first guest", wait(15) { on.status().ready && !on.eventLink().isEmpty }, "\(on.status())")
for i in 1...3 { on.add(slug: "ev", filename: "\(i)_360_spin.mp4", title: "Test360App") }
let first = on.link(slug: "ev", filename: "1_360_spin.mp4", noWifi: false) ?? ""
check("the guest's link is there at once, before anything was sent", first.hasPrefix(testServer + "/p/") && first.hasSuffix("?v=1") && !on.isReady(slug: "ev", filename: "1_360_spin.mp4"), first)
// Counted on the phone's side: a Mac talking to itself takes in megabytes before the server has read them.
var seen = Set<Int>(), mostSending = 0, overlapped = false
check("three videos in a row all arrive", wait(90) {
    if let p = on.percent(slug: "ev", filename: "1_360_spin.mp4") { seen.insert(p) }
    let now = (1...3).compactMap { on.percent(slug: "ev", filename: "\($0)_360_spin.mp4") }
    mostSending = max(mostSending, now.filter { $0 < 95 }.count)
    if now.contains(where: { $0 < 95 }) && now.contains(95) { overlapped = true }
    return on.status().waiting == 0
}, "\(on.status())")
check("progress moves while a video is sent", seen.count >= 3, "\(seen.sorted())")
var log = ask("/log")
check("every video arrived byte for byte, on its own guest page", (log["good"] as? Int) == 3 && (log["pages"] as? Int) == 3, "\(log)")
check("one video at a time gets the signal", mostSending == 1, "\(mostSending)")
check("the next one starts while the last is still being saved", overlapped)

// ---- the signal goes away ----
makeVideo("4_360_spin.mp4", 2_000_003)
_ = ask("/ctl?mode=down")
on.add(slug: "ev", filename: "4_360_spin.mp4", title: "Test360App")
check("no signal: it says so", wait(15) { on.status().problem.contains("No internet") }, "\(on.status())")
check("no signal but booth Wi-Fi: the QR goes back to the Wi-Fi link", on.link(slug: "ev", filename: "4_360_spin.mp4", noWifi: false) == nil)
check("no signal and no Wi-Fi: the guest still gets a link that works later", on.link(slug: "ev", filename: "4_360_spin.mp4", noWifi: true) != nil)
check("videos already sent keep their online link", on.link(slug: "ev", filename: "1_360_spin.mp4", noWifi: false) == first)
_ = ask("/ctl?mode=up")
check("signal back: it goes up by itself", wait(60) { on.status().waiting == 0 && on.status().problem.isEmpty }, "\(on.status())")

// ---- Google answers with an error page once ----
makeVideo("5_360_spin.mp4", 1_000_003)
_ = ask("/ctl?mode=html1")
on.add(slug: "ev", filename: "5_360_spin.mp4", title: "Test360App")
wait(2)
check("one hiccup at Google does not take the online QR away", on.link(slug: "ev", filename: "5_360_spin.mp4", noWifi: false) != nil, "\(on.status())")
check("and the video is tried again and arrives", wait(30) { on.status().waiting == 0 }, "\(on.status())")

// ---- a guest page that could not be made at first is tried again without sending the video again ----
makeVideo("6_360_spin.mp4", 1_000_007)
_ = ask("/ctl?mode=nolink1")
on.add(slug: "ev", filename: "6_360_spin.mp4", title: "Test360App")
check("a refused guest page is tried again", wait(30) { on.status().waiting == 0 }, "\(on.status())")
log = ask("/log")
check("without sending the video twice", (log["good"] as? Int) == 6 && (log["pages"] as? Int) == 6, "\(log)")

// ---- Google's side is down for a while, although the phone has internet ----
makeVideo("61_360_spin.mp4", 900_001); makeVideo("62_360_spin.mp4", 900_002)
_ = ask("/ctl?mode=google")
let triesBefore = (ask("/log")["tries"] as? Int) ?? 0
on.add(slug: "ev", filename: "61_360_spin.mp4", title: "Test360App")
on.add(slug: "ev", filename: "62_360_spin.mp4", title: "Test360App")
check("Google down: after three refusals the QR goes back to the Wi-Fi link", wait(40) { on.link(slug: "ev", filename: "62_360_spin.mp4", noWifi: false) == nil }, "\(on.status())")
var flips = 0
wait(20) { if on.link(slug: "ev", filename: "62_360_spin.mp4", noWifi: false) != nil { flips += 1 }; return false }
let triesNow = ((ask("/log")["tries"] as? Int) ?? 0) - triesBefore
check("and stays there, without jumping between the two", flips == 0, "\(flips)")
check("and videos are not sent again and again meanwhile", triesNow <= 6, "\(triesNow)")
check("the operator reads why", on.status().problem.contains("busy") && !on.status().ready, "\(on.status())")
_ = ask("/ctl?mode=up")
check("Google back: both videos arrive and the QR is online again", wait(90) { on.status().waiting == 0 && on.status().ready && on.status().problem.isEmpty }, "\(on.status())")

// ---- the operator turns it off ----
on.enabled = false
makeVideo("7_360_spin.mp4", 500_000)
on.add(slug: "ev", filename: "7_360_spin.mp4", title: "Test360App")
check("turned off: new videos are not sent", on.status().waiting == 0 && on.link(slug: "ev", filename: "7_360_spin.mp4", noWifi: true) == nil)

// ---- a code without online access ----
_ = ask("/ctl?mode=refuse")
on.enabled = true
check("a code without online access says so in plain words", wait(25) { on.status().blocked && on.status().problem.contains("enabled for this code") }, "\(on.status())")
_ = ask("/ctl?mode=up")
on.enabled = false
on.enabled = true
check("and works again after Admin allows it", wait(25) { on.status().ready }, "\(on.status())")

// ---- Admin > 360 mode ----
on.enabled = false
testAdminMode = "online"; on.start()
check("Admin says Online only: on, whatever the switch was", on.adminMode == .online && on.enabled)
testAdminMode = "offline"; on.start()
on.enabled = true
check("Admin says Offline only: off, and the switch cannot turn it on", on.adminMode == .offline && !on.enabled)
check("videos that were already sent keep their link", on.link(slug: "ev", filename: "1_360_spin.mp4", noWifi: false) == first)
testAdminMode = "both"; on.start()
check("Admin says Both: the switch decides again", on.adminMode == .both && on.enabled)
PBLocal.shared.spinContext.standaloneAllowed = false
check("a phone without the 360 on its code has no Online mode", !on.enabled)
PBLocal.shared.spinContext.standaloneAllowed = true
check("the event has a name of its own", on.usesAlbumName)
PBLocal.shared.spinContext.folderKey = "Test360App · Lim Wedding"
check("inside the booth app the booth's own event is used", !on.usesAlbumName)
PBLocal.shared.spinContext.folderKey = "Test360App"
check("and it is ready again", wait(25) { on.status().ready }, "\(on.status())")

// ---- leave one waiting for the next start ----
makeVideo("8_360_spin.mp4", 600_000)
_ = ask("/ctl?mode=down")
on.add(slug: "ev", filename: "8_360_spin.mp4", title: "Test360App")
wait(2)
let left = ((try? FileManager.default.contentsOfDirectory(atPath: NSTemporaryDirectory())) ?? []).filter { $0.hasPrefix("pb4u-upload-") }
check("no leftover upload files pile up on the phone", left.count <= 1, "\(left)")
exit(failed == 0 ? 0 : 1)
