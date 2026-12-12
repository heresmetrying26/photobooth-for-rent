import UIKit
import CoreGraphics
import CoreImage
import ImageIO

/// A laptop Photographer Desk "My preset" (from /rove-state editPresets): desk slider keys b, c, hi, sh, wh, bk, tmp, tnt, w, vib, s, cla, dhz, vig, grn, m*h/s/l, skb, …
struct DeskEditPreset: Equatable {
    let id: String
    let name: String
    let adj: [String: Int]
}

// MARK: - Lightroom-Style Develop Engine (mirrors protected/src/camera/develop-engine.js)

enum RovingDevelopEngine {

    struct SliderSpec {
        let key: String
        let label: String
        let minVal: Int
        let maxVal: Int
        let leftHex: String?
        let rightHex: String?
    }

    struct LookPreset {
        let key: String
        let name: String
        let adj: [String: Int]
    }

    struct LumaMap {
        let w: Int
        let h: Int
        let data: [UInt8]
    }

    struct RgbHistogram {
        let r: [Int]
        let g: [Int]
        let b: [Int]
        let luma: [Int]
        let maxVal: Int
        let clipDark: Bool
        let clipBright: Bool
    }

    static let mixCodes: [String] = ["r", "o", "y", "g", "a", "b", "p", "m"]
    static let mixNames: [String] = ["Red", "Orange", "Yellow", "Green", "Aqua", "Blue", "Purple", "Magenta"]
    static let mixHex: [String] = ["#EF4444", "#F97316", "#EAB308", "#22C55E", "#06B6D4", "#3B82F6", "#A855F7", "#EC4899"]
    private static let cen: [Float] = [0, 30, 60, 120, 180, 240, 270, 300]
    private static let spl: [Float] = [60, 30, 30, 60, 60, 60, 30, 30]
    private static let spr: [Float] = [30, 30, 60, 60, 60, 30, 30, 60]
    private static let mapSide: Int = 160
    private static let srgbSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

    static let lightSliders: [SliderSpec] = [
        SliderSpec(key: "b", label: "Exposure", minVal: -60, maxVal: 60, leftHex: nil, rightHex: nil),
        SliderSpec(key: "c", label: "Contrast", minVal: -50, maxVal: 50, leftHex: nil, rightHex: nil),
        SliderSpec(key: "hi", label: "Highlights", minVal: -100, maxVal: 40, leftHex: nil, rightHex: nil),
        SliderSpec(key: "sh", label: "Shadows", minVal: -40, maxVal: 100, leftHex: nil, rightHex: nil),
        SliderSpec(key: "wh", label: "Whites", minVal: -100, maxVal: 100, leftHex: nil, rightHex: nil),
        SliderSpec(key: "bk", label: "Blacks", minVal: -100, maxVal: 100, leftHex: nil, rightHex: nil)
    ]

    static let colorSliders: [SliderSpec] = [
        SliderSpec(key: "tmp", label: "Temp", minVal: -100, maxVal: 100, leftHex: "#3B82F6", rightHex: "#F59E0B"),
        SliderSpec(key: "tnt", label: "Tint", minVal: -100, maxVal: 100, leftHex: "#22C55E", rightHex: "#EC4899"),
        SliderSpec(key: "w", label: "Warmth", minVal: -50, maxVal: 50, leftHex: "#38BDF8", rightHex: "#FB923C"),
        SliderSpec(key: "vib", label: "Vibrance", minVal: -100, maxVal: 100, leftHex: "#64748B", rightHex: "#F97316"),
        SliderSpec(key: "s", label: "Saturation", minVal: -100, maxVal: 60, leftHex: "#64748B", rightHex: "#EF4444")
    ]

    static let effectsSliders: [SliderSpec] = [
        SliderSpec(key: "cla", label: "Clarity", minVal: -100, maxVal: 100, leftHex: nil, rightHex: nil),
        SliderSpec(key: "dhz", label: "Dehaze", minVal: -100, maxVal: 100, leftHex: nil, rightHex: nil),
        SliderSpec(key: "vig", label: "Vignette", minVal: -100, maxVal: 100, leftHex: nil, rightHex: nil),
        SliderSpec(key: "grn", label: "Grain", minVal: 0, maxVal: 100, leftHex: nil, rightHex: nil)
    ]

    static let builtinLooks: [LookPreset] = [
        LookPreset(key: "none", name: "Original", adj: [:]),
        LookPreset(key: "vivid", name: "Vivid", adj: ["c": 8, "vib": 32, "cla": 14]),
        LookPreset(key: "soft_airy", name: "Soft & airy", adj: ["b": 14, "c": -10, "hi": -18, "sh": 20, "dhz": -14]),
        LookPreset(key: "moody", name: "Moody", adj: ["b": -6, "c": 16, "bk": -14, "s": -14, "vig": -30]),
        LookPreset(key: "film", name: "Film", adj: ["c": -6, "w": 8, "s": -10, "bk": 10, "grn": 26]),
        LookPreset(key: "airy", name: "Bright & Airy", adj: ["b": 20, "c": 6, "sh": 26, "s": 8, "w": 6]),
        LookPreset(key: "pop", name: "Event Pop", adj: ["b": 8, "c": 18, "sh": 14, "vib": 24, "cla": 10]),
        LookPreset(key: "warm", name: "Warm Glow", adj: ["b": 8, "w": 24, "s": 10]),
        LookPreset(key: "cool", name: "Cool Crisp", adj: ["c": 10, "tmp": -16, "w": -14]),
        LookPreset(key: "bw", name: "B&W", adj: ["c": 16, "s": -100])
    ]

    static func rangeFor(_ key: String) -> (Int, Int) {
        switch key {
        case "b": return (-60, 60)
        case "c": return (-50, 50)
        case "hi": return (-100, 40)
        case "sh": return (-40, 100)
        case "w": return (-50, 50)
        case "s": return (-100, 60)
        case "grn": return (0, 100)
        default: return (-100, 100)
        }
    }

    static func clampKey(_ key: String, _ v: Int) -> Int {
        let r = rangeFor(key)
        return max(r.0, min(r.1, v))
    }

    static func scaleAdj(_ base: [String: Int], amountPct: Int) -> [String: Int] {
        if base.isEmpty || amountPct == 0 { return [:] }
        let f = Double(max(0, min(150, amountPct))) / 100.0
        var out: [String: Int] = [:]
        for (k, v) in base {
            let scaled = clampKey(k, Int((Double(v) * f).rounded()))
            if scaled != 0 { out[k] = scaled }
        }
        return out
    }

    private struct Params {
        let hasExp: Bool
        let g: Float
        let sh: Float
        let hi: Float
        let wh: Float
        let bk: Float
        let cf: Float
        let sf: Float
        let vib: Float
        let wo: Float
        let hasWb: Bool
        let wbR: Float
        let wbG: Float
        let wbB: Float
        let cla: Float
        let dhz: Float
        let vig: Float
        let grn: Float
        let needMap: Bool
        let mh: [Float]
        let ms: [Float]
        let ml: [Float]
        let mixOn: Bool

        init(adj: [String: Int]) {
            let bVal = adj["b"] ?? 0
            hasExp = bVal != 0
            let expPow = (Double(bVal) / 32.0) * 1.15
            g = hasExp ? Float(pow(2.0, expPow)) : 1.0
            sh = Float(adj["sh"] ?? 0) / 100.0
            hi = Float(adj["hi"] ?? 0) / 100.0
            wh = Float(adj["wh"] ?? 0) / 100.0
            bk = Float(adj["bk"] ?? 0) / 100.0
            cf = 1.0 + Float(adj["c"] ?? 0) / 100.0
            sf = 1.0 + Float(adj["s"] ?? 0) / 100.0
            vib = Float(adj["vib"] ?? 0) / 100.0
            wo = Float(adj["w"] ?? 0) * 0.4 / 255.0

            let tmp = Float(adj["tmp"] ?? 0) / 100.0
            let tnt = Float(adj["tnt"] ?? 0) / 100.0
            hasWb = tmp != 0 || tnt != 0
            let gr: Float = 1.0 + 0.28 * tmp + 0.12 * tnt
            let gg: Float = 1.0 - 0.30 * tnt
            let gb: Float = 1.0 - 0.28 * tmp + 0.12 * tnt
            let luma: Float = max(0.001, 0.2126 * gr + 0.7152 * gg + 0.0722 * gb)
            wbR = gr / luma
            wbG = gg / luma
            wbB = gb / luma

            cla = Float(adj["cla"] ?? 0) / 100.0
            dhz = Float(adj["dhz"] ?? 0) / 100.0
            vig = Float(adj["vig"] ?? 0) / 100.0
            grn = max(0.0, Float(adj["grn"] ?? 0) / 100.0)
            needMap = cla != 0 || dhz != 0

            var hArr = [Float](repeating: 0, count: 8)
            var sArr = [Float](repeating: 0, count: 8)
            var lArr = [Float](repeating: 0, count: 8)
            var anyMix = false
            for i in 0..<8 {
                let code = RovingDevelopEngine.mixCodes[i]
                let hv = Float(adj["m\(code)h"] ?? 0) / 100.0
                let sv = Float(adj["m\(code)s"] ?? 0) / 100.0
                let lv = Float(adj["m\(code)l"] ?? 0) / 100.0
                hArr[i] = hv
                sArr[i] = sv
                lArr[i] = lv
                if hv != 0 || sv != 0 || lv != 0 { anyMix = true }
            }
            mh = hArr; ms = sArr; ml = lArr; mixOn = anyMix
        }

        var isActive: Bool {
            return hasExp || sh != 0 || hi != 0 || wh != 0 || bk != 0 || cf != 1.0 ||
                sf != 1.0 || vib != 0 || wo != 0 || hasWb || cla != 0 || dhz != 0 ||
                vig != 0 || grn > 0 || mixOn
        }
    }

    private static func clamp01(_ v: Float) -> Float {
        if v < 0 { return 0 }
        if v > 1 { return 1 }
        return v
    }

    private static func smooth(_ a: Float, _ b: Float, _ x: Float) -> Float {
        let t = clamp01((x - a) / (b - a))
        return t * t * (3.0 - 2.0 * t)
    }

    private static func wbVal(_ v: Int, _ gain: Float) -> Float {
        let norm = max(0.0, Double(v) / 255.0)
        let lin = min(1.0, pow(norm, 2.2) * Double(gain))
        return Float(pow(lin, 1.0 / 2.2) * 255.0)
    }

    private static func toneCurve(_ tIn: Float, _ p: Params) -> Float {
        var t = tIn
        if p.hasExp {
            t = (t * p.g) / (1.0 + t * (p.g - 1.0))
        }
        if p.sh != 0 {
            let inv = Double(max(0.0, 1.0 - t))
            let shAdd = Double(p.sh) * 0.48 * pow(inv, 2.2) * (1.0 - exp(Double(-t * 14.0)))
            t += Float(shAdd)
        }
        if p.hi != 0 {
            t += p.hi * 0.30 * (t * t) * (1.0 - t * 0.15)
        }
        if p.wh != 0 {
            t += p.wh * 0.30 * t * t * t
        }
        if p.bk != 0 {
            let inv = max(0.0, 1.0 - t)
            t += p.bk * 0.20 * inv * inv * inv
        }
        t = clamp01(t)
        if p.cf != 1.0 {
            t = (t - 0.5) * p.cf + 0.5
        }
        return clamp01(t)
    }

    private static func hue2rgb(_ p: Float, _ q: Float, _ tIn: Float) -> Float {
        let t = tIn - floor(tIn)
        if t < 1.0 / 6.0 { return p + (q - p) * 6.0 * t }
        if t < 0.5 { return q }
        if t < 2.0 / 3.0 { return p + (q - p) * (2.0 / 3.0 - t) * 6.0 }
        return p
    }

    private static func applyMixer(_ c0: inout Float, _ c1: inout Float, _ c2: inout Float, _ p: Params) {
        let r = c0, g = c1, b = c2
        let mx = max(r, max(g, b))
        let mn = min(r, min(g, b))
        let d = mx - mn
        if d <= 1e-6 { return }
        var l = (mx + mn) * 0.5
        var s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn)
        var h: Float
        if mx == r {
            h = ((g - b) / d + (g < b ? 6.0 : 0.0)) * 60.0
        } else if mx == g {
            h = ((b - r) / d + 2.0) * 60.0
        } else {
            h = ((r - g) / d + 4.0) * 60.0
        }
        var dh: Float = 0, ds: Float = 0, dl: Float = 0
        for i in 0..<8 {
            var e = h - cen[i]
            e -= 360.0 * floor((e + 180.0) / 360.0)
            let w: Float = e < 0 ? (1.0 + e / spl[i]) : (1.0 - e / spr[i])
            if w > 0 {
                dh += w * p.mh[i]
                ds += w * p.ms[i]
                dl += w * p.ml[i]
            }
        }
        let sw = min(1.0, s * 4.0)
        h += dh * 30.0 * sw
        s = clamp01(s * (1.0 + ds * sw))
        let lWeight = min(1.0, 4.0 * l * (1.0 - l))
        l = clamp01(l + dl * 0.3 * sw * lWeight)
        let hn = h / 360.0
        let q = l < 0.5 ? l * (1.0 + s) : (l + s - l * s)
        let pp = 2.0 * l - q
        c0 = hue2rgb(pp, q, hn + 1.0 / 3.0)
        c1 = hue2rgb(pp, q, hn)
        c2 = hue2rgb(pp, q, hn - 1.0 / 3.0)
    }

    static func buildLumaMap(for image: UIImage) -> LumaMap? {
        guard let cg = image.cgImage else { return nil }
        let w = cg.width, h = cg.height
        let k = min(1.0, Double(mapSide) / Double(max(1, max(w, h))))
        let mw = max(2, Int((Double(w) * k).rounded()))
        let mh = max(2, Int((Double(h) * k).rounded()))
        var buf = [UInt8](repeating: 0, count: mw * mh * 4)
        guard let ctx = CGContext(
            data: &buf, width: mw, height: mh, bitsPerComponent: 8, bytesPerRow: mw * 4,
            space: srgbSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: mw, height: mh))
        var a = [Float](repeating: 0, count: mw * mh)
        var bb = [Float](repeating: 0, count: mw * mh)
        for i in 0..<(mw * mh) {
            let p4 = i * 4
            let rv = Float(buf[p4]), gv = Float(buf[p4 + 1]), bv = Float(buf[p4 + 2])
            a[i] = 0.299 * rv + 0.587 * gv + 0.114 * bv
        }
        boxBlur(a, &bb, mw, mh, 3)
        boxBlur(bb, &a, mw, mh, 3)
        var out = [UInt8](repeating: 0, count: mw * mh)
        for i in 0..<(mw * mh) {
            out[i] = UInt8(max(0, min(255, Int(a[i].rounded()))))
        }
        return LumaMap(w: mw, h: mh, data: out)
    }

    private static func boxBlur(_ src: [Float], _ dst: inout [Float], _ w: Int, _ h: Int, _ r: Int) {
        var tmp = [Float](repeating: 0, count: w * h)
        let n = Float(2 * r + 1)
        for y in 0..<h {
            let row = y * w
            for x in 0..<w {
                var sum: Float = 0
                for k in -r...r {
                    let xx = max(0, min(w - 1, x + k))
                    sum += src[row + xx]
                }
                tmp[row + x] = sum / n
            }
        }
        for y in 0..<h {
            for x in 0..<w {
                var sum: Float = 0
                for k in -r...r {
                    let yy = max(0, min(h - 1, y + k))
                    sum += tmp[yy * w + x]
                }
                dst[y * w + x] = sum / n
            }
        }
    }

    private static func sampleMap(_ m: LumaMap, _ u: Float, _ v: Float) -> Float {
        let fx = max(0.0, min(Float(m.w - 1), u * Float(m.w) - 0.5))
        let fy = max(0.0, min(Float(m.h - 1), v * Float(m.h) - 0.5))
        let x0 = Int(fx), y0 = Int(fy)
        let x1 = x0 + 1 < m.w ? x0 + 1 : x0
        let y1 = y0 + 1 < m.h ? y0 + 1 : y0
        let tx = fx - Float(x0), ty = fy - Float(y0)
        let d00 = Float(m.data[y0 * m.w + x0])
        let d10 = Float(m.data[y0 * m.w + x1])
        let d01 = Float(m.data[y1 * m.w + x0])
        let d11 = Float(m.data[y1 * m.w + x1])
        let top = d00 + (d10 - d00) * tx
        let bot = d01 + (d11 - d01) * tx
        return (top + (bot - top) * ty) / 255.0
    }

    private static func grainHash(_ x: Int, _ y: Int) -> Float {
        var a = Float(x) * 0.1031
        var b = Float(y) * 0.1031
        var c = Float(x) * 0.1031
        a -= floor(a); b -= floor(b); c -= floor(c)
        let dd = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33)
        a += dd; b += dd; c += dd
        let r = (a + b) * c
        return r - floor(r)
    }

    static func apply(to image: UIImage, adj: [String: Int], cachedMap: LumaMap? = nil) -> UIImage {
        let p = Params(adj: adj)
        guard p.isActive, let cg = image.cgImage else { return image }
        let w = cg.width, h = cg.height
        let bytesPerRow = w * 4
        var buf = [UInt8](repeating: 0, count: h * bytesPerRow)
        guard let ctx = CGContext(
            data: &buf, width: w, height: h, bitsPerComponent: 8, bytesPerRow: bytesPerRow,
            space: srgbSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return image }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))

        var tR = [Float](repeating: 0, count: 256)
        var tG = [Float](repeating: 0, count: 256)
        var tB = [Float](repeating: 0, count: 256)
        for i in 0...255 {
            let rv = p.hasWb ? wbVal(i, p.wbR) : Float(i)
            let gv = p.hasWb ? wbVal(i, p.wbG) : Float(i)
            let bv = p.hasWb ? wbVal(i, p.wbB) : Float(i)
            tR[i] = toneCurve(rv / 255.0, p)
            tG[i] = toneCurve(gv / 255.0, p)
            tB[i] = toneCurve(bv / 255.0, p)
        }

        let map: LumaMap? = p.needMap ? (cachedMap ?? buildLumaMap(for: image)) : nil
        let gs = max(1, Int((Double(max(w, h)) / 1800.0).rounded()))
        let grnAmt = p.grn * 0.18
        var vx: [Float] = []
        if p.vig != 0 {
            vx = [Float](repeating: 0, count: w)
            for x in 0..<w {
                let dx = ((Float(x) + 0.5) / Float(w) - 0.5) * 2.0
                vx[x] = dx * dx
            }
        }
        let invW: Float = 1.0 / Float(w)
        let invH: Float = 1.0 / Float(h)

        for y in 0..<h {
            let vv = (Float(y) + 0.5) * invH
            let dyv = (vv - 0.5) * 2.0
            let dy2 = dyv * dyv
            let cy = p.grn > 0 ? (y / gs) : 0
            let rowOff = y * bytesPerRow
            for x in 0..<w {
                let idx = rowOff + x * 4
                let rIn = Int(buf[idx])
                let gIn = Int(buf[idx + 1])
                let bIn = Int(buf[idx + 2])
                var c0 = tR[rIn]
                var c1 = tG[gIn]
                var c2 = tB[bIn]

                if let m = map {
                    let bm = sampleMap(m, (Float(x) + 0.5) * invW, vv)
                    if p.cla != 0 {
                        let lIn = (0.299 * Float(rIn) + 0.587 * Float(gIn) + 0.114 * Float(bIn)) / 255.0
                        let lt = 0.299 * c0 + 0.587 * c1 + 0.114 * c2
                        let mid = min(1.0, 4.0 * lt * (1.0 - lt))
                        let dc = p.cla * 0.8 * (lIn - bm) * mid
                        c0 += dc; c1 += dc; c2 += dc
                    }
                    if p.dhz > 0 {
                        let k = p.dhz * 0.3 * bm
                        let ik = 1.0 / max(0.05, 1.0 - k)
                        let sf2 = 1.0 + 0.3 * p.dhz
                        c0 = (c0 - k) * ik; c1 = (c1 - k) * ik; c2 = (c2 - k) * ik
                        let yl = 0.299 * c0 + 0.587 * c1 + 0.114 * c2
                        c0 = yl + (c0 - yl) * sf2; c1 = yl + (c1 - yl) * sf2; c2 = yl + (c2 - yl) * sf2
                    } else if p.dhz < 0 {
                        let fog = 0.72 + 0.25 * bm
                        let fa = -p.dhz * 0.35
                        c0 += (fog - c0) * fa; c1 += (fog - c1) * fa; c2 += (fog - c2) * fa
                    }
                    c0 = clamp01(c0); c1 = clamp01(c1); c2 = clamp01(c2)
                }

                if p.mixOn {
                    applyMixer(&c0, &c1, &c2, p)
                }
                if p.sf != 1.0 {
                    let yl = 0.299 * c0 + 0.587 * c1 + 0.114 * c2
                    c0 = yl + (c0 - yl) * p.sf; c1 = yl + (c1 - yl) * p.sf; c2 = yl + (c2 - yl) * p.sf
                }
                if p.vib != 0 {
                    let mx = max(c0, max(c1, c2))
                    let mn = min(c0, min(c1, c2))
                    let st: Float = mx > 0 ? (mx - mn) / mx : 0
                    let f: Float = p.vib > 0 ? (1.0 + p.vib * (1.0 - min(st, 1.0))) : (1.0 + p.vib)
                    let yl = 0.299 * c0 + 0.587 * c1 + 0.114 * c2
                    c0 = yl + (c0 - yl) * f; c1 = yl + (c1 - yl) * f; c2 = yl + (c2 - yl) * f
                }
                if p.wo != 0 {
                    c0 += p.wo
                    c2 -= p.wo
                }
                if p.vig != 0 {
                    let dist = (vx[x] + dy2).squareRoot() / 1.41421356
                    let mv = smooth(0.30, 1.0, dist)
                    let vm = p.vig * 0.75 * mv
                    c0 = clamp01(c0); c1 = clamp01(c1); c2 = clamp01(c2)
                    if p.vig < 0 {
                        let k = 1.0 + vm
                        c0 *= k; c1 *= k; c2 *= k
                    } else {
                        c0 += (1.0 - c0) * vm; c1 += (1.0 - c1) * vm; c2 += (1.0 - c2) * vm
                    }
                }
                if p.grn > 0 {
                    c0 = clamp01(c0); c1 = clamp01(c1); c2 = clamp01(c2)
                    let lum = 0.299 * c0 + 0.587 * c1 + 0.114 * c2
                    let midW: Float = 0.35 + 2.6 * lum * (1.0 - lum)
                    let nz = (grainHash(x / gs, cy) - 0.5) * grnAmt * midW
                    c0 += nz; c1 += nz; c2 += nz
                }
                buf[idx] = UInt8(max(0, min(255, Int(clamp01(c0) * 255.0 + 0.5))))
                buf[idx + 1] = UInt8(max(0, min(255, Int(clamp01(c1) * 255.0 + 0.5))))
                buf[idx + 2] = UInt8(max(0, min(255, Int(clamp01(c2) * 255.0 + 0.5))))
                buf[idx + 3] = 255
            }
        }
        guard let outCg = ctx.makeImage() else { return image }
        return UIImage(cgImage: outCg, scale: image.scale, orientation: image.imageOrientation)
    }

    static func autoFix(for image: UIImage) -> [String: Int] {
        guard let cg = image.cgImage else { return [:] }
        let sw = max(2, min(240, cg.width))
        let sh = max(2, Int((Double(cg.height) * Double(sw) / Double(max(1, cg.width))).rounded()))
        var buf = [UInt8](repeating: 0, count: sw * sh * 4)
        guard let ctx = CGContext(
            data: &buf, width: sw, height: sh, bitsPerComponent: 8, bytesPerRow: sw * 4,
            space: srgbSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return [:] }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: sw, height: sh))

        let n = sw * sh
        var lumas = [Float](repeating: 0, count: n)
        var sumR: Double = 0, sumG: Double = 0, sumB: Double = 0
        var nm = 0
        for i in 0..<n {
            let p4 = i * 4
            let r = Int(buf[p4]), g = Int(buf[p4 + 1]), b = Int(buf[p4 + 2])
            let l = (0.299 * Float(r) + 0.587 * Float(g) + 0.114 * Float(b)) / 255.0
            lumas[i] = l
            let mx = max(r, max(g, b))
            let mn = min(r, min(g, b))
            if l > 0.2 && l < 0.85 && mx > 0 && Float(mx - mn) / Float(mx) < 0.35 {
                sumR += Double(r); sumG += Double(g); sumB += Double(b); nm += 1
            }
        }
        lumas.sort()
        func q(_ pct: Float) -> Float {
            let idx = max(0, min(n - 1, Int((pct * Float(n - 1)).rounded())))
            return lumas[idx]
        }

        let med = q(0.5)
        var best = 0
        var bestErr: Float = 9.0
        var bv = -60
        while bv <= 60 {
            let p0 = Params(adj: ["b": bv])
            let err = abs(toneCurve(med, p0) - 0.46)
            if err < bestErr { bestErr = err; best = bv }
            bv += 2
        }

        let pBest = Params(adj: ["b": best])
        func tBest(_ v: Float) -> Float { return toneCurve(v, pBest) }
        var out: [String: Int] = [:]
        if best != 0 { out["b"] = best }

        var clipHi = 0
        var ci = n - 1
        while ci >= 0 && lumas[ci] > 0.94 { clipHi += 1; ci -= 1 }
        let clipFrac = Float(clipHi) / Float(max(1, n))
        if clipFrac > 0.01 || tBest(q(0.98)) > 0.97 {
            let hi = -Int(min(70.0, 20.0 + clipFrac * 900.0).rounded())
            if hi != 0 { out["hi"] = hi }
        }
        let p25 = tBest(q(0.25))
        if p25 < 0.2 {
            let shVal = Int(min(60.0, (0.2 - p25) * 300.0).rounded())
            if shVal != 0 { out["sh"] = shVal }
        }
        let p995 = tBest(q(0.995))
        if p995 < 0.93 {
            let whVal = max(-40, min(60, Int(((0.96 - p995) * 250.0).rounded())))
            if whVal != 0 { out["wh"] = whVal }
        }
        let p005 = tBest(q(0.005))
        let bkVal = max(-40, min(30, Int(((0.03 - p005) * 400.0).rounded())))
        if bkVal != 0 { out["bk"] = bkVal }

        if tBest(q(0.95)) - tBest(q(0.05)) < 0.55 { out["c"] = 10 }
        if nm > 50 {
            let qb = sumB / max(1.0, sumR)
            let tmp = (qb - 1.0) / (0.28 * (qb + 1.0)) * 100.0 * 0.6
            let m = ((sumR + sumB) * 0.5) / max(1.0, sumG)
            let tnt = (1.0 - m) / 0.30 * 100.0 * 0.5
            if abs(tmp) > 3.0 { out["tmp"] = max(-40, min(40, Int(tmp.rounded()))) }
            if abs(tnt) > 3.0 { out["tnt"] = max(-30, min(30, Int(tnt.rounded()))) }
        }
        out["vib"] = 12
        return out
    }

    static func computeHistogram(for image: UIImage) -> RgbHistogram? {
        guard let cg = image.cgImage else { return nil }
        let sw = max(2, min(140, cg.width))
        let sh = max(2, Int((Double(cg.height) * Double(sw) / Double(max(1, cg.width))).rounded()))
        var buf = [UInt8](repeating: 0, count: sw * sh * 4)
        guard let ctx = CGContext(
            data: &buf, width: sw, height: sh, bitsPerComponent: 8, bytesPerRow: sw * 4,
            space: srgbSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: sw, height: sh))

        let bins = 64
        var rH = [Int](repeating: 0, count: bins)
        var gH = [Int](repeating: 0, count: bins)
        var bH = [Int](repeating: 0, count: bins)
        var yH = [Int](repeating: 0, count: bins)
        let n = sw * sh
        var darkClip = 0, brightClip = 0
        for i in 0..<n {
            let p4 = i * 4
            let r = Int(buf[p4]), g = Int(buf[p4 + 1]), b = Int(buf[p4 + 2])
            let luma = (77 * r + 150 * g + 29 * b) >> 8
            rH[r >> 2] += 1
            gH[g >> 2] += 1
            bH[b >> 2] += 1
            yH[luma >> 2] += 1
            if luma <= 3 { darkClip += 1 }
            if luma >= 252 { brightClip += 1 }
        }
        var mx = 1
        for i in 2..<(bins - 2) {
            if rH[i] > mx { mx = rH[i] }
            if gH[i] > mx { mx = gH[i] }
            if bH[i] > mx { mx = bH[i] }
            if yH[i] > mx { mx = yH[i] }
        }
        let thresh = max(1, Int(Double(n) * 0.025))
        return RgbHistogram(r: rH, g: gH, b: bH, luma: yH, maxVal: mx, clipDark: darkClip > thresh, clipBright: brightClip > thresh)
    }
}

// MARK: - Compact Live RGB Histogram HUD

final class RgbHistogramView: UIView {
    var histogram: RovingDevelopEngine.RgbHistogram? { didSet { setNeedsDisplay() } }

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        isOpaque = false
        layer.cornerRadius = 9
        layer.masksToBounds = true
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    override func draw(_ rect: CGRect) {
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        let w = bounds.width, h = bounds.height
        if w < 10 || h < 10 { return }

        let bgRect = CGRect(x: 0.5, y: 0.5, width: w - 1, height: h - 1)
        let bgPath = UIBezierPath(roundedRect: bgRect, cornerRadius: 9)
        UIColor(red: 0.055, green: 0.055, blue: 0.078, alpha: 0.78).setFill()
        bgPath.fill()
        UIColor.white.withAlphaComponent(0.28).setStroke()
        bgPath.lineWidth = 1
        bgPath.stroke()

        let padX: CGFloat = 5, padY: CGFloat = 5
        let plotW = max(1, w - padX * 2)
        let plotH = max(1, h - padY * 2)

        ctx.setStrokeColor(UIColor.white.withAlphaComponent(0.15).cgColor)
        ctx.setLineWidth(1)
        for q in 1...3 {
            let gx = padX + plotW * (CGFloat(q) / 4.0)
            ctx.move(to: CGPoint(x: gx, y: padY))
            ctx.addLine(to: CGPoint(x: gx, y: padY + plotH))
        }
        ctx.strokePath()

        guard let hist = histogram else { return }
        let bins = hist.r.count
        let denom = CGFloat(max(1, hist.maxVal))

        func drawChannel(_ arr: [Int], color: UIColor, fill: Bool) {
            let path = UIBezierPath()
            if fill { path.move(to: CGPoint(x: padX, y: padY + plotH)) }
            for i in 0..<bins {
                let x = padX + (CGFloat(i) / CGFloat(bins - 1)) * plotW
                let norm = max(0, min(1, CGFloat(arr[i]) / denom))
                let y = padY + plotH * (1.0 - norm)
                if !fill && i == 0 { path.move(to: CGPoint(x: x, y: y)) }
                else { path.addLine(to: CGPoint(x: x, y: y)) }
            }
            if fill {
                path.addLine(to: CGPoint(x: padX + plotW, y: padY + plotH))
                path.close()
                color.setFill()
                path.fill()
            } else {
                color.setStroke()
                path.lineWidth = 1.25
                path.stroke()
            }
        }

        drawChannel(hist.b, color: UIColor(red: 0.23, green: 0.51, blue: 0.96, alpha: 0.48), fill: true)
        drawChannel(hist.g, color: UIColor(red: 0.13, green: 0.77, blue: 0.37, alpha: 0.45), fill: true)
        drawChannel(hist.r, color: UIColor(red: 0.94, green: 0.27, blue: 0.27, alpha: 0.48), fill: true)
        drawChannel(hist.luma, color: UIColor.white.withAlphaComponent(0.85), fill: false)

        UIColor(red: 0.96, green: 0.62, blue: 0.04, alpha: 1).setFill()
        if hist.clipDark {
            ctx.fillEllipse(in: CGRect(x: padX + 2, y: padY + 2, width: 5, height: 5))
        }
        if hist.clipBright {
            ctx.fillEllipse(in: CGRect(x: w - padX - 7, y: padY + 2, width: 5, height: 5))
        }
    }
}

// MARK: - Lightroom-Style Bipolar / Color-Gradient Touch Slider

final class StudioSliderRow: UIView {
    let minVal: Int
    let maxVal: Int
    let defaultVal: Int
    private let unitSuffix: String
    private let onChange: (Int, Bool) -> Void
    private let onRelease: () -> Void

    private let titleLabel = UILabel()
    private let resetBtn = UIButton(type: .system)
    private let valueLabel = UILabel()
    private let trackView: BipolarTrackView

    private(set) var value: Int

    init(
        title: String,
        minVal: Int,
        maxVal: Int,
        defaultVal: Int = 0,
        unitSuffix: String = "",
        leftColor: UIColor? = nil,
        rightColor: UIColor? = nil,
        accentColor: UIColor = UIColor(red: 0.90, green: 0.91, blue: 0.92, alpha: 1),
        onChange: @escaping (Int, Bool) -> Void,
        onRelease: @escaping () -> Void = {}
    ) {
        self.minVal = minVal
        self.maxVal = maxVal
        self.defaultVal = defaultVal
        self.unitSuffix = unitSuffix
        self.value = defaultVal
        self.onChange = onChange
        self.onRelease = onRelease
        self.trackView = BipolarTrackView(minVal: minVal, maxVal: maxVal, defaultVal: defaultVal, leftColor: leftColor, rightColor: rightColor, accentColor: accentColor)
        super.init(frame: .zero)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 2
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)

        let hdr = UIStackView()
        hdr.axis = .horizontal
        hdr.alignment = .center
        hdr.spacing = 6

        titleLabel.text = title
        titleLabel.font = .boldSystemFont(ofSize: 12)
        titleLabel.textColor = UIColor(red: 0.87, green: 0.86, blue: 0.91, alpha: 1)

        resetBtn.setTitle("↺", for: .normal)
        resetBtn.titleLabel?.font = .boldSystemFont(ofSize: 13)
        resetBtn.setTitleColor(UIColor(red: 0.61, green: 0.59, blue: 0.66, alpha: 1), for: .normal)
        resetBtn.addTarget(self, action: #selector(resetTapped), for: .touchUpInside)
        resetBtn.setContentHuggingPriority(.required, for: .horizontal)

        valueLabel.font = .monospacedDigitSystemFont(ofSize: 11.5, weight: .bold)
        valueLabel.textAlignment = .right
        valueLabel.setContentHuggingPriority(.required, for: .horizontal)
        valueLabel.widthAnchor.constraint(greaterThanOrEqualToConstant: 40).isActive = true

        hdr.addArrangedSubview(titleLabel)
        hdr.addArrangedSubview(resetBtn)
        hdr.addArrangedSubview(valueLabel)
        stack.addArrangedSubview(hdr)

        trackView.heightAnchor.constraint(equalToConstant: 32).isActive = true
        trackView.onValue = { [weak self] v in
            guard let self = self else { return }
            self.value = v
            self.updateReadout()
            self.onChange(v, true)
        }
        trackView.onEnd = { [weak self] in self?.onRelease() }
        stack.addArrangedSubview(trackView)

        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -3)
        ])
        updateReadout()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    func setValue(_ v: Int, notify: Bool = false) {
        let clamped = max(minVal, min(maxVal, v))
        value = clamped
        trackView.currentVal = clamped
        updateReadout()
        if notify { onChange(clamped, true) }
    }

    @objc private func resetTapped() {
        setValue(defaultVal, notify: true)
        onRelease()
    }

    private func formatVal(_ v: Int) -> String {
        if !unitSuffix.isEmpty { return "\(v)\(unitSuffix)" }
        if minVal < 0 && v > 0 { return "+\(v)" }
        return "\(v)"
    }

    private func updateReadout() {
        let active = value != defaultVal
        valueLabel.text = formatVal(value)
        valueLabel.textColor = active ? .white : UIColor(red: 0.56, green: 0.54, blue: 0.61, alpha: 1)
        resetBtn.alpha = active ? 1.0 : 0.0
        resetBtn.isEnabled = active
    }

    private final class BipolarTrackView: UIView, UIGestureRecognizerDelegate {
        let minVal: Int
        let maxVal: Int
        let defaultVal: Int
        let leftColor: UIColor?
        let rightColor: UIColor?
        let accentColor: UIColor
        var currentVal: Int { didSet { setNeedsDisplay() } }
        var onValue: ((Int) -> Void)?
        var onEnd: (() -> Void)?
        private var panGesture: UIPanGestureRecognizer!

        init(minVal: Int, maxVal: Int, defaultVal: Int, leftColor: UIColor?, rightColor: UIColor?, accentColor: UIColor) {
            self.minVal = minVal
            self.maxVal = maxVal
            self.defaultVal = defaultVal
            self.leftColor = leftColor
            self.rightColor = rightColor
            self.accentColor = accentColor
            self.currentVal = defaultVal
            super.init(frame: .zero)
            backgroundColor = .clear
            isOpaque = false
            isExclusiveTouch = true

            let dbl = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap))
            dbl.numberOfTapsRequired = 2
            addGestureRecognizer(dbl)

            let tap = UITapGestureRecognizer(target: self, action: #selector(handleSingleTap(_:)))
            tap.require(toFail: dbl)
            addGestureRecognizer(tap)

            let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
            pan.maximumNumberOfTouches = 1
            pan.delegate = self
            panGesture = pan
            addGestureRecognizer(pan)
        }

        required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

        override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            if gestureRecognizer === panGesture, let pan = gestureRecognizer as? UIPanGestureRecognizer {
                let vel = pan.velocity(in: self)
                return abs(vel.x) >= abs(vel.y) * 0.6
            }
            return true
        }

        @objc private func handleDoubleTap() {
            currentVal = defaultVal
            onValue?(defaultVal)
            onEnd?()
        }

        @objc private func handleSingleTap(_ g: UITapGestureRecognizer) {
            updateX(g.location(in: self).x)
            onEnd?()
        }

        @objc private func handlePan(_ g: UIPanGestureRecognizer) {
            switch g.state {
            case .began, .changed:
                updateX(g.location(in: self).x)
            case .ended, .cancelled, .failed:
                onEnd?()
            default:
                break
            }
        }

        private func updateX(_ x: CGFloat) {
            let pad: CGFloat = 12
            let span = max(1, bounds.width - pad * 2)
            let frac = max(0, min(1, (x - pad) / span))
            var next = Int((Double(minVal) + Double(frac) * Double(maxVal - minVal)).rounded())
            if minVal < defaultVal && maxVal > defaultVal && abs(next - defaultVal) <= 1 {
                next = defaultVal
            }
            if next != currentVal {
                currentVal = next
                onValue?(next)
            }
        }

        override func draw(_ rect: CGRect) {
            guard let ctx = UIGraphicsGetCurrentContext() else { return }
            let w = bounds.width, h = bounds.height
            if w < 10 || h < 6 { return }
            let pad: CGFloat = 12
            let trackH: CGFloat = 4.5
            let cy = h * 0.5
            let left = pad
            let span = max(1, w - pad * 2)
            let range = CGFloat(max(1, maxVal - minVal))
            let barRect = CGRect(x: left, y: cy - trackH * 0.5, width: span, height: trackH)
            let barPath = UIBezierPath(roundedRect: barRect, cornerRadius: trackH * 0.5)

            if let lc = leftColor, let rc = rightColor,
               let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [lc.cgColor, rc.cgColor] as CFArray, locations: [0, 1]) {
                ctx.saveGState()
                ctx.addPath(barPath.cgPath)
                ctx.clip()
                ctx.drawLinearGradient(grad, start: CGPoint(x: left, y: cy), end: CGPoint(x: left + span, y: cy), options: [])
                ctx.restoreGState()
            } else {
                UIColor(red: 0.165, green: 0.165, blue: 0.22, alpha: 1).setFill()
                barPath.fill()
            }

            let valFrac = CGFloat(currentVal - minVal) / range
            let tx = left + span * valFrac
            let defFrac = CGFloat(defaultVal - minVal) / range
            let cx = left + span * defFrac

            if leftColor == nil && rightColor == nil {
                let fL = min(cx, tx)
                let fR = max(cx, tx)
                if fR - fL > 1 {
                    let fillR = CGRect(x: fL, y: cy - trackH * 0.5, width: fR - fL, height: trackH)
                    accentColor.setFill()
                    UIBezierPath(roundedRect: fillR, cornerRadius: trackH * 0.5).fill()
                }
            }

            if minVal < defaultVal && maxVal > defaultVal {
                UIColor(red: 0.42, green: 0.40, blue: 0.48, alpha: 1).setFill()
                ctx.fillEllipse(in: CGRect(x: cx - 2.5, y: cy - 2.5, width: 5, height: 5))
            }

            let thumbR: CGFloat = 9
            let thumbRect = CGRect(x: tx - thumbR, y: cy - thumbR, width: thumbR * 2, height: thumbR * 2)
            UIColor.white.setFill()
            ctx.fillEllipse(in: thumbRect)
            UIColor(red: 0.08, green: 0.08, blue: 0.11, alpha: 1).setStroke()
            ctx.setLineWidth(2)
            ctx.strokeEllipse(in: thumbRect)
        }
    }
}

/**
 * Non-destructive per-shot edit model shared between iOS Lightroom-style editor,
 * 300 DPI CoreGraphics print compositor, and Laptop Desk sync (mirrors Android PhotoEdit).
 */
struct PhotoEdit: Equatable {
    var zoom: CGFloat = 1.0              // 1.0 .. 4.0
    var panX: CGFloat = 0.0              // -1.0 .. +1.0
    var panY: CGFloat = 0.0              // -1.0 .. +1.0
    var rotate90: Int = 0                // 0, 90, 180, 270
    var straightenDeg: CGFloat = 0.0     // -15.0 .. +15.0
    var flipH: Bool = false
    var aspectKey: String = "frame"      // "frame", "4x6", "2x6", "5x7", "1x1", "3x4", "16x9"
    var exposure: Int = 0                // -60 .. +60 (b)
    var contrast: Int = 0                // -50 .. +50 (c)
    var shadows: Int = 0                 // -40 .. +100 (sh)
    var saturation: Int = 0              // -100 .. +60 (s)
    var warmth: Int = 0                  // -50 .. +50 (w)
    var presetKey: String = "none"
    var deskPresetId: String = ""
    var deskLook: String = ""

    // Full Lightroom Develop fields
    var highlights: Int = 0              // -100 .. +40 (hi)
    var whites: Int = 0                  // -100 .. +100 (wh)
    var blacks: Int = 0                  // -100 .. +100 (bk)
    var temp: Int = 0                    // -100 .. +100 (tmp)
    var tint: Int = 0                    // -100 .. +100 (tnt)
    var vibrance: Int = 0                // -100 .. +100 (vib)
    var clarity: Int = 0                 // -100 .. +100 (cla)
    var dehaze: Int = 0                  // -100 .. +100 (dhz)
    var vignette: Int = 0                // -100 .. +100 (vig)
    var grain: Int = 0                   // 0 .. +100 (grn)
    var hsl: [String: Int] = [:]         // mrh..mml
    var presetAmount: Int = 100          // 0 .. 150
    var presetBase: [String: Int] = [:]

    static func isDeskPresetId(_ s: String) -> Bool {
        return s.range(of: "^p[A-Za-z0-9]{6,24}$", options: .regularExpression) != nil
    }

    var laptopPresetId: String {
        return (presetKey == "desk" && presetAmount == 100 && PhotoEdit.isDeskPresetId(deskPresetId)) ? deskPresetId : ""
    }

    func toAdjMap() -> [String: Int] {
        var m: [String: Int] = [:]
        if exposure != 0 { m["b"] = exposure }
        if contrast != 0 { m["c"] = contrast }
        if highlights != 0 { m["hi"] = highlights }
        if shadows != 0 { m["sh"] = shadows }
        if whites != 0 { m["wh"] = whites }
        if blacks != 0 { m["bk"] = blacks }
        if temp != 0 { m["tmp"] = temp }
        if tint != 0 { m["tnt"] = tint }
        if warmth != 0 { m["w"] = warmth }
        if vibrance != 0 { m["vib"] = vibrance }
        if saturation != 0 { m["s"] = saturation }
        if clarity != 0 { m["cla"] = clarity }
        if dehaze != 0 { m["dhz"] = dehaze }
        if vignette != 0 { m["vig"] = vignette }
        if grain > 0 { m["grn"] = grain }
        for (k, v) in hsl where v != 0 { m[k] = v }
        return m
    }

    func valueOf(_ key: String) -> Int {
        switch key {
        case "b": return exposure
        case "c": return contrast
        case "hi": return highlights
        case "sh": return shadows
        case "wh": return whites
        case "bk": return blacks
        case "tmp": return temp
        case "tnt": return tint
        case "w": return warmth
        case "vib": return vibrance
        case "s": return saturation
        case "cla": return clarity
        case "dhz": return dehaze
        case "vig": return vignette
        case "grn": return grain
        default: return hsl[key] ?? 0
        }
    }

    func withValue(_ key: String, _ rawVal: Int) -> PhotoEdit {
        var c = self
        let v = RovingDevelopEngine.clampKey(key, rawVal)
        c.presetKey = "custom"
        c.deskPresetId = ""
        switch key {
        case "b": c.exposure = v
        case "c": c.contrast = v
        case "hi": c.highlights = v
        case "sh": c.shadows = v
        case "wh": c.whites = v
        case "bk": c.blacks = v
        case "tmp": c.temp = v
        case "tnt": c.tint = v
        case "w": c.warmth = v
        case "vib": c.vibrance = v
        case "s": c.saturation = v
        case "cla": c.clarity = v
        case "dhz": c.dehaze = v
        case "vig": c.vignette = v
        case "grn": c.grain = v
        default:
            if v == 0 { c.hsl.removeValue(forKey: key) } else { c.hsl[key] = v }
        }
        return c
    }

    func withAdjMap(
        _ adj: [String: Int],
        nextPresetKey: String = "custom",
        nextDeskPresetId: String = "",
        nextAmount: Int = 100,
        nextBase: [String: Int] = [:]
    ) -> PhotoEdit {
        var c = self
        func g(_ k: String) -> Int { return RovingDevelopEngine.clampKey(k, adj[k] ?? 0) }
        c.exposure = g("b")
        c.contrast = g("c")
        c.highlights = g("hi")
        c.shadows = g("sh")
        c.whites = g("wh")
        c.blacks = g("bk")
        c.temp = g("tmp")
        c.tint = g("tnt")
        c.warmth = g("w")
        c.vibrance = g("vib")
        c.saturation = g("s")
        c.clarity = g("cla")
        c.dehaze = g("dhz")
        c.vignette = g("vig")
        c.grain = g("grn")
        var nextHsl: [String: Int] = [:]
        for code in RovingDevelopEngine.mixCodes {
            for ch in ["h", "s", "l"] {
                let k = "m\(code)\(ch)"
                let v = max(-100, min(100, adj[k] ?? 0))
                if v != 0 { nextHsl[k] = v }
            }
        }
        c.hsl = nextHsl
        c.presetKey = nextPresetKey
        c.deskPresetId = nextDeskPresetId
        c.presetAmount = max(0, min(150, nextAmount))
        c.presetBase = nextBase
        return c
    }

    func withDeskPreset(_ p: DeskEditPreset) -> PhotoEdit {
        let skipSkin: Set<String> = ["skb", "sks", "skc", "skh", "sksa", "skrd", "skr"]
        var base: [String: Int] = [:]
        for (k, v) in p.adj where v != 0 && !skipSkin.contains(k) {
            base[k] = v
        }
        return withAdjMap(base, nextPresetKey: "desk", nextDeskPresetId: p.id, nextAmount: 100, nextBase: base)
    }

    func withPreset(_ key: String) -> PhotoEdit {
        guard let look = RovingDevelopEngine.builtinLooks.first(where: { $0.key == key }), look.key != "none" else {
            return resetTone()
        }
        return withAdjMap(look.adj, nextPresetKey: look.key, nextDeskPresetId: "", nextAmount: 100, nextBase: look.adj)
    }

    func withPresetAmount(_ amountPct: Int) -> PhotoEdit {
        let clamped = max(0, min(150, amountPct))
        if presetBase.isEmpty {
            var c = self; c.presetAmount = clamped; return c
        }
        let scaled = RovingDevelopEngine.scaleAdj(presetBase, amountPct: clamped)
        return withAdjMap(
            scaled,
            nextPresetKey: presetKey,
            nextDeskPresetId: clamped == 100 ? deskPresetId : "",
            nextAmount: clamped,
            nextBase: presetBase
        )
    }

    var hasCropEdits: Bool {
        zoom > 1.005 || abs(panX) > 0.002 || abs(panY) > 0.002 ||
            (rotate90 % 360) != 0 || abs(straightenDeg) > 0.05 || flipH || aspectKey != "frame"
    }

    var hasToneEdits: Bool {
        if exposure != 0 || contrast != 0 || highlights != 0 || shadows != 0 { return true }
        if whites != 0 || blacks != 0 || temp != 0 || tint != 0 || warmth != 0 { return true }
        if vibrance != 0 || saturation != 0 || clarity != 0 || dehaze != 0 || vignette != 0 || grain > 0 { return true }
        return hsl.values.contains { $0 != 0 }
    }

    var hasAnyEdits: Bool { hasCropEdits || hasToneEdits }

    var hasVisualEdits: Bool { hasAnyEdits || DeskLook.hasLook(deskLook) }

    func toneSignature() -> String {
        var parts = [
            "\(exposure)", "\(contrast)", "\(highlights)", "\(shadows)", "\(whites)", "\(blacks)",
            "\(temp)", "\(tint)", "\(warmth)", "\(vibrance)", "\(saturation)",
            "\(clarity)", "\(dehaze)", "\(vignette)", "\(grain)"
        ]
        if !hsl.isEmpty {
            let sorted = hsl.keys.sorted()
            for k in sorted {
                let v = hsl[k] ?? 0
                if v != 0 { parts.append("\(k)=\(v)") }
            }
        }
        return parts.joined(separator: "|")
    }

    func resetCrop() -> PhotoEdit {
        var c = self
        c.zoom = 1.0; c.panX = 0.0; c.panY = 0.0
        c.rotate90 = 0; c.straightenDeg = 0.0; c.flipH = false; c.aspectKey = "frame"
        return c
    }

    func resetTone() -> PhotoEdit {
        var c = self
        c.exposure = 0; c.contrast = 0; c.highlights = 0; c.shadows = 0
        c.whites = 0; c.blacks = 0; c.temp = 0; c.tint = 0; c.warmth = 0
        c.vibrance = 0; c.saturation = 0; c.clarity = 0; c.dehaze = 0; c.vignette = 0; c.grain = 0
        c.hsl = [:]; c.presetKey = "none"; c.deskPresetId = ""; c.presetAmount = 100; c.presetBase = [:]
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
 * Exact shared geometry + full Lightroom Develop renderer used by both the interactive iOS canvas
 * and the 300 DPI CoreGraphics print compositor.
 */
enum PhotoEditRenderer {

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

    static func bakeTone(image: UIImage, edit: PhotoEdit, cachedMap: RovingDevelopEngine.LumaMap? = nil) -> UIImage {
        guard edit.hasToneEdits else { return image }
        return RovingDevelopEngine.apply(to: image, adj: edit.toAdjMap(), cachedMap: cachedMap)
    }
}

/**
 * Interactive Lightroom / Snapseed Canvas for iOS:
 *   - Coalesced background full Develop engine (fast 540px drag preview + crisp release + histogram callback)
 *   - Press-and-hold directly on photo to compare Original (on non-Crop tabs)
 *   - Draggable Before / After vertical split curtain
 *   - Pinch-zoom, 1-finger pan, double-tap zoom, live PNG frame overlay, and Skin & Masks guides
 */
final class SnapseedCropCanvasView: UIView, UIGestureRecognizerDelegate {

    var baseImage: UIImage? {
        didSet {
            lookSmall = nil; lookCache.removeAll(); lookImgCache.removeAll()
            lumaMap = nil
            dragBaseImage = baseImage.map { Self.makeDragSource($0) }
            tonedCacheKey = ""
            tonedImage = baseImage
            scheduleToneUpdate(fastDrag: false)
            setNeedsDisplay()
        }
    }

    var overlayImage: UIImage? { didSet { setNeedsDisplay() } }
    var paperAspect: CGFloat = 2.0 / 3.0 { didSet { setNeedsDisplay() } }
    var paperIsTwoUp: Bool = false { didSet { setNeedsDisplay() } }

    var cropMode: Bool = false { didSet { setNeedsDisplay() } }
    var splitCompare: Bool = false { didSet { setNeedsDisplay() } }
    var splitPos: CGFloat = 0.5 { didSet { setNeedsDisplay() } }
    var isSliderDragging: Bool = false

    var edit: PhotoEdit = PhotoEdit() {
        didSet {
            let nextSig = edit.toneSignature()
            if nextSig != tonedCacheKey {
                scheduleToneUpdate(fastDrag: isSliderDragging)
            }
            setNeedsDisplay()
        }
    }

    var comparingOriginal: Bool = false { didSet { setNeedsDisplay() } }
    var onEditChanged: ((PhotoEdit) -> Void)?
    var onEditCommit: ((PhotoEdit) -> Void)?
    var onPreviewRendered: ((UIImage) -> Void)?

    // MARK: Skin & Masks preview + touches
    var lookTouchActive = false
    var onLookTouch: ((Int, CGFloat, CGFloat) -> Void)?
    var selectedMask = -1 { didSet { setNeedsDisplay() } }
    var showMaskOverlay = false { didSet { setNeedsDisplay() } }
    var brushRadius: CGFloat = 0.04
    var brushFeather = 50
    var brushHover: CGPoint? { didSet { setNeedsDisplay() } }
    private var lookSmall: DeskLook.Small?
    private var lookCache: [String: CGImage] = [:]
    private var lookImgCache: [String: UIImage] = [:]

    private var dragBaseImage: UIImage?
    private var lumaMap: RovingDevelopEngine.LumaMap?
    private var tonedImage: UIImage?
    private var tonedCacheKey = ""
    private let toneQueue = DispatchQueue(label: "com.photobooth4u.snapseed.tone", qos: .userInteractive)
    private let genLock = NSLock()
    private var toneGen = 0

    private var cropRect: CGRect = .zero
    private var isInteracting = false
    private var draggingSplit = false
    private var holdComparing = false
    private var pinchStartZoom: CGFloat = 1.0
    private var panRecognizer: UIPanGestureRecognizer!
    private var pinchRecognizer: UIPinchGestureRecognizer!
    private var dblTapRecognizer: UITapGestureRecognizer!

    private static func makeDragSource(_ src: UIImage) -> UIImage {
        let longSide = max(src.size.width, src.size.height)
        if longSide <= 540 { return src }
        let k = 540.0 / longSide
        let sz = CGSize(width: max(2, (src.size.width * k).rounded()), height: max(2, (src.size.height * k).rounded()))
        let fmt = UIGraphicsImageRendererFormat.default(); fmt.scale = 1; fmt.opaque = true
        return UIGraphicsImageRenderer(size: sz, format: fmt).image(actions: { _ in
            src.draw(in: CGRect(origin: .zero, size: sz))
        })
    }

    func requestFullQualityRender() {
        isSliderDragging = false
        scheduleToneUpdate(fastDrag: false)
    }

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

    private func drawMasked(_ ctx: CGContext, _ img: UIImage, mask: CGImage, t: CGAffineTransform, size: CGSize, alpha: CGFloat = 1) {
        ctx.saveGState()
        ctx.clip(to: cropRect)
        ctx.concatenate(t)
        ctx.translateBy(x: 0, y: size.height); ctx.scaleBy(x: 1, y: -1)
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
        let tk = edit.toneSignature()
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
            var geo = m; geo.removeValue(forKey: "a"); geo.removeValue(forKey: "amt")
            let gk = DeskLook.serialize(["g": geo])
            guard let mask = lookMask(gk, { DeskLook.maskImage(m, small) }) else { continue }
            let a = (m["a"] as? [String: Any]) ?? [:]
            let amt = CGFloat(max(0, min(100, DeskLook.int(m["amt"], 100)))) / 100.0
            let ak = "m|\(tk)|" + DeskLook.maskKeys.map { "\(DeskLook.int(a[$0.0]))" }.joined(separator: ",")
            if let adj = lookImage(ak, { DeskLook.adjusted(toned, a, skin: false) }) { drawMasked(ctx, adj, mask: mask, t: t, size: size, alpha: amt) }
            let soft = CGFloat(DeskLook.int(a["n"])) / 100 * 0.7 * amt
            if soft > 0.01, let bl = lookImage("blur|\(tk)", { DeskLook.blurred(toned) }) { drawMasked(ctx, bl, mask: mask, t: t, size: size, alpha: soft) }
        }
    }

    private func drawMaskGuides(_ ctx: CGContext) {
        guard !comparingOriginal, selectedMask >= 0, let orig = baseImage else { return }
        let mk = DeskLook.masks(DeskLook.parse(edit.deskLook))
        guard selectedMask < mk.count else { return }
        let m = mk[selectedMask]
        let size = orig.size
        let t = DeskLook.photoTransform(srcW: size.width, srcH: size.height, rect: cropRect, edit: edit)
        if showMaskOverlay {
            if lookSmall == nil { lookSmall = DeskLook.small(orig) }
            var geo = m; geo.removeValue(forKey: "a"); geo.removeValue(forKey: "amt")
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

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(red: 0.035, green: 0.035, blue: 0.051, alpha: 1.0)
        isMultipleTouchEnabled = true
        contentMode = .redraw

        let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
        pan.maximumNumberOfTouches = 2
        pan.delegate = self
        panRecognizer = pan

        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(handlePinch(_:)))
        pinch.delegate = self
        pinchRecognizer = pinch

        let dblTap = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap(_:)))
        dblTap.numberOfTapsRequired = 2
        dblTap.delegate = self
        dblTapRecognizer = dblTap

        let lookTap = UITapGestureRecognizer(target: self, action: #selector(handleLookTap(_:)))
        lookTap.require(toFail: dblTap)

        addGestureRecognizer(pan)
        addGestureRecognizer(pinch)
        addGestureRecognizer(dblTap)
        addGestureRecognizer(lookTap)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        if gestureRecognizer === panRecognizer {
            return splitCompare || lookTouchActive || cropMode
        }
        if gestureRecognizer === pinchRecognizer || gestureRecognizer === dblTapRecognizer {
            return cropMode && !lookTouchActive
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        return true
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesBegan(touches, with: event)
        guard !cropMode, !lookTouchActive, !splitCompare, baseImage != nil else { return }
        holdComparing = true
        comparingOriginal = true
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesEnded(touches, with: event)
        if holdComparing {
            holdComparing = false
            comparingOriginal = false
        }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesCancelled(touches, with: event)
        if holdComparing {
            holdComparing = false
            comparingOriginal = false
        }
    }

    private func scheduleToneUpdate(fastDrag: Bool) {
        guard let srcFull = baseImage else { tonedImage = nil; return }
        let e = edit
        let key = e.toneSignature()
        if !e.hasToneEdits {
            tonedCacheKey = key
            tonedImage = srcFull
            setNeedsDisplay()
            onPreviewRendered?(srcFull)
            return
        }
        let adj = e.toAdjMap()
        let src = fastDrag ? (dragBaseImage ?? srcFull) : srcFull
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

            let needMap = (adj["cla"] ?? 0) != 0 || (adj["dhz"] ?? 0) != 0
            if needMap && self.lumaMap == nil {
                self.lumaMap = RovingDevelopEngine.buildLumaMap(for: srcFull)
            }
            let baked = RovingDevelopEngine.apply(to: src, adj: adj, cachedMap: self.lumaMap)
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.genLock.lock()
                let isLatest = (myGen == self.toneGen)
                self.genLock.unlock()
                if isLatest {
                    self.tonedCacheKey = key
                    self.tonedImage = baked
                    self.setNeedsDisplay()
                    if !fastDrag { self.onPreviewRendered?(baked) }
                }
            }
        }
    }

    private func computeCropRect() {
        let pad: CGFloat = cropMode ? 14 : 8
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
        computeCropRect()

        // 1. Draggable Before/After split curtain
        if splitCompare {
            let loc = g.location(in: self)
            let splitX = cropRect.minX + cropRect.width * splitPos
            switch g.state {
            case .began:
                if abs(loc.x - splitX) <= 34 || !cropMode {
                    draggingSplit = true
                    splitPos = max(0.05, min(0.95, (loc.x - cropRect.minX) / max(1, cropRect.width)))
                    return
                }
            case .changed:
                if draggingSplit {
                    splitPos = max(0.05, min(0.95, (loc.x - cropRect.minX) / max(1, cropRect.width)))
                    return
                }
            default:
                if draggingSplit { draggingSplit = false; return }
            }
        }

        // 2. Mask brush / radial / linear touches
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

        // 3. Crop pan only active on Crop tab
        guard cropMode else { return }
        switch g.state {
        case .began:
            isInteracting = true
            setNeedsDisplay()
        case .changed:
            let delta = g.translation(in: self)
            g.setTranslation(.zero, in: self)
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
            onEditCommit?(edit)
        }
    }

    @objc private func handlePinch(_ g: UIPinchGestureRecognizer) {
        guard cropMode, !lookTouchActive else { return }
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
            onEditCommit?(edit)
        }
    }

    @objc private func handleDoubleTap(_ g: UITapGestureRecognizer) {
        guard cropMode, !lookTouchActive else { return }
        if edit.zoom > 1.15 {
            edit.zoom = 1.0; edit.panX = 0.0; edit.panY = 0.0
        } else {
            edit.zoom = 1.85
        }
        onEditChanged?(edit)
        onEditCommit?(edit)
    }

    private func drawBadge(_ text: String, center: CGPoint) {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: UIFont.boldSystemFont(ofSize: 10.5),
            .foregroundColor: UIColor.white
        ]
        let sz = (text as NSString).size(withAttributes: attrs)
        let pill = CGRect(x: center.x - sz.width * 0.5 - 9, y: center.y - sz.height * 0.5 - 4, width: sz.width + 18, height: sz.height + 8)
        UIColor(red: 0.055, green: 0.055, blue: 0.078, alpha: 0.78).setFill()
        UIBezierPath(roundedRect: pill, cornerRadius: pill.height * 0.5).fill()
        (text as NSString).draw(at: CGPoint(x: center.x - sz.width * 0.5, y: center.y - sz.height * 0.5), withAttributes: attrs)
    }

    override func draw(_ rect: CGRect) {
        guard let ctx = UIGraphicsGetCurrentContext(), let orig = baseImage else { return }
        computeCropRect()

        let activeImg = comparingOriginal ? orig : (tonedImage ?? orig)
        let activeEdit = (comparingOriginal && cropMode) ? PhotoEdit(aspectKey: edit.aspectKey) : edit

        if cropMode {
            PhotoEditRenderer.drawTransformed(activeImg, in: cropRect, ctx: ctx, edit: activeEdit, clipToRect: false)
            ctx.setFillColor(UIColor.black.withAlphaComponent(0.75).cgColor)
            ctx.fill(CGRect(x: 0, y: 0, width: bounds.width, height: cropRect.minY))
            ctx.fill(CGRect(x: 0, y: cropRect.maxY, width: bounds.width, height: bounds.height - cropRect.maxY))
            ctx.fill(CGRect(x: 0, y: cropRect.minY, width: cropRect.minX, height: cropRect.height))
            ctx.fill(CGRect(x: cropRect.maxX, y: cropRect.minY, width: bounds.width - cropRect.maxX, height: cropRect.height))
        }

        if splitCompare && !comparingOriginal {
            let splitX = cropRect.minX + cropRect.width * splitPos
            // Left: Before (Original)
            ctx.saveGState()
            ctx.clip(to: CGRect(x: cropRect.minX, y: cropRect.minY, width: splitX - cropRect.minX, height: cropRect.height))
            PhotoEditRenderer.drawTransformed(orig, in: cropRect, ctx: ctx, edit: edit, clipToRect: true)
            ctx.restoreGState()
            // Right: After (Edited)
            ctx.saveGState()
            ctx.clip(to: CGRect(x: splitX, y: cropRect.minY, width: cropRect.maxX - splitX, height: cropRect.height))
            PhotoEditRenderer.drawTransformed(activeImg, in: cropRect, ctx: ctx, edit: edit, clipToRect: true)
            drawLook(ctx, toned: activeImg)
            ctx.restoreGState()

            if let ov = overlayImage {
                ctx.saveGState(); ctx.clip(to: cropRect); ov.draw(in: cropRect); ctx.restoreGState()
            }

            // Divider + drag knob
            ctx.saveGState()
            ctx.setStrokeColor(UIColor.white.cgColor)
            ctx.setLineWidth(2)
            ctx.setShadow(offset: .zero, blur: 4, color: UIColor.black.withAlphaComponent(0.7).cgColor)
            ctx.move(to: CGPoint(x: splitX, y: cropRect.minY))
            ctx.addLine(to: CGPoint(x: splitX, y: cropRect.maxY))
            ctx.strokePath()
            ctx.restoreGState()

            let kr: CGFloat = 14
            let knob = CGRect(x: splitX - kr, y: cropRect.midY - kr, width: kr * 2, height: kr * 2)
            UIColor(red: 0.08, green: 0.08, blue: 0.11, alpha: 0.92).setFill()
            ctx.fillEllipse(in: knob)
            UIColor.white.setStroke()
            ctx.setLineWidth(2)
            ctx.strokeEllipse(in: knob)
            let kAttrs: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: 10), .foregroundColor: UIColor.white]
            let kSz = ("◀▶" as NSString).size(withAttributes: kAttrs)
            ("◀▶" as NSString).draw(at: CGPoint(x: splitX - kSz.width * 0.5, y: cropRect.midY - kSz.height * 0.5), withAttributes: kAttrs)

            drawBadge("BEFORE", center: CGPoint(x: cropRect.minX + 36, y: cropRect.minY + 18))
            drawBadge("AFTER", center: CGPoint(x: cropRect.maxX - 34, y: cropRect.minY + 18))
        } else {
            PhotoEditRenderer.drawTransformed(activeImg, in: cropRect, ctx: ctx, edit: activeEdit, clipToRect: true)
            drawLook(ctx, toned: activeImg)
            if !comparingOriginal, let ov = overlayImage {
                ctx.saveGState(); ctx.clip(to: cropRect); ov.draw(in: cropRect); ctx.restoreGState()
            }
            if comparingOriginal {
                drawBadge("ORIGINAL", center: CGPoint(x: cropRect.midX, y: cropRect.minY + 20))
            }
        }

        if cropMode {
            let gridAlpha: CGFloat = isInteracting ? 0.65 : 0.28
            ctx.setStrokeColor(UIColor.white.withAlphaComponent(gridAlpha).cgColor)
            ctx.setLineWidth(1.0)
            let tw = cropRect.width / 3.0
            let th = cropRect.height / 3.0
            for k in 1...2 {
                let gx = cropRect.minX + tw * CGFloat(k)
                let gy = cropRect.minY + th * CGFloat(k)
                ctx.move(to: CGPoint(x: gx, y: cropRect.minY)); ctx.addLine(to: CGPoint(x: gx, y: cropRect.maxY))
                ctx.move(to: CGPoint(x: cropRect.minX, y: gy)); ctx.addLine(to: CGPoint(x: cropRect.maxX, y: gy))
            }
            ctx.strokePath()

            ctx.setStrokeColor(UIColor.white.cgColor)
            ctx.setLineWidth(1.5)
            ctx.stroke(cropRect)

            let arm: CGFloat = 20.0
            ctx.setLineWidth(3.0)
            ctx.setLineCap(.round)
            let l = cropRect.minX, t = cropRect.minY, r = cropRect.maxX, b = cropRect.maxY
            let lines: [(CGPoint, CGPoint)] = [
                (CGPoint(x: l, y: t), CGPoint(x: l + arm, y: t)), (CGPoint(x: l, y: t), CGPoint(x: l, y: t + arm)),
                (CGPoint(x: r - arm, y: t), CGPoint(x: r, y: t)), (CGPoint(x: r, y: t), CGPoint(x: r, y: t + arm)),
                (CGPoint(x: l, y: b), CGPoint(x: l + arm, y: b)), (CGPoint(x: l, y: b - arm), CGPoint(x: l, y: b)),
                (CGPoint(x: r - arm, y: b), CGPoint(x: r, y: b)), (CGPoint(x: r, y: b - arm), CGPoint(x: r, y: b))
            ]
            for (p1, p2) in lines { ctx.move(to: p1); ctx.addLine(to: p2) }
            ctx.strokePath()
        } else {
            drawMaskGuides(ctx)
        }
    }
}

// MARK: - Skin & Masks (mirrors Android RovingSkinMasks.kt)

enum DeskLook {
    static let skinKeys: [(String, String, Int, Int)] = [
        ("skr", "Skin range (narrow ↔ wide)", -50, 50), ("skh", "Skin hue (pinker ↔ golden)", -50, 50),
        ("sksa", "Skin saturation", -100, 50), ("skb", "Skin luminance (darker ↔ brighter)", -50, 100),
        ("sks", "Texture (smooth pores)", 0, 100), ("skc", "Clarity (soft glow)", 0, 100), ("skrd", "Even out redness", 0, 100)
    ]
    static let maskKeys: [(String, String, Int, Int)] = [
        ("b", "Exposure", -60, 60), ("c", "Contrast", -50, 50), ("hi", "Highlights", -100, 40), ("sh", "Shadows", -40, 100),
        ("wh", "Whites", -100, 100), ("bk", "Blacks", -100, 100),
        ("tmp", "Temp", -100, 100), ("tnt", "Tint", -100, 100),
        ("w", "Warmth", -50, 50), ("vib", "Vibrance", -100, 100), ("s", "Saturation", -100, 60),
        ("cla", "Clarity", -100, 100), ("dhz", "Dehaze", -100, 100),
        ("sp", "Sharpness", 0, 100), ("n", "Soften", 0, 100)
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
        case "f":
            switch m["pt"] as? String ?? "f" {
            case "k": return "Body skin"
            case "h": return "Hair"
            case "c": return "Clothes"
            default: return "Face skin"
            }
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
        case "p", "f", "r", "l", "y": return true
        default: return false
        }
    }
    static func hasLook(_ json: String) -> Bool {
        if json.isEmpty { return false }
        let o = parse(json)
        return skinActive(o) || masks(o).contains(where: maskEffective)
    }
    static func forNewShots(_ json: String) -> String {
        if json.isEmpty { return "" }
        var o = parse(json)
        o["mk"] = masks(o).filter { !["b", "r", "l"].contains($0["t"] as? String ?? "") }
        return serialize(o)
    }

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

    static func uprightSize(_ source: CGImageSource?) -> CGSize {
        guard let s = source, let p = CGImageSourceCopyPropertiesAtIndex(s, 0, nil) as? [CFString: Any] else { return .zero }
        let w = CGFloat(int(p[kCGImagePropertyPixelWidth])), h = CGFloat(int(p[kCGImagePropertyPixelHeight]))
        let o = int(p[kCGImagePropertyOrientation], 1)
        return (5...8).contains(o) ? CGSize(width: h, height: w) : CGSize(width: w, height: h)
    }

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
            ctx.translateBy(x: 0, y: CGFloat(h)); ctx.scaleBy(x: 1, y: -1)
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
            return nil
        }
        if int(m["i"]) != 0 { for i in 0..<g.count { g[i] = 255 - g[i] } }
        guard let prov = CGDataProvider(data: Data(g) as CFData) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue), provider: prov, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }

    private static let ciCtx = CIContext(options: nil)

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
            let b = Double(int(a["b"])), c = Double(int(a["c"])), hi = Double(int(a["hi"])), sh = Double(int(a["sh"]))
            let wh = Double(int(a["wh"])), bk = Double(int(a["bk"]))
            let tmp = Double(int(a["tmp"])), tnt = Double(int(a["tnt"])), w = Double(int(a["w"]))
            let vib = Double(int(a["vib"])), s = Double(int(a["s"]))
            let ev: Double = b / 60 * 0.9
            gain = pow(2.0, ev) * (1 + (hi + wh * 0.7) / 400)
            con = max(0.3, 1 + (c + Double(int(a["cla"])) * 0.25 + Double(int(a["dhz"])) * 0.3) / 100)
            sat = max(0, min(2, 1 + (s + vib * 0.6) / 100))
            let hiCut: Double = hi < 0 ? 0 : hi * 0.2
            off = (sh * 0.35 + bk * 0.2 - hiCut) / 255
            rMul = max(0.2, 1 + w / 150 + tmp / 360 + tnt / 700)
            gMul = max(0.2, 1 - tnt / 340)
            bMul = max(0.2, 1 - w / 150 - tmp / 360 + tnt / 700)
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
