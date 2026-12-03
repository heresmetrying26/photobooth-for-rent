package com.photobooth4u.booth

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import androidx.core.content.res.ResourcesCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Canonical 360 Studio template / look configuration shared across Laptop 360 Desk,
 * iOS 360 Arm Cam, Android 360 Arm Cam, and Netlify `/api/setup` (`spin-get` / `spin-save`).
 */
data class SpinStudioLook(
    var activeDesignPreset: String = "wedding_floral",
    var templateName: String = "Wedding Floral & Gold",
    var preset: String = "classic",        // classic | super | ramp | fsf | fastslow | roller | boomerang | plain | custom
    var speed: String = "slow",            // slow | ramp | boomerang | normal | custom
    var rates: List<Double> = emptyList(),
    var reverse: Boolean = false,
    var smooth: Boolean = false,
    var zoom: Boolean = true,
    var flash: Boolean = true,
    var orient: String = "portrait",       // portrait | square | landscape
    var quality: Int = 1080,               // 1080 | 720 | 540
    var targetDuration: Int = 20,          // 0 = Auto (natural motion), 15 | 20 | 25 | 30 | 45 seconds (Reels-ready)
    var lut: String = "none",              // none | glam_bw | teal_orange | golden_hour | vibrant | vintage
    var overlay: Boolean = true,
    var frameStyle: String = "floral_gold",// floral_gold | gilded_art_deco | neon_cyberpunk | classic_box | custom | none
    var classicBorderColor: String = "#D4AF37",
    var classicBandOn: Boolean = true,
    var classicBandColor: String = "#1C1A1E",
    var classicBandAlpha: Int = 85,
    var customFrameAssetId: String = "",
    var fx: String = "gold_dust",
    var fxMovement: String = "vortex",
    var fxLocation: String = "full",
    var fxSpeed: Int = 100,
    var fxOpacity: Int = 85,
    var fxScale: Int = 100,
    var fxWobble: Int = 50,
    var textOn: Boolean = true,
    var text1: String = "",
    var text1Font: String = "cursive",
    var text1Color: String = "#FFF2A8",
    var text1Size: Int = 52,
    var text1X: Double = 50.0,
    var text1Y: Double = 18.0,
    var text2: String = "",
    var text2Font: String = "serif",
    var text2Color: String = "#FFFFFF",
    var text2Size: Int = 34,
    var text2X: Double = 50.0,
    var text2Y: Double = 26.0,
    var textAlign: String = "center",
    var textTiming: String = "always",
    var audio: String = "music",           // music | original | none
    var volume: Int = 80,
    var musicAssetId: String = "",
    var musicName: String = "",
    var updatedAt: Long = 0L,
    var source: String = "android"
) {
    fun applyMotionPreset(rawId: String): SpinStudioLook {
        val id = normalizeMotionId(rawId)
        preset = id
        when (id) {
            "classic" -> { speed = "slow"; rates = emptyList(); reverse = false }
            "super" -> { speed = "custom"; rates = listOf(0.25); reverse = false }
            "ramp" -> { speed = "ramp"; rates = emptyList(); reverse = false }
            "fsf" -> { speed = "custom"; rates = listOf(2.0, 0.5, 2.0); reverse = false }
            "fastslow" -> { speed = "custom"; rates = listOf(2.0, 0.5); reverse = false }
            "roller" -> { speed = "custom"; rates = listOf(1.0, 0.25, 2.0, 0.5); reverse = true }
            "boomerang" -> { speed = "boomerang"; rates = emptyList(); reverse = true }
            "plain" -> { speed = "normal"; rates = emptyList(); reverse = false }
        }
        return this
    }

    fun applyQuickTextPlacement(pos: String): SpinStudioLook {
        when (pos) {
            "top" -> { text1X = 50.0; text1Y = 16.0; text2X = 50.0; text2Y = 23.0 }
            "middle" -> { text1X = 50.0; text1Y = 47.0; text2X = 50.0; text2Y = 55.0 }
            else -> { text1X = 50.0; text1Y = 85.0; text2X = 50.0; text2Y = 92.0 }
        }
        return this
    }

    val currentTextPlacement: String
        get() = when {
            text1Y < 35.0 -> "top"
            text1Y > 65.0 -> "bottom"
            else -> "middle"
        }

    fun frameCacheSignature(customOverlayKey: String): String =
        "$overlay|$frameStyle|$classicBorderColor|$classicBandOn|$classicBandColor|$classicBandAlpha|$customOverlayKey|$customFrameAssetId"

    fun textCacheSignature(): String =
        "$textOn|$text1|$text1Font|$text1Color|$text1Size|$text1X|$text1Y|$text2|$text2Font|$text2Color|$text2Size|$text2X|$text2Y|$textAlign"

    fun toJson(): JSONObject = JSONObject().apply {
        put("activeDesignPreset", activeDesignPreset)
        put("templateName", templateName)
        put("preset", preset)
        put("speed", speed)
        put("rates", JSONArray().apply { rates.forEach { put(it) } })
        put("reverse", reverse)
        put("smooth", smooth)
        put("zoom", zoom)
        put("flash", flash)
        put("orient", orient)
        put("quality", quality)
        put("targetDuration", targetDuration)
        put("lut", lut)
        put("overlay", overlay)
        put("frameStyle", frameStyle)
        put("classicBorderColor", classicBorderColor)
        put("classicBandOn", classicBandOn)
        put("classicBandColor", classicBandColor)
        put("classicBandAlpha", classicBandAlpha)
        put("customFrameAssetId", customFrameAssetId)
        put("fx", fx)
        put("fxMovement", fxMovement)
        put("fxLocation", fxLocation)
        put("fxSpeed", fxSpeed)
        put("fxOpacity", fxOpacity)
        put("fxScale", fxScale)
        put("fxWobble", fxWobble)
        put("textOn", textOn)
        put("text1", text1)
        put("text1Font", text1Font)
        put("text1Color", text1Color)
        put("text1Size", text1Size)
        put("text1X", text1X)
        put("text1Y", text1Y)
        put("text2", text2)
        put("text2Font", text2Font)
        put("text2Color", text2Color)
        put("text2Size", text2Size)
        put("text2X", text2X)
        put("text2Y", text2Y)
        put("textAlign", textAlign)
        put("textTiming", textTiming)
        put("audio", audio)
        put("volume", volume)
        put("musicAssetId", musicAssetId)
        put("musicName", musicName)
        put("updatedAt", updatedAt)
        put("source", source)
    }

    companion object {
        fun normalizeMotionId(raw: String?): String = when ((raw ?: "").lowercase(Locale.US)) {
            "slow", "classic" -> "classic"
            "super" -> "super"
            "ramp" -> "ramp"
            "fsf" -> "fsf"
            "fastslow" -> "fastslow"
            "roller" -> "roller"
            "boomerang" -> "boomerang"
            "original", "plain" -> "plain"
            "custom" -> "custom"
            else -> "classic"
        }

        fun normalizeLutId(raw: String?): String = when ((raw ?: "").lowercase(Locale.US)) {
            "natural", "none", "" -> "none"
            "glam_bw" -> "glam_bw"
            "teal_orange" -> "teal_orange"
            "warm_glow", "golden_hour" -> "golden_hour"
            "vibrant" -> "vibrant"
            "vintage" -> "vintage"
            else -> "none"
        }

        fun fromJson(o: JSONObject?, base: SpinStudioLook = SpinStudioLook()): SpinStudioLook {
            if (o == null) return base.copy()
            val s = base.copy()
            if (o.has("activeDesignPreset")) s.activeDesignPreset = o.optString("activeDesignPreset", s.activeDesignPreset)
            val tn = o.optString("templateName", "")
            if (tn.isNotEmpty()) s.templateName = tn
            val p = o.optString("preset", o.optString("style", ""))
            if (p.isNotEmpty()) {
                val normP = normalizeMotionId(p)
                if (normP != "custom") s.applyMotionPreset(normP) else s.preset = normP
            }
            val sp = o.optString("speed", "")
            if (sp.isNotEmpty() && s.preset == "custom") s.speed = sp
            o.optJSONArray("rates")?.let { arr ->
                val list = mutableListOf<Double>()
                for (i in 0 until arr.length()) {
                    val v = arr.optDouble(i, Double.NaN)
                    if (!v.isNaN() && v in 0.25..4.0) list.add(v)
                }
                if (s.preset == "custom" || list.isNotEmpty()) s.rates = list
            }
            if (o.has("reverse") && s.preset == "custom") s.reverse = o.optBoolean("reverse", s.reverse)
            if (o.has("smooth")) s.smooth = o.optBoolean("smooth", s.smooth)
            if (o.has("zoom")) s.zoom = o.optBoolean("zoom", s.zoom)
            if (o.has("flash")) s.flash = o.optBoolean("flash", s.flash)
            val or = o.optString("orient", "")
            if (or in listOf("portrait", "square", "landscape")) s.orient = or
            val q = o.optInt("quality", s.quality)
            if (q in listOf(1080, 720, 540)) s.quality = q
            if (o.has("targetDuration")) {
                val td = o.optInt("targetDuration", s.targetDuration)
                s.targetDuration = if (td <= 0) 0 else td.coerceIn(12, 45)
            }
            if (o.has("lut")) s.lut = normalizeLutId(o.optString("lut", s.lut))
            if (o.has("overlay")) s.overlay = o.optBoolean("overlay", s.overlay)
            val fs = o.optString("frameStyle", "")
            if (fs.isNotEmpty()) s.frameStyle = fs
            if (o.has("classicBorderColor")) s.classicBorderColor = o.optString("classicBorderColor", s.classicBorderColor)
            if (o.has("classicBandOn")) s.classicBandOn = o.optBoolean("classicBandOn", s.classicBandOn)
            if (o.has("classicBandColor")) s.classicBandColor = o.optString("classicBandColor", s.classicBandColor)
            if (o.has("classicBandAlpha")) s.classicBandAlpha = o.optInt("classicBandAlpha", s.classicBandAlpha).coerceIn(0, 100)
            if (o.has("customFrameAssetId")) s.customFrameAssetId = o.optString("customFrameAssetId", "")
            if (o.has("fx")) s.fx = SpinPresetCatalog.normalizeFxId(o.optString("fx", s.fx))
            if (o.has("fxMovement")) s.fxMovement = o.optString("fxMovement", s.fxMovement)
            if (o.has("fxLocation")) s.fxLocation = o.optString("fxLocation", s.fxLocation)
            if (o.has("fxSpeed")) s.fxSpeed = o.optInt("fxSpeed", s.fxSpeed).coerceIn(20, 300)
            if (o.has("fxOpacity")) s.fxOpacity = o.optInt("fxOpacity", s.fxOpacity).coerceIn(0, 100)
            if (o.has("fxScale")) s.fxScale = o.optInt("fxScale", s.fxScale).coerceIn(40, 250)
            if (o.has("fxWobble")) s.fxWobble = o.optInt("fxWobble", s.fxWobble).coerceIn(0, 100)
            if (o.has("textOn")) s.textOn = o.optBoolean("textOn", s.textOn)
            if (o.has("text1")) s.text1 = o.optString("text1", s.text1)
            if (o.has("text1Font")) s.text1Font = o.optString("text1Font", s.text1Font)
            if (o.has("text1Color")) s.text1Color = o.optString("text1Color", s.text1Color)
            if (o.has("text1Size")) s.text1Size = o.optInt("text1Size", s.text1Size).coerceIn(14, 140)
            if (o.has("text1X")) s.text1X = o.optDouble("text1X", s.text1X).coerceIn(0.0, 100.0)
            if (o.has("text1Y")) s.text1Y = o.optDouble("text1Y", s.text1Y).coerceIn(0.0, 100.0)
            if (o.has("text2")) s.text2 = o.optString("text2", s.text2)
            if (o.has("text2Font")) s.text2Font = o.optString("text2Font", s.text2Font)
            if (o.has("text2Color")) s.text2Color = o.optString("text2Color", s.text2Color)
            if (o.has("text2Size")) s.text2Size = o.optInt("text2Size", s.text2Size).coerceIn(12, 120)
            if (o.has("text2X")) s.text2X = o.optDouble("text2X", s.text2X).coerceIn(0.0, 100.0)
            if (o.has("text2Y")) s.text2Y = o.optDouble("text2Y", s.text2Y).coerceIn(0.0, 100.0)
            if (o.has("textAlign")) s.textAlign = o.optString("textAlign", s.textAlign)
            if (o.has("textTiming")) s.textTiming = o.optString("textTiming", s.textTiming)
            if (o.has("audio")) s.audio = o.optString("audio", s.audio)
            if (o.has("volume")) s.volume = o.optInt("volume", s.volume).coerceIn(0, 100)
            if (o.has("musicAssetId")) s.musicAssetId = o.optString("musicAssetId", "")
            if (o.has("musicName")) s.musicName = o.optString("musicName", "")
            if (o.has("updatedAt")) s.updatedAt = o.optLong("updatedAt", s.updatedAt)
            if (o.has("source")) s.source = o.optString("source", s.source)
            return s
        }
    }
}

data class SpinSavedPreset(
    val id: String,
    val name: String,
    val savedAt: Long,
    val look: SpinStudioLook
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("name", name)
        put("savedAt", savedAt)
        put("look", look.toJson())
    }

    companion object {
        fun fromJson(o: JSONObject?): SpinSavedPreset? {
            if (o == null) return null
            val id = o.optString("id", "").trim()
            val name = o.optString("name", "").trim()
            if (id.isEmpty() || name.isEmpty()) return null
            val savedAt = o.optLong("savedAt", System.currentTimeMillis())
            val lookObj = o.optJSONObject("look") ?: o
            val look = SpinStudioLook.fromJson(lookObj).apply {
                templateName = name
                activeDesignPreset = "custom:$name"
            }
            return SpinSavedPreset(id, name, savedAt, look)
        }
    }
}

data class SpinBuiltinPreset(
    val id: String,
    val name: String,
    val cat: String,
    val sw: List<String>,
    val style: String,
    val lut: String,
    val flash: Boolean,
    val zoom: Boolean,
    val frameStyle: String,
    val classicBorderColor: String,
    val classicBandOn: Boolean,
    val classicBandColor: String,
    val classicBandAlpha: Int,
    val fx: String,
    val fxMovement: String,
    val fxLocation: String,
    val fxSpeed: Int,
    val fxOpacity: Int,
    val fxScale: Int,
    val fxWobble: Int,
    val text1Font: String,
    val text1Color: String,
    val text1Size: Int,
    val text1X: Double,
    val text1Y: Double,
    val text2Font: String,
    val text2Color: String,
    val text2Size: Int,
    val text2X: Double,
    val text2Y: Double,
    val textAlign: String,
    val textTiming: String
) {
    val cleanTitle: String
        get() {
            val idx = name.indexOf(' ')
            return if (idx > 0 && idx < name.length - 1) name.substring(idx + 1).trim() else name
        }

    fun appliedOnto(current: SpinStudioLook): SpinStudioLook {
        val s = current.copy(
            activeDesignPreset = id,
            templateName = cleanTitle,
            lut = SpinStudioLook.normalizeLutId(lut),
            flash = flash,
            zoom = zoom,
            frameStyle = frameStyle,
            overlay = (frameStyle != "none"),
            classicBorderColor = classicBorderColor,
            classicBandOn = classicBandOn,
            classicBandColor = classicBandColor,
            classicBandAlpha = classicBandAlpha,
            fx = SpinPresetCatalog.normalizeFxId(fx),
            fxMovement = fxMovement,
            fxLocation = fxLocation,
            fxSpeed = fxSpeed,
            fxOpacity = fxOpacity,
            fxScale = fxScale,
            fxWobble = fxWobble,
            text1Font = text1Font,
            text1Color = text1Color,
            text1Size = text1Size,
            text1X = text1X,
            text1Y = text1Y,
            text2Font = text2Font,
            text2Color = text2Color,
            text2Size = text2Size,
            text2X = text2X,
            text2Y = text2Y,
            textAlign = textAlign,
            textTiming = textTiming
        )
        s.applyMotionPreset(style)
        return s
    }
}

data class SpinFxItem(
    val id: String,
    val name: String,
    val category: String,
    val engine: String,
    val file: String,
    val blend: String,
    val opacity: Double
)

data class SpinFontItem(val key: String, val label: String, val androidRes: String)
data class SpinLabeledItem(val id: String, val label: String)
data class SpinMotionItem(val id: String, val label: String, val shortLabel: String, val icon: String)

object SpinPresetCatalog {

    private val fxAliases = mapOf(
        "sparkles" to "sparkler_fountain",
        "floating_hearts" to "hearts_floating",
        "rose_petals" to "rose_petals_red",
        "smoke_ring" to "stage_smoke",
        "bokeh" to "bokeh_golden",
        "confetti" to "confetti_multi",
        "neon_glow_edge" to "neon_cyberpunk"
    )

    @Volatile private var loaded = false
    var categories: List<SpinLabeledItem> = emptyList(); private set
    var motions: List<SpinMotionItem> = emptyList(); private set
    var colorGrades: List<SpinLabeledItem> = emptyList(); private set
    var frames: List<SpinLabeledItem> = emptyList(); private set
    var accentSwatches: List<String> = listOf("#FFF2A8", "#D4AF37", "#FFFFFF", "#FFB3C7", "#FF4D8D", "#00F0FF", "#7CFF6B", "#FF7A00"); private set
    var fonts: List<SpinFontItem> = emptyList(); private set
    var fxList: List<SpinFxItem> = emptyList(); private set
    var builtinPresets: List<SpinBuiltinPreset> = emptyList(); private set

    private val fontCache = HashMap<String, Typeface>()

    fun normalizeFxId(raw: String?): String {
        val k = (raw ?: "").trim().lowercase(Locale.US)
        if (k.isEmpty()) return "none"
        return fxAliases[k] ?: k
    }

    fun ensureLoaded(ctx: Context) {
        if (loaded) return
        synchronized(this) {
            if (loaded) return
            try {
                val raw = ctx.assets.open("spin-presets.json").bufferedReader().use { it.readText() }
                val root = JSONObject(raw)

                categories = parseLabeled(root.optJSONArray("categories"))
                colorGrades = parseLabeled(root.optJSONArray("colorGrades"))
                frames = parseLabeled(root.optJSONArray("frames"))

                root.optJSONArray("accentSwatches")?.let { arr ->
                    accentSwatches = (0 until arr.length()).map { arr.optString(it, "#FFFFFF") }
                }

                motions = root.optJSONArray("motions")?.let { arr ->
                    (0 until arr.length()).map { i ->
                        val m = arr.getJSONObject(i)
                        SpinMotionItem(m.optString("id"), m.optString("label"), m.optString("shortLabel"), m.optString("icon", "🎬"))
                    }
                } ?: defaultMotions()

                fonts = root.optJSONArray("fonts")?.let { arr ->
                    (0 until arr.length()).map { i ->
                        val f = arr.getJSONObject(i)
                        SpinFontItem(f.optString("key"), f.optString("label"), f.optString("androidRes"))
                    }
                } ?: defaultFonts()

                fxList = root.optJSONArray("fx")?.let { arr ->
                    (0 until arr.length()).map { i ->
                        val f = arr.getJSONObject(i)
                        SpinFxItem(
                            id = f.optString("id"),
                            name = f.optString("name"),
                            category = f.optString("category"),
                            engine = f.optString("engine", "particle"),
                            file = f.optString("file", ""),
                            blend = f.optString("blend", "screen"),
                            opacity = f.optDouble("opacity", 0.9)
                        )
                    }
                } ?: emptyList()

                builtinPresets = root.optJSONArray("presets")?.let { arr ->
                    (0 until arr.length()).map { i ->
                        val p = arr.getJSONObject(i)
                        val swArr = p.optJSONArray("sw")
                        val sw = if (swArr != null && swArr.length() >= 2) {
                            listOf(swArr.optString(0, "#2a2630"), swArr.optString(1, "#c9a24a"))
                        } else listOf("#2a2630", "#c9a24a")
                        SpinBuiltinPreset(
                            id = p.optString("id"),
                            name = p.optString("name"),
                            cat = p.optString("cat", "wedding"),
                            sw = sw,
                            style = p.optString("style", "classic"),
                            lut = p.optString("lut", "none"),
                            flash = p.optBoolean("flash", true),
                            zoom = p.optBoolean("zoom", true),
                            frameStyle = p.optString("frameStyle", "none"),
                            classicBorderColor = p.optString("classicBorderColor", "#D4AF37"),
                            classicBandOn = p.optBoolean("classicBandOn", true),
                            classicBandColor = p.optString("classicBandColor", "#1C1A1E"),
                            classicBandAlpha = p.optInt("classicBandAlpha", 85),
                            fx = p.optString("fx", "none"),
                            fxMovement = p.optString("fxMovement", "vortex"),
                            fxLocation = p.optString("fxLocation", "full"),
                            fxSpeed = p.optInt("fxSpeed", 100),
                            fxOpacity = p.optInt("fxOpacity", 85),
                            fxScale = p.optInt("fxScale", 100),
                            fxWobble = p.optInt("fxWobble", 50),
                            text1Font = p.optString("text1Font", "cursive"),
                            text1Color = p.optString("text1Color", "#FFF2A8"),
                            text1Size = p.optInt("text1Size", 52),
                            text1X = p.optDouble("text1X", 50.0),
                            text1Y = p.optDouble("text1Y", 18.0),
                            text2Font = p.optString("text2Font", "serif"),
                            text2Color = p.optString("text2Color", "#FFFFFF"),
                            text2Size = p.optInt("text2Size", 34),
                            text2X = p.optDouble("text2X", 50.0),
                            text2Y = p.optDouble("text2Y", 26.0),
                            textAlign = p.optString("textAlign", "center"),
                            textTiming = p.optString("textTiming", "always")
                        )
                    }
                } ?: emptyList()
            } catch (_: Exception) {
                motions = defaultMotions()
                fonts = defaultFonts()
                categories = listOf(SpinLabeledItem("all", "All"), SpinLabeledItem("mine", "⭐ My Presets"))
                colorGrades = listOf(
                    SpinLabeledItem("none", "Natural"), SpinLabeledItem("glam_bw", "Glam B&W"),
                    SpinLabeledItem("teal_orange", "Teal & Orange"), SpinLabeledItem("golden_hour", "Golden Hour"),
                    SpinLabeledItem("vibrant", "Vibrant Pop"), SpinLabeledItem("vintage", "Vintage Film")
                )
                frames = listOf(
                    SpinLabeledItem("floral_gold", "Wedding Floral & Gold"),
                    SpinLabeledItem("gilded_art_deco", "Gilded Art Deco"),
                    SpinLabeledItem("neon_cyberpunk", "Neon Cyberpunk"),
                    SpinLabeledItem("classic_box", "Classic Label Band"),
                    SpinLabeledItem("custom", "Custom PNG Frame"),
                    SpinLabeledItem("none", "No Frame")
                )
            }
            loaded = true
        }
    }

    private fun parseLabeled(arr: JSONArray?): List<SpinLabeledItem> {
        if (arr == null) return emptyList()
        return (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            SpinLabeledItem(o.optString("id"), o.optString("label"))
        }
    }

    private fun defaultMotions() = listOf(
        SpinMotionItem("classic", "Slow-Mo (0.5×)", "Slow-Mo", "🐢"),
        SpinMotionItem("super", "Super Slow (0.25×)", "Super Slow", "🧊"),
        SpinMotionItem("ramp", "Speed Ramp", "Speed Ramp", "⚡"),
        SpinMotionItem("fsf", "Fast-Slow-Fast (2×/0.5×/2×)", "Fast-Slow-Fast", "🎢"),
        SpinMotionItem("fastslow", "Fast, Then Slow (2×/0.5×)", "Fast→Slow", "🚀"),
        SpinMotionItem("roller", "Slow-Mo Roller (+Reverse)", "Roller", "🎡"),
        SpinMotionItem("boomerang", "Boomerang", "Boomerang", "🔁"),
        SpinMotionItem("plain", "Original (1×)", "Original", "▶")
    )

    private fun defaultFonts() = listOf(
        SpinFontItem("cursive", "Script", "spin_cursive"),
        SpinFontItem("dancing", "Playful", "spin_dancing"),
        SpinFontItem("serif", "Editorial", "spin_serif"),
        SpinFontItem("playfair", "Classic", "spin_playfair"),
        SpinFontItem("sans", "Modern", "spin_sans"),
        SpinFontItem("impact", "Poster", "spin_impact"),
        SpinFontItem("oswald", "Narrow", "spin_oswald"),
        SpinFontItem("typewriter", "Mono", "spin_typewriter")
    )

    fun typeface(ctx: Context, key: String): Typeface {
        ensureLoaded(ctx)
        fontCache[key]?.let { return it }
        val resId = when (key) {
            "cursive" -> R.font.spin_cursive
            "dancing" -> R.font.spin_dancing
            "serif" -> R.font.spin_serif
            "playfair" -> R.font.spin_playfair
            "sans" -> R.font.spin_sans
            "impact" -> R.font.spin_impact
            "oswald" -> R.font.spin_oswald
            "typewriter" -> R.font.spin_typewriter
            else -> R.font.spin_sans
        }
        val tf = try {
            ResourcesCompat.getFont(ctx, resId)
        } catch (_: Exception) {
            null
        } ?: when (key) {
            "serif", "playfair" -> Typeface.create(Typeface.SERIF, Typeface.BOLD)
            "typewriter" -> Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            else -> Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }
        fontCache[key] = tf
        return tf
    }

    fun fxItem(id: String): SpinFxItem? = fxList.firstOrNull { it.id == normalizeFxId(id) }

    fun fxName(id: String): String {
        val norm = normalizeFxId(id)
        if (norm == "none") return "No Effect"
        return fxItem(norm)?.name ?: norm.replace("_", " ").replaceFirstChar { it.uppercase() }
    }

    fun motionItem(id: String): SpinMotionItem? = motions.firstOrNull { it.id == SpinStudioLook.normalizeMotionId(id) }

    fun motionShortLabel(id: String): String = motionItem(id)?.shortLabel ?: "Slow-Mo"

    fun parseColor(hex: String, alpha: Int? = null): Int {
        return try {
            val base = Color.parseColor(if (hex.startsWith("#")) hex else "#$hex")
            val a = (alpha ?: Color.alpha(base)).coerceIn(0, 255)
            Color.argb(a, Color.red(base), Color.green(base), Color.blue(base))
        } catch (_: Exception) {
            Color.argb((alpha ?: 255).coerceIn(0, 255), 255, 255, 255)
        }
    }
}
