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
        var maxSourceSec: Double = 10.0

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
        DispatchQueue.global(qos: .userInitiated).async {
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

        let safeTrim = (totalSec > 2.2) ? min(max(0.0, options.trimStartSec), totalSec * 0.15) : 0.0
        let availSec = max(0.3, totalSec - safeTrim)
        let motion = MotionPreset(compatibleRaw: look.preset)
        let usesReverse = (motion == .boomerang || motion == .slowMoRoller || (look.speed == "custom" && look.reverse))
        let maxSrc = usesReverse ? min(options.maxSourceSec, motion == .boomerang ? 3.2 : 3.6) : options.maxSourceSec
        let usedSec = min(availSec, max(0.8, maxSrc))

        // Enforce 720p max short-edge for reverse modes (boomerang / roller) just like Desktop spin.mjs
        let effectiveQuality: Int = {
            if look.quality == 540 { return 540 }
            if look.quality == 720 || usesReverse { return 720 }
            return 1080
        }()
        let aspect = OutputAspect(rawValue: look.orient) ?? .portrait9x16
        let renderSize = aspect.renderSize(quality: effectiveQuality)

        let timescale: CMTimeScale = 600
        let startTime = CMTime(seconds: safeTrim, preferredTimescale: timescale)
        let durTime = CMTime(seconds: usedSec, preferredTimescale: timescale)

        let composition = AVMutableComposition()
        guard let compVideo = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            DispatchQueue.main.async { completion(.failure(makeError("Could not initialize video composition."))) }
            return
        }

        var tempReverseURL: URL? = nil
        var flashTimes: [Double] = []
        var zoomWindow: (Double, Double)? = nil

        do {
            // Resolve speed rate sequence for custom/fsf/fastslow/super/roller
            let customRates: [Double] = {
                if !look.rates.isEmpty && (look.speed == "custom" || motion == .fastSlowFast || motion == .fastThenSlow || motion == .slowMoRoller || motion == .superSlow) {
                    return look.rates.map { max(0.25, min(4.0, $0)) }
                }
                switch motion {
                case .superSlow: return [0.25]
                case .fastSlowFast: return [2.0, 0.5, 2.0]
                case .fastThenSlow: return [2.0, 0.5]
                case .slowMoRoller: return [1.0, 0.25, 2.0, 0.5]
                default: return []
                }
            }()

            if motion == .original {
                let r = CMTimeRange(start: startTime, duration: durTime)
                try compVideo.insertTimeRange(r, of: baseVideoTrack, at: .zero)
                if look.audio == "original", let srcAudio = baseAsset.tracks(withMediaType: .audio).first,
                   let compAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                    try? compAudio.insertTimeRange(r, of: srcAudio, at: .zero)
                }
            } else if motion == .slowMo {
                let clampedDur = min(usedSec, 7.5)
                let srcRange = CMTimeRange(start: startTime, duration: CMTime(seconds: clampedDur, preferredTimescale: timescale))
                try compVideo.insertTimeRange(srcRange, of: baseVideoTrack, at: .zero)
                let targetSec = min(16.0, clampedDur * 2.0)
                compVideo.scaleTimeRange(CMTimeRange(start: .zero, duration: srcRange.duration), toDuration: CMTime(seconds: targetSec, preferredTimescale: timescale))
                flashTimes = [0.0]
                zoomWindow = (0.0, targetSec)
            } else if motion == .speedRamp {
                if usedSec < 1.8 {
                    let r = CMTimeRange(start: startTime, duration: durTime)
                    try compVideo.insertTimeRange(r, of: baseVideoTrack, at: .zero)
                    let outDur = usedSec * 1.8
                    compVideo.scaleTimeRange(CMTimeRange(start: .zero, duration: durTime), toDuration: CMTime(seconds: outDur, preferredTimescale: timescale))
                    zoomWindow = (0.0, outDur)
                } else {
                    // Aligned 1:1 with Desktop spin.mjs: 25% fast (2x) -> 50% slow (0.5x) -> 25% fast (2x)
                    let p1 = usedSec * 0.25
                    let p2 = usedSec * 0.50
                    let p3 = max(0.2, usedSec - p1 - p2)

                    let r1 = CMTimeRange(start: startTime, duration: CMTime(seconds: p1, preferredTimescale: timescale))
                    try compVideo.insertTimeRange(r1, of: baseVideoTrack, at: .zero)
                    let d1 = p1 / 2.0
                    compVideo.scaleTimeRange(CMTimeRange(start: .zero, duration: r1.duration), toDuration: CMTime(seconds: d1, preferredTimescale: timescale))

                    let c2 = composition.duration
                    let r2 = CMTimeRange(start: CMTime(seconds: safeTrim + p1, preferredTimescale: timescale), duration: CMTime(seconds: p2, preferredTimescale: timescale))
                    try compVideo.insertTimeRange(r2, of: baseVideoTrack, at: c2)
                    let d2 = p2 * 2.0
                    compVideo.scaleTimeRange(CMTimeRange(start: c2, duration: r2.duration), toDuration: CMTime(seconds: d2, preferredTimescale: timescale))

                    let c3 = composition.duration
                    let r3 = CMTimeRange(start: CMTime(seconds: safeTrim + p1 + p2, preferredTimescale: timescale), duration: CMTime(seconds: p3, preferredTimescale: timescale))
                    try compVideo.insertTimeRange(r3, of: baseVideoTrack, at: c3)
                    let d3 = p3 / 2.0
                    compVideo.scaleTimeRange(CMTimeRange(start: c3, duration: r3.duration), toDuration: CMTime(seconds: d3, preferredTimescale: timescale))

                    flashTimes = [d1]
                    zoomWindow = (d1, d1 + d2)
                }
            } else if motion == .boomerang {
                let boomWindow = min(usedSec, 3.2)
                let boomStart = safeTrim + max(0.0, (usedSec - boomWindow) * 0.5)
                let range = CMTimeRange(start: CMTime(seconds: boomStart, preferredTimescale: timescale), duration: CMTime(seconds: boomWindow, preferredTimescale: timescale))
                try compVideo.insertTimeRange(range, of: baseVideoTrack, at: .zero)
                let fwdOut = boomWindow * 1.15
                compVideo.scaleTimeRange(CMTimeRange(start: .zero, duration: range.duration), toDuration: CMTime(seconds: fwdOut, preferredTimescale: timescale))

                if let revURL = buildReversedClip(asset: baseAsset, videoTrack: baseVideoTrack, timeRange: range) {
                    tempReverseURL = revURL
                    let revAsset = AVURLAsset(url: revURL, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
                    if let revTrack = revAsset.tracks(withMediaType: .video).first {
                        let revDur = revAsset.duration
                        let cursor = composition.duration
                        try compVideo.insertTimeRange(CMTimeRange(start: .zero, duration: revDur), of: revTrack, at: cursor)
                        let revOut = CMTimeGetSeconds(revDur) * 1.15
                        compVideo.scaleTimeRange(CMTimeRange(start: cursor, duration: revDur), toDuration: CMTime(seconds: revOut, preferredTimescale: timescale))
                        flashTimes = [fwdOut]
                        zoomWindow = (0.0, fwdOut + revOut)
                    }
                }
            } else {
                // Multi-segment rate sequence: Fast-Slow-Fast [2, 0.5, 2], Fast->Slow [2, 0.5], Super Slow [0.25], Slow-Mo Roller [1, 0.25, 2, 0.5] + reverse
                let rates = customRates.isEmpty ? [0.5] : customRates
                let clampedSrc = (rates.count == 1 && rates[0] <= 0.3) ? min(usedSec, 4.2) : usedSec
                let partSec = clampedSrc / Double(rates.count)
                var slowZoomStart: Double? = nil
                var slowZoomEnd: Double? = nil

                for (idx, rate) in rates.enumerated() {
                    let segStart = safeTrim + Double(idx) * partSec
                    let segRange = CMTimeRange(start: CMTime(seconds: segStart, preferredTimescale: timescale), duration: CMTime(seconds: partSec, preferredTimescale: timescale))
                    let cursor = composition.duration
                    let cursorSec = CMTimeGetSeconds(cursor)
                    try compVideo.insertTimeRange(segRange, of: baseVideoTrack, at: cursor)
                    let segOutSec = max(0.15, min(8.0, partSec / rate))
                    compVideo.scaleTimeRange(CMTimeRange(start: cursor, duration: segRange.duration), toDuration: CMTime(seconds: segOutSec, preferredTimescale: timescale))
                    if idx > 0 && rate < 0.8 && rates[idx - 1] >= 1.0 {
                        flashTimes.append(cursorSec)
                    }
                    if rate < 0.85 && slowZoomStart == nil {
                        slowZoomStart = cursorSec
                        slowZoomEnd = cursorSec + segOutSec
                    }
                }
                if let zs = slowZoomStart, let ze = slowZoomEnd {
                    zoomWindow = (zs, ze)
                }

                // Append reversed mirror half for Slow-Mo Roller or custom reverse
                if usesReverse {
                    let revWindow = min(clampedSrc, 3.4)
                    let revRange = CMTimeRange(start: startTime, duration: CMTime(seconds: revWindow, preferredTimescale: timescale))
                    if let revURL = buildReversedClip(asset: baseAsset, videoTrack: baseVideoTrack, timeRange: revRange) {
                        tempReverseURL = revURL
                        let revAsset = AVURLAsset(url: revURL, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
                        if let revTrack = revAsset.tracks(withMediaType: .video).first {
                            let revDur = revAsset.duration
                            let cursor = composition.duration
                            let turnSec = CMTimeGetSeconds(cursor)
                            try compVideo.insertTimeRange(CMTimeRange(start: .zero, duration: revDur), of: revTrack, at: cursor)
                            // Play reverse pass smoothly (1.15x slight slow) so roller turnaround feels dramatic
                            let revOut = min(6.5, CMTimeGetSeconds(revDur) * 1.15)
                            compVideo.scaleTimeRange(CMTimeRange(start: cursor, duration: revDur), toDuration: CMTime(seconds: revOut, preferredTimescale: timescale))
                            flashTimes.append(turnSec)
                        }
                    }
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
        var audioMix: AVMutableAudioMix? = nil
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
                if enableZoom, let (zs, ze) = zoomWindow, ze > zs + 0.1, tSec >= zs && tSec <= ze {
                    let frac = (tSec - zs) / (ze - zs)
                    scale *= CGFloat(1.0 + 0.14 * sin(frac * .pi))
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
        _ = sem.wait(timeout: .now() + 20)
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
