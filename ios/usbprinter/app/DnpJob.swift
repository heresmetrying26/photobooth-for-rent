import CoreGraphics
import Foundation
import ImageIO

/// What a DNP DS-RX1 / DS-RX1HS needs to be told to print a photo. The same print job as Android's DnpJob.kt and the laptop
/// app's desktop/lib/dnpusb.mjs: a change to one belongs in all three (ios/tests/dnp-usb compares this one with the laptop's).
///
/// Every command is 32 bytes: ESC "P", a 6-letter group, a 16-letter name, an 8-digit length of what follows (or spaces).
/// A job is the paper size, finish, cut and copies, then three 8-bit pictures (bottom row first, 300 dpi), then START.
enum DnpJob {
    struct Failure: Error { let message: String; init(_ m: String) { message = m } }

    /// cols x rows is what is sent (the print head is always 1920 dots wide). printCols is the part that lands on the paper.
    struct Sheet: Equatable { let code: String, cols: Int, rows: Int, printCols: Int, name: String }
    static let sheet4x6 = Sheet(code: "02", cols: 1920, rows: 1240, printCols: 1844, name: "4x6")
    static let sheet6x8 = Sheet(code: "04", cols: 1920, rows: 2436, printCols: 1844, name: "6x8")

    private static func near(_ a: Double, _ b: Double, _ tol: Double) -> Bool { abs(a - b) <= tol }

    /// A single 2x6 strip is printed twice, side by side, on a 4x6 sheet that the printer cuts in half.
    static func isSingleStrip(_ widthMm: Double, _ heightMm: Double) -> Bool {
        let s = min(widthMm, heightMm), l = max(widthMm, heightMm)
        return s > 0 && s <= 60 && near(l, 152.4, 8)
    }

    /// The sheet for a paper size in mm, either way up. The RX1 has paper rolls for 4x6 and 6x8 only.
    static func sheet(_ widthMm: Double, _ heightMm: Double) throws -> Sheet {
        if isSingleStrip(widthMm, heightMm) { return sheet4x6 }
        let s = min(widthMm, heightMm), l = max(widthMm, heightMm)
        if near(s, 101.6, 6) && near(l, 152.4, 6) { return sheet4x6 }
        if near(s, 152.4, 5) && near(l, 203.2, 6) { return sheet6x8 }
        throw Failure("The DNP RX1 can't print \(Int(s.rounded()))×\(Int(l.rounded())) mm. Choose 4×6, 2×6 or 6×8 paper.")
    }

    static func command(_ group: String, _ name: String, _ payload: String? = nil) -> Data {
        header(group, name, payload.map { $0.utf8.count }) + Data((payload ?? "").utf8)
    }

    private static func header(_ group: String, _ name: String, _ length: Int?) -> Data {
        var h = Data(repeating: 0x20, count: 32)
        h[0] = 0x1b; h[1] = 0x50
        for (i, c) in group.utf8.prefix(6).enumerated() { h[2 + i] = c }
        for (i, c) in name.utf8.prefix(16).enumerated() { h[8 + i] = c }
        if let n = length { for (i, c) in String(format: "%08d", n).utf8.enumerated() { h[24 + i] = c } }
        return h
    }

    /// The booth's print colour settings (-100...100), worked out the way Android does.
    struct ColorAdjust {
        var brightness = 0, red = 0, green = 0, blue = 0
        init() {}
        init(_ options: [String: Any]) {
            func v(_ k: String) -> Int { max(-100, min(100, (options[k] as? NSNumber)?.intValue ?? 0)) }
            brightness = v("brightness"); red = v("red"); green = v("green"); blue = v("blue")
        }
        func table(_ channel: Int) -> [UInt8] {
            let add = Double(brightness + channel) * 2.55
            return (0...255).map { UInt8(max(0, min(255, (Double($0) + add).rounded()))) }
        }
    }

    /// One complete print job for a picture file (JPEG or PNG).
    static func build(picture: Data, widthMm: Double, heightMm: Double, copies: Int, matte: Bool, stripCut: Bool,
                      adjust: ColorAdjust = ColorAdjust()) throws -> Data {
        guard let src = CGImageSourceCreateWithData(picture as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(src, 0, nil) else { throw Failure("Could not read the picture to print.") }
        return try build(image: image, widthMm: widthMm, heightMm: heightMm, copies: copies, matte: matte, stripCut: stripCut, adjust: adjust)
    }

    static func build(image: CGImage, widthMm: Double, heightMm: Double, copies: Int, matte: Bool, stripCut: Bool,
                      adjust: ColorAdjust = ColorAdjust()) throws -> Data {
        let sheet = try self.sheet(widthMm, heightMm)
        var page = image
        var cut = stripCut
        if isSingleStrip(widthMm, heightMm) { page = try twoUp(image); cut = true }
        if sheet != sheet4x6 { cut = false }      // the 2-inch cut only exists on 4x6 sheets

        // Turn the page so its long side runs the same way as the printed area's long side.
        let turn = (sheet.printCols > sheet.rows) != (page.width > page.height)
        let pw = CGFloat(turn ? page.height : page.width), ph = CGFloat(turn ? page.width : page.height)
        let all = CGRect(x: 0, y: 0, width: sheet.cols, height: sheet.rows)
        let box = CGRect(x: (sheet.cols - sheet.printCols) / 2, y: 0, width: sheet.printCols, height: sheet.rows)
        let scale = max(box.width / pw, box.height / ph)

        let ctx = try canvas(sheet.cols, sheet.rows)
        // The dots outside the paper get the page stretched, so a slightly off-centre cut never shows white. Then the page itself
        // fills the paper, cropped in the middle where the shapes differ a little.
        draw(page, in: all, turned: turn, on: ctx)
        ctx.clip(to: box)
        draw(page, in: CGRect(x: box.midX - pw * scale / 2, y: box.midY - ph * scale / 2, width: pw * scale, height: ph * scale), turned: turn, on: ctx)
        return try encode(ctx, sheet: sheet, copies: copies, matte: matte, cut: cut, adjust: adjust)
    }

    /// A strip (stood upright) twice, side by side: a portrait 4x6 page.
    private static func twoUp(_ strip: CGImage) throws -> CGImage {
        let turn = strip.width > strip.height
        let w = turn ? strip.height : strip.width, h = turn ? strip.width : strip.height
        let ctx = try canvas(w * 2, h)
        draw(strip, in: CGRect(x: 0, y: 0, width: w, height: h), turned: turn, on: ctx)
        draw(strip, in: CGRect(x: w, y: 0, width: w, height: h), turned: turn, on: ctx)
        guard let out = ctx.makeImage() else { throw Failure("Not enough memory to prepare the strip.") }
        return out
    }

    private static func canvas(_ w: Int, _ h: Int) throws -> CGContext {
        // Bytes in memory: blue, green, red, unused. Row 0 is the top of the picture.
        let info = CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space, bitmapInfo: info) else {
            throw Failure("Not enough memory to prepare the photo.")
        }
        ctx.interpolationQuality = .high
        ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
        ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        return ctx
    }

    /// Draws the page into a rectangle; turned = a quarter turn clockwise first.
    private static func draw(_ page: CGImage, in r: CGRect, turned: Bool, on ctx: CGContext) {
        guard turned else { ctx.draw(page, in: r); return }
        ctx.saveGState()
        ctx.translateBy(x: r.midX, y: r.midY)
        ctx.rotate(by: -.pi / 2)
        ctx.draw(page, in: CGRect(x: -r.height / 2, y: -r.width / 2, width: r.height, height: r.width))
        ctx.restoreGState()
    }

    private static func encode(_ ctx: CGContext, sheet: Sheet, copies: Int, matte: Bool, cut: Bool, adjust: ColorAdjust) throws -> Data {
        guard let pixels = ctx.data else { throw Failure("Not enough memory to prepare the photo.") }
        let cols = sheet.cols, rows = sheet.rows
        let pixOff = 54 + 1024 + 10               // BMP header, an empty palette, and 10 bytes the printer expects before the picture
        let fileSize = pixOff + cols * rows

        // The order of these commands is the one DNP's own Windows driver uses.
        var out = Data(capacity: (32 + fileSize) * 3 + 400)
        out += command("IMAGE", "MULTICUT", "000000" + sheet.code)
        out += command("CNTRL", "OVERCOAT", matte ? "00000001" : "00000000")
        out += command("CNTRL", "BUFFCNTRL", "00000000")
        out += command("CNTRL", "CUTTER", cut ? "00000120" : "00000000")
        out += command("CNTRL", "QTY", String(format: "%07d\r", max(1, min(99, copies))))

        let src = pixels.assumingMemoryBound(to: UInt8.self), rowBytes = ctx.bytesPerRow
        // Yellow prints the blue channel, magenta the green one, cyan the red one (255 = no ink).
        for (letter, channel, table) in [("Y", 0, adjust.table(adjust.blue)), ("M", 1, adjust.table(adjust.green)), ("C", 2, adjust.table(adjust.red))] {
            out += header("IMAGE", letter + "PLANE", fileSize)
            out += bmpHeader(cols, rows, fileSize, pixOff)
            var plane = [UInt8](repeating: 0, count: cols * rows)
            plane.withUnsafeMutableBufferPointer { p in
                table.withUnsafeBufferPointer { t in
                    for y in 0..<rows {
                        let from = src + y * rowBytes + channel
                        let to = p.baseAddress! + (rows - 1 - y) * cols       // BMP rows run bottom to top
                        for x in 0..<cols { to[x] = t[Int(from[x * 4])] }
                    }
                }
            }
            out.append(contentsOf: plane)
        }
        out += command("CNTRL", "START")
        return out
    }

    private static func bmpHeader(_ w: Int, _ h: Int, _ fileSize: Int, _ pixOff: Int) -> Data {
        var b = Data(count: pixOff)
        func put(_ v: Int, _ at: Int, _ n: Int) { for i in 0..<n { b[at + i] = UInt8((v >> (8 * i)) & 0xff) } }
        b[0] = 0x42; b[1] = 0x4d
        put(fileSize, 2, 4); put(pixOff, 10, 4); put(40, 14, 4)
        put(w, 18, 4); put(h, 22, 4); put(1, 26, 2); put(8, 28, 2); put(w * h, 34, 4)
        put(11811, 38, 4); put(11811, 42, 4)      // 300 dpi in dots per metre
        return b
    }
}

/// The cable: how DnpPrinter reaches the printer. The app uses the driver; the test uses a pretend printer.
protocol DnpCable {
    /// Sends one piece and returns how many bytes the printer took. Throws when the printer stops taking them.
    func send(_ bytes: UnsafeRawBufferPointer, timeoutMs: UInt32) throws -> Int
    /// The bytes the printer has to say, or nothing when it stays quiet for that long.
    func receive(timeoutMs: UInt32) -> Data
    var maxSend: Int { get }
}

/// Talks to the printer: asks how it is, sends the jobs, and waits for the last sheet. Same steps as Android's DnpJob.send.
struct DnpPrinter {
    let cable: DnpCable
    var sleep: (TimeInterval) -> Void = { Thread.sleep(forTimeInterval: $0) }
    var now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }

    func run(_ jobs: [Data]) throws {
        var answers = true
        for job in jobs {
            let t0 = now()
            while answers {
                guard let st = try status() else { answers = false; break }     // it never answers: print anyway
                if st >= 1000 { throw DnpJob.Failure("DNP printer: " + Self.text(st)) }
                guard let free = try number("INFO", "FREE_PBUFFER"), free <= 0 else { break }
                if now() - t0 > 90 { throw DnpJob.Failure("The DNP printer stayed busy for 90 seconds. Check it and try again.") }
                sleep(1)
            }
            try write(job)
        }
        guard answers else { return }
        // Wait for the last sheet (up to 2 minutes), so that "paper end" or "ribbon end" is reported.
        let t0 = now()
        var started = false
        while now() - t0 < 120 {
            sleep(1)
            guard let st = try status() else { return }
            if st >= 1000 { throw DnpJob.Failure("DNP printer: " + Self.text(st)) }
            if st == 1 { started = true }
            if (st == 0 || st == 900) && (started || now() - t0 > 6) { return }
        }
    }

    /// 0 idle, 1 printing, 1000 and up an error, nil when the printer does not answer.
    func status() throws -> Int? { try number("STATUS", "") }

    private func write(_ data: Data) throws {
        try data.withUnsafeBytes { (all: UnsafeRawBufferPointer) in
            var at = 0, idle = 0
            while at < all.count {
                // Never send a piece again after it failed: the printer may hold part of it, and a repeat would be read as picture.
                let n = try cable.send(UnsafeRawBufferPointer(rebasing: all[at..<min(all.count, at + cable.maxSend)]), timeoutMs: 60_000)
                at += n
                idle = n == 0 ? idle + 1 : 0
                if idle >= 10 { throw DnpJob.Failure("The DNP printer stopped taking the photo. Turn it off and on, then try again.") }
                if n == 0 { sleep(0.05) }
            }
        }
    }

    private func number(_ group: String, _ name: String) throws -> Int? {
        guard let s = try ask(group, name) else { return nil }
        let digits = s.drop { !$0.isNumber }.prefix { $0.isNumber }
        return Int(digits)
    }

    /// Asks the printer something. The answer is an 8-digit length, then that many letters.
    private func ask(_ group: String, _ name: String) throws -> String? {
        for _ in 0..<8 { if cable.receive(timeoutMs: 60).isEmpty { break } }      // drop anything left from before
        try write(DnpJob.command(group, name))
        var got = Data()
        let t0 = now()
        while now() - t0 < 4 {
            let more = cable.receive(timeoutMs: 1500)
            got += more
            if got.count >= 8 {
                guard let n = Int(text(got.prefix(8))) else { return text(got) }
                if got.count >= 8 + n { return text(got.dropFirst(8).prefix(n)) }
            }
            if more.isEmpty { sleep(0.02) }
        }
        return got.count > 8 ? text(got.dropFirst(8)) : nil
    }

    private func text(_ d: Data) -> String {
        String(decoding: d, as: UTF8.self).trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(.controlCharacters))
    }

    static func text(_ st: Int) -> String {
        switch st {
        case 1000: return "Cover open. Close the printer door."
        case 1010: return "No scrap box. Put the scrap box back."
        case 1100: return "Paper end. Load a new paper roll."
        case 1200: return "Ribbon end. Load a new ribbon."
        case 1300: return "Paper jam. Open the printer and clear the paper."
        case 1400: return "Ribbon error. Check that the ribbon is loaded properly."
        case 1500: return "The loaded paper doesn't match the print size chosen."
        case 1600: return "Data error. Turn the printer off and on, then try again."
        case 2300: return "Cutter error."
        case 2500: return "Print head temperature error."
        case 2600, 2610: return "Paper temperature error."
        case 2700: return "Ribbon tension error."
        case 2800: return "The printer could not read the ribbon's tag."
        case 3000: return "System error. Turn the printer off and on."
        default: return "Printer error \(st)."
        }
    }
}
