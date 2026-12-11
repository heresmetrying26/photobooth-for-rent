import UIKit
import CoreGraphics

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

        addGestureRecognizer(pan)
        addGestureRecognizer(pinch)
        addGestureRecognizer(dblTap)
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
    }
}
