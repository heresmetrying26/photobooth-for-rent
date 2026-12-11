import Foundation
import UIKit
import AVFoundation
import CoreImage
import Metal

/// Hardware-accelerated on-device 360 video composer using AVFoundation + CoreImage (Metal).
/// Supports all 8 Desktop motion presets (Slow-Mo, Super Slow, Speed Ramp, Fast-Slow-Fast,
/// Fast→Slow, Slow-Mo Roller, Boomerang, Original) + custom rate sequences, Dynamic Zoom,
/// Beat Flash, 4 built-in designer frames + custom PNG, 40 animated effects (20 procedural
/// half-res GPU-upscaled particle FX + 20 hardware-decoded H.264 screen-blend loops),
/// full styled/colored text with fade timing, 6 color grades, quality tiers (1080p/720p/540p),
/// and background music with smooth fade-in/fade-out.
final class SpinRenderer {

    enum MotionPreset: String, CaseIterable {
        case slowMo = "classic"
        case superSlow = "super"
        case speedRamp = "ramp"
        case fastSlowFast = "fsf"
        case fastThenSlow = "fastslow"
        case slowMoRoller = "roller"
        case boomerang = "boomerang"
        case original = "plain"

        init(compatibleRaw raw: String) {
            switch raw.lowercased() {
            case "slow", "classic": self = .slowMo
            case "super": self = .superSlow
            case "ramp": self = .speedRamp
            case "fsf": self = .fastSlowFast
            case "fastslow": self = .fastThenSlow
            case "roller": self = .slowMoRoller
            case "boomerang": self = .boomerang
            case "original", "plain": self = .original
            default: self = .slowMo
            }
        }

        var label: String {
            switch self {
            case .slowMo: return "Slow-Mo (0.5×)"
            case .superSlow: return "Super Slow (0.25×)"
            case .speedRamp: return "Speed Ramp"
            case .fastSlowFast: return "Fast-Slow-Fast (2×/0.5×/2×)"
            case .fastThenSlow: return "Fast, Then Slow (2×/0.5×)"
            case .slowMoRoller: return "Slow-Mo Roller (+Reverse)"
            case .boomerang: return "Boomerang"
            case .original: return "Original (1×)"
            }
        }

        var shortLabel: String {
            switch self {
            case .slowMo: return "Slow-Mo"
            case .superSlow: return "Super Slow"
            case .speedRamp: return "Speed Ramp"
            case .fastSlowFast: return "Fast-Slow-Fast"
            case .fastThenSlow: return "Fast→Slow"
            case .slowMoRoller: return "Roller"
            case .boomerang: return "Boomerang"
            case .original: return "Original"
            }
        }
    }

    enum OutputAspect: String, CaseIterable {
        case portrait9x16 = "portrait"
        case square1x1 = "square"
        case landscape16x9 = "landscape"

        var label: String {
            switch self {
            case .portrait9x16: return "9:16 Portrait"
            case .square1x1: return "1:1 Square"
            case .landscape16x9: return "16:9 Landscape"
            }
        }

        func renderSize(quality shortEdge: Int) -> CGSize {
            let q = CGFloat(shortEdge == 540 ? 540 : (shortEdge == 720 ? 720 : 1080))
            let long = round((q * 16.0 / 9.0) / 2.0) * 2.0
            switch self {
            case .portrait9x16: return CGSize(width: q, height: long)
            case .square1x1: return CGSize(width: q, height: q)
            case .landscape16x9: return CGSize(width: long, height: q)
            }
        }

        var renderSize: CGSize {
            return renderSize(quality: 1080)
        }
    }

    enum ColorLook: String, CaseIterable {
        case natural = "none"
        case glamBW = "glam_bw"
        case tealOrange = "teal_orange"
        case warmGlow = "golden_hour"
        case vibrant = "vibrant"
        case vintage = "vintage"

        init(compatibleRaw raw: String) {
            switch raw.lowercased() {
            case "natural", "none", "": self = .natural
            case "glam_bw": self = .glamBW
            case "teal_orange": self = .tealOrange
            case "warm_glow", "golden_hour": self = .warmGlow
            case "vibrant": self = .vibrant
            case "vintage": self = .vintage
            default: self = .natural
            }
        }

        var label: String {
            switch self {
            case .natural: return "Natural"
            case .glamBW: return "Glam B&W"
            case .tealOrange: return "Teal & Orange"
            case .warmGlow: return "Golden Hour"
            case .vibrant: return "Vibrant Pop"
            case .vintage: return "Vintage Film"
            }
        }
    }

    struct Options {
        var look: SpinStudioLook = SpinStudioLook()
        var customOverlayImage: UIImage? = nil
        var customOverlayKey: String = ""
        var musicURL: URL? = nil
        var trimStartSec: Double = 0.25
        var maxSourceSec: Double = 30.0

        // Convenience shims matching legacy callers
        var motion: MotionPreset {
            get { MotionPreset(compatibleRaw: look.preset) }
            set { look.applyMotionPreset(newValue.rawValue) }
        }
        var aspect: OutputAspect {
            get { OutputAspect(rawValue: look.orient) ?? .portrait9x16 }
            set { look.orient = newValue.rawValue }
        }
        var colorLook: ColorLook {
            get { ColorLook(compatibleRaw: look.lut) }
            set { look.lut = newValue.rawValue }
        }
        var overlayImage: UIImage? {
            get { customOverlayImage }
            set { customOverlayImage = newValue }
        }
        var titleText: String {
            get { look.text1 }
            set { look.text1 = newValue }
        }
        var subtitleText: String {
            get { look.text2 }
            set { look.text2 = newValue }
        }
    }

    private static let sharedCIContext: CIContext = {
        if let dev = MTLCreateSystemDefaultDevice() {
            return CIContext(mtlDevice: dev, options: [.useSoftwareRenderer: false, .cacheIntermediates: false])
        }
        return CIContext(options: [.cacheIntermediates: false])
    }()

    /// Renders a recorded 360 clip into an .mp4 file on a background queue.
    static func render(
        sourceURL: URL,
        options: Options,
        progress: ((Float) -> Void)? = nil,
        completion: @escaping (Result<URL, Error>) -> Void
    ) {
        // Use .utility QoS for long 30-45s exports so AVCaptureSession & live UI stay completely fluid
        let qos: DispatchQoS.QoSClass = options.look.targetDuration >= 30 ? .utility : .userInitiated
        DispatchQueue.global(qos: qos).async {
            renderSync(sourceURL: sourceURL, options: options, progress: progress, completion: completion)
        }
    }

    private static func renderSync(
        sourceURL: URL,
        options: Options,
        progress: ((Float) -> Void)?,
        completion: @escaping (Result<URL, Error>) -> Void
    ) {
        let look = options.look
        let baseAsset = AVURLAsset(url: sourceURL, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let baseVideoTrack = baseAsset.tracks(withMediaType: .video).first else {
            DispatchQueue.main.async {
                completion(.failure(makeError("No video track found in recording.")))
            }
            return
        }

        let totalSec = CMTimeGetSeconds(baseAsset.duration)
        guard totalSec.isFinite && totalSec > 0.2 else {
            DispatchQueue.main.async {
                completion(.failure(makeError("Recording was too short to render.")))
            }
            return
        }

        let safeTrim = (totalSec > 2.2) ? min(max(0.0, options.trimStartSec), totalSec * 0.12) : 0.0
        let availSec = max(0.3, totalSec - safeTrim)
        let motion = MotionPreset(compatibleRaw: look.preset)
        let isCustomPreset = look.preset.lowercased() == "custom"
        let usesReverse = (motion == .boomerang || motion == .slowMoRoller || (isCustomPreset && look.reverse))
        // Always edit 100% of the full raw recording (up to 30s forward; up to 10s full-spin chunked reverse for Boomerang)
        let targetSec = look.targetDuration > 0 ? Double(max(12, min(45, look.targetDuration))) : 0.0
        let maxSrc: Double = {
            if motion == .boomerang { return min(options.maxSourceSec, 10.0) }
            return options.maxSourceSec
        }()
        let usedSec = min(availSec, max(0.8, maxSrc))
        let effectiveTrim = safeTrim

        // Auto-cap reverse modes AND long 30–45s exports to <=720p so VideoToolbox stays cool, ~2.2x faster, and quick over Wi-Fi QR
        let isLongExport = targetSec >= 30.0 || usedSec >= 14.0
        let effectiveQuality: Int = {
            if look.quality == 540 { return 540 }
            if look.quality == 720 || usesReverse || isLongExport { return 720 }
            return 1080
        }()
        let aspect = OutputAspect(rawValue: look.orient) ?? .portrait9x16
        let renderSize = aspect.renderSize(quality: effectiveQuality)

        let timescale: CMTimeScale = 600
        let startTime = CMTime(seconds: effectiveTrim, preferredTimescale: timescale)
        let durTime = CMTime(seconds: usedSec, preferredTimescale: timescale)

        let composition = AVMutableComposition()
        guard let compVideo = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            DispatchQueue.main.async { completion(.failure(makeError("Could not initialize video composition."))) }
            return
        }

        var tempReverseURL: URL? = nil
        var originalSoundMix: AVMutableAudioMix? = nil
        var flashTimes: [Double] = []
        var zoomWindows: [(Double, Double)] = []

        do {
            // Single continuous pass across 100% of the raw clip (ZERO looping/repeating, ZERO cut-off!)
            struct SegSpec {
                let srcOffset: Double
                let srcDur: Double
                var outDur: Double
                let rate: Double
                let isHeroSlow: Bool
            }

            var segs: [SegSpec] = []
            if isCustomPreset && !look.rates.isEmpty {
                let clean = look.rates.map { max(0.20, min(4.0, $0)) }
                let part = usedSec / Double(clean.count)
                for (idx, r) in clean.enumerated() {
                    segs.append(SegSpec(srcOffset: Double(idx) * part, srcDur: part, outDur: max(0.15, part / r), rate: r, isHeroSlow: r < 0.9))
                }
            } else {
                switch motion {
                case .original:
                    segs.append(SegSpec(srcOffset: 0.0, srcDur: usedSec, outDur: usedSec, rate: 1.0, isHeroSlow: false))
                case .slowMo:
                    segs.append(SegSpec(srcOffset: 0.0, srcDur: usedSec, outDur: usedSec * 2.0, rate: 0.5, isHeroSlow: true))
                case .superSlow:
                    segs.append(SegSpec(srcOffset: 0.0, srcDur: usedSec, outDur: usedSec * 4.0, rate: 0.25, isHeroSlow: true))
                case .speedRamp:
                    if usedSec < 1.4 {
                        segs.append(SegSpec(srcOffset: 0.0, srcDur: usedSec, outDur: usedSec * 2.0, rate: 0.5, isHeroSlow: true))
                    } else {
                        let p1 = usedSec * 0.22
                        let p2 = usedSec * 0.56
                        let p3 = max(0.2, usedSec - p1 - p2)
                        segs.append(SegSpec(srcOffset: 0.0, srcDur: p1, outDur: p1 / 2.0, rate: 2.0, isHeroSlow: false))
                        segs.append(SegSpec(srcOffset: p1, srcDur: p2, outDur: p2 / 0.35, rate: 0.35, isHeroSlow: true))
                        segs.append(SegSpec(srcOffset: p1 + p2, srcDur: p3, outDur: p3 / 2.0, rate: 2.0, isHeroSlow: false))
                    }
                case .fastSlowFast:
                    if usedSec < 1.4 {
                        segs.append(SegSpec(srcOffset: 0.0, srcDur: usedSec, outDur: usedSec * 2.0, rate: 0.5, isHeroSlow: true))
                    } else {
                        let p1 = usedSec * 0.22
                        let p2 = usedSec * 0.56
                        let p3 = max(0.2, usedSec - p1 - p2)
                        segs.append(SegSpec(srcOffset: 0.0, srcDur: p1, outDur: p1 / 2.0, rate: 2.0, isHeroSlow: false))
                        segs.append(SegSpec(srcOffset: p1, srcDur: p2, outDur: p2 / 0.40, rate: 0.40, isHeroSlow: true))
                        segs.append(SegSpec(srcOffset: p1 + p2, srcDur: p3, outDur: p3 / 2.0, rate: 2.0, isHeroSlow: false))
                    }
                case .fastThenSlow:
                    if usedSec < 1.4 {
                        segs.append(SegSpec(srcOffset: 0.0, srcDur: usedSec, outDur: usedSec * 2.0, rate: 0.5, isHeroSlow: true))
                    } else {
                        let p1 = usedSec * 0.28
                        let p2 = max(0.2, usedSec - p1)
                        segs.append(SegSpec(srcOffset: 0.0, srcDur: p1, outDur: p1 / 2.0, rate: 2.0, isHeroSlow: false))
                        segs.append(SegSpec(srcOffset: p1, srcDur: p2, outDur: p2 / 0.40, rate: 0.40, isHeroSlow: true))
                    }
                case .slowMoRoller:
                    // Uses 100% of the full raw clip in forward multi-speed roller + crisp reverse finale of the last <=4.5s
                    let w: [(Double, Double, Bool)] = [(0.20, 1.25, false), (0.35, 0.32, true), (0.15, 2.0, false), (0.30, 0.45, true)]
                    var off = 0.0
                    for (idx, item) in w.enumerated() {
                        let d = (idx == w.count - 1) ? max(0.15, usedSec - off) : usedSec * item.0
                        segs.append(SegSpec(srcOffset: off, srcDur: d, outDur: max(0.15, d / item.1), rate: item.1, isHeroSlow: item.2))
                        off += d
                    }
                case .boomerang:
                    segs.append(SegSpec(srcOffset: 0.0, srcDur: usedSec, outDur: usedSec * 1.15, rate: 0.87, isHeroSlow: true))
                }
            }

            // Reverse source window: Boomerang reverses the FULL usedSec; Roller reverses a smooth finale (last <=4.5s)
            let revSrcDur: Double = {
                if !usesReverse { return 0.0 }
                if motion == .boomerang { return usedSec }
                return min(usedSec, 4.5)
            }()
            let revSrcStart = effectiveTrim + max(0.0, usedSec - revSrcDur)
            var revOutSec = usesReverse ? (revSrcDur * 1.15) : 0.0

            // Fit ONE seamless continuous pass cleanly toward targetSec by adjusting slow-motion pacing (NEVER looping!)
            if targetSec > 0.0 && motion != .original {
                let slowMinRate = 0.20
                let fastMinRate = 1.15
                if motion == .boomerang {
                    // Single smooth Forward -> Reverse pass hitting targetSec cleanly
                    let halfTarget = targetSec * 0.5
                    let minHalf = usedSec * 0.85
                    let maxHalf = usedSec / 0.28
                    let clampedHalf = max(minHalf, min(maxHalf, halfTarget))
                    segs[0].outDur = clampedHalf
                    revOutSec = clampedHalf
                } else {
                    let curFwd = segs.reduce(0.0) { $0 + $1.outDur }
                    let curTotal = curFwd + revOutSec
                    if curTotal < targetSec {
                        // First expand hero slow-mo segments (down to 0.20x floor) while keeping fast parts snappy!
                        let slowIdx = segs.indices.filter { segs[$0].isHeroSlow }
                        let maxSlowExtra = slowIdx.reduce(0.0) { acc, i in
                            let maxD = segs[i].srcDur / slowMinRate
                            return acc + max(0.0, maxD - segs[i].outDur)
                        }
                        let maxRevExtra = usesReverse ? max(0.0, (revSrcDur / 0.35) - revOutSec) : 0.0
                        var deficit = targetSec - curTotal
                        let slowPool = maxSlowExtra + maxRevExtra
                        if slowPool > 0.01 {
                            let frac = min(1.0, deficit / slowPool)
                            for i in slowIdx {
                                let maxD = segs[i].srcDur / slowMinRate
                                let add = max(0.0, maxD - segs[i].outDur) * frac
                                segs[i].outDur += add
                                deficit -= add
                            }
                            if usesReverse && maxRevExtra > 0.01 {
                                let add = maxRevExtra * frac
                                revOutSec += add
                                deficit -= add
                            }
                        }
                        // If still slightly below target, gently ease fast segments down toward 1.15x (still faster than slow-mo!)
                        if deficit > 0.25 {
                            let fastIdx = segs.indices.filter { !segs[$0].isHeroSlow }
                            let maxFastExtra = fastIdx.reduce(0.0) { acc, i in
                                let maxD = segs[i].srcDur / fastMinRate
                                return acc + max(0.0, maxD - segs[i].outDur)
                            }
                            if maxFastExtra > 0.01 {
                                let frac = min(1.0, deficit / maxFastExtra)
                                for i in fastIdx {
                                    let maxD = segs[i].srcDur / fastMinRate
                                    segs[i].outDur += max(0.0, maxD - segs[i].outDur) * frac
                                }
                            }
                        }
                    } else if curTotal > targetSec + 1.5 {
                        // Compress proportionally so 100% of the full raw clip fits smoothly inside targetSec (never crops!)
                        let scale = max(0.45, targetSec / curTotal)
                        for i in segs.indices {
                            segs[i].outDur = max(0.15, segs[i].outDur * scale)
                        }
                        if usesReverse {
                            revOutSec = max(0.4, revOutSec * scale)
                        }
                    }
                }
            }

            var revAsset: AVURLAsset? = nil
            var revTrack: AVAssetTrack? = nil
            if usesReverse && revSrcDur > 0.2 {
                let revRange = CMTimeRange(
                    start: CMTime(seconds: revSrcStart, preferredTimescale: timescale),
                    duration: CMTime(seconds: revSrcDur, preferredTimescale: timescale)
                )
                if let revURL = buildReversedClip(asset: baseAsset, videoTrack: baseVideoTrack, timeRange: revRange) {
                    tempReverseURL = revURL
                    let ra = AVURLAsset(url: revURL, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
                    if let rt = ra.tracks(withMediaType: .video).first {
                        revAsset = ra
                        revTrack = rt
                    }
                }
            }

            // Build the single continuous timeline (100% of raw clip, zero repetition)
            var bestZoom: (Double, Double)? = nil
            var lowestRate = 10.0

            for (idx, seg) in segs.enumerated() {
                let segRange = CMTimeRange(
                    start: CMTime(seconds: effectiveTrim + seg.srcOffset, preferredTimescale: timescale),
                    duration: CMTime(seconds: seg.srcDur, preferredTimescale: timescale)
                )
                let cursor = composition.duration
                let cursorSec = CMTimeGetSeconds(cursor)
                try compVideo.insertTimeRange(segRange, of: baseVideoTrack, at: cursor)
                let segOutSec = max(0.12, seg.outDur)
                compVideo.scaleTimeRange(
                    CMTimeRange(start: cursor, duration: segRange.duration),
                    toDuration: CMTime(seconds: segOutSec, preferredTimescale: timescale)
                )
                if idx > 0 && seg.isHeroSlow && !segs[idx - 1].isHeroSlow {
                    flashTimes.append(cursorSec)
                }
                if seg.rate < lowestRate {
                    lowestRate = seg.rate
                    bestZoom = (cursorSec, cursorSec + segOutSec)
                }
            }

            if let rt = revTrack, let ra = revAsset {
                let revDur = ra.duration
                let cursor = composition.duration
                let turnSec = CMTimeGetSeconds(cursor)
                try compVideo.insertTimeRange(CMTimeRange(start: .zero, duration: revDur), of: rt, at: cursor)
                let revOut = max(0.25, revOutSec)
                compVideo.scaleTimeRange(
                    CMTimeRange(start: cursor, duration: revDur),
                    toDuration: CMTime(seconds: revOut, preferredTimescale: timescale)
                )
                flashTimes.append(turnSec)
            }

            let totalBuiltSec = CMTimeGetSeconds(composition.duration)
            if let bz = bestZoom, lowestRate < 0.9 {
                zoomWindows.append(bz)
            } else if totalBuiltSec > 0.6 {
                zoomWindows.append((totalBuiltSec * 0.18, totalBuiltSec * 0.78))
            }

            // Original mic sound: never slowed or sped up with the video (like other 360 apps). Original 1x inserts it
            // once, as before; slowed, fast or reversed looks play it at real speed and repeat it until the video ends.
            if look.audio == "original",
               let srcAudio = baseAsset.tracks(withMediaType: .audio).first {
                let videoSec = CMTimeGetSeconds(composition.duration)
                if motion == .original && !usesReverse && abs(videoSec - usedSec) < 0.05 {
                    if let compAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                        try? compAudio.insertTimeRange(CMTimeRange(start: startTime, duration: durTime), of: srcAudio, at: .zero)
                    }
                } else {
                    originalSoundMix = attachRealSpeedSound(
                        srcAudio: srcAudio,
                        range: CMTimeRange(start: startTime, duration: durTime),
                        to: composition
                    )
                }
            }
        } catch {
            cleanup(tempReverseURL)
            DispatchQueue.main.async { completion(.failure(error)) }
            return
        }

        compVideo.preferredTransform = baseVideoTrack.preferredTransform
        let outTotalSec = max(0.5, CMTimeGetSeconds(composition.duration))

        // Attach background music when audio mode == "music"
        var audioMix: AVMutableAudioMix? = originalSoundMix
        if look.audio == "music", let musicURL = options.musicURL {
            audioMix = attachMusic(url: musicURL, to: composition, volume: Float(max(0, min(100, look.volume))) / 100.0)
        }

        // Pre-bake static Frame & Styled Text layers ONCE into GPU-ready CIImages
        let frameUI = SpinFrameRenderer.renderFrameImage(size: renderSize, look: look, customOverlay: options.customOverlayImage, customOverlayKey: options.customOverlayKey)
        let textUI = SpinFrameRenderer.renderTextImage(size: renderSize, look: look)
        let frameCI: CIImage? = frameUI.flatMap { ui in ui.cgImage.map { CIImage(cgImage: $0) } ?? CIImage(image: ui) }
        let textCI: CIImage? = textUI.flatMap { ui in ui.cgImage.map { CIImage(cgImage: $0) } ?? CIImage(image: ui) }

        // Prepare Hybrid Animated FX resources (Layer A particle buffer OR Layer B optical H.264 reader)
        let fxId = SpinPresetCatalog.normalizeFxId(look.fx)
        let fxEnabled = (fxId != "none" && look.fxOpacity > 0)
        let particleBuf: SpinFxEngine.ParticleBuffer? = (fxEnabled && SpinFxEngine.isParticleFx(fxId))
            ? SpinFxEngine.ParticleBuffer(renderSize: renderSize) : nil
        let opticalReader: SpinFxEngine.OpticalLoopReader? = (fxEnabled && particleBuf == nil)
            ? SpinFxEngine.opticalLoopURL(for: fxId).flatMap { SpinFxEngine.OpticalLoopReader(url: $0) } : nil
        let fxOpacityVal = CGFloat(max(0, min(100, look.fxOpacity))) / 100.0
        let fxSpeedMult = max(0.2, min(3.0, Double(look.fxSpeed) / 100.0))

        let colorLook = ColorLook(compatibleRaw: look.lut)
        let enableZoom = look.zoom
        let enableFlash = look.flash
        let fadeText = (look.textTiming == "fade")
        let canvasRect = CGRect(origin: .zero, size: renderSize)

        let videoComp = AVMutableVideoComposition(asset: composition) { request in
            autoreleasepool {
                let src = request.sourceImage
                let ext = src.extent
                guard ext.width > 0, ext.height > 0 else {
                    request.finish(with: src, context: SpinRenderer.sharedCIContext)
                    return
                }
                let tSec = CMTimeGetSeconds(request.compositionTime)

                // 1. Aspect-fill + optional smooth Dynamic Zoom punch-in
                let sx = renderSize.width / ext.width
                let sy = renderSize.height / ext.height
                var scale = max(sx, sy)
                if enableZoom {
                    for (zs, ze) in zoomWindows where ze > zs + 0.1 && tSec >= zs && tSec <= ze {
                        let frac = (tSec - zs) / (ze - zs)
                        scale *= CGFloat(1.0 + 0.14 * sin(frac * .pi))
                        break
                    }
                }
                let tx = (renderSize.width - ext.width * scale) * 0.5 - ext.origin.x * scale
                let ty = (renderSize.height - ext.height * scale) * 0.5 - ext.origin.y * scale
                let xform = CGAffineTransform(a: scale, b: 0, c: 0, d: scale, tx: tx, ty: ty)

                var outImg = src.transformed(by: xform).cropped(to: canvasRect)

                // 2. Color Grade (Metal GPU)
                outImg = SpinRenderer.applyColorLook(colorLook, to: outImg)

                // 3. Optical White Beat Flash (0.10s)
                if enableFlash && !flashTimes.isEmpty {
                    var flashAlpha: CGFloat = 0.0
                    for ft in flashTimes {
                        let dt = tSec - ft
                        if dt >= 0 && dt <= 0.11 {
                            flashAlpha = max(flashAlpha, CGFloat(0.65 * (1.0 - dt / 0.11)))
                        }
                    }
                    if flashAlpha > 0.01 {
                        let flashImg = CIImage(color: CIColor(red: 1, green: 1, blue: 1, alpha: flashAlpha)).cropped(to: canvasRect)
                        outImg = flashImg.composited(over: outImg).cropped(to: canvasRect)
                    }
                }

                // 4. Hybrid Animated Effect (Layer A: half-res procedural particles | Layer B: screen-blended H.264 loop)
                if let pBuf = particleBuf, let pImg = pBuf.renderCIImage(fxId: fxId, timeSec: tSec, look: look, targetSize: renderSize) {
                    outImg = pImg.composited(over: outImg).cropped(to: canvasRect)
                } else if let reader = opticalReader, let loopImg = reader.frame(atCompositionSec: tSec, speedMult: fxSpeedMult, targetSize: renderSize) {
                    if let screen = CIFilter(name: "CIScreenBlendMode", parameters: [kCIInputImageKey: loopImg, kCIInputBackgroundImageKey: outImg])?.outputImage?.cropped(to: canvasRect) {
                        if fxOpacityVal < 0.99 {
                            let scaled = SpinRenderer.applyAlpha(fxOpacityVal, to: screen)
                            outImg = scaled.composited(over: outImg).cropped(to: canvasRect)
                        } else {
                            outImg = screen
                        }
                    }
                }

                // 5. Static Designer Frame / Custom PNG overlay
                if let fImg = frameCI {
                    outImg = fImg.composited(over: outImg).cropped(to: canvasRect)
                }

                // 6. Styled Event Text (with optional smooth fade in/out)
                if let tImg = textCI {
                    if fadeText {
                        let fadeAlpha = SpinRenderer.computeTextFadeAlpha(t: tSec, total: outTotalSec)
                        if fadeAlpha > 0.01 {
                            let faded = fadeAlpha < 0.99 ? SpinRenderer.applyAlpha(fadeAlpha, to: tImg) : tImg
                            outImg = faded.composited(over: outImg).cropped(to: canvasRect)
                        }
                    } else {
                        outImg = tImg.composited(over: outImg).cropped(to: canvasRect)
                    }
                }

                request.finish(with: outImg, context: SpinRenderer.sharedCIContext)
            }
        }
        videoComp.renderSize = renderSize
        videoComp.frameDuration = CMTime(value: 1, timescale: 30)

        let outURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("pb4u-360-render-\(UUID().uuidString).mp4")
        try? FileManager.default.removeItem(at: outURL)

        // IMPORTANT: Always use AVAssetExportPresetHighestQuality with custom AVMutableVideoComposition
        // because fixed-dimension presets (1920x1080 / 1280x720 / 960x540) force landscape sizing or fail (-11841)
        // on portrait (9:16) and square (1:1) compositions. HighestQuality honors exact `videoComp.renderSize`
        // (1080p / 720p / 540p) and scales VideoToolbox bitrate proportionally to pixel area automatically.
        let avail = AVAssetExportSession.allExportPresets()
        let desiredPreset: String = avail.contains(AVAssetExportPresetHighestQuality)
            ? AVAssetExportPresetHighestQuality
            : AVAssetExportPresetMediumQuality

        guard let exporter = AVAssetExportSession(asset: composition, presetName: desiredPreset) else {
            opticalReader?.close()
            cleanup(tempReverseURL)
            DispatchQueue.main.async { completion(.failure(makeError("Could not create video exporter."))) }
            return
        }
        exporter.outputURL = outURL
        exporter.outputFileType = .mp4
        exporter.shouldOptimizeForNetworkUse = true
        exporter.videoComposition = videoComp
        if let am = audioMix {
            exporter.audioMix = am
        }

        let progQueue = DispatchQueue(label: "com.photobooth4u.spinrender.prog")
        let timer = DispatchSource.makeTimerSource(queue: progQueue)
        timer.schedule(deadline: .now() + 0.1, repeating: 0.12)
        timer.setEventHandler {
            let p = exporter.progress
            DispatchQueue.main.async { progress?(p) }
        }
        timer.resume()

        exporter.exportAsynchronously {
            timer.cancel()
            opticalReader?.close()
            cleanup(tempReverseURL)
            DispatchQueue.main.async {
                progress?(1.0)
                if exporter.status == .completed {
                    completion(.success(outURL))
                } else {
                    try? FileManager.default.removeItem(at: outURL)
                    completion(.failure(exporter.error ?? makeError("Video export failed.")))
                }
            }
        }
    }

    // MARK: - Helpers (Alpha / Fade / All 6 Color Grades)

    private static func computeTextFadeAlpha(t: Double, total: Double) -> CGFloat {
        let fadeInStart = 0.3
        let fadeDur = 0.6
        let fadeOutEnd = max(fadeInStart + fadeDur + 0.4, total - 0.2)
        let fadeOutStart = max(fadeInStart + fadeDur, fadeOutEnd - fadeDur)
        if t < fadeInStart { return 0.0 }
        if t < fadeInStart + fadeDur { return CGFloat((t - fadeInStart) / fadeDur) }
        if t > fadeOutEnd { return 0.0 }
        if t > fadeOutStart { return CGFloat(max(0.0, (fadeOutEnd - t) / fadeDur)) }
        return 1.0
    }

    private static func applyAlpha(_ alpha: CGFloat, to img: CIImage) -> CIImage {
        return CIFilter(name: "CIColorMatrix", parameters: [
            kCIInputImageKey: img,
            "inputAVector": CIVector(x: 0, y: 0, z: 0, w: alpha)
        ])?.outputImage ?? img
    }

    private static func applyColorLook(_ look: ColorLook, to image: CIImage) -> CIImage {
        switch look {
        case .natural:
            return image
        case .glamBW:
            let mono = CIFilter(name: "CIPhotoEffectNoir", parameters: [kCIInputImageKey: image])?.outputImage ?? image
            return CIFilter(name: "CIColorControls", parameters: [
                kCIInputImageKey: mono,
                kCIInputContrastKey: 1.14,
                kCIInputBrightnessKey: 0.02
            ])?.outputImage ?? mono
        case .tealOrange:
            let graded = CIFilter(name: "CIColorMatrix", parameters: [
                kCIInputImageKey: image,
                "inputRVector": CIVector(x: 1.06, y: 0.02, z: -0.04, w: 0),
                "inputGVector": CIVector(x: 0.0, y: 1.0, z: 0.02, w: 0),
                "inputBVector": CIVector(x: -0.05, y: 0.03, z: 1.08, w: 0),
                "inputBiasVector": CIVector(x: 0.01, y: 0.0, z: 0.02, w: 0)
            ])?.outputImage ?? image
            return CIFilter(name: "CIColorControls", parameters: [
                kCIInputImageKey: graded,
                kCIInputSaturationKey: 1.24,
                kCIInputContrastKey: 1.10
            ])?.outputImage ?? graded
        case .warmGlow:
            let temp = CIFilter(name: "CITemperatureAndTint", parameters: [
                kCIInputImageKey: image,
                "inputNeutral": CIVector(x: 6500, y: 0),
                "inputTargetNeutral": CIVector(x: 5500, y: 0)
            ])?.outputImage ?? image
            return CIFilter(name: "CIVibrance", parameters: [
                kCIInputImageKey: temp,
                "inputAmount": 0.28
            ])?.outputImage ?? temp
        case .vibrant:
            return CIFilter(name: "CIColorControls", parameters: [
                kCIInputImageKey: image,
                kCIInputSaturationKey: 1.32,
                kCIInputContrastKey: 1.10
            ])?.outputImage ?? image
        case .vintage:
            let fade = CIFilter(name: "CIPhotoEffectFade", parameters: [kCIInputImageKey: image])?.outputImage ?? image
            return CIFilter(name: "CIColorControls", parameters: [
                kCIInputImageKey: fade,
                kCIInputSaturationKey: 0.88,
                kCIInputContrastKey: 1.05
            ])?.outputImage ?? fade
        }
    }

    // MARK: - Background Music

    private static func attachMusic(url: URL, to composition: AVMutableComposition, volume: Float = 0.85) -> AVMutableAudioMix? {
        let mAsset = AVURLAsset(url: url)
        guard let srcAudio = mAsset.tracks(withMediaType: .audio).first,
              let compAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            return nil
        }
        let targetDur = composition.duration
        let mDur = mAsset.duration
        guard CMTimeGetSeconds(mDur) > 0.1, CMTimeGetSeconds(targetDur) > 0.1 else { return nil }

        var cursor = CMTime.zero
        while CMTimeCompare(cursor, targetDur) < 0 {
            let remaining = CMTimeSubtract(targetDur, cursor)
            let chunk = CMTimeCompare(mDur, remaining) <= 0 ? mDur : remaining
            do {
                try compAudio.insertTimeRange(CMTimeRange(start: .zero, duration: chunk), of: srcAudio, at: cursor)
            } catch {
                break
            }
            cursor = CMTimeAdd(cursor, chunk)
        }

        let totalSec = CMTimeGetSeconds(targetDur)
        let vol = max(0.05, min(1.0, volume))
        let params = AVMutableAudioMixInputParameters(track: compAudio)
        if totalSec > 1.2 {
            let fadeIn = min(0.5, totalSec * 0.12)
            let fadeOut = min(0.9, totalSec * 0.18)
            params.setVolumeRamp(fromStartVolume: 0.0, toEndVolume: vol, timeRange: CMTimeRange(start: .zero, duration: CMTime(seconds: fadeIn, preferredTimescale: 600)))
            let fadeStart = CMTime(seconds: max(fadeIn, totalSec - fadeOut), preferredTimescale: 600)
            params.setVolumeRamp(fromStartVolume: vol, toEndVolume: 0.0, timeRange: CMTimeRange(start: fadeStart, duration: CMTime(seconds: fadeOut, preferredTimescale: 600)))
        } else {
            params.setVolume(vol, at: .zero)
        }
        let mix = AVMutableAudioMix()
        mix.inputParameters = [params]
        return mix
    }

    // MARK: - Original Sound at Real Speed

    /// Lays the camera's own sound under a re-timed video at real speed: [range] of [srcAudio] repeats until the video
    /// ends, never scaled with the picture. Each join dips (0.3 s out, 0.15 s in) so it does not click, and the track
    /// fades out over the last ~1.2 s. Returns the volume mix, or nil when no sound could be added.
    private static func attachRealSpeedSound(srcAudio: AVAssetTrack, range: CMTimeRange, to composition: AVMutableComposition) -> AVMutableAudioMix? {
        let targetDur = composition.duration
        let totalSec = CMTimeGetSeconds(targetDur)
        let seg = CMTimeRangeGetIntersection(range, otherRange: srcAudio.timeRange)
        let segSec = CMTimeGetSeconds(seg.duration)
        guard totalSec.isFinite, totalSec > 0.1, segSec.isFinite, segSec > 0.1,
              let compAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            return nil
        }

        var cursor = CMTime.zero
        var joins: [Double] = []
        while CMTimeCompare(cursor, targetDur) < 0 {
            let remaining = CMTimeSubtract(targetDur, cursor)
            let chunk = CMTimeCompare(seg.duration, remaining) <= 0 ? seg.duration : remaining
            do {
                try compAudio.insertTimeRange(CMTimeRange(start: seg.start, duration: chunk), of: srcAudio, at: cursor)
            } catch {
                break
            }
            cursor = CMTimeAdd(cursor, chunk)
            if CMTimeCompare(cursor, targetDur) < 0 { joins.append(CMTimeGetSeconds(cursor)) }
        }
        if CMTimeCompare(cursor, .zero) <= 0 {
            composition.removeTrack(compAudio)
            return nil
        }

        // Volume ramps must not overlap: each one starts after the previous ends.
        let params = AVMutableAudioMixInputParameters(track: compAudio)
        let ts: CMTimeScale = 600
        let fadeOut = min(1.2, totalSec * 0.18)
        let fadeOutStart = max(0.0, totalSec - fadeOut)
        var lastEnd = 0.0
        if segSec > 0.6 {
            for j in joins {
                let dipStart = j - 0.3
                let dipEnd = min(j + 0.15, fadeOutStart)
                guard dipStart >= lastEnd, dipEnd > j else { continue }
                params.setVolumeRamp(fromStartVolume: 1.0, toEndVolume: 0.0,
                                     timeRange: CMTimeRange(start: CMTime(seconds: dipStart, preferredTimescale: ts), duration: CMTime(seconds: 0.3, preferredTimescale: ts)))
                params.setVolumeRamp(fromStartVolume: 0.0, toEndVolume: 1.0,
                                     timeRange: CMTimeRange(start: CMTime(seconds: j, preferredTimescale: ts), duration: CMTime(seconds: dipEnd - j, preferredTimescale: ts)))
                lastEnd = dipEnd
            }
        }
        if fadeOut > 0.05 && fadeOutStart >= lastEnd {
            params.setVolumeRamp(fromStartVolume: 1.0, toEndVolume: 0.0,
                                 timeRange: CMTimeRange(start: CMTime(seconds: fadeOutStart, preferredTimescale: ts), duration: CMTime(seconds: fadeOut, preferredTimescale: ts)))
        }
        let mix = AVMutableAudioMix()
        mix.inputParameters = [params]
        return mix
    }

    // MARK: - Chunked Memory-Safe Reversal (Boomerang & Slow-Mo Roller)

    private static func buildReversedClip(asset: AVAsset, videoTrack: AVAssetTrack, timeRange: CMTimeRange) -> URL? {
        let outURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("pb4u-rev-\(UUID().uuidString).mp4")
        try? FileManager.default.removeItem(at: outURL)

        let natSize = videoTrack.naturalSize
        let w = max(2, (Int(natSize.width) / 2) * 2)
        let h = max(2, (Int(natSize.height) / 2) * 2)
        guard w > 0, h > 0 else { return nil }

        guard let writer = try? AVAssetWriter(outputURL: outURL, fileType: .mp4) else { return nil }
        let vSettings: [String: Any] = [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: w,
            AVVideoHeightKey: h,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: 8_000_000,
                AVVideoExpectedSourceFrameRateKey: 30
            ]
        ]
        let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: vSettings)
        writerInput.expectsMediaDataInRealTime = false
        writerInput.transform = videoTrack.preferredTransform

        let attrs: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
            kCVPixelBufferWidthKey as String: w,
            kCVPixelBufferHeightKey as String: h
        ]
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: writerInput, sourcePixelBufferAttributes: attrs)
        guard writer.canAdd(writerInput) else { return nil }
        writer.add(writerInput)
        guard writer.startWriting() else { return nil }
        writer.startSession(atSourceTime: .zero)

        let totalSec = CMTimeGetSeconds(timeRange.duration)
        let startSec = CMTimeGetSeconds(timeRange.start)
        let batchSec = 0.45
        var cursorOut = CMTime.zero
        var prevOrigTime: CMTime? = nil

        var chunkEnd = startSec + totalSec
        while chunkEnd > startSec + 0.01 {
            autoreleasepool {
                let chunkStart = max(startSec, chunkEnd - batchSec)
                let chunkRange = CMTimeRange(
                    start: CMTime(seconds: chunkStart, preferredTimescale: 600),
                    duration: CMTime(seconds: chunkEnd - chunkStart, preferredTimescale: 600)
                )
                chunkEnd = chunkStart

                guard let reader = try? AVAssetReader(asset: asset) else { return }
                reader.timeRange = chunkRange
                let output = AVAssetReaderTrackOutput(track: videoTrack, outputSettings: [
                    kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA)
                ])
                output.alwaysCopiesSampleData = true
                guard reader.canAdd(output) else { return }
                reader.add(output)
                guard reader.startReading() else { return }

                var batch: [(CVPixelBuffer, CMTime)] = []
                while let sample = output.copyNextSampleBuffer() {
                    if let pb = CMSampleBufferGetImageBuffer(sample) {
                        let pts = CMSampleBufferGetPresentationTimeStamp(sample)
                        batch.append((pb, pts))
                    }
                }
                reader.cancelReading()

                for (pb, pts) in batch.reversed() {
                    while !writerInput.isReadyForMoreMediaData {
                        Thread.sleep(forTimeInterval: 0.005)
                    }
                    if let prev = prevOrigTime {
                        let delta = CMTimeSubtract(prev, pts)
                        let safeDelta = CMTimeGetSeconds(delta) > 0.001 ? delta : CMTime(value: 1, timescale: 30)
                        cursorOut = CMTimeAdd(cursorOut, safeDelta)
                    }
                    prevOrigTime = pts
                    _ = adaptor.append(pb, withPresentationTime: cursorOut)
                }
                batch.removeAll()
            }
        }

        writerInput.markAsFinished()
        let sem = DispatchSemaphore(value: 0)
        writer.finishWriting { sem.signal() }
        _ = sem.wait(timeout: .now() + 30)
        if writer.status == .completed {
            return outURL
        }
        try? FileManager.default.removeItem(at: outURL)
        return nil
    }

    private static func cleanup(_ url: URL?) {
        if let u = url {
            try? FileManager.default.removeItem(at: u)
        }
    }

    private static func makeError(_ msg: String) -> NSError {
        return NSError(domain: "SpinRenderer", code: 1, userInfo: [NSLocalizedDescriptionKey: msg])
    }
}
