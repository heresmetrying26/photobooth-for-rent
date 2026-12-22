import Foundation
import Darwin
import UIKit
import CoreGraphics
import ImageIO
import Network

/**
 * photobooth4u — iPad Epson ESC/P-R Raster Engine, RFC 1179 LPD (:515), Raw (:9100) & Model Probe (SNMP :161 / HTTP :80)
 *
 * Ports Android's `EscprJob.kt` + `NetPrintBridge.kt` Wi-Fi / Wi-Fi Direct printing stack to iPadOS so printers without
 * Apple AirPrint — specifically the Epson EcoTank L8050 over Wi-Fi Direct (192.168.223.1, LPD port 515) and router
 * Wi-Fi (port 631 / 9100 / 515) — print borderless 360 dpi and opt-in 720 dpi photos directly from the iPad app.
 */

// MARK: - ESC/P-R Raster Encoder (64-row low-RAM strip streaming)

enum EscprJob {
    static let dpi = 360
    static let border = 42                         // 3 mm at 360 dpi

    static let mediaPlain = 0x00
    static let mediaMatte = 0x05
    static let mediaPremiumGlossy = 0x0B           // EPS_MTID_PGPHOTO
    static let mediaSemiGloss = 0x0C
    static let mediaEpsonGlossy = 0x34             // Epson Photo Paper Glossy (L8050 Windows driver setq byte 0)

    private static let blLeft = 36                 // generic Epson borderless bleed at 360 dpi
    private static let blTop = 42
    private static let blExtraW = 72
    private static let blExtraH = 112
    private static let streamStripH = 64

    // Diagnostics only: what the last job contained (paper and quality bytes, sizes, rows). Read by the iPad print log line.
    // Nothing here changes the bytes that are sent.
    private static let infoLock = NSLock()
    private static var lastInfo: [String: Any] = [:]
    static func lastJobInfo() -> [String: Any] {
        infoLock.lock(); defer { infoLock.unlock() }
        return lastInfo
    }
    static func resetJobInfo() {
        infoLock.lock(); lastInfo = [:]; infoLock.unlock()
    }
    fileprivate static func setJobInfo(_ d: [String: Any]) {
        infoLock.lock(); lastInfo = d; infoLock.unlock()
    }

    struct Config {
        var dpi: Int = 360
        var mediaCode: Int = EscprJob.mediaEpsonGlossy
        var qualityCode: Int = 2                   // 0 draft, 1 standard, 2 high
        var borderless: Bool = true
        var l8050Geo: Bool = true
        var sendSetiChku: Bool = true
        var mono: Bool = false
        var brightness: Int = 0
        var red: Int = 0
        var green: Int = 0
        var blue: Int = 0
        var sendSetm: Bool = false
        var rhv2: Bool = false                     // ESC/P-R2 RHV2 compression (setq[6]=0x03, seti[0]=0x01, setn=0x00, 16-row bsnd bands)
        // The whole job laid out the way Epson's own Windows L8050 driver writes it (tools/epson-l8050, file-port captures 2026-11-29):
        // a status set-up + 64 KB of padding, then the job set-up (DP SN US DR PP, paper source 0), ESC ( A, the ESC/P-R2 header,
        // RHV2 bands, and LD twice at the end. Needs rhv2. The plain RGB (dsnd) job never printed on a client's L8050 over Wi-Fi.
        var driverJob: Bool = false
    }

    enum Failure: LocalizedError {
        case invalidImage
        case sheetTooSmall
        var errorDescription: String? {
            switch self {
            case .invalidImage: return "Couldn't read the picture to print."
            case .sheetTooSmall: return "Sheet too small."
            }
        }
    }

    private static func be16(_ v: Int) -> [UInt8] {
        return [UInt8((v >> 8) & 0xFF), UInt8(v & 0xFF)]
    }

    private static func be32(_ v: Int) -> [UInt8] {
        return [
            UInt8((v >> 24) & 0xFF),
            UInt8((v >> 16) & 0xFF),
            UInt8((v >> 8) & 0xFF),
            UInt8(v & 0xFF)
        ]
    }

    private static func ascii(_ s: String) -> [UInt8] {
        return Array(s.utf8)
    }

    /// Sheet dimensions in 1/360 inch for Epson borderless photo sizes; nil for other sizes.
    static func epsonBorderlessPaper(widthMm: Double, heightMm: Double) -> (Int, Int)? {
        let a = min(widthMm, heightMm)
        let b = max(widthMm, heightMm)
        func near(_ x: Double, _ y: Double) -> Bool {
            return abs(a - x) <= 1.5 && abs(b - y) <= 1.5
        }
        if near(88.9, 127.0) { return (1261, 1800) }       // L / 3R (3.5 x 5 in)
        if near(100.0, 148.0) { return (1417, 2098) }      // 100 x 148 mm
        if near(101.6, 152.4) { return (1440, 2160) }      // 4 x 6 in
        if near(101.6, 180.6) { return (1440, 2560) }      // 16:9 wide (102 x 181 mm)
        if near(127.0, 177.8) { return (1800, 2522) }      // 5 x 7 in
        if near(203.2, 254.0) { return (2880, 3600) }      // 8 x 10 in
        if near(210.0, 297.0) { return (2976, 4209) }      // A4
        if near(215.9, 279.4) { return (3060, 3960) }      // Letter
        return nil
    }

    /// Epson's media-size ID for the sheets the L8050 job is laid out for (libescpr2 epson-escpr-media.h, EPS_MSID_*); nil for other sizes.
    /// It is the first byte of the driver's "setm" command (4x6 = 0x0A, as captured from Epson's Windows driver). The fourth byte of that
    /// command, 0x63, is EPS_MSID_USER (99, "user defined size") and is the same for every size. Sizes are the ones in the L8050's PPD.
    static func epsonMediaSizeId(widthMm: Double, heightMm: Double) -> Int? {
        let a = min(widthMm, heightMm)
        let b = max(widthMm, heightMm)
        func near(_ x: Double, _ y: Double) -> Bool {
            return abs(a - x) <= 1.5 && abs(b - y) <= 1.5
        }
        if near(88.9, 127.0) { return 0x0F }               // EPS_MSID_L (3.5 x 5 in, 3R)
        if near(100.0, 148.0) { return 0x10 }              // EPS_MSID_POSTCARD
        if near(101.6, 152.4) { return 0x0A }              // EPS_MSID_4X6
        if near(101.6, 180.6) { return 0x2B }              // EPS_MSID_HIVISION (16:9 wide, 4 x 7.11 in)
        if near(127.0, 177.8) { return 0x1C }              // EPS_MSID_2L (5 x 7 in)
        if near(203.2, 254.0) { return 0x0C }              // EPS_MSID_8X10
        if near(210.0, 297.0) { return 0x00 }              // EPS_MSID_A4
        if near(215.9, 279.4) { return 0x01 }              // EPS_MSID_LETTER
        if near(148.0, 210.0) { return 0x03 }              // EPS_MSID_A5 (with margins only: the L8050 has no borderless A5)
        return nil
    }

    /// Normalizes a UIImage into an upright CGImage only when orientation != .up (canvas JPEGs are already .up).
    private static func uprightCGImage(_ image: UIImage) -> CGImage? {
        if image.imageOrientation == .up, let cg = image.cgImage {
            return cg
        }
        let fmt = UIGraphicsImageRendererFormat.default()
        fmt.scale = 1.0
        fmt.opaque = true
        let renderer = UIGraphicsImageRenderer(size: image.size, format: fmt)
        let rendered = renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: image.size))
        }
        return rendered.cgImage
    }

    /// Streams one ESC/P-R job in <=64 KB chunks via a 64-row CoreGraphics strip buffer (~0.8 MB at 720 dpi).
    @discardableResult
    static func streamWithConfig(
        jpegData: Data,
        widthMm: Double,
        heightMm: Double,
        cfg: Config,
        writeChunk: ([UInt8], Int) throws -> Void
    ) throws -> Int64 {
        let useDpi = cfg.dpi >= 720 ? 720 : 360
        let scale = useDpi / 360
        let shortMm = min(widthMm, heightMm)
        let longMm = max(widthMm, heightMm)
        let is4x6 = abs(shortMm - 101.6) <= 1.5 && abs(longMm - 152.4) <= 1.5

        let paperW: Int
        let paperH: Int
        let areaW: Int
        let areaH: Int
        let marginTop: Int
        let marginLeft: Int
        let blLeftPx: Int
        let blTopPx: Int
        let useBleed: Bool

        let epAny = epsonBorderlessPaper(widthMm: widthMm, heightMm: heightMm)
        let ep = cfg.borderless ? epAny : nil
        if cfg.borderless && cfg.l8050Geo && is4x6 {
            paperW = 1440 * scale
            paperH = 2160 * scale
            blLeftPx = 38 * scale                          // 76 at 720 dpi, 38 at 360 dpi
            blTopPx = 11 * scale                           // 22 at 720 dpi, 11 at 360 dpi
            areaW = 1516 * scale                           // 3032 at 720 dpi, 1516 at 360 dpi
            areaH = 2200 * scale                           // 4400 at 720 dpi, 2200 at 360 dpi
            marginTop = -blTopPx
            marginLeft = -blLeftPx
            useBleed = true
        } else if cfg.borderless && cfg.l8050Geo && cfg.driverJob, let e = ep {
            // Any other sheet the L8050 prints borderless (3.5x5, 5x7, 8x10, A4 ...) in the driver job: Epson's sheet size (the L8050's PPD),
            // and the same extra print area around it that was measured on the 4x6 sheet (Epson's Windows driver, Auto Expand Standard):
            // 76 dots wider and 40 higher at 360 dpi, the sheet starting 38 dots in from the left and 11 down from the top. Epson publishes
            // no other L8050 sheet's numbers (the printer reports them itself); the page edge it spills over is the same for every sheet.
            paperW = e.0 * scale
            paperH = e.1 * scale
            blLeftPx = 38 * scale
            blTopPx = 11 * scale
            areaW = (e.0 + 76) * scale
            areaH = (e.1 + 40) * scale
            marginTop = -blTopPx
            marginLeft = -blLeftPx
            useBleed = true
        } else if cfg.borderless && (!cfg.l8050Geo || ep != nil) {
            let baseW = ep?.0 ?? Int((shortMm / 25.4 * 360.0).rounded())
            let baseH = ep?.1 ?? Int((longMm / 25.4 * 360.0).rounded())
            paperW = baseW * scale
            paperH = baseH * scale
            blLeftPx = blLeft * scale
            blTopPx = blTop * scale
            areaW = (baseW + blExtraW) * scale
            areaH = (baseH + blExtraH) * scale
            marginTop = -blTopPx
            marginLeft = -blLeftPx
            useBleed = true
        } else {
            if cfg.driverJob, let e = epAny {
                paperW = e.0 * scale                       // Epson's own sheet size (PPD): 3.5x5 is 1261 x 1800 at 360 dpi
                paperH = e.1 * scale
            } else {
                paperW = Int((shortMm / 25.4 * Double(useDpi)).rounded())
                paperH = Int((longMm / 25.4 * Double(useDpi)).rounded())
            }
            let b = border * scale
            areaW = paperW - 2 * b
            areaH = paperH - 2 * b
            marginTop = b
            marginLeft = b
            blLeftPx = 0
            blTopPx = 0
            useBleed = false
        }
        guard areaW > 0 && areaH > 0 else { throw Failure.sheetTooSmall }

        // Size of the picture the booth page sent (diagnostics only).
        var origW = 0, origH = 0
        if let src0 = CGImageSourceCreateWithData(jpegData as CFData, nil),
           let props = CGImageSourceCopyPropertiesAtIndex(src0, 0, nil) as? [CFString: Any] {
            origW = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0
            origH = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue ?? 0
        }
        // Decode with ImageIO subsampling capped to the target print area so low-RAM iPads never allocate oversized bitmaps.
        let srcCG: CGImage = try autoreleasepool {
            let maxPx = max(areaW, areaH)
            if let src = CGImageSourceCreateWithData(jpegData as CFData, nil) {
                let opts: [CFString: Any] = [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceShouldCache: false,
                    kCGImageSourceShouldCacheImmediately: true,
                    kCGImageSourceThumbnailMaxPixelSize: maxPx
                ]
                if let thumb = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) {
                    return thumb
                }
            }
            guard let uiImg = UIImage(data: jpegData), let cg = EscprJob.uprightCGImage(uiImg) else {
                throw EscprJob.Failure.invalidImage
            }
            return cg
        }

        let l = useBleed ? max(0, min(blLeftPx, areaW - paperW)) : 0
        let t = useBleed ? max(0, min(blTopPx, areaH - paperH)) : 0
        let dstW = useBleed ? paperW : areaW
        let dstH = useBleed ? paperH : areaH
        let rEdge = l + dstW
        let bEdge = t + dstH

        let srcW = srcCG.width
        let srcH = srcCG.height
        let needsRotate = (srcW > srcH) != (areaW > areaH)

        var rowsSent = 0, rowsWhite = 0, rowsPacked = 0, bandsSent = 0
        // Diagnostics only: every 4th pixel of every row that is sent: dark (r+g+b < 120) and pure black (all under 10).
        var pxSampled = 0, pxDark = 0, pxBlack = 0
        // Diagnostics only: send timing. A gap is the time the printer got no data while the iPad drew the next rows; a write is
        // the time the printer (or Wi-Fi) took to accept a chunk. Long gaps in the middle of a page can make the head stop and
        // leave lines.
        let jobT0 = CFAbsoluteTimeGetCurrent()
        var lastWriteEnd = 0.0
        var writes = 0, gapsOver500 = 0, gapsOver2000 = 0
        var maxGap = 0.0, maxWrite = 0.0, writeTotal = 0.0
        var firstDataAt = 0.0
        var chunk = [UInt8](repeating: 0, count: 65536)
        var chunkPos = 0
        var totalBytes: Int64 = 0

        func flushChunk() throws {
            if chunkPos > 0 {
                let ws = CFAbsoluteTimeGetCurrent()
                if lastWriteEnd > 0 {
                    let gap = ws - lastWriteEnd
                    if gap > maxGap { maxGap = gap }
                    if gap > 0.5 { gapsOver500 += 1 }
                    if gap > 2.0 { gapsOver2000 += 1 }
                } else {
                    firstDataAt = ws - jobT0
                }
                try writeChunk(chunk, chunkPos)
                let we = CFAbsoluteTimeGetCurrent()
                let w = we - ws
                writeTotal += w
                if w > maxWrite { maxWrite = w }
                writes += 1
                lastWriteEnd = we
                totalBytes += Int64(chunkPos)
                chunkPos = 0
            }
        }

        func emit(_ b: [UInt8], _ count: Int? = nil) throws {
            let total = count ?? b.count
            var p = 0
            var rem = total
            while rem > 0 {
                let space = chunk.count - chunkPos
                if space == 0 {
                    try flushChunk()
                    continue
                }
                let n = min(space, rem)
                chunk.replaceSubrange(chunkPos..<(chunkPos + n), with: b[p..<(p + n)])
                chunkPos += n
                p += n
                rem -= n
            }
        }

        // ── job start header ──
        var hdr: [UInt8] = []
        hdr.reserveCapacity(cfg.driverJob ? 65_900 : 256)
        let dc = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date())
        if cfg.driverJob {
            // Part 1, as the Windows driver starts every L8050 job: leave packet mode, reset, a short remote set-up
            // (TI US JS JH HD), then two ESC ( d blocks of 32767 zero bytes (64 KB of padding).
            hdr.append(contentsOf: [0x00, 0x00, 0x00, 0x1B, 0x01])
            hdr.append(contentsOf: ascii("@EJL 1284.4\n@EJL     \n"))
            hdr.append(contentsOf: [0x1B, 0x40, 0x1B, 0x40])
            hdr.append(contentsOf: [0x1B, 0x28, 0x52, 0x08, 0x00, 0x00])
            hdr.append(contentsOf: ascii("REMOTE1"))
            hdr.append(contentsOf: [0x54, 0x49, 0x08, 0x00, 0x00])
            hdr.append(contentsOf: be16(dc.year ?? 2026))
            hdr.append(UInt8(dc.month ?? 1))
            hdr.append(UInt8(dc.day ?? 1))
            hdr.append(UInt8(dc.hour ?? 0))
            hdr.append(UInt8(dc.minute ?? 0))
            hdr.append(UInt8(dc.second ?? 0))
            hdr.append(contentsOf: [0x55, 0x53, 0x03, 0x00, 0x00, 0x08, 0x00])
            hdr.append(contentsOf: [0x4A, 0x53, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: [0x4A, 0x48, 0x0C, 0x00])
            hdr.append(contentsOf: driverJobId())
            hdr.append(contentsOf: [0x48, 0x44, 0x03, 0x00, 0x00, 0x03, 0x02])
            hdr.append(contentsOf: [0x1B, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: [0x1B, 0x28, 0x64, 0xFF, 0x7F])
            hdr.append(contentsOf: [UInt8](repeating: 0, count: 32767))
            hdr.append(contentsOf: [0x1B, 0x28, 0x64, 0xFF, 0x7F])
            hdr.append(contentsOf: [UInt8](repeating: 0, count: 32767))
            // Part 2, the job itself: leave packet mode, reset, remote set-up TI DP SN US x6 DR PP (US 00 00 02 = borderless,
            // 01 = with margins; PP 00 01 00 = paper source 0, where the old job asked for "any" with FF), then ESC ( A.
            hdr.append(contentsOf: [0x00, 0x00, 0x00, 0x1B, 0x01])
            hdr.append(contentsOf: ascii("@EJL 1284.4\n@EJL     \n"))
            hdr.append(contentsOf: [0x1B, 0x40, 0x1B, 0x40])
            hdr.append(contentsOf: [0x1B, 0x28, 0x52, 0x08, 0x00, 0x00])
            hdr.append(contentsOf: ascii("REMOTE1"))
            hdr.append(contentsOf: [0x54, 0x49, 0x08, 0x00, 0x00])
            hdr.append(contentsOf: be16(dc.year ?? 2026))
            hdr.append(UInt8(dc.month ?? 1))
            hdr.append(UInt8(dc.day ?? 1))
            hdr.append(UInt8(dc.hour ?? 0))
            hdr.append(UInt8(dc.minute ?? 0))
            hdr.append(UInt8(dc.second ?? 0))
            hdr.append(contentsOf: [0x44, 0x50, 0x02, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: [0x53, 0x4E, 0x01, 0x00, 0x00])
            hdr.append(contentsOf: [0x55, 0x53, 0x03, 0x00, 0x00, 0x00, useBleed ? 0x02 : 0x01])
            hdr.append(contentsOf: [0x55, 0x53, 0x03, 0x00, 0x00, 0x01, 0x00])
            hdr.append(contentsOf: [0x55, 0x53, 0x03, 0x00, 0x00, 0x02, 0x00])
            hdr.append(contentsOf: [0x55, 0x53, 0x03, 0x00, 0x00, 0x07, 0x00])
            hdr.append(contentsOf: [0x55, 0x53, 0x03, 0x00, 0x00, 0x08, 0x00])
            hdr.append(contentsOf: [0x55, 0x53, 0x03, 0x00, 0x00, 0x0A, 0x00])
            hdr.append(contentsOf: [0x44, 0x52, 0x04, 0x00, 0x00, 0x42, 0x00, 0x00])
            hdr.append(contentsOf: [0x50, 0x50, 0x03, 0x00, 0x00, 0x01, 0x00])
            hdr.append(contentsOf: [0x1B, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: [0x1B, 0x28, 0x41, 0x09, 0x00])
            hdr.append(contentsOf: [UInt8](repeating: 0, count: 9))
        } else {
            hdr.append(contentsOf: [0x00, 0x00, 0x00, 0x1B, 0x01])
            hdr.append(contentsOf: ascii("@EJL 1284.4\n@EJL     \n"))
            hdr.append(contentsOf: [0x1B, 0x40])
            hdr.append(contentsOf: [0x1B, 0x28, 0x52, 0x08, 0x00, 0x00])
            hdr.append(contentsOf: ascii("REMOTE1"))
            hdr.append(contentsOf: [0x54, 0x49, 0x08, 0x00, 0x00])
            hdr.append(contentsOf: be16(dc.year ?? 2026))
            hdr.append(UInt8(dc.month ?? 1))
            hdr.append(UInt8(dc.day ?? 1))
            hdr.append(UInt8(dc.hour ?? 0))
            hdr.append(UInt8(dc.minute ?? 0))
            hdr.append(UInt8(dc.second ?? 0))
            hdr.append(contentsOf: [0x4A, 0x53, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: [0x4A, 0x48, 0x0E, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: ascii("ESCPRLib"))
            hdr.append(contentsOf: [0x48, 0x44, 0x03, 0x00, 0x00, 0x03, 0x04])
            hdr.append(contentsOf: [0x50, 0x50, 0x03, 0x00, 0x00, 0x01, 0xFF])
            hdr.append(contentsOf: [0x1B, 0x00, 0x00, 0x00])
        }
        hdr.append(contentsOf: [0x1B, 0x28, 0x52, 0x06, 0x00, 0x00])
        hdr.append(contentsOf: ascii("ESCPR"))

        let media = UInt8(max(0, min(0xFF, cfg.mediaCode)))
        let quality = UInt8(max(0, min(2, cfg.qualityCode)))
        // "setm" (sent in the RHV2 job): first byte = Epson's media-size ID. 4x6 always; any other sheet only in the driver job.
        let setmSizeId: Int? = is4x6 ? 0x0A : (cfg.driverJob ? epsonMediaSizeId(widthMm: widthMm, heightMm: heightMm) : nil)
        // Byte 6 is colorPlane: 0x00 (24-bit RGB dsnd scanlines) or 0x03 (ESC/P-R2 RHV2 16-row bsnd bands).
        hdr.append(contentsOf: [0x1B, 0x71, 0x09, 0x00, 0x00, 0x00])
        hdr.append(contentsOf: ascii("setq"))
        hdr.append(contentsOf: [media, quality, (!cfg.rhv2 && cfg.mono) ? 1 : 0, 0, 0, 0, cfg.rhv2 ? 0x03 : 0x00, 0x00, 0x00])
        if cfg.rhv2 {
            // ESC/P-R2 (libescpr2 clsPrvCmdSeti): seti[0]=0x01 is always sent for RHV2 jobs. Then, as the Windows L8050 driver
            // writes it for every paper type (same as Android EscprJob.kt): seti(6d)=00, setm(0A, borderless, 00, 63, 00, 00, 00)
            // on a 4x6 sheet, and chku 01 00.
            hdr.append(contentsOf: [0x1B, 0x71, 0x0A, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: ascii("seti"))
            hdr.append(contentsOf: [0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0])
            if let sizeId = setmSizeId {
                hdr.append(contentsOf: [0x1B, 0x6D, 0x01, 0x00, 0x00, 0x00])
                hdr.append(contentsOf: ascii("seti"))
                hdr.append(0x00)
                hdr.append(contentsOf: [0x1B, 0x6D, 0x07, 0x00, 0x00, 0x00])
                hdr.append(contentsOf: ascii("setm"))
                hdr.append(contentsOf: [UInt8(sizeId), useBleed ? 0x01 : 0x00, 0x00, 0x63, 0x00, 0x00, 0x00])
            }
            hdr.append(contentsOf: [0x1B, 0x75, 0x02, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: ascii("chku"))
            hdr.append(contentsOf: [0x01, 0x00])
        } else if cfg.borderless && cfg.sendSetiChku {
            hdr.append(contentsOf: [0x1B, 0x71, 0x0A, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: ascii("seti"))
            hdr.append(contentsOf: [UInt8](repeating: 0, count: 10))
            hdr.append(contentsOf: [0x1B, 0x75, 0x02, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: ascii("chku"))
            hdr.append(contentsOf: [0x01, 0x01])
        }
        if cfg.sendSetm && is4x6 && !cfg.rhv2 {
            hdr.append(contentsOf: [0x1B, 0x6D, 0x01, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: ascii("seti"))
            hdr.append(0x00)
            hdr.append(contentsOf: [0x1B, 0x6D, 0x07, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: ascii("setm"))
            hdr.append(contentsOf: [0x0A, cfg.borderless ? 0x01 : 0x00, 0x00, 0x63, 0x00, 0x00, 0x00])
        }
        let resByte: UInt8 = useDpi >= 720 ? 0x01 : 0x00
        hdr.append(contentsOf: [0x1B, 0x6A, 0x16, 0x00, 0x00, 0x00])
        hdr.append(contentsOf: ascii("setj"))
        hdr.append(contentsOf: be32(paperW))
        hdr.append(contentsOf: be32(paperH))
        hdr.append(contentsOf: be16(marginTop))
        hdr.append(contentsOf: be16(marginLeft))
        hdr.append(contentsOf: be32(areaW))
        hdr.append(contentsOf: be32(areaH))
        hdr.append(contentsOf: [resByte, 0x00])
        hdr.append(contentsOf: [0x1B, 0x70, 0x00, 0x00, 0x00, 0x00])
        hdr.append(contentsOf: ascii("sttp"))
        if cfg.rhv2 {
            // Page-level setq the Windows L8050 driver sends after sttp (byte 2: 0x13 plain paper, 0x06 every photo paper).
            hdr.append(contentsOf: [0x1B, 0x70, 0x0C, 0x00, 0x00, 0x00])
            hdr.append(contentsOf: ascii("setq"))
            hdr.append(contentsOf: [0x00, 0x03, media == 0x00 ? 0x13 : 0x06, 0x00, 0xDC, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
        }
        hdr.append(contentsOf: [0x1B, 0x70, 0x01, 0x00, 0x00, 0x00])
        hdr.append(contentsOf: ascii("setn"))
        hdr.append(cfg.rhv2 ? 0x00 : 0x01)
        try emit(hdr)

        // ── 64-row CoreGraphics strip renderer ──
        let stripH = min(streamStripH, areaH)
        let bytesPerRow = areaW * 4
        var stripRaw = [UInt8](repeating: 0xFF, count: stripH * bytesPerRow)
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        let bitmapInfo = CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue

        try stripRaw.withUnsafeMutableBytes { rawBuf in
            guard let basePtr = rawBuf.baseAddress,
                  let ctx = CGContext(
                    data: basePtr,
                    width: areaW,
                    height: stripH,
                    bitsPerComponent: 8,
                    bytesPerRow: bytesPerRow,
                    space: colorSpace,
                    bitmapInfo: bitmapInfo
                  ) else {
                throw Failure.invalidImage
            }
            ctx.interpolationQuality = .high
            let pxPtr = basePtr.assumingMemoryBound(to: UInt8.self)

            // Standard unflipped CoreGraphics context: top of strip (ry = 0) is at cgY = stripH.
            func drawSheetSlice(sheetTopYInStrip: Int, ovTop: Int, ovBot: Int) {
                let cgClipY = CGFloat(stripH - ovBot)
                let cgClipH = CGFloat(ovBot - ovTop)
                let clipRect = CGRect(x: CGFloat(l), y: cgClipY, width: CGFloat(dstW), height: cgClipH)
                ctx.saveGState()
                ctx.clip(to: clipRect)
                ctx.setFillColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 1.0)
                ctx.fill(clipRect)
                let sheetTopCg = CGFloat(stripH - sheetTopYInStrip)
                if needsRotate {
                    ctx.translateBy(x: CGFloat(l), y: sheetTopCg)
                    ctx.rotate(by: -CGFloat.pi / 2.0)
                    ctx.draw(srcCG, in: CGRect(x: 0, y: 0, width: CGFloat(dstH), height: CGFloat(dstW)))
                } else {
                    ctx.draw(srcCG, in: CGRect(x: CGFloat(l), y: sheetTopCg - CGFloat(dstH), width: CGFloat(dstW), height: CGFloat(dstH)))
                }
                ctx.restoreGState()
            }

            func fillHorizBleed(_ lineRgba: inout [UInt8]) {
                guard useBleed else { return }
                let lo = l * 4
                let lr = lineRgba[lo], lg = lineRgba[lo + 1], lb = lineRgba[lo + 2]
                for x in 0..<l {
                    let o = x * 4
                    lineRgba[o] = lr; lineRgba[o + 1] = lg; lineRgba[o + 2] = lb
                }
                let ro = (rEdge - 1) * 4
                let rr = lineRgba[ro], rg = lineRgba[ro + 1], rb = lineRgba[ro + 2]
                for x in rEdge..<areaW {
                    let o = x * 4
                    lineRgba[o] = rr; lineRgba[o + 1] = rg; lineRgba[o + 2] = rb
                }
            }

            var topEdgeRgba: [UInt8]? = nil
            if useBleed && t > 0 {
                drawSheetSlice(sheetTopYInStrip: 0, ovTop: 0, ovBot: 1)
                var topBuf = [UInt8](repeating: 0xFF, count: bytesPerRow)
                topBuf.withUnsafeMutableBytes { dst in
                    dst.baseAddress?.copyMemory(from: UnsafeRawPointer(pxPtr), byteCount: bytesPerRow)
                }
                fillHorizBleed(&topBuf)
                topEdgeRgba = topBuf
            }
            var bottomEdgeRgba = (useBleed && bEdge < areaH) ? [UInt8](repeating: 0xFF, count: bytesPerRow) : [UInt8]()
            let hasBottomEdge = useBleed && bEdge < areaH

            let bClamp = max(-100, min(100, cfg.brightness))
            let bOff = Int(Double(bClamp) * 2.55)
            let rOff = bOff + Int(Double(max(-100, min(100, cfg.red))) * 2.55)
            let gOff = bOff + Int(Double(max(-100, min(100, cfg.green))) * 2.55)
            let bOff2 = bOff + Int(Double(max(-100, min(100, cfg.blue))) * 2.55)
            let hasAdj = (cfg.brightness != 0 || cfg.red != 0 || cfg.green != 0 || cfg.blue != 0)

            var rowRgba = [UInt8](repeating: 0xFF, count: bytesPerRow)

            if cfg.rhv2 {
                // ESC/P-R2 16-row RHV2 band streaming (bit-exact with epson-inkjet-printer-escpr2 RGBXVip2Rhv2Compress).
                let alignedW = (areaW + 7) & ~7
                let bandSamplesMax = alignedW * 16
                var bandR = [UInt8](repeating: 0xFF, count: bandSamplesMax)
                var bandG = [UInt8](repeating: 0xFF, count: bandSamplesMax)
                var bandB = [UInt8](repeating: 0xFF, count: bandSamplesMax)
                let bandX = [UInt8](repeating: 0x00, count: bandSamplesMax)
                var compR = [UInt8](repeating: 0, count: bandSamplesMax + 16)
                var compG = [UInt8](repeating: 0, count: bandSamplesMax + 16)
                var compB = [UInt8](repeating: 0, count: bandSamplesMax + 16)
                var compX = [UInt8](repeating: 0, count: bandSamplesMax + 16)
                var bsndHdr = [UInt8](repeating: 0, count: 44)
                bsndHdr[0] = 0x1B
                bsndHdr[1] = 0x64
                bsndHdr[6] = 0x62 // 'b'
                bsndHdr[7] = 0x73 // 's'
                bsndHdr[8] = 0x6E // 'n'
                bsndHdr[9] = 0x64 // 'd'
                bsndHdr[11] = UInt8((areaW >> 8) & 0xFF)
                bsndHdr[12] = UInt8(areaW & 0xFF)
                bsndHdr[17] = 0x01
                let zeroPad = [UInt8](repeating: 0, count: 8)

                var bandY0 = 0
                var bandRow = 0
                var bandWhite = true

                func flushRhv2Band() throws {
                    guard bandRow > 0 else { return }
                    if !bandWhite {
                        let n = alignedW * bandRow
                        let lenR = rhv2CompressChannel(bandR, count: n, dst: &compR)
                        let lenG = rhv2CompressChannel(bandG, count: n, dst: &compG)
                        let lenB = rhv2CompressChannel(bandB, count: n, dst: &compB)
                        let lenX = rhv2CompressChannel(bandX, count: n, dst: &compX)
                        let pR = (lenR + 7) & ~7
                        let pG = (lenG + 7) & ~7
                        let pB = (lenB + 7) & ~7
                        let pX = (lenX + 7) & ~7
                        let totalLen = 18 + 16 + pR + pG + pB + pX
                        bsndHdr[2] = UInt8(totalLen & 0xFF)
                        bsndHdr[3] = UInt8((totalLen >> 8) & 0xFF)
                        bsndHdr[4] = UInt8((totalLen >> 16) & 0xFF)
                        bsndHdr[5] = UInt8((totalLen >> 24) & 0xFF)
                        bsndHdr[10] = UInt8(bandRow & 0xFF)
                        bsndHdr[13] = UInt8((bandY0 >> 24) & 0xFF)
                        bsndHdr[14] = UInt8((bandY0 >> 16) & 0xFF)
                        bsndHdr[15] = UInt8((bandY0 >> 8) & 0xFF)
                        bsndHdr[16] = UInt8(bandY0 & 0xFF)
                        func putBe32(_ pos: Int, _ v: Int) {
                            bsndHdr[pos] = UInt8((v >> 24) & 0xFF)
                            bsndHdr[pos + 1] = UInt8((v >> 16) & 0xFF)
                            bsndHdr[pos + 2] = UInt8((v >> 8) & 0xFF)
                            bsndHdr[pos + 3] = UInt8(v & 0xFF)
                        }
                        putBe32(28, lenR); putBe32(32, lenG); putBe32(36, lenB); putBe32(40, lenX)
                        try emit(bsndHdr, 44)
                        bandsSent += 1
                        try emit(compR, lenR); if pR > lenR { try emit(zeroPad, pR - lenR) }
                        try emit(compG, lenG); if pG > lenG { try emit(zeroPad, pG - lenG) }
                        try emit(compB, lenB); if pB > lenB { try emit(zeroPad, pB - lenB) }
                        try emit(compX, lenX); if pX > lenX { try emit(zeroPad, pX - lenX) }
                    }
                    bandY0 += bandRow
                    bandRow = 0
                    bandWhite = true
                }

                func pushRhv2Row(_ y: Int, _ rgba: [UInt8]) throws {
                    let rowOff = bandRow * alignedW
                    var rowWhite = true
                    for x in 0..<areaW {
                        let s = x * 4
                        var r = Int(rgba[s])
                        var g = Int(rgba[s + 1])
                        var b = Int(rgba[s + 2])
                        if cfg.mono {
                            let lum = Int(0.299 * Double(r) + 0.587 * Double(g) + 0.114 * Double(b))
                            r = lum; g = lum; b = lum
                        }
                        if hasAdj {
                            r = max(0, min(255, r + rOff))
                            g = max(0, min(255, g + gOff))
                            b = max(0, min(255, b + bOff2))
                        }
                        if x & 3 == 0 {
                            pxSampled += 1
                            if r + g + b < 120 { pxDark += 1 }
                            if r < 10 && g < 10 && b < 10 { pxBlack += 1 }
                        }
                        bandR[rowOff + x] = UInt8(r)
                        bandG[rowOff + x] = UInt8(g)
                        bandB[rowOff + x] = UInt8(b)
                        if r != 0xFF || g != 0xFF || b != 0xFF { rowWhite = false }
                    }
                    if alignedW > areaW {
                        for x in areaW..<alignedW {
                            bandR[rowOff + x] = 0xFF
                            bandG[rowOff + x] = 0xFF
                            bandB[rowOff + x] = 0xFF
                        }
                    }
                    if !rowWhite { bandWhite = false }
                    bandRow += 1
                    if bandRow == 16 || y == areaH - 1 { try flushRhv2Band() }
                }

                var y0 = 0
                while y0 < areaH {
                    let sh = min(stripH, areaH - y0)
                    let ovTop = max(0, t - y0)
                    let ovBot = min(sh, bEdge - y0)
                    if ovTop < ovBot {
                        drawSheetSlice(sheetTopYInStrip: t - y0, ovTop: ovTop, ovBot: ovBot)
                    }
                    for ry in 0..<sh {
                        let y = y0 + ry
                        if y < t, let top = topEdgeRgba {
                            try pushRhv2Row(y, top)
                        } else if y >= bEdge, hasBottomEdge {
                            try pushRhv2Row(y, bottomEdgeRgba)
                        } else {
                            let rowPtr = pxPtr.advanced(by: ry * bytesPerRow)
                            rowRgba.withUnsafeMutableBytes { dst in
                                dst.baseAddress?.copyMemory(from: UnsafeRawPointer(rowPtr), byteCount: bytesPerRow)
                            }
                            fillHorizBleed(&rowRgba)
                            if hasBottomEdge && y == bEdge - 1 {
                                bottomEdgeRgba = rowRgba
                            }
                            try pushRhv2Row(y, rowRgba)
                        }
                    }
                    y0 += sh
                }
            } else {
                var rowRgb = [UInt8](repeating: 0, count: areaW * 3)
                var rleBuf = [UInt8](repeating: 0, count: areaW * 3)
                var dsndHdr = [UInt8](repeating: 0, count: 17)
                dsndHdr[0] = 0x1B
                dsndHdr[1] = 0x64
                dsndHdr[6] = 0x64 // 'd'
                dsndHdr[7] = 0x73 // 's'
                dsndHdr[8] = 0x6E // 'n'
                dsndHdr[9] = 0x64 // 'd'
                dsndHdr[10] = 0
                dsndHdr[11] = 0

                func emitRow(_ y: Int, _ rgba: [UInt8]) throws {
                    var white = true
                    for x in 0..<areaW {
                        let s = x * 4
                        var r = Int(rgba[s])
                        var g = Int(rgba[s + 1])
                        var b = Int(rgba[s + 2])
                        if cfg.mono {
                            let lum = Int(0.299 * Double(r) + 0.587 * Double(g) + 0.114 * Double(b))
                            r = lum; g = lum; b = lum
                        }
                        if hasAdj {
                            r = max(0, min(255, r + rOff))
                            g = max(0, min(255, g + gOff))
                            b = max(0, min(255, b + bOff2))
                        }
                        if x & 3 == 0 {
                            pxSampled += 1
                            if r + g + b < 120 { pxDark += 1 }
                            if r < 10 && g < 10 && b < 10 { pxBlack += 1 }
                        }
                        let o = x * 3
                        rowRgb[o] = UInt8(r)
                        rowRgb[o + 1] = UInt8(g)
                        rowRgb[o + 2] = UInt8(b)
                        if r != 0xFF || g != 0xFF || b != 0xFF { white = false }
                    }
                    if white { rowsWhite += 1; return }
                    let rleLen = packBitsInto(rowRgb, bpp: 3, dst: &rleBuf)
                    let useRle = rleLen > 0 && rleLen < rowRgb.count
                    rowsSent += 1
                    if useRle { rowsPacked += 1 }
                    let dataLen = useRle ? rleLen : rowRgb.count
                    let len = 7 + dataLen
                    dsndHdr[2] = UInt8(len & 0xFF)
                    dsndHdr[3] = UInt8((len >> 8) & 0xFF)
                    dsndHdr[4] = UInt8((len >> 16) & 0xFF)
                    dsndHdr[5] = UInt8((len >> 24) & 0xFF)
                    dsndHdr[12] = UInt8((y >> 8) & 0xFF)
                    dsndHdr[13] = UInt8(y & 0xFF)
                    dsndHdr[14] = useRle ? 1 : 0
                    dsndHdr[15] = UInt8((dataLen >> 8) & 0xFF)
                    dsndHdr[16] = UInt8(dataLen & 0xFF)
                    try emit(dsndHdr, 17)
                    if useRle {
                        try emit(rleBuf, dataLen)
                    } else {
                        try emit(rowRgb, dataLen)
                    }
                }

                var y0 = 0
                while y0 < areaH {
                    let sh = min(stripH, areaH - y0)
                    let ovTop = max(0, t - y0)
                    let ovBot = min(sh, bEdge - y0)
                    if ovTop < ovBot {
                        drawSheetSlice(sheetTopYInStrip: t - y0, ovTop: ovTop, ovBot: ovBot)
                    }
                    for ry in 0..<sh {
                        let y = y0 + ry
                        if y < t, let top = topEdgeRgba {
                            try emitRow(y, top)
                        } else if y >= bEdge, hasBottomEdge {
                            try emitRow(y, bottomEdgeRgba)
                        } else {
                            let rowPtr = pxPtr.advanced(by: ry * bytesPerRow)
                            rowRgba.withUnsafeMutableBytes { dst in
                                dst.baseAddress?.copyMemory(from: UnsafeRawPointer(rowPtr), byteCount: bytesPerRow)
                            }
                            fillHorizBleed(&rowRgba)
                            if hasBottomEdge && y == bEdge - 1 {
                                bottomEdgeRgba = rowRgba
                            }
                            try emitRow(y, rowRgba)
                        }
                    }
                    y0 += sh
                }
            }
        }

        // ── page end, job end ──
        var trl: [UInt8] = []
        trl.reserveCapacity(64)
        trl.append(contentsOf: [0x1B, 0x70, 0x01, 0x00, 0x00, 0x00])
        trl.append(contentsOf: ascii("endp"))
        trl.append(0x00)
        trl.append(contentsOf: [0x1B, 0x6A, 0x00, 0x00, 0x00, 0x00])
        trl.append(contentsOf: ascii("endj"))
        trl.append(contentsOf: [0x1B, 0x40])
        trl.append(contentsOf: [0x1B, 0x28, 0x52, 0x08, 0x00, 0x00])
        trl.append(contentsOf: ascii("REMOTE1"))
        if cfg.driverJob {
            // The Windows L8050 driver ends with LD on its own first, then reset + LD + JE.
            trl.append(contentsOf: [0x4C, 0x44, 0x00, 0x00])
            trl.append(contentsOf: [0x1B, 0x00, 0x00, 0x00])
            trl.append(contentsOf: [0x1B, 0x40])
            trl.append(contentsOf: [0x1B, 0x28, 0x52, 0x08, 0x00, 0x00])
            trl.append(contentsOf: ascii("REMOTE1"))
        }
        // LD (load defaults) before JE, as Epson's own drivers end a job (libescpr SendEndJob, the Windows L8050 driver capture) and
        // as the Android app has sent since 1.2.37. The iPad job ended without it.
        trl.append(contentsOf: [0x4C, 0x44, 0x00, 0x00])
        trl.append(contentsOf: [0x4A, 0x45, 0x01, 0x00, 0x00])
        trl.append(contentsOf: [0x1B, 0x00, 0x00, 0x00])
        try emit(trl)
        try flushChunk()
        let mediaName: String
        switch cfg.mediaCode {
        case mediaPlain: mediaName = "plain"
        case mediaMatte: mediaName = "matte"
        case mediaPremiumGlossy: mediaName = "premium glossy"
        case mediaSemiGloss: mediaName = "semi-gloss"
        case mediaEpsonGlossy: mediaName = "photo glossy"
        default: mediaName = "other"
        }
        var info: [String: Any] = [
            "media": String(format: "%@ 0x%02X", mediaName, cfg.mediaCode),
            "quality": ["draft", "normal", "high"][max(0, min(2, cfg.qualityCode))],
            "dpi": useDpi,
            "format": cfg.rhv2 ? "rhv2 bands" : "rgb rows",
            "borderless": useBleed,
            "mono": cfg.mono,
            "picture": "\(origW)x\(origH)",
            "decoded": "\(srcW)x\(srcH)",
            "printArea": "\(areaW)x\(areaH)",
            "paper": "\(paperW)x\(paperH)",
            "rotated": needsRotate,
            "bytes": Int(totalBytes)
        ]
        // Much smaller than the print area: the iPad had to enlarge it (softer print). The booth's 600 dpi page on a 720 dpi job (83%) is fine.
        let needW = needsRotate ? dstH : dstW, needH = needsRotate ? dstW : dstH
        if origW > 0 && (origW < needW * 8 / 10 || origH < needH * 8 / 10) { info["enlarged"] = true }
        if cfg.rhv2 { info["bands"] = bandsSent } else {
            info["rows"] = rowsSent; info["whiteRows"] = rowsWhite; info["packedRows"] = rowsPacked
        }
        if cfg.brightness != 0 || cfg.red != 0 || cfg.green != 0 || cfg.blue != 0 {
            info["colourAdj"] = "b\(cfg.brightness) r\(cfg.red) g\(cfg.green) b\(cfg.blue)"
        }
        if pxSampled > 0 {
            info["darkPct"] = Double(pxDark * 1000 / pxSampled) / 10.0
            info["blackPct"] = Double(pxBlack * 1000 / pxSampled) / 10.0
        }
        let totalS = CFAbsoluteTimeGetCurrent() - jobT0
        info["sendMs"] = Int(totalS * 1000)
        info["firstDataMs"] = Int(firstDataAt * 1000)
        info["writes"] = writes
        info["writeWaitMs"] = Int(writeTotal * 1000)
        info["maxWriteMs"] = Int(maxWrite * 1000)
        info["maxGapMs"] = Int(maxGap * 1000)
        info["gapsOver500ms"] = gapsOver500
        info["gapsOver2s"] = gapsOver2000
        if totalS > 0 { info["kbPerSec"] = Int(Double(totalBytes) / 1024.0 / totalS) }
        setJobInfo(info)
        return totalBytes
    }

    /// JH (job header) the way the Windows L8050 driver writes it: 00 01, then 10 bytes that differ from job to job.
    static func driverJobId() -> [UInt8] {
        var b: [UInt8] = [0x00, 0x01]
        for _ in 0..<10 { b.append(UInt8.random(in: 0...255)) }
        return b
    }

    // Huffman length and code tables extracted from Epson libescpr2 RHV2Comp (.rodata).
    private static let rhv2Leng: [Int] = [
        3, 3, 4, 4, 6, 6, 6, 6, 7, 7, 7, 7, 7, 7, 7, 7,
        9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9,
        11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
        11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        7, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
        11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
        11, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9,
        9, 7, 7, 7, 7, 7, 7, 7, 7, 6, 6, 6, 6, 4, 4, 3
    ]

    private static let rhv2Code: [Int] = [
        0x5, 0x4, 0xA, 0xE, 0x21, 0x29, 0x31, 0x39, 0x43, 0x4B, 0x53, 0x5B, 0x63, 0x6B, 0x73, 0x7B,
        0x107, 0x117, 0x127, 0x137, 0x147, 0x157, 0x167, 0x177, 0x187, 0x197, 0x1A7, 0x1B7, 0x1C7, 0x1D7, 0x1E7, 0x1F7,
        0x40F, 0x42F, 0x44F, 0x46F, 0x48F, 0x4AF, 0x4CF, 0x4EF, 0x50F, 0x52F, 0x54F, 0x56F, 0x58F, 0x5AF, 0x5CF, 0x5EF,
        0x60F, 0x62F, 0x64F, 0x66F, 0x68F, 0x6AF, 0x6CF, 0x6EF, 0x70F, 0x72F, 0x74F, 0x76F, 0x78F, 0x7AF, 0x7CF, 0x7EF,
        0x101F, 0x105F, 0x109F, 0x10DF, 0x111F, 0x115F, 0x119F, 0x11DF, 0x121F, 0x125F, 0x129F, 0x12DF, 0x131F, 0x135F, 0x139F, 0x13DF,
        0x141F, 0x145F, 0x149F, 0x14DF, 0x151F, 0x155F, 0x159F, 0x15DF, 0x161F, 0x165F, 0x169F, 0x16DF, 0x171F, 0x175F, 0x179F, 0x17DF,
        0x181F, 0x185F, 0x189F, 0x18DF, 0x191F, 0x195F, 0x199F, 0x19DF, 0x1A1F, 0x1A5F, 0x1A9F, 0x1ADF, 0x1B1F, 0x1B5F, 0x1B9F, 0x1BDF,
        0x1C1F, 0x1C5F, 0x1C9F, 0x1CDF, 0x1D1F, 0x1D5F, 0x1D9F, 0x1DDF, 0x1E1F, 0x1E5F, 0x1E9F, 0x1EDF, 0x1F1F, 0x1F5F, 0x1F9F, 0x1FDF,
        0x3F, 0x1F, 0x5F, 0x9F, 0xDF, 0x11F, 0x15F, 0x19F, 0x1DF, 0x21F, 0x25F, 0x29F, 0x2DF, 0x31F, 0x35F, 0x39F,
        0x3DF, 0x41F, 0x45F, 0x49F, 0x4DF, 0x51F, 0x55F, 0x59F, 0x5DF, 0x61F, 0x65F, 0x69F, 0x6DF, 0x71F, 0x75F, 0x79F,
        0x7DF, 0x81F, 0x85F, 0x89F, 0x8DF, 0x91F, 0x95F, 0x99F, 0x9DF, 0xA1F, 0xA5F, 0xA9F, 0xADF, 0xB1F, 0xB5F, 0xB9F,
        0xBDF, 0xC1F, 0xC5F, 0xC9F, 0xCDF, 0xD1F, 0xD5F, 0xD9F, 0xDDF, 0xE1F, 0xE5F, 0xE9F, 0xEDF, 0xF1F, 0xF5F, 0xF9F,
        0xFDF, 0xF, 0x2F, 0x4F, 0x6F, 0x8F, 0xAF, 0xCF, 0xEF, 0x10F, 0x12F, 0x14F, 0x16F, 0x18F, 0x1AF, 0x1CF,
        0x1EF, 0x20F, 0x22F, 0x24F, 0x26F, 0x28F, 0x2AF, 0x2CF, 0x2EF, 0x30F, 0x32F, 0x34F, 0x36F, 0x38F, 0x3AF, 0x3CF,
        0x3EF, 0x7, 0x17, 0x27, 0x37, 0x47, 0x57, 0x67, 0x77, 0x87, 0x97, 0xA7, 0xB7, 0xC7, 0xD7, 0xE7,
        0xF7, 0x3, 0xB, 0x13, 0x1B, 0x23, 0x2B, 0x33, 0x3B, 0x1, 0x9, 0x11, 0x19, 0x2, 0x6, 0x0
    ]

    /// Compresses one contiguous channel of length `n` into `dst` using Epson RHV2; returns byte length.
    static func rhv2CompressChannel(_ src: [UInt8], count n: Int, dst: inout [UInt8]) -> Int {
        var pos = 0
        var bits = 0
        var bitlen = 0

        func emitBits(_ v: Int, _ blen: Int) -> Bool {
            bits |= (v << bitlen)
            bitlen += blen
            while bitlen > 7 {
                if pos >= n { return false }
                dst[pos] = UInt8(bits & 0xFF)
                pos += 1
                bits >>= 8
                bitlen -= 8
            }
            return true
        }

        func emitRunVal(_ rIn: Int) -> Bool {
            var r10d = rIn
            while r10d > 0xFE {
                if !emitBits(0x1FDF, 13) { return false }
                r10d -= 0xFF
            }
            if r10d == 0 { return emitBits(0x3F, 7) }
            let idx = (r10d & 1) != 0 ? ((r10d >> 1) & 0x7F) : ((-(r10d >> 1)) & 0xFF)
            return emitBits(rhv2Code[idx], rhv2Leng[idx])
        }

        var ebp = 2
        var r14 = 0xFF
        var r15 = 0x00
        var prevR34 = 1
        var curR3c = 1
        var i = 0
        var overflow = false

        outer: while i < n {
            let r10 = Int(src[i])
            if r10 == r14 {
                var j = i + 1
                while j < n && Int(src[j]) == r14 { j += 1 }
                let run = j - i
                if !emitBits(ebp == 2 ? 3 : 7, ebp == 2 ? 3 : 4) { overflow = true; break }
                if curR3c == run { prevR34 = run }
                curR3c = run
                let r10d = (j == n) ? 0 : run
                i = j
                if !emitRunVal(r10d) { overflow = true; break }
                continue
            } else if r10 == r15 {
                let dil = (r15 < r14 ? -(r14 + r15) : (r15 - r14)) & 0xFF
                if dil > 7 {
                    var j = i + 1
                    while j < n && Int(src[j]) == r15 { j += 1 }
                    let run = j - i
                    if !emitBits(ebp == 2 ? 1 : 0x0F, ebp == 2 ? 2 : 5) { overflow = true; break }
                    ebp = 2
                    let tmp = r14; r14 = r15; r15 = tmp
                    if curR3c == run { prevR34 = run }
                    curR3c = run
                    let r10d = (j == n) ? 0 : run
                    i = j
                    if !emitRunVal(r10d) { overflow = true; break }
                    continue
                }
            }

            let nextSame = (i + 1 < n) && (Int(src[i + 1]) == r10)
            if nextSame || (i + 1 == n) {
                let diff = i > 0 ? ((r10 - Int(src[i - 1])) & 0xFF) : r10
                let j: Int
                let r6c: Int
                if i + 1 == n {
                    j = n; r6c = 0
                } else {
                    var k = i + 1
                    while k < n && Int(src[k]) == r10 { k += 1 }
                    // A new colour is one pixel plus a run: Epson's encoder writes the pixels AFTER the first one. Writing the full
                    // count made the printer draw one pixel too many at every new colour, which smeared text sideways (2026-12-21).
                    j = k; r6c = k - i - 1
                }
                if ebp == 4 && prevR34 == r6c {
                    if !emitBits(0, 1) || !emitBits(rhv2Code[diff], rhv2Leng[diff]) { overflow = true; break }
                    r15 = r14; r14 = r10; ebp = 4; curR3c = r6c; i = j
                    continue
                } else {
                    if !emitBits(ebp == 2 ? 7 : 1, ebp == 2 ? 4 : 2) { overflow = true; break }
                    if !emitBits(rhv2Code[diff], rhv2Leng[diff]) { overflow = true; break }
                    if r6c != 0 {
                        if curR3c == r6c { prevR34 = r6c }
                        r15 = r14; r14 = r10; ebp = 4
                        let r10d = (j == n) ? 0 : r6c
                        curR3c = r6c; i = j
                        if !emitRunVal(r10d) { overflow = true; break }
                        continue
                    } else {
                        r15 = r14; r14 = r10; ebp = 4; curR3c = 0; i = n
                        continue
                    }
                }
            }

            if ebp == 2 {
                if !emitBits(0x0F, 5) { overflow = true; break outer }
            } else if ebp == 3 {
                bitlen += 1
                if bitlen > 7 {
                    if pos >= n { overflow = true; break outer }
                    dst[pos] = UInt8(bits & 0xFF)
                    pos += 1
                    bits >>= 8; bitlen -= 8
                }
            } else {
                if !emitBits(0x1F, 6) { overflow = true; break outer }
            }

            while true {
                let v = Int(src[i])
                if r14 == v { r14 = r15 }
                let diff = i > 0 ? ((v - Int(src[i - 1])) & 0xFF) : v
                if !emitBits(rhv2Code[diff], rhv2Leng[diff]) { overflow = true; break outer }
                i += 1
                if i == n { break }
                if Int(src[i]) == v && (i + 1 < n) && Int(src[i + 1]) == v {
                    if !emitBits(0x7F, 7) { overflow = true; break outer }
                    r15 = r14; r14 = v
                    var j = i + 1
                    while j < n && Int(src[j]) == v { j += 1 }
                    let run = j - i
                    ebp = 3
                    if curR3c == run { prevR34 = run }
                    curR3c = run
                    let r10d = (j == n) ? 0 : run
                    i = j
                    if !emitRunVal(r10d) { overflow = true; break outer }
                    break
                }
                r15 = r14; r14 = v
            }
        }

        if !overflow && bitlen > 0 {
            if pos >= n { overflow = true }
            else { dst[pos] = UInt8(bits & 0xFF); pos += 1 }
        }
        if overflow || pos > n {
            dst[0] = 0x7F
            for k in 0..<n { dst[1 + k] = src[k] }
            return n + 1
        }
        return pos
    }

    /// Zero-allocation PackBits over whole pixels (bpp bytes each); returns -1 if RLE is not smaller.
    private static func packBitsInto(_ row: [UInt8], bpp: Int, dst: inout [UInt8]) -> Int {
        let n = row.count / bpp
        let limit = row.count
        var pos = 0
        func same(_ a: Int, _ b: Int) -> Bool {
            let ia = a * bpp
            let ib = b * bpp
            for k in 0..<bpp {
                if row[ia + k] != row[ib + k] { return false }
            }
            return true
        }
        var i = 0
        while i < n {
            var run = 1
            while i + run < n && run < 128 && same(i, i + run) { run += 1 }
            if run >= 2 {
                if pos + 1 + bpp >= limit { return -1 }
                dst[pos] = UInt8((257 - run) & 0xFF)
                pos += 1
                let srcOff = i * bpp
                for k in 0..<bpp { dst[pos + k] = row[srcOff + k] }
                pos += bpp
                i += run
            } else {
                var lit = 1
                while i + lit < n && lit < 127 && !(i + lit + 1 < n && same(i + lit, i + lit + 1)) {
                    lit += 1
                }
                let litBytes = lit * bpp
                if pos + 1 + litBytes >= limit { return -1 }
                dst[pos] = UInt8(lit - 1)
                pos += 1
                let srcOff = i * bpp
                dst.replaceSubrange(pos..<(pos + litBytes), with: row[srcOff..<(srcOff + litBytes)])
                pos += litBytes
                i += lit
            }
        }
        return pos
    }
}

// MARK: - Synchronous TCP / UDP Helpers (Network.framework)

private final class SyncTcpConn {
    enum ConnError: LocalizedError {
        case connect(String)
        case io(String)
        case timedOut(String)
        var errorDescription: String? {
            switch self {
            case .connect(let m), .io(let m), .timedOut(let m): return m
            }
        }
    }

    private let conn: NWConnection
    private let q: DispatchQueue
    private let lock = NSLock()
    private var readBuf = Data()
    private var eof = false
    private var streamErr: String?
    private var closed = false

    private init(conn: NWConnection, q: DispatchQueue) {
        self.conn = conn
        self.q = q
    }

    static func connect(host: String, port: UInt16, timeout: TimeInterval) throws -> SyncTcpConn {
        guard let nwPort = NWEndpoint.Port(rawValue: port), !host.isEmpty else {
            throw ConnError.connect("Invalid printer address.")
        }
        let params = NWParameters.tcp
        params.prohibitedInterfaceTypes = [.cellular]
        let conn = NWConnection(host: NWEndpoint.Host(host), port: nwPort, using: params)
        let q = DispatchQueue(label: "com.photobooth4u.tcp.\(host).\(port)")
        let client = SyncTcpConn(conn: conn, q: q)

        let sema = DispatchSemaphore(value: 0)
        let stateLock = NSLock()
        var done = false
        var errMsg: String?

        let timer = DispatchWorkItem {
            stateLock.lock()
            let was = done
            done = true
            if !was { errMsg = "Connection timed out." }
            stateLock.unlock()
            if !was {
                conn.cancel()
                sema.signal()
            }
        }
        q.asyncAfter(deadline: .now() + timeout, execute: timer)

        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                timer.cancel()
                stateLock.lock()
                let was = done
                done = true
                stateLock.unlock()
                if !was { sema.signal() }
            case .waiting(let nwErr):
                if case .posix(let code) = nwErr,
                   code == .ECONNREFUSED || code == .EHOSTUNREACH || code == .ENETUNREACH || code == .EADDRNOTAVAIL {
                    timer.cancel()
                    stateLock.lock()
                    let was = done
                    done = true
                    if !was { errMsg = nwErr.localizedDescription }
                    stateLock.unlock()
                    if !was {
                        conn.cancel()
                        sema.signal()
                    }
                }
            case .failed(let nwErr):
                timer.cancel()
                stateLock.lock()
                let was = done
                done = true
                if !was { errMsg = nwErr.localizedDescription }
                stateLock.unlock()
                if !was {
                    conn.cancel()
                    sema.signal()
                }
            case .cancelled:
                timer.cancel()
                stateLock.lock()
                let was = done
                done = true
                if !was { errMsg = "Connection cancelled." }
                stateLock.unlock()
                if !was { sema.signal() }
            default:
                break
            }
        }

        conn.start(queue: q)
        sema.wait()
        if let m = errMsg {
            throw ConnError.connect(m)
        }
        return client
    }

    func send(_ data: Data, timeout: TimeInterval = 30.0) throws {
        if data.isEmpty { return }
        let sema = DispatchSemaphore(value: 0)
        let sl = NSLock()
        var done = false
        var errMsg: String?
        let timer = DispatchWorkItem {
            sl.lock()
            let was = done
            done = true
            if !was { errMsg = "Timed out sending print data." }
            sl.unlock()
            if !was { sema.signal() }
        }
        q.asyncAfter(deadline: .now() + timeout, execute: timer)
        conn.send(content: data, completion: .contentProcessed { err in
            timer.cancel()
            sl.lock()
            let was = done
            done = true
            if !was, let e = err { errMsg = e.localizedDescription }
            sl.unlock()
            if !was { sema.signal() }
        })
        sema.wait()
        if let m = errMsg {
            throw ConnError.io(m)
        }
    }

    func sendBytes(_ bytes: [UInt8], count: Int? = nil, timeout: TimeInterval = 30.0) throws {
        let n = count ?? bytes.count
        if n <= 0 { return }
        try send(Data(bytes.prefix(n)), timeout: timeout)
    }

    func finishOutput(timeout: TimeInterval = 10.0) {
        let sema = DispatchSemaphore(value: 0)
        let sl = NSLock()
        var done = false
        let timer = DispatchWorkItem {
            sl.lock(); let was = done; done = true; sl.unlock()
            if !was { sema.signal() }
        }
        q.asyncAfter(deadline: .now() + timeout, execute: timer)
        conn.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in
            timer.cancel()
            sl.lock(); let was = done; done = true; sl.unlock()
            if !was { sema.signal() }
        })
        sema.wait()
    }

    private func fillBuffer(timeout: TimeInterval) throws {
        lock.lock()
        if !readBuf.isEmpty || eof || streamErr != nil {
            let err = streamErr
            lock.unlock()
            if let err = err { throw ConnError.io(err) }
            return
        }
        lock.unlock()

        let sema = DispatchSemaphore(value: 0)
        let sl = NSLock()
        var done = false
        var timedOut = false
        let timer = DispatchWorkItem {
            sl.lock()
            let was = done
            done = true
            if !was { timedOut = true }
            sl.unlock()
            if !was { sema.signal() }
        }
        q.asyncAfter(deadline: .now() + timeout, execute: timer)

        conn.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] data, _, isComplete, error in
            timer.cancel()
            if let self = self {
                self.lock.lock()
                if let d = data, !d.isEmpty { self.readBuf.append(d) }
                if isComplete { self.eof = true }
                if let e = error { self.streamErr = e.localizedDescription }
                self.lock.unlock()
            }
            sl.lock()
            let was = done
            done = true
            sl.unlock()
            if !was { sema.signal() }
        }
        sema.wait()
        if timedOut {
            throw ConnError.timedOut("Timed out waiting for printer reply.")
        }
        lock.lock()
        let err = streamErr
        let emptyEof = readBuf.isEmpty && eof
        lock.unlock()
        if let err = err, !emptyEof {
            throw ConnError.io(err)
        }
    }

    /// Returns 0...255 or -1 on EOF.
    func readByte(timeout: TimeInterval) throws -> Int {
        lock.lock()
        if !readBuf.isEmpty {
            let b = readBuf.removeFirst()
            lock.unlock()
            return Int(b)
        }
        if eof {
            lock.unlock()
            return -1
        }
        lock.unlock()

        try fillBuffer(timeout: timeout)
        lock.lock()
        defer { lock.unlock() }
        if !readBuf.isEmpty {
            return Int(readBuf.removeFirst())
        }
        return -1
    }

    func readAll(maxBytes: Int, timeoutPerRead: TimeInterval) -> Data {
        var out = Data()
        while out.count < maxBytes {
            lock.lock()
            if !readBuf.isEmpty {
                let take = min(maxBytes - out.count, readBuf.count)
                out.append(readBuf.prefix(take))
                readBuf.removeFirst(take)
                lock.unlock()
                continue
            }
            if eof || streamErr != nil {
                lock.unlock()
                break
            }
            lock.unlock()
            do {
                try fillBuffer(timeout: timeoutPerRead)
            } catch {
                break
            }
            lock.lock()
            let stuck = readBuf.isEmpty && (eof || streamErr != nil)
            lock.unlock()
            if stuck { break }
        }
        return out
    }

    /// Reads whatever the printer says after the job, until it closes the connection or goes quiet. Returns how it ended,
    /// for the print log: "closed" (the printer hung up, as one that took the job does), "quiet", "reset", or "talking".
    /// Up to `keep` reply bytes go to `kept` (diagnostics only).
    @discardableResult
    func drainQuietly(idleTimeout: TimeInterval, maxTotal: TimeInterval, keep: Int = 0, kept: ((UInt8) -> Void)? = nil) -> String {
        let until = Date().addingTimeInterval(maxTotal)
        var got = 0
        var how = "talking"
        while Date() < until {
            do {
                let b = try readByte(timeout: idleTimeout)
                if b < 0 { how = "closed"; break }
                if got < keep { kept?(UInt8(b)) }
                got += 1
            } catch ConnError.timedOut {
                how = "quiet"
                break
            } catch {
                how = "reset"
                break
            }
        }
        return got > 0 ? "\(how), \(got) reply bytes" : how
    }

    func close() {
        lock.lock()
        let already = closed
        closed = true
        lock.unlock()
        if !already { conn.cancel() }
    }
}

// MARK: - Port Probe, SNMPv1 (:161) & HTTP (:80) Model Lookup

enum PrinterProbe {
    struct PortResult {
        var ippPort: Int = 0
        var rawPort: Int = 0
        var lpdPort: Int = 0
        var anyOpen: Bool { ippPort > 0 || rawPort > 0 || lpdPort > 0 }
    }

    private static let epsonLRegex = try! NSRegularExpression(
        pattern: #"\b(L\s?(2\d\d|3\d\d|5\d\d|8\d\d|[1-8]\d{3}|18050)|ET-?18100)\b"#,
        options: [.caseInsensitive]
    )
    private static let l8050Regex = try! NSRegularExpression(
        pattern: #"(?:^|[^A-Za-z0-9])L8050(?![0-9])"#,
        options: [.caseInsensitive]
    )

    static func isL8050Name(_ s: String) -> Bool {
        let range = NSRange(s.startIndex..<s.endIndex, in: s)
        return l8050Regex.firstMatch(in: s, options: [], range: range) != nil
    }

    static func isEpsonLSeries(_ s: String) -> Bool {
        let range = NSRange(s.startIndex..<s.endIndex, in: s)
        return epsonLRegex.firstMatch(in: s, options: [], range: range) != nil
    }

    static func isPortOpen(ip: String, port: UInt16, timeout: TimeInterval = 1.5) -> Bool {
        guard let c = try? SyncTcpConn.connect(host: ip, port: port, timeout: timeout) else {
            return false
        }
        c.close()
        return true
    }

    static func probePorts(ip: String, timeout: TimeInterval = 1.8) -> PortResult {
        func sweep() -> PortResult {
            var res = PortResult()
            let lock = NSLock()
            let grp = DispatchGroup()
            for port in [631, 9100, 515] {
                grp.enter()
                DispatchQueue.global(qos: .utility).async {
                    let ok = isPortOpen(ip: ip, port: UInt16(port), timeout: timeout)
                    if ok {
                        lock.lock()
                        if port == 631 { res.ippPort = 631 }
                        if port == 9100 { res.rawPort = 9100 }
                        if port == 515 { res.lpdPort = 515 }
                        lock.unlock()
                    }
                    grp.leave()
                }
            }
            grp.wait()
            return res
        }
        var res = sweep()
        if !res.anyOpen {
            // Sleeping Wi-Fi / Wi-Fi Direct printers often wake on the first knock and answer on the second.
            Thread.sleep(forTimeInterval: 0.6)
            res = sweep()
        }
        return res
    }

    private static func cleanModelName(_ s: String) -> String {
        let stripped = s.replacingOccurrences(of: #"[\r\n\t\x00-\x1F]+"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s{2,}"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return String(stripped.prefix(64))
    }

    // MARK: SNMPv1 UDP :161

    private static func snmpTlv(_ tag: UInt8, _ body: [UInt8]) -> [UInt8] {
        var out: [UInt8] = [tag]
        let n = body.count
        if n < 0x80 {
            out.append(UInt8(n))
        } else if n < 0x100 {
            out.append(0x81)
            out.append(UInt8(n))
        } else {
            out.append(0x82)
            out.append(UInt8((n >> 8) & 0xFF))
            out.append(UInt8(n & 0xFF))
        }
        out.append(contentsOf: body)
        return out
    }

    private static func snmpEncodeOid(_ arcs: [Int]) -> [UInt8] {
        var out: [UInt8] = [UInt8(arcs[0] * 40 + arcs[1])]
        for i in 2..<arcs.count {
            var v = arcs[i]
            if v < 0x80 {
                out.append(UInt8(v))
            } else {
                var tmp: [UInt8] = [UInt8(v & 0x7F)]
                v >>= 7
                while v > 0 {
                    tmp.append(UInt8((v & 0x7F) | 0x80))
                    v >>= 7
                }
                out.append(contentsOf: tmp.reversed())
            }
        }
        return snmpTlv(0x06, out)
    }

    private static func snmpBuildGet(oid: [Int], reqId: Int) -> Data {
        let vb = snmpTlv(0x30, snmpEncodeOid(oid) + [0x05, 0x00])
        let vbl = snmpTlv(0x30, vb)
        let pduBody: [UInt8] = [
            0x02, 0x01, UInt8(reqId & 0x7F),
            0x02, 0x01, 0x00,
            0x02, 0x01, 0x00
        ] + vbl
        let pdu = snmpTlv(0xA0, pduBody)
        let msgBody: [UInt8] = [
            0x02, 0x01, 0x00,
            0x04, 0x06, 0x70, 0x75, 0x62, 0x6C, 0x69, 0x63 // "public"
        ] + pdu
        return Data(snmpTlv(0x30, msgBody))
    }

    private static func snmpParseOctetString(_ data: Data) -> String {
        let buf = [UInt8](data)
        let len = buf.count
        func readLen(_ pos: Int) -> (Int, Int)? {
            if pos >= len { return nil }
            let b = Int(buf[pos])
            if b < 0x80 { return (b, pos + 1) }
            let cnt = b & 0x7F
            if cnt == 0 || cnt > 2 || pos + 1 + cnt > len { return nil }
            var v = 0
            for i in 0..<cnt { v = (v << 8) | Int(buf[pos + 1 + i]) }
            return (v, pos + 1 + cnt)
        }
        guard len >= 12, buf[0] == 0x30, let top = readLen(1) else { return "" }
        var p = top.1
        let topEnd = min(len, p + top.0)
        while p < topEnd {
            let tag = buf[p]
            guard let lv = readLen(p + 1) else { return "" }
            let vStart = lv.1
            let vEnd = min(topEnd, vStart + lv.0)
            if tag == 0xA2 {
                var q = vStart
                var intsSeen = 0
                while q < vEnd {
                    let t2 = buf[q]
                    guard let lv2 = readLen(q + 1) else { return "" }
                    let s2 = lv2.1
                    let e2 = min(vEnd, s2 + lv2.0)
                    if t2 == 0x02 {
                        intsSeen += 1
                        if intsSeen == 2 && (lv2.0 != 1 || s2 >= e2 || buf[s2] != 0) { return "" }
                    } else if t2 == 0x30 {
                        if s2 < e2 && buf[s2] == 0x30, let lv3 = readLen(s2 + 1) {
                            var r = lv3.1
                            let e3 = min(e2, r + lv3.0)
                            while r < e3 {
                                let t4 = buf[r]
                                guard let lv4 = readLen(r + 1) else { return "" }
                                let s4 = lv4.1
                                let e4 = min(e3, s4 + lv4.0)
                                if t4 == 0x04 && e4 > s4 {
                                    return String(decoding: buf[s4..<e4], as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
                                }
                                r = e4
                            }
                        }
                    }
                    q = e2
                }
                return ""
            }
            p = vEnd
        }
        return ""
    }

    /// Parses the first SNMP GetResponse varbind value (tag 0x02 INTEGER or 0x04 OCTET STRING) as raw bytes.
    private static func snmpParseFirstValue(_ pkt: Data) -> (tag: UInt8, bytes: [UInt8])? {
        let buf = [UInt8](pkt)
        let len = buf.count
        func readLen(_ i: Int) -> (Int, Int)? {
            guard i < len else { return nil }
            let b = Int(buf[i])
            if (b & 0x80) == 0 { return (b, i + 1) }
            let n = b & 0x7F
            guard n >= 1 && n <= 2 && i + 1 + n <= len else { return nil }
            var v = 0
            for k in 0..<n { v = (v << 8) | Int(buf[i + 1 + k]) }
            return (v, i + 1 + n)
        }
        guard len >= 12, buf[0] == 0x30, let top = readLen(1) else { return nil }
        var p = top.1
        let topEnd = min(len, p + top.0)
        while p < topEnd {
            let tag = buf[p]
            guard let lv = readLen(p + 1) else { return nil }
            let vStart = lv.1
            let vEnd = min(topEnd, vStart + lv.0)
            if tag == 0xA2 {
                var q = vStart
                var intsSeen = 0
                while q < vEnd {
                    let t2 = buf[q]
                    guard let lv2 = readLen(q + 1) else { return nil }
                    let s2 = lv2.1
                    let e2 = min(vEnd, s2 + lv2.0)
                    if t2 == 0x02 {
                        intsSeen += 1
                        if intsSeen == 2 && (lv2.0 != 1 || s2 >= e2 || buf[s2] != 0) { return nil }
                    } else if t2 == 0x30 {
                        if s2 < e2 && buf[s2] == 0x30, let lv3 = readLen(s2 + 1) {
                            var r = lv3.1
                            let e3 = min(e2, r + lv3.0)
                            while r < e3 {
                                let t4 = buf[r]
                                guard let lv4 = readLen(r + 1) else { return nil }
                                let s4 = lv4.1
                                let e4 = min(e3, s4 + lv4.0)
                                if (t4 == 0x02 || t4 == 0x04) && e4 >= s4 {
                                    return (t4, Array(buf[s4..<e4]))
                                }
                                r = e4
                            }
                        }
                    }
                    q = e2
                }
                return nil
            }
            p = vEnd
        }
        return nil
    }

    struct SnmpStatus {
        let state: String       // "ready" | "printing" | "warmup" | "error" | "unknown"
        let faults: [String]    // plain-English hardware faults from hrPrinterDetectedErrorState
        let summary: String
    }

    /// Queries RFC 2790/3805 hrPrinterStatus.1 & hrPrinterDetectedErrorState.1 over SNMP (UDP :161).
    /// Returns nil when the printer does not answer SNMP.
    /// Diagnostics only: ink levels from the standard Printer MIB (prtMarkerSupplies), e.g. "Black 62%, Cyan 40%".
    /// Empty when the printer does not answer. -3 means "some ink left" and -2 "unknown" in the MIB.
    static func snmpInkLevels(ip: String) -> String {
        func intVal(_ v: (tag: UInt8, bytes: [UInt8])) -> Int? {
            guard v.tag == 0x02, !v.bytes.isEmpty, v.bytes.count <= 8 else { return nil }
            var n = (v.bytes[0] & 0x80) != 0 ? -1 : 0
            for b in v.bytes { n = (n << 8) | Int(b) }
            return n
        }
        func get(_ oid: [Int], _ id: Int) -> (tag: UInt8, bytes: [UInt8])? {
            guard let pkt = udpRoundTrip(ip: ip, port: 161, payload: snmpBuildGet(oid: oid, reqId: id), timeout: 0.6) else { return nil }
            return snmpParseFirstValue(pkt)
        }
        var parts: [String] = []
        for i in 1...8 {
            guard let d = get([1, 3, 6, 1, 2, 1, 43, 11, 1, 1, 6, 1, i], 40 + i), d.tag == 0x04, !d.bytes.isEmpty else { break }
            var name = String(decoding: d.bytes.filter { $0 >= 0x20 && $0 < 0x7F }, as: UTF8.self)
            for w in [" ink bottle", " Ink Bottle", " Ink bottle", " ink", " Ink"] {
                name = name.replacingOccurrences(of: w, with: "")
            }
            name = String(name.prefix(16))
            let lvl = get([1, 3, 6, 1, 2, 1, 43, 11, 1, 1, 9, 1, i], 50 + i).flatMap(intVal)
            let mx = get([1, 3, 6, 1, 2, 1, 43, 11, 1, 1, 8, 1, i], 60 + i).flatMap(intVal)
            let txt: String
            if let l = lvl, let m = mx, l >= 0, m > 0 { txt = "\(min(100, l * 100 / m))%" }
            else if lvl == -3 { txt = "some left" }
            else { txt = "?" }
            parts.append("\(name) \(txt)")
        }
        return parts.joined(separator: ", ")
    }

    static func snmpPrinterStatus(ip: String) -> SnmpStatus? {
        var answered = false
        var state = "unknown"
        if let pkt1 = udpRoundTrip(ip: ip, port: 161, payload: snmpBuildGet(oid: [1, 3, 6, 1, 2, 1, 25, 3, 5, 1, 1, 1], reqId: 11), timeout: 0.6),
           let val1 = snmpParseFirstValue(pkt1), val1.tag == 0x02, !val1.bytes.isEmpty {
            answered = true
            var code = 0
            for b in val1.bytes { code = (code << 8) | Int(b) }
            switch code {
            case 3: state = "ready"
            case 4: state = "printing"
            case 5: state = "warmup"
            default: state = "other"
            }
        }
        var faults: [String] = []
        if let pkt2 = udpRoundTrip(ip: ip, port: 161, payload: snmpBuildGet(oid: [1, 3, 6, 1, 2, 1, 25, 3, 5, 1, 2, 1], reqId: 12), timeout: 0.6),
           let val2 = snmpParseFirstValue(pkt2), val2.tag == 0x04 {
            answered = true
            let b0: UInt8 = val2.bytes.count > 0 ? val2.bytes[0] : 0
            let b1: UInt8 = val2.bytes.count > 1 ? val2.bytes[1] : 0
            if (b0 & 0x40) != 0 { faults.append("out of paper") }
            if (b0 & 0x04) != 0 { faults.append("paper jam") }
            if (b0 & 0x08) != 0 { faults.append("cover open") }
            if (b0 & 0x10) != 0 { faults.append("out of ink") }
            if (b0 & 0x02) != 0 { faults.append("offline") }
            if (b0 & 0x01) != 0 { faults.append("needs service / ink pad check") }
            if (b0 & 0x80) != 0 && !faults.contains("out of paper") { faults.append("low paper") }
            if (b0 & 0x20) != 0 && !faults.contains("out of ink") { faults.append("low ink") }
            if (b1 & 0x80) != 0 && !faults.contains("out of paper") { faults.append("paper tray missing") }
            if (b1 & 0x04) != 0 && !faults.contains("out of paper") { faults.append("paper tray empty") }
        }
        guard answered else { return nil }
        let hardFaults = faults.filter { $0 != "low paper" && $0 != "low ink" }
        if !hardFaults.isEmpty { state = "error" }
        let summary: String
        if !faults.isEmpty {
            summary = "Printer reports: " + faults.joined(separator: ", ")
        } else if state == "printing" {
            summary = "Printer is busy printing"
        } else if state == "warmup" {
            summary = "Printer is warming up"
        } else {
            summary = "Printer is ready"
        }
        return SnmpStatus(state: state, faults: faults, summary: summary)
    }

    private static func udpRoundTrip(ip: String, port: UInt16, payload: Data, timeout: TimeInterval) -> Data? {
        guard let nwPort = NWEndpoint.Port(rawValue: port) else { return nil }
        let params = NWParameters.udp
        params.prohibitedInterfaceTypes = [.cellular]
        let conn = NWConnection(host: NWEndpoint.Host(ip), port: nwPort, using: params)
        let q = DispatchQueue(label: "com.photobooth4u.snmp.\(ip)")
        let sema = DispatchSemaphore(value: 0)
        let sl = NSLock()
        var done = false
        var reply: Data?

        let timer = DispatchWorkItem {
            sl.lock(); let was = done; done = true; sl.unlock()
            if !was { sema.signal() }
        }
        q.asyncAfter(deadline: .now() + timeout, execute: timer)

        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                conn.send(content: payload, completion: .contentProcessed { sendErr in
                    if sendErr != nil {
                        timer.cancel()
                        sl.lock(); let was = done; done = true; sl.unlock()
                        if !was { sema.signal() }
                        return
                    }
                    conn.receiveMessage { data, _, _, _ in
                        timer.cancel()
                        sl.lock()
                        let was = done
                        done = true
                        if !was { reply = data }
                        sl.unlock()
                        if !was { sema.signal() }
                    }
                })
            case .waiting(let err):
                if case .posix(let code) = err,
                   code == .ECONNREFUSED || code == .EHOSTUNREACH || code == .ENETUNREACH {
                    timer.cancel()
                    sl.lock(); let was = done; done = true; sl.unlock()
                    if !was { sema.signal() }
                }
            case .failed, .cancelled:
                timer.cancel()
                sl.lock(); let was = done; done = true; sl.unlock()
                if !was { sema.signal() }
            default:
                break
            }
        }
        conn.start(queue: q)
        sema.wait()
        conn.cancel()
        return reply
    }

    static func snmpQueryModel(ip: String) -> (model: String, vendorHint: String) {
        let oids: [[Int]] = [
            [1, 3, 6, 1, 2, 1, 25, 3, 2, 1, 3, 1],              // hrDeviceDescr.1 -> "EPSON L8050 Series"
            [1, 3, 6, 1, 4, 1, 1248, 1, 2, 2, 1, 1, 1, 2, 1],   // Epson IEEE-1284 Device ID
            [1, 3, 6, 1, 2, 1, 1, 1, 0]                         // sysDescr.0
        ]
        var vendorHint = ""
        var genericModel = ""
        for (idx, oid) in oids.enumerated() {
            let req = snmpBuildGet(oid: oid, reqId: idx + 1)
            guard let pkt = udpRoundTrip(ip: ip, port: 161, payload: req, timeout: 0.5) else {
                if idx == 0 { break }
                continue
            }
            let txt = snmpParseOctetString(pkt)
            if txt.isEmpty { continue }
            if txt.range(of: "epson", options: .caseInsensitive) != nil && vendorHint.isEmpty {
                vendorHint = "EPSON"
            }
            if idx == 0 {
                let cleaned = cleanModelName(txt)
                if !cleaned.isEmpty {
                    if cleaned.range(of: #"\d{3,}"#, options: .regularExpression) != nil {
                        let vh = cleaned.range(of: "epson", options: .caseInsensitive) != nil ? "EPSON" : vendorHint
                        return (cleaned, vh)
                    }
                    genericModel = cleaned
                }
            }
            if idx == 1 {
                let des = firstRegexGroup(txt, #"(?i)(?:DES|DESCRIPTION):([^;]+)"#)
                let mdl = firstRegexGroup(txt, #"(?i)(?:MDL|MODEL):([^;]+)"#)
                let mfg = firstRegexGroup(txt, #"(?i)(?:MFG|MANUFACTURER):([^;]+)"#)
                var picked = ""
                if !des.isEmpty {
                    picked = des
                } else if !mdl.isEmpty {
                    picked = (!mfg.isEmpty && !mdl.lowercased().hasPrefix(mfg.lowercased())) ? "\(mfg) \(mdl)" : mdl
                }
                if !picked.isEmpty {
                    let c = cleanModelName(picked)
                    let vh = c.range(of: "epson", options: .caseInsensitive) != nil ? "EPSON" : vendorHint
                    return (c, vh)
                }
            }
            if idx == 2 && isEpsonLSeries(txt) {
                return (cleanModelName(txt), "EPSON")
            }
        }
        return (genericModel, vendorHint)
    }

    // MARK: HTTP :80 Web Config

    private static func httpGetSimple(ip: String, path: String) -> String {
        guard let conn = try? SyncTcpConn.connect(host: ip, port: 80, timeout: 1.2) else { return "" }
        defer { conn.close() }
        let req = "GET \(path) HTTP/1.1\r\nHost: \(ip)\r\nUser-Agent: photobooth4u\r\nConnection: close\r\n\r\n"
        do {
            try conn.send(Data(req.utf8), timeout: 1.5)
        } catch {
            return ""
        }
        let d = conn.readAll(maxBytes: 32768, timeoutPerRead: 1.5)
        return String(data: d, encoding: .isoLatin1) ?? ""
    }

    static func httpProbeModel(ip: String) -> (model: String, vendorHint: String) {
        var paths = ["/PRESENTATION/HTML/TOP/INDEX.HTML", "/"]
        var visited = Set<String>()
        var vendorHint = ""
        var idx = 0
        let epsonRx = #"(?i)EPSON\s+(?:L\s?\d{3,5}|ET-?\d{3,5}|M\d{3,4}|XP-?\d{3,4}|WF-[A-Z0-9-]+|SC-[A-Z0-9-]+)(?:\s+Series)?"#
        let bareRx = #"(?i)\b(?:L\s?\d{3,5}|ET-?\d{3,5})(?:\s+Series)?\b"#

        while idx < paths.count && visited.count < 3 {
            let path = paths[idx]
            idx += 1
            if !visited.insert(path).inserted { continue }
            let raw = httpGetSimple(ip: ip, path: path)
            if raw.isEmpty { continue }
            let hdrEnd = raw.range(of: "\r\n\r\n")?.lowerBound ?? raw.range(of: "\n\n")?.lowerBound
            let hdrs = hdrEnd.map { String(raw[..<$0]) } ?? String(raw.prefix(1024))
            let body = hdrEnd.map { String(raw[$0...]) } ?? raw
            if hdrs.range(of: "EPSON", options: .caseInsensitive) != nil ||
                hdrs.range(of: "/PRESENTATION/HTML/", options: .caseInsensitive) != nil ||
                body.range(of: "EPSON", options: .caseInsensitive) != nil {
                vendorHint = "EPSON"
            }
            let title = cleanModelName(firstRegexGroup(body, #"(?is)<title[^>]*>\s*([^<]{2,80})\s*</title>"#))
            if !title.isEmpty &&
                title.caseInsensitiveCompare("Web Config") != .orderedSame &&
                !title.hasPrefix("301") && !title.hasPrefix("302") && !title.hasPrefix("404") &&
                title.range(of: "Moved", options: .caseInsensitive) == nil {
                if let eHit = firstRegexMatch(title, epsonRx) {
                    return (cleanModelName(eHit), "EPSON")
                }
                if vendorHint == "EPSON", let bHit = firstRegexMatch(title, bareRx) {
                    let m = cleanModelName(bHit)
                    return (m.lowercased().hasPrefix("epson") ? m : "EPSON \(m)", "EPSON")
                }
            }
            if let bodyHit = firstRegexMatch(body, epsonRx) {
                return (cleanModelName(bodyHit), "EPSON")
            }
            let loc = firstRegexGroup(hdrs, #"(?im)^Location:\s*(\S+)"#)
            if loc.hasPrefix("/") && !visited.contains(loc) {
                paths.append(loc)
            } else if loc.lowercased().hasPrefix("http://\(ip.lowercased())/") {
                let rel = String(loc.dropFirst("http://\(ip)".count))
                if rel.hasPrefix("/") && !visited.contains(rel) { paths.append(rel) }
            }
        }
        return ("", vendorHint)
    }

    static func fetchWebModel(ip: String) -> (model: String, vendorHint: String) {
        let snmp = snmpQueryModel(ip: ip)
        if !snmp.model.isEmpty {
            return (snmp.model, snmp.vendorHint.isEmpty ? snmp.model : snmp.vendorHint)
        }
        let web = httpProbeModel(ip: ip)
        if !web.model.isEmpty {
            return (web.model, web.vendorHint.isEmpty ? web.model : web.vendorHint)
        }
        return ("", web.vendorHint.isEmpty ? snmp.vendorHint : web.vendorHint)
    }

    // MARK: - Local Network Printer Discovery (Epson ENPC UDP :3289, SNMP UDP :161, Wi-Fi Direct)

    struct WifiIface {
        let name: String
        let ip: String
        let broadcast: String
        let ifIndex: Int32
    }

    /// Returns active IPv4 Wi-Fi / hotspot interfaces (en0, en1, bridge*) with their directed broadcast addresses.
    static func wifiInterfaces() -> [WifiIface] {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let firstAddr = ifaddr else { return [] }
        defer { freeifaddrs(ifaddr) }

        var out: [WifiIface] = []
        var seen = Set<String>()
        for ptr in sequence(first: firstAddr, next: { $0.pointee.ifa_next }) {
            let flags = Int32(ptr.pointee.ifa_flags)
            guard (flags & (IFF_UP | IFF_RUNNING | IFF_LOOPBACK)) == (IFF_UP | IFF_RUNNING) else { continue }
            guard let ifaAddr = ptr.pointee.ifa_addr, ifaAddr.pointee.sa_family == UInt8(AF_INET) else { continue }

            let rawName = String(cString: ptr.pointee.ifa_name)
            let lower = rawName.lowercased()
            let isLan = (lower == "en0" || lower == "en1" || lower.hasPrefix("bridge"))
            if !isLan || lower.hasPrefix("pdp_ip") || lower.hasPrefix("utun") || lower.hasPrefix("ipsec") || lower.hasPrefix("awdl") || lower.hasPrefix("llw") {
                continue
            }

            var hostBuf = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(ifaAddr, socklen_t(ifaAddr.pointee.sa_len), &hostBuf, socklen_t(hostBuf.count), nil, 0, NI_NUMERICHOST) == 0 else {
                continue
            }
            let ip = String(cString: hostBuf)
            if ip.isEmpty || ip.hasPrefix("127.") || ip.hasPrefix("169.254.") || !seen.insert(ip).inserted { continue }

            var broadcast = ""
            if (flags & IFF_BROADCAST) != 0,
               let dst = ptr.pointee.ifa_dstaddr,
               dst.pointee.sa_family == UInt8(AF_INET) {
                var bHost = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                if getnameinfo(dst, socklen_t(dst.pointee.sa_len), &bHost, socklen_t(bHost.count), nil, 0, NI_NUMERICHOST) == 0 {
                    broadcast = String(cString: bHost)
                }
            }
            if broadcast.isEmpty,
               let mask = ptr.pointee.ifa_netmask,
               mask.pointee.sa_family == UInt8(AF_INET) {
                let ipRaw = ifaAddr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr.s_addr }
                let maskRaw = mask.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr.s_addr }
                var bIn = in_addr(s_addr: ipRaw | ~maskRaw)
                var bBuf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
                if inet_ntop(AF_INET, &bIn, &bBuf, socklen_t(INET_ADDRSTRLEN)) != nil {
                    broadcast = String(cString: bBuf)
                }
            }
            if broadcast.isEmpty { broadcast = "255.255.255.255" }
            let idx = Int32(if_nametoindex(rawName))
            out.append(WifiIface(name: rawName, ip: ip, broadcast: broadcast, ifIndex: idx))
        }
        return out
    }

    /// Well-known printer Wi-Fi Direct gateway IPs when the iPad is currently joined to that subnet.
    static func wifiDirectCandidateIps() -> [String] {
        var out: [String] = []
        for iface in wifiInterfaces() {
            if iface.ip.hasPrefix("192.168.223.") && !out.contains("192.168.223.1") { out.append("192.168.223.1") }
            if iface.ip.hasPrefix("192.168.0.") && !out.contains("192.168.0.1") { out.append("192.168.0.1") }
            if iface.ip.hasPrefix("192.168.118.") && !out.contains("192.168.118.1") { out.append("192.168.118.1") }
        }
        return out
    }

    private static func sendBroadcastAndListen(
        iface: WifiIface,
        port: UInt16,
        payloads: [Data],
        timeout: TimeInterval,
        selfIps: Set<String>,
        validReply: ((Data) -> Bool)?
    ) -> [String] {
        let sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard sock >= 0 else { return [] }
        defer { close(sock) }

        var on: Int32 = 1
        _ = setsockopt(sock, SOL_SOCKET, SO_BROADCAST, &on, socklen_t(MemoryLayout<Int32>.size))
        _ = setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
        if iface.ifIndex > 0 {
            var boundIf = iface.ifIndex
            _ = setsockopt(sock, IPPROTO_IP, IP_BOUND_IF, &boundIf, socklen_t(MemoryLayout<Int32>.size))
        }
        var rcvTv = timeval(tv_sec: 0, tv_usec: 250_000)
        _ = setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &rcvTv, socklen_t(MemoryLayout<timeval>.size))

        var local = sockaddr_in()
        local.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        local.sin_family = sa_family_t(AF_INET)
        local.sin_port = 0
        local.sin_addr.s_addr = INADDR_ANY
        let bindRes = withUnsafePointer(to: &local) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(sock, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindRes >= 0 else { return [] }

        var dests: [String] = [iface.broadcast]
        if iface.broadcast != "255.255.255.255" { dests.append("255.255.255.255") }

        func blast() {
            for destIp in dests {
                var dest = sockaddr_in()
                dest.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
                dest.sin_family = sa_family_t(AF_INET)
                dest.sin_port = port.bigEndian
                guard inet_pton(AF_INET, destIp, &dest.sin_addr) == 1 else { continue }
                for pkt in payloads {
                    pkt.withUnsafeBytes { rawBuf in
                        guard let base = rawBuf.baseAddress else { return }
                        _ = withUnsafePointer(to: &dest) {
                            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                                sendto(sock, base, pkt.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
                            }
                        }
                    }
                }
            }
        }

        let start = Date()
        let deadline = start.addingTimeInterval(timeout)
        var resent = false
        blast()

        var found = Set<String>()
        var buf = [UInt8](repeating: 0, count: 2048)
        while Date() < deadline {
            if !resent && Date().timeIntervalSince(start) >= 0.35 {
                resent = true
                blast()
            }
            var sender = sockaddr_in()
            var senderLen = socklen_t(MemoryLayout<sockaddr_in>.size)
            let n: Int = withUnsafeMutablePointer(to: &sender) { sPtr in
                sPtr.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
                    buf.withUnsafeMutableBytes { bPtr in
                        recvfrom(sock, bPtr.baseAddress, bPtr.count, 0, saPtr, &senderLen)
                    }
                }
            }
            if n <= 0 { continue }
            var senderIn = sender.sin_addr
            var ipBuf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            guard inet_ntop(AF_INET, &senderIn, &ipBuf, socklen_t(INET_ADDRSTRLEN)) != nil else { continue }
            let senderIp = String(cString: ipBuf)
            if senderIp.isEmpty || senderIp == "0.0.0.0" || senderIp.hasPrefix("127.") || selfIps.contains(senderIp) {
                continue
            }
            let replyData = Data(buf[0..<n])
            if let check = validReply, !check(replyData) { continue }
            found.insert(senderIp)
        }
        return Array(found).sorted()
    }

    /// Discovers Epson network printers (L8050, L3250, L18050, L805, etc.) via ENPC UDP port 3289 broadcast ("EPSONQ").
    static func discoverEpsonEnpc(timeout: TimeInterval = 2.4) -> [String] {
        let ifaces = wifiInterfaces()
        guard !ifaces.isEmpty else { return [] }
        let selfIps = Set(ifaces.map { $0.ip })
        let payloads: [Data] = [
            Data([0x45, 0x50, 0x53, 0x4F, 0x4E, 0x51, 0x03, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]),
            Data([0x45, 0x50, 0x53, 0x4F, 0x4E, 0x51, 0x03, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
        ]
        let replyMagic: [UInt8] = [0x45, 0x50, 0x53, 0x4F, 0x4E, 0x71] // "EPSONq"
        let lock = NSLock()
        var found = Set<String>()
        let grp = DispatchGroup()
        for iface in ifaces {
            grp.enter()
            DispatchQueue.global(qos: .userInitiated).async {
                let ips = sendBroadcastAndListen(
                    iface: iface,
                    port: 3289,
                    payloads: payloads,
                    timeout: timeout,
                    selfIps: selfIps,
                    validReply: { data in
                        data.count >= 6 && Array(data.prefix(6)) == replyMagic
                    }
                )
                lock.lock()
                for ip in ips { found.insert(ip) }
                lock.unlock()
                grp.leave()
            }
        }
        _ = grp.wait(timeout: .now() + timeout + 0.6)
        return Array(found).sorted()
    }

    /// Discovers SNMP-enabled printers via UDP port 161 broadcast (hrDeviceDescr.1).
    static func discoverSnmpPrinters(timeout: TimeInterval = 2.2) -> [String] {
        let ifaces = wifiInterfaces()
        guard !ifaces.isEmpty else { return [] }
        let selfIps = Set(ifaces.map { $0.ip })
        let req = snmpBuildGet(oid: [1, 3, 6, 1, 2, 1, 25, 3, 2, 1, 3, 1], reqId: 1)
        let lock = NSLock()
        var found = Set<String>()
        let grp = DispatchGroup()
        for iface in ifaces {
            grp.enter()
            DispatchQueue.global(qos: .userInitiated).async {
                let ips = sendBroadcastAndListen(
                    iface: iface,
                    port: 161,
                    payloads: [req],
                    timeout: timeout,
                    selfIps: selfIps,
                    validReply: { data in
                        !snmpParseOctetString(data).isEmpty
                    }
                )
                lock.lock()
                for ip in ips { found.insert(ip) }
                lock.unlock()
                grp.leave()
            }
        }
        _ = grp.wait(timeout: .now() + timeout + 0.6)
        return Array(found).sorted()
    }

    private static func firstRegexMatch(_ text: String, _ pattern: String) -> String? {
        guard let rx = try? NSRegularExpression(pattern: pattern, options: []) else { return nil }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        guard let m = rx.firstMatch(in: text, options: [], range: range),
              let r = Range(m.range, in: text) else { return nil }
        return String(text[r])
    }

    private static func firstRegexGroup(_ text: String, _ pattern: String) -> String {
        guard let rx = try? NSRegularExpression(pattern: pattern, options: []) else { return "" }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        guard let m = rx.firstMatch(in: text, options: [], range: range), m.numberOfRanges >= 2,
              let r = Range(m.range(at: 1), in: text) else { return "" }
        return String(text[r]).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: - ESC/P-R LPD (:515) & Raw (:9100) Transport

enum EscprNet {
    enum Failure: LocalizedError {
        case message(String, unreached: Bool)
        var errorDescription: String? {
            if case .message(let m, _) = self { return m }
            return nil
        }
        var unreached: Bool {
            if case .message(_, let u) = self { return u }
            return false
        }
    }

    private static let lpdLock = NSLock()
    private static var lpdSeq = 0

    static func l8050EscprConfig(opts: [String: Any], borderless: Bool, widthMm: Double, heightMm: Double) -> EscprJob.Config {
        let color = (opts["color"] as? String) ?? "color"
        let mono = (color == "mono")
        let mediaStr = ((opts["media"] as? String) ?? "").lowercased()
        let mediaCode: Int
        switch mediaStr {
        case "plain": mediaCode = EscprJob.mediaPlain
        case "matte": mediaCode = EscprJob.mediaMatte
        case "photosg": mediaCode = EscprJob.mediaSemiGloss
        case "photopg": mediaCode = EscprJob.mediaPremiumGlossy
        default: mediaCode = EscprJob.mediaEpsonGlossy
        }
        let qStr = ((opts["quality"] as? String) ?? "").lowercased()
        let is4x6 = abs(min(widthMm, heightMm) - 101.6) <= 1.5 && abs(max(widthMm, heightMm) - 152.4) <= 1.5
        let qualityCode: Int
        switch qStr {
        case "draft": qualityCode = 0
        case "normal": qualityCode = 1
        default: qualityCode = 2
        }
        // A 4x6 sheet goes out as the job Epson's own driver writes (EscprJob.Config.driverJob), with the driver's resolution for each
        // quality: Draft 360 dpi, Normal (driver "Standard") and High 720 dpi. The plain RGB job (dsnd, 360 dpi High) printed on an
        // L8050 over USB from Android but left a client's L8050 "busy" with nothing printed every time over Wi-Fi from the iPad.
        // The booth sends {"escprStyle":"rgb"} (Setup > Printer > Epson print mode) to go back to it.
        // Every other sheet the L8050 has an Epson size id for (3.5x5, postcard, 4x7, 5x7, 8x10, A4, Letter, A5) goes out the same way
        // (2026-12-22: a client's 3R sheet never printed as the plain job); only a sheet without an id (6x8 ...) keeps the plain job.
        let style = ((opts["escprStyle"] as? String) ?? "").lowercased()
        let driverJob = (is4x6 || EscprJob.epsonMediaSizeId(widthMm: widthMm, heightMm: heightMm) != nil) && style != "rgb"
        let useDpi = driverJob ? (qualityCode == 0 ? 360 : 720) : ((qStr == "high720" && is4x6) ? 720 : 360)
        // Same as the Android app: the L8050 firmware only allows borderless on photo / matte paper; a borderless job with the plain-paper
        // setting stalls or blinks. Plain paper therefore prints with margins.
        let effectiveBl = borderless && (EscprJob.epsonBorderlessPaper(widthMm: widthMm, heightMm: heightMm) != nil) && mediaCode != EscprJob.mediaPlain
        return EscprJob.Config(
            dpi: useDpi,
            mediaCode: mediaCode,
            qualityCode: qualityCode,
            borderless: effectiveBl,
            l8050Geo: true,
            sendSetiChku: true,
            mono: mono,
            brightness: (opts["brightness"] as? NSNumber)?.intValue ?? 0,
            red: (opts["red"] as? NSNumber)?.intValue ?? 0,
            green: (opts["green"] as? NSNumber)?.intValue ?? 0,
            blue: (opts["blue"] as? NSNumber)?.intValue ?? 0,
            sendSetm: false,
            // RGB job: plain rows (dsnd) unless {"rhv2":true}. Driver job: always RHV2 bands (bsnd), as the driver sends them.
            rhv2: driverJob ? true : ((opts["rhv2"] as? Bool) ?? false),
            driverJob: driverJob
        )
    }

    static func genericEscprConfig(opts: [String: Any], borderless: Bool) -> EscprJob.Config {
        let color = (opts["color"] as? String) ?? "color"
        let qStr = ((opts["quality"] as? String) ?? "").lowercased()
        return EscprJob.Config(
            dpi: 360,
            mediaCode: borderless ? EscprJob.mediaPremiumGlossy : EscprJob.mediaPlain,
            qualityCode: qStr == "draft" ? 0 : 1,
            borderless: borderless,
            l8050Geo: false,
            sendSetiChku: borderless,
            mono: color == "mono",
            brightness: (opts["brightness"] as? NSNumber)?.intValue ?? 0,
            red: (opts["red"] as? NSNumber)?.intValue ?? 0,
            green: (opts["green"] as? NSNumber)?.intValue ?? 0,
            blue: (opts["blue"] as? NSNumber)?.intValue ?? 0,
            sendSetm: false
        )
    }

    /// How long one piece of the photo may wait for the printer to take it. An inkjet only reads more data as it prints, and an
    /// Epson L8050 that starts an automatic head cleaning or ink charge (it hums for a minute or more, like during first setup)
    /// reads nothing until it is done. Android never times these writes out; the old 30 s limit here cut the photo off halfway,
    /// which left the printer humming with half a job that never printed.
    static let dataStallTimeout: TimeInterval = 300.0
    static let stallHint = "If the printer was humming or cleaning its print head, wait until it is quiet, turn it off and on to clear the half-sent photo, then print again."

    /// One line for the print log: which job layout went out, e.g. "Epson driver job, 720 dpi, RHV2" or "RGB rows, 360 dpi".
    static func jobStyleNote(_ cfg: EscprJob.Config) -> String {
        let style = cfg.driverJob ? "Epson driver job" : (cfg.rhv2 ? "RHV2 bands" : "RGB rows")
        return "\(style), \(cfg.dpi) dpi, q\(cfg.qualityCode), media \(cfg.mediaCode)\(cfg.borderless ? ", borderless" : "")"
    }

    /// Streams one ESC/P-R job directly over TCP port 9100 without holding the whole page in RAM.
    /// Returns a short note for the print log: port, job layout, bytes sent and how the printer ended the connection.
    @discardableResult
    static func netRawStream(ip: String, port: UInt16 = 9100, jpegData: Data, widthMm: Double, heightMm: Double, cfg: EscprJob.Config) throws -> String {
        let conn: SyncTcpConn
        do {
            conn = try SyncTcpConn.connect(host: ip, port: port, timeout: 6.0)
        } catch {
            throw Failure.message("Could not reach printer at \(ip) on port \(port): \(error.localizedDescription)", unreached: true)
        }
        defer { conn.close() }
        let copy = JobCopy()
        defer { copy.close() }
        let sent: Int64
        do {
            sent = try EscprJob.streamWithConfig(jpegData: jpegData, widthMm: widthMm, heightMm: heightMm, cfg: cfg) { buf, len in
                try conn.sendBytes(buf, count: len, timeout: EscprNet.dataStallTimeout)
                copy.write(buf, len)
            }
            conn.finishOutput(timeout: 10.0)
        } catch {
            throw Failure.message("Printer at \(ip) stopped answering while receiving photo (\(error.localizedDescription)). \(EscprNet.stallHint)", unreached: false)
        }
        var replyBytes: [UInt8] = []
        let end = conn.drainQuietly(idleTimeout: 3.0, maxTotal: 20.0, keep: 120) { replyBytes.append($0) }
        lastPrinterReply = describeReply(replyBytes)
        return "port \(port), \(jobStyleNote(cfg)), \(sent) bytes, printer \(end)"
    }

    // Diagnostics only: a copy of the last job exactly as it was sent, so support can open it ("Share last print file").
    // Overwritten by every job; failures here never stop a print.
    static var lastJobFileUrl: URL {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        return dir.appendingPathComponent("pb4u-last-print-job.prn")
    }
    final class JobCopy {
        private var fh: FileHandle?
        init() {
            let u = EscprNet.lastJobFileUrl
            try? FileManager.default.removeItem(at: u)
            if FileManager.default.createFile(atPath: u.path, contents: nil, attributes: nil) {
                fh = try? FileHandle(forWritingTo: u)
            }
        }
        func write(_ buf: [UInt8], _ len: Int) {
            guard let f = fh, len > 0 else { return }
            do { try f.write(contentsOf: Data(buf.prefix(len))) } catch { try? f.close(); fh = nil }
        }
        func close() { try? fh?.close(); fh = nil }
    }

    // Diagnostics only: what the printer sent back on port 9100 after the last job (most printers send nothing).
    private static let replyLock = NSLock()
    private static var _lastReply = ""
    static var lastPrinterReply: String {
        get { replyLock.lock(); defer { replyLock.unlock() }; return _lastReply }
        set { replyLock.lock(); _lastReply = newValue; replyLock.unlock() }
    }
    static func describeReply(_ b: [UInt8]) -> String {
        if b.isEmpty { return "none" }
        let text = String(b.map { ($0 >= 0x20 && $0 < 0x7F) ? Character(UnicodeScalar($0)) : "." })
        let hex = b.prefix(24).map { String(format: "%02X", $0) }.joined(separator: " ")
        return "\(b.count) bytes: \(text.prefix(60)) [\(hex)]"
    }

    /// Spools ESC/P-R chunks into a temp file (to obtain exact RFC 1179 byte count) and streams over LPD port 515.
    @discardableResult
    static func netLpdStream(
        ip: String,
        port: UInt16 = 515,
        queueOverride: String = "",
        jpegData: Data,
        widthMm: Double,
        heightMm: Double,
        cfg: EscprJob.Config
    ) throws -> String {
        let tmpDir = FileManager.default.temporaryDirectory
        // Sweep orphaned LPD spools older than 10 minutes.
        if let items = try? FileManager.default.contentsOfDirectory(at: tmpDir, includingPropertiesForKeys: [.contentModificationDateKey], options: []) {
            let cutoff = Date().addingTimeInterval(-600)
            for u in items where u.lastPathComponent.hasPrefix("pb_lpd_") && u.pathExtension == "prn" {
                let mtime = (try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date()
                if mtime < cutoff { try? FileManager.default.removeItem(at: u) }
            }
        }

        let tmpUrl = tmpDir.appendingPathComponent("pb_lpd_\(UUID().uuidString).prn")
        FileManager.default.createFile(atPath: tmpUrl.path, contents: nil, attributes: nil)
        defer { try? FileManager.default.removeItem(at: tmpUrl) }

        let fh = try FileHandle(forWritingTo: tmpUrl)
        let totalBytes: Int64
        do {
            totalBytes = try EscprJob.streamWithConfig(jpegData: jpegData, widthMm: widthMm, heightMm: heightMm, cfg: cfg) { buf, len in
                if len > 0 {
                    try autoreleasepool {
                        try fh.write(contentsOf: Data(buf.prefix(len)))
                    }
                }
            }
            try fh.synchronize()
            try fh.close()
        } catch {
            try? fh.close()
            throw error
        }
        guard totalBytes > 0 else {
            throw Failure.message("Empty print job (0 bytes).", unreached: true)
        }
        // Diagnostics copy (the LPD job is already a whole file).
        try? FileManager.default.removeItem(at: lastJobFileUrl)
        try? FileManager.default.copyItem(at: tmpUrl, to: lastJobFileUrl)
        let how = try sendLpdFile(ip: ip, port: port, queueOverride: queueOverride, fileUrl: tmpUrl, dataLen: totalBytes)
        return "LPD port \(port), \(jobStyleNote(cfg)), \(totalBytes) bytes, \(how)"
    }

    private static func sendLpdFile(
        ip: String,
        port: UInt16,
        queueOverride: String,
        fileUrl: URL,
        dataLen: Int64
    ) throws -> String {
        var queues: [String] = []
        func addQ(_ q: String) {
            let t = q.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty && !queues.contains(t) { queues.append(t) }
        }
        addQ(queueOverride)
        addQ("PASSTHRU")
        addQ("LPT1")
        addQ("AUTO")
        addQ("lp")
        addQ("raw")

        var tried: [String] = []
        var lastQueueErr = ""

        for attempt in 0...1 {
            if attempt > 0 {
                Thread.sleep(forTimeInterval: 1.5)
            }
            for queue in queues {
                if !tried.contains(queue) { tried.append(queue) }
                var stage = 0 // 0=connect, 1=queue-ack, 2=sending-job, 3=final-ack
                let conn: SyncTcpConn
                do {
                    conn = try SyncTcpConn.connect(host: ip, port: port, timeout: 6.0)
                } catch {
                    throw Failure.message("Could not reach printer at \(ip) on LPD port \(port): \(error.localizedDescription)", unreached: true)
                }
                defer { conn.close() }

                do {
                    stage = 1
                    var qCmd = Data([0x02])
                    qCmd.append(contentsOf: queue.utf8)
                    qCmd.append(0x0A)
                    try conn.send(qCmd, timeout: 15.0)
                    let qAck = try conn.readByte(timeout: 15.0)
                    if qAck != 0 {
                        lastQueueErr = "queue=\(queue) ack=\(qAck)"
                        continue
                    }

                    stage = 2
                    lpdLock.lock()
                    lpdSeq = (lpdSeq % 999) + 1
                    let jobNum = lpdSeq
                    lpdLock.unlock()
                    let job3 = String(format: "%03d", jobNum)
                    let host = "pb4u"
                    let cfName = "cfA\(job3)\(host)"
                    let dfName = "dfA\(job3)\(host)"
                    // RFC 1179 §7: lowercase 'l' = binary passthrough (leave ESC/P-R bytes untouched).
                    let cfBytes = Data("H\(host)\nPphotobooth\nJ\(host)\nl\(dfName)\nU\(dfName)\nNpb4u.prn\n".utf8)

                    var cfHdr = Data([0x02])
                    cfHdr.append(contentsOf: "\(cfBytes.count) \(cfName)\n".utf8)
                    try conn.send(cfHdr, timeout: 15.0)
                    let cfHdrAck = try conn.readByte(timeout: 15.0)
                    if cfHdrAck != 0 {
                        throw Failure.message("LPD control-file header rejected (ack=\(cfHdrAck)).", unreached: false)
                    }

                    var cfBody = Data(cfBytes)
                    cfBody.append(0x00)
                    try conn.send(cfBody, timeout: 15.0)
                    let cfAck = try conn.readByte(timeout: 15.0)
                    if cfAck != 0 {
                        throw Failure.message("LPD control-file body rejected (ack=\(cfAck)).", unreached: false)
                    }

                    var dfHdr = Data([0x03])
                    dfHdr.append(contentsOf: "\(dataLen) \(dfName)\n".utf8)
                    try conn.send(dfHdr, timeout: 120.0)
                    let dfHdrAck = try conn.readByte(timeout: 120.0)      // a printer busy cleaning its head can be slow to say "go ahead"
                    if dfHdrAck != 0 {
                        throw Failure.message("LPD data-file header rejected for \(dataLen) bytes (ack=\(dfHdrAck)).", unreached: false)
                    }

                    let rf = try FileHandle(forReadingFrom: fileUrl)
                    defer { try? rf.close() }
                    while true {
                        let done: Bool = try autoreleasepool {
                            let slice = try rf.read(upToCount: 65536) ?? Data()
                            if slice.isEmpty { return true }
                            try conn.send(slice, timeout: EscprNet.dataStallTimeout)
                            return false
                        }
                        if done { break }
                    }
                    try conn.send(Data([0x00]), timeout: EscprNet.dataStallTimeout)

                    stage = 3
                    // Epson may finish feeding/printing before sending the final 0x00 ACK (up to ~45s at 720 dpi, longer after a cleaning cycle).
                    let dfAck = try conn.readByte(timeout: 240.0)
                    if dfAck > 0 {
                        throw Failure.message("Printer at \(ip) rejected LPD print data on queue \(queue) (code \(dfAck)).", unreached: false)
                    }
                    // 0 = the printer said "received"; -1 = it closed the connection without saying so (counted as sent, as before).
                    return dfAck == 0 ? "queue \(queue), printer answered OK" : "queue \(queue), printer closed without an answer"
                } catch let f as Failure {
                    if stage == 1 {
                        lastQueueErr = "queue=\(queue) (\(f.localizedDescription))"
                        continue
                    }
                    throw f
                } catch let ce as SyncTcpConn.ConnError {
                    if stage == 1 {
                        lastQueueErr = "queue=\(queue) (\(ce.localizedDescription))"
                        continue
                    }
                    if stage == 3, case .timedOut = ce {
                        throw Failure.message("Printer at \(ip) took too long to answer after receiving LPD photo.", unreached: false)
                    }
                    throw Failure.message("Printer at \(ip) stopped answering while receiving LPD photo (\(ce.localizedDescription)). \(EscprNet.stallHint)", unreached: false)
                } catch {
                    if stage == 1 {
                        lastQueueErr = "queue=\(queue) (\(error.localizedDescription))"
                        continue
                    }
                    throw Failure.message("Printer at \(ip) stopped answering while receiving LPD photo (\(error.localizedDescription)). \(EscprNet.stallHint)", unreached: false)
                }
            }
        }
        throw Failure.message("Could not reach LPD print queue on \(ip):\(port) (rejected \(tried.joined(separator: ", ")); \(lastQueueErr)).", unreached: true)
    }
}
