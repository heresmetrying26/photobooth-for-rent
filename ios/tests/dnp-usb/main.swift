// Tests ios/usbprinter/app/DnpJob.swift on a Mac: the print jobs against the laptop app's, and the talk with a pretend printer.
import CoreGraphics
import Foundation

var failed = 0
func check(_ ok: Bool, _ what: String) {
    Swift.print((ok ? "  ok   " : "  FAIL ") + what)
    if !ok { failed += 1 }
}

struct Case: Decodable {
    let name: String, width: Int, height: Int, widthMm: Double, heightMm: Double, copies: Int, matte: Bool, stripCut: Bool, exact: Bool
    let cols: Int, rows: Int, printCols: Int, cut: Bool
}
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
func file(_ n: String) -> Data { try! Data(contentsOf: dir.appendingPathComponent(n)) }

Swift.print("Print jobs, next to the laptop app's:")
var firstJob = Data()
for (i, c) in try JSONDecoder().decode([Case].self, from: file("cases.json")).enumerated() {
    let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    let image = CGImage(width: c.width, height: c.height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: c.width * 4,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: info,
                        provider: CGDataProvider(data: file("\(i).bgra") as CFData)!, decode: nil, shouldInterpolate: true, intent: .defaultIntent)!
    let mine = [UInt8](try DnpJob.build(image: image, widthMm: c.widthMm, heightMm: c.heightMm, copies: c.copies, matte: c.matte, stripCut: c.stripCut))
    let theirs = [UInt8](file("\(i).job"))
    if i == 0 { firstJob = Data(mine) }
    guard mine.count == theirs.count else { check(false, "\(c.name): \(mine.count) bytes, should be \(theirs.count)"); continue }

    // Where the picture bytes are: after the commands at the front, three blocks of 32 + 1088 + the picture.
    let plane = c.cols * c.rows, block = 32 + 1088 + plane, front = theirs.count - 32 - 3 * block
    var commandsSame = true, worst = 0, sum = 0, dots = 0
    let left = (c.cols - c.printCols) / 2, right = left + c.printCols
    for at in 0..<mine.count {
        let inBlock = at - front
        let inPicture = inBlock >= 0 && inBlock < 3 * block && inBlock % block >= 32 + 1088
        if !inPicture { if mine[at] != theirs[at] { commandsSame = false }; continue }
        let x = (inBlock % block - 32 - 1088) % c.cols
        // At the edge of the paper the two apps blend with what is next to it in different ways.
        if x < left + (c.exact ? 0 : 3) || x >= right - (c.exact ? 0 : 3) { continue }
        let d = abs(Int(mine[at]) - Int(theirs[at]))
        worst = max(worst, d); sum += d; dots += 1
    }
    let mean = Double(sum) / Double(dots)
    check(commandsSame, "\(c.name): commands and picture headers are the same")
    // A resized two-strip page has one hard edge, in the middle, where a few dots may differ more.
    check(c.exact ? worst == 0 : mean < 1.0, "\(c.name): picture \(c.exact ? "is the same" : "matches") (mean difference \(String(format: "%.3f", mean)), largest \(worst))")
}
do { _ = try DnpJob.sheet(127, 177.8); check(false, "5x7 is refused (the RX1 has no such paper)") }
catch { check(true, "5x7 is refused (the RX1 has no such paper)") }
var adjust = DnpJob.ColorAdjust(["brightness": 10, "red": -20, "blue": 400])
check(adjust.table(adjust.red)[100] == 75 && adjust.table(adjust.blue)[0] == 255 && adjust.table(adjust.green)[100] == 126, "print colour settings")

// A printer that reads commands the way a real one does and answers questions.
final class PretendPrinter: DnpCable {
    let maxSend = 128 * 1024
    var states: [Int], buffers: [Int], takes: Int
    var silent = false, stuck = false, pulled = false
    private(set) var printed: [Data] = []
    private(set) var clock: TimeInterval = 0
    private var inbox = Data(), outbox = Data(), job = Data()
    init(states: [Int] = [0, 1, 0], buffers: [Int] = [1], takes: Int = .max) { self.states = states; self.buffers = buffers; self.takes = takes }

    func wait(_ s: TimeInterval) { clock += s }
    func send(_ bytes: UnsafeRawBufferPointer, timeoutMs: UInt32) throws -> Int {
        if pulled { throw DnpJob.Failure("unplugged") }
        if stuck { return 0 }
        let n = min(bytes.count, takes)
        inbox += Data(bytes.prefix(n))
        read()
        return n
    }
    func receive(timeoutMs: UInt32) -> Data {
        clock += outbox.isEmpty ? Double(timeoutMs) / 1000 : 0.01
        // Answers arrive in two parts, as they can on a real cable.
        let part = Data(outbox.prefix(5)); outbox = Data(outbox.dropFirst(5))
        return part
    }
    private func read() {
        while inbox.count >= 32 {
            let h = [UInt8](inbox.prefix(32))
            precondition(h[0] == 0x1b && h[1] == 0x50, "the printer was sent something that is not a command")
            let group = String(decoding: h[2..<8], as: UTF8.self).trimmingCharacters(in: .whitespaces)
            let name = String(decoding: h[8..<24], as: UTF8.self).trimmingCharacters(in: .whitespaces)
            let length = Int(String(decoding: h[24..<32], as: UTF8.self).trimmingCharacters(in: .whitespaces)) ?? 0
            guard inbox.count >= 32 + length else { return }
            let whole = Data(inbox.prefix(32 + length)); inbox = Data(inbox.dropFirst(32 + length))
            if group == "STATUS" { say(String(format: "%05d", states.count > 1 ? states.removeFirst() : states[0])); continue }
            if group == "INFO" { say(String(format: "FBP%02d", buffers.count > 1 ? buffers.removeFirst() : buffers[0])); continue }
            job += whole
            if name == "START" { printed.append(job); job = Data() }
        }
    }
    private func say(_ s: String) { if !silent { outbox += Data((String(format: "%08d", s.utf8.count + 1) + s + "\r").utf8) } }
}
func run(_ p: PretendPrinter, _ jobs: [Data]) -> String? {
    do { try DnpPrinter(cable: p, sleep: p.wait, now: { p.clock }).run(jobs); return nil }
    catch let f as DnpJob.Failure { return f.message } catch { return "\(error)" }
}

Swift.print("Talking to the printer:")
var p = PretendPrinter()
check(run(p, [firstJob]) == nil && p.printed == [firstJob], "a print arrives whole")
p = PretendPrinter(takes: 5000)
check(run(p, [firstJob, firstJob]) == nil && p.printed == [firstJob, firstJob], "two prints, and a printer that takes small pieces")
p = PretendPrinter(states: [1, 1, 1, 1, 0], buffers: [0, 0, 1])
check(run(p, [firstJob]) == nil && p.printed.count == 1 && p.clock > 2, "a full printer is waited for")
p = PretendPrinter(states: [1100])
check(run(p, [firstJob])?.contains("Paper end") == true && p.printed.isEmpty, "no paper: nothing is sent, and it says so")
p = PretendPrinter(states: [0, 1, 1200])
check(run(p, [firstJob])?.contains("Ribbon end") == true, "the ribbon ends during the print: it says so")
p = PretendPrinter(states: [1], buffers: [0])
check(run(p, [firstJob])?.contains("busy") == true && p.printed.isEmpty, "a printer that stays full is given up on")
p = PretendPrinter(); p.silent = true
check(run(p, [firstJob]) == nil && p.printed == [firstJob], "a printer that never answers still gets the print")
p = PretendPrinter(); p.stuck = true
check(run(p, [firstJob])?.contains("stopped taking") == true, "a stuck printer ends in a message")
p = PretendPrinter(); p.pulled = true
check(run(p, [firstJob]) == "unplugged", "a pulled cable ends in a message")

if failed > 0 { Swift.print("\(failed) failed"); exit(1) }
Swift.print("OK: the DNP print jobs and the printer talk passed")
