import UIKit
import CoreGraphics

/// Renders the 4 built-in 360 designer frames (`floral_gold`, `gilded_art_deco`, `neon_cyberpunk`,
/// `classic_box`), custom uploaded PNG overlays, and full styled multi-line event text matching
/// Desktop 360 Studio (`booth.src.html`) pixel-for-pixel.
///
/// Includes an internal LRU cache so static frames and text are pre-baked ONCE and reused across
/// both the live viewfinder preview and Metal video export.
final class SpinFrameRenderer {

    private static let cacheLock = NSLock()
    private static var cachedFrameSig: String = ""
    private static var cachedFrameImg: UIImage? = nil
    private static var cachedTextSig: String = ""
    private static var cachedTextImg: UIImage? = nil

    static func clearCache() {
        cacheLock.lock()
        cachedFrameSig = ""
        cachedFrameImg = nil
        cachedTextSig = ""
        cachedTextImg = nil
        cacheLock.unlock()
    }

    /// Renders only the Frame layer (designer frame or custom PNG) into a transparent image.
    static func renderFrameImage(
        size: CGSize,
        look: SpinStudioLook,
        customOverlay: UIImage?,
        customOverlayKey: String = ""
    ) -> UIImage? {
        guard look.overlay else { return nil }
        let style = look.frameStyle
        if style == "none" { return nil }
        if style == "custom" && customOverlay == nil { return nil }

        let sig = "\(Int(size.width))x\(Int(size.height))|\(look.frameCacheSignature(customOverlayId: customOverlayKey))"
        cacheLock.lock()
        if sig == cachedFrameSig, let hit = cachedFrameImg {
            cacheLock.unlock()
            return hit
        }
        cacheLock.unlock()

        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1.0
        fmt.opaque = false
        let renderer = UIGraphicsImageRenderer(size: size, format: fmt)
        let img = renderer.image { rendererCtx in
            let ctx = rendererCtx.cgContext
            drawFrame(in: ctx, size: size, look: look, customOverlay: customOverlay)
        }

        cacheLock.lock()
        cachedFrameSig = sig
        cachedFrameImg = img
        cacheLock.unlock()
        return img
    }

    /// Renders only the Styled Text layer (Line 1 + Line 2) so video export can apply fade timing independently.
    static func renderTextImage(size: CGSize, look: SpinStudioLook) -> UIImage? {
        let t1 = look.text1.trimmingCharacters(in: .whitespacesAndNewlines)
        let t2 = look.text2.trimmingCharacters(in: .whitespacesAndNewlines)
        guard look.textOn && (!t1.isEmpty || !t2.isEmpty) else { return nil }

        let sig = "\(Int(size.width))x\(Int(size.height))|\(look.textCacheSignature())"
        cacheLock.lock()
        if sig == cachedTextSig, let hit = cachedTextImg {
            cacheLock.unlock()
            return hit
        }
        cacheLock.unlock()

        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1.0
        fmt.opaque = false
        let renderer = UIGraphicsImageRenderer(size: size, format: fmt)
        let img = renderer.image { rendererCtx in
            drawStyledText(in: rendererCtx.cgContext, size: size, look: look)
        }

        cacheLock.lock()
        cachedTextSig = sig
        cachedTextImg = img
        cacheLock.unlock()
        return img
    }

    /// Combined lightweight static preview image (Frame + Text) for live camera viewfinder.
    static func renderCombinedPreview(
        size: CGSize,
        look: SpinStudioLook,
        customOverlay: UIImage?,
        customOverlayKey: String = ""
    ) -> UIImage? {
        let frameImg = renderFrameImage(size: size, look: look, customOverlay: customOverlay, customOverlayKey: customOverlayKey)
        let textImg = renderTextImage(size: size, look: look)
        if frameImg == nil && textImg == nil { return nil }
        if frameImg != nil && textImg == nil { return frameImg }
        if frameImg == nil && textImg != nil { return textImg }

        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1.0
        fmt.opaque = false
        return UIGraphicsImageRenderer(size: size, format: fmt).image { _ in
            let rect = CGRect(origin: .zero, size: size)
            frameImg?.draw(in: rect)
            textImg?.draw(in: rect)
        }
    }

    /// Renders a crisp mini thumbnail card for the preset gallery (mirrors Desktop `spinPaintTile`).
    static func renderPresetTile(size: CGSize = CGSize(width: 108, height: 192), preset: SpinBuiltinPreset, sampleTitle: String) -> UIImage {
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1.0
        fmt.opaque = true
        return UIGraphicsImageRenderer(size: size, format: fmt).image { rendererCtx in
            let ctx = rendererCtx.cgContext
            let c1 = UIColor(spinHex: preset.sw.first ?? "#3a3440").cgColor
            let c2 = UIColor(spinHex: preset.sw.last ?? "#8a7f70").cgColor
            if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [c1, c2] as CFArray, locations: [0, 1]) {
                ctx.drawLinearGradient(grad, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
            }
            var look = preset.applied(onto: SpinStudioLook())
            look.text1 = sampleTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Name" : sampleTitle
            look.text2 = ""
            look.textOn = true
            drawFrame(in: ctx, size: size, look: look, customOverlay: nil)
            drawStyledText(in: ctx, size: size, look: look)
        }
    }

    // MARK: - Core Frame Dispatcher

    static func drawFrame(in ctx: CGContext, size: CGSize, look: SpinStudioLook, customOverlay: UIImage?) {
        guard look.overlay else { return }
        let W = size.width
        let H = size.height
        switch look.frameStyle {
        case "custom":
            if let ov = customOverlay {
                ov.draw(in: CGRect(origin: .zero, size: size))
            }
        case "floral_gold":
            drawWeddingFloralFrame(ctx, W: W, H: H)
        case "gilded_art_deco":
            drawArtDecoGalaFrame(ctx, W: W, H: H)
        case "neon_cyberpunk":
            drawNeonCyberpunkFrame(ctx, W: W, H: H)
        case "classic_box":
            drawClassicBoxFrame(ctx, W: W, H: H, look: look)
        default:
            break
        }
    }

    // MARK: - 1. Wedding Floral & Gold

    private static func drawWeddingFloralFrame(_ ctx: CGContext, W: CGFloat, H: CGFloat) {
        let minDim = min(W, H)
        let margin = round(minDim * 0.038)
        let gap = round(minDim * 0.016)
        let outerRect = CGRect(x: margin, y: margin, width: W - margin * 2, height: H - margin * 2)
        let innerRect = CGRect(x: margin + gap, y: margin + gap, width: W - (margin + gap) * 2, height: H - (margin + gap) * 2)

        ctx.saveGState()

        // Outer metallic gold border
        let outerWidth = max(2.0, round(minDim * 0.0025))
        drawGradientStrokedRect(
            ctx,
            rect: outerRect,
            lineWidth: outerWidth,
            colors: ["#C5A059", "#FFF2A8", "#D4AF37", "#996515", "#FFF2A8", "#C5A059"],
            locations: [0.0, 0.2, 0.4, 0.65, 0.85, 1.0],
            start: CGPoint(x: 0, y: 0),
            end: CGPoint(x: W, y: 0),
            shadowColor: UIColor(red: 212/255, green: 175/255, blue: 55/255, alpha: 0.45),
            shadowBlur: round(minDim * 0.008)
        )

        // Inner metallic gold border
        let innerWidth = max(3.0, round(minDim * 0.0038))
        drawGradientStrokedRect(
            ctx,
            rect: innerRect,
            lineWidth: innerWidth,
            colors: ["#D4AF37", "#FFF2A8", "#996515", "#FFF2A8", "#D4AF37"],
            locations: [0.0, 0.25, 0.5, 0.75, 1.0],
            start: CGPoint(x: 0, y: 0),
            end: CGPoint(x: 0, y: H),
            shadowColor: UIColor(red: 212/255, green: 175/255, blue: 55/255, alpha: 0.45),
            shadowBlur: round(minDim * 0.008)
        )

        // Corner diamonds
        let ds = max(4.0, round(gap * 0.55))
        let corners: [CGPoint] = [
            CGPoint(x: innerRect.minX, y: innerRect.minY),
            CGPoint(x: innerRect.maxX, y: innerRect.minY),
            CGPoint(x: innerRect.minX, y: innerRect.maxY),
            CGPoint(x: innerRect.maxX, y: innerRect.maxY)
        ]
        for pt in corners {
            ctx.saveGState()
            ctx.translateBy(x: pt.x, y: pt.y)
            ctx.beginPath()
            ctx.move(to: CGPoint(x: 0, y: -ds))
            ctx.addLine(to: CGPoint(x: ds, y: 0))
            ctx.addLine(to: CGPoint(x: 0, y: ds))
            ctx.addLine(to: CGPoint(x: -ds, y: 0))
            ctx.closePath()
            ctx.setFillColor(UIColor(spinHex: "#FFF2A8").cgColor)
            ctx.setStrokeColor(UIColor(spinHex: "#996515").cgColor)
            ctx.setLineWidth(1.5)
            ctx.drawPath(using: .fillStroke)
            ctx.restoreGState()
        }

        // Botanical clusters (top-right, bottom-left, top-left, bottom-right)
        let trX = W - margin, trY = margin
        drawEucalyptusSprig(ctx, minDim: minDim, startX: trX - minDim * 0.04, startY: trY + minDim * 0.02, dirX: -1, dirY: 0.2, length: minDim * 0.32, leafScale: minDim * 0.038)
        drawEucalyptusSprig(ctx, minDim: minDim, startX: trX - minDim * 0.02, startY: trY + minDim * 0.04, dirX: -0.2, dirY: 1, length: minDim * 0.32, leafScale: minDim * 0.038)
        drawEucalyptusSprig(ctx, minDim: minDim, startX: trX - minDim * 0.06, startY: trY + minDim * 0.06, dirX: -0.7, dirY: 0.7, length: minDim * 0.22, leafScale: minDim * 0.032)
        drawGoldenBerries(ctx, minDim: minDim, bx: trX - minDim * 0.08, by: trY + minDim * 0.03, ang: -.pi * 0.95, length: minDim * 0.18)
        drawGoldenBerries(ctx, minDim: minDim, bx: trX - minDim * 0.03, by: trY + minDim * 0.08, ang: .pi * 0.45, length: minDim * 0.18)
        drawWatercolorRose(ctx, cx: trX - minDim * 0.05, cy: trY + minDim * 0.06, radius: minDim * 0.088, isPeach: true)
        drawWatercolorRose(ctx, cx: trX - minDim * 0.14, cy: trY + minDim * 0.03, radius: minDim * 0.068, isPeach: false)
        drawWatercolorRose(ctx, cx: trX - minDim * 0.03, cy: trY + minDim * 0.14, radius: minDim * 0.052, isPeach: true)

        let blX = margin, blY = H - margin
        drawEucalyptusSprig(ctx, minDim: minDim, startX: blX + minDim * 0.04, startY: blY - minDim * 0.02, dirX: 1, dirY: -0.2, length: minDim * 0.30, leafScale: minDim * 0.036)
        drawEucalyptusSprig(ctx, minDim: minDim, startX: blX + minDim * 0.02, startY: blY - minDim * 0.04, dirX: 0.2, dirY: -1, length: minDim * 0.30, leafScale: minDim * 0.036)
        drawGoldenBerries(ctx, minDim: minDim, bx: blX + minDim * 0.08, by: blY - minDim * 0.03, ang: -0.15, length: minDim * 0.18)
        drawGoldenBerries(ctx, minDim: minDim, bx: blX + minDim * 0.03, by: blY - minDim * 0.08, ang: -.pi * 0.55, length: minDim * 0.18)
        drawWatercolorRose(ctx, cx: blX + minDim * 0.06, cy: blY - minDim * 0.06, radius: minDim * 0.082, isPeach: false)
        drawWatercolorRose(ctx, cx: blX + minDim * 0.14, cy: blY - minDim * 0.03, radius: minDim * 0.065, isPeach: true)
        drawWatercolorRose(ctx, cx: blX + minDim * 0.03, cy: blY - minDim * 0.14, radius: minDim * 0.048, isPeach: false)

        let tlX = margin, tlY = margin
        drawEucalyptusSprig(ctx, minDim: minDim, startX: tlX + minDim * 0.02, startY: tlY + minDim * 0.02, dirX: 0.8, dirY: 0.6, length: minDim * 0.22, leafScale: minDim * 0.032)
        drawWatercolorRose(ctx, cx: tlX + minDim * 0.05, cy: tlY + minDim * 0.05, radius: minDim * 0.052, isPeach: false)

        let brX = W - margin, brY = H - margin
        drawEucalyptusSprig(ctx, minDim: minDim, startX: brX - minDim * 0.02, startY: brY - minDim * 0.02, dirX: -0.8, dirY: -0.6, length: minDim * 0.22, leafScale: minDim * 0.032)
        drawGoldenBerries(ctx, minDim: minDim, bx: brX - minDim * 0.05, by: brY - minDim * 0.04, ang: -.pi * 0.8, length: minDim * 0.15)
        drawWatercolorRose(ctx, cx: brX - minDim * 0.05, cy: brY - minDim * 0.05, radius: minDim * 0.046, isPeach: true)

        ctx.restoreGState()
    }

    private static func drawLeaf(_ ctx: CGContext, lx: CGFloat, ly: CGFloat, rx: CGFloat, ry: CGFloat, ang: CGFloat, hex: String) {
        ctx.saveGState()
        ctx.translateBy(x: lx, y: ly)
        ctx.rotate(by: ang)
        ctx.setFillColor(UIColor(spinHex: hex).cgColor)
        ctx.fillEllipse(in: CGRect(x: -rx, y: -ry, width: rx * 2, height: ry * 2))
        ctx.setStrokeColor(UIColor(white: 1, alpha: 0.35).cgColor)
        ctx.setLineWidth(max(1.0, ry * 0.1))
        ctx.move(to: CGPoint(x: -rx * 0.7, y: 0))
        ctx.addLine(to: CGPoint(x: rx * 0.7, y: 0))
        ctx.strokePath()
        ctx.restoreGState()
    }

    private static func drawEucalyptusSprig(_ ctx: CGContext, minDim: CGFloat, startX: CGFloat, startY: CGFloat, dirX: CGFloat, dirY: CGFloat, length: CGFloat, leafScale: CGFloat) {
        ctx.saveGState()
        let sageTones = ["#4A6B53", "#688E71", "#8BAF91", "#A6C5AA", "#7A9E80"]
        let endX = startX + dirX * length
        let endY = startY + dirY * length
        let ctrlX = startX + dirX * length * 0.5 + (-dirY) * length * 0.18
        let ctrlY = startY + dirY * length * 0.5 + dirX * length * 0.18

        ctx.setStrokeColor(UIColor(spinHex: "#5E7A60").cgColor)
        ctx.setLineWidth(max(1.5, round(minDim * 0.002)))
        ctx.move(to: CGPoint(x: startX, y: startY))
        ctx.addQuadCurve(to: CGPoint(x: endX, y: endY), control: CGPoint(x: ctrlX, y: ctrlY))
        ctx.strokePath()

        let steps = 7
        for i in 1...steps {
            let t = CGFloat(i) / CGFloat(steps + 1)
            let mt = 1.0 - t
            let px = mt * mt * startX + 2 * mt * t * ctrlX + t * t * endX
            let py = mt * mt * startY + 2 * mt * t * ctrlY + t * t * endY
            let tangentAng = atan2(
                2 * mt * (ctrlY - startY) + 2 * t * (endY - ctrlY),
                2 * mt * (ctrlX - startX) + 2 * t * (endX - ctrlX)
            )
            let lSize = (0.6 + 0.4 * sin(t * .pi)) * leafScale
            drawLeaf(ctx, lx: px, ly: py, rx: lSize, ry: lSize * 0.58, ang: tangentAng + 0.7, hex: sageTones[i % sageTones.count])
            drawLeaf(ctx, lx: px, ly: py, rx: lSize * 0.95, ry: lSize * 0.55, ang: tangentAng - 0.7, hex: sageTones[(i + 2) % sageTones.count])
        }
        ctx.restoreGState()
    }

    private static func drawGoldenBerries(_ ctx: CGContext, minDim: CGFloat, bx: CGFloat, by: CGFloat, ang: CGFloat, length: CGFloat) {
        ctx.saveGState()
        ctx.translateBy(x: bx, y: by)
        ctx.rotate(by: ang)
        ctx.setStrokeColor(UIColor(spinHex: "#B38728").cgColor)
        ctx.setLineWidth(max(1.2, minDim * 0.0018))
        ctx.move(to: .zero)
        ctx.addLine(to: CGPoint(x: length, y: 0))
        ctx.strokePath()

        let cs = CGColorSpaceCreateDeviceRGB()
        let cols = [UIColor.white.cgColor, UIColor(spinHex: "#FFF2A8").cgColor, UIColor(spinHex: "#D4AF37").cgColor, UIColor(spinHex: "#996515").cgColor] as CFArray
        let locs: [CGFloat] = [0.0, 0.3, 0.7, 1.0]
        let grad = CGGradient(colorsSpace: cs, colors: cols, locations: locs)

        let berryCount = 4
        for b in 1...berryCount {
            let dist = (CGFloat(b) / CGFloat(berryCount + 1)) * length
            let side = (b % 2 == 0 ? 1.0 : -1.0) * (minDim * 0.009)
            ctx.move(to: CGPoint(x: dist, y: 0))
            ctx.addLine(to: CGPoint(x: dist + minDim * 0.004, y: side))
            ctx.strokePath()

            let br = max(3.0, round(minDim * 0.007))
            let center = CGPoint(x: dist + minDim * 0.004, y: side)
            ctx.saveGState()
            ctx.addEllipse(in: CGRect(x: center.x - br, y: center.y - br, width: br * 2, height: br * 2))
            ctx.clip()
            if let g = grad {
                ctx.drawRadialGradient(g, startCenter: CGPoint(x: dist + minDim * 0.002, y: side - br * 0.3), startRadius: br * 0.1, endCenter: center, endRadius: br, options: [.drawsAfterEndLocation])
            }
            ctx.restoreGState()
        }
        ctx.restoreGState()
    }

    private static func drawWatercolorRose(_ ctx: CGContext, cx: CGFloat, cy: CGFloat, radius: CGFloat, isPeach: Bool) {
        ctx.saveGState()
        ctx.translateBy(x: cx, y: cy)
        let outerCols = isPeach ? ["#FBE2D5", "#FAD5C0", "#FCE5D8", "#F9C9B0"] : ["#FCE4EC", "#F8BBD0", "#FEEBF0", "#F5A9BC"]
        let midCols = isPeach ? ["#F8B195", "#F59E7C", "#F7B797", "#EE886E"] : ["#F48FB1", "#EC407A", "#F06292", "#E91E63"]
        let innerCols = isPeach ? ["#EE7354", "#D95338", "#E65100", "#BF360C"] : ["#D81B60", "#C2185B", "#AD1457", "#880E4F"]

        for p1 in 0..<7 {
            let a = (CGFloat(p1) / 7.0) * .pi * 2
            let d = radius * 0.65
            ctx.saveGState()
            ctx.translateBy(x: cos(a) * d, y: sin(a) * d)
            ctx.rotate(by: a + .pi * 0.5)
            ctx.setFillColor(UIColor(spinHex: outerCols[p1 % outerCols.count], alpha: 0.85).cgColor)
            ctx.fillEllipse(in: CGRect(x: -radius * 0.52, y: -radius * 0.38, width: radius * 1.04, height: radius * 0.76))
            ctx.restoreGState()
        }
        for p2 in 0..<6 {
            let a = (CGFloat(p2) / 6.0) * .pi * 2 + 0.4
            let d = radius * 0.42
            ctx.saveGState()
            ctx.translateBy(x: cos(a) * d, y: sin(a) * d)
            ctx.rotate(by: a + .pi * 0.5)
            ctx.setFillColor(UIColor(spinHex: midCols[p2 % midCols.count], alpha: 0.90).cgColor)
            ctx.fillEllipse(in: CGRect(x: -radius * 0.40, y: -radius * 0.28, width: radius * 0.80, height: radius * 0.56))
            ctx.restoreGState()
        }
        for p3 in 0..<5 {
            let a = (CGFloat(p3) / 5.0) * .pi * 2 + 0.8
            let d = radius * 0.22
            ctx.saveGState()
            ctx.translateBy(x: cos(a) * d, y: sin(a) * d)
            ctx.rotate(by: a + .pi * 0.5)
            ctx.setFillColor(UIColor(spinHex: innerCols[p3 % innerCols.count], alpha: 0.95).cgColor)
            ctx.fillEllipse(in: CGRect(x: -radius * 0.25, y: -radius * 0.18, width: radius * 0.50, height: radius * 0.36))
            ctx.restoreGState()
        }
        ctx.setFillColor(UIColor(spinHex: "#FFF2A8").cgColor)
        let dotR = max(1.5, radius * 0.04)
        for s in 0..<7 {
            let sa = (CGFloat(s) / 7.0) * .pi * 2
            let sr = radius * 0.10
            ctx.fillEllipse(in: CGRect(x: cos(sa) * sr - dotR, y: sin(sa) * sr - dotR, width: dotR * 2, height: dotR * 2))
        }
        ctx.restoreGState()
    }

    // MARK: - 2. Gilded Art Deco / Gala

    private static func drawArtDecoGalaFrame(_ ctx: CGContext, W: CGFloat, H: CGFloat) {
        let minDim = min(W, H)
        let margin = round(minDim * 0.04)
        let gap = round(minDim * 0.018)
        let goldCols = ["#D4AF37", "#FFF2A8", "#AA771C", "#FFF2A8", "#D4AF37"]
        let goldLocs: [CGFloat] = [0.0, 0.25, 0.5, 0.75, 1.0]
        let shCol = UIColor(red: 212/255, green: 175/255, blue: 55/255, alpha: 0.5)
        let shBlur = round(minDim * 0.01)

        ctx.saveGState()
        let offsets: [CGFloat] = [0, gap * 0.6, gap * 1.4]
        for (idx, off) in offsets.enumerated() {
            let lw = idx == 1 ? max(3.0, round(minDim * 0.004)) : max(1.5, round(minDim * 0.002))
            let rect = CGRect(x: margin + off, y: margin + off, width: W - (margin + off) * 2, height: H - (margin + off) * 2)
            drawGradientStrokedRect(ctx, rect: rect, lineWidth: lw, colors: goldCols, locations: goldLocs, start: .zero, end: CGPoint(x: W, y: H), shadowColor: shCol, shadowBlur: shBlur)
        }

        let cSize = round(gap * 2.8)
        let corners: [(CGFloat, CGFloat, CGFloat, CGFloat)] = [
            (margin, margin, 1, 1),
            (W - margin, margin, -1, 1),
            (margin, H - margin, 1, -1),
            (W - margin, H - margin, -1, -1)
        ]
        ctx.setStrokeColor(UIColor(spinHex: "#D4AF37").cgColor)
        ctx.setLineWidth(max(1.8, round(minDim * 0.0022)))
        ctx.setShadow(offset: .zero, blur: shBlur, color: shCol.cgColor)
        for (cx, cy, dx, dy) in corners {
            ctx.beginPath()
            ctx.move(to: CGPoint(x: cx, y: cy + dy * cSize))
            ctx.addLine(to: CGPoint(x: cx + dx * cSize, y: cy))
            ctx.move(to: CGPoint(x: cx + dx * cSize * 0.4, y: cy))
            ctx.addLine(to: CGPoint(x: cx, y: cy + dy * cSize * 0.4))
            ctx.strokePath()

            let dm = cSize * 0.25
            ctx.beginPath()
            ctx.move(to: CGPoint(x: cx + dx * dm, y: cy))
            ctx.addLine(to: CGPoint(x: cx, y: cy + dy * dm))
            ctx.addLine(to: CGPoint(x: cx - dx * dm * 0.3, y: cy))
            ctx.addLine(to: CGPoint(x: cx, y: cy - dy * dm * 0.3))
            ctx.closePath()
            ctx.setFillColor(UIColor(spinHex: "#FFF2A8").cgColor)
            ctx.fillPath()
        }
        ctx.restoreGState()
    }

    // MARK: - 3. Neon Cyberpunk

    private static func drawNeonCyberpunkFrame(_ ctx: CGContext, W: CGFloat, H: CGFloat) {
        let minDim = min(W, H)
        let margin = round(minDim * 0.038)
        let gap = round(minDim * 0.015)
        let r1 = CGRect(x: margin, y: margin, width: W - margin * 2, height: H - margin * 2)
        let r2 = CGRect(x: margin + gap, y: margin + gap, width: W - (margin + gap) * 2, height: H - (margin + gap) * 2)

        ctx.saveGState()
        ctx.setShadow(offset: .zero, blur: round(minDim * 0.02), color: UIColor(spinHex: "#00F0FF").cgColor)
        ctx.setStrokeColor(UIColor(spinHex: "#00F0FF").cgColor)
        ctx.setLineWidth(max(2.5, round(minDim * 0.003)))
        ctx.stroke(r1)

        ctx.setShadow(offset: .zero, blur: round(minDim * 0.018), color: UIColor(spinHex: "#FF007F").cgColor)
        ctx.setStrokeColor(UIColor(spinHex: "#FF007F").cgColor)
        ctx.setLineWidth(max(3.0, round(minDim * 0.0035)))
        ctx.stroke(r2)

        let bracketL = round(minDim * 0.08)
        ctx.setShadow(offset: .zero, blur: round(minDim * 0.025), color: UIColor(spinHex: "#00F0FF").cgColor)
        ctx.setStrokeColor(UIColor.white.cgColor)
        ctx.setLineWidth(max(3.5, round(minDim * 0.004)))
        let brackets: [(CGFloat, CGFloat, CGFloat, CGFloat)] = [
            (r1.minX - 4, r1.minY - 4, 1, 1),
            (r1.maxX + 4, r1.minY - 4, -1, 1),
            (r1.minX - 4, r1.maxY + 4, 1, -1),
            (r1.maxX + 4, r1.maxY + 4, -1, -1)
        ]
        for (bx, by, dx, dy) in brackets {
            ctx.beginPath()
            ctx.move(to: CGPoint(x: bx + dx * bracketL, y: by))
            ctx.addLine(to: CGPoint(x: bx, y: by))
            ctx.addLine(to: CGPoint(x: bx, y: by + dy * bracketL))
            ctx.strokePath()
        }
        ctx.restoreGState()
    }

    // MARK: - 4. Classic Box & Label Band

    private static func drawClassicBoxFrame(_ ctx: CGContext, W: CGFloat, H: CGFloat, look: SpinStudioLook) {
        let minDim = min(W, H)
        let margin = round(minDim * 0.035)
        let bColor = UIColor(spinHex: look.classicBorderColor)
        let bWidth = max(2.0, round(minDim * 0.005))
        let outer = CGRect(x: margin, y: margin, width: W - margin * 2, height: H - margin * 2)

        ctx.saveGState()
        ctx.setShadow(offset: .zero, blur: round(minDim * 0.01), color: UIColor(white: 0, alpha: 0.45).cgColor)
        ctx.setStrokeColor(bColor.cgColor)
        ctx.setLineWidth(bWidth)
        ctx.stroke(outer)

        if look.classicBandOn {
            let bandH = round(H * 0.125)
            let alpha = CGFloat(max(0, min(100, look.classicBandAlpha))) / 100.0
            let bandRect = CGRect(x: margin, y: H - margin - bandH, width: W - margin * 2, height: bandH)
            ctx.saveGState()
            ctx.setShadow(offset: .zero, blur: 0, color: nil)
            ctx.setFillColor(UIColor(spinHex: look.classicBandColor, alpha: alpha).cgColor)
            ctx.fill(bandRect)
            ctx.restoreGState()

            ctx.beginPath()
            ctx.move(to: CGPoint(x: margin, y: H - margin - bandH))
            ctx.addLine(to: CGPoint(x: W - margin, y: H - margin - bandH))
            ctx.setStrokeColor(bColor.cgColor)
            ctx.setLineWidth(max(1.0, round(bWidth * 0.6)))
            ctx.strokePath()
        }
        ctx.restoreGState()
    }

    private static func drawGradientStrokedRect(
        _ ctx: CGContext,
        rect: CGRect,
        lineWidth: CGFloat,
        colors: [String],
        locations: [CGFloat],
        start: CGPoint,
        end: CGPoint,
        shadowColor: UIColor,
        shadowBlur: CGFloat
    ) {
        ctx.saveGState()
        ctx.setShadow(offset: .zero, blur: shadowBlur, color: shadowColor.cgColor)
        ctx.beginTransparencyLayer(auxiliaryInfo: nil)
        ctx.saveGState()
        let path = CGPath(rect: rect, transform: nil)
        let stroked = path.copy(strokingWithWidth: lineWidth, lineCap: .butt, lineJoin: .miter, miterLimit: 10)
        ctx.addPath(stroked)
        ctx.clip()
        let cgCols = colors.map { UIColor(spinHex: $0).cgColor } as CFArray
        if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: cgCols, locations: locations) {
            ctx.drawLinearGradient(grad, start: start, end: end, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        }
        ctx.restoreGState()
        ctx.endTransparencyLayer()
        ctx.restoreGState()
    }

    // MARK: - Styled Event Text (Line 1 + Line 2)

    static func drawStyledText(in ctx: CGContext, size: CGSize, look: SpinStudioLook) {
        let l1 = look.text1.trimmingCharacters(in: .whitespacesAndNewlines)
        let l2 = look.text2.trimmingCharacters(in: .whitespacesAndNewlines)
        guard look.textOn && (!l1.isEmpty || !l2.isEmpty) else { return }

        let W = size.width
        let H = size.height
        let baseScale = min(W, H) / 1080.0
        let align: NSTextAlignment = {
            switch look.textAlign.lowercased() {
            case "left": return .left
            case "right": return .right
            default: return .center
            }
        }()

        let drawLine: (String, String, Int, String, Double, Double) -> Void = { text, fontKey, ptSize, hexCol, xPct, yPct in
            guard !text.isEmpty else { return }
            let fontSize = max(12.0, round(CGFloat(ptSize) * baseScale))
            let uiFont = SpinPresetCatalog.shared.font(forKey: fontKey, size: fontSize)
            let fillCol = UIColor(spinHex: hexCol)

            let para = NSMutableParagraphStyle()
            para.alignment = align
            para.lineBreakMode = .byWordWrapping

            let padX = W * 0.06
            let maxW = W - padX * 2
            let centerY = H * CGFloat(yPct / 100.0)
            let anchorX = W * CGFloat(xPct / 100.0)

            let measureStr = NSAttributedString(string: text, attributes: [.font: uiFont, .paragraphStyle: para])
            let box = measureStr.boundingRect(with: CGSize(width: maxW, height: H * 0.35), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
            let textH = ceil(box.height)
            let drawY = centerY - textH * 0.5
            let drawRect: CGRect
            switch align {
            case .left:
                drawRect = CGRect(x: anchorX, y: drawY, width: max(40, W - anchorX - padX), height: textH + 8)
            case .right:
                drawRect = CGRect(x: padX, y: drawY, width: max(40, anchorX - padX), height: textH + 8)
            default:
                let halfW = min(anchorX - padX, W - padX - anchorX)
                let boxW = max(min(maxW, ceil(box.width) + 24), min(maxW, halfW * 2))
                let clampedX = max(padX, min(W - padX - boxW, anchorX - boxW * 0.5))
                drawRect = CGRect(x: clampedX, y: drawY, width: boxW, height: textH + 8)
            }

            // Pass 1: crisp dark stroke outline
            let strokeAttrs: [NSAttributedString.Key: Any] = [
                .font: uiFont,
                .paragraphStyle: para,
                .strokeColor: UIColor(white: 0, alpha: 0.85),
                .strokeWidth: 8.5,
                .foregroundColor: UIColor.clear
            ]
            NSAttributedString(string: text, attributes: strokeAttrs).draw(in: drawRect)

            // Pass 2: colored fill with soft drop shadow
            let shadow = NSShadow()
            shadow.shadowColor = UIColor(white: 0, alpha: 0.65)
            shadow.shadowBlurRadius = max(2.0, round(fontSize * 0.22))
            shadow.shadowOffset = CGSize(width: round(fontSize * 0.04), height: round(fontSize * 0.04))
            let fillAttrs: [NSAttributedString.Key: Any] = [
                .font: uiFont,
                .paragraphStyle: para,
                .foregroundColor: fillCol,
                .shadow: shadow
            ]
            NSAttributedString(string: text, attributes: fillAttrs).draw(in: drawRect)
        }

        if !l1.isEmpty {
            drawLine(l1, look.text1Font, look.text1Size, look.text1Color, look.text1X, look.text1Y)
        }
        if !l2.isEmpty {
            drawLine(l2, look.text2Font, look.text2Size, look.text2Color, look.text2X, look.text2Y)
        }
    }
}
