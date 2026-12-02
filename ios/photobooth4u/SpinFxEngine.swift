import UIKit
import CoreGraphics
import CoreImage
import AVFoundation

/// Hybrid Mobile 360 Animated Effects Engine:
/// - Layer A: Deterministic, zero-allocation procedural native renderer for all 20 `FX_MOTION`
///   particle effects (renders into a single reused half-res CVPixelBuffer, GPU-upscaled in Metal).
/// - Layer B: Hardware-decoded H.264 `.mp4` screen-blend loop reader for the 20 optical/lighting/border
///   effects bundled in `SpinFxLoops/` (2.28 MB total).
final class SpinFxEngine {

    static let particleFxIds: Set<String> = [
        "confetti_multi", "confetti_gold", "streamers_party", "champagne_bubbles",
        "balloons_pastel", "hearts_floating", "rose_petals_red", "petals_white_drift",
        "bokeh_golden", "fairy_dust", "sparkler_fountain", "gold_dust",
        "silver_shimmer", "ribbon_swirls_gold", "galaxy_stars", "cash_rain",
        "snow_blizzard", "halloween_bats", "autumn_leaves", "diamond_prism"
    ]

    static func isParticleFx(_ fxId: String) -> Bool {
        return particleFxIds.contains(SpinPresetCatalog.normalizeFxId(fxId))
    }

    static func opticalLoopURL(for fxId: String) -> URL? {
        let norm = SpinPresetCatalog.normalizeFxId(fxId)
        guard norm != "none", !norm.isEmpty, !particleFxIds.contains(norm) else { return nil }
        let file = SpinPresetCatalog.shared.fxItem(for: norm)?.file ?? "\(norm).mp4"
        let base = (file as NSString).deletingPathExtension
        let ext = (file as NSString).pathExtension.isEmpty ? "mp4" : (file as NSString).pathExtension
        return Bundle.main.url(forResource: base, withExtension: ext, subdirectory: "SpinFxLoops")
            ?? Bundle.main.url(forResource: base, withExtension: ext)
    }

    // Deterministic fast hash in [0, 1)
    private static func hash(_ seed: Int) -> CGFloat {
        var x = UInt32(bitPattern: Int32(truncatingIfNeeded: seed &* 747796405 &+ 2891336453))
        x = ((x >> ((x >> 28) &+ 4)) ^ x) &* 277803737
        x = (x >> 22) ^ x
        return CGFloat(x & 0x00FFFFFF) / CGFloat(0x01000000)
    }

    private static let rgbSpace = CGColorSpaceCreateDeviceRGB()

    /// 3-slot pre-allocated half-resolution CVPixelBuffer ring for zero-allocation, race-free
    /// per-frame export rendering (Metal GPU can finish reading slot N while CPU draws slot N+1).
    final class ParticleBuffer {
        let width: Int
        let height: Int
        private let ring: [CVPixelBuffer]
        private var ringIdx: Int = 0
        private let lock = NSLock()

        init(renderSize: CGSize) {
            // Half resolution (max short side 540px) = 4x fewer pixels, identical to Desktop spin-fx loops
            let short = min(renderSize.width, renderSize.height)
            let ratio = short > 540 ? (540.0 / short) : 1.0
            self.width = max(2, (Int(round(renderSize.width * ratio)) / 2) * 2)
            self.height = max(2, (Int(round(renderSize.height * ratio)) / 2) * 2)

            let attrs: [String: Any] = [
                kCVPixelBufferCGImageCompatibilityKey as String: true,
                kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
                kCVPixelBufferMetalCompatibilityKey as String: true
            ]
            var buffers: [CVPixelBuffer] = []
            for _ in 0..<3 {
                var pb: CVPixelBuffer? = nil
                if CVPixelBufferCreate(kCFAllocatorDefault, width, height, kCVPixelFormatType_32BGRA, attrs as CFDictionary, &pb) == kCVReturnSuccess,
                   let created = pb {
                    buffers.append(created)
                }
            }
            self.ring = buffers
        }

        /// Draws one deterministic frame at `timeSec` into the next CVPixelBuffer ring slot
        /// and returns a CIImage scaled cleanly to `targetSize` on the GPU.
        func renderCIImage(fxId: String, timeSec: Double, look: SpinStudioLook, targetSize: CGSize) -> CIImage? {
            lock.lock()
            defer { lock.unlock() }
            guard !ring.isEmpty else { return nil }
            let pb = ring[ringIdx]
            ringIdx = (ringIdx + 1) % ring.count

            CVPixelBufferLockBaseAddress(pb, [])
            defer { CVPixelBufferUnlockBaseAddress(pb, []) }
            guard let base = CVPixelBufferGetBaseAddress(pb) else { return nil }
            let bpr = CVPixelBufferGetBytesPerRow(pb)
            memset(base, 0, bpr * height)

            let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
            guard let ctx = CGContext(data: base, width: width, height: height, bitsPerComponent: 8, bytesPerRow: bpr, space: SpinFxEngine.rgbSpace, bitmapInfo: bitmapInfo) else {
                return nil
            }
            // Flip to UIKit top-left origin so drawing matches preview & Desktop canvas
            ctx.translateBy(x: 0, y: CGFloat(height))
            ctx.scaleBy(x: 1, y: -1)
            SpinFxEngine.drawParticles(in: ctx, size: CGSize(width: width, height: height), fxId: fxId, timeSec: timeSec, look: look)

            let rawCI = CIImage(cvPixelBuffer: pb)
            let sx = targetSize.width / CGFloat(width)
            let sy = targetSize.height / CGFloat(height)
            if abs(sx - 1.0) > 0.005 || abs(sy - 1.0) > 0.005 {
                return rawCI.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
            }
            return rawCI
        }
    }

    /// Draws deterministic animated particles for any of the 20 particle effects at `timeSec`.
    static func drawParticles(in ctx: CGContext, size: CGSize, fxId: String, timeSec: Double, look: SpinStudioLook) {
        let id = SpinPresetCatalog.normalizeFxId(fxId)
        guard id != "none", particleFxIds.contains(id) else { return }
        let opacity = max(0.0, min(1.0, CGFloat(look.fxOpacity) / 100.0))
        guard opacity > 0.01 else { return }

        let W = size.width
        let H = size.height
        let minDim = min(W, H)
        let speedMult = max(0.2, min(3.0, Double(look.fxSpeed) / 100.0))
        let scaleMult = max(0.4, min(2.5, CGFloat(look.fxScale) / 100.0))
        let wobbleAmt = max(0.0, min(1.0, CGFloat(look.fxWobble) / 100.0))
        let t = timeSec * speedMult
        let movement = look.fxMovement.lowercased()
        let location = look.fxLocation.lowercased()

        ctx.saveGState()
        ctx.setAlpha(opacity)

        // Special-case dual cold-spark corner fountains for authentic wedding look
        if id == "sparkler_fountain" {
            drawSparklerFountains(ctx, W: W, H: H, minDim: minDim, t: t, scaleMult: scaleMult)
            ctx.restoreGState()
            return
        }

        // Particle count tuned by effect type for rich look + fast 30fps export
        let count: Int
        switch id {
        case "gold_dust", "silver_shimmer", "fairy_dust", "galaxy_stars", "snow_blizzard":
            count = 72
        case "bokeh_golden", "balloons_pastel", "ribbon_swirls_gold":
            count = 26
        case "champagne_bubbles", "hearts_floating", "diamond_prism":
            count = 44
        default:
            count = 52
        }

        let isScreenish = ["gold_dust", "silver_shimmer", "fairy_dust", "bokeh_golden", "champagne_bubbles", "galaxy_stars", "diamond_prism"].contains(id)
        if isScreenish {
            ctx.setBlendMode(.screen)
        }

        for i in 0..<count {
            let r1 = hash(i * 17 + 3)
            let r2 = hash(i * 31 + 11)
            let r3 = hash(i * 47 + 23)
            let r4 = hash(i * 61 + 41)
            let r5 = hash(i * 79 + 59)

            // Compute position according to selected trajectory
            var px: CGFloat = r1 * W
            var py: CGFloat = r2 * H
            let pSpeed = 0.22 + Double(r3) * 0.42

            switch movement {
            case "rise":
                let prog = (Double(r2) - t * pSpeed).truncatingRemainder(dividingBy: 1.0)
                let normY = CGFloat(prog < 0 ? prog + 1.0 : prog)
                py = normY * (H * 1.12) - H * 0.06
                px = r1 * W + sin(CGFloat(t * 2.1) + r4 * 6.28) * minDim * 0.04 * (0.3 + wobbleAmt)
            case "vortex":
                let baseAngle = Double(r1) * Double.pi * 2.0
                let radiusFrac = 0.14 + CGFloat(r2) * 0.46
                let ang = CGFloat(baseAngle + t * (0.65 + Double(r3) * 0.6))
                let rx = W * radiusFrac * (1.0 + 0.08 * wobbleAmt * sin(CGFloat(t * 2.2) + r4 * 6.28))
                let ry = H * radiusFrac * 0.85
                px = W * 0.5 + cos(ang) * rx
                py = H * 0.5 + sin(ang) * ry
            case "burst":
                let prog = (Double(r2) + t * pSpeed * 0.9).truncatingRemainder(dividingBy: 1.0)
                let ang = CGFloat(Double(r1) * Double.pi * 2.0)
                let rad = CGFloat(prog) * max(W, H) * 0.65
                px = W * 0.5 + cos(ang) * rad
                py = H * 0.5 + sin(ang) * rad
            case "beat_pulse":
                let pulse = 1.0 + 0.14 * abs(sin(CGFloat(t * 4.4)))
                let dx = (r1 - 0.5) * W * pulse
                let dy = (r2 - 0.5) * H * pulse
                px = W * 0.5 + dx + sin(CGFloat(t * 1.8) + r4 * 6.28) * minDim * 0.025 * wobbleAmt
                py = H * 0.5 + dy + cos(CGFloat(t * 1.6) + r5 * 6.28) * minDim * 0.025 * wobbleAmt
            case "drift":
                let prog = (Double(r1) + t * pSpeed * 0.55).truncatingRemainder(dividingBy: 1.0)
                px = CGFloat(prog) * (W * 1.12) - W * 0.06
                py = r2 * H + sin(CGFloat(t * 1.9) + r4 * 6.28) * minDim * 0.05 * (0.3 + wobbleAmt)
            default: // "fall" or "none"
                let prog = (Double(r2) + t * pSpeed).truncatingRemainder(dividingBy: 1.0)
                py = CGFloat(prog) * (H * 1.12) - H * 0.06
                px = r1 * W + sin(CGFloat(t * 2.2) + r4 * 6.28) * minDim * 0.05 * (0.3 + wobbleAmt)
            }

            // Respect Location filter
            if location == "top" && py > H * 0.52 { continue }
            if location == "bottom" && py < H * 0.48 { continue }
            if location == "edges" && px > W * 0.20 && px < W * 0.80 && py > H * 0.20 && py < H * 0.80 { continue }
            if location == "center" && (px < W * 0.20 || px > W * 0.80 || py < H * 0.20 || py > H * 0.80) { continue }

            let sz = minDim * (0.012 + r4 * 0.024) * scaleMult
            let rot = CGFloat(t * (1.2 + Double(r5) * 2.4)) + r3 * 6.28
            let twinkle = 0.55 + 0.45 * sin(CGFloat(t * (3.0 + Double(r3) * 4.0)) + r1 * 12.0)

            switch id {
            case "confetti_multi":
                let palette = ["#FF4D8D", "#FFE14D", "#00F0FF", "#7CFF6B", "#FF7A00", "#B967FF", "#FFFFFF"]
                drawConfettiPiece(ctx, x: px, y: py, w: sz * 1.15, h: sz * 0.55, rot: rot, flip: cos(rot * 1.7), hex: palette[i % palette.count])
            case "confetti_gold":
                let palette = ["#FFF2A8", "#D4AF37", "#F7D774", "#C5A059", "#FFFFFF"]
                drawConfettiPiece(ctx, x: px, y: py, w: sz * 1.1, h: sz * 0.6, rot: rot, flip: cos(rot * 1.5), hex: palette[i % palette.count])
            case "streamers_party":
                let palette = ["#FF4D8D", "#FFE14D", "#00F0FF", "#7CFF6B", "#FF7A00"]
                drawStreamer(ctx, x: px, y: py, len: sz * 2.6, rot: rot * 0.5, phase: CGFloat(t * 4.0) + r4 * 6.0, hex: palette[i % palette.count])
            case "rose_petals_red":
                let palette = ["#D81B60", "#B71C1C", "#E53935", "#C62828", "#F06292"]
                drawPetal(ctx, x: px, y: py, sz: sz * 1.1, rot: rot * 0.6, hex: palette[i % palette.count], alpha: 0.9)
            case "petals_white_drift":
                let palette = ["#FFFFFF", "#FFF5F7", "#FFEAF0", "#F8E8EE"]
                drawPetal(ctx, x: px, y: py, sz: sz * 1.05, rot: rot * 0.55, hex: palette[i % palette.count], alpha: 0.88)
            case "autumn_leaves":
                let palette = ["#D84315", "#EF6C00", "#F9A825", "#B71C1C", "#E65100"]
                drawPetal(ctx, x: px, y: py, sz: sz * 1.25, rot: rot * 0.65, hex: palette[i % palette.count], alpha: 0.92)
            case "hearts_floating":
                let palette = ["#FF4D8D", "#FF85A2", "#E91E63", "#FFB3C7", "#FF1744"]
                drawHeart(ctx, x: px, y: py, sz: sz * 1.1, rot: sin(rot) * 0.25, hex: palette[i % palette.count], alpha: 0.82)
            case "balloons_pastel":
                let palette = ["#FFB3C7", "#A8D4F0", "#FFE9A8", "#C8F2D1", "#E0C3FC"]
                drawBalloon(ctx, x: px, y: py, sz: sz * 2.2, hex: palette[i % palette.count])
            case "champagne_bubbles":
                drawBubble(ctx, x: px, y: py, r: sz * 0.68, hex: i % 3 == 0 ? "#FFF2A8" : "#FFFFFF", alpha: 0.58 * twinkle)
            case "bokeh_golden":
                drawBokeh(ctx, x: px, y: py, r: sz * 2.5, hex: i % 2 == 0 ? "#FFD97D" : "#FFF2C2", alpha: 0.32 * twinkle)
            case "gold_dust", "fairy_dust":
                drawSparkleDot(ctx, x: px, y: py, r: sz * 0.52, hex: i % 3 == 0 ? "#FFFFFF" : "#FFF2A8", glowHex: "#D4AF37", alpha: twinkle, star: i % 4 == 0)
            case "silver_shimmer":
                drawSparkleDot(ctx, x: px, y: py, r: sz * 0.48, hex: "#FFFFFF", glowHex: "#B8D4F5", alpha: twinkle, star: i % 3 == 0)
            case "galaxy_stars":
                let palette = ["#FFFFFF", "#C6D8FF", "#FFE4B5", "#D7B8FF"]
                drawSparkleDot(ctx, x: px, y: py, r: sz * 0.56, hex: palette[i % palette.count], glowHex: "#8EA8FF", alpha: twinkle, star: i % 3 == 0)
            case "snow_blizzard":
                drawSoftDisc(ctx, x: px, y: py, r: sz * 0.52, hex: "#FFFFFF", alpha: 0.45 + 0.45 * r3)
            case "ribbon_swirls_gold":
                drawStreamer(ctx, x: px, y: py, len: sz * 3.4, rot: rot * 0.4, phase: CGFloat(t * 3.0) + r2 * 6.0, hex: i % 2 == 0 ? "#FFF2A8" : "#D4AF37")
            case "cash_rain":
                drawCashBill(ctx, x: px, y: py, w: sz * 2.1, h: sz * 1.0, rot: rot * 0.7)
            case "halloween_bats":
                drawBat(ctx, x: px, y: py, sz: sz * 1.3, flap: sin(CGFloat(t * 9.0) + r1 * 12.0))
            case "diamond_prism":
                drawDiamond(ctx, x: px, y: py, sz: sz * 0.9, rot: rot * 0.45, alpha: 0.75 * twinkle)
            default:
                drawSparkleDot(ctx, x: px, y: py, r: sz * 0.45, hex: "#FFF2A8", glowHex: "#D4AF37", alpha: twinkle, star: true)
            }
        }
        ctx.restoreGState()
    }

    // MARK: - Procedural Particle Primitives

    private static func drawSparklerFountains(_ ctx: CGContext, W: CGFloat, H: CGFloat, minDim: CGFloat, t: Double, scaleMult: CGFloat) {
        ctx.saveGState()
        ctx.setBlendMode(.screen)
        let emitters: [(CGFloat, CGFloat)] = [(W * 0.14, H * 0.97), (W * 0.86, H * 0.97)]
        let sparksPerSide = 42
        for (eIdx, em) in emitters.enumerated() {
            // Base warm glow
            let gr = minDim * 0.14 * scaleMult
            let cols = [UIColor(spinHex: "#FFFFFF", alpha: 0.75).cgColor, UIColor(spinHex: "#FFD26B", alpha: 0.35).cgColor, UIColor.clear.cgColor] as CFArray
            if let g = CGGradient(colorsSpace: rgbSpace, colors: cols, locations: [0, 0.4, 1]) {
                ctx.drawRadialGradient(g, startCenter: CGPoint(x: em.0, y: em.1), startRadius: 1, endCenter: CGPoint(x: em.0, y: em.1), endRadius: gr, options: [])
            }
            for s in 0..<sparksPerSide {
                let seed = eIdx * 500 + s * 29 + 7
                let life = 0.65 + Double(hash(seed)) * 0.85
                let age = (t + Double(hash(seed + 1)) * life).truncatingRemainder(dividingBy: life)
                let p = CGFloat(age / life)
                let spread = (hash(seed + 2) - 0.5) * 0.62 + (eIdx == 0 ? 0.12 : -0.12)
                let speed = (0.36 + hash(seed + 3) * 0.38) * H
                let vx = sin(spread) * speed * 0.45
                let vy = -cos(spread) * speed
                let gravity = H * 0.52
                let ageC = CGFloat(age)
                let x = em.0 + vx * ageC
                let y = em.1 + vy * ageC + 0.5 * gravity * ageC * ageC
                let prevAge = max(0, ageC - 0.045)
                let px = em.0 + vx * prevAge
                let py = em.1 + vy * prevAge + 0.5 * gravity * prevAge * prevAge
                let alpha = max(0, 1.0 - p) * (0.75 + 0.25 * sin(CGFloat(t * 24) + CGFloat(s)))
                ctx.setStrokeColor(UIColor(spinHex: s % 3 == 0 ? "#FFFFFF" : "#FFE082", alpha: alpha).cgColor)
                ctx.setLineWidth(max(1.4, minDim * 0.004 * scaleMult * (1.0 - p * 0.5)))
                ctx.setLineCap(.round)
                ctx.beginPath()
                ctx.move(to: CGPoint(x: px, y: py))
                ctx.addLine(to: CGPoint(x: x, y: y))
                ctx.strokePath()
            }
        }
        ctx.restoreGState()
    }

    private static func drawConfettiPiece(_ ctx: CGContext, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, rot: CGFloat, flip: CGFloat, hex: String) {
        ctx.saveGState()
        ctx.translateBy(x: x, y: y)
        ctx.rotate(by: rot)
        ctx.scaleBy(x: 1.0, y: max(0.22, abs(flip)))
        ctx.setFillColor(UIColor(spinHex: hex, alpha: 0.92).cgColor)
        ctx.fill(CGRect(x: -w * 0.5, y: -h * 0.5, width: w, height: h))
        ctx.restoreGState()
    }

    private static func drawStreamer(_ ctx: CGContext, x: CGFloat, y: CGFloat, len: CGFloat, rot: CGFloat, phase: CGFloat, hex: String) {
        ctx.saveGState()
        ctx.translateBy(x: x, y: y)
        ctx.rotate(by: rot)
        ctx.setStrokeColor(UIColor(spinHex: hex, alpha: 0.9).cgColor)
        ctx.setLineWidth(max(2.0, len * 0.09))
        ctx.setLineCap(.round)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: 0, y: -len * 0.5))
        ctx.addCurve(to: CGPoint(x: 0, y: len * 0.5),
                     control1: CGPoint(x: sin(phase) * len * 0.35, y: -len * 0.15),
                     control2: CGPoint(x: -sin(phase) * len * 0.35, y: len * 0.15))
        ctx.strokePath()
        ctx.restoreGState()
    }

    private static func drawPetal(_ ctx: CGContext, x: CGFloat, y: CGFloat, sz: CGFloat, rot: CGFloat, hex: String, alpha: CGFloat) {
        ctx.saveGState()
        ctx.translateBy(x: x, y: y)
        ctx.rotate(by: rot)
        ctx.setFillColor(UIColor(spinHex: hex, alpha: alpha).cgColor)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: 0, y: -sz * 0.65))
        ctx.addQuadCurve(to: CGPoint(x: 0, y: sz * 0.65), control: CGPoint(x: sz * 0.62, y: 0))
        ctx.addQuadCurve(to: CGPoint(x: 0, y: -sz * 0.65), control: CGPoint(x: -sz * 0.52, y: sz * 0.1))
        ctx.fillPath()
        ctx.restoreGState()
    }

    private static func drawHeart(_ ctx: CGContext, x: CGFloat, y: CGFloat, sz: CGFloat, rot: CGFloat, hex: String, alpha: CGFloat) {
        ctx.saveGState()
        ctx.translateBy(x: x, y: y)
        ctx.rotate(by: rot)
        let s = sz * 0.55
        ctx.setFillColor(UIColor(spinHex: hex, alpha: alpha).cgColor)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: 0, y: s * 0.85))
        ctx.addCurve(to: CGPoint(x: -s, y: -s * 0.2), control1: CGPoint(x: -s * 0.9, y: s * 0.35), control2: CGPoint(x: -s, y: s * 0.1))
        ctx.addArc(center: CGPoint(x: -s * 0.5, y: -s * 0.2), radius: s * 0.5, startAngle: .pi, endAngle: 0, clockwise: false)
        ctx.addArc(center: CGPoint(x: s * 0.5, y: -s * 0.2), radius: s * 0.5, startAngle: .pi, endAngle: 0, clockwise: false)
        ctx.addCurve(to: CGPoint(x: 0, y: s * 0.85), control1: CGPoint(x: s, y: s * 0.1), control2: CGPoint(x: s * 0.9, y: s * 0.35))
        ctx.fillPath()
        ctx.restoreGState()
    }

    private static func drawBalloon(_ ctx: CGContext, x: CGFloat, y: CGFloat, sz: CGFloat, hex: String) {
        ctx.saveGState()
        ctx.translateBy(x: x, y: y)
        let rx = sz * 0.42
        let ry = sz * 0.52
        ctx.setFillColor(UIColor(spinHex: hex, alpha: 0.78).cgColor)
        ctx.fillEllipse(in: CGRect(x: -rx, y: -ry, width: rx * 2, height: ry * 2))
        // Highlight
        ctx.setFillColor(UIColor(white: 1, alpha: 0.42).cgColor)
        ctx.fillEllipse(in: CGRect(x: -rx * 0.55, y: -ry * 0.62, width: rx * 0.45, height: ry * 0.38))
        // String
        ctx.setStrokeColor(UIColor(white: 1, alpha: 0.55).cgColor)
        ctx.setLineWidth(1.2)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: 0, y: ry))
        ctx.addQuadCurve(to: CGPoint(x: rx * 0.25, y: ry + sz * 0.75), control: CGPoint(x: -rx * 0.25, y: ry + sz * 0.35))
        ctx.strokePath()
        ctx.restoreGState()
    }

    private static func drawBubble(_ ctx: CGContext, x: CGFloat, y: CGFloat, r: CGFloat, hex: String, alpha: CGFloat) {
        ctx.saveGState()
        ctx.setStrokeColor(UIColor(spinHex: hex, alpha: alpha).cgColor)
        ctx.setFillColor(UIColor(spinHex: hex, alpha: alpha * 0.22).cgColor)
        ctx.setLineWidth(max(1.2, r * 0.14))
        let rect = CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)
        ctx.fillEllipse(in: rect)
        ctx.strokeEllipse(in: rect)
        ctx.setFillColor(UIColor(white: 1, alpha: alpha * 0.9).cgColor)
        ctx.fillEllipse(in: CGRect(x: x - r * 0.45, y: y - r * 0.45, width: r * 0.35, height: r * 0.35))
        ctx.restoreGState()
    }

    private static func drawBokeh(_ ctx: CGContext, x: CGFloat, y: CGFloat, r: CGFloat, hex: String, alpha: CGFloat) {
        let cols = [UIColor(spinHex: hex, alpha: alpha * 0.85).cgColor, UIColor(spinHex: hex, alpha: alpha * 0.28).cgColor, UIColor.clear.cgColor] as CFArray
        if let g = CGGradient(colorsSpace: rgbSpace, colors: cols, locations: [0, 0.72, 1]) {
            ctx.drawRadialGradient(g, startCenter: CGPoint(x: x, y: y), startRadius: 0, endCenter: CGPoint(x: x, y: y), endRadius: r, options: [])
        }
    }

    private static func drawSoftDisc(_ ctx: CGContext, x: CGFloat, y: CGFloat, r: CGFloat, hex: String, alpha: CGFloat) {
        let cols = [UIColor(spinHex: hex, alpha: alpha).cgColor, UIColor(spinHex: hex, alpha: 0).cgColor] as CFArray
        if let g = CGGradient(colorsSpace: rgbSpace, colors: cols, locations: [0, 1]) {
            ctx.drawRadialGradient(g, startCenter: CGPoint(x: x, y: y), startRadius: 0, endCenter: CGPoint(x: x, y: y), endRadius: r, options: [])
        }
    }

    private static func drawSparkleDot(_ ctx: CGContext, x: CGFloat, y: CGFloat, r: CGFloat, hex: String, glowHex: String, alpha: CGFloat, star: Bool) {
        drawSoftDisc(ctx, x: x, y: y, r: r * 2.2, hex: glowHex, alpha: alpha * 0.5)
        ctx.setFillColor(UIColor(spinHex: hex, alpha: alpha).cgColor)
        ctx.fillEllipse(in: CGRect(x: x - r * 0.55, y: y - r * 0.55, width: r * 1.1, height: r * 1.1))
        if star {
            ctx.setStrokeColor(UIColor(spinHex: hex, alpha: alpha * 0.85).cgColor)
            ctx.setLineWidth(max(1.0, r * 0.22))
            ctx.beginPath()
            ctx.move(to: CGPoint(x: x - r * 1.8, y: y))
            ctx.addLine(to: CGPoint(x: x + r * 1.8, y: y))
            ctx.move(to: CGPoint(x: x, y: y - r * 1.8))
            ctx.addLine(to: CGPoint(x: x, y: y + r * 1.8))
            ctx.strokePath()
        }
    }

    private static func drawCashBill(_ ctx: CGContext, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, rot: CGFloat) {
        ctx.saveGState()
        ctx.translateBy(x: x, y: y)
        ctx.rotate(by: rot)
        let r = CGRect(x: -w * 0.5, y: -h * 0.5, width: w, height: h)
        ctx.setFillColor(UIColor(spinHex: "#4CAF50", alpha: 0.92).cgColor)
        ctx.fill(r)
        ctx.setStrokeColor(UIColor(spinHex: "#1B5E20", alpha: 0.95).cgColor)
        ctx.setLineWidth(max(1.2, h * 0.1))
        ctx.stroke(r.insetBy(dx: w * 0.07, dy: h * 0.12))
        ctx.setFillColor(UIColor(spinHex: "#E8F5E9", alpha: 0.85).cgColor)
        ctx.fillEllipse(in: CGRect(x: -h * 0.28, y: -h * 0.28, width: h * 0.56, height: h * 0.56))
        ctx.restoreGState()
    }

    private static func drawBat(_ ctx: CGContext, x: CGFloat, y: CGFloat, sz: CGFloat, flap: CGFloat) {
        ctx.saveGState()
        ctx.translateBy(x: x, y: y)
        let wy = flap * sz * 0.28
        ctx.setFillColor(UIColor(spinHex: "#140D1E", alpha: 0.9).cgColor)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: 0, y: -sz * 0.15))
        ctx.addQuadCurve(to: CGPoint(x: -sz, y: wy), control: CGPoint(x: -sz * 0.5, y: -sz * 0.5 + wy))
        ctx.addQuadCurve(to: CGPoint(x: -sz * 0.35, y: sz * 0.25), control: CGPoint(x: -sz * 0.6, y: sz * 0.2))
        ctx.addLine(to: CGPoint(x: 0, y: sz * 0.35))
        ctx.addLine(to: CGPoint(x: sz * 0.35, y: sz * 0.25))
        ctx.addQuadCurve(to: CGPoint(x: sz, y: wy), control: CGPoint(x: sz * 0.6, y: sz * 0.2))
        ctx.addQuadCurve(to: CGPoint(x: 0, y: -sz * 0.15), control: CGPoint(x: sz * 0.5, y: -sz * 0.5 + wy))
        ctx.fillPath()
        ctx.restoreGState()
    }

    private static func drawDiamond(_ ctx: CGContext, x: CGFloat, y: CGFloat, sz: CGFloat, rot: CGFloat, alpha: CGFloat) {
        ctx.saveGState()
        ctx.translateBy(x: x, y: y)
        ctx.rotate(by: rot)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: 0, y: -sz))
        ctx.addLine(to: CGPoint(x: sz * 0.72, y: 0))
        ctx.addLine(to: CGPoint(x: 0, y: sz))
        ctx.addLine(to: CGPoint(x: -sz * 0.72, y: 0))
        ctx.closePath()
        ctx.setFillColor(UIColor(spinHex: "#E0F7FA", alpha: alpha * 0.65).cgColor)
        ctx.setStrokeColor(UIColor(white: 1, alpha: alpha).cgColor)
        ctx.setLineWidth(1.3)
        ctx.drawPath(using: .fillStroke)
        ctx.restoreGState()
    }

    // MARK: - Layer B: Sequential Hardware Reader for Bundled H.264 Optical Loops

    final class OpticalLoopReader {
        private let asset: AVURLAsset
        private let track: AVAssetTrack
        private let loopDuration: Double
        private var reader: AVAssetReader?
        private var output: AVAssetReaderTrackOutput?
        private var lastImage: CIImage?
        private var lastLoopTime: Double = -1.0
        private let lock = NSLock()

        init?(url: URL) {
            let asset = AVURLAsset(url: url)
            guard let track = asset.tracks(withMediaType: .video).first else { return nil }
            let dur = CMTimeGetSeconds(asset.duration)
            guard dur.isFinite && dur > 0.1 else { return nil }
            self.asset = asset
            self.track = track
            self.loopDuration = dur
            restartReader()
        }

        private func restartReader() {
            reader?.cancelReading()
            reader = nil
            output = nil
            guard let r = try? AVAssetReader(asset: asset) else { return }
            let out = AVAssetReaderTrackOutput(track: track, outputSettings: [
                kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA)
            ])
            out.alwaysCopiesSampleData = false
            if r.canAdd(out) {
                r.add(out)
                if r.startReading() {
                    reader = r
                    output = out
                }
            }
        }

        func frame(atCompositionSec sec: Double, speedMult: Double, targetSize: CGSize) -> CIImage? {
            lock.lock()
            defer { lock.unlock() }
            let t = (sec * max(0.2, min(3.0, speedMult))).truncatingRemainder(dividingBy: loopDuration)
            let loopT = t < 0 ? t + loopDuration : t

            if loopT < lastLoopTime - 0.05 || reader == nil || reader?.status != .reading {
                restartReader()
                lastLoopTime = -1.0
            }

            autoreleasepool {
                while let out = output, let sample = out.copyNextSampleBuffer() {
                    let pts = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sample))
                    if let pb = CMSampleBufferGetImageBuffer(sample) {
                        lastImage = CIImage(cvPixelBuffer: pb)
                        lastLoopTime = pts
                    }
                    if pts >= loopT - 0.015 { break }
                }
            }

            guard let img = lastImage else { return nil }
            let ext = img.extent
            guard ext.width > 0 && ext.height > 0 else { return nil }
            let sx = targetSize.width / ext.width
            let sy = targetSize.height / ext.height
            let scale = max(sx, sy)
            let tx = (targetSize.width - ext.width * scale) * 0.5 - ext.origin.x * scale
            let ty = (targetSize.height - ext.height * scale) * 0.5 - ext.origin.y * scale
            return img.transformed(by: CGAffineTransform(a: scale, b: 0, c: 0, d: scale, tx: tx, ty: ty))
                .cropped(to: CGRect(origin: .zero, size: targetSize))
        }

        func close() {
            lock.lock()
            reader?.cancelReading()
            reader = nil
            output = nil
            lastImage = nil
            lock.unlock()
        }
    }
}

/// Lightweight live animated-particle overlay view for the 360 camera viewfinder.
/// Uses a weak CADisplayLink proxy (zero retain cycles), caps at 24 fps, and auto-pauses
/// whenever detached, hidden, recording, rendering, or thermally throttled.
final class SpinLiveFxPreviewView: UIView {
    private final class WeakLinkProxy: NSObject {
        weak var target: SpinLiveFxPreviewView?
        init(target: SpinLiveFxPreviewView) { self.target = target }
        @objc func tick() {
            if let t = target { t.onTick() }
        }
    }

    private var displayLink: CADisplayLink?
    private var startTime: CFTimeInterval = CACurrentMediaTime()
    private var currentLook: SpinStudioLook = SpinStudioLook()
    private var isPausedForPerf = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        isOpaque = false
        isUserInteractionEnabled = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil {
            stopLink()
        } else {
            update(look: currentLook, pausedForPerf: isPausedForPerf)
        }
    }

    func update(look: SpinStudioLook, pausedForPerf: Bool) {
        currentLook = look
        isPausedForPerf = pausedForPerf
        let shouldRun = window != nil && !isHidden && !pausedForPerf && SpinFxEngine.isParticleFx(look.fx) && look.fxOpacity > 0
        if shouldRun {
            startLink()
        } else {
            stopLink()
            setNeedsDisplay()
        }
    }

    func stopLink() {
        displayLink?.invalidate()
        displayLink = nil
    }

    private func startLink() {
        guard displayLink == nil else { return }
        startTime = CACurrentMediaTime()
        let proxy = WeakLinkProxy(target: self)
        let dl = CADisplayLink(target: proxy, selector: #selector(WeakLinkProxy.tick))
        if #available(iOS 15.0, *) {
            dl.preferredFrameRateRange = CAFrameRateRange(minimum: 15, maximum: 24, preferred: 24)
        } else {
            dl.preferredFramesPerSecond = 24
        }
        dl.add(to: .main, forMode: .common)
        displayLink = dl
    }

    private func onTick() {
        guard window != nil, !isHidden, !isPausedForPerf else { stopLink(); return }
        setNeedsDisplay()
    }

    override func draw(_ rect: CGRect) {
        guard !isHidden, !isPausedForPerf, SpinFxEngine.isParticleFx(currentLook.fx), currentLook.fxOpacity > 0,
              let ctx = UIGraphicsGetCurrentContext() else { return }
        let elapsed = CACurrentMediaTime() - startTime
        SpinFxEngine.drawParticles(in: ctx, size: bounds.size, fxId: currentLook.fx, timeSec: elapsed, look: currentLook)
    }

    deinit {
        stopLink()
    }
}
