import UIKit
import CoreGraphics
import CoreImage
import ImageIO

/// A laptop Photographer Desk "My preset" (from /rove-state editPresets): desk slider keys b, c, sh, s, w, skb, …
struct DeskEditPreset: Equatable {
    let id: String
    let name: String
    let adj: [String: Int]
}

/**
 * Non-destructive per-shot edit model shared between iOS Snapseed-style editor
 * and the 300 DPI CoreGraphics print compositor (mirrors Android PhotoEdit).
 */
struct PhotoEdit: Equatable {
    var zoom: CGFloat = 1.0              // 1.0 .. 4.0
    var panX: CGFloat = 0.0              // -1.0 .. +1.0 (fraction of available crop slack)
    var panY: CGFloat = 0.0              // -1.0 .. +1.0
    var rotate90: Int = 0                // 0, 90, 180, 270
    var straightenDeg: CGFloat = 0.0     // -15.0 .. +15.0
    var flipH: Bool = false
    var aspectKey: String = "frame"      // "frame", "4x6", "2x6", "5x7", "1x1", "3x4", "16x9"
    var exposure: Int = 0                // -30 .. +40
    var contrast: Int = 0                // -30 .. +40
    var shadows: Int = 0                 // 0 .. +40
    var saturation: Int = 0              // -50 .. +50 (-50 = B&W)
    var warmth: Int = 0                  // -30 .. +30
    var presetKey: String = "none"
    // One of the laptop Photographer Desk's "My presets" (presetKey "desk"). The phone only shows a close version with its own
    // sliders; the photo goes to the desk tagged with this id and the desk applies the real preset. Moving a slider or picking
    // a built-in preset changes presetKey, which drops it.
    var deskPresetId: String = ""
    // "✨ Skin & Masks": skin sliders + masks in the laptop desk's format (DeskLook). The laptop applies them.
    var deskLook: String = ""

    static func isDeskPresetId(_ s: String) -> Bool {
        return s.range(of: "^p[A-Za-z0-9]{6,24}$", options: .regularExpression) != nil
    }

    /// The laptop preset id to send with the photo, or "" when none is picked (or it was changed afterwards).
    var laptopPresetId: String {
        return (presetKey == "desk" && PhotoEdit.isDeskPresetId(deskPresetId)) ? deskPresetId : ""
    }

    /// Picks a laptop "My preset": sets the phone sliders to the nearest look (desk ranges are wider) for the preview.
    func withDeskPreset(_ p: DeskEditPreset) -> PhotoEdit {
        var c = self
        func a(_ k: String) -> Int { return p.adj[k] ?? 0 }
        c.exposure = max(-30, min(40, a("b") / 2 + a("skb") / 10))   // skin brightness lifts faces: a little more exposure here
        c.contrast = max(-30, min(40, a("c") * 6 / 10))
        c.shadows = max(0, min(40, a("sh") * 4 / 10))
        c.saturation = max(-50, min(50, a("s") / 2))                  // desk -100 = black & white = phone -50
        c.warmth = max(-30, min(30, a("w") * 6 / 10))
        c.presetKey = "desk"
        c.deskPresetId = p.id
        return c
    }

    var hasCropEdits: Bool {
        zoom > 1.005 || abs(panX) > 0.002 || abs(panY) > 0.002 ||
            (rotate90 % 360) != 0 || abs(straightenDeg) > 0.05 || flipH || aspectKey != "frame"
    }

    var hasToneEdits: Bool {
        exposure != 0 || contrast != 0 || shadows != 0 || saturation != 0 || warmth != 0
    }

    var hasAnyEdits: Bool { hasCropEdits || hasToneEdits }

    func resetCrop() -> PhotoEdit {
        var copy = self
        copy.zoom = 1.0
        copy.panX = 0.0
        copy.panY = 0.0
        copy.rotate90 = 0
        copy.straightenDeg = 0.0
        copy.flipH = false
        copy.aspectKey = "frame"
        return copy
    }

    func resetTone() -> PhotoEdit {
        var copy = self
        copy.exposure = 0
        copy.contrast = 0
        copy.shadows = 0
        copy.saturation = 0
        copy.warmth = 0
        copy.presetKey = "none"
        return copy
    }

    func withPreset(_ key: String) -> PhotoEdit {
        var c = self
        switch key {
        case "airy":
            c.exposure = 14; c.contrast = 6; c.shadows = 22; c.saturation = 8; c.warmth = 6; c.presetKey = "airy"
        case "pop":
            c.exposure = 6; c.contrast = 18; c.shadows = 12; c.saturation = 18; c.warmth = 4; c.presetKey = "pop"
        case "warm":
            c.exposure = 8; c.contrast = 8; c.shadows = 14; c.saturation = 10; c.warmth = 18; c.presetKey = "warm"
        case "bw":
            c.exposure = 4; c.contrast = 22; c.shadows = 10; c.saturation = -50; c.warmth = 0; c.presetKey = "bw"
        default:
            return resetTone()
        }
        return c
    }

    func targetAspect(overlayAspect: CGFloat?, paperAspect: CGFloat, photoAspect: CGFloat, paperIsTwoUp: Bool = false) -> CGFloat {
        let rot = ((rotate90 % 360) + 360) % 360
        let swapped = (rot == 90 || rot == 270)
        let safePhoto = max(0.2, min(5.0, photoAspect))
        let effPhotoAspect = swapped ? (1.0 / safePhoto) : safePhoto
        let portrait = effPhotoAspect < 1.0
        switch aspectKey {
        case "4x6": return portrait ? (2.0 / 3.0) : (3.0 / 2.0)
        case "2x6": return 1.0 / 3.0
        case "5x7": return portrait ? (5.0 / 7.0) : (7.0 / 5.0)
        case "1x1": return 1.0
        case "3x4": return portrait ? (3.0 / 4.0) : (4.0 / 3.0)
        case "16x9": return portrait ? (9.0 / 16.0) : (16.0 / 9.0)
        default:
            if let ov = overlayAspect { return ov }
            if paperIsTwoUp { return 1.0 / 3.0 }
            let p = max(0.25, min(4.0, paperAspect))
            let shortRatio = min(p, 1.0 / p)
            let longRatio = max(p, 1.0 / p)
            return portrait ? shortRatio : longRatio
        }
    }
}

/**
 * Exact shared geometry + tone renderer used by both the 60fps iOS Snapseed canvas
 * and the 300 DPI print compositor so screen framing matches prints pixel-for-pixel.
 */
enum PhotoEditRenderer {

    private static let srgbSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

    /// Draws `image` into `rect` on `ctx` applying rotate90, flipH, straighten (with auto-zoom so zero black corners!), zoom & pan.
    static func drawTransformed(_ image: UIImage, in rect: CGRect, ctx: CGContext, edit: PhotoEdit, clipToRect: Bool = true) {
        let srcW = max(1.0, image.size.width)
        let srcH = max(1.0, image.size.height)
        let dstW = max(1.0, rect.width)
        let dstH = max(1.0, rect.height)

        let rot = ((edit.rotate90 % 360) + 360) % 360
        let swapped = (rot == 90 || rot == 270)
        let effW = swapped ? srcH : srcW
        let effH = swapped ? srcW : srcH

        let coverScale = max(dstW / effW, dstH / effH)
        let rad = abs(edit.straightenDeg) * .pi / 180.0
        let s: CGFloat = rad > 0.0001 ? sin(rad) : 0.0
        let c: CGFloat = rad > 0.0001 ? cos(rad) : 1.0
        let needW = dstW * c + dstH * s
        let needH = dstW * s + dstH * c
        let straightenBoost: CGFloat
        if rad > 0.0001 {
            let bw = max(1.0, effW * coverScale)
            let bh = max(1.0, effH * coverScale)
            straightenBoost = max(needW / bw, needH / bh, 1.0)
        } else {
            straightenBoost = 1.0
        }

        let userZoom = max(1.0, min(4.0, edit.zoom))
        let totalScale = coverScale * straightenBoost * userZoom
        // Exact rotated-axis margins guarantee ZERO black corners at every straighten angle, zoom & pan!
        let maxPanX = max(0.0, (effW * totalScale - needW) * 0.5)
        let maxPanY = max(0.0, (effH * totalScale - needH) * 0.5)
        let tx = max(-1.0, min(1.0, edit.panX)) * maxPanX
        let ty = max(-1.0, min(1.0, edit.panY)) * maxPanY

        ctx.saveGState()
        if clipToRect { ctx.clip(to: rect) }
        ctx.interpolationQuality = .high
        ctx.translateBy(x: rect.midX, y: rect.midY)
        if abs(edit.straightenDeg) > 0.01 {
            ctx.rotate(by: edit.straightenDeg * .pi / 180.0)
        }
        ctx.translateBy(x: tx, y: ty)
        ctx.scaleBy(x: totalScale, y: totalScale)
        if rot != 0 {
            ctx.rotate(by: CGFloat(rot) * .pi / 180.0)
        }
        if edit.flipH {
            ctx.scaleBy(x: -1.0, y: 1.0)
        }
        image.draw(in: CGRect(x: -srcW * 0.5, y: -srcH * 0.5, width: srcW, height: srcH))
        ctx.restoreGState()
    }

    /// High-quality single-pass sRGB tone baker (highlight-preserving exposure, shadow recovery, contrast, warmth, saturation).
    static func bakeTone(image: UIImage, edit: PhotoEdit) -> UIImage {
        guard edit.hasToneEdits, let cg = image.cgImage else { return image }
        let w = cg.width
        let h = cg.height
        let bytesPerRow = w * 4
        var buf = [UInt8](repeating: 0, count: h * bytesPerRow)
        guard let ctx = CGContext(
            data: &buf,
            width: w,
            height: h,
            bitsPerComponent: 8,
            bytesPerRow: bytesPerRow,
            space: srgbSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return image }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))

        let exp = max(-30, min(40, edit.exposure))
        let conVal = max(-30, min(40, edit.contrast))
        let shVal = max(0, min(40, edit.shadows))
        let satVal = max(-50, min(50, edit.saturation))
        let warmVal = max(-30, min(30, edit.warmth))

        let expG = pow(2.0, (Double(exp) / 30.0) * 0.9)
        let con = 1.0 + (Double(conVal) / 100.0) * 0.95
        let shLift = (Double(shVal) / 100.0) * 0.85
        let sat = max(0.0, min(2.0, (Double(satVal) + 50.0) / 50.0))
        let warmR = 1.0 + (Double(warmVal) / 100.0) * 0.30
        let warmG = 1.0 + (Double(warmVal) / 100.0) * 0.05
        let warmB = 1.0 - (Double(warmVal) / 100.0) * 0.30

        func buildLut(_ warmMul: Double) -> [UInt8] {
            var lut = [UInt8](repeating: 0, count: 256)
            for i in 0...255 {
                var t = Double(i) / 255.0
                if exp != 0 {
                    t = (t * expG) / (1.0 + t * (expG - 1.0))
                }
                if shLift > 0.001 {
                    let inv = 1.0 - t
                    t = max(0.0, min(1.0, t + shLift * t * inv * inv * 2.2))
                }
                if conVal != 0 {
                    t = max(0.0, min(1.0, (t - 0.5) * con + 0.5))
                }
                t = max(0.0, min(1.0, t * warmMul))
                lut[i] = UInt8(max(0, min(255, Int(t * 255.0 + 0.5))))
            }
            return lut
        }

        let lutR = buildLut(warmR)
        let lutG = buildLut(warmG)
        let lutB = buildLut(warmB)
        let doSat = satVal != 0

        let total = buf.count
        var idx = 0
        while idx + 3 < total {
            var r = Int(lutR[Int(buf[idx])])
            var g = Int(lutG[Int(buf[idx + 1])])
            var b = Int(lutB[Int(buf[idx + 2])])
            if doSat {
                let luma = 0.299 * Double(r) + 0.587 * Double(g) + 0.114 * Double(b)
                r = max(0, min(255, Int(luma + (Double(r) - luma) * sat + 0.5)))
                g = max(0, min(255, Int(luma + (Double(g) - luma) * sat + 0.5)))
                b = max(0, min(255, Int(luma + (Double(b) - luma) * sat + 0.5)))
            }
            buf[idx] = UInt8(r)
            buf[idx + 1] = UInt8(g)
            buf[idx + 2] = UInt8(b)
            idx += 4
        }
        guard let outCg = ctx.makeImage() else { return image }
        return UIImage(cgImage: outCg)
    }
}

/**
 * Interactive Snapseed-style Reframe, Pinch-Zoom, 1-Finger Pan, Straighten & Live Overlay Canvas for iOS.
 * Uses coalesced background tone baking on a cached preview image + 60fps CoreGraphics draw(_:) for zero lag!
 */
final class SnapseedCropCanvasView: UIView, UIGestureRecognizerDelegate {

    var baseImage: UIImage? {
        didSet {
            lookSmall = nil; lookCache.removeAll(); lookImgCache.removeAll()
            tonedCacheKey = ""
            tonedImage = baseImage
            scheduleToneUpdate()
            setNeedsDisplay()
        }
    }

    var overlayImage: UIImage? {
        didSet { setNeedsDisplay() }
    }

    var paperAspect: CGFloat = 2.0 / 3.0 {
        didSet { setNeedsDisplay() }
    }

    var paperIsTwoUp: Bool = false {
        didSet { setNeedsDisplay() }
    }

    var edit: PhotoEdit = PhotoEdit() {
        didSet {
            if toneKey(edit) != tonedCacheKey {
                scheduleToneUpdate()
            }
            setNeedsDisplay()
        }
    }

    var comparingOriginal: Bool = false {
        didSet { setNeedsDisplay() }
    }

    var onEditChanged: ((PhotoEdit) -> Void)?

    // MARK: "✨ Skin & Masks" preview + touches (DeskLook)
    /// Touches draw / move the selected mask instead of moving the crop.
    var lookTouchActive = false
    /// phase 0 down, 1 move, 2 up; u, v = 0..1 of the upright photo.
    var onLookTouch: ((Int, CGFloat, CGFloat) -> Void)?
    var selectedMask = -1 { didSet { setNeedsDisplay() } }
    var showMaskOverlay = false { didSet { setNeedsDisplay() } }
    var brushRadius: CGFloat = 0.04
    var brushFeather = 50
    var brushHover: CGPoint? { didSet { setNeedsDisplay() } }
    private var lookSmall: DeskLook.Small?
    private var lookCache: [String: CGImage] = [:]
    private var lookImgCache: [String: UIImage] = [:]

    private func lookMask(_ key: String, _ make: () -> CGImage?) -> CGImage? {
        if let c = lookCache[key] { return c }
        guard let m = make() else { return nil }
        if lookCache.count > 14 { lookCache.removeAll() }
        lookCache[key] = m
        return m
    }
    private func lookImage(_ key: String, _ make: () -> UIImage?) -> UIImage? {
        if let c = lookImgCache[key] { return c }
        guard let m = make() else { return nil }
        if lookImgCache.count > 10 { lookImgCache.removeAll() }
        lookImgCache[key] = m
        return m
    }
    private func lookPoint(_ p: CGPoint) -> CGPoint? {
        guard let img = baseImage else { return nil }
        computeCropRect()
        let t = DeskLook.photoTransform(srcW: img.size.width, srcH: img.size.height, rect: cropRect, edit: edit).inverted()
        let q = p.applying(t)
        return CGPoint(x: q.x / max(1, img.size.width), y: q.y / max(1, img.size.height))
    }
    /// Draws img (upright-photo space) through the photo transform, only where mask is white.
    private func drawMasked(_ ctx: CGContext, _ img: UIImage, mask: CGImage, t: CGAffineTransform, size: CGSize, alpha: CGFloat = 1) {
        ctx.saveGState()
        ctx.clip(to: cropRect)
        ctx.concatenate(t)
        ctx.translateBy(x: 0, y: size.height); ctx.scaleBy(x: 1, y: -1)      // CG draws masks bottom-up
        ctx.clip(to: CGRect(origin: .zero, size: size), mask: mask)
        ctx.scaleBy(x: 1, y: -1); ctx.translateBy(x: 0, y: -size.height)
        ctx.setAlpha(alpha)
        img.draw(in: CGRect(origin: .zero, size: size))
        ctx.restoreGState()
    }
    private func drawLook(_ ctx: CGContext, toned: UIImage) {
        guard !comparingOriginal, !edit.deskLook.isEmpty, let orig = baseImage else { return }
        let o = DeskLook.parse(edit.deskLook)
        if lookSmall == nil { lookSmall = DeskLook.small(orig) }
        guard let small = lookSmall else { return }
        let size = orig.size
        let t = DeskLook.photoTransform(srcW: size.width, srcH: size.height, rect: cropRect, edit: edit)
        let tk = toneKey(edit)
        if DeskLook.skinActive(o) {
            let rng = DeskLook.int(o["skr"])
            if let mask = lookMask("skin|\(rng)", { DeskLook.maskImage(["t": "skin"], small, skinRange: rng) }) {
                let key = "skin|\(tk)|" + DeskLook.skinKeys.map { "\(DeskLook.int(o[$0.0]))" }.joined(separator: ",")
                if let adj = lookImage(key, { DeskLook.adjusted(toned, o, skin: true) }) { drawMasked(ctx, adj, mask: mask, t: t, size: size) }
                let soft = CGFloat(DeskLook.int(o["sks"]) + DeskLook.int(o["skc"])) / 200 * 0.8
                if soft > 0.01, let bl = lookImage("blur|\(tk)", { DeskLook.blurred(toned) }) { drawMasked(ctx, bl, mask: mask, t: t, size: size, alpha: soft) }
            }
        }
        for m in DeskLook.masks(o).prefix(DeskLook.maxMasks) where DeskLook.maskEffective(m) {
            var geo = m; geo.removeValue(forKey: "a")
            let gk = DeskLook.serialize(["g": geo])
            guard let mask = lookMask(gk, { DeskLook.maskImage(m, small) }) else { continue }
            let a = (m["a"] as? [String: Any]) ?? [:]
            let ak = "m|\(tk)|" + DeskLook.maskKeys.map { "\(DeskLook.int(a[$0.0]))" }.joined(separator: ",")
            if let adj = lookImage(ak, { DeskLook.adjusted(toned, a, skin: false) }) { drawMasked(ctx, adj, mask: mask, t: t, size: size) }
            let soft = CGFloat(DeskLook.int(a["n"])) / 100 * 0.7
            if soft > 0.01, let bl = lookImage("blur|\(tk)", { DeskLook.blurred(toned) }) { drawMasked(ctx, bl, mask: mask, t: t, size: size, alpha: soft) }
        }
    }
    /// Red overlay of the selected mask (like Lightroom) and its guides.
    private func drawMaskGuides(_ ctx: CGContext) {
        guard !comparingOriginal, selectedMask >= 0, let orig = baseImage else { return }
        let mk = DeskLook.masks(DeskLook.parse(edit.deskLook))
        guard selectedMask < mk.count else { return }
        let m = mk[selectedMask]
        let size = orig.size
        let t = DeskLook.photoTransform(srcW: size.width, srcH: size.height, rect: cropRect, edit: edit)
        if showMaskOverlay {
            if lookSmall == nil { lookSmall = DeskLook.small(orig) }
            var geo = m; geo.removeValue(forKey: "a")
            if let small = lookSmall, let mask = lookMask(DeskLook.serialize(["g": geo]), { DeskLook.maskImage(m, small) }) {
                ctx.saveGState()
                ctx.clip(to: cropRect); ctx.concatenate(t)
                ctx.translateBy(x: 0, y: size.height); ctx.scaleBy(x: 1, y: -1)
                ctx.clip(to: CGRect(origin: .zero, size: size), mask: mask)
                ctx.setFillColor(UIColor(red: 0.92, green: 0.16, blue: 0.27, alpha: 0.5).cgColor)
                ctx.fill(CGRect(origin: .zero, size: size))
                ctx.restoreGState()
            }
        }
        let sc = max(0.0001, sqrt(abs(t.a * t.d - t.b * t.c)))
        ctx.saveGState()
        ctx.clip(to: cropRect); ctx.concatenate(t)
        ctx.setStrokeColor(UIColor.white.cgColor); ctx.setLineWidth(2 / sc)
        ctx.setShadow(offset: .zero, blur: 3, color: UIColor.black.cgColor)
        let W = size.width, H = size.height
        switch m["t"] as? String ?? "" {
        case "r":
            let cx = CGFloat(DeskLook.dbl(m["x"], 0.5)) * W, cy = CGFloat(DeskLook.dbl(m["y"], 0.5)) * H
            let rx = CGFloat(DeskLook.dbl(m["rx"], 0.2)) * W, ry = CGFloat(DeskLook.dbl(m["ry"], 0.2)) * H
            let k = max(0.02, 1 - CGFloat(DeskLook.int(m["f"], 50)) / 100)
            ctx.strokeEllipse(in: CGRect(x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2))
            ctx.strokeEllipse(in: CGRect(x: cx - rx * k, y: cy - ry * k, width: rx * k * 2, height: ry * k * 2))
            ctx.strokeEllipse(in: CGRect(x: cx - 5 / sc, y: cy - 5 / sc, width: 10 / sc, height: 10 / sc))
        case "l":
            let ax = CGFloat(DeskLook.dbl(m["x0"], 0.5)) * W, ay = CGFloat(DeskLook.dbl(m["y0"], 0)) * H
            let bx = CGFloat(DeskLook.dbl(m["x1"], 0.5)) * W, by = CGFloat(DeskLook.dbl(m["y1"], 0.5)) * H
            let dx = bx - ax, dy = by - ay, len = max(1, (dx * dx + dy * dy).squareRoot())
            let px = -dy / len * (W + H), py = dx / len * (W + H)
            for f in [CGFloat(0), 0.5, 1] {
                let x = ax + dx * f, y = ay + dy * f
                ctx.move(to: CGPoint(x: x - px, y: y - py)); ctx.addLine(to: CGPoint(x: x + px, y: y + py))
            }
            ctx.strokePath()
            ctx.strokeEllipse(in: CGRect(x: ax - 5 / sc, y: ay - 5 / sc, width: 10 / sc, height: 10 / sc))
        case "b":
            if let h = brushHover {
                let r = brushRadius * max(W, H), r2 = max(1, r * (1 - CGFloat(brushFeather) / 100))
                ctx.strokeEllipse(in: CGRect(x: h.x * W - r, y: h.y * H - r, width: r * 2, height: r * 2))
                ctx.strokeEllipse(in: CGRect(x: h.x * W - r2, y: h.y * H - r2, width: r2 * 2, height: r2 * 2))
            }
        default: break
        }
        ctx.restoreGState()
    }
    @objc private func handleLookTap(_ g: UITapGestureRecognizer) {
        guard lookTouchActive, let p = lookPoint(g.location(in: self)) else { return }
        onLookTouch?(0, p.x, p.y); onLookTouch?(2, p.x, p.y)
    }

    private var tonedImage: UIImage?
    private var tonedCacheKey = ""
    private let toneQueue = DispatchQueue(label: "com.photobooth4u.snapseed.tone", qos: .userInteractive)
    private let genLock = NSLock()
    private var toneGen = 0

    private var cropRect: CGRect = .zero
    private var isInteracting = false
    private var pinchStartZoom: CGFloat = 1.0

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(red: 0.043, green: 0.043, blue: 0.059, alpha: 1.0)
        isMultipleTouchEnabled = true
        contentMode = .redraw

        let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
        pan.maximumNumberOfTouches = 2
        pan.delegate = self

        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(handlePinch(_:)))
        pinch.delegate = self

        let dblTap = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap(_:)))
        dblTap.numberOfTapsRequired = 2

        let lookTap = UITapGestureRecognizer(target: self, action: #selector(handleLookTap(_:)))
        lookTap.require(toFail: dblTap)

        addGestureRecognizer(pan)
        addGestureRecognizer(pinch)
        addGestureRecognizer(dblTap)
        addGestureRecognizer(lookTap)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        return true
    }

    private func toneKey(_ e: PhotoEdit) -> String {
        return "\(e.exposure)|\(e.contrast)|\(e.shadows)|\(e.saturation)|\(e.warmth)"
    }

    private func scheduleToneUpdate() {
        guard let src = baseImage else { tonedImage = nil; return }
        let e = edit
        let key = toneKey(e)
        if !e.hasToneEdits {
            tonedCacheKey = key
            tonedImage = src
            setNeedsDisplay()
            return
        }
        genLock.lock()
        toneGen += 1
        let myGen = toneGen
        genLock.unlock()

        toneQueue.async { [weak self] in
            guard let self = self else { return }
            self.genLock.lock()
            let stale = (myGen != self.toneGen)
            self.genLock.unlock()
            if stale { return }

            let baked = PhotoEditRenderer.bakeTone(image: src, edit: e)
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.genLock.lock()
                let isLatest = (myGen == self.toneGen)
                self.genLock.unlock()
                if isLatest {
                    self.tonedCacheKey = key
                    self.tonedImage = baked
                    self.setNeedsDisplay()
                }
            }
        }
    }

    private func computeCropRect() {
        let pad: CGFloat = 16
        let availW = max(10, bounds.width - pad * 2)
        let availH = max(10, bounds.height - pad * 2)
        let photoAspect: CGFloat
        if let img = baseImage, img.size.height > 0 {
            photoAspect = img.size.width / img.size.height
        } else {
            photoAspect = 2.0 / 3.0
        }
        let ovAspect: CGFloat? = overlayImage.flatMap { $0.size.height > 0 ? ($0.size.width / $0.size.height) : nil }
        let target = max(0.25, min(3.0, edit.targetAspect(overlayAspect: ovAspect, paperAspect: paperAspect, photoAspect: photoAspect, paperIsTwoUp: paperIsTwoUp)))
        let rw: CGFloat
        let rh: CGFloat
        if availW / availH > target {
            rh = availH
            rw = rh * target
        } else {
            rw = availW
            rh = rw / target
        }
        cropRect = CGRect(x: (bounds.width - rw) * 0.5, y: (bounds.height - rh) * 0.5, width: rw, height: rh)
    }

    @objc private func handlePan(_ g: UIPanGestureRecognizer) {
        guard let img = baseImage else { return }
        if lookTouchActive {
            let loc = g.location(in: self)
            switch g.state {
            case .began:
                let tr = g.translation(in: self)
                if let p0 = lookPoint(CGPoint(x: loc.x - tr.x, y: loc.y - tr.y)) { onLookTouch?(0, p0.x, p0.y) }
                if let p = lookPoint(loc) { onLookTouch?(1, p.x, p.y) }
            case .changed:
                if let p = lookPoint(loc) { onLookTouch?(1, p.x, p.y) }
            default:
                if let p = lookPoint(loc) { onLookTouch?(2, p.x, p.y) }
            }
            return
        }
        switch g.state {
        case .began:
            isInteracting = true
            setNeedsDisplay()
        case .changed:
            let delta = g.translation(in: self)
            g.setTranslation(.zero, in: self)
            computeCropRect()
            let dstW = max(1, cropRect.width)
            let dstH = max(1, cropRect.height)
            let rot = ((edit.rotate90 % 360) + 360) % 360
            let swapped = (rot == 90 || rot == 270)
            let effW = max(1, swapped ? img.size.height : img.size.width)
            let effH = max(1, swapped ? img.size.width : img.size.height)
            let cover = max(dstW / effW, dstH / effH)
            let absRad = abs(edit.straightenDeg) * .pi / 180.0
            let sAbs: CGFloat = absRad > 0.0001 ? sin(absRad) : 0.0
            let cAbs: CGFloat = absRad > 0.0001 ? cos(absRad) : 1.0
            let needW = dstW * cAbs + dstH * sAbs
            let needH = dstW * sAbs + dstH * cAbs
            let boost: CGFloat = absRad > 0.0001
                ? max(needW / max(1, effW * cover), needH / max(1, effH * cover), 1.0)
                : 1.0
            let total = cover * boost * max(1.0, min(4.0, edit.zoom))
            let maxPanX = max(0, (effW * total - needW) * 0.5)
            let maxPanY = max(0, (effH * total - needH) * 0.5)

            let signedRad = -edit.straightenDeg * .pi / 180.0
            let rc = cos(signedRad)
            let rs = sin(signedRad)
            let adx = delta.x * rc - delta.y * rs
            let ady = delta.x * rs + delta.y * rc

            let nx = maxPanX > 1 ? max(-1, min(1, edit.panX + adx / maxPanX)) : 0
            let ny = maxPanY > 1 ? max(-1, min(1, edit.panY + ady / maxPanY)) : 0
            if nx != edit.panX || ny != edit.panY {
                edit.panX = nx
                edit.panY = ny
                onEditChanged?(edit)
            }
        default:
            isInteracting = false
            setNeedsDisplay()
        }
    }

    @objc private func handlePinch(_ g: UIPinchGestureRecognizer) {
        if lookTouchActive { return }
        switch g.state {
        case .began:
            isInteracting = true
            pinchStartZoom = edit.zoom
            setNeedsDisplay()
        case .changed:
            let nextZ = max(1.0, min(4.0, pinchStartZoom * g.scale))
            if abs(nextZ - edit.zoom) > 0.002 {
                edit.zoom = nextZ
                onEditChanged?(edit)
            }
        default:
            isInteracting = false
            setNeedsDisplay()
        }
    }

    @objc private func handleDoubleTap(_ g: UITapGestureRecognizer) {
        if lookTouchActive { return }
        if edit.zoom > 1.15 {
            edit.zoom = 1.0
            edit.panX = 0.0
            edit.panY = 0.0
        } else {
            edit.zoom = 1.85
        }
        onEditChanged?(edit)
    }

    override func draw(_ rect: CGRect) {
        guard let ctx = UIGraphicsGetCurrentContext(), let orig = baseImage else { return }
        computeCropRect()

        let activeImg = comparingOriginal ? orig : (tonedImage ?? orig)
        let activeEdit = comparingOriginal ? PhotoEdit(aspectKey: edit.aspectKey) : edit

        // 1. Draw full transformed photo lightly for outside-frame context
        PhotoEditRenderer.drawTransformed(activeImg, in: cropRect, ctx: ctx, edit: activeEdit, clipToRect: false)

        // 2. Dim outside crop rect
        ctx.setFillColor(UIColor.black.withAlphaComponent(0.72).cgColor)
        ctx.fill(CGRect(x: 0, y: 0, width: bounds.width, height: cropRect.minY))
        ctx.fill(CGRect(x: 0, y: cropRect.maxY, width: bounds.width, height: bounds.height - cropRect.maxY))
        ctx.fill(CGRect(x: 0, y: cropRect.minY, width: cropRect.minX, height: cropRect.height))
        ctx.fill(CGRect(x: cropRect.maxX, y: cropRect.minY, width: bounds.width - cropRect.maxX, height: cropRect.height))

        // 3. Draw crisp photo clipped inside crop rect + live PNG overlay frame
        PhotoEditRenderer.drawTransformed(activeImg, in: cropRect, ctx: ctx, edit: activeEdit, clipToRect: true)
        drawLook(ctx, toned: activeImg)
        if !comparingOriginal, let ov = overlayImage {
            ctx.saveGState()
            ctx.clip(to: cropRect)
            ov.draw(in: cropRect)
            ctx.restoreGState()
        }

        // 4. Snapseed 3x3 rule-of-thirds grid + corner crop brackets
        let gridAlpha: CGFloat = isInteracting ? 0.65 : 0.28
        ctx.setStrokeColor(UIColor.white.withAlphaComponent(gridAlpha).cgColor)
        ctx.setLineWidth(1.0)
        let tw = cropRect.width / 3.0
        let th = cropRect.height / 3.0
        for k in 1...2 {
            let gx = cropRect.minX + tw * CGFloat(k)
            let gy = cropRect.minY + th * CGFloat(k)
            ctx.move(to: CGPoint(x: gx, y: cropRect.minY))
            ctx.addLine(to: CGPoint(x: gx, y: cropRect.maxY))
            ctx.move(to: CGPoint(x: cropRect.minX, y: gy))
            ctx.addLine(to: CGPoint(x: cropRect.maxX, y: gy))
        }
        ctx.strokePath()

        ctx.setStrokeColor(UIColor.white.cgColor)
        ctx.setLineWidth(1.5)
        ctx.stroke(cropRect)

        // Bright L-brackets on all 4 corners
        let arm: CGFloat = 22.0
        ctx.setLineWidth(3.5)
        ctx.setLineCap(.round)
        let l = cropRect.minX, t = cropRect.minY, r = cropRect.maxX, b = cropRect.maxY
        let lines: [(CGPoint, CGPoint)] = [
            (CGPoint(x: l, y: t), CGPoint(x: l + arm, y: t)),
            (CGPoint(x: l, y: t), CGPoint(x: l, y: t + arm)),
            (CGPoint(x: r - arm, y: t), CGPoint(x: r, y: t)),
            (CGPoint(x: r, y: t), CGPoint(x: r, y: t + arm)),
            (CGPoint(x: l, y: b), CGPoint(x: l + arm, y: b)),
            (CGPoint(x: l, y: b - arm), CGPoint(x: l, y: b)),
            (CGPoint(x: r - arm, y: b), CGPoint(x: r, y: b)),
            (CGPoint(x: r, y: b - arm), CGPoint(x: r, y: b))
        ]
        for (p1, p2) in lines {
            ctx.move(to: p1)
            ctx.addLine(to: p2)
        }
        ctx.strokePath()
        drawMaskGuides(ctx)
    }
}

// MARK: - "✨ Skin & Masks" (mirrors Android RovingSkinMasks.kt)

/**
 * Skin tone enhance + Lightroom-style masks for the roving phone editor. The look is JSON in the laptop Photographer Desk's
 * own format (PhotoEdit.deskLook): { "skb": 35, ..., "mk": [ { "t": "r", "a": { "b": 20 }, "x": 0.5, ... } ] }
 * (protected/src/ui/desk-masks.js). While editing, positions are 0..1 of the upright photo; when sent to the desk they are
 * moved onto the sent (cropped) photo and ride in a JPEG comment "PB4U-LOOK1:{json}". The laptop applies the real look;
 * the phone shows a close preview, and the phone's own prints do not include it.
 */
enum DeskLook {
    static let skinKeys: [(String, String, Int, Int)] = [
        ("skr", "Skin range (narrow ↔ wide)", -50, 50), ("skh", "Skin hue (pinker ↔ golden)", -50, 50),
        ("sksa", "Skin saturation", -100, 50), ("skb", "Skin luminance (darker ↔ brighter)", -50, 100),
        ("sks", "Texture (smooth pores)", 0, 100), ("skc", "Clarity (soft glow)", 0, 100), ("skrd", "Even out redness", 0, 100)
    ]
    static let maskKeys: [(String, String, Int, Int)] = [
        ("b", "Exposure", -60, 60), ("c", "Contrast", -50, 50), ("hi", "Highlights", -100, 40), ("sh", "Shadows", -40, 100),
        ("w", "Warmth (cool ↔ warm)", -50, 50), ("s", "Saturation", -100, 60), ("sp", "Sharpness", 0, 100), ("n", "Soften (smooth)", 0, 100)
    ]
    static let maxMasks = 8

    static func parse(_ json: String) -> [String: Any] {
        guard !json.isEmpty, let d = json.data(using: .utf8),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [:] }
        return o
    }
    static func serialize(_ o: [String: Any]) -> String {
        var o = o
        if let mk = o["mk"] as? [[String: Any]], mk.isEmpty { o.removeValue(forKey: "mk") }
        if o.isEmpty { return "" }
        guard let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) else { return "" }
        return s
    }
    static func int(_ v: Any?, _ def: Int = 0) -> Int {
        if let n = v as? NSNumber { return n.intValue }
        return def
    }
    static func dbl(_ v: Any?, _ def: Double) -> Double {
        if let n = v as? NSNumber { return n.doubleValue }
        return def
    }
    static func masks(_ o: [String: Any]) -> [[String: Any]] { return (o["mk"] as? [[String: Any]]) ?? [] }

    static func skinActive(_ o: [String: Any]) -> Bool {
        return ["skb", "sks", "skc", "skh", "sksa", "skrd"].contains { int(o[$0]) != 0 }
    }
    static func maskName(_ m: [String: Any]) -> String {
        switch m["t"] as? String ?? "" {
        case "p": return int(m["i"]) != 0 ? "Background" : "Person"
        case "b": return "Brush"
        case "r": return "Radial"
        case "l": return "Linear"
        case "c": return "Colour"
        case "y": return "Brightness"
        default: return "Mask"
        }
    }
    static func maskEffective(_ m: [String: Any]) -> Bool {
        let a = (m["a"] as? [String: Any]) ?? [:]
        if !maskKeys.contains(where: { int(a[$0.0]) != 0 }) { return false }
        switch m["t"] as? String ?? "" {
        case "c": return (m["col"] as? [Any])?.count == 3
        case "b":
            if int(m["i"]) != 0 { return true }
            return ((m["s"] as? [[Any]]) ?? []).contains { $0.count > 2 && int($0[2]) == 0 }
        case "p", "r", "l", "y": return true
        default: return false
        }
    }
    static func hasLook(_ json: String) -> Bool {
        if json.isEmpty { return false }
        let o = parse(json)
        return skinActive(o) || masks(o).contains(where: maskEffective)
    }
    /// For "apply this tone to all new shots": brush / radial / linear belong to one photo.
    static func forNewShots(_ json: String) -> String {
        if json.isEmpty { return "" }
        var o = parse(json)
        o["mk"] = masks(o).filter { !["b", "r", "l"].contains($0["t"] as? String ?? "") }
        return serialize(o)
    }

    /// Same mapping as PhotoEditRenderer.drawTransformed: upright-photo pixels -> rect.
    static func photoTransform(srcW: CGFloat, srcH: CGFloat, rect: CGRect, edit: PhotoEdit) -> CGAffineTransform {
        let srcW = max(1, srcW), srcH = max(1, srcH)
        let dstW = max(1.0, rect.width), dstH = max(1.0, rect.height)
        let rot = ((edit.rotate90 % 360) + 360) % 360
        let swapped = (rot == 90 || rot == 270)
        let effW = swapped ? srcH : srcW, effH = swapped ? srcW : srcH
        let coverScale = max(dstW / effW, dstH / effH)
        let rad = abs(edit.straightenDeg) * .pi / 180.0
        let s: CGFloat = rad > 0.0001 ? sin(rad) : 0.0
        let c: CGFloat = rad > 0.0001 ? cos(rad) : 1.0
        let needW = dstW * c + dstH * s, needH = dstW * s + dstH * c
        let boost: CGFloat = rad > 0.0001 ? max(needW / max(1.0, effW * coverScale), needH / max(1.0, effH * coverScale), 1.0) : 1.0
        let total = coverScale * boost * max(1.0, min(4.0, edit.zoom))
        let maxPanX = max(0.0, (effW * total - needW) * 0.5), maxPanY = max(0.0, (effH * total - needH) * 0.5)
        let tx = max(-1.0, min(1.0, edit.panX)) * maxPanX, ty = max(-1.0, min(1.0, edit.panY)) * maxPanY
        var t = CGAffineTransform.identity.translatedBy(x: rect.midX, y: rect.midY)
        if abs(edit.straightenDeg) > 0.01 { t = t.rotated(by: edit.straightenDeg * .pi / 180.0) }
        t = t.translatedBy(x: tx, y: ty).scaledBy(x: total, y: total)
        if rot != 0 { t = t.rotated(by: CGFloat(rot) * .pi / 180.0) }
        if edit.flipH { t = t.scaledBy(x: -1, y: 1) }
        return t.translatedBy(x: -srcW * 0.5, y: -srcH * 0.5)
    }

    private static func r4(_ v: CGFloat) -> Double { return (Double(v) * 10000).rounded() / 10000 }

    /// The look for the desk: only what changes something, positions moved onto the sent photo (out size).
    static func forDesk(_ json: String, edit: PhotoEdit, src: CGSize, out: CGSize, cropped: Bool) -> String {
        guard hasLook(json) else { return "" }
        let o = parse(json)
        var res: [String: Any] = [:]
        for k in skinKeys { let v = int(o[k.0]); if v != 0 { res[k.0] = v } }
        let sw = max(1, src.width), sh = max(1, src.height), ow = max(1, out.width), oh = max(1, out.height)
        let t = cropped ? photoTransform(srcW: sw, srcH: sh, rect: CGRect(x: 0, y: 0, width: ow, height: oh), edit: edit)
                        : CGAffineTransform(scaleX: ow / sw, y: oh / sh)
        let scale = sqrt(abs(t.a * t.d - t.b * t.c))
        let rot = ((edit.rotate90 % 360) + 360) % 360
        let swapped = cropped && (rot == 90 || rot == 270)
        func pt(_ x: Double, _ y: Double) -> CGPoint {
            let p = CGPoint(x: CGFloat(x) * sw, y: CGFloat(y) * sh).applying(t)
            return CGPoint(x: p.x / ow, y: p.y / oh)
        }
        var outMk: [[String: Any]] = []
        for m in masks(o).prefix(maxMasks) where maskEffective(m) {
            var c = m
            switch m["t"] as? String ?? "" {
            case "r":
                let p = pt(dbl(m["x"], 0.5), dbl(m["y"], 0.5))
                let ax = CGFloat(dbl(m["rx"], 0.2)) * sw * scale, ay = CGFloat(dbl(m["ry"], 0.2)) * sh * scale
                c["x"] = r4(p.x); c["y"] = r4(p.y)
                c["rx"] = r4((swapped ? ay : ax) / ow); c["ry"] = r4((swapped ? ax : ay) / oh)
            case "l":
                let a = pt(dbl(m["x0"], 0.5), dbl(m["y0"], 0)), b = pt(dbl(m["x1"], 0.5), dbl(m["y1"], 0.5))
                c["x0"] = r4(a.x); c["y0"] = r4(a.y); c["x1"] = r4(b.x); c["y1"] = r4(b.y)
            case "b":
                let rk = max(sw, sh) * scale / max(ow, oh)
                c["s"] = ((m["s"] as? [[Any]]) ?? []).compactMap { st -> [Any]? in
                    guard st.count >= 5 else { return nil }
                    var ns: [Any] = [r4(CGFloat(dbl(st[0], 0.04)) * rk), int(st[1], 50), int(st[2])]
                    var k = 3
                    while k + 1 < st.count { let p = pt(dbl(st[k], 0), dbl(st[k + 1], 0)); ns.append(r4(p.x)); ns.append(r4(p.y)); k += 2 }
                    return ns
                }
            default: break
            }
            outMk.append(c)
        }
        if !outMk.isEmpty { res["mk"] = outMk }
        return serialize(res)
    }

    /// Puts "PB4U-LOOK1:{look}" in a JPEG comment after the APP segments (EXIF stays first).
    static func embedInJpeg(_ jpeg: Data, look: String) -> Data {
        let b = [UInt8](jpeg)
        guard !look.isEmpty, b.count > 4, b[0] == 0xFF, b[1] == 0xD8,
              let payload = ("PB4U-LOOK1:" + look).data(using: .isoLatin1), payload.count < 65000 else { return jpeg }
        var i = 2
        while i + 4 <= b.count && b[i] == 0xFF {
            let mk = b[i + 1]
            if mk < 0xE0 || mk > 0xEF { break }
            let len = (Int(b[i + 2]) << 8) | Int(b[i + 3])
            if len < 2 || i + 2 + len > b.count { break }
            i += 2 + len
        }
        let segLen = payload.count + 2
        var out = Data(b[0..<i])
        out.append(contentsOf: [0xFF, 0xFE, UInt8(segLen >> 8), UInt8(segLen & 0xFF)])
        out.append(payload)
        out.append(contentsOf: b[i...])
        return out
    }

    /// Upright pixel size of an image file or data (EXIF orientations 5-8 turn it).
    static func uprightSize(_ source: CGImageSource?) -> CGSize {
        guard let s = source, let p = CGImageSourceCopyPropertiesAtIndex(s, 0, nil) as? [CFString: Any] else { return .zero }
        let w = CGFloat(int(p[kCGImagePropertyPixelWidth])), h = CGFloat(int(p[kCGImagePropertyPixelHeight]))
        let o = int(p[kCGImagePropertyOrientation], 1)
        return (5...8).contains(o) ? CGSize(width: h, height: w) : CGSize(width: w, height: h)
    }

    // MARK: preview (close, not exact: the laptop renders)

    /// The desk's deskSkinWeight: 0..1 how much this colour is skin.
    static func skinWeight(_ r: Int, _ g: Int, _ b: Int, _ rng: Int) -> Float {
        if r <= g || r <= b { return 0 }
        let mn = min(g, b)
        let ch = Float(r - mn)
        if ch < 8 { return 0 }
        let f: Float = 1 + Float(max(-50, min(50, rng))) / 100
        let fr = Float(r), fg = Float(g), fb = Float(b)
        let y: Float = 0.299 * fr + 0.587 * fg + 0.114 * fb
        let ylo: Float = 40 - (f - 1) * 30
        if y < ylo || y > 248 { return 0 }
        let hue: Float = 60 * Float(g - b) / ch
        let hLo: Float = 8 * f
        let hCore: Float = 32 + (f - 1) * 10
        let hFall: Float = 6 * f
        var wh: Float = 0
        if hue < 0 {
            if hue > -hLo { wh = 1 + hue / hLo }
        } else if hue <= hCore {
            wh = 1
        } else if hue < hCore + hFall {
            wh = (hCore + hFall - hue) / hFall
        }
        if wh <= 0 { return 0 }
        let sat: Float = ch / Float(r)
        let sMin: Float = 0.05 / f
        let sFull: Float = 0.1 / f
        let sTop: Float = 0.6 + (f - 1) * 0.4
        var ws: Float = 1
        if sat < sFull { ws = max(0, (sat - sMin) / (sFull - sMin)) }
        else if sat > sTop { ws = max(0, (sTop + 0.12 - sat) / 0.12) }
        var wy: Float = 1
        if y < ylo + 30 { wy = (y - ylo) / 30 } else if y > 235 { wy = (248 - y) / 13 }
        return wh * ws * wy
    }

    /// A small RGBA copy (long side 512) of the upright photo: masks and skin are found on it. Row 0 = top.
    struct Small { let w: Int; let h: Int; let px: [UInt8] }
    static func small(_ img: UIImage) -> Small? {
        let k = min(1, 512 / max(img.size.width, img.size.height))
        let w = max(2, Int(img.size.width * k)), h = max(2, Int(img.size.height * k))
        let fmt = UIGraphicsImageRendererFormat.default(); fmt.scale = 1; fmt.opaque = true
        guard let cg = UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: fmt).image(actions: { _ in
            img.draw(in: CGRect(x: 0, y: 0, width: w, height: h))
        }).cgImage else { return nil }
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              ctx.bytesPerRow == w * 4 else { return nil }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        guard let raw = ctx.data else { return nil }
        let px = [UInt8](UnsafeBufferPointer(start: raw.bindMemory(to: UInt8.self, capacity: w * h * 4), count: w * h * 4))
        return Small(w: w, h: h, px: px)
    }

    private static func lumaY(_ r: Float, _ g: Float, _ b: Float) -> Float { return 0.299 * r + 0.587 * g + 0.114 * b }
    private static func chromaB(_ r: Float, _ g: Float, _ b: Float) -> Float { let x: Float = -0.1687 * r - 0.3313 * g; return x + 0.5 * b }
    private static func chromaR(_ r: Float, _ g: Float, _ b: Float) -> Float { let x: Float = 0.5 * r - 0.4187 * g; return x - 0.0813 * b }
    private static func smooth(_ a: Float, _ b: Float, _ x: Float) -> Float { let t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

    /// Grey mask (white = in the mask) at the small size, row 0 = top. kind "skin" uses skinRange. nil = nothing to show.
    static func maskImage(_ m: [String: Any], _ s: Small, skinRange: Int = 0) -> CGImage? {
        let w = s.w, h = s.h
        var g = [UInt8](repeating: 0, count: w * h)
        let t = m["t"] as? String ?? ""
        switch t {
        case "skin", "c", "y":
            if t == "c" && (m["col"] as? [Any])?.count != 3 { return nil }
            let col = (m["col"] as? [Any]) ?? [0, 0, 0]
            let tr = Float(int(col[0])), tg = Float(int(col[1])), tb = Float(int(col[2]))
            let tY: Float = lumaY(tr, tg, tb), tCb: Float = chromaB(tr, tg, tb), tCr: Float = chromaR(tr, tg, tb)
            let tol: Float = 6 + Float(int(m["tol"], 30)) * 0.9
            let soft: Float = 10 + tol * 0.5
            let lo = Float(int(m["lo"], 70)), hi = Float(int(m["hi"], 100))
            for i in 0..<(w * h) {
                let r = Int(s.px[i * 4]), gg = Int(s.px[i * 4 + 1]), b = Int(s.px[i * 4 + 2])
                let v: Float
                if t == "skin" { v = skinWeight(r, gg, b, skinRange) }
                else if t == "c" {
                    let fr = Float(r), fg = Float(gg), fb = Float(b)
                    let dy: Float = (lumaY(fr, fg, fb) - tY) * 0.35
                    let dcb: Float = chromaB(fr, fg, fb) - tCb
                    let dcr: Float = chromaR(fr, fg, fb) - tCr
                    let dist: Float = (dy * dy + dcb * dcb + dcr * dcr).squareRoot()
                    v = 1 - smooth(tol, tol + soft, dist)
                } else {
                    let y: Float = lumaY(Float(r), Float(gg), Float(b)) / 2.55
                    v = smooth(lo - 6, lo, y) * (1 - smooth(hi, hi + 6, y))
                }
                g[i] = UInt8(max(0, min(255, v * 255)))
            }
        case "r", "l", "b":
            guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue),
                  ctx.bytesPerRow == w else { return nil }
            ctx.setFillColor(gray: 0, alpha: 1); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
            ctx.translateBy(x: 0, y: CGFloat(h)); ctx.scaleBy(x: 1, y: -1)     // y down, like the photo
            let W = CGFloat(w), H = CGFloat(h)
            let gray = CGColorSpaceCreateDeviceGray()
            if t == "r" {
                let inner = CGFloat(max(0, min(0.995, 1 - Double(int(m["f"], 50)) / 100)))
                guard let grad = CGGradient(colorSpace: gray, colorComponents: [1, 1, 1, 1, 0, 1], locations: [0, inner, 1], count: 3) else { return nil }
                ctx.saveGState()
                ctx.translateBy(x: CGFloat(dbl(m["x"], 0.5)) * W, y: CGFloat(dbl(m["y"], 0.5)) * H)
                ctx.scaleBy(x: max(0.5, CGFloat(dbl(m["rx"], 0.2)) * W), y: max(0.5, CGFloat(dbl(m["ry"], 0.2)) * H))
                ctx.drawRadialGradient(grad, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: 1, options: [])
                ctx.restoreGState()
            } else if t == "l" {
                guard let grad = CGGradient(colorSpace: gray, colorComponents: [1, 1, 0, 1], locations: [0, 1], count: 2) else { return nil }
                ctx.drawLinearGradient(grad, start: CGPoint(x: CGFloat(dbl(m["x0"], 0.5)) * W, y: CGFloat(dbl(m["y0"], 0)) * H),
                                       end: CGPoint(x: CGFloat(dbl(m["x1"], 0.5)) * W, y: CGFloat(dbl(m["y1"], 0.5)) * H),
                                       options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
            } else {
                let L = max(W, H), off = (W + H) * 2 + 400
                ctx.setLineCap(.round); ctx.setLineJoin(.round)
                for st in (m["s"] as? [[Any]]) ?? [] where st.count >= 5 {
                    let r = CGFloat(dbl(st[0], 0.04)) * L, blur = r * CGFloat(int(st[1], 50)) / 100
                    let shade: CGFloat = int(st[2]) != 0 ? 0 : 1
                    ctx.setStrokeColor(gray: shade, alpha: 1); ctx.setLineWidth(max(1, r * 2))
                    // Soft edge: draw the stroke off the canvas and let its blurred shadow land here.
                    let dx: CGFloat = blur > 0.5 ? off : 0
                    if blur > 0.5 { ctx.setShadow(offset: CGSize(width: off, height: 0), blur: blur, color: CGColor(gray: shade, alpha: 1)) }
                    else { ctx.setShadow(offset: .zero, blur: 0, color: nil) }
                    ctx.beginPath()
                    ctx.move(to: CGPoint(x: CGFloat(dbl(st[3], 0)) * W - dx, y: CGFloat(dbl(st[4], 0)) * H))
                    if st.count <= 5 { ctx.addLine(to: CGPoint(x: CGFloat(dbl(st[3], 0)) * W - dx + 0.01, y: CGFloat(dbl(st[4], 0)) * H)) }
                    var k = 5
                    while k + 1 < st.count { ctx.addLine(to: CGPoint(x: CGFloat(dbl(st[k], 0)) * W - dx, y: CGFloat(dbl(st[k + 1], 0)) * H)); k += 2 }
                    ctx.strokePath()
                }
            }
            guard let raw = ctx.data else { return nil }
            g = [UInt8](UnsafeBufferPointer(start: raw.bindMemory(to: UInt8.self, capacity: w * h), count: w * h))
        default:
            return nil      // "p": the people are found by the laptop's AI
        }
        if int(m["i"]) != 0 { for i in 0..<g.count { g[i] = 255 - g[i] } }
        guard let prov = CGDataProvider(data: Data(g) as CFData) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue), provider: prov, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }

    private static let ciCtx = CIContext(options: nil)

    /// A close colour preview of a mask's sliders (or the skin sliders with skin = true), applied to img.
    static func adjusted(_ img: UIImage, _ a: [String: Any], skin: Bool) -> UIImage? {
        guard let cg = img.cgImage else { return nil }
        var ci = CIImage(cgImage: cg)
        let gain: Double, con: Double, sat: Double, off: Double, rMul: Double, gMul: Double, bMul: Double
        if skin {
            let lum = Double(int(a["skb"])), hue = Double(int(a["skh"])), s = Double(int(a["sksa"])), red = Double(int(a["skrd"]))
            gain = 1 + lum / 280; off = lum * 0.12 / 255; con = 1
            let satRaw: Double = 1 + s / 100 - red / 400
            sat = max(0, min(2, satRaw))
            let gold: Double = max(0, hue) / 50
            let pink: Double = max(0, -hue) / 50
            rMul = 1 + 0.03 * gold + 0.03 * pink
            let gBase: Double = 1 + 0.02 * gold - 0.05 * pink
            gMul = gBase + red / 1200
            bMul = 1 - 0.08 * gold + 0.02 * pink
        } else {
            let b = Double(int(a["b"])), c = Double(int(a["c"])), hi = Double(int(a["hi"])), sh = Double(int(a["sh"])), w = Double(int(a["w"])), s = Double(int(a["s"]))
            let ev: Double = b / 60 * 0.9
            gain = pow(2.0, ev) * (1 + hi / 400); con = 1 + c / 100; sat = max(0, min(2, 1 + s / 100))
            let hiCut: Double = hi < 0 ? 0 : hi * 0.2
            off = (sh * 0.35 - hiCut) / 255
            rMul = 1 + w / 150; gMul = 1; bMul = 1 - w / 150
        }
        if let f = CIFilter(name: "CIColorControls") {
            f.setValue(ci, forKey: kCIInputImageKey); f.setValue(sat, forKey: kCIInputSaturationKey); f.setValue(con, forKey: kCIInputContrastKey)
            if let o = f.outputImage { ci = o }
        }
        if let f = CIFilter(name: "CIColorMatrix") {
            f.setValue(ci, forKey: kCIInputImageKey)
            f.setValue(CIVector(x: CGFloat(gain * rMul), y: 0, z: 0, w: 0), forKey: "inputRVector")
            f.setValue(CIVector(x: 0, y: CGFloat(gain * gMul), z: 0, w: 0), forKey: "inputGVector")
            f.setValue(CIVector(x: 0, y: 0, z: CGFloat(gain * bMul), w: 0), forKey: "inputBVector")
            f.setValue(CIVector(x: CGFloat(off), y: CGFloat(off), z: CGFloat(off), w: 0), forKey: "inputBiasVector")
            if let o = f.outputImage { ci = o }
        }
        guard let out = ciCtx.createCGImage(ci, from: CGRect(x: 0, y: 0, width: cg.width, height: cg.height)) else { return nil }
        return UIImage(cgImage: out)
    }

    static func blurred(_ img: UIImage) -> UIImage? {
        guard let cg = img.cgImage, let f = CIFilter(name: "CIGaussianBlur") else { return nil }
        f.setValue(CIImage(cgImage: cg).clampedToExtent(), forKey: kCIInputImageKey)
        f.setValue(max(2.0, Double(max(cg.width, cg.height)) / 120), forKey: kCIInputRadiusKey)
        guard let o = f.outputImage, let out = ciCtx.createCGImage(o, from: CGRect(x: 0, y: 0, width: cg.width, height: cg.height)) else { return nil }
        return UIImage(cgImage: out)
    }
}
