import Foundation
import UIKit
import CoreText

/// Complete 360 Studio template / look configuration shared across Laptop 360 Desk,
/// iOS 360 Arm Cam, Android 360 Arm Cam, and Netlify `/api/setup` (`spin-get` / `spin-save`).
struct SpinStudioLook: Codable, Equatable {
    var activeDesignPreset: String = "wedding_floral"
    var templateName: String = "Wedding Floral & Gold"

    // Motion & speed
    var preset: String = "classic"      // classic | super | ramp | fsf | fastslow | roller | boomerang | plain | custom
    var speed: String = "slow"          // slow | ramp | boomerang | normal | custom
    var rates: [Double] = []            // custom rate sequence (0.25..4.0)
    var reverse: Bool = false
    var smooth: Bool = false
    var zoom: Bool = true
    var flash: Bool = true

    // Format, quality, duration & color grade
    var orient: String = "portrait"     // portrait | square | landscape
    var quality: Int = 1080             // 1080 | 720 | 540
    var targetDuration: Int = 20        // 0 = Auto (natural motion), 15 | 20 | 25 | 30 | 45 seconds (Reels-ready)
    var lut: String = "none"            // none | glam_bw | teal_orange | golden_hour | vibrant | vintage

    // Frame & overlay
    var overlay: Bool = true
    var frameStyle: String = "floral_gold" // floral_gold | gilded_art_deco | neon_cyberpunk | classic_box | custom | none
    var classicBorderColor: String = "#D4AF37"
    var classicBandOn: Bool = true
    var classicBandColor: String = "#1C1A1E"
    var classicBandAlpha: Int = 85
    var customFrameAssetId: String = ""

    // Animated effect (40 total: 20 procedural particles + 20 optical H.264 loops)
    var fx: String = "gold_dust"
    var fxMovement: String = "vortex"   // vortex | fall | rise | burst | beat_pulse | drift | none
    var fxLocation: String = "full"     // full | center | edges | top | bottom
    var fxSpeed: Int = 100
    var fxOpacity: Int = 85
    var fxScale: Int = 100
    var fxWobble: Int = 50

    // Styled text
    var textOn: Bool = true
    var text1: String = ""
    var text1Font: String = "cursive"
    var text1Color: String = "#FFF2A8"
    var text1Size: Int = 52
    var text1X: Double = 50.0
    var text1Y: Double = 18.0
    var text2: String = ""
    var text2Font: String = "serif"
    var text2Color: String = "#FFFFFF"
    var text2Size: Int = 34
    var text2X: Double = 50.0
    var text2Y: Double = 26.0
    var textAlign: String = "center"    // left | center | right
    var textTiming: String = "always"   // always | fade

    // Audio
    var audio: String = "music"         // music | original | none
    var volume: Int = 80
    var musicAssetId: String = ""
    var musicName: String = ""

    // Sync metadata
    var updatedAt: Int64 = 0
    var source: String = "ios"

    /// Canonical normalized dictionary matching `/api/setup` `cleanSpinLook`.
    func toDictionary() -> [String: Any] {
        return [
            "activeDesignPreset": activeDesignPreset,
            "templateName": templateName,
            "preset": preset,
            "speed": speed,
            "rates": rates,
            "reverse": reverse,
            "smooth": smooth,
            "zoom": zoom,
            "flash": flash,
            "orient": orient,
            "quality": quality,
            "targetDuration": targetDuration,
            "lut": lut,
            "overlay": overlay,
            "frameStyle": frameStyle,
            "classicBorderColor": classicBorderColor,
            "classicBandOn": classicBandOn,
            "classicBandColor": classicBandColor,
            "classicBandAlpha": classicBandAlpha,
            "customFrameAssetId": customFrameAssetId,
            "fx": fx,
            "fxMovement": fxMovement,
            "fxLocation": fxLocation,
            "fxSpeed": fxSpeed,
            "fxOpacity": fxOpacity,
            "fxScale": fxScale,
            "fxWobble": fxWobble,
            "textOn": textOn,
            "text1": text1,
            "text1Font": text1Font,
            "text1Color": text1Color,
            "text1Size": text1Size,
            "text1X": text1X,
            "text1Y": text1Y,
            "text2": text2,
            "text2Font": text2Font,
            "text2Color": text2Color,
            "text2Size": text2Size,
            "text2X": text2X,
            "text2Y": text2Y,
            "textAlign": textAlign,
            "textTiming": textTiming,
            "audio": audio,
            "volume": volume,
            "musicAssetId": musicAssetId,
            "musicName": musicName,
            "updatedAt": updatedAt,
            "source": source
        ]
    }

    static func fromDictionary(_ dict: [String: Any], base: SpinStudioLook = SpinStudioLook()) -> SpinStudioLook {
        var s = base
        if let v = dict["activeDesignPreset"] as? String { s.activeDesignPreset = v }
        if let v = dict["templateName"] as? String, !v.isEmpty { s.templateName = v }
        if let v = (dict["preset"] as? String) ?? (dict["style"] as? String) {
            let normP = normalizeMotionId(v)
            if normP != "custom" { s.applyMotionPreset(normP) } else { s.preset = normP }
        }
        if let v = dict["speed"] as? String, s.preset == "custom" { s.speed = v }
        if let arr = dict["rates"] as? [NSNumber] {
            let parsed = arr.map { $0.doubleValue }.filter { $0 >= 0.25 && $0 <= 4.0 }
            if s.preset == "custom" || !parsed.isEmpty { s.rates = parsed }
        }
        if let v = dict["reverse"] as? Bool, s.preset == "custom" { s.reverse = v }
        if let v = dict["smooth"] as? Bool { s.smooth = v }
        if let v = dict["zoom"] as? Bool { s.zoom = v }
        if let v = dict["flash"] as? Bool { s.flash = v }
        if let v = dict["orient"] as? String { s.orient = v }
        if let v = (dict["quality"] as? NSNumber)?.intValue, [1080, 720, 540].contains(v) { s.quality = v }
        if let v = (dict["targetDuration"] as? NSNumber)?.intValue {
            s.targetDuration = v <= 0 ? 0 : max(12, min(45, v))
        }
        if let v = dict["lut"] as? String { s.lut = normalizeLutId(v) }
        if let v = dict["overlay"] as? Bool { s.overlay = v }
        if let v = dict["frameStyle"] as? String { s.frameStyle = v }
        if let v = dict["classicBorderColor"] as? String { s.classicBorderColor = v }
        if let v = dict["classicBandOn"] as? Bool { s.classicBandOn = v }
        if let v = dict["classicBandColor"] as? String { s.classicBandColor = v }
        if let v = (dict["classicBandAlpha"] as? NSNumber)?.intValue { s.classicBandAlpha = max(0, min(100, v)) }
        if let v = dict["customFrameAssetId"] as? String { s.customFrameAssetId = v }
        if let v = dict["fx"] as? String { s.fx = SpinPresetCatalog.normalizeFxId(v) }
        if let v = dict["fxMovement"] as? String { s.fxMovement = v }
        if let v = dict["fxLocation"] as? String { s.fxLocation = v }
        if let v = (dict["fxSpeed"] as? NSNumber)?.intValue { s.fxSpeed = max(20, min(300, v)) }
        if let v = (dict["fxOpacity"] as? NSNumber)?.intValue { s.fxOpacity = max(0, min(100, v)) }
        if let v = (dict["fxScale"] as? NSNumber)?.intValue { s.fxScale = max(40, min(250, v)) }
        if let v = (dict["fxWobble"] as? NSNumber)?.intValue { s.fxWobble = max(0, min(100, v)) }
        if let v = dict["textOn"] as? Bool { s.textOn = v }
        if let v = dict["text1"] as? String { s.text1 = v }
        if let v = dict["text1Font"] as? String { s.text1Font = v }
        if let v = dict["text1Color"] as? String { s.text1Color = v }
        if let v = (dict["text1Size"] as? NSNumber)?.intValue { s.text1Size = max(14, min(140, v)) }
        if let v = (dict["text1X"] as? NSNumber)?.doubleValue { s.text1X = max(0, min(100, v)) }
        if let v = (dict["text1Y"] as? NSNumber)?.doubleValue { s.text1Y = max(0, min(100, v)) }
        if let v = dict["text2"] as? String { s.text2 = v }
        if let v = dict["text2Font"] as? String { s.text2Font = v }
        if let v = dict["text2Color"] as? String { s.text2Color = v }
        if let v = (dict["text2Size"] as? NSNumber)?.intValue { s.text2Size = max(12, min(120, v)) }
        if let v = (dict["text2X"] as? NSNumber)?.doubleValue { s.text2X = max(0, min(100, v)) }
        if let v = (dict["text2Y"] as? NSNumber)?.doubleValue { s.text2Y = max(0, min(100, v)) }
        if let v = dict["textAlign"] as? String { s.textAlign = v }
        if let v = dict["textTiming"] as? String { s.textTiming = v }
        if let v = dict["audio"] as? String { s.audio = v }
        if let v = (dict["volume"] as? NSNumber)?.intValue { s.volume = max(0, min(100, v)) }
        if let v = dict["musicAssetId"] as? String { s.musicAssetId = v }
        if let v = dict["musicName"] as? String { s.musicName = v }
        if let v = (dict["updatedAt"] as? NSNumber)?.int64Value { s.updatedAt = v }
        if let v = dict["source"] as? String { s.source = v }
        return s
    }

    static func normalizeMotionId(_ raw: String) -> String {
        switch raw.lowercased() {
        case "slow", "classic": return "classic"
        case "super": return "super"
        case "ramp": return "ramp"
        case "fsf": return "fsf"
        case "fastslow": return "fastslow"
        case "roller": return "roller"
        case "boomerang": return "boomerang"
        case "original", "plain": return "plain"
        case "custom": return "custom"
        default: return "classic"
        }
    }

    static func normalizeLutId(_ raw: String) -> String {
        switch raw.lowercased() {
        case "natural", "none", "": return "none"
        case "glam_bw": return "glam_bw"
        case "teal_orange": return "teal_orange"
        case "warm_glow", "golden_hour": return "golden_hour"
        case "vibrant": return "vibrant"
        case "vintage": return "vintage"
        default: return "none"
        }
    }

    /// Applies one of the 8 motion presets cleanly (setting speed, rates, reverse).
    mutating func applyMotionPreset(_ motionId: String) {
        let id = Self.normalizeMotionId(motionId)
        preset = id
        switch id {
        case "classic":
            speed = "slow"; rates = []; reverse = false
        case "super":
            speed = "custom"; rates = [0.25]; reverse = false
        case "ramp":
            speed = "ramp"; rates = []; reverse = false
        case "fsf":
            speed = "custom"; rates = [2.0, 0.5, 2.0]; reverse = false
        case "fastslow":
            speed = "custom"; rates = [2.0, 0.5]; reverse = false
        case "roller":
            speed = "custom"; rates = [1.0, 0.25, 2.0, 0.5]; reverse = true
        case "boomerang":
            speed = "boomerang"; rates = []; reverse = true
        case "plain":
            speed = "normal"; rates = []; reverse = false
        default:
            break
        }
    }

    /// Signature for caching baked static frame+PNG texture (changes only when visual frame inputs change).
    func frameCacheSignature(customOverlayId: String) -> String {
        return "\(overlay)|\(frameStyle)|\(classicBorderColor)|\(classicBandOn)|\(classicBandColor)|\(classicBandAlpha)|\(customOverlayId)|\(customFrameAssetId)"
    }

    /// Signature for caching baked styled text texture.
    func textCacheSignature() -> String {
        return "\(textOn)|\(text1)|\(text1Font)|\(text1Color)|\(text1Size)|\(text1X)|\(text1Y)|\(text2)|\(text2Font)|\(text2Color)|\(text2Size)|\(text2X)|\(text2Y)|\(textAlign)"
    }

    /// Quick vertical placement helper matching Laptop Quick Customise (Top / Middle / Bottom).
    mutating func applyQuickTextPlacement(_ pos: String) {
        switch pos {
        case "top":
            text1X = 50; text1Y = 16; text2X = 50; text2Y = 23
        case "middle":
            text1X = 50; text1Y = 47; text2X = 50; text2Y = 55
        default: // bottom
            text1X = 50; text1Y = 85; text2X = 50; text2Y = 92
        }
    }

    var currentTextPlacement: String {
        if text1Y < 35 { return "top" }
        if text1Y > 65 { return "bottom" }
        return "middle"
    }
}

struct SpinSavedPreset: Codable, Equatable {
    var id: String
    var name: String
    var savedAt: Int64
    var look: SpinStudioLook

    func toDictionary() -> [String: Any] {
        return [
            "id": id,
            "name": name,
            "savedAt": savedAt,
            "look": look.toDictionary()
        ]
    }

    static func fromDictionary(_ dict: [String: Any]) -> SpinSavedPreset? {
        guard let id = dict["id"] as? String, !id.isEmpty,
              let name = dict["name"] as? String, !name.trimmingCharacters(in: .whitespaces).isEmpty else {
            return nil
        }
        let savedAt = (dict["savedAt"] as? NSNumber)?.int64Value ?? Int64(Date().timeIntervalSince1970 * 1000)
        let lookDict = (dict["look"] as? [String: Any]) ?? dict
        var look = SpinStudioLook.fromDictionary(lookDict)
        look.templateName = name
        look.activeDesignPreset = "custom:\(name)"
        return SpinSavedPreset(id: id, name: name, savedAt: savedAt, look: look)
    }
}

struct SpinBuiltinPreset: Codable {
    let id: String
    let name: String
    let cat: String
    let sw: [String]
    let style: String
    let lut: String
    let flash: Bool
    let zoom: Bool
    let frameStyle: String
    let classicBorderColor: String
    let classicBandOn: Bool
    let classicBandColor: String
    let classicBandAlpha: Int
    let fx: String
    let fxMovement: String
    let fxLocation: String
    let fxSpeed: Int
    let fxOpacity: Int
    let fxScale: Int
    let fxWobble: Int
    let text1Font: String
    let text1Color: String
    let text1Size: Int
    let text1X: Double
    let text1Y: Double
    let text2Font: String
    let text2Color: String
    let text2Size: Int
    let text2X: Double
    let text2Y: Double
    let textAlign: String
    let textTiming: String

    var cleanTitle: String {
        let parts = name.split(separator: " ", maxSplits: 1, omittingEmptySubsequences: true)
        if parts.count == 2 { return String(parts[1]) }
        return name
    }

    var iconEmoji: String {
        let parts = name.split(separator: " ", maxSplits: 1, omittingEmptySubsequences: true)
        if parts.count == 2 { return String(parts[0]) }
        return "✨"
    }

    func applied(onto current: SpinStudioLook) -> SpinStudioLook {
        var s = current
        s.activeDesignPreset = id
        s.templateName = cleanTitle
        s.applyMotionPreset(style)
        s.lut = SpinStudioLook.normalizeLutId(lut)
        s.flash = flash
        s.zoom = zoom
        s.frameStyle = frameStyle
        s.overlay = (frameStyle != "none")
        s.classicBorderColor = classicBorderColor
        s.classicBandOn = classicBandOn
        s.classicBandColor = classicBandColor
        s.classicBandAlpha = classicBandAlpha
        s.fx = SpinPresetCatalog.normalizeFxId(fx)
        s.fxMovement = fxMovement
        s.fxLocation = fxLocation
        s.fxSpeed = fxSpeed
        s.fxOpacity = fxOpacity
        s.fxScale = fxScale
        s.fxWobble = fxWobble
        s.text1Font = text1Font
        s.text1Color = text1Color
        s.text1Size = text1Size
        s.text1X = text1X
        s.text1Y = text1Y
        s.text2Font = text2Font
        s.text2Color = text2Color
        s.text2Size = text2Size
        s.text2X = text2X
        s.text2Y = text2Y
        s.textAlign = textAlign
        s.textTiming = textTiming
        return s
    }
}

struct SpinFxItem: Codable {
    let id: String
    let name: String
    let category: String
    let engine: String      // "particle" | "loop"
    let file: String
    let blend: String       // "screen" | "overlay" | "addition"
    let opacity: Double
}

struct SpinFontItem: Codable {
    let key: String
    let label: String
    let iosFile: String
    let iosPostScriptName: String
    let androidRes: String
}

struct SpinLabeledItem: Codable {
    let id: String
    let label: String
}

struct SpinMotionItem: Codable {
    let id: String
    let label: String
    let shortLabel: String
    let icon: String
    let speed: String
    let rates: [Double]
    let reverse: Bool
}

struct SpinManifest: Codable {
    let version: Int
    let categories: [SpinLabeledItem]
    let motions: [SpinMotionItem]
    let colorGrades: [SpinLabeledItem]
    let frames: [SpinLabeledItem]
    let accentSwatches: [String]
    let fonts: [SpinFontItem]
    let fx: [SpinFxItem]
    let presets: [SpinBuiltinPreset]
}

final class SpinPresetCatalog {
    static let shared = SpinPresetCatalog()

    let categories: [SpinLabeledItem]
    let motions: [SpinMotionItem]
    let colorGrades: [SpinLabeledItem]
    let frames: [SpinLabeledItem]
    let accentSwatches: [String]
    let fonts: [SpinFontItem]
    let fxList: [SpinFxItem]
    let builtinPresets: [SpinBuiltinPreset]

    private var fontsRegistered = false
    private let fxById: [String: SpinFxItem]
    private let fontByKey: [String: SpinFontItem]
    private let motionById: [String: SpinMotionItem]
    private let presetById: [String: SpinBuiltinPreset]

    static let fxAliases: [String: String] = [
        "sparkles": "sparkler_fountain",
        "floating_hearts": "hearts_floating",
        "rose_petals": "rose_petals_red",
        "smoke_ring": "stage_smoke",
        "bokeh": "bokeh_golden",
        "confetti": "confetti_multi",
        "neon_glow_edge": "neon_cyberpunk"
    ]

    static func normalizeFxId(_ raw: String) -> String {
        let k = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if k.isEmpty { return "none" }
        return fxAliases[k] ?? k
    }

    private init() {
        var loaded: SpinManifest? = nil
        if let url = Bundle.main.url(forResource: "spin-presets", withExtension: "json"),
           let data = try? Data(contentsOf: url) {
            loaded = try? JSONDecoder().decode(SpinManifest.self, from: data)
        }
        if let m = loaded {
            categories = m.categories
            motions = m.motions
            colorGrades = m.colorGrades
            frames = m.frames
            accentSwatches = m.accentSwatches
            fonts = m.fonts
            fxList = m.fx
            builtinPresets = m.presets
        } else {
            categories = [
                SpinLabeledItem(id: "all", label: "All"),
                SpinLabeledItem(id: "mine", label: "⭐ My Presets"),
                SpinLabeledItem(id: "wedding", label: "Wedding & Debut"),
                SpinLabeledItem(id: "party", label: "Birthday & Family"),
                SpinLabeledItem(id: "corporate", label: "Corporate & School"),
                SpinLabeledItem(id: "season", label: "Holidays"),
                SpinLabeledItem(id: "night", label: "Nightlife")
            ]
            motions = [
                SpinMotionItem(id: "classic", label: "Slow-Mo (0.5×)", shortLabel: "Slow-Mo", icon: "🐢", speed: "slow", rates: [], reverse: false),
                SpinMotionItem(id: "super", label: "Super Slow (0.25×)", shortLabel: "Super Slow", icon: "🧊", speed: "custom", rates: [0.25], reverse: false),
                SpinMotionItem(id: "ramp", label: "Speed Ramp", shortLabel: "Speed Ramp", icon: "⚡", speed: "ramp", rates: [], reverse: false),
                SpinMotionItem(id: "fsf", label: "Fast-Slow-Fast (2×/0.5×/2×)", shortLabel: "Fast-Slow-Fast", icon: "🎢", speed: "custom", rates: [2, 0.5, 2], reverse: false),
                SpinMotionItem(id: "fastslow", label: "Fast, Then Slow (2×/0.5×)", shortLabel: "Fast→Slow", icon: "🚀", speed: "custom", rates: [2, 0.5], reverse: false),
                SpinMotionItem(id: "roller", label: "Slow-Mo Roller (+Reverse)", shortLabel: "Roller", icon: "🎡", speed: "custom", rates: [1, 0.25, 2, 0.5], reverse: true),
                SpinMotionItem(id: "boomerang", label: "Boomerang", shortLabel: "Boomerang", icon: "🔁", speed: "boomerang", rates: [], reverse: true),
                SpinMotionItem(id: "plain", label: "Original (1×)", shortLabel: "Original", icon: "▶", speed: "normal", rates: [], reverse: false)
            ]
            colorGrades = [
                SpinLabeledItem(id: "none", label: "Natural"),
                SpinLabeledItem(id: "glam_bw", label: "Glam B&W"),
                SpinLabeledItem(id: "teal_orange", label: "Teal & Orange"),
                SpinLabeledItem(id: "golden_hour", label: "Golden Hour"),
                SpinLabeledItem(id: "vibrant", label: "Vibrant Pop"),
                SpinLabeledItem(id: "vintage", label: "Vintage Film")
            ]
            frames = [
                SpinLabeledItem(id: "floral_gold", label: "Wedding Floral & Gold"),
                SpinLabeledItem(id: "gilded_art_deco", label: "Gilded Art Deco"),
                SpinLabeledItem(id: "neon_cyberpunk", label: "Neon Cyberpunk"),
                SpinLabeledItem(id: "classic_box", label: "Classic Label Band"),
                SpinLabeledItem(id: "custom", label: "Custom PNG Frame"),
                SpinLabeledItem(id: "none", label: "No Frame")
            ]
            accentSwatches = ["#FFF2A8", "#D4AF37", "#FFFFFF", "#FFB3C7", "#FF4D8D", "#00F0FF", "#7CFF6B", "#FF7A00"]
            fonts = [
                SpinFontItem(key: "cursive", label: "Script", iosFile: "SpinGreatVibes.ttf", iosPostScriptName: "GreatVibes-Regular", androidRes: "spin_cursive"),
                SpinFontItem(key: "dancing", label: "Playful", iosFile: "SpinDancingScript.ttf", iosPostScriptName: "DancingScript-Bold", androidRes: "spin_dancing"),
                SpinFontItem(key: "serif", label: "Editorial", iosFile: "SpinCinzelBold.ttf", iosPostScriptName: "Cinzel-Bold", androidRes: "spin_serif"),
                SpinFontItem(key: "playfair", label: "Classic", iosFile: "SpinPlayfairBold.ttf", iosPostScriptName: "PlayfairDisplay-Bold", androidRes: "spin_playfair"),
                SpinFontItem(key: "sans", label: "Modern", iosFile: "SpinMontserratBold.ttf", iosPostScriptName: "Montserrat-Bold", androidRes: "spin_sans"),
                SpinFontItem(key: "impact", label: "Poster", iosFile: "SpinBebasNeue.ttf", iosPostScriptName: "BebasNeue-Regular", androidRes: "spin_impact"),
                SpinFontItem(key: "oswald", label: "Narrow", iosFile: "SpinOswaldBold.ttf", iosPostScriptName: "Oswald-Bold", androidRes: "spin_oswald"),
                SpinFontItem(key: "typewriter", label: "Mono", iosFile: "SpinCourierPrimeBold.ttf", iosPostScriptName: "CourierPrime-Bold", androidRes: "spin_typewriter")
            ]
            fxList = []
            builtinPresets = []
        }

        fxById = Dictionary(uniqueKeysWithValues: fxList.map { ($0.id, $0) })
        fontByKey = Dictionary(uniqueKeysWithValues: fonts.map { ($0.key, $0) })
        motionById = Dictionary(uniqueKeysWithValues: motions.map { ($0.id, $0) })
        presetById = Dictionary(uniqueKeysWithValues: builtinPresets.map { ($0.id, $0) })
        registerBundledFontsIfNeeded()
    }

    func registerBundledFontsIfNeeded() {
        guard !fontsRegistered else { return }
        fontsRegistered = true
        for f in fonts {
            let base = (f.iosFile as NSString).deletingPathExtension
            let ext = (f.iosFile as NSString).pathExtension
            let url = Bundle.main.url(forResource: base, withExtension: ext, subdirectory: "Fonts")
                ?? Bundle.main.url(forResource: base, withExtension: ext)
            if let u = url {
                CTFontManagerRegisterFontsForURL(u as CFURL, .process, nil)
            }
        }
    }

    func font(forKey key: String, size: CGFloat) -> UIFont {
        registerBundledFontsIfNeeded()
        if let item = fontByKey[key], let custom = UIFont(name: item.iosPostScriptName, size: size) {
            return custom
        }
        switch key {
        case "cursive":
            return UIFont(name: "GreatVibes-Regular", size: size)
                ?? UIFont(name: "SnellRoundhand-Bold", size: size)
                ?? UIFont.italicSystemFont(ofSize: size)
        case "dancing":
            return UIFont(name: "DancingScript-Bold", size: size)
                ?? UIFont(name: "MarkerFelt-Wide", size: size)
                ?? UIFont.italicSystemFont(ofSize: size)
        case "serif":
            return UIFont(name: "Cinzel-Bold", size: size)
                ?? UIFont(name: "Didot-Bold", size: size)
                ?? UIFont(name: "Georgia-Bold", size: size)
                ?? UIFont.boldSystemFont(ofSize: size)
        case "playfair":
            return UIFont(name: "PlayfairDisplay-Bold", size: size)
                ?? UIFont(name: "Georgia-Bold", size: size)
                ?? UIFont.boldSystemFont(ofSize: size)
        case "impact":
            return UIFont(name: "BebasNeue-Regular", size: size)
                ?? UIFont(name: "Impact", size: size)
                ?? UIFont.systemFont(ofSize: size, weight: .black)
        case "oswald":
            return UIFont(name: "Oswald-Bold", size: size)
                ?? UIFont(name: "HelveticaNeue-CondensedBold", size: size)
                ?? UIFont.systemFont(ofSize: size, weight: .heavy)
        case "typewriter":
            return UIFont(name: "CourierPrime-Bold", size: size)
                ?? UIFont(name: "Courier-Bold", size: size)
                ?? UIFont.monospacedSystemFont(ofSize: size, weight: .bold)
        default:
            return UIFont(name: "Montserrat-Bold", size: size)
                ?? UIFont.systemFont(ofSize: size, weight: .bold)
        }
    }

    func fxItem(for id: String) -> SpinFxItem? {
        return fxById[Self.normalizeFxId(id)]
    }

    func fxName(for id: String) -> String {
        let norm = Self.normalizeFxId(id)
        if norm == "none" { return "No Effect" }
        return fxById[norm]?.name ?? norm.replacingOccurrences(of: "_", with: " ").capitalized
    }

    func motionItem(for id: String) -> SpinMotionItem? {
        return motionById[SpinStudioLook.normalizeMotionId(id)]
    }

    func motionShortLabel(for id: String) -> String {
        return motionItem(for: id)?.shortLabel ?? "Slow-Mo"
    }

    func preset(for id: String) -> SpinBuiltinPreset? {
        return presetById[id]
    }

    func frameLabel(for id: String) -> String {
        return frames.first(where: { $0.id == id })?.label ?? "No Frame"
    }

    func colorGradeLabel(for id: String) -> String {
        let norm = SpinStudioLook.normalizeLutId(id)
        return colorGrades.first(where: { $0.id == norm })?.label ?? "Natural"
    }
}

extension UIColor {
    convenience init(spinHex: String, alpha: CGFloat = 1.0) {
        var hex = spinHex.trimmingCharacters(in: .whitespacesAndNewlines)
        if hex.hasPrefix("#") { hex.removeFirst() }
        var rgb: UInt64 = 0
        guard hex.count == 6, Scanner(string: hex).scanHexInt64(&rgb) else {
            self.init(white: 1.0, alpha: alpha)
            return
        }
        let r = CGFloat((rgb >> 16) & 0xFF) / 255.0
        let g = CGFloat((rgb >> 8) & 0xFF) / 255.0
        let b = CGFloat(rgb & 0xFF) / 255.0
        self.init(red: r, green: g, blue: b, alpha: alpha)
    }

    var spinHexString: String {
        var r: CGFloat = 1, g: CGFloat = 1, b: CGFloat = 1, a: CGFloat = 1
        if !getRed(&r, green: &g, blue: &b, alpha: &a) {
            if let comps = cgColor.components, comps.count >= 3 {
                r = comps[0]; g = comps[1]; b = comps[2]
            }
        }
        return String(format: "#%02X%02X%02X",
                      Int(round(max(0, min(1, r)) * 255)),
                      Int(round(max(0, min(1, g)) * 255)),
                      Int(round(max(0, min(1, b)) * 255)))
    }
}
