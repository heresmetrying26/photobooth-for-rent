package com.photobooth4u.booth

import android.app.AlertDialog
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.TextUtils
import android.text.TextWatcher
import android.util.LruCache
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import java.io.File
import java.util.Locale
import kotlin.concurrent.thread
import kotlin.math.max
import kotlin.math.min

/**
 * Translucent 5-tab 360 Studio Sheet (`Presets`, `Motion`, `Frame & FX`, `Text`, `Music`)
 * that keeps the live 360 camera, designer frame, styled text, and particle preview visible
 * above (portrait) or beside (landscape/tablet) while editing.
 */
class SpinStudioSheet(
    private val ctx: Context,
    private val callbacks: Callbacks
) : FrameLayout(ctx) {

    interface Callbacks {
        fun onLookChanged(look: SpinStudioLook)
        fun onRequestPickPng()
        fun onRequestClearPng()
        fun onRequestPickMusic()
        fun onRequestClearMusic()
        fun onRequestPickEndClip(intro: Boolean)
        fun onRequestClearEndClip(intro: Boolean)
        fun endClipLabel(intro: Boolean): String
        fun onRequestCloudSync()
        fun onRequestSavePreset(name: String)
        fun onRequestDeletePreset(preset: SpinSavedPreset)
        fun onRequestCleanPreview()
        fun onClose()
        fun resolveActiveMusicFile(): File?
        fun activeCustomOverlayLabel(): String
        fun activeMusicLabel(): String
    }

    private enum class Tab(val label: String) {
        PRESETS("✨ Presets"),
        MOTION("🎬 Motion"),
        FX("🖼️ FX"),
        TEXT("🔤 Text"),
        MUSIC("🎵 Music")
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val tileCache = LruCache<String, Bitmap>(36)

    private var look: SpinStudioLook = SpinStudioLook()
    private var savedPresets: List<SpinSavedPreset> = emptyList()
    private var syncStatusText: String = ""
    private var isSyncing: Boolean = false

    private var activeTab: Tab = Tab.PRESETS
    private var activeCategory: String = "all"
    private var editingLine2: Boolean = false
    private var suppressTextEvents: Boolean = false

    private var mediaPlayer: MediaPlayer? = null
    private var isPreviewPlaying: Boolean = false
    private var textDebounceRunnable: Runnable? = null

    // Containers
    private val sheetCard: LinearLayout
    private val syncBtn: Button
    private val tabButtons = LinkedHashMap<Tab, Button>()
    private val contentHost: ScrollView
    private val contentCol: LinearLayout

    // Keep references to text fields so we don't lose keyboard focus when typing
    private var titleInput: EditText? = null
    private var subInput: EditText? = null
    private var musicPlayBtn: Button? = null

    var onSheetLayoutChanged: (() -> Unit)? = null
    /** The time button that is on (seconds); 0 = Follow. With a button on, it decides the video length too. */
    var fixedTimeSec: Int = 0
    var onLengthPicked: ((Int) -> Unit)? = null

    init {
        SpinPresetCatalog.ensureLoaded(ctx)
        // Keep the open area above/beside sheetCard completely clear & un-dimmed so the live preview stage stays crisp!
        setBackgroundColor(Color.TRANSPARENT)
        visibility = View.GONE
        setOnClickListener {
            // Tapping the unobstructed live preview area opens Clean Full-Screen Preview (use Done / Back to close Studio)
            callbacks.onRequestCleanPreview()
        }

        sheetCard = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#EB141219", 22, "#2EFFFFFF")
            setPadding(px(14), px(10), px(14), px(12))
            setOnClickListener { /* absorb taps */ }
            addOnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
                if (l != ol || t != ot || r != or || b != ob) {
                    onSheetLayoutChanged?.invoke()
                }
            }
        }

        // Drag handle indicator
        val handle = View(ctx).apply {
            background = pillBg("#4DFFFFFF", 3)
            layoutParams = LinearLayout.LayoutParams(px(40), px(4)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = px(8)
            }
        }
        sheetCard.addView(handle)

        // Header bar
        val hdr = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = px(8)
            }
        }
        val titleTv = TextView(ctx).apply {
            text = "✨ Studio"
            textSize = 15.5f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val previewBtn = smallBtn("👁", "#2E2A3A") { callbacks.onRequestCleanPreview() }.apply {
            setPadding(px(6), 0, px(6), 0)
            contentDescription = "Full-Screen Clean Preview"
            layoutParams = LinearLayout.LayoutParams(px(36), px(34)).apply { rightMargin = px(5) }
        }
        syncBtn = smallBtn("☁ Sync", "#2B3A67") { callbacks.onRequestCloudSync() }.apply {
            setPadding(px(8), 0, px(8), 0)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(34)).apply { rightMargin = px(5) }
        }
        val saveBtn = smallBtn("+ Save", "#2E2A3A") { promptSavePresetName() }.apply {
            setPadding(px(8), 0, px(8), 0)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(34)).apply { rightMargin = px(5) }
        }
        val doneBtn = smallBtn("Done", "#C93D27") {
            stopMusicPreview()
            callbacks.onClose()
        }.apply {
            setPadding(px(10), 0, px(10), 0)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(34))
        }
        hdr.addView(titleTv)
        hdr.addView(previewBtn)
        hdr.addView(syncBtn)
        hdr.addView(saveBtn)
        hdr.addView(doneBtn)
        sheetCard.addView(hdr)

        // 5-Tab bar
        val tabBar = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = px(8)
            }
        }
        for (t in Tab.values()) {
            val b = Button(ctx).apply {
                text = t.label
                textSize = 11f
                isAllCaps = false
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                includeFontPadding = false
                setTypeface(null, Typeface.BOLD)
                setTextColor(Color.WHITE)
                setPadding(px(4), 0, px(4), 0)
                minWidth = 0
                minimumWidth = 0
                layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply {
                    leftMargin = px(2)
                    rightMargin = px(2)
                }
                setOnClickListener {
                    if (activeTab != t) {
                        activeTab = t
                        updateTabStyles()
                        rebuildTabContent()
                    }
                }
            }
            tabButtons[t] = b
            tabBar.addView(b)
        }
        sheetCard.addView(tabBar)

        contentCol = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, px(2), 0, px(12))
        }
        contentHost = ScrollView(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f)
            isVerticalScrollBarEnabled = true
            addView(contentCol)
        }
        sheetCard.addView(contentHost)

        addView(sheetCard, computeSheetLayoutParams())
        updateTabStyles()
    }

    fun isLandscapeLayout(): Boolean {
        val dm = resources.displayMetrics
        return resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE || dm.widthPixels > dm.heightPixels
    }

    fun sheetTopInParentPx(): Int {
        if (sheetCard.height > 0 && sheetCard.top > 0) return sheetCard.top
        val lp = sheetCard.layoutParams as? FrameLayout.LayoutParams ?: computeSheetLayoutParams()
        val parentH = if (height > 0) height else resources.displayMetrics.heightPixels
        return max(0, parentH - lp.height - lp.bottomMargin)
    }

    fun sheetLeftInParentPx(): Int {
        if (sheetCard.width > 0 && sheetCard.left > 0) return sheetCard.left
        val lp = sheetCard.layoutParams as? FrameLayout.LayoutParams ?: computeSheetLayoutParams()
        val parentW = if (width > 0) width else resources.displayMetrics.widthPixels
        return max(0, parentW - lp.width - lp.rightMargin)
    }

    private fun computeSheetLayoutParams(): FrameLayout.LayoutParams {
        val dm = resources.displayMetrics
        val isLand = isLandscapeLayout()
        return if (isLand) {
            val w = min(px(420), max(px(320), (dm.widthPixels * 0.48f).toInt()))
            FrameLayout.LayoutParams(w, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.END).apply {
                topMargin = px(10); bottomMargin = px(10); rightMargin = px(10)
            }
        } else {
            val h = min(px(480), max(px(320), (dm.heightPixels * 0.54f).toInt()))
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, h, Gravity.BOTTOM).apply {
                leftMargin = px(8); rightMargin = px(8); bottomMargin = px(8)
            }
        }
    }

    fun updateLayoutForOrientation() {
        sheetCard.layoutParams = computeSheetLayoutParams()
        onSheetLayoutChanged?.invoke()
    }

    fun show(currentLook: SpinStudioLook, presets: List<SpinSavedPreset>, syncLabel: String) {
        look = currentLook.copy()
        savedPresets = presets
        syncStatusText = syncLabel
        sheetCard.layoutParams = computeSheetLayoutParams()
        visibility = View.VISIBLE
        updateTabStyles()
        rebuildTabContent()
    }

    fun hide() {
        stopMusicPreview()
        visibility = View.GONE
    }

    fun refreshState(currentLook: SpinStudioLook, presets: List<SpinSavedPreset>, syncLabel: String, syncing: Boolean = false) {
        look = currentLook.copy()
        savedPresets = presets
        syncStatusText = syncLabel
        isSyncing = syncing
        syncBtn.text = if (syncing) "☁ Syncing…" else "☁ Sync"
        syncBtn.isEnabled = !syncing
        if (visibility == View.VISIBLE) {
            // Avoid blowing away EditText focus while user is actively typing on Text tab
            val keepFocus = activeTab == Tab.TEXT && (titleInput?.hasFocus() == true || subInput?.hasFocus() == true)
            if (!keepFocus) rebuildTabContent()
        }
    }

    fun release() {
        stopMusicPreview()
        tileCache.evictAll()
    }

    // MARK: - Helpers

    private fun px(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun pillBg(hex: String, radiusDp: Int = 10, strokeHex: String? = null, strokeDp: Int = 1): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = px(radiusDp).toFloat()
            setColor(SpinPresetCatalog.parseColor(hex))
            if (strokeHex != null) setStroke(px(strokeDp), SpinPresetCatalog.parseColor(strokeHex))
        }
    }

    private fun smallBtn(label: String, bgHex: String, onClick: () -> Unit): Button = Button(ctx).apply {
        text = label
        textSize = 12f
        isAllCaps = false
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
        includeFontPadding = false
        setTypeface(null, Typeface.BOLD)
        setTextColor(Color.WHITE)
        val isAccent = bgHex.equals("#C93D27", ignoreCase = true) || bgHex.equals("#1F8E4D", ignoreCase = true) || bgHex.equals("#2EA66B", ignoreCase = true) || bgHex.equals("#2B3A67", ignoreCase = true)
        val resolvedBg = if (bgHex.endsWith("FFFFFF", ignoreCase = true)) "#E62A2635" else bgHex
        val strokeHex = if (isAccent) "#55FFFFFF" else "#44FFFFFF"
        background = pillBg(resolvedBg, 10, strokeHex, 1)
        setPadding(px(10), 0, px(10), 0)
        minWidth = 0
        minimumWidth = 0
        setOnClickListener { onClick() }
    }

    private fun sectionLabel(title: String, topMarginDp: Int = 8): TextView = TextView(ctx).apply {
        text = title
        textSize = 12f
        setTypeface(null, Typeface.BOLD)
        setTextColor(Color.parseColor("#C9C5D4"))
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            topMargin = px(topMarginDp)
            bottomMargin = px(5)
        }
    }

    private fun updateTabStyles() {
        for ((t, b) in tabButtons) {
            val active = (t == activeTab)
            b.background = pillBg(
                if (active) "#C93D27" else "#E6282433",
                10,
                if (active) "#88FFD27D" else "#3DFFFFFF",
                1
            )
            b.setTextColor(if (active) Color.WHITE else Color.parseColor("#E6E2EE"))
        }
    }

    private fun mutateLook(rebuild: Boolean = true, edit: (SpinStudioLook) -> Unit) {
        val next = look.copy()
        edit(next)
        next.updatedAt = System.currentTimeMillis()
        next.source = "android"
        look = next
        callbacks.onLookChanged(look.copy())
        if (rebuild) rebuildTabContent()
    }

    private fun rebuildTabContent() {
        contentCol.removeAllViews()
        titleInput = null
        subInput = null
        musicPlayBtn = null
        when (activeTab) {
            Tab.PRESETS -> buildPresetsTab()
            Tab.MOTION -> buildMotionTab()
            Tab.FX -> buildFxTab()
            Tab.TEXT -> buildTextTab()
            Tab.MUSIC -> buildMusicTab()
        }
    }

    // MARK: - Tab 1: Presets (Synced + My Presets + 30 Visual Built-In Tiles)

    private fun buildPresetsTab() {
        // Synced status banner
        val syncBanner = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg("#262D4A6E", 12, "#405FA8FF")
            setPadding(px(10), px(7), px(10), px(7))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = px(8)
            }
        }
        val syncTv = TextView(ctx).apply {
            text = if (syncStatusText.isNotEmpty()) {
                "☁ $syncStatusText"
            } else {
                "☁ Active: ${look.templateName} · Tap ☁ Sync to pull Laptop templates"
            }
            textSize = 11.5f
            setTextColor(Color.parseColor("#D8E8FF"))
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        syncBanner.addView(syncTv)
        contentCol.addView(syncBanner)

        // Category pills
        val cats = if (SpinPresetCatalog.categories.isNotEmpty()) SpinPresetCatalog.categories
        else listOf(SpinLabeledItem("all", "All"), SpinLabeledItem("mine", "⭐ My Presets"))

        val catScroll = HorizontalScrollView(ctx).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = px(8)
            }
        }
        val catRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        for (c in cats) {
            val active = activeCategory == c.id
            val label = if (c.id == "mine" && savedPresets.isNotEmpty()) "${c.label} (${savedPresets.size})" else c.label
            val chip = smallBtn(label, if (active) "#C93D27" else "#22FFFFFF") {
                activeCategory = c.id
                rebuildTabContent()
            }.apply {
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(30)).apply { rightMargin = px(6) }
            }
            catRow.addView(chip)
        }
        catScroll.addView(catRow)
        contentCol.addView(catScroll)

        // Saved ("My Presets") section
        if (activeCategory == "mine" || (activeCategory == "all" && savedPresets.isNotEmpty())) {
            contentCol.addView(sectionLabel("⭐ My Saved & Synced Presets (${savedPresets.size})", 2))
            if (savedPresets.isEmpty()) {
                val emptyTv = TextView(ctx).apply {
                    text = "No saved templates yet. Tap '+ Save' above or click 'Sync to 360 Arm Cam' on your Laptop 360 Desk."
                    textSize = 12f
                    setTextColor(Color.parseColor("#9E9AA8"))
                    setPadding(px(4), px(4), px(4), px(10))
                }
                contentCol.addView(emptyTv)
            } else {
                for (sp in savedPresets) {
                    val isSel = look.activeDesignPreset == "custom:${sp.name}" || look.templateName == sp.name
                    val row = LinearLayout(ctx).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        background = pillBg(if (isSel) "#D9441D1B" else "#EB24212D", 12, if (isSel) "#FF7A59" else "#3DFFFFFF")
                        setPadding(px(10), px(8), px(8), px(8))
                        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                            bottomMargin = px(6)
                        }
                        setOnClickListener {
                            mutateLook { cur ->
                                val src = sp.look
                                cur.activeDesignPreset = "custom:${sp.name}"
                                cur.templateName = sp.name
                                cur.preset = src.preset
                                cur.speed = src.speed
                                cur.rates = src.rates
                                cur.reverse = src.reverse
                                cur.smooth = src.smooth
                                cur.zoom = src.zoom
                                cur.flash = src.flash
                                cur.orient = src.orient
                                cur.quality = src.quality
                                cur.targetDuration = src.targetDuration
                                cur.lut = src.lut
                                cur.overlay = src.overlay
                                cur.frameStyle = src.frameStyle
                                cur.classicBorderColor = src.classicBorderColor
                                cur.classicBandOn = src.classicBandOn
                                cur.classicBandColor = src.classicBandColor
                                cur.classicBandAlpha = src.classicBandAlpha
                                cur.customFrameAssetId = src.customFrameAssetId
                                cur.fx = src.fx
                                cur.fxMovement = src.fxMovement
                                cur.fxLocation = src.fxLocation
                                cur.fxSpeed = src.fxSpeed
                                cur.fxOpacity = src.fxOpacity
                                cur.fxScale = src.fxScale
                                cur.fxWobble = src.fxWobble
                                cur.textOn = src.textOn
                                cur.text1 = src.text1
                                cur.text1Font = src.text1Font
                                cur.text1Color = src.text1Color
                                cur.text1Size = src.text1Size
                                cur.text1X = src.text1X
                                cur.text1Y = src.text1Y
                                cur.text2 = src.text2
                                cur.text2Font = src.text2Font
                                cur.text2Color = src.text2Color
                                cur.text2Size = src.text2Size
                                cur.text2X = src.text2X
                                cur.text2Y = src.text2Y
                                cur.textAlign = src.textAlign
                                cur.textTiming = src.textTiming
                                cur.audio = src.audio
                                cur.volume = src.volume
                                cur.musicAssetId = src.musicAssetId
                                cur.musicName = src.musicName
                            }
                        }
                    }
                    val infoCol = LinearLayout(ctx).apply {
                        orientation = LinearLayout.VERTICAL
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                    }
                    infoCol.addView(TextView(ctx).apply {
                        text = sp.name
                        textSize = 13f; setTypeface(null, Typeface.BOLD); setTextColor(Color.WHITE)
                    })
                    val motionLbl = SpinPresetCatalog.motionShortLabel(sp.look.preset)
                    val fxLbl = SpinPresetCatalog.fxName(sp.look.fx)
                    infoCol.addView(TextView(ctx).apply {
                        text = "$motionLbl · $fxLbl${if (sp.look.musicName.isNotEmpty()) " · 🎵" else ""}"
                        textSize = 11f; setTextColor(Color.parseColor("#B8B4C2"))
                    })
                    val delBtn = smallBtn("✕", "#33FFFFFF") {
                        AlertDialog.Builder(ctx)
                            .setTitle("Delete Preset?")
                            .setMessage("Remove \"${sp.name}\" from this phone and synced cloud presets?")
                            .setPositiveButton("Delete") { _, _ -> callbacks.onRequestDeletePreset(sp) }
                            .setNegativeButton("Cancel", null)
                            .show()
                    }.apply {
                        layoutParams = LinearLayout.LayoutParams(px(34), px(30))
                    }
                    row.addView(infoCol)
                    row.addView(delBtn)
                    contentCol.addView(row)
                }
            }
            if (activeCategory == "mine") return
        }

        // Built-in 30 visual preset gallery (horizontal scrolling cards)
        val filtered = SpinPresetCatalog.builtinPresets.filter { activeCategory == "all" || it.cat == activeCategory }
        contentCol.addView(sectionLabel("Designer Presets (${filtered.size}) — One-tap Frame + FX + Motion + Font", 4))

        val gridScroll = HorizontalScrollView(ctx).apply {
            isHorizontalScrollBarEnabled = false
        }
        val strip = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val cardW = px(108)
        val thumbH = px(136)
        val sampleTitle = look.text1.ifBlank { "360" }

        for (p in filtered) {
            val selected = look.activeDesignPreset == p.id
            val card = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                background = pillBg(if (selected) "#D9441D1B" else "#EB24212D", 12, if (selected) "#FF7A59" else "#3DFFFFFF", if (selected) 2 else 1)
                setPadding(px(5), px(5), px(5), px(6))
                layoutParams = LinearLayout.LayoutParams(cardW, LinearLayout.LayoutParams.WRAP_CONTENT).apply { rightMargin = px(8) }
                setOnClickListener {
                    mutateLook { cur ->
                        val applied = p.appliedOnto(cur)
                        cur.activeDesignPreset = applied.activeDesignPreset
                        cur.templateName = applied.templateName
                        cur.preset = applied.preset
                        cur.speed = applied.speed
                        cur.rates = applied.rates
                        cur.reverse = applied.reverse
                        cur.lut = applied.lut
                        cur.flash = applied.flash
                        cur.zoom = applied.zoom
                        cur.overlay = applied.overlay
                        cur.frameStyle = applied.frameStyle
                        cur.classicBorderColor = applied.classicBorderColor
                        cur.classicBandOn = applied.classicBandOn
                        cur.classicBandColor = applied.classicBandColor
                        cur.classicBandAlpha = applied.classicBandAlpha
                        cur.fx = applied.fx
                        cur.fxMovement = applied.fxMovement
                        cur.fxLocation = applied.fxLocation
                        cur.fxSpeed = applied.fxSpeed
                        cur.fxOpacity = applied.fxOpacity
                        cur.fxScale = applied.fxScale
                        cur.fxWobble = applied.fxWobble
                        cur.text1Font = applied.text1Font
                        cur.text1Color = applied.text1Color
                        cur.text1Size = applied.text1Size
                        cur.text1X = applied.text1X
                        cur.text1Y = applied.text1Y
                        cur.text2Font = applied.text2Font
                        cur.text2Color = applied.text2Color
                        cur.text2Size = applied.text2Size
                        cur.text2X = applied.text2X
                        cur.text2Y = applied.text2Y
                        cur.textAlign = applied.textAlign
                        cur.textTiming = applied.textTiming
                    }
                }
            }
            val thumb = ImageView(ctx).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, thumbH)
                background = pillBg(p.sw.firstOrNull() ?: "#2a2630", 8)
            }
            val cacheKey = "${p.id}|$sampleTitle"
            val cached = tileCache.get(cacheKey)
            if (cached != null && !cached.isRecycled) {
                thumb.setImageBitmap(cached)
            } else {
                thumb.tag = cacheKey
                thread(name = "pb-preset-tile", isDaemon = true) {
                    val bmp = try {
                        SpinFrameRenderer.renderPresetTile(ctx, 160, 210, p, sampleTitle)
                    } catch (_: Throwable) { null }
                    if (bmp != null) {
                        tileCache.put(cacheKey, bmp)
                        mainHandler.post {
                            if (thumb.tag == cacheKey) thumb.setImageBitmap(bmp)
                        }
                    }
                }
            }
            val titleTv = TextView(ctx).apply {
                text = p.name
                textSize = 11.5f
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
                setTypeface(null, Typeface.BOLD)
                setTextColor(Color.WHITE)
                setPadding(px(2), px(5), px(2), 0)
            }
            val subTv = TextView(ctx).apply {
                text = SpinPresetCatalog.motionShortLabel(p.style)
                textSize = 10.5f
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                setTextColor(Color.parseColor("#D4D0DE"))
                setPadding(px(2), px(1), px(2), 0)
            }
            card.addView(thumb)
            card.addView(titleTv)
            card.addView(subTv)
            strip.addView(card)
        }
        gridScroll.addView(strip)
        contentCol.addView(gridScroll)
    }

    // MARK: - Tab 2: Motion (All 8 Modes, Dynamic Zoom, Beat Flash, Aspect & Quality)

    private fun buildMotionTab() {
        contentCol.addView(sectionLabel("Motion Curve (8 Modes — includes Fast-Slow-Fast)", 2))

        val motions = SpinPresetCatalog.motions
        val normPreset = SpinStudioLook.normalizeMotionId(look.preset)
        var i = 0
        while (i < motions.size) {
            val row = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    bottomMargin = px(6)
                }
            }
            for (col in 0..1) {
                val idx = i + col
                if (idx < motions.size) {
                    val m = motions[idx]
                    val active = normPreset == m.id
                    val b = smallBtn("${m.icon} ${m.shortLabel}", if (active) "#C93D27" else "#22FFFFFF") {
                        mutateLook { it.applyMotionPreset(m.id) }
                    }.apply {
                        layoutParams = LinearLayout.LayoutParams(0, px(38), 1f).apply {
                            if (col == 0) rightMargin = px(6)
                        }
                    }
                    row.addView(b)
                } else {
                    row.addView(View(ctx).apply { layoutParams = LinearLayout.LayoutParams(0, 1, 1f) })
                }
            }
            contentCol.addView(row)
            i += 2
        }

        // Final Video Length (Reels / TikTok target duration: Auto | 15s | 20s ★ | 25s | 30s | 45s)
        contentCol.addView(sectionLabel("Final Video Length, without intro & outro (Reels: 15–25s · Extended: 30–45s)", 4))
        val durScroll = HorizontalScrollView(ctx).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = px(4)
            }
        }
        val durRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val durs = listOf(0 to "Auto", 15 to "15s", 20 to "20s ★", 25 to "25s", 30 to "30s", 45 to "45s")
        for ((sec, lbl) in durs) {
            val current = if (look.targetDuration > 0 && fixedTimeSec > 0) fixedTimeSec else look.targetDuration
            val b = smallBtn(lbl, if (current == sec) "#C93D27" else "#22FFFFFF") {
                if (fixedTimeSec > 0 && sec > 0) fixedTimeSec = sec
                onLengthPicked?.invoke(sec)
                mutateLook { it.targetDuration = sec }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(34)).apply { rightMargin = px(6) }
            }
            durRow.addView(b)
        }
        durScroll.addView(durRow)
        contentCol.addView(durScroll)
        if (look.targetDuration > 0 && fixedTimeSec > 0) {
            contentCol.addView(TextView(ctx).apply {
                text = "The ${fixedTimeSec}s time button is on: recording and video are ${fixedTimeSec}s. A length chosen here changes that button too."
                textSize = 11f
                setTextColor(Color.parseColor("#8CE2A8"))
                setPadding(px(2), 0, px(2), px(6))
            })
        }
        if (look.targetDuration >= 30) {
            contentCol.addView(TextView(ctx).apply {
                text = "⚡ Auto-optimised at 720p HD (background priority) so 30–45s clips stay cool, lag-free & quick to share."
                textSize = 11f
                setTextColor(Color.parseColor("#8CE2A8"))
                setPadding(px(2), 0, px(2), px(6))
            })
        }

        // Dynamic Zoom + Beat Flash
        val fxRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                topMargin = px(4); bottomMargin = px(6)
            }
        }
        val zoomSw = Switch(ctx).apply {
            text = "Dynamic Zoom"
            textSize = 12.5f
            setTextColor(Color.WHITE)
            isChecked = look.zoom
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = px(8) }
            setOnCheckedChangeListener { _, checked -> mutateLook(rebuild = false) { it.zoom = checked } }
        }
        val flashSw = Switch(ctx).apply {
            text = "Beat Flash"
            textSize = 12.5f
            setTextColor(Color.WHITE)
            isChecked = look.flash
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnCheckedChangeListener { _, checked -> mutateLook(rebuild = false) { it.flash = checked } }
        }
        fxRow.addView(zoomSw)
        fxRow.addView(flashSw)
        contentCol.addView(fxRow)

        // Output Aspect
        contentCol.addView(sectionLabel("Output Aspect Ratio", 4))
        val aspRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = px(6)
            }
        }
        val aspects = listOf("portrait" to "9:16 Portrait", "square" to "1:1 Square", "landscape" to "16:9 Wide")
        aspects.forEachIndexed { idx, (id, lbl) ->
            val b = smallBtn(lbl, if (look.orient == id) "#C93D27" else "#22FFFFFF") {
                mutateLook { it.orient = id }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply { if (idx < 2) rightMargin = px(6) }
            }
            aspRow.addView(b)
        }
        contentCol.addView(aspRow)

        // Export Quality Tier
        contentCol.addView(sectionLabel("Export Quality (faster render & Wi-Fi sharing at 720p)", 4))
        val qRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        }
        val quals = listOf(1080 to "1080p HD", 720 to "720p Fast", 540 to "540p Lite")
        quals.forEachIndexed { idx, (q, lbl) ->
            val b = smallBtn(lbl, if (look.quality == q) "#C93D27" else "#22FFFFFF") {
                mutateLook { it.quality = q }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply { if (idx < 2) rightMargin = px(6) }
            }
            qRow.addView(b)
        }
        contentCol.addView(qRow)
    }

    // MARK: - Tab 3: Frame, 40 Animated FX & 6 Color Grades

    private fun buildFxTab() {
        contentCol.addView(sectionLabel("Designer Frame Overlay", 2))
        val frames = if (SpinPresetCatalog.frames.isNotEmpty()) SpinPresetCatalog.frames else listOf(
            SpinLabeledItem("floral_gold", "Wedding Floral"),
            SpinLabeledItem("gilded_art_deco", "Art Deco"),
            SpinLabeledItem("neon_cyberpunk", "Neon Cyber"),
            SpinLabeledItem("classic_box", "Classic Band"),
            SpinLabeledItem("custom", "Custom PNG"),
            SpinLabeledItem("none", "No Frame")
        )
        val fScroll = HorizontalScrollView(ctx).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        val fRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        for (f in frames) {
            val active = (if (!look.overlay) "none" else look.frameStyle) == f.id
            val b = smallBtn(f.label, if (active) "#C93D27" else "#22FFFFFF") {
                mutateLook {
                    it.frameStyle = f.id
                    it.overlay = (f.id != "none")
                }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(34)).apply { rightMargin = px(6) }
            }
            fRow.addView(b)
        }
        fScroll.addView(fRow)
        contentCol.addView(fScroll)

        // Inline Classic Box border/band options
        if (look.overlay && look.frameStyle == "classic_box") {
            val cBox = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                background = pillBg("#EB24212D", 10, "#38FFFFFF")
                setPadding(px(10), px(8), px(10), px(8))
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
            }
            cBox.addView(TextView(ctx).apply {
                text = "Classic Border Color"
                textSize = 11.5f; setTextColor(Color.parseColor("#C7C2CC"))
            })
            cBox.addView(buildColorSwatchRow(look.classicBorderColor) { hex ->
                mutateLook { it.classicBorderColor = hex }
            })
            val bandSw = Switch(ctx).apply {
                text = "Bottom Label Band"
                textSize = 12f; setTextColor(Color.WHITE)
                isChecked = look.classicBandOn
                setOnCheckedChangeListener { _, checked -> mutateLook(rebuild = false) { it.classicBandOn = checked } }
            }
            cBox.addView(bandSw)
            contentCol.addView(cBox)
        }

        // Custom PNG upload row
        val pngRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(8) }
        }
        val pickPngBtn = smallBtn("📁 ${callbacks.activeCustomOverlayLabel()}", "#1F8E4D") { callbacks.onRequestPickPng() }.apply {
            layoutParams = LinearLayout.LayoutParams(0, px(34), 2.2f).apply { rightMargin = px(6) }
        }
        val clrPngBtn = smallBtn("Clear PNG", "#28FFFFFF") { callbacks.onRequestClearPng() }.apply {
            layoutParams = LinearLayout.LayoutParams(0, px(34), 1f)
        }
        pngRow.addView(pickPngBtn); pngRow.addView(clrPngBtn)
        contentCol.addView(pngRow)

        // Animated FX Picker (40 Effects)
        contentCol.addView(sectionLabel("Animated Effect (40 Studio FX)", 2))
        val fxTopRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        val fxPickerBtn = smallBtn("✨ ${SpinPresetCatalog.fxName(look.fx)} ▾", "#2D3448") {
            showFxPickerDialog()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, px(38), 2.3f).apply { rightMargin = px(6) }
        }
        val shufBtn = smallBtn("🎲 Shuffle", "#26FFFFFF") {
            val all = SpinPresetCatalog.fxList.filter { it.id != "none" }
            if (all.isNotEmpty()) {
                val pick = all.random()
                mutateLook {
                    it.fx = pick.id
                    if (it.fxOpacity < 30) it.fxOpacity = 85
                }
            }
        }.apply {
            layoutParams = LinearLayout.LayoutParams(0, px(38), 1f)
        }
        fxTopRow.addView(fxPickerBtn); fxTopRow.addView(shufBtn)
        contentCol.addView(fxTopRow)

        // FX Intensity presets (Off / Subtle / Normal / Bold)
        val intRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        val levels = listOf(0 to "Off", 45 to "Subtle", 80 to "Normal", 100 to "Bold")
        levels.forEachIndexed { idx, (op, lbl) ->
            val active = (op == 0 && (look.fx == "none" || look.fxOpacity == 0)) ||
                (op == 45 && look.fx != "none" && look.fxOpacity in 1..60) ||
                (op == 80 && look.fx != "none" && look.fxOpacity in 61..92) ||
                (op == 100 && look.fx != "none" && look.fxOpacity > 92)
            val b = smallBtn(lbl, if (active) "#C93D27" else "#22FFFFFF") {
                mutateLook {
                    if (op == 0) {
                        it.fx = "none"
                        it.fxOpacity = 0
                    } else {
                        if (it.fx == "none") it.fx = "gold_dust"
                        it.fxOpacity = op
                    }
                }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(0, px(32), 1f).apply { if (idx < 3) rightMargin = px(5) }
            }
            intRow.addView(b)
        }
        contentCol.addView(intRow)

        // Particle trajectory selector (for particle FX)
        if (SpinFxEngine.isParticleFx(look.fx) && look.fxOpacity > 0) {
            val trajScroll = HorizontalScrollView(ctx).apply {
                isHorizontalScrollBarEnabled = false
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
            }
            val trajRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
            val trajs = listOf("fall" to "⬇ Fall", "rise" to "⬆ Rise", "vortex" to "🌀 Vortex", "burst" to "💥 Burst", "beat_pulse" to "💓 Pulse", "drift" to "🌬 Drift")
            for ((id, lbl) in trajs) {
                val b = smallBtn(lbl, if (look.fxMovement == id) "#C93D27" else "#1EFFFFFF") {
                    mutateLook { it.fxMovement = id }
                }.apply {
                    layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(30)).apply { rightMargin = px(5) }
                }
                trajRow.addView(b)
            }
            trajScroll.addView(trajRow)
            contentCol.addView(trajScroll)
        }

        // 6 Color Grades
        contentCol.addView(sectionLabel("Color Grade (GPU LUT)", 4))
        val lutScroll = HorizontalScrollView(ctx).apply { isHorizontalScrollBarEnabled = false }
        val lutRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val grades = if (SpinPresetCatalog.colorGrades.isNotEmpty()) SpinPresetCatalog.colorGrades else listOf(
            SpinLabeledItem("none", "Natural"), SpinLabeledItem("glam_bw", "Glam B&W"),
            SpinLabeledItem("teal_orange", "Teal & Orange"), SpinLabeledItem("golden_hour", "Golden Hour"),
            SpinLabeledItem("vibrant", "Vibrant Pop"), SpinLabeledItem("vintage", "Vintage Film")
        )
        val normLut = SpinStudioLook.normalizeLutId(look.lut)
        for (g in grades) {
            val b = smallBtn(g.label, if (normLut == g.id) "#C93D27" else "#22FFFFFF") {
                mutateLook { it.lut = g.id }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(34)).apply { rightMargin = px(6) }
            }
            lutRow.addView(b)
        }
        lutScroll.addView(lutRow)
        contentCol.addView(lutScroll)
    }

    // MARK: - Tab 4: Text Style, Color, 8 Bundled Fonts, Position & Fade

    private fun buildTextTab() {
        val showSw = Switch(ctx).apply {
            text = "Show Event Text on Video"
            textSize = 13f
            setTextColor(Color.WHITE)
            isChecked = look.textOn
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
            setOnCheckedChangeListener { _, checked -> mutateLook(rebuild = false) { it.textOn = checked } }
        }
        contentCol.addView(showSw)

        suppressTextEvents = true
        val t1Field = EditText(ctx).apply {
            hint = "Event Title (Line 1)"
            setText(look.text1)
            setHintTextColor(Color.parseColor("#8D8994"))
            setTextColor(Color.WHITE)
            textSize = 13.5f
            isSingleLine = true
            background = pillBg("#EB24212D", 10, "#44FFFFFF")
            setPadding(px(12), px(8), px(12), px(8))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(40)).apply { bottomMargin = px(6) }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, st: Int, c: Int, a: Int) {}
                override fun onTextChanged(s: CharSequence?, st: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    if (suppressTextEvents) return
                    val v = s?.toString() ?: ""
                    look.text1 = v
                    if (v.isNotBlank() && !look.textOn) {
                        look.textOn = true
                        showSw.isChecked = true
                    }
                    scheduleDebouncedTextCommit()
                }
            })
        }
        val t2Field = EditText(ctx).apply {
            hint = "Subtitle / Date (Line 2)"
            setText(look.text2)
            setHintTextColor(Color.parseColor("#8D8994"))
            setTextColor(Color.WHITE)
            textSize = 13f
            isSingleLine = true
            background = pillBg("#EB24212D", 10, "#44FFFFFF")
            setPadding(px(12), px(8), px(12), px(8))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, px(40)).apply { bottomMargin = px(8) }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, st: Int, c: Int, a: Int) {}
                override fun onTextChanged(s: CharSequence?, st: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    if (suppressTextEvents) return
                    val v = s?.toString() ?: ""
                    look.text2 = v
                    if (v.isNotBlank() && !look.textOn) {
                        look.textOn = true
                        showSw.isChecked = true
                    }
                    scheduleDebouncedTextCommit()
                }
            })
        }
        suppressTextEvents = false
        titleInput = t1Field
        subInput = t2Field
        contentCol.addView(t1Field)
        contentCol.addView(t2Field)

        // Line 1 vs Line 2 style target
        val lineRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        val bL1 = smallBtn("Style Line 1 (Title)", if (!editingLine2) "#C93D27" else "#22FFFFFF") {
            editingLine2 = false; rebuildTabContent()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, px(32), 1f).apply { rightMargin = px(6) } }
        val bL2 = smallBtn("Style Line 2 (Subtitle)", if (editingLine2) "#C93D27" else "#22FFFFFF") {
            editingLine2 = true; rebuildTabContent()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, px(32), 1f) }
        lineRow.addView(bL1); lineRow.addView(bL2)
        contentCol.addView(lineRow)

        // Color swatches + Hex picker
        val curCol = if (editingLine2) look.text2Color else look.text1Color
        contentCol.addView(sectionLabel("Text Color ($curCol)", 2))
        contentCol.addView(buildColorSwatchRow(curCol, allowHexInput = true) { hex ->
            mutateLook {
                if (editingLine2) it.text2Color = hex else it.text1Color = hex
            }
        })

        // 8 Live-Font chips
        val curFont = if (editingLine2) look.text2Font else look.text1Font
        contentCol.addView(sectionLabel("Font Style (8 Studio Fonts)", 4))
        val fontScroll = HorizontalScrollView(ctx).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(8) }
        }
        val fontRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        for (fi in SpinPresetCatalog.fonts) {
            val active = curFont == fi.key
            val b = Button(ctx).apply {
                text = fi.label
                textSize = 13f
                isAllCaps = false
                typeface = SpinPresetCatalog.typeface(ctx, fi.key)
                setTextColor(Color.WHITE)
                background = pillBg(if (active) "#C93D27" else "#E62A2635", 10, if (active) "#88FFD27D" else "#44FFFFFF", 1)
                setPadding(px(12), 0, px(12), 0)
                minWidth = 0; minimumWidth = 0
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(36)).apply { rightMargin = px(6) }
                setOnClickListener {
                    mutateLook {
                        if (editingLine2) it.text2Font = fi.key else it.text1Font = fi.key
                    }
                }
            }
            fontRow.addView(b)
        }
        fontScroll.addView(fontRow)
        contentCol.addView(fontScroll)

        // Placement + Size + Timing
        val ctrlRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(6) }
        }
        val pos = look.currentTextPlacement
        val placements = listOf("top" to "⬆ Top", "middle" to "↕ Mid", "bottom" to "⬇ Bot")
        for ((pid, lbl) in placements) {
            val b = smallBtn(lbl, if (pos == pid) "#C93D27" else "#22FFFFFF") {
                mutateLook { it.applyQuickTextPlacement(pid) }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(0, px(34), 1f).apply { rightMargin = px(5) }
            }
            ctrlRow.addView(b)
        }
        val minusBtn = smallBtn("A−", "#26FFFFFF") {
            mutateLook {
                if (editingLine2) it.text2Size = max(14, it.text2Size - 4)
                else it.text1Size = max(18, it.text1Size - 6)
            }
        }.apply { layoutParams = LinearLayout.LayoutParams(px(46), px(34)).apply { rightMargin = px(4) } }
        val plusBtn = smallBtn("A+", "#26FFFFFF") {
            mutateLook {
                if (editingLine2) it.text2Size = min(96, it.text2Size + 4)
                else it.text1Size = min(120, it.text1Size + 6)
            }
        }.apply { layoutParams = LinearLayout.LayoutParams(px(46), px(34)) }
        ctrlRow.addView(minusBtn); ctrlRow.addView(plusBtn)
        contentCol.addView(ctrlRow)

        val timeRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val bAlways = smallBtn("Always Visible", if (look.textTiming != "fade") "#C93D27" else "#22FFFFFF") {
            mutateLook { it.textTiming = "always" }
        }.apply { layoutParams = LinearLayout.LayoutParams(0, px(34), 1f).apply { rightMargin = px(6) } }
        val bFade = smallBtn("Fade In / Out", if (look.textTiming == "fade") "#C93D27" else "#22FFFFFF") {
            mutateLook { it.textTiming = "fade" }
        }.apply { layoutParams = LinearLayout.LayoutParams(0, px(34), 1f) }
        timeRow.addView(bAlways); timeRow.addView(bFade)
        contentCol.addView(timeRow)
    }

    // MARK: - Tab 5: Music & Audio

    private fun buildMusicTab() {
        contentCol.addView(sectionLabel("Audio Mode", 2))
        val modeRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(10) }
        }
        val modes = listOf("music" to "🎵 Music Track", "original" to "🎤 Original Mic", "none" to "🔇 Mute")
        modes.forEachIndexed { idx, (id, lbl) ->
            val b = smallBtn(lbl, if (look.audio == id) "#C93D27" else "#22FFFFFF") {
                mutateLook { it.audio = id }
            }.apply {
                layoutParams = LinearLayout.LayoutParams(0, px(36), 1f).apply { if (idx < 2) rightMargin = px(6) }
            }
            modeRow.addView(b)
        }
        contentCol.addView(modeRow)

        val trackCard = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = pillBg("#EB24212D", 12, "#3DFFFFFF")
            setPadding(px(12), px(10), px(10), px(10))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(10) }
        }
        val trackTv = TextView(ctx).apply {
            text = callbacks.activeMusicLabel()
            textSize = 12.5f
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val playBtn = smallBtn(if (isPreviewPlaying) "■ Stop" else "▶ Preview", "#2EA66B") {
            toggleMusicPreview()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(32))
        }
        musicPlayBtn = playBtn
        trackCard.addView(trackTv)
        trackCard.addView(playBtn)
        contentCol.addView(trackCard)

        val volTv = TextView(ctx).apply {
            text = "Music Volume: ${look.volume}%"
            textSize = 12f; setTextColor(Color.parseColor("#B8B4C2"))
        }
        val volSeek = SeekBar(ctx).apply {
            max = 100
            progress = look.volume.coerceIn(0, 100)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, p: Int, fromUser: Boolean) {
                    if (!fromUser) return
                    volTv.text = "Music Volume: $p%"
                    mutateLook(rebuild = false) { it.volume = p }
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {}
            })
        }
        contentCol.addView(volTv)
        contentCol.addView(volSeek)

        val pickRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(10) }
        }
        val chooseBtn = smallBtn("🎵 Choose Music (.mp3 / .m4a)", "#1F8E4D") {
            stopMusicPreview()
            callbacks.onRequestPickMusic()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, px(40), 2.2f).apply { rightMargin = px(6) } }
        val clrBtn = smallBtn("Clear", "#28FFFFFF") {
            stopMusicPreview()
            callbacks.onRequestClearMusic()
        }.apply { layoutParams = LinearLayout.LayoutParams(0, px(40), 1f) }
        pickRow.addView(chooseBtn); pickRow.addView(clrBtn)
        contentCol.addView(pickRow)

        contentCol.addView(sectionLabel("🎬 Intro & Outro", 16))
        contentCol.addView(endClipCard(true))
        contentCol.addView(endClipCard(false))
        contentCol.addView(TextView(ctx).apply {
            text = "A video of 2 to 5 seconds, played before and after every spin. Longer ones use the first 5 seconds. " +
                "Not used in Laptop Desk mode, where the laptop adds its own."
            textSize = 11.5f
            setTextColor(Color.parseColor("#B8B4C2"))
        })
    }

    private fun endClipCard(intro: Boolean): LinearLayout {
        val card = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            background = pillBg("#EB24212D", 12, "#3DFFFFFF")
            setPadding(px(12), px(10), px(10), px(10))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = px(8) }
        }
        card.addView(TextView(ctx).apply {
            text = callbacks.endClipLabel(intro)
            textSize = 12.5f
            setTextColor(Color.WHITE)
        })
        val row = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(8) }
        }
        val choose = smallBtn(if (intro) "Choose intro video" else "Choose outro video", "#1F8E4D") {
            stopMusicPreview()
            callbacks.onRequestPickEndClip(intro)
        }.apply { layoutParams = LinearLayout.LayoutParams(0, px(40), 2.2f).apply { rightMargin = px(6) } }
        val remove = smallBtn("Remove", "#28FFFFFF") {
            callbacks.onRequestClearEndClip(intro)
        }.apply { layoutParams = LinearLayout.LayoutParams(0, px(40), 1f) }
        row.addView(choose); row.addView(remove)
        card.addView(row)
        return card
    }

    // MARK: - Sub-Widgets & Dialogs

    private fun buildColorSwatchRow(selectedHex: String, allowHexInput: Boolean = false, onPick: (String) -> Unit): HorizontalScrollView {
        val scroll = HorizontalScrollView(ctx).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                topMargin = px(4); bottomMargin = px(6)
            }
        }
        val row = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val normSel = selectedHex.uppercase(Locale.US)
        for (hex in SpinPresetCatalog.accentSwatches) {
            val active = hex.uppercase(Locale.US) == normSel
            val sw = View(ctx).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(SpinPresetCatalog.parseColor(hex))
                    setStroke(px(if (active) 3 else 1), if (active) Color.WHITE else Color.parseColor("#55FFFFFF"))
                }
                layoutParams = LinearLayout.LayoutParams(px(30), px(30)).apply { rightMargin = px(8) }
                setOnClickListener { onPick(hex) }
            }
            row.addView(sw)
        }
        if (allowHexInput) {
            val customBtn = smallBtn("# Own", "#26FFFFFF") {
                val input = EditText(ctx).apply {
                    hint = "#FFD700"
                    setText(selectedHex)
                    isSingleLine = true
                }
                AlertDialog.Builder(ctx)
                    .setTitle("Custom Hex Color")
                    .setView(input)
                    .setPositiveButton("Apply") { _, _ ->
                        val raw = (input.text?.toString() ?: "").trim()
                        val formatted = if (raw.startsWith("#")) raw else "#$raw"
                        if (Regex("^#[0-9A-Fa-f]{6}$").matches(formatted)) {
                            onPick(formatted.uppercase(Locale.US))
                        }
                    }
                    .setNegativeButton("Cancel", null)
                    .show()
            }.apply {
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(30))
            }
            row.addView(customBtn)
        }
        scroll.addView(row)
        return scroll
    }

    private fun showFxPickerDialog() {
        val items = mutableListOf(SpinFxItem("none", "No Effect (Off)", "Off", "none", "", "normal", 0.0))
        items.addAll(SpinPresetCatalog.fxList.filter { it.id != "none" })
        val labels = items.map { fx ->
            val tag = if (fx.id == "none") "" else if (fx.engine == "loop") " · Optical" else " · Particle"
            "${fx.name}$tag"
        }.toTypedArray()
        val curNorm = SpinPresetCatalog.normalizeFxId(look.fx)
        val curIdx = max(0, items.indexOfFirst { it.id == curNorm })

        AlertDialog.Builder(ctx)
            .setTitle("Choose Animated Effect (40 FX)")
            .setSingleChoiceItems(labels, curIdx) { dlg, which ->
                val chosen = items[which]
                mutateLook {
                    it.fx = chosen.id
                    if (chosen.id == "none") {
                        it.fxOpacity = 0
                    } else if (it.fxOpacity < 25) {
                        it.fxOpacity = 85
                    }
                }
                dlg.dismiss()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun promptSavePresetName() {
        val input = EditText(ctx).apply {
            hint = "e.g. Anna & Mark Wedding"
            setText(look.templateName.takeIf { it.isNotEmpty() } ?: "")
            isSingleLine = true
        }
        AlertDialog.Builder(ctx)
            .setTitle("Save 360 Template")
            .setMessage("Saves this motion, frame, FX, font, color & music to My Presets and syncs to your cloud account.")
            .setView(input)
            .setPositiveButton("Save & Sync") { _, _ ->
                val name = (input.text?.toString() ?: "").trim()
                if (name.isNotEmpty()) callbacks.onRequestSavePreset(name)
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun toggleMusicPreview() {
        if (isPreviewPlaying) {
            stopMusicPreview()
            return
        }
        val f = callbacks.resolveActiveMusicFile()
        if (f == null || !f.isFile) {
            callbacks.onRequestPickMusic()
            return
        }
        try {
            stopMusicPreview()
            val mp = MediaPlayer()
            mp.setDataSource(f.absolutePath)
            val vol = (look.volume.coerceIn(0, 100) / 100f)
            mp.setVolume(vol, vol)
            mp.setOnCompletionListener {
                stopMusicPreview()
            }
            mp.prepare()
            mp.start()
            mediaPlayer = mp
            isPreviewPlaying = true
            musicPlayBtn?.text = "■ Stop"
        } catch (_: Exception) {
            stopMusicPreview()
        }
    }

    private fun scheduleDebouncedTextCommit() {
        textDebounceRunnable?.let { mainHandler.removeCallbacks(it) }
        val r = Runnable {
            val next = look.copy(updatedAt = System.currentTimeMillis(), source = "android")
            look = next
            callbacks.onLookChanged(next.copy())
        }
        textDebounceRunnable = r
        mainHandler.postDelayed(r, 140L)
    }

    fun stopMusicPreview() {
        try {
            mediaPlayer?.stop()
        } catch (_: Exception) { }
        try {
            mediaPlayer?.release()
        } catch (_: Exception) { }
        mediaPlayer = null
        isPreviewPlaying = false
        musicPlayBtn?.text = "▶ Preview"
    }
}
