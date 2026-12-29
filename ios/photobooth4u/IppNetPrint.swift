import Foundation
import UIKit
import Network

// MARK: - IPP over HTTP (Wi-Fi & Wi-Fi Direct photo printers: Canon SELPHY, Epson, HP, Brother, Liene, DNP WCM Plus)

/// Shared IPP client used by both photobooth4u and RovingDSLRBridge targets.
/// Asks a printer what it can do (Get-Printer-Attributes) and sends a photo (Print-Job) as JPEG over
/// HTTP on port 631, matching Android's NetPrintBridge.kt.
enum IppNet {
    struct Failure: Error {
        let message: String
        /// True when the connection never opened, so nothing at all reached the printer: sending again cannot print twice.
        let unreached: Bool
        init(_ message: String, unreached: Bool = false) {
            self.message = message
            self.unreached = unreached
        }
    }

    struct Caps {
        var model = ""
        var path = "/ipp/print"
        var formats: [String] = []
        var qualities: [Int] = []
        var colorModes: [String] = []
        var mediaTypes: [String] = []
        var mediaSupported: [String] = []
        var mediaReady: [String] = []
        var stateReasons: [String] = []          // printer-state-reasons: "media-empty-error", "media-jam-error" ...
        var serviceName = ""                     // printer-dns-sd-name: how the printer is listed by name on the network (Bonjour)
        var borderlessCap = false
    }

    struct Reply {
        let http: Int
        let ipp: Int
        let body: Data
    }

    struct BonjourPrinter {
        let name: String
        let ip: String
        let port: Int
        let serviceType: String
    }

    private final class Box {
        var reply: Reply?
        var error: String?
        var unreached = false
    }

    private struct Writer {
        var d = Data()
        mutating func u8(_ v: Int) { d.append(UInt8(truncatingIfNeeded: v)) }
        mutating func u16(_ v: Int) { u8(v >> 8); u8(v) }
        mutating func u32(_ v: Int) { u16(v >> 16); u16(v) }
        mutating func str(_ s: String) { let b = Array(s.utf8); u16(b.count); d.append(contentsOf: b) }
        mutating func attr(_ tag: Int, _ name: String, _ value: String) { u8(tag); str(name); str(value) }
        mutating func member(_ name: String) { u8(0x4a); u16(0); str(name) }
        mutating func memberInt(_ name: String, _ v: Int) { member(name); u8(0x21); u16(0); u16(4); u32(v) }
    }

    /// Where printers keep their IPP queue, most common first.
    static let paths = ["/ipp/print", "/ipp", "/", "/ipp/printer", "/printer"]

    // MARK: requests

    static func capsRequest(uri: String) -> Data {
        var w = Writer()
        w.u16(0x0200); w.u16(0x000B); w.u16(0); w.u16(1)          // IPP 2.0, Get-Printer-Attributes, request id 1
        w.u8(0x01)
        w.attr(0x47, "attributes-charset", "utf-8")
        w.attr(0x48, "attributes-natural-language", "en")
        w.attr(0x45, "printer-uri", uri)
        w.attr(0x44, "requested-attributes", "printer-make-and-model")
        let wanted = ["document-format-supported", "print-quality-supported", "print-color-mode-supported", "media-type-supported",
                      "media-supported", "media-ready", "printer-state-reasons", "printer-dns-sd-name",
                      "media-top-margin-supported", "media-bottom-margin-supported", "media-left-margin-supported", "media-right-margin-supported"]
        for n in wanted { w.u8(0x44); w.u16(0); w.str(n) }
        w.u8(0x03)
        return w.d
    }

    static func printJobRequest(uri: String, job: String, doc: Data, wMm: Double, hMm: Double, mediaName: String = "", quality: Int,
                                colorMode: String, mediaType: String, scaling: String, marginMm100: Int) -> Data {
        var w = Writer()
        w.u16(0x0200); w.u16(0x0002); w.u32(1)                    // IPP 2.0, Print-Job, request id 1
        w.u8(0x01)
        w.attr(0x47, "attributes-charset", "utf-8")
        w.attr(0x48, "attributes-natural-language", "en")
        w.attr(0x45, "printer-uri", uri)
        w.attr(0x42, "requesting-user-name", "photobooth")
        w.attr(0x42, "job-name", job)
        w.attr(0x49, "document-format", "image/jpeg")
        w.u8(0x02)
        let margin = max(0, marginMm100)
        if !mediaName.isEmpty {
            w.attr(0x44, "media", mediaName)
            if !mediaType.isEmpty { w.attr(0x44, "media-type", mediaType) }
        } else if wMm > 0 {
            w.u8(0x34); w.str("media-col"); w.u16(0)             // begCollection
            w.member("media-size")
            w.u8(0x34); w.u16(0); w.u16(0)                        // nested begCollection
            w.memberInt("x-dimension", Int((min(wMm, hMm) * 100).rounded()))
            w.memberInt("y-dimension", Int((max(wMm, hMm) * 100).rounded()))
            w.u8(0x37); w.u16(0); w.u16(0)                        // end media-size
            w.memberInt("media-top-margin", margin)
            w.memberInt("media-bottom-margin", margin)
            w.memberInt("media-left-margin", margin)
            w.memberInt("media-right-margin", margin)
            if !mediaType.isEmpty { w.member("media-type"); w.u8(0x44); w.u16(0); w.str(mediaType) }
            w.u8(0x37); w.u16(0); w.u16(0)                        // end media-col
        } else if !mediaType.isEmpty {
            w.u8(0x34); w.str("media-col"); w.u16(0)
            w.member("media-type"); w.u8(0x44); w.u16(0); w.str(mediaType)
            w.u8(0x37); w.u16(0); w.u16(0)
        }
        if !scaling.isEmpty { w.attr(0x44, "print-scaling", scaling) }      // "none" for borderless: the printer must not scale or trim
        if quality != 0 { w.u8(0x23); w.str("print-quality"); w.u16(4); w.u32(quality) }    // enum
        if !colorMode.isEmpty { w.attr(0x44, "print-color-mode", colorMode) }
        w.u8(0x03)
        w.d.append(doc)
        return w.d
    }

    // MARK: network

    static func describe(_ e: URLError) -> String {
        switch e.code {
        case .timedOut:
            return "The printer took too long to answer."
        case .networkConnectionLost:
            return "The printer stopped answering while printing."
        case .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed, .notConnectedToInternet:
            return "Could not reach the printer. Check it is on, on the same Wi-Fi as this device, and that Local Network access is allowed in Settings."
        default:
            return e.localizedDescription
        }
    }

    /// One IPP request. Returns what the printer answered (any HTTP status); throws when it could not be reached at all.
    static func post(ip: String, port: Int, path: String, body: Data, timeout: TimeInterval) throws -> Reply {
        guard let url = URL(string: "http://\(ip):\(port)\(path)") else { throw Failure("Invalid printer address.") }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.httpMethod = "POST"
        req.setValue("application/ipp", forHTTPHeaderField: "Content-Type")
        req.httpBody = body
        let cfg = URLSessionConfiguration.ephemeral
        cfg.allowsCellularAccess = false
        cfg.timeoutIntervalForRequest = timeout
        cfg.timeoutIntervalForResource = timeout + 20
        let session = URLSession(configuration: cfg)
        let box = Box()
        let sema = DispatchSemaphore(value: 0)
        let task = session.dataTask(with: req) { data, resp, error in
            if let http = resp as? HTTPURLResponse {
                let d = data ?? Data()
                var code = -1
                if d.count >= 4 { code = (Int(d[d.startIndex + 2]) << 8) | Int(d[d.startIndex + 3]) }
                box.reply = Reply(http: http.statusCode, ipp: code, body: d)
            } else if let ue = error as? URLError {
                box.error = IppNet.describe(ue)
                // Only a connection that never opened is certain to have sent nothing. A timeout or a dropped connection could
                // have happened after the printer took the photo, so those are never treated as "safe to send again".
                box.unreached = (ue.code == .cannotConnectToHost || ue.code == .cannotFindHost || ue.code == .dnsLookupFailed)
            } else {
                box.error = error?.localizedDescription ?? "The printer did not answer."
            }
            sema.signal()
        }
        task.resume()
        sema.wait()
        session.finishTasksAndInvalidate()
        if let r = box.reply { return r }
        throw Failure(box.error ?? "The printer did not answer.", unreached: box.unreached)
    }

    /// Walks an IPP response and hands every attribute value to the callback (name, value tag, value bytes).
    static func parse(_ b: Data, _ cb: (String, Int, [UInt8]) -> Void) {
        let bytes = [UInt8](b)
        var p = 8
        var last = ""
        func u16(_ i: Int) -> Int { return (Int(bytes[i]) << 8) | Int(bytes[i + 1]) }
        while p < bytes.count {
            let tag = Int(bytes[p])
            p += 1
            if tag == 0x03 { return }
            if tag <= 0x05 { continue }                            // group delimiter
            if p + 2 > bytes.count { return }
            let nl = u16(p)
            p += 2
            if p + nl + 2 > bytes.count { return }
            if nl > 0 {
                last = String(decoding: bytes[p..<(p + nl)], as: UTF8.self)
                p += nl
            }
            let vl = u16(p)
            p += 2
            if p + vl > bytes.count { return }
            cb(last, tag, Array(bytes[p..<(p + vl)]))
            p += vl
        }
    }

    enum Probe {
        case ok(Caps)                // it answered and told us what it is
        case noIpp                   // it is on the network but does not answer IPP questions
        case unreachable             // no answer at all
    }

    /// Asks the printer who it is, what it can print and how it is. Nothing is printed.
    static func probe(ip: String, port: Int) -> Probe {
        for path in paths {
            let uri = "ipp://\(ip):\(port)\(path)"
            let reply: Reply
            do {
                reply = try post(ip: ip, port: port, path: path, body: capsRequest(uri: uri), timeout: 6)
            } catch {
                return .unreachable                                // not reachable: the other paths will not be either
            }
            if reply.http != 200 || reply.ipp < 0 || reply.ipp > 2 { continue }
            var c = Caps()
            c.path = path
            parse(reply.body) { name, tag, raw in
                let value = String(decoding: raw, as: UTF8.self)
                if name == "document-format-supported" && tag == 0x49 { c.formats.append(value.lowercased()) }
                if name == "printer-make-and-model" && (tag == 0x41 || tag == 0x42) && c.model.isEmpty { c.model = value }
                if name == "print-quality-supported" && tag == 0x23 && raw.count == 4 { c.qualities.append(Int(raw[3])) }
                if name == "print-color-mode-supported" && tag == 0x44 { c.colorModes.append(value) }
                if name == "media-type-supported" && (tag == 0x44 || tag == 0x42) { c.mediaTypes.append(value) }
                if name == "media-supported" && (tag == 0x44 || tag == 0x42) { c.mediaSupported.append(value) }
                if name == "media-ready" && (tag == 0x44 || tag == 0x42) { c.mediaReady.append(value) }
                if name == "printer-state-reasons" && tag == 0x44 { c.stateReasons.append(value) }
                if name == "printer-dns-sd-name" && (tag == 0x41 || tag == 0x42) && c.serviceName.isEmpty { c.serviceName = value }
                if name.hasSuffix("-margin-supported") && tag == 0x21 && raw.count == 4 {
                    let v = (Int(raw[0]) << 24) | (Int(raw[1]) << 16) | (Int(raw[2]) << 8) | Int(raw[3])
                    if v == 0 { c.borderlessCap = true }
                }
            }
            return .ok(c)
        }
        return .noIpp
    }

    /// Asks the printer who it is and what it can print. nil when it does not answer IPP.
    static func fetchCaps(ip: String, port: Int) -> Caps? {
        if case .ok(let c) = probe(ip: ip, port: port) { return c }
        return nil
    }

    /// Wakes the printer up: asks again a few times, because one that is coming out of sleep needs several seconds before it answers.
    static func reach(ip: String, port: Int, tries: Int) -> Probe {
        var last: Probe = .unreachable
        let n = max(1, tries)
        for i in 0..<n {
            last = probe(ip: ip, port: port)
            if case .unreachable = last {
                if i < n - 1 { Thread.sleep(forTimeInterval: 2) }
                continue
            }
            return last
        }
        return last
    }

    /// A problem the printer reports about itself (no paper, a jam ...) in plain words, or nil when it reports none.
    static func problem(_ c: Caps) -> String? {
        func has(_ key: String) -> Bool {
            return c.stateReasons.contains(where: { $0.hasPrefix(key) && !$0.hasSuffix("-report") })
        }
        if has("media-jam") { return "The printer reports a paper jam. Clear it and the photo prints by itself." }
        if has("media-empty") { return "The printer reports it is out of paper. Load paper and the photo prints by itself." }
        if has("door-open") || has("cover-open") { return "The printer reports a cover is open. Close it and the photo prints by itself." }
        if has("marker-supply-empty") { return "The printer reports it is out of ink. Refill it and the photo prints by itself." }
        return nil
    }

    // MARK: printing

    /// Stamps the JFIF DPI header (300 or 600 dpi) so the printer does not take the picture for a small one.
    static func jpegAtDpi(_ d: Data, dpi: Int = 300) -> Data {
        let useDpi = max(72, min(2400, dpi > 0 ? dpi : 300))
        var b = [UInt8](d)
        guard b.count >= 20, b[0] == 0xFF, b[1] == 0xD8, b[2] == 0xFF, b[3] == 0xE0,
              b[6] == 0x4A, b[7] == 0x46, b[8] == 0x49, b[9] == 0x46 else { return d }      // "JFIF"
        b[13] = 1                                                  // dots per inch
        b[14] = UInt8((useDpi >> 8) & 0xFF); b[15] = UInt8(useDpi & 0xFF)
        b[16] = UInt8((useDpi >> 8) & 0xFF); b[17] = UInt8(useDpi & 0xFF)
        return Data(b)
    }

    /// The IPP paper type keyword for the booth's paper choice. A printer that lists its types gets one of those; an Epson L8050
    /// does not list them in every case, so for it the standard keyword is sent anyway (a printer that refuses it is asked again without).
    static func mediaTypeKeyword(_ media: String, _ listed: [String], _ hard: Bool) -> String {
        func first(_ pred: (String) -> Bool) -> String? { return listed.first(where: pred) }
        switch media {
        case "plain":
            return first({ $0 == "stationery" }) ?? first({ $0.hasPrefix("stationery") }) ?? (hard ? "stationery" : "")
        case "inkjet":
            return first({ $0 == "stationery-inkjet" }) ?? first({ $0.lowercased().contains("inkjet") }) ?? ""
        case "photo", "photopg":
            return first({ $0 == "photographic-glossy" }) ?? first({ $0.hasPrefix("photographic") }) ?? (hard ? "photographic-glossy" : "")
        case "photosg":
            return first({ $0 == "photographic-semi-gloss" }) ?? (hard ? "photographic-semi-gloss" : "")
        case "matte":
            return first({ $0 == "photographic-matte" }) ?? (hard ? "photographic-matte" : "")
        case "":
            return ""
        default:
            return first({ $0.lowercased() == media.lowercased() }) ?? ""
        }
    }

    static func isSelphy(_ c: Caps) -> Bool {
        let s = (c.model + " " + c.serviceName).lowercased()
        if s.contains("selphy") { return true }
        for code in ["cp820", "cp910", "cp1000", "cp1200", "cp1300", "cp1500",
                     "cp 820", "cp 910", "cp 1000", "cp 1200", "cp 1300", "cp 1500",
                     "cp-820", "cp-910", "cp-1000", "cp-1200", "cp-1300", "cp-1500",
                     "cp_820", "cp_910", "cp_1000", "cp_1200", "cp_1300", "cp_1500"] {
            if s.contains(code) { return true }
        }
        return false
    }

    static func mediaDimsMm(_ rawName: String) -> (Double, Double)? {
        var s = rawName.lowercased()
        for suf in ["_borderless", "-borderless", ".borderless", "_fullbleed", "-fullbleed", "_full-bleed", "-full-bleed"] {
            if s.hasSuffix(suf) { s = String(s.dropLast(suf.count)); break }
        }
        var unit = 0.0
        if s.hasSuffix("mm") { unit = 1.0; s = String(s.dropLast(2)) }
        else if s.hasSuffix("in") { unit = 25.4; s = String(s.dropLast(2)) }
        else { return nil }
        guard let us = s.lastIndex(of: "_") else { return nil }
        let dimPart = s[s.index(after: us)...]
        let parts = dimPart.split(separator: "x")
        guard parts.count == 2, let a = Double(parts[0]), let b = Double(parts[1]), a > 0, b > 0 else { return nil }
        let w = a * unit, h = b * unit
        return (min(w, h), max(w, h))
    }

    /// Matches the booth's requested mm size (e.g. 4x6 = 101.6x152.4 mm) to the printer's own loaded/supported paper within 6 mm
    /// (e.g. Canon SELPHY CP1300 / CP1500 Postcard jpn_hagaki_100x148mm = 100x148 mm).
    static func selphyMedia(_ c: Caps, wMm: Double, hMm: Double) -> (name: String, w: Double, h: Double)? {
        guard wMm > 0, hMm > 0 else { return nil }
        let wantW = min(wMm, hMm), wantH = max(wMm, hMm)
        func best(in list: [String]) -> (String, Double, Double)? {
            var found: (String, Double, Double)? = nil
            var bestDiff = 6.0
            for n in list {
                guard let (mw, mh) = mediaDimsMm(n) else { continue }
                let d = max(abs(mw - wantW), abs(mh - wantH))
                if d <= bestDiff && (found == nil || d < bestDiff - 0.01) {
                    bestDiff = d
                    found = (n, mw, mh)
                }
            }
            return found
        }
        if let r = best(in: c.mediaReady) { return (r.0, r.1, r.2) }
        if let s = best(in: c.mediaSupported) { return (s.0, s.1, s.2) }
        if isSelphy(c) {
            if abs(wantW - 54) < 8 && abs(wantH - 86) < 8 { return ("om_card_54x86mm", 54, 86) }
            if abs(wantW - 89) < 8 && abs(wantH - 119) < 8 { return ("oe_photo-l_3.5x5in", 89, 119) }
            if abs(wantW - 100) < 8 && abs(wantH - 148) < 8 { return ("jpn_hagaki_100x148mm", 100, 148) }
        }
        return nil
    }

    private struct JobAttempt {
        let wMm: Double
        let hMm: Double
        let mediaName: String
        let useOpts: Bool
        let scaling: String
        let marginMm100: Int
    }

    /// Prints one photo. Tries the page size with the quality / paper settings first, then drops them one at a time if the
    /// printer refuses. Retries the same request when a dye-sub printer answers 0x0507 (server-error-busy) mid-ribbon-cycle.
    @discardableResult
    static func printPage(ip: String, port: Int, jpegIn: Data, job: String, wMm: Double, hMm: Double,
                          quality: String, color: String, media: String, borderless: Bool, dpi: Int = 300, known: Caps? = nil) throws -> Int? {
        let jpeg = jpegAtDpi(jpegIn, dpi: dpi)
        let found: Caps? = known ?? fetchCaps(ip: ip, port: port)
        let caps = found ?? Caps()
        let selphy = isSelphy(caps)
        let hardEpsonL = !selphy && caps.model.range(of: "L8050", options: .caseInsensitive) != nil
        var q = 0
        if !selphy {
            if quality == "draft" { q = 3 } else if quality == "normal" { q = 4 } else if quality == "high" || quality == "high720" { q = 5 }
        }
        let qv = (q != 0 && (caps.qualities.contains(q) || hardEpsonL)) ? q : 0
        var cm = ""
        if color == "mono" && caps.colorModes.contains("monochrome") { cm = "monochrome" }
        else if color == "color" && caps.colorModes.contains("color") { cm = "color" }
        let mt = selphy ? "" : mediaTypeKeyword(media, caps.mediaTypes, hardEpsonL)
        let hasOpts = qv != 0 || !cm.isEmpty || !mt.isEmpty
        var attempts: [JobAttempt] = []
        if selphy {
            let matched = selphyMedia(caps, wMm: wMm, hMm: hMm)
            let a = min(wMm, hMm), b = max(wMm, hMm)
            let fallbackDims: (Double, Double) = (a >= 95 && a <= 106 && b >= 142 && b <= 158) ? (100.0, 148.0) : (a, b)
            let zmW = matched?.w ?? fallbackDims.0
            let zmH = matched?.h ?? fallbackDims.1
            // Canon SELPHY CP1300 / CP1500 fullbleed over IPP uses exact sheet dimensions with 0 margins (trying fill, none, and default scaling) before bordered named media.
            attempts = [
                JobAttempt(wMm: zmW, hMm: zmH, mediaName: "", useOpts: false, scaling: "fill", marginMm100: 0),
                JobAttempt(wMm: zmW, hMm: zmH, mediaName: "", useOpts: false, scaling: "none", marginMm100: 0),
                JobAttempt(wMm: zmW, hMm: zmH, mediaName: "", useOpts: false, scaling: "", marginMm100: 0)
            ]
            if let m = matched {
                attempts.append(JobAttempt(wMm: 0, hMm: 0, mediaName: m.name, useOpts: false, scaling: "fill", marginMm100: 0))
                attempts.append(JobAttempt(wMm: 0, hMm: 0, mediaName: m.name, useOpts: false, scaling: "", marginMm100: 0))
            }
            attempts.append(JobAttempt(wMm: 0, hMm: 0, mediaName: "", useOpts: false, scaling: "", marginMm100: 0))
        } else {
            let ownScaling = borderless ? "none" : "fill"
            let rawAttempts: [(Bool, Bool, String, Int)]
            if hasOpts {
                rawAttempts = borderless
                    ? [(true, true, ownScaling, 0), (true, true, "", 0), (true, true, "fill", 300),
                       (true, false, ownScaling, 0), (true, false, "", 0), (true, false, "fill", 300),
                       (false, true, "", 0), (false, false, "", 0)]
                    : [(true, true, ownScaling, 0), (true, true, "", 0), (true, false, ownScaling, 0),
                       (true, false, "", 0), (false, true, "", 0), (false, false, "", 0)]
            } else {
                rawAttempts = borderless
                    ? [(true, false, ownScaling, 0), (true, false, "", 0), (true, false, "fill", 300), (false, false, "", 0)]
                    : [(true, false, ownScaling, 0), (true, false, "", 0), (false, false, "", 0)]
            }
            attempts = rawAttempts.map { JobAttempt(wMm: $0.0 ? wMm : 0, hMm: hMm, mediaName: "", useOpts: $0.1, scaling: $0.2, marginMm100: $0.3) }
        }
        let pathList: [String] = found == nil ? paths : [caps.path]
        var lastErr = "The printer didn't accept the job."
        for at in attempts {
            for path in pathList {
                let uri = "ipp://\(ip):\(port)\(path)"
                let body = printJobRequest(uri: uri, job: job, doc: jpeg, wMm: at.wMm, hMm: at.hMm, mediaName: at.mediaName,
                                           quality: at.useOpts ? qv : 0, colorMode: at.useOpts ? cm : "", mediaType: at.useOpts ? mt : "",
                                           scaling: at.scaling, marginMm100: at.marginMm100)
                var r = try post(ip: ip, port: port, path: path, body: body, timeout: 90)
                let maxBusyTries = selphy ? 24 : 8
                var busyTries = 0
                while r.http == 200 && r.ipp == 0x0507 && busyTries < maxBusyTries {
                    Thread.sleep(forTimeInterval: 2.5)
                    r = try post(ip: ip, port: port, path: path, body: body, timeout: 90)
                    busyTries += 1
                }
                if r.http == 200 && r.ipp >= 0 && r.ipp <= 2 { return jobId(r.body) }
                if r.http == 200 && r.ipp == 0x0507 {
                    let hint = printerBusyHint(ip: ip, port: port, path: path)
                    let extra = hint.isEmpty ? "" : " (\(hint))"
                    throw Failure("The printer is still busy with the previous photo (code 0x507)\(extra). If its light keeps blinking, press the printer's Stop/Cancel button or turn it off and back on, then print again.")
                }
                if r.http == 200 && r.ipp == 0x406 {
                    lastErr = "The printer says it has no print queue (code 0x406). Check that IPP / AirPrint is turned on for it."
                } else if r.http == 200 {
                    lastErr = "The printer refused the photo (code 0x" + String(r.ipp, radix: 16) + ")."
                } else if r.http == 426 || r.http == 301 || r.http == 302 {
                    lastErr = "This printer only accepts secure printing, which the app doesn't support yet."
                } else if r.http != 404 {
                    lastErr = "The printer answered with HTTP \(r.http)."
                }
            }
        }
        throw Failure(lastErr)
    }

    // MARK: watching a job after the printer took it

    /// The job number the printer gave a photo it accepted.
    static func jobId(_ body: Data) -> Int? {
        var id: Int? = nil
        parse(body) { name, tag, raw in
            if name == "job-id" && tag == 0x21 && raw.count == 4 && id == nil {
                id = (Int(raw[0]) << 24) | (Int(raw[1]) << 16) | (Int(raw[2]) << 8) | Int(raw[3])
            }
        }
        return id
    }

    static func jobStateRequest(uri: String, jobId: Int) -> Data {
        var w = Writer()
        w.u16(0x0200); w.u16(0x0009); w.u32(2)                    // IPP 2.0, Get-Job-Attributes, request id 2
        w.u8(0x01)
        w.attr(0x47, "attributes-charset", "utf-8")
        w.attr(0x48, "attributes-natural-language", "en")
        w.attr(0x45, "printer-uri", uri)
        w.u8(0x21); w.str("job-id"); w.u16(4); w.u32(jobId)
        w.attr(0x44, "requested-attributes", "job-state")
        w.u8(0x03)
        return w.d
    }

    static func printerBusyHint(ip: String, port: Int, path: String) -> String {
        let uri = "ipp://\(ip):\(port)\(path)"
        var w = Writer()
        w.u16(0x0200); w.u16(0x000B); w.u32(3)                    // IPP 2.0, Get-Printer-Attributes
        w.u8(0x01)
        w.attr(0x47, "attributes-charset", "utf-8")
        w.attr(0x48, "attributes-natural-language", "en")
        w.attr(0x45, "printer-uri", uri)
        w.attr(0x44, "requested-attributes", "printer-state-reasons")
        w.u8(0x03)
        guard let reply = try? post(ip: ip, port: port, path: path, body: w.d, timeout: 5),
              reply.http == 200, reply.ipp >= 0, reply.ipp <= 2 else { return "" }
        var out: [String] = []
        parse(reply.body) { name, tag, raw in
            guard name == "printer-state-reasons", tag == 0x44 else { return }
            let s = String(decoding: raw, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !s.isEmpty, s != "none", s != "other" else { return }
            let low = s.lowercased()
            let label: String
            if low.contains("media-empty") || low.contains("media-needed") { label = "out of paper" }
            else if low.contains("media-jam") { label = "paper jam" }
            else if low.contains("cover-open") || low.contains("door-open") { label = "cover open" }
            else if low.contains("marker-supply-empty") { label = "ink empty" }
            else if low.contains("paused") { label = "printer paused" }
            else if low.contains("spool-area-full") { label = "printer memory full" }
            else { label = s.replacingOccurrences(of: "-error", with: "").replacingOccurrences(of: "-warning", with: "") }
            if !out.contains(label) && out.count < 3 { out.append(label) }
        }
        return out.joined(separator: ", ")
    }

    enum JobCheck {
        case state(Int)              // 3 waiting, 4 held, 5 printing, 6 stopped, 7 cancelled, 8 aborted, 9 done
        case gone                    // done and forgotten by the printer, or it cannot tell: nothing more to learn
        case unreachable             // no answer this time (a printer that is busy printing often ignores the network for a while)
    }

    static func jobCheck(ip: String, port: Int, path: String, jobId: Int) -> JobCheck {
        let uri = "ipp://\(ip):\(port)\(path)"
        let reply: Reply
        do {
            reply = try post(ip: ip, port: port, path: path, body: jobStateRequest(uri: uri, jobId: jobId), timeout: 8)
        } catch {
            return .unreachable
        }
        if reply.http != 200 || reply.ipp < 0 || reply.ipp > 2 { return .gone }
        var st = 0
        parse(reply.body) { name, tag, raw in
            if name == "job-state" && tag == 0x23 && raw.count == 4 { st = Int(raw[3]) }
        }
        return st == 0 ? .gone : .state(st)
    }

    /// Waits for the final IPP job to complete when "Wait for the print before showing the QR" is on, double-checking printer faults if it takes long.
    static func waitJobComplete(ip: String, port: Int, path: String, jobId: Int?, maxSeconds: TimeInterval = 45) -> String? {
        Thread.sleep(forTimeInterval: 1.5)
        guard let id = jobId, id > 0 else {
            Thread.sleep(forTimeInterval: 2.5)
            return nil
        }
        let started = Date()
        var lastDoubleCheck: Date? = nil
        while Date().timeIntervalSince(started) < maxSeconds {
            switch jobCheck(ip: ip, port: port, path: path, jobId: id) {
            case .gone:
                return nil
            case .state(let st) where st == 9:
                return nil
            case .state(let st) where st == 7 || st == 8:
                return "Print job was canceled or aborted by the printer"
            case .state(let st) where st == 6:
                let hint = printerBusyHint(ip: ip, port: port, path: path)
                return hint.isEmpty ? "Printer paused or stopped" : hint
            case .unreachable, .state:
                let elapsed = Date().timeIntervalSince(started)
                if elapsed >= 18.0 && (lastDoubleCheck == nil || Date().timeIntervalSince(lastDoubleCheck!) >= 5.0) {
                    lastDoubleCheck = Date()
                    let hint = printerBusyHint(ip: ip, port: port, path: path)
                    if !hint.isEmpty {
                        let low = hint.lowercased()
                        if low.contains("out of paper") || low.contains("paper jam") || low.contains("cover open") || low.contains("ink empty") || low.contains("paused") || low.contains("memory full") {
                            return hint
                        }
                    }
                }
                Thread.sleep(forTimeInterval: 1.8)
            }
        }
        return nil
    }

    /// Waits between multi-sheet IPP prints on a Canon SELPHY so the next sheet does not collide with the 4-pass dye-sub cycle.
    static func waitJobIdle(ip: String, port: Int, path: String, jobId: Int?, maxSeconds: TimeInterval = 75) {
        Thread.sleep(forTimeInterval: 1.5)
        guard let id = jobId, id > 0 else {
            Thread.sleep(forTimeInterval: 4.0)
            return
        }
        let started = Date()
        while Date().timeIntervalSince(started) < maxSeconds {
            switch jobCheck(ip: ip, port: port, path: path, jobId: id) {
            case .gone:
                return
            case .state(let st) where st >= 7:
                return
            case .unreachable, .state:
                Thread.sleep(forTimeInterval: 2.0)
            }
        }
    }

    /// Follows the photos after the printer took them. Returns a plain-language warning when one did not print, and nil when
    /// all is well. It stays silent when it cannot tell (a printer that never answers questions about a job proves nothing).
    static func watchJobs(ip: String, port: Int, path: String, ids: [Int], maxSeconds: TimeInterval) -> String? {
        var open = ids
        let started = Date()
        var stoppedSince: Date? = nil
        var sawItWaiting = false
        while !open.isEmpty && Date().timeIntervalSince(started) < maxSeconds {
            Thread.sleep(forTimeInterval: 4)
            var still: [Int] = []
            var anyStopped = false
            for id in open {
                switch jobCheck(ip: ip, port: port, path: path, jobId: id) {
                case .unreachable:
                    still.append(id)
                case .gone:
                    break
                case .state(let st):
                    if st == 7 || st == 8 {
                        return "The printer dropped a photo before it finished printing. Check it for paper, ink or an error message, then print again."
                    }
                    if st != 9 {
                        still.append(id)
                        sawItWaiting = true
                        if st == 6 { anyStopped = true }
                    }
                }
            }
            open = still
            if anyStopped {
                if stoppedSince == nil { stoppedSince = Date() }
            } else {
                stoppedSince = nil
            }
            if let s = stoppedSince, Date().timeIntervalSince(s) > 20 {
                return "The printer has paused printing. Check it for paper, ink, a jam or an error message. It carries on by itself once that is fixed."
            }
        }
        if !open.isEmpty && sawItWaiting {
            return "The printer has not finished printing. Check it is on and has paper and ink."
        }
        return nil
    }

    // MARK: finding a printer by Bonjour

    private final class FindBox {
        private let lock = NSLock()
        private var ep: Network.NWEndpoint?
        private var addr: String?
        var endpoint: Network.NWEndpoint? { lock.lock(); defer { lock.unlock() }; return ep }
        var address: String? { lock.lock(); defer { lock.unlock() }; return addr }
        /// true the first time only
        func setEndpoint(_ e: Network.NWEndpoint) -> Bool {
            lock.lock(); defer { lock.unlock() }
            if ep != nil { return false }
            ep = e
            return true
        }
        func setAddress(_ a: String) { lock.lock(); addr = a; lock.unlock() }
    }

    /// Looks for the printer on the network by the name it is listed under (Bonjour), so a new address, when the router gave it a
    /// different one, is found again. Returns its IPv4 address, or nil when it is not seen within the wait.
    static func findByName(_ name: String, serviceType: String = "_ipp._tcp", wait: TimeInterval) -> String? {
        let want = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if want.isEmpty { return nil }
        let box = FindBox()
        let q = DispatchQueue(label: "com.photobooth4u.ipp.find")
        let seen = DispatchSemaphore(value: 0)
        let browser = Network.NWBrowser(for: .bonjour(type: serviceType, domain: nil), using: .tcp)
        browser.browseResultsChangedHandler = { results, _ in
            for r in results {
                if case let .service(n, _, _, _) = r.endpoint {
                    let have = n.lowercased()
                    if have == want || have.hasPrefix(want) {
                        if box.setEndpoint(r.endpoint) { seen.signal() }
                        return
                    }
                }
            }
        }
        browser.start(queue: q)
        let got = seen.wait(timeout: .now() + wait)
        browser.cancel()
        guard got == .success, let ep = box.endpoint else { return nil }

        // Connect to it once to learn which IPv4 address that name stands for right now.
        let params = Network.NWParameters.tcp
        params.prohibitedInterfaceTypes = [.cellular]
        if let ipOpts = params.defaultProtocolStack.internetProtocol as? Network.NWProtocolIP.Options { ipOpts.version = .v4 }
        let conn = Network.NWConnection(to: ep, using: params)
        let done = DispatchSemaphore(value: 0)
        conn.stateUpdateHandler = { (state: Network.NWConnection.State) in
            switch state {
            case .ready:
                if let remote = conn.currentPath?.remoteEndpoint, case let .hostPort(host, _) = remote, case let .ipv4(a) = host {
                    box.setAddress(a.rawValue.map { String($0) }.joined(separator: "."))
                }
                done.signal()
            case .failed, .cancelled:
                done.signal()
            default:
                break
            }
        }
        conn.start(queue: q)
        _ = done.wait(timeout: .now() + 6)
        conn.cancel()
        return box.address
    }

    /// Resolves a Bonjour NWEndpoint to its current IPv4 address + TCP port.
    static func resolveEndpoint(_ endpoint: Network.NWEndpoint, timeout: TimeInterval = 3.5) -> (ip: String, port: Int)? {
        let q = DispatchQueue(label: "com.photobooth4u.ipp.resolve")
        let params = Network.NWParameters.tcp
        params.prohibitedInterfaceTypes = [.cellular]
        if let ipOpts = params.defaultProtocolStack.internetProtocol as? Network.NWProtocolIP.Options { ipOpts.version = .v4 }
        let conn = Network.NWConnection(to: endpoint, using: params)
        let lock = NSLock()
        var resolved: (String, Int)?
        var finished = false
        let sema = DispatchSemaphore(value: 0)
        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                if let remote = conn.currentPath?.remoteEndpoint,
                   case let .hostPort(host, port) = remote,
                   case let .ipv4(a) = host {
                    let ipStr = a.rawValue.map { String($0) }.joined(separator: ".")
                    lock.lock()
                    if !finished {
                        finished = true
                        resolved = (ipStr, Int(port.rawValue))
                        sema.signal()
                    }
                    lock.unlock()
                } else {
                    lock.lock()
                    if !finished { finished = true; sema.signal() }
                    lock.unlock()
                }
            case .failed, .cancelled:
                lock.lock()
                if !finished { finished = true; sema.signal() }
                lock.unlock()
            default:
                break
            }
        }
        conn.start(queue: q)
        _ = sema.wait(timeout: .now() + timeout)
        conn.cancel()
        lock.lock()
        let out = resolved
        lock.unlock()
        return out
    }

    /// Discovers all Bonjour-advertised Wi-Fi printers on the local network (_ipp._tcp, _printer._tcp, _pdl-datastream._tcp).
    static func discoverBonjourPrinters(
        serviceTypes: [String] = ["_ipp._tcp", "_printer._tcp", "_pdl-datastream._tcp"],
        wait: TimeInterval = 2.6
    ) -> [BonjourPrinter] {
        let q = DispatchQueue(label: "com.photobooth4u.ipp.browse")
        let lock = NSLock()
        var foundEndpoints: [(name: String, type: String, ep: Network.NWEndpoint)] = []
        var seenKeys = Set<String>()
        var browsers: [Network.NWBrowser] = []

        for stype in serviceTypes {
            let b = Network.NWBrowser(for: .bonjour(type: stype, domain: nil), using: .tcp)
            b.browseResultsChangedHandler = { results, _ in
                lock.lock()
                for r in results {
                    if case let .service(n, _, _, _) = r.endpoint {
                        let key = "\(stype):\(n.lowercased())"
                        if seenKeys.insert(key).inserted {
                            foundEndpoints.append((n, stype, r.endpoint))
                        }
                    }
                }
                lock.unlock()
            }
            b.start(queue: q)
            browsers.append(b)
        }

        Thread.sleep(forTimeInterval: wait)
        for b in browsers { b.cancel() }

        lock.lock()
        let items = foundEndpoints
        lock.unlock()

        var out: [BonjourPrinter] = []
        let outLock = NSLock()
        let grp = DispatchGroup()
        for item in items.prefix(24) {
            grp.enter()
            DispatchQueue.global(qos: .utility).async {
                if let res = resolveEndpoint(item.ep, timeout: 2.8) {
                    outLock.lock()
                    out.append(BonjourPrinter(name: item.name, ip: res.ip, port: res.port, serviceType: item.type))
                    outLock.unlock()
                }
                grp.leave()
            }
        }
        _ = grp.wait(timeout: .now() + 4.0)
        return out
    }
}

// MARK: - Saved AirPrint printer (booth and roving)

/// iPadOS must be asked to contact a printer made from a saved address before it can print to it (Apple: UIPrinter.contactPrinter).
enum SavedAirPrint {
    /// The printer when it answers, else nil. Not on the main thread.
    private static func contact(_ url: URL, timeout: TimeInterval = 8.0) -> UIPrinter? {
        let sema = DispatchSemaphore(value: 0)
        let box = NSLock()
        var result: UIPrinter?
        DispatchQueue.main.async {
            let printer = UIPrinter(url: url)
            printer.contactPrinter { available in
                box.lock(); if available { result = printer }; box.unlock()
                sema.signal()
            }
        }
        _ = sema.wait(timeout: .now() + timeout)
        box.lock(); defer { box.unlock() }
        return result
    }

    /// The printer at its saved address, or at the address its name has now (the router gave it a new one). The address that
    /// answered comes back with it, to save. nil when it is off, unplugged or on another Wi-Fi. Not on the main thread.
    static func reach(url: URL, name: String) -> (printer: UIPrinter, url: URL)? {
        if let p = contact(url) { return (p, url) }
        let want = name.lowercased()
        if !want.isEmpty,
           let hit = IppNet.discoverBonjourPrinters(serviceTypes: ["_ipp._tcp"], wait: 2.0).first(where: { $0.name.lowercased() == want }),
           let moved = URL(string: "ipp://\(hit.ip):\(hit.port)/ipp/print"), moved != url,
           let p = contact(moved) {
            return (p, moved)
        }
        // Once more: the first knock can be what wakes a sleeping printer
        if let p = contact(url) { return (p, url) }
        return nil
    }
}
