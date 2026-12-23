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
/// background music with smooth fade-in/fade-out, and an optional intro / outro clip around the spin.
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
        /// Clips made by `prepareEndClip`, played before and after the spin. nil (or a missing file) = none.
        var introURL: URL? = nil
        var outroURL: URL? = nil
        var trimStartSec: Double = 0.25
        /// Recorded with a fixed time button: the video is as long as the recording, whatever length the look has (Auto stays Auto).
        var fixedTime = false
        /// A 45 s video is recorded for 45 s; every other recording is stopped at 30 s or earlier.
        var maxSourceSec: Double = 46.0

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

    // MARK: - Speed plan and video length (no AVFoundation in here, so it can be tested on its own)

    /// Slowest speed the normal and fast parts are eased to when a video has to get longer. Still looks like normal speed.
    private static let normalFloor = 0.75
    /// Boomerang plays at most this much of the recording.
    private static let boomerangSourceSec = 10.0
    /// Original speed cannot be eased by a few percent when a camera starts late, so it records this much more.
    private static let plainMarginSec = 0.3
    /// Custom speeds that are all slow cannot be eased either, and the first 0.25 s of a recording is skipped.
    private static let customMarginSec = 0.65

    struct SegSpec {
        let srcOffset: Double
        let srcDur: Double
        var outDur: Double
        let rate: Double
        let isHeroSlow: Bool
    }

    struct SpeedPlan {
        var segs: [SegSpec]
        var revSrcDur: Double
        var revOutSec: Double
        /// How often the whole pass is played: more than once only for a 30-45 s Boomerang.
        var cycles: Int
        var totalOutSec: Double { (segs.reduce(0.0) { $0 + $1.outDur } + revOutSec) * Double(cycles) }
    }

    /// The video length chosen in Studio, without intro and outro; 0 = Auto.
    private static func chosenSeconds(_ look: SpinStudioLook) -> Double {
        look.targetDuration > 0 ? Double(max(1, min(60, look.targetDuration))) : 0.0
    }

    /// Single continuous pass across 100% of the raw clip (ZERO cut-off; only a 30-45 s Boomerang goes forward and back twice).
    static func planMotion(look: SpinStudioLook, usedSec: Double) -> SpeedPlan {
        let motion = MotionPreset(compatibleRaw: look.preset)
        let isCustomPreset = look.preset.lowercased() == "custom"
        let usesReverse = (motion == .boomerang || motion == .slowMoRoller || (isCustomPreset && look.reverse))
        var segs: [SegSpec] = []
        // Slow only a short highlight in the middle of the recording (45% lead-in, 10% slow, 45% tail), so that
        // every normal or fast part is longer than the slow part. Very short clips are slowed whole.
        func addHighlight(edgeRate: Double, slowRate: Double) {
            if usedSec < 1.4 {
                segs.append(SegSpec(srcOffset: 0.0, srcDur: usedSec, outDur: usedSec / 0.50, rate: 0.5, isHeroSlow: true))
                return
            }
            let p1 = usedSec * 0.45
            let p2 = usedSec * 0.10
            let p3 = usedSec - p1 - p2
            segs.append(SegSpec(srcOffset: 0.0, srcDur: p1, outDur: p1 / edgeRate, rate: edgeRate, isHeroSlow: false))
            segs.append(SegSpec(srcOffset: p1, srcDur: p2, outDur: p2 / slowRate, rate: slowRate, isHeroSlow: true))
            segs.append(SegSpec(srcOffset: p1 + p2, srcDur: p3, outDur: p3 / edgeRate, rate: edgeRate, isHeroSlow: false))
        }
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
                addHighlight(edgeRate: 1.0, slowRate: 0.5)
            case .superSlow:
                addHighlight(edgeRate: 1.0, slowRate: 0.25)
            case .speedRamp, .fastSlowFast:
                addHighlight(edgeRate: 2.0, slowRate: 0.5)
            case .fastThenSlow:
                if usedSec < 1.4 {
                    segs.append(SegSpec(srcOffset: 0.0, srcDur: usedSec, outDur: usedSec * 2.0, rate: 0.5, isHeroSlow: true))
                } else {
                    let p1 = usedSec * 0.90
                    let p2 = max(0.2, usedSec - p1)
                    segs.append(SegSpec(srcOffset: 0.0, srcDur: p1, outDur: p1 / 2.0, rate: 2.0, isHeroSlow: false))
                    segs.append(SegSpec(srcOffset: p1, srcDur: p2, outDur: p2 / 0.50, rate: 0.50, isHeroSlow: true))
                }
            case .slowMoRoller:
                // Uses 100% of the full raw clip in forward multi-speed roller + crisp reverse finale of the last <=4.5s
                let w: [(Double, Double, Bool)] = [(0.45, 1.25, false), (0.05, 0.50, true), (0.45, 2.0, false), (0.05, 0.50, true)]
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
        var revOutSec = usesReverse ? (revSrcDur * 1.15) : 0.0
        var cycles = 1

        let targetSec = chosenSeconds(look)
        if targetSec > 0.0 && motion == .boomerang {
            // Forward and back once for 15-25 s, twice for 30-45 s; three times at most, so a recording stopped at once is not repeated over and over.
            let turns = Int((targetSec * normalFloor / (2.0 * usedSec) - 0.001).rounded(.up))
            cycles = max(1, min(3, turns))
            segs[0].outDur = min(targetSec / (2.0 * Double(cycles)), usedSec / normalFloor)
            revOutSec = segs[0].outDur
        } else if targetSec > 0.0 && (motion != .original || isCustomPreset) {
            let cur = segs.reduce(0.0) { $0 + $1.outDur } + revOutSec
            if cur > targetSec {
                // Compress proportionally so 100% of the full raw clip fits inside targetSec (never crops!)
                let scale = targetSec / cur
                for i in segs.indices { segs[i].outDur *= scale }
                revOutSec *= scale
            } else {
                // Longer: only the normal and fast parts are eased towards normal speed, so the slow part stays as short as it was.
                func room(_ srcDur: Double, _ outDur: Double) -> Double { max(0.0, srcDur / normalFloor - outDur) }
                let revRoom = usesReverse ? room(revSrcDur, revOutSec) : 0.0
                let total = segs.reduce(revRoom) { $0 + ($1.isHeroSlow ? 0.0 : room($1.srcDur, $1.outDur)) }
                if total > 0.0 {
                    let share = min(1.0, (targetSec - cur) / total)
                    for i in segs.indices where !segs[i].isHeroSlow {
                        segs[i].outDur += room(segs[i].srcDur, segs[i].outDur) * share
                    }
                    revOutSec += revRoom * share
                }
            }
        }
        return SpeedPlan(segs: segs, revSrcDur: revSrcDur, revOutSec: revOutSec, cycles: cycles)
    }

    /// 8s button = 8 s of recording = an 8 s video. Stopped by hand after 5 s: a 5 s video. Custom speeds that are all slow
    /// keep the operator's slow motion, so their video is longer than the recording.
    static func lookForFixedTime(_ look: SpinStudioLook, recordedSec: Double) -> SpinStudioLook {
        guard look.targetDuration > 0 else { return look }
        let allSlow = look.preset.lowercased() == "custom" && !look.rates.isEmpty && look.rates.allSatisfy { $0 < 0.9 }
        var out = look
        out.targetDuration = allSlow ? 0 : max(1, Int(recordedSec.rounded()))
        return out
    }

    /// Follow only (a fixed time button decides by itself). How long to record for the video length chosen in Studio: 20 s chosen = 20 s of turning = a 20 s video.
    /// Boomerang turns for half of it and plays that forward and back. Custom speeds that make a video longer than its
    /// recording need less, or the slow motion the operator set would be lost. 0 = no length chosen (Auto).
    static func recordSeconds(for look: SpinStudioLook) -> Double {
        let target = chosenSeconds(look)
        guard target > 0.0 else { return 0.0 }
        if look.preset.lowercased() == "custom" {
            var auto = look
            auto.targetDuration = 0
            return target / max(1.0, planMotion(look: auto, usedSec: target).totalOutSec / target) + customMarginSec
        }
        switch MotionPreset(compatibleRaw: look.preset) {
        case .boomerang: return min(boomerangSourceSec, target / 2.0)
        case .original: return target + plainMarginSec
        default: return target
        }
    }

    /// The shortest recording that still gives the chosen length (the arm stopped early). 0 = no length chosen (Auto).
    static func shortestRecordSeconds(for look: SpinStudioLook) -> Double {
        let best = recordSeconds(for: look)
        let target = chosenSeconds(look)
        guard best > 0.0 else { return 0.0 }
        if MotionPreset(compatibleRaw: look.preset) == .original && look.preset.lowercased() != "custom" { return best }
        var sec = 2.5
        while sec < best && planMotion(look: look, usedSec: sec - 0.25).totalOutSec < target - 0.05 { sec += 0.25 }
        return min(sec, best)
    }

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

        let look = options.fixedTime ? lookForFixedTime(options.look, recordedSec: totalSec) : options.look
        let motion = MotionPreset(compatibleRaw: look.preset)
        let isCustomPreset = look.preset.lowercased() == "custom"
        let targetSec = chosenSeconds(look)
        let plainFixed = motion == .original && !isCustomPreset && targetSec > 0.0
        let fullTrim = (totalSec > 2.2) ? min(max(0.0, options.trimStartSec), totalSec * 0.12) : 0.0
        // Original speed needs every second of the chosen length: skip less at the start when the recording has none to spare
        let safeTrim = plainFixed ? min(fullTrim, max(0.0, totalSec - targetSec)) : fullTrim
        let availSec = max(0.3, totalSec - safeTrim)
        let usesReverse = (motion == .boomerang || motion == .slowMoRoller || (isCustomPreset && look.reverse))
        // Always edit 100% of the full raw recording (up to 10s full-spin chunked reverse for Boomerang).
        // Original speed cannot be fitted to a chosen length, so what is over that length is left out at the end.
        let maxSrc: Double = {
            if motion == .boomerang { return min(options.maxSourceSec, boomerangSourceSec) }
            if plainFixed { return min(options.maxSourceSec, targetSec) }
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

        // Intro: the recording's own frames hold its place in the video track (a track has one size and one rotation, so another
        // clip cannot be put in it); the composition handler draws the intro over them. Everything below counts from mainStart.
        let introClip: EndClipReader? = options.introURL.flatMap { EndClipReader(url: $0) }.flatMap { clip in
            holdPlace(clip.duration, in: compVideo, at: .zero, from: baseVideoTrack, start: startTime, available: durTime) ? clip : nil
        }
        let mainStart = introClip?.duration ?? .zero
        let mainStartSec = CMTimeGetSeconds(mainStart)

        do {
            let plan = planMotion(look: look, usedSec: usedSec)
            let segs = plan.segs
            let revSrcDur = plan.revSrcDur
            let revSrcStart = effectiveTrim + max(0.0, usedSec - revSrcDur)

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

            // Build the single continuous timeline (100% of raw clip; only a 30-45 s Boomerang plays it twice)
            var lowestRate = 10.0
            var bestZooms: [(Double, Double)] = []
            for _ in 0..<plan.cycles {
                var bestZoom: (Double, Double)? = nil
                lowestRate = 10.0
                for (idx, seg) in segs.enumerated() {
                    let segRange = CMTimeRange(
                        start: CMTime(seconds: effectiveTrim + seg.srcOffset, preferredTimescale: timescale),
                        duration: CMTime(seconds: seg.srcDur, preferredTimescale: timescale)
                    )
                    let cursor = composition.duration
                    let cursorSec = CMTimeGetSeconds(cursor) - mainStartSec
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
                    let turnSec = CMTimeGetSeconds(cursor) - mainStartSec
                    try compVideo.insertTimeRange(CMTimeRange(start: .zero, duration: revDur), of: rt, at: cursor)
                    let revOut = max(0.25, plan.revOutSec)
                    compVideo.scaleTimeRange(
                        CMTimeRange(start: cursor, duration: revDur),
                        toDuration: CMTime(seconds: revOut, preferredTimescale: timescale)
                    )
                    flashTimes.append(turnSec)
                }
                if let bz = bestZoom { bestZooms.append(bz) }
            }

            let totalBuiltSec = CMTimeGetSeconds(composition.duration) - mainStartSec
            if !bestZooms.isEmpty && lowestRate < 0.9 {
                zoomWindows.append(contentsOf: bestZooms)
            } else if totalBuiltSec > 0.6 {
                zoomWindows.append((totalBuiltSec * 0.18, totalBuiltSec * 0.78))
            }

            // Original mic sound: never slowed or sped up with the video (like other 360 apps). Original 1x inserts it
            // once, as before; slowed, fast or reversed looks play it at real speed and repeat it until the video ends.
            if look.audio == "original",
               let srcAudio = baseAsset.tracks(withMediaType: .audio).first {
                let mainEnd = composition.duration
                let videoSec = CMTimeGetSeconds(mainEnd) - mainStartSec
                if motion == .original && !usesReverse && abs(videoSec - usedSec) < 0.05 {
                    if let compAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                        try? compAudio.insertTimeRange(CMTimeRange(start: startTime, duration: durTime), of: srcAudio, at: mainStart)
                    }
                } else {
                    originalSoundMix = attachRealSpeedSound(
                        srcAudio: srcAudio,
                        range: CMTimeRange(start: startTime, duration: durTime),
                        to: composition,
                        over: CMTimeRange(start: mainStart, end: mainEnd)
                    )
                }
            }
        } catch {
            cleanup(tempReverseURL)
            DispatchQueue.main.async { completion(.failure(error)) }
            return
        }

        compVideo.preferredTransform = baseVideoTrack.preferredTransform
        let mainEnd = CMTimeRangeGetEnd(compVideo.timeRange)
        let mainTotalSec = max(0.5, CMTimeGetSeconds(mainEnd) - mainStartSec)

        let outroClip: EndClipReader? = options.outroURL.flatMap { EndClipReader(url: $0) }.flatMap { clip in
            holdPlace(clip.duration, in: compVideo, at: mainEnd, from: baseVideoTrack, start: startTime, available: durTime) ? clip : nil
        }
        let outTotalSec = max(0.5, CMTimeGetSeconds(compVideo.timeRange.duration))

        // A clip with sound of its own is heard as it is (not when the look is muted).
        if look.audio != "none" {
            introClip?.addSound(to: composition, at: .zero)
            outroClip?.addSound(to: composition, at: mainEnd)
        }

        // Attach background music when audio mode == "music". It starts and ends with the spin next to a clip that has its own
        // sound, and plays on over a silent clip.
        var audioMix: AVMutableAudioMix? = originalSoundMix
        if look.audio == "music", let musicURL = options.musicURL {
            let musicStart = introClip?.hasSound == true ? mainStart : .zero
            let musicEnd = outroClip?.hasSound == true ? mainEnd : CMTimeRangeGetEnd(compVideo.timeRange)
            audioMix = attachMusic(url: musicURL, to: composition, over: CMTimeRange(start: musicStart, end: musicEnd), volume: Float(max(0, min(100, look.volume))) / 100.0)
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
                let tSec = CMTimeGetSeconds(request.compositionTime) - mainStartSec      // counted from the start of the spin

                // 0. Intro / outro: the clip alone, without the look, frame, text or effects of the spin
                if tSec < -0.001 || tSec > mainTotalSec - 0.001 {
                    let clip = tSec < 0 ? introClip : outroClip
                    let clipSec = tSec < 0 ? tSec + mainStartSec : tSec - mainTotalSec
                    if let img = clip?.frame(at: clipSec, targetSize: renderSize) {
                        request.finish(with: img, context: SpinRenderer.sharedCIContext)
                        return
                    }
                }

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
                        let fadeAlpha = SpinRenderer.computeTextFadeAlpha(t: tSec, total: mainTotalSec)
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
        videoComp.frameDuration = CMTime(value: 1, timescale: outputFps)
        // Decouple frame timing from the composition's source track so 60/120 fps captures and 2x scaleTimeRange
        // segments NEVER emit >30 fps / VFR timestamps (iOS Photos & QuickTime auto-enable Slo-Mo >= ~85-100 fps).
        videoComp.sourceTrackIDForFrameTiming = kCMPersistentTrackID_Invalid

        let outURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("pb4u-360-render-\(UUID().uuidString).mp4")
        try? FileManager.default.removeItem(at: outURL)

        // Primary path: strict 30 fps CFR AVAssetReader + AVAssetWriter with explicit H.264 bitrate control,
        // +faststart, and zero Apple Slo-Mo metadata. Guarantees iPhone Photos / QuickTime never trigger Slo-Mo
        // and keeps 720p exports ~12-15 MB (well under the 27 MB cloud-sync limit).
        let writerResult = exportStrict30FpsMP4(
            composition: composition,
            videoComp: videoComp,
            audioMix: audioMix,
            renderSize: renderSize,
            effectiveQuality: effectiveQuality,
            outTotalSec: outTotalSec,
            outURL: outURL,
            progress: progress
        )
        switch writerResult {
        case .success(let writtenURL):
            introClip?.close()
            outroClip?.close()
            opticalReader?.close()
            cleanup(tempReverseURL)
            DispatchQueue.main.async {
                progress?(1.0)
                completion(.success(writtenURL))
            }
            return
        case .failure:
            try? FileManager.default.removeItem(at: outURL)
            // Never lose the guest's edited video to an intro or outro: make it again without them.
            if introClip != nil || outroClip != nil {
                introClip?.close()
                outroClip?.close()
                opticalReader?.close()
                cleanup(tempReverseURL)
                var plain = options
                plain.introURL = nil
                plain.outroURL = nil
                renderSync(sourceURL: sourceURL, options: plain, progress: progress, completion: completion)
                return
            }
        }

        // Fallback path: AVAssetExportSession (also decoupled via sourceTrackIDForFrameTiming = Invalid & empty metadata).
        // IMPORTANT: Always use AVAssetExportPresetHighestQuality with custom AVMutableVideoComposition
        // because fixed-dimension presets (1920x1080 / 1280x720 / 960x540) force landscape sizing or fail (-11841)
        // on portrait (9:16) and square (1:1) compositions.
        let avail = AVAssetExportSession.allExportPresets()
        let desiredPreset: String = avail.contains(AVAssetExportPresetHighestQuality)
            ? AVAssetExportPresetHighestQuality
            : AVAssetExportPresetMediumQuality

        guard let exporter = AVAssetExportSession(asset: composition, presetName: desiredPreset) else {
            opticalReader?.close()
            cleanup(tempReverseURL)
            if let safe30 = normalizeHighFpsFallbackSync(sourceURL: sourceURL) {
                DispatchQueue.main.async {
                    progress?(1.0)
                    completion(.success(safe30))
                }
            } else {
                DispatchQueue.main.async { completion(.failure(makeError("Could not create video exporter."))) }
            }
            return
        }
        exporter.outputURL = outURL
        exporter.outputFileType = .mp4
        exporter.shouldOptimizeForNetworkUse = true
        exporter.metadata = []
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
            if exporter.status == .completed {
                DispatchQueue.main.async {
                    progress?(1.0)
                    completion(.success(outURL))
                }
                return
            }
            let exportErr = exporter.error ?? makeError("Video export failed.")
            try? FileManager.default.removeItem(at: outURL)
            // If full FX export failed on a high-FPS capture (>65 fps, e.g. 120 fps),
            // produce a plain 1x 30 fps CFR copy before returning so guests never receive a raw 120 fps Slo-Mo file.
            if let safe30 = normalizeHighFpsFallbackSync(sourceURL: sourceURL) {
                DispatchQueue.main.async {
                    progress?(1.0)
                    completion(.success(safe30))
                }
            } else {
                DispatchQueue.main.async {
                    progress?(1.0)
                    completion(.failure(exportErr))
                }
            }
        }
    }

    // MARK: - Strict 30 fps CFR Writer (Prevents iOS Photos / QuickTime Slo-Mo Detection)

    private static let outputFps: Int32 = 30

    private static func targetVideoBitrate(width: Int, height: Int, quality: Int, outTotalSec: Double) -> Int {
        let shortSide = min(width, height)
        let isLong = outTotalSec >= 29.0
        if shortSide <= 560 || quality <= 540 {
            return isLong ? 1_400_000 : 1_600_000
        }
        if shortSide <= 740 || quality <= 720 {
            return isLong ? 2_400_000 : 2_800_000
        }
        return isLong ? 4_000_000 : 5_000_000
    }

    /// Exports an `AVMutableComposition` + `AVMutableVideoComposition` via `AVAssetReader` + `AVAssetWriter`
    /// onto a strictly monotonic 30 fps constant-frame-rate timeline (`0/30, 1/30, 2/30, ...`) with controlled
    /// H.264 bitrate, `+faststart`, and zero QuickTime Slo-Mo metadata.
    private static func exportStrict30FpsMP4(
        composition: AVMutableComposition,
        videoComp: AVMutableVideoComposition,
        audioMix: AVMutableAudioMix?,
        renderSize: CGSize,
        effectiveQuality: Int,
        outTotalSec: Double,
        outURL: URL,
        progress: ((Float) -> Void)?
    ) -> Result<URL, Error> {
        let outW = max(2, (Int(renderSize.width.rounded()) / 2) * 2)
        let outH = max(2, (Int(renderSize.height.rounded()) / 2) * 2)
        let compVideoTracks = composition.tracks(withMediaType: .video)
        guard !compVideoTracks.isEmpty else {
            return .failure(makeError("No video track in composition."))
        }

        let reader: AVAssetReader
        let writer: AVAssetWriter
        do {
            reader = try AVAssetReader(asset: composition)
            writer = try AVAssetWriter(outputURL: outURL, fileType: .mp4)
        } catch {
            return .failure(error)
        }

        writer.shouldOptimizeForNetworkUse = true
        writer.metadata = []

        let readerVideoOut = AVAssetReaderVideoCompositionOutput(
            videoTracks: compVideoTracks,
            videoSettings: [
                kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA)
            ]
        )
        readerVideoOut.videoComposition = videoComp
        readerVideoOut.alwaysCopiesSampleData = false
        guard reader.canAdd(readerVideoOut) else {
            return .failure(makeError("Could not attach video reader output."))
        }
        reader.add(readerVideoOut)

        let videoBitrate = targetVideoBitrate(width: outW, height: outH, quality: effectiveQuality, outTotalSec: outTotalSec)
        let videoSettings: [String: Any] = [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: outW,
            AVVideoHeightKey: outH,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: videoBitrate,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoExpectedSourceFrameRateKey: Int(outputFps),
                AVVideoMaxKeyFrameIntervalKey: Int(outputFps),
                AVVideoAllowFrameReorderingKey: false
            ]
        ]
        let videoWriterInput = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
        videoWriterInput.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(
            assetWriterInput: videoWriterInput,
            sourcePixelBufferAttributes: [
                kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
                kCVPixelBufferWidthKey as String: outW,
                kCVPixelBufferHeightKey as String: outH
            ]
        )
        guard writer.canAdd(videoWriterInput) else {
            return .failure(makeError("Could not attach H.264 video writer input."))
        }
        writer.add(videoWriterInput)

        var readerAudioOut: AVAssetReaderAudioMixOutput? = nil
        var audioWriterInput: AVAssetWriterInput? = nil
        let compAudioTracks = composition.tracks(withMediaType: .audio)
        if !compAudioTracks.isEmpty {
            let pcmSettings: [String: Any] = [
                AVFormatIDKey: Int(kAudioFormatLinearPCM),
                AVSampleRateKey: 44100.0,
                AVNumberOfChannelsKey: 2,
                AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false,
                AVLinearPCMIsNonInterleaved: false
            ]
            let aOut = AVAssetReaderAudioMixOutput(audioTracks: compAudioTracks, audioSettings: pcmSettings)
            if let am = audioMix {
                aOut.audioMix = am
            }
            aOut.alwaysCopiesSampleData = false
            let aacSettings: [String: Any] = [
                AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                AVSampleRateKey: 44100.0,
                AVNumberOfChannelsKey: 2,
                AVEncoderBitRateKey: 128_000
            ]
            let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: aacSettings)
            aIn.expectsMediaDataInRealTime = false
            if reader.canAdd(aOut) && writer.canAdd(aIn) {
                reader.add(aOut)
                writer.add(aIn)
                readerAudioOut = aOut
                audioWriterInput = aIn
            }
        }

        guard writer.startWriting() else {
            return .failure(writer.error ?? makeError("Could not start video writer."))
        }
        guard reader.startReading() else {
            writer.cancelWriting()
            return .failure(reader.error ?? makeError("Could not start video reader."))
        }
        writer.startSession(atSourceTime: .zero)

        let group = DispatchGroup()
        let videoQueue = DispatchQueue(label: "com.photobooth4u.spinrender.vwrite", qos: .userInitiated)
        let audioQueue = DispatchQueue(label: "com.photobooth4u.spinrender.awrite", qos: .userInitiated)

        var emittedFrames: Int64 = 0
        var videoFailed = false
        var audioFailed = false

        var videoFinished = false
        var nextAllowedSlot: Int64 = 0
        var lastReportedPct: Float = 0.0
        var lastReportedAt: CFAbsoluteTime = 0
        let fpsDouble = Double(outputFps)

        group.enter()
        videoWriterInput.requestMediaDataWhenReady(on: videoQueue) {
            while !videoFinished && videoWriterInput.isReadyForMoreMediaData {
                if reader.status != .reading || writer.status == .failed || writer.status == .cancelled {
                    if reader.status == .failed || writer.status == .failed {
                        videoFailed = true
                    }
                    videoFinished = true
                    videoWriterInput.markAsFinished()
                    group.leave()
                    return
                }
                autoreleasepool {
                    guard let sample = readerVideoOut.copyNextSampleBuffer() else {
                        videoFinished = true
                        videoWriterInput.markAsFinished()
                        group.leave()
                        return
                    }
                    guard let pixelBuf = CMSampleBufferGetImageBuffer(sample) else {
                        return
                    }
                    let rawPts = CMSampleBufferGetPresentationTimeStamp(sample)
                    let ptsSec = CMTimeGetSeconds(rawPts)
                    let maxValidPts = max(outTotalSec + 30.0, 3600.0)
                    guard ptsSec.isFinite && ptsSec >= -0.001 && ptsSec <= maxValidPts else { return }

                    // Quantize onto a strict 30 fps CFR grid (>= 1/30 s gap between every frame).
                    // Preserves exact A/V sync while making >30 fps spikes mathematically impossible.
                    let slot = Int64((max(0.0, ptsSec) * fpsDouble).rounded())
                    if emittedFrames > 0 && slot < nextAllowedSlot {
                        return
                    }
                    let outSlot = max(nextAllowedSlot, slot)
                    let outPts = CMTime(value: outSlot, timescale: outputFps)
                    if adaptor.append(pixelBuf, withPresentationTime: outPts) {
                        emittedFrames += 1
                        nextAllowedSlot = outSlot + 1
                        if let prog = progress, outTotalSec > 0.1 {
                            let now = CFAbsoluteTimeGetCurrent()
                            if now - lastReportedAt >= 0.10 {
                                let pct = Float(min(0.98, max(0.0, Double(outSlot) / (fpsDouble * outTotalSec))))
                                if pct > lastReportedPct {
                                    lastReportedPct = pct
                                    lastReportedAt = now
                                    DispatchQueue.main.async { prog(pct) }
                                }
                            }
                        }
                    } else if writer.status == .failed || writer.status == .cancelled {
                        videoFailed = true
                        videoFinished = true
                        videoWriterInput.markAsFinished()
                        group.leave()
                    }
                }
            }
        }

        if let aOut = readerAudioOut, let aIn = audioWriterInput {
            var audioFinished = false
            group.enter()
            aIn.requestMediaDataWhenReady(on: audioQueue) {
                while !audioFinished && aIn.isReadyForMoreMediaData {
                    if reader.status != .reading || writer.status == .failed || writer.status == .cancelled {
                        if reader.status == .failed || writer.status == .failed {
                            audioFailed = true
                        }
                        audioFinished = true
                        aIn.markAsFinished()
                        group.leave()
                        return
                    }
                    autoreleasepool {
                        guard let sample = aOut.copyNextSampleBuffer() else {
                            audioFinished = true
                            aIn.markAsFinished()
                            group.leave()
                            return
                        }
                        if !aIn.append(sample) {
                            if writer.status == .failed || writer.status == .cancelled {
                                audioFailed = true
                            }
                            audioFinished = true
                            aIn.markAsFinished()
                            group.leave()
                        }
                    }
                }
            }
        }

        group.wait()

        if videoFailed || audioFailed || reader.status == .failed || writer.status == .failed || emittedFrames <= 0 {
            let err = writer.error ?? reader.error ?? makeError("Strict 30 fps video export failed.")
            reader.cancelReading()
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: outURL)
            return .failure(err)
        }

        let finishSem = DispatchSemaphore(value: 0)
        writer.finishWriting { finishSem.signal() }
        let waited = finishSem.wait(timeout: .now() + 45)
        if waited == .timedOut || writer.status != .completed {
            let err = writer.error ?? makeError("Video writer finish timed out.")
            reader.cancelReading()
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: outURL)
            return .failure(err)
        }

        let fileSize = (try? FileManager.default.attributesOfItem(atPath: outURL.path)[.size] as? NSNumber)?.intValue ?? 0
        guard fileSize > 1024 else {
            try? FileManager.default.removeItem(at: outURL)
            return .failure(makeError("Exported video file was empty."))
        }
        return .success(outURL)
    }

    /// Raw-fallback guard: if full FX export fails on a high-frame-rate capture (>65 fps, e.g. 120 fps),
    /// transcodes a plain 1x 30 fps CFR copy synchronously on the caller's background queue so guests never
    /// receive a raw 120 fps Slo-Mo file (even when the screen was closed mid-render).
    /// Returns `nil` if the source is already <=65 fps or if normalization cannot run.
    private static func normalizeHighFpsFallbackSync(sourceURL: URL) -> URL? {
        let asset = AVURLAsset(url: sourceURL, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let srcVideo = asset.tracks(withMediaType: .video).first else {
            return nil
        }
        let srcFps = srcVideo.nominalFrameRate
        let minDurSec = CMTimeGetSeconds(srcVideo.minFrameDuration)
        let peakFps = (minDurSec.isFinite && minDurSec > 0.001) ? (1.0 / minDurSec) : Double(srcFps)
        guard Double(srcFps) > 65.0 || peakFps > 65.0 else {
            return nil
        }

        let dur = asset.duration
        let durSec = CMTimeGetSeconds(dur)
        guard durSec.isFinite && durSec > 0.2 else {
            return nil
        }

        let comp = AVMutableComposition()
        guard let compVideo = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            return nil
        }
        do {
            try compVideo.insertTimeRange(CMTimeRange(start: .zero, duration: dur), of: srcVideo, at: .zero)
            compVideo.preferredTransform = srcVideo.preferredTransform
            if let srcAudio = asset.tracks(withMediaType: .audio).first,
               let compAudio = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                try? compAudio.insertTimeRange(CMTimeRange(start: .zero, duration: dur), of: srcAudio, at: .zero)
            }
        } catch {
            return nil
        }

        let oriented = srcVideo.naturalSize.applying(srcVideo.preferredTransform)
        let rawW = abs(oriented.width)
        let rawH = abs(oriented.height)
        guard rawW.isFinite && rawH.isFinite && rawW > 0 && rawH > 0 else {
            return nil
        }
        let shortRaw = max(1.0, min(rawW, rawH))
        let scaleDown = min(1.0, 720.0 / shortRaw)
        let outW = max(2, (Int((rawW * scaleDown).rounded()) / 2) * 2)
        let outH = max(2, (Int((rawH * scaleDown).rounded()) / 2) * 2)
        let renderSize = CGSize(width: outW, height: outH)
        let canvasRect = CGRect(origin: .zero, size: renderSize)

        let videoComp = AVMutableVideoComposition(asset: comp) { request in
            autoreleasepool {
                let src = request.sourceImage
                let ext = src.extent
                guard ext.width > 0, ext.height > 0 else {
                    request.finish(with: src, context: SpinRenderer.sharedCIContext)
                    return
                }
                let sx = renderSize.width / ext.width
                let sy = renderSize.height / ext.height
                let sc = max(sx, sy)
                let tx = (renderSize.width - ext.width * sc) * 0.5 - ext.origin.x * sc
                let ty = (renderSize.height - ext.height * sc) * 0.5 - ext.origin.y * sc
                let outImg = src.transformed(by: CGAffineTransform(a: sc, b: 0, c: 0, d: sc, tx: tx, ty: ty)).cropped(to: canvasRect)
                request.finish(with: outImg, context: SpinRenderer.sharedCIContext)
            }
        }
        videoComp.renderSize = renderSize
        videoComp.frameDuration = CMTime(value: 1, timescale: outputFps)
        videoComp.sourceTrackIDForFrameTiming = kCMPersistentTrackID_Invalid

        let outURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("pb4u-360-safe30-\(UUID().uuidString).mp4")
        try? FileManager.default.removeItem(at: outURL)

        let res = exportStrict30FpsMP4(
            composition: comp,
            videoComp: videoComp,
            audioMix: nil,
            renderSize: renderSize,
            effectiveQuality: 720,
            outTotalSec: durSec,
            outURL: outURL,
            progress: nil
        )
        switch res {
        case .success(let u):
            return u
        case .failure:
            try? FileManager.default.removeItem(at: outURL)
            return nil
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

    private static func attachMusic(url: URL, to composition: AVMutableComposition, over span: CMTimeRange, volume: Float = 0.85) -> AVMutableAudioMix? {
        let mAsset = AVURLAsset(url: url)
        guard let srcAudio = mAsset.tracks(withMediaType: .audio).first,
              let compAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            return nil
        }
        let mDur = mAsset.duration
        guard CMTimeGetSeconds(mDur) > 0.1, CMTimeGetSeconds(span.duration) > 0.1 else { return nil }

        let spanEnd = CMTimeRangeGetEnd(span)
        var cursor = span.start
        while CMTimeCompare(cursor, spanEnd) < 0 {
            let remaining = CMTimeSubtract(spanEnd, cursor)
            let chunk = CMTimeCompare(mDur, remaining) <= 0 ? mDur : remaining
            do {
                try compAudio.insertTimeRange(CMTimeRange(start: .zero, duration: chunk), of: srcAudio, at: cursor)
            } catch {
                break
            }
            cursor = CMTimeAdd(cursor, chunk)
        }

        let startSec = CMTimeGetSeconds(span.start)
        let totalSec = CMTimeGetSeconds(span.duration)
        let vol = max(0.05, min(1.0, volume))
        let params = AVMutableAudioMixInputParameters(track: compAudio)
        if totalSec > 1.2 {
            let fadeIn = min(0.5, totalSec * 0.12)
            let fadeOut = min(0.9, totalSec * 0.18)
            params.setVolumeRamp(fromStartVolume: 0.0, toEndVolume: vol, timeRange: CMTimeRange(start: span.start, duration: CMTime(seconds: fadeIn, preferredTimescale: 600)))
            let fadeStart = CMTime(seconds: startSec + max(fadeIn, totalSec - fadeOut), preferredTimescale: 600)
            params.setVolumeRamp(fromStartVolume: vol, toEndVolume: 0.0, timeRange: CMTimeRange(start: fadeStart, duration: CMTime(seconds: fadeOut, preferredTimescale: 600)))
        } else {
            params.setVolume(vol, at: .zero)
        }
        let mix = AVMutableAudioMix()
        mix.inputParameters = [params]
        return mix
    }

    // MARK: - Intro / Outro Clips

    /// Longest intro or outro. Longer clips keep their first 5 s: guests want their spin, and the video must stay under the
    /// 27 MB cloud upload limit.
    static let endClipMaxSec: Double = 5.0

    /// Turns a picked video into a small upright 30 fps MP4 of at most `endClipMaxSec`, once, so a render only has to read it.
    /// A sound track that is silent is left out (many design apps add one), so the music plays on over the clip.
    static func prepareEndClip(sourceURL: URL, completion: @escaping (Result<URL, Error>) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            let result = prepareEndClipSync(sourceURL: sourceURL)
            DispatchQueue.main.async { completion(result) }
        }
    }

    private static func prepareEndClipSync(sourceURL: URL) -> Result<URL, Error> {
        let asset = AVURLAsset(url: sourceURL, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let srcVideo = asset.tracks(withMediaType: .video).first else {
            return .failure(makeError("That file has no video in it."))
        }
        let srcSec = CMTimeGetSeconds(srcVideo.timeRange.duration)
        guard srcSec.isFinite && srcSec >= 0.5 else {
            return .failure(makeError("That video is too short. Use 1 to 5 seconds."))
        }
        let clipSec = min(srcSec, endClipMaxSec)
        let range = CMTimeRange(start: srcVideo.timeRange.start, duration: CMTime(seconds: clipSec, preferredTimescale: 600))

        let comp = AVMutableComposition()
        guard let compVideo = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            return .failure(makeError("Could not open that video."))
        }
        do {
            try compVideo.insertTimeRange(range, of: srcVideo, at: .zero)
        } catch {
            return .failure(error)
        }
        compVideo.preferredTransform = srcVideo.preferredTransform
        if let srcAudio = asset.tracks(withMediaType: .audio).first, isAudible(srcAudio, of: asset, range: range) {
            let soundRange = CMTimeRangeGetIntersection(range, otherRange: srcAudio.timeRange)
            if CMTimeGetSeconds(soundRange.duration) > 0.05,
               let compAudio = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                try? compAudio.insertTimeRange(soundRange, of: srcAudio, at: CMTimeSubtract(soundRange.start, range.start))
            }
        }

        let oriented = srcVideo.naturalSize.applying(srcVideo.preferredTransform)
        let rawW = abs(oriented.width)
        let rawH = abs(oriented.height)
        guard rawW.isFinite && rawH.isFinite && rawW > 1 && rawH > 1 else {
            return .failure(makeError("Could not read the size of that video."))
        }
        let scaleDown = min(1.0, 1080.0 / min(rawW, rawH), 1920.0 / max(rawW, rawH))
        let renderSize = CGSize(
            width: max(2, (Int((rawW * scaleDown).rounded()) / 2) * 2),
            height: max(2, (Int((rawH * scaleDown).rounded()) / 2) * 2)
        )
        let videoComp = AVMutableVideoComposition(asset: comp) { request in
            autoreleasepool {
                request.finish(with: SpinRenderer.fill(request.sourceImage, size: renderSize), context: SpinRenderer.sharedCIContext)
            }
        }
        videoComp.renderSize = renderSize
        videoComp.frameDuration = CMTime(value: 1, timescale: outputFps)
        videoComp.sourceTrackIDForFrameTiming = kCMPersistentTrackID_Invalid

        let outURL = FileManager.default.temporaryDirectory.appendingPathComponent("pb4u-endclip-\(UUID().uuidString).mp4")
        return exportStrict30FpsMP4(
            composition: comp,
            videoComp: videoComp,
            audioMix: nil,
            renderSize: renderSize,
            effectiveQuality: 1080,
            outTotalSec: clipSec,
            outURL: outURL,
            progress: nil
        )
    }

    /// True when the track has any sound louder than about -50 dB.
    private static func isAudible(_ track: AVAssetTrack, of asset: AVAsset, range: CMTimeRange) -> Bool {
        guard let reader = try? AVAssetReader(asset: asset) else { return true }
        reader.timeRange = range
        let out = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: Int(kAudioFormatLinearPCM),
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false
        ])
        guard reader.canAdd(out) else { return true }
        reader.add(out)
        guard reader.startReading() else { return true }
        defer { reader.cancelReading() }
        while let sample = out.copyNextSampleBuffer() {
            guard let block = CMSampleBufferGetDataBuffer(sample) else { continue }
            let bytes = CMBlockBufferGetDataLength(block)
            guard bytes >= 2 else { continue }
            var pcm = [Int16](repeating: 0, count: bytes / 2)
            let status = CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: pcm.count * 2, destination: &pcm)
            if status == kCMBlockBufferNoErr && pcm.contains(where: { $0 > 100 || $0 < -100 }) { return true }
        }
        return false
    }

    /// Puts `duration` of the recording's own frames into the video track at `at`. False (and nothing added) if it fails.
    private static func holdPlace(
        _ duration: CMTime,
        in track: AVMutableCompositionTrack,
        at: CMTime,
        from source: AVAssetTrack,
        start: CMTime,
        available: CMTime
    ) -> Bool {
        let used = CMTimeCompare(duration, available) <= 0 ? duration : available
        do {
            try track.insertTimeRange(CMTimeRange(start: start, duration: used), of: source, at: at)
        } catch {
            return false
        }
        if CMTimeCompare(used, duration) < 0 {
            track.scaleTimeRange(CMTimeRange(start: at, duration: used), toDuration: duration)
        }
        return true
    }

    /// The picture scaled to cover `size`, centred.
    private static func fill(_ img: CIImage, size: CGSize) -> CIImage {
        return place(img, size: size, scale: max(size.width / max(1, img.extent.width), size.height / max(1, img.extent.height)))
    }

    private static func place(_ img: CIImage, size: CGSize, scale: CGFloat) -> CIImage {
        let ext = img.extent
        let tx = (size.width - ext.width * scale) * 0.5 - ext.origin.x * scale
        let ty = (size.height - ext.height * scale) * 0.5 - ext.origin.y * scale
        return img.transformed(by: CGAffineTransform(a: scale, b: 0, c: 0, d: scale, tx: tx, ty: ty))
            .cropped(to: CGRect(origin: .zero, size: size))
    }

    /// Reads a prepared intro or outro in step with the render. Held on its last frame if asked for more.
    private final class EndClipReader {
        let duration: CMTime            // whole 30 fps frames
        let hasSound: Bool
        private let asset: AVURLAsset
        private let track: AVAssetTrack
        private let soundTrack: AVAssetTrack?
        private var reader: AVAssetReader?
        private var output: AVAssetReaderTrackOutput?
        private var lastImage: CIImage?
        private var lastSec: Double = -1.0
        private let lock = NSLock()

        init?(url: URL) {
            guard FileManager.default.fileExists(atPath: url.path) else { return nil }
            let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
            guard let track = asset.tracks(withMediaType: .video).first else { return nil }
            let sec = CMTimeGetSeconds(track.timeRange.duration)
            guard sec.isFinite && sec > 0.2 else { return nil }
            let frames = Int64((min(sec, SpinRenderer.endClipMaxSec) * Double(SpinRenderer.outputFps)).rounded())
            self.duration = CMTime(value: frames * 600 / Int64(SpinRenderer.outputFps), timescale: 600)
            self.asset = asset
            self.track = track
            self.soundTrack = asset.tracks(withMediaType: .audio).first
            self.hasSound = soundTrack != nil
            restart()
            if reader == nil { return nil }     // cannot be read: make the video without it
        }

        func addSound(to composition: AVMutableComposition, at start: CMTime) {
            guard let src = soundTrack else { return }
            let range = CMTimeRangeGetIntersection(CMTimeRange(start: .zero, duration: duration), otherRange: src.timeRange)
            guard CMTimeGetSeconds(range.duration) > 0.05,
                  let compAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { return }
            try? compAudio.insertTimeRange(range, of: src, at: CMTimeAdd(start, range.start))
        }

        private func restart() {
            reader?.cancelReading()
            reader = nil
            output = nil
            lastSec = -1.0
            guard let r = try? AVAssetReader(asset: asset) else { return }
            let out = AVAssetReaderTrackOutput(track: track, outputSettings: [
                kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA)
            ])
            out.alwaysCopiesSampleData = false
            guard r.canAdd(out) else { return }
            r.add(out)
            guard r.startReading() else { return }
            reader = r
            output = out
        }

        func frame(at sec: Double, targetSize: CGSize) -> CIImage? {
            lock.lock()
            defer { lock.unlock() }
            if reader == nil || sec < lastSec - 0.05 { restart() }
            // At the end of the clip copyNextSampleBuffer gives nil and the last picture stays.
            while lastSec < sec - 0.015, let sample = output?.copyNextSampleBuffer() {
                autoreleasepool {
                    if let pb = CMSampleBufferGetImageBuffer(sample) {
                        lastImage = CIImage(cvPixelBuffer: pb)
                        lastSec = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sample))
                    }
                }
            }
            guard let img = lastImage, img.extent.width > 0, img.extent.height > 0 else { return nil }

            // Nearly the same shape as the video: fill it. Another shape (a wide clip in a tall video): show all of it over a
            // blurred copy, so a logo or names are never cut off.
            let fitScale = min(targetSize.width / img.extent.width, targetSize.height / img.extent.height)
            let fillScale = max(targetSize.width / img.extent.width, targetSize.height / img.extent.height)
            if fillScale / fitScale < 1.12 { return SpinRenderer.fill(img, size: targetSize) }
            let small = CGSize(width: targetSize.width / 8, height: targetSize.height / 8)
            let back = SpinRenderer.fill(img, size: small)
                .clampedToExtent()
                .applyingGaussianBlur(sigma: 5)
                .cropped(to: CGRect(origin: .zero, size: small))
            let dim = CIImage(color: CIColor(red: 0, green: 0, blue: 0, alpha: 0.35)).cropped(to: CGRect(origin: .zero, size: targetSize))
            return SpinRenderer.place(img, size: targetSize, scale: fitScale)
                .composited(over: dim)
                .composited(over: SpinRenderer.fill(back, size: targetSize))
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

    // MARK: - Original Sound at Real Speed

    /// Lays the camera's own sound under a re-timed video at real speed: [range] of [srcAudio] repeats until [span]
    /// ends, never scaled with the picture. Each join dips (0.3 s out, 0.15 s in) so it does not click, and the track
    /// fades out over the last ~1.2 s. Returns the volume mix, or nil when no sound could be added.
    private static func attachRealSpeedSound(srcAudio: AVAssetTrack, range: CMTimeRange, to composition: AVMutableComposition, over span: CMTimeRange) -> AVMutableAudioMix? {
        let startSec = CMTimeGetSeconds(span.start)
        let totalSec = CMTimeGetSeconds(span.duration)
        let spanEnd = CMTimeRangeGetEnd(span)
        let seg = CMTimeRangeGetIntersection(range, otherRange: srcAudio.timeRange)
        let segSec = CMTimeGetSeconds(seg.duration)
        guard totalSec.isFinite, totalSec > 0.1, segSec.isFinite, segSec > 0.1,
              let compAudio = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            return nil
        }

        var cursor = span.start
        var joins: [Double] = []
        while CMTimeCompare(cursor, spanEnd) < 0 {
            let remaining = CMTimeSubtract(spanEnd, cursor)
            let chunk = CMTimeCompare(seg.duration, remaining) <= 0 ? seg.duration : remaining
            do {
                try compAudio.insertTimeRange(CMTimeRange(start: seg.start, duration: chunk), of: srcAudio, at: cursor)
            } catch {
                break
            }
            cursor = CMTimeAdd(cursor, chunk)
            if CMTimeCompare(cursor, spanEnd) < 0 { joins.append(CMTimeGetSeconds(cursor)) }
        }
        if CMTimeCompare(cursor, span.start) <= 0 {
            composition.removeTrack(compAudio)
            return nil
        }

        // Volume ramps must not overlap: each one starts after the previous ends.
        let params = AVMutableAudioMixInputParameters(track: compAudio)
        let ts: CMTimeScale = 600
        let fadeOut = min(1.2, totalSec * 0.18)
        let fadeOutStart = startSec + max(0.0, totalSec - fadeOut)
        var lastEnd = startSec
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
        // Cap reversed intermediate clip to <=60 fps (cuts 120 fps RAM/encode in half while preserving smooth 0.5x reverse slow-mo;
        // the final exportStrict30FpsMP4 pass quantizes everything cleanly to strict 30 fps CFR).
        let nominalFps = videoTrack.nominalFrameRate
        let srcFps = (nominalFps.isFinite && nominalFps > 1.0)
            ? max(30, min(60, Int(nominalFps.rounded())))
            : 30
        let minKeepDeltaSec = 1.0 / 62.0
        let vSettings: [String: Any] = [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: w,
            AVVideoHeightKey: h,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: 8_000_000,
                AVVideoExpectedSourceFrameRateKey: srcFps,
                AVVideoAllowFrameReorderingKey: false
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
                var lastReadSec: Double = -1.0
                while let sample = output.copyNextSampleBuffer() {
                    if let pb = CMSampleBufferGetImageBuffer(sample) {
                        let pts = CMSampleBufferGetPresentationTimeStamp(sample)
                        let ptsSec = CMTimeGetSeconds(pts)
                        if lastReadSec < 0 || (ptsSec - lastReadSec) >= minKeepDeltaSec {
                            batch.append((pb, pts))
                            lastReadSec = ptsSec
                        }
                    }
                }
                reader.cancelReading()

                for (pb, pts) in batch.reversed() {
                    while !writerInput.isReadyForMoreMediaData {
                        Thread.sleep(forTimeInterval: 0.005)
                    }
                    if let prev = prevOrigTime {
                        let delta = CMTimeSubtract(prev, pts)
                        let deltaSec = CMTimeGetSeconds(delta)
                        let safeDelta = (deltaSec.isFinite && deltaSec >= (1.0 / 62.0))
                            ? delta
                            : CMTime(value: 1, timescale: CMTimeScale(srcFps))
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
