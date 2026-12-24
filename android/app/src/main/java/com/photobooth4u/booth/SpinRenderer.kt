package com.photobooth4u.booth

import android.content.Context
import android.graphics.Bitmap
import android.graphics.SurfaceTexture
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.GLUtils
import android.opengl.Matrix
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.view.Surface
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.UUID
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.roundToLong
import kotlin.math.sin

/**
 * Hardware-accelerated on-device 360 video composer using MediaExtractor + OpenGL ES 2.0 +
 * MediaCodec + MediaMuxer with full Laptop 360 Studio parity:
 * - All 8 motion modes (`classic`, `super`, `ramp`, `fsf`, `fastslow`, `roller`, `boomerang`, `plain`)
 *   plus arbitrary custom `rates[]` / reverse
 * - Dynamic Zoom & Beat Flash accents
 * - 9:16 / 1:1 / 16:9 aspect ratios and 1080p / 720p / 540p quality tiers
 * - All 6 GPU color grades (`none`, `glam_bw`, `teal_orange`, `golden_hour`, `vibrant`, `vintage`)
 * - All 4 designer frames + custom PNG + full styled/colored multi-line text with fade timing
 * - Hybrid 40-FX engine: Layer A zero-allocation half-res procedural particle buffer (20 FX) +
 *   Layer B hardware-decoded H.264 screen-blend optical loops from `assets/spin-fx/` (20 FX)
 * - Background music / original audio / mute with volume gain and smooth fade-in/fade-out
 * - The operator's own intro and outro clips, played before and after the spin
 */
object SpinRenderer {

    enum class MotionPreset(val id: String, val label: String, val shortLabel: String) {
        SLOW_MO("classic", "Slow-Mo (0.5×)", "Slow-Mo"),
        SUPER_SLOW("super", "Super Slow (0.25×)", "Super Slow"),
        SPEED_RAMP("ramp", "Speed Ramp", "Speed Ramp"),
        FAST_SLOW_FAST("fsf", "Fast-Slow-Fast", "Fast-Slow-Fast"),
        FAST_THEN_SLOW("fastslow", "Fast → Slow", "Fast → Slow"),
        SLOW_MO_ROLLER("roller", "Slow-Mo Roller", "Slow-Mo Roller"),
        BOOMERANG("boomerang", "Boomerang", "Boomerang"),
        ORIGINAL("plain", "Original (1×)", "Original");

        companion object {
            fun fromId(id: String?): MotionPreset {
                val norm = SpinStudioLook.normalizeMotionId(id)
                return values().firstOrNull { it.id == norm } ?: SLOW_MO
            }
        }
    }

    enum class OutputAspect(val id: String, val label: String, val width: Int, val height: Int) {
        PORTRAIT_9X16("portrait", "9:16 Portrait", 1080, 1920),
        SQUARE_1X1("square", "1:1 Square", 1080, 1080),
        LANDSCAPE_16X9("landscape", "16:9 Landscape", 1920, 1080);

        fun dimensions(quality: Int): Pair<Int, Int> {
            val shortTarget = when (quality) {
                540 -> 540
                720 -> 720
                else -> 1080
            }
            val scale = shortTarget.toDouble() / min(width, height).toDouble()
            val w = max(2, ((width * scale).roundToInt() / 2) * 2)
            val h = max(2, ((height * scale).roundToInt() / 2) * 2)
            return Pair(w, h)
        }

        companion object {
            fun fromId(id: String?): OutputAspect = values().firstOrNull { it.id == id } ?: PORTRAIT_9X16
        }
    }

    enum class ColorLook(val id: String, val label: String) {
        NATURAL("none", "Natural"),
        GLAM_BW("glam_bw", "Glam B&W"),
        TEAL_ORANGE("teal_orange", "Teal & Orange"),
        WARM_GLOW("golden_hour", "Golden Hour"),
        VIBRANT("vibrant", "Vibrant Pop"),
        VINTAGE("vintage", "Vintage Film");

        companion object {
            fun fromId(id: String?): ColorLook {
                val norm = SpinStudioLook.normalizeLutId(id)
                return values().firstOrNull { it.id == norm } ?: NATURAL
            }
        }
    }

    data class Options(
        val look: SpinStudioLook = SpinStudioLook(),
        val customOverlayBitmap: Bitmap? = null,
        val customOverlayKey: String = "",
        val musicFile: File? = null,
        /** The operator's GoPro Rotate setting (90 / 180 / 270, clockwise), used in place of the direction saved in the clip; 0 = go by the clip. */
        val rotateOverrideDeg: Int = 0,
        val trimStartSec: Double = 0.25,
        /** Recorded with a fixed time button: the video is as long as the recording, whatever length the look has (Auto stays Auto). */
        val fixedTime: Boolean = false,
        /** A 45 s video is recorded for 45 s; the activity stops every other recording at 30 s or earlier. */
        val maxSourceSec: Double = 46.0,
        /** Videos played before and after the spin, on their own. null (or a file that cannot be read) = none. */
        val introFile: File? = null,
        val outroFile: File? = null
    )

    private const val OUT_FPS = 30
    private const val FRAME_US = 1_000_000L / OUT_FPS
    private const val CODEC_TIMEOUT_US = 10_000L
    private const val MAX_IDLE_SPINS = 400
    /** Slowest speed the normal and fast parts are eased to when a video has to get longer. Still looks like normal speed. */
    private const val NORMAL_FLOOR = 0.75
    /** Part of the finished video that is slow motion: enough to be seen, and shorter than the normal or fast part before and after it. */
    private const val SLOW_SHARE = 0.30
    /** The same for Fast → Slow, where only one fast part has to be longer. */
    private const val SLOW_SHARE_END = 0.40
    /** Boomerang plays at most this much of the recording. */
    private const val BOOMERANG_SRC_SEC = 10.0
    /** Original speed cannot be eased by a few percent when a camera starts late, so it records this much more. */
    private const val PLAIN_MARGIN_SEC = 0.3
    /** Custom speeds that are all slow cannot be eased either, and the first 0.25 s of a recording is skipped. */
    private const val CUSTOM_MARGIN_SEC = 0.65
    const val END_CLIP_MAX_SEC = 5.0
    private const val END_CLIP_MIN_SEC = 0.5
    private val mainHandler = Handler(Looper.getMainLooper())

    fun render(
        ctx: Context,
        sourceFile: File,
        options: Options,
        onProgress: ((Float) -> Unit)? = null,
        onDone: (Result<File>) -> Unit
    ) {
        val appCtx = ctx.applicationContext
        Thread({
            // Keep render at background priority so live Camera2 preview & UI touches never lag or freeze
            try { android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND) } catch (_: Throwable) { }
            var lastUiProgressMs = 0L
            val throttledProgress: (Float) -> Unit = { p ->
                if (onProgress != null) {
                    val now = System.currentTimeMillis()
                    if (p >= 0.99f || now - lastUiProgressMs >= 120L) {
                        lastUiProgressMs = now
                        mainHandler.post { onProgress(p) }
                    }
                }
            }
            try {
                val out = renderSync(appCtx, sourceFile, options, throttledProgress)
                mainHandler.post {
                    onProgress?.invoke(1.0f)
                    onDone(Result.success(out))
                }
            } catch (t: Throwable) {
                mainHandler.post { onDone(Result.failure(t)) }
            }
        }, "pb-spin-render").apply { isDaemon = true }.start()
    }

    /**
     * Clockwise turn for a clip: what the clip says, unless the operator set one with the GoPro Rotate button. It replaces the clip's own
     * value and is never added to it: a GoPro stood on its side (Orientation = Auto) already saves 90 or 270 in the clip, while its live
     * picture stays lying down, so adding the operator's 90 would turn the finished video upside down.
     * A clip stored as a tall picture is already upright, so a quarter turn is not applied to it.
     */
    fun resolveClipRotation(clipDeg: Int, overrideDeg: Int, codedW: Int, codedH: Int): Int {
        val o = ((overrideDeg % 360) + 360) % 360
        if (o == 0) return clipDeg
        if (codedH > codedW && o != 180) return clipDeg
        return o
    }

    // MARK: - Intro / Outro Clips

    /** An intro or outro. Only its first [END_CLIP_MAX_SEC] seconds are used. */
    private class EndClip(val file: File, val rawW: Int, val rawH: Int, val rotationDeg: Int, val frames: Int) {
        companion object {
            /** null = no file, no picture in it, or too short. */
            fun open(file: File): EndClip? {
                if (!file.isFile || file.length() <= 0L) return null
                val mmr = MediaMetadataRetriever()
                val ex = MediaExtractor()
                return try {
                    mmr.setDataSource(file.absolutePath)
                    ex.setDataSource(file.absolutePath)
                    if (selectVideoTrack(ex) < 0) return null
                    val w = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                    val h = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                    val rot = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
                    val sec = (mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L) / 1000.0
                    if (w <= 0 || h <= 0 || sec < END_CLIP_MIN_SEC) return null
                    EndClip(file, w, h, rot, (min(sec, END_CLIP_MAX_SEC) * OUT_FPS).roundToInt())
                } catch (_: Throwable) {
                    null
                } finally {
                    try { mmr.release() } catch (_: Exception) { }
                    try { ex.release() } catch (_: Exception) { }
                }
            }
        }
    }

    /** True when the picked file can be used as an intro or outro. */
    fun isUsableEndClip(file: File): Boolean = EndClip.open(file) != null

    /** Plays one intro / outro into the open encoder, its first picture at output frame [startFrame]. */
    private fun drawEndClip(clip: EndClip, startFrame: Int, gl: SpinGlPipeline, drain: () -> Unit) {
        val extractor = MediaExtractor()
        var decoder: MediaCodec? = null
        try {
            extractor.setDataSource(clip.file.absolutePath)
            val track = selectVideoTrack(extractor)
            if (track < 0) throw IllegalStateException("No picture in the intro / outro clip.")
            extractor.selectTrack(track)
            val fmt = extractor.getTrackFormat(track)
            if (fmt.containsKey(MediaFormat.KEY_ROTATION)) fmt.setInteger(MediaFormat.KEY_ROTATION, 0)
            val dec = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME) ?: MediaFormat.MIMETYPE_VIDEO_AVC)
            decoder = dec
            dec.configure(fmt, gl.newClipSurface(), null, 0)
            dec.start()
            val info = MediaCodec.BufferInfo()
            var firstPts = Long.MIN_VALUE
            var done = 0
            var extDone = false
            var decDone = false
            var idle = 0
            fun emit() {
                gl.drawClipToEncoder(clip.rawW, clip.rawH, clip.rotationDeg, (startFrame + done) * FRAME_US * 1000L)
                done++
                drain()
            }
            while (done < clip.frames) {
                var progressed = false
                if (!extDone) {
                    val ii = dec.dequeueInputBuffer(CODEC_TIMEOUT_US)
                    if (ii >= 0) {
                        progressed = true
                        val ib = dec.getInputBuffer(ii)!!
                        val sz = extractor.readSampleData(ib, 0)
                        if (sz < 0) {
                            dec.queueInputBuffer(ii, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            extDone = true
                        } else {
                            dec.queueInputBuffer(ii, 0, sz, extractor.sampleTime, 0)
                            extractor.advance()
                        }
                    }
                }
                if (!decDone) {
                    val oi = dec.dequeueOutputBuffer(info, CODEC_TIMEOUT_US)
                    if (oi >= 0) {
                        progressed = true
                        val eos = (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                        val show = info.size > 0
                        val pts = info.presentationTimeUs
                        dec.releaseOutputBuffer(oi, show)
                        if (show) {
                            gl.awaitClipFrame()
                            if (firstPts == Long.MIN_VALUE) firstPts = pts
                            while (done < clip.frames && done * FRAME_US <= pts - firstPts + 16_000L) emit()
                        }
                        if (eos) decDone = true
                    }
                } else {
                    if (firstPts == Long.MIN_VALUE) break
                    while (done < clip.frames) emit()      // the pictures ran out a little early: the last one stays
                }
                if (progressed) idle = 0 else if (++idle > MAX_IDLE_SPINS) break
            }
            if (done < clip.frames) throw IllegalStateException("Could not read the intro / outro clip.")
        } finally {
            try { decoder?.stop() } catch (_: Exception) { }
            try { decoder?.release() } catch (_: Exception) { }
            try { extractor.release() } catch (_: Exception) { }
        }
    }

    private fun renderSync(
        ctx: Context,
        sourceFile: File,
        options: Options,
        onProgress: (Float) -> Unit
    ): File {
        onProgress(0.05f)
        if (!sourceFile.exists() || sourceFile.length() <= 0L) {
            throw IllegalStateException("Recorded video is empty.")
        }

        // Probe source geometry, duration & orientation
        var srcWidth = 0
        var srcHeight = 0
        var rotationDeg = 0
        var totalDurSec = 0.0
        val mmr = MediaMetadataRetriever()
        try {
            mmr.setDataSource(sourceFile.absolutePath)
            srcWidth = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            srcHeight = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            rotationDeg = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            val durMs = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            totalDurSec = durMs / 1000.0
        } finally {
            try { mmr.release() } catch (_: Exception) { }
        }

        if (srcWidth <= 0 || srcHeight <= 0 || totalDurSec <= 0.15) {
            throw IllegalStateException("Could not read captured video dimensions.")
        }
        rotationDeg = resolveClipRotation(rotationDeg, options.rotateOverrideDeg, srcWidth, srcHeight)

        val studioLook = if (options.fixedTime) lookForFixedTime(options.look, totalDurSec) else options.look
        val motion = MotionPreset.fromId(studioLook.preset)
        val isCustomPreset = studioLook.preset.equals("custom", ignoreCase = true)
        val aspect = OutputAspect.fromId(studioLook.orient)
        val colorLook = ColorLook.fromId(studioLook.lut)
        val wantsReverse = motion == MotionPreset.BOOMERANG || motion == MotionPreset.SLOW_MO_ROLLER || (isCustomPreset && studioLook.reverse)

        val targetSec = if (studioLook.targetDuration > 0) studioLook.targetDuration.coerceIn(1, 60).toDouble() else 0.0
        val fullTrim = if (totalDurSec > options.trimStartSec + 0.6) options.trimStartSec else 0.0
        // Original speed needs every second of the chosen length: skip less at the start when the recording has none to spare
        val trimStart = if (motion == MotionPreset.ORIGINAL && !isCustomPreset && targetSec > 0.0) min(fullTrim, max(0.0, totalDurSec - targetSec)) else fullTrim
        // Always edit 100% of the full raw recording (up to 10s full-spin chunked reverse for Boomerang).
        // Original speed cannot be fitted to a chosen length, so what is over that length is left out at the end.
        val usableLimit = when {
            motion == MotionPreset.BOOMERANG -> min(options.maxSourceSec, BOOMERANG_SRC_SEC)
            motion == MotionPreset.ORIGINAL && !isCustomPreset && targetSec > 0.0 -> min(options.maxSourceSec, targetSec)
            else -> options.maxSourceSec
        }
        val usableDur = max(0.35, min(usableLimit, totalDurSec - trimStart))
        val trimEnd = trimStart + usableDur

        // Auto-cap reverse modes AND long 30–45s exports to <=720p so encode stays ~2.2x faster, cooler, and under ~22 MB for quick QR sharing
        val isLongExport = targetSec >= 30.0 || usableDur >= 14.0
        val effectiveQuality = if ((wantsReverse || isLongExport) && studioLook.quality > 720) 720 else studioLook.quality
        var (outW, outH) = aspect.dimensions(effectiveQuality)

        val plan = buildMotionPlan(studioLook, motion, usableDur)
        val slowest = plan.segments.minByOrNull { (it.srcEndSec - it.srcStartSec) / it.outDurSec }
        SpinDiag.log(String.format(java.util.Locale.US, "Video: %.1f s from a %.1f s recording, chosen length %s, style %s, slowest part %.1f s at %.2fx, %dp%s",
            plan.totalOutSec, totalDurSec, if (targetSec > 0.0) "${targetSec.toInt()} s" else "Auto", studioLook.preset,
            slowest?.outDurSec ?: 0.0, slowest?.let { (it.srcEndSec - it.srcStartSec) / it.outDurSec } ?: 1.0, effectiveQuality,
            if (options.introFile != null || options.outroFile != null) ", intro / outro come on top" else ""))
        val videoTemp = File(ctx.cacheDir, "pb4u-spin-v-${UUID.randomUUID()}.mp4")
        val finalOut = File(ctx.cacheDir, "pb4u-spin-${UUID.randomUUID()}.mp4")
        try {
            var intro = options.introFile?.let { EndClip.open(it) }
            var outro = options.outroFile?.let { EndClip.open(it) }
            var spinFrames = 0
            fun runEncode(w: Int, h: Int, quality: Int) {
                videoTemp.delete()
                val frameBmp = SpinFrameRenderer.renderFrameBitmap(w, h, studioLook, options.customOverlayBitmap, options.customOverlayKey)
                val textBmp = SpinFrameRenderer.renderTextBitmap(ctx, w, h, studioLook)
                spinFrames = if (plan.includeReverse) {
                    encodeWithReverse(
                        ctx, sourceFile, videoTemp, w, h, quality, rotationDeg,
                        colorLook, studioLook, plan, frameBmp, textBmp, trimStart, usableDur, intro, outro, onProgress
                    )
                } else {
                    encodeForward(
                        ctx, sourceFile, videoTemp, w, h, quality, rotationDeg,
                        colorLook, studioLook, plan, frameBmp, textBmp, trimStart, trimEnd, intro, outro, onProgress
                    )
                }
            }
            fun encodeAtBestQuality() {
                val wanted = aspect.dimensions(effectiveQuality)
                outW = wanted.first
                outH = wanted.second
                try {
                    runEncode(outW, outH, effectiveQuality)
                } catch (_: MediaCodec.CodecException) {
                    // Fallback to 720p (or 540p if already 720p) for budget phones with strict codec caps
                    val fallbackQ = if (min(outW, outH) > 720) 720 else 540
                    val dims = aspect.dimensions(fallbackQ)
                    outW = dims.first
                    outH = dims.second
                    runEncode(outW, outH, fallbackQ)
                }
            }
            try {
                encodeAtBestQuality()
            } catch (e: Exception) {
                if (intro == null && outro == null) throw e
                // A clip this device cannot play must not cost the guest their video
                SpinDiag.log("Intro / outro left out: ${e.message}")
                intro = null
                outro = null
                encodeAtBestQuality()
            }

            val volGain = (studioLook.volume.coerceIn(0, 100) / 100f)
            val audioMode = studioLook.audio.lowercase()
            if (intro != null || outro != null) {
                // Clips keep their own sound. Music runs over the spin, and on over a clip that is silent.
                if (audioMode != "none") {
                    onProgress(0.88f)
                    val startUs = (trimStart * 1_000_000.0).toLong()
                    val music = options.musicFile?.takeIf { audioMode == "music" && it.exists() && it.length() > 0L }
                    val base = when {
                        volGain <= 0.01f -> null
                        music != null -> BaseSound(music, volGain, overClips = true, startOffsetUs = 0L, loop = true)
                        audioMode == "original" -> {
                            val plainOnce = motion == MotionPreset.ORIGINAL && !plan.includeReverse && plan.cycles == 1
                            if (plainOnce) BaseSound(sourceFile, volGain, overClips = false, startOffsetUs = startUs, loop = false)
                            else BaseSound(
                                sourceFile, volGain, overClips = false, startOffsetUs = startUs, loop = true,
                                loopStartUs = startUs, segmentEndUs = (trimEnd * 1_000_000.0).toLong(), dipAtRepeats = true
                            )
                        }
                        else -> null
                    }
                    val ok = attachTimelineAudio(videoTemp, finalOut, intro, outro, spinFrames, base)
                    if (ok && finalOut.exists() && finalOut.length() > 1024L) {
                        videoTemp.delete()
                        onProgress(1.0f)
                        return finalOut
                    }
                }
            } else if (audioMode == "music" && options.musicFile != null && options.musicFile.exists() && options.musicFile.length() > 0L && volGain > 0.01f) {
                onProgress(0.88f)
                val okMusic = attachAudio(videoTemp, options.musicFile, finalOut, startOffsetUs = 0L, loop = true, volumeGain = volGain)
                if (okMusic && finalOut.exists() && finalOut.length() > 1024L) {
                    videoTemp.delete()
                    onProgress(1.0f)
                    return finalOut
                }
            } else if (audioMode == "original" && volGain > 0.01f) {
                onProgress(0.88f)
                // The camera's own sound is never slowed or sped up with the video (like other 360 apps): on slowed,
                // fast or reversed looks it plays at real speed and repeats the kept part until the video ends.
                val plainOnce = motion == MotionPreset.ORIGINAL && !plan.includeReverse && plan.cycles == 1
                val startUs = (trimStart * 1_000_000.0).toLong()
                val okOrig = if (plainOnce) {
                    attachAudio(videoTemp, sourceFile, finalOut, startOffsetUs = startUs, loop = false, volumeGain = volGain)
                } else {
                    attachAudio(
                        videoTemp, sourceFile, finalOut, startOffsetUs = startUs, loop = true, volumeGain = volGain,
                        loopStartUs = startUs, segmentEndUs = (trimEnd * 1_000_000.0).toLong(), dipAtRepeats = true
                    )
                }
                if (okOrig && finalOut.exists() && finalOut.length() > 1024L) {
                    videoTemp.delete()
                    onProgress(1.0f)
                    return finalOut
                }
            }
            videoTemp.copyTo(finalOut, overwrite = true)
            videoTemp.delete()
            onProgress(1.0f)
            return finalOut
        } catch (t: Throwable) {
            try { videoTemp.delete() } catch (_: Exception) { }
            try { finalOut.delete() } catch (_: Exception) { }
            throw t
        }
    }

    // MARK: - Speed Mapping, Dynamic Zoom & Beat Flash

    private data class OutSegment(
        var outDurSec: Double,
        val srcStartSec: Double,
        val srcEndSec: Double,
        val rate: Double,
        val isHeroSlow: Boolean
    )

    private data class MotionPlan(
        val segments: List<OutSegment>,
        val totalFwdOutSec: Double,
        val revSrcStartOffsetSec: Double,
        val revSrcDurSec: Double,
        val revPassOutSec: Double,
        val cycles: Int,
        val totalOutSec: Double,
        val includeReverse: Boolean,
        val flashTimes: List<Double>,
        val zoomWindows: List<Pair<Double, Double>>
    )

    private fun buildMotionPlan(look: SpinStudioLook, motion: MotionPreset, usableDur: Double): MotionPlan {
        // Single continuous pass across 100% of the raw clip (ZERO cut-off; only a 30-45 s Boomerang goes forward and back twice)
        val segs = mutableListOf<OutSegment>()
        val isCustomPreset = look.preset.equals("custom", ignoreCase = true)
        val includeReverse = motion == MotionPreset.BOOMERANG || motion == MotionPreset.SLOW_MO_ROLLER || (isCustomPreset && look.reverse)
        // A chosen length is the length of the video, without intro and outro. 0 = Auto.
        val targetSec = if (look.targetDuration > 0) look.targetDuration.coerceIn(1, 60).toDouble() else 0.0

        if (isCustomPreset && look.rates.isNotEmpty()) {
            val clean = look.rates.filter { it in 0.20..4.0 }
            if (clean.isEmpty()) {
                segs.add(OutSegment(usableDur * 2.0, 0.0, usableDur, 0.5, true))
            } else {
                val slice = usableDur / clean.size.toDouble()
                clean.forEachIndexed { idx, r ->
                    val s0 = idx * slice
                    val s1 = if (idx == clean.lastIndex) usableDur else (idx + 1) * slice
                    segs.add(OutSegment(max(0.15, (s1 - s0) / r), s0, s1, r, r < 0.9))
                }
            }
        } else {
            // One slow highlight, [share] of the finished video, always at its real [slowRate]. A chosen length is reached with the
            // normal and fast parts only: until 1.0.19 the slow part was sped up with them, so an 8 s Slow-Mo had 1.5 s at 0.56x
            // and a long recording in a shorter video had none left. Very short clips are slowed whole.
            fun highlight(edgeRate: Double, slowRate: Double, share: Double = SLOW_SHARE, withTail: Boolean = true) {
                if (usableDur < 1.4) {
                    segs.add(OutSegment(usableDur / 0.50, 0.0, usableDur, 0.5, true))
                    return
                }
                // Length of the video when its normal or fast parts play at [rate]
                fun lengthAt(rate: Double) = usableDur / (rate * (1.0 - share) + slowRate * share)
                val outSec = if (targetSec > 0.0) min(targetSec, lengthAt(NORMAL_FLOOR)) else lengthAt(edgeRate)
                val slowOut = outSec * share
                val slowSrc = slowOut * slowRate
                val edgeSrc = usableDur - slowSrc
                val edgeOut = outSec - slowOut
                val rate = edgeSrc / edgeOut
                val t1 = if (withTail) edgeSrc / 2.0 else edgeSrc
                val t2 = if (withTail) t1 + slowSrc else usableDur
                segs.add(OutSegment(if (withTail) edgeOut / 2.0 else edgeOut, 0.0, t1, rate, false))
                segs.add(OutSegment(slowOut, t1, t2, slowRate, true))
                if (withTail) segs.add(OutSegment(edgeOut / 2.0, t2, usableDur, rate, false))
            }
            when (motion) {
                MotionPreset.ORIGINAL -> segs.add(OutSegment(usableDur, 0.0, usableDur, 1.0, false))
                MotionPreset.SLOW_MO -> highlight(1.0, 0.5)
                MotionPreset.SUPER_SLOW -> highlight(1.0, 0.25)
                MotionPreset.SPEED_RAMP, MotionPreset.FAST_SLOW_FAST -> highlight(2.0, 0.5)
                MotionPreset.FAST_THEN_SLOW -> highlight(2.0, 0.5, SLOW_SHARE_END, withTail = false)
                MotionPreset.SLOW_MO_ROLLER -> {
                    // Uses 100% of the full raw clip forward + crisp reverse finale of the last <=4.5s
                    // (each slow part at most 10% of a chosen length, so a long recording leaves room for the rest)
                    val slow = if (targetSec > 0.0) min(0.05, targetSec * 0.05 / usableDur) else 0.05
                    val specs = listOf(
                        Triple(0.5 - slow, 1.25, false),
                        Triple(slow, 0.50, true),
                        Triple(0.5 - slow, 2.0, false),
                        Triple(slow, 0.50, true)
                    )
                    var off = 0.0
                    specs.forEachIndexed { idx, (frac, r, hero) ->
                        val s1 = if (idx == specs.lastIndex) usableDur else off + usableDur * frac
                        val d = max(0.12, s1 - off)
                        segs.add(OutSegment(max(0.15, d / r), off, s1, r, hero))
                        off = s1
                    }
                }
                MotionPreset.BOOMERANG -> segs.add(OutSegment(usableDur * 1.15, 0.0, usableDur, 0.87, true))
            }
        }

        // Reverse window: Boomerang reverses the FULL raw clip; Roller reverses a smooth finale (last <=4.5s)
        val revSrcDur = when {
            !includeReverse -> 0.0
            motion == MotionPreset.BOOMERANG -> usableDur
            else -> min(usableDur, 4.5)
        }
        val revSrcOffset = if (includeReverse) max(0.0, usableDur - revSrcDur) else 0.0
        var revPassOut = if (includeReverse) revSrcDur * 1.15 else 0.0

        var cycles = 1
        if (targetSec > 0.0 && motion == MotionPreset.BOOMERANG) {
            // Forward and back once for 15-25 s, twice for 30-45 s; three times at most, so a recording stopped at once is not repeated over and over.
            cycles = ceil(targetSec * NORMAL_FLOOR / (2.0 * usableDur) - 0.001).toInt().coerceIn(1, 3)
            segs[0].outDurSec = min(targetSec / (2.0 * cycles), usableDur / NORMAL_FLOOR)
            revPassOut = segs[0].outDurSec
        } else if (targetSec > 0.0 && (motion != MotionPreset.ORIGINAL || isCustomPreset)) {
            val cur = segs.sumOf { it.outDurSec } + revPassOut
            if (cur > targetSec) {
                // Shorter, with 100% of the raw clip kept (never crops!). The Roller's slow parts keep their real speed and the rest makes
                // up for it; custom speeds (and a clip too short for parts) are all shortened alike.
                val slowOut = if (motion == MotionPreset.SLOW_MO_ROLLER && !isCustomPreset) segs.filter { it.isHeroSlow }.sumOf { it.outDurSec } else 0.0
                val scale = (targetSec - slowOut) / (cur - slowOut)
                for (seg in segs) if (slowOut <= 0.0 || !seg.isHeroSlow) seg.outDurSec *= scale
                revPassOut *= scale
            } else {
                // Longer: only the normal and fast parts are eased towards normal speed, so the slow part stays as short as it was.
                fun room(srcDur: Double, outDur: Double) = max(0.0, srcDur / NORMAL_FLOOR - outDur)
                val easy = segs.filter { !it.isHeroSlow }
                val revRoom = if (includeReverse) room(revSrcDur, revPassOut) else 0.0
                val total = easy.sumOf { room(it.srcEndSec - it.srcStartSec, it.outDurSec) } + revRoom
                if (total > 0.0) {
                    val share = min(1.0, (targetSec - cur) / total)
                    for (seg in easy) seg.outDurSec += room(seg.srcEndSec - seg.srcStartSec, seg.outDurSec) * share
                    revPassOut += revRoom * share
                }
            }
        }

        val totalFwd = segs.sumOf { it.outDurSec }
        val cycleOut = totalFwd + revPassOut
        val totalOut = cycleOut * cycles

        // Beat flash timestamps & Dynamic Zoom window on the single continuous pass
        val flashes = mutableListOf<Double>()
        val zoomWindows = mutableListOf<Pair<Double, Double>>()
        var acc = 0.0
        var bestIdx = -1
        var lowestRate = 10.0
        for (i in segs.indices) {
            if (i > 0 && segs[i].isHeroSlow && !segs[i - 1].isHeroSlow) {
                flashes.add(acc)
            }
            if (segs[i].rate < lowestRate) {
                lowestRate = segs[i].rate
                bestIdx = i
            }
            acc += segs[i].outDurSec
        }
        if (includeReverse) flashes.add(totalFwd)
        if (cycles > 1) {
            val first = flashes.toList()
            for (c in 1 until cycles) for (f in first) flashes.add(c * cycleOut + f)
        }
        if (bestIdx >= 0 && lowestRate < 0.9) {
            var zStart = 0.0
            for (i in 0 until bestIdx) zStart += segs[i].outDurSec
            for (c in 0 until cycles) zoomWindows.add(Pair(c * cycleOut + zStart, c * cycleOut + zStart + segs[bestIdx].outDurSec))
        } else if (totalOut > 0.6) {
            zoomWindows.add(Pair(totalOut * 0.18, totalOut * 0.78))
        }
        if (flashes.isEmpty() && totalOut > 1.2) {
            flashes.add(totalOut * 0.28)
        }

        return MotionPlan(segs, totalFwd, revSrcOffset, revSrcDur, revPassOut, cycles, totalOut, includeReverse, flashes, zoomWindows)
    }

    /**
     * 8s button = 8 s of recording = an 8 s video. Stopped by hand after 5 s: a 5 s video. Custom speeds that are all slow
     * keep the operator's slow motion, so their video is longer than the recording.
     */
    fun lookForFixedTime(look: SpinStudioLook, recordedSec: Double): SpinStudioLook {
        if (look.targetDuration <= 0) return look
        val allSlow = look.preset.equals("custom", ignoreCase = true) && look.rates.isNotEmpty() && look.rates.all { it < 0.9 }
        return look.copy(targetDuration = if (allSlow) 0 else max(1, recordedSec.roundToInt()))
    }

    /**
     * Follow only (a fixed time button decides by itself). How long to record for the video length chosen in Studio: 20 s chosen = 20 s of turning = a 20 s video.
     * Boomerang turns for half of it and plays that forward and back. Custom speeds that make a video longer than its
     * recording need less, or the slow motion the operator set would be lost. 0 = no length chosen (Auto).
     */
    fun recordSecondsFor(look: SpinStudioLook): Double {
        if (look.targetDuration <= 0) return 0.0
        val target = look.targetDuration.coerceIn(1, 60).toDouble()
        val motion = MotionPreset.fromId(look.preset)
        if (look.preset.equals("custom", ignoreCase = true)) {
            val natural = buildMotionPlan(look.copy(targetDuration = 0), motion, target).totalOutSec
            return target / max(1.0, natural / target) + CUSTOM_MARGIN_SEC
        }
        return when (motion) {
            MotionPreset.BOOMERANG -> min(BOOMERANG_SRC_SEC, target / 2.0)
            MotionPreset.ORIGINAL -> target + PLAIN_MARGIN_SEC
            else -> target
        }
    }

    /** The shortest recording that still gives the chosen length (the arm stopped early). 0 = no length chosen (Auto). */
    fun shortestRecordSecondsFor(look: SpinStudioLook): Double {
        val best = recordSecondsFor(look)
        if (best <= 0.0) return 0.0
        val target = look.targetDuration.coerceIn(1, 60).toDouble()
        val motion = MotionPreset.fromId(look.preset)
        if (motion == MotionPreset.ORIGINAL && !look.preset.equals("custom", ignoreCase = true)) return best
        var sec = 2.0
        while (sec < best && buildMotionPlan(look, motion, sec - 0.25).totalOutSec < target - 0.05) sec += 0.25
        return min(sec, best)
    }

    private fun mapOutToRelSrcSec(outSec: Double, segs: List<OutSegment>): Double {
        var acc = 0.0
        for (s in segs) {
            if (outSec <= acc + s.outDurSec || s === segs.last()) {
                val frac = if (s.outDurSec > 0.0001) ((outSec - acc) / s.outDurSec).coerceIn(0.0, 1.0) else 0.0
                return s.srcStartSec + (s.srcEndSec - s.srcStartSec) * frac
            }
            acc += s.outDurSec
        }
        return segs.last().srcEndSec
    }

    private fun computeZoom(outSec: Double, plan: MotionPlan, enabled: Boolean): Float {
        if (!enabled) return 1.0f
        for (win in plan.zoomWindows) {
            if (outSec >= win.first && outSec <= win.second) {
                val u = ((outSec - win.first) / max(0.01, win.second - win.first)).coerceIn(0.0, 1.0)
                return (1.0 + 0.14 * sin(u * PI)).toFloat()
            }
        }
        return 1.0f
    }

    private fun computeFlash(outSec: Double, plan: MotionPlan, enabled: Boolean): Float {
        if (!enabled || plan.flashTimes.isEmpty()) return 0.0f
        var best = 0.0f
        for (ft in plan.flashTimes) {
            val dt = outSec - ft
            if (dt in 0.0..0.18) {
                val v = ((1.0 - dt / 0.18) * 0.62).toFloat()
                if (v > best) best = v
            }
        }
        return best
    }

    private fun computeTextAlpha(outSec: Double, totalOutSec: Double, timing: String): Float {
        if (timing != "fade" || totalOutSec <= 0.8) return 1.0f
        val fadeIn = min(0.45, totalOutSec * 0.18)
        val fadeOut = min(0.55, totalOutSec * 0.22)
        return when {
            outSec < fadeIn -> (outSec / max(0.01, fadeIn)).toFloat().coerceIn(0f, 1f)
            outSec > totalOutSec - fadeOut -> ((totalOutSec - outSec) / max(0.01, fadeOut)).toFloat().coerceIn(0f, 1f)
            else -> 1.0f
        }
    }

    // MARK: - Forward Retimed Render

    private fun encodeForward(
        ctx: Context,
        sourceFile: File,
        outFile: File,
        outW: Int,
        outH: Int,
        quality: Int,
        rotationDeg: Int,
        colorLook: ColorLook,
        studioLook: SpinStudioLook,
        plan: MotionPlan,
        frameBmp: Bitmap?,
        textBmp: Bitmap?,
        trimStart: Double,
        trimEnd: Double,
        intro: EndClip?,
        outro: EndClip?,
        onProgress: (Float) -> Unit
    ): Int {
        val introFrames = intro?.frames ?: 0
        var spinFrames = 0
        val perCycleFrames = max(2, (plan.totalFwdOutSec * OUT_FPS).roundToInt())
        val totalAllFrames = perCycleFrames * max(1, plan.cycles)

        val extractor = MediaExtractor()
        extractor.setDataSource(sourceFile.absolutePath)
        val trackIdx = selectVideoTrack(extractor)
        if (trackIdx < 0) {
            extractor.release()
            throw IllegalStateException("No video track found.")
        }
        extractor.selectTrack(trackIdx)
        val inFmt = extractor.getTrackFormat(trackIdx)
        val rawW = inFmt.getInteger(MediaFormat.KEY_WIDTH)
        val rawH = inFmt.getInteger(MediaFormat.KEY_HEIGHT)
        if (inFmt.containsKey(MediaFormat.KEY_ROTATION)) {
            inFmt.setInteger(MediaFormat.KEY_ROTATION, 0)
        }
        val mime = inFmt.getString(MediaFormat.KEY_MIME) ?: MediaFormat.MIMETYPE_VIDEO_AVC

        val fxNorm = SpinPresetCatalog.normalizeFxId(studioLook.fx)
        val useParticles = SpinFxEngine.isParticleFx(fxNorm) && studioLook.fxOpacity > 0
        val opticalAsset = if (!useParticles && studioLook.fxOpacity > 0) SpinFxEngine.opticalAssetPath(ctx, fxNorm) else null

        val particleBuf = if (useParticles) SpinFxEngine.ParticleBuffer(outW, outH) else null
        val encInfo = createVideoEncoder(outW, outH, quality, longExport = plan.totalOutSec >= 29.0)
        val encoder = encInfo.codec
        val encSurface = encInfo.inputSurface
        val gl = SpinGlPipeline(
            encSurface, outW, outH, rawW, rawH, rotationDeg,
            colorLook, frameBmp, textBmp,
            particleW = particleBuf?.width ?: 0,
            particleH = particleBuf?.height ?: 0,
            enableOpticalFx = opticalAsset != null
        )

        var opticalDec: OpticalLoopDecoder? = null
        if (opticalAsset != null) {
            opticalDec = OpticalLoopDecoder.create(ctx, opticalAsset, gl, outW, outH)
            if (opticalDec == null) {
                gl.disableOpticalFx()
            }
        }

        val muxer = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        var muxTrack = -1
        var muxStarted = false

        val startUs = (trimStart * 1_000_000.0).toLong()
        val endUs = (trimEnd * 1_000_000.0).toLong()

        val fxOpacityFrac = (studioLook.fxOpacity.coerceIn(0, 100) / 100f)
        val fxSpeedMult = (studioLook.fxSpeed.coerceIn(20, 300) / 100.0)

        try {
            val inInfo = MediaCodec.BufferInfo()
            val outInfo = MediaCodec.BufferInfo()
            var encDone = false
            var globalOutFrame = 0
            var anyFrameRendered = false

            fun drainEncoder(endOfStream: Boolean) {
                if (endOfStream) encoder.signalEndOfInputStream()
                var eosTries = 0
                while (true) {
                    val idx = encoder.dequeueOutputBuffer(outInfo, CODEC_TIMEOUT_US)
                    if (idx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                        if (!endOfStream || ++eosTries > 250) break
                    } else if (idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        if (!muxStarted) {
                            muxTrack = muxer.addTrack(encoder.outputFormat)
                            muxer.start()
                            muxStarted = true
                        }
                    } else if (idx >= 0) {
                        eosTries = 0
                        val buf = encoder.getOutputBuffer(idx)
                        if (buf != null && (outInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && outInfo.size > 0 && muxStarted) {
                            buf.position(outInfo.offset)
                            buf.limit(outInfo.offset + outInfo.size)
                            muxer.writeSampleData(muxTrack, buf, outInfo)
                        }
                        val eos = (outInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                        encoder.releaseOutputBuffer(idx, false)
                        if (eos) {
                            encDone = true
                            break
                        }
                    }
                }
            }

            fun emitFrame(frameIdx: Int) {
                val outSec = frameIdx.toDouble() / OUT_FPS.toDouble()
                if (particleBuf != null) {
                    val bmp = particleBuf.renderFrame(fxNorm, outSec, studioLook)
                    gl.uploadParticleBitmap(bmp)
                }
                opticalDec?.advanceTo(outSec * fxSpeedMult)
                val zoom = computeZoom(outSec, plan, studioLook.zoom)
                val flash = computeFlash(outSec, plan, studioLook.flash)
                val textAlpha = computeTextAlpha(outSec, plan.totalOutSec, studioLook.textTiming)
                gl.drawToEncoder((introFrames + frameIdx) * FRAME_US * 1000L, zoom, flash, textAlpha, if (opticalDec != null) fxOpacityFrac else 0f)
            }

            if (intro != null) drawEndClip(intro, 0, gl) { drainEncoder(false) }

            // Fresh decoder per cycle avoids vendor MediaCodec.flush() quirks after EOS while feeding one unbroken H.264 stream.
            for (cycle in 0 until max(1, plan.cycles)) {
                if (encDone) break
                extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
                val decoder = MediaCodec.createDecoderByType(mime)
                decoder.configure(inFmt, gl.decoderSurface, null, 0)
                decoder.start()
                var extractorAtEnd = false
                var extDone = false
                var decDone = false
                var cycleOutFrame = 0
                var hasRenderedFrame = false
                var lastDecodedPtsUs = startUs
                var prevDecodedPtsUs = Long.MIN_VALUE
                var idleSpins = 0

                fun nextTargetSrcUs(): Long {
                    val cycleSec = cycleOutFrame.toDouble() / OUT_FPS.toDouble()
                    return startUs + (mapOutToRelSrcSec(cycleSec, plan.segments) * 1_000_000.0).roundToLong()
                }

                try {
                    while (!encDone && (!decDone || cycleOutFrame < perCycleFrames) && cycleOutFrame < perCycleFrames) {
                        var madeProgress = false
                        if (!extDone) {
                            val inIdx = decoder.dequeueInputBuffer(CODEC_TIMEOUT_US)
                            if (inIdx >= 0) {
                                madeProgress = true
                                if (extractorAtEnd) {
                                    decoder.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                    extDone = true
                                } else {
                                    val ib = decoder.getInputBuffer(inIdx)!!
                                    val sz = extractor.readSampleData(ib, 0)
                                    if (sz < 0) {
                                        decoder.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                        extDone = true
                                    } else {
                                        val pts = extractor.sampleTime
                                        decoder.queueInputBuffer(inIdx, 0, sz, pts, 0)
                                        extractor.advance()
                                        if (pts > endUs + 250_000L) extractorAtEnd = true
                                    }
                                }
                            }
                        }

                        if (!decDone) {
                            val outIdx = decoder.dequeueOutputBuffer(inInfo, CODEC_TIMEOUT_US)
                            if (outIdx >= 0) {
                                madeProgress = true
                                val eos = (inInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                                val pts = inInfo.presentationTimeUs
                                val wantRender = inInfo.size > 0 && pts >= startUs - 50_000L
                                decoder.releaseOutputBuffer(outIdx, wantRender)
                                if (wantRender && pts >= prevDecodedPtsUs) {
                                    prevDecodedPtsUs = pts
                                    gl.awaitDecoderFrame()
                                    hasRenderedFrame = true
                                    anyFrameRendered = true
                                    lastDecodedPtsUs = pts
                                    while (cycleOutFrame < perCycleFrames && nextTargetSrcUs() <= lastDecodedPtsUs + 16_000L) {
                                        emitFrame(globalOutFrame)
                                        globalOutFrame++
                                        cycleOutFrame++
                                        drainEncoder(false)
                                        if (globalOutFrame % 30 == 0) Thread.yield()
                                        onProgress(0.08f + 0.78f * (globalOutFrame.toFloat() / totalAllFrames))
                                    }
                                }
                                if (eos) decDone = true
                            }
                        } else if (hasRenderedFrame && cycleOutFrame < perCycleFrames) {
                            while (cycleOutFrame < perCycleFrames) {
                                emitFrame(globalOutFrame)
                                globalOutFrame++
                                cycleOutFrame++
                                drainEncoder(false)
                                if (globalOutFrame % 30 == 0) Thread.yield()
                                onProgress(0.08f + 0.78f * (globalOutFrame.toFloat() / totalAllFrames))
                            }
                            madeProgress = true
                        } else {
                            break
                        }
                        if (madeProgress) idleSpins = 0 else if (++idleSpins > MAX_IDLE_SPINS) break
                    }
                } finally {
                    try { decoder.stop() } catch (_: Exception) { }
                    try { decoder.release() } catch (_: Exception) { }
                }
            }
            if (!anyFrameRendered) {
                throw IllegalStateException("No video frames decoded in selected range.")
            }
            spinFrames = globalOutFrame
            if (outro != null) drawEndClip(outro, introFrames + spinFrames, gl) { drainEncoder(false) }
            drainEncoder(true)
        } finally {
            try { opticalDec?.release() } catch (_: Exception) { }
            try { particleBuf?.release() } catch (_: Exception) { }
            try { encoder.stop() } catch (_: Exception) { }
            try { encoder.release() } catch (_: Exception) { }
            try { if (muxStarted) muxer.stop() } catch (_: Exception) { }
            try { muxer.release() } catch (_: Exception) { }
            try { extractor.release() } catch (_: Exception) { }
            gl.release()
        }
        return spinFrames
    }

    // MARK: - Chunked Memory-Safe Reverse Render (Boomerang, Slow-Mo Roller, Custom Reverse)

    private fun encodeWithReverse(
        ctx: Context,
        sourceFile: File,
        outFile: File,
        outW: Int,
        outH: Int,
        quality: Int,
        rotationDeg: Int,
        colorLook: ColorLook,
        studioLook: SpinStudioLook,
        plan: MotionPlan,
        frameBmp: Bitmap?,
        textBmp: Bitmap?,
        trimStart: Double,
        usableDur: Double,
        intro: EndClip?,
        outro: EndClip?,
        onProgress: (Float) -> Unit
    ): Int {
        val introFrames = intro?.frames ?: 0
        val extractor = MediaExtractor()
        extractor.setDataSource(sourceFile.absolutePath)
        val trackIdx = selectVideoTrack(extractor)
        if (trackIdx < 0) {
            extractor.release()
            throw IllegalStateException("No video track found.")
        }
        extractor.selectTrack(trackIdx)
        val inFmt = extractor.getTrackFormat(trackIdx)
        val rawW = inFmt.getInteger(MediaFormat.KEY_WIDTH)
        val rawH = inFmt.getInteger(MediaFormat.KEY_HEIGHT)
        if (inFmt.containsKey(MediaFormat.KEY_ROTATION)) {
            inFmt.setInteger(MediaFormat.KEY_ROTATION, 0)
        }
        val mime = inFmt.getString(MediaFormat.KEY_MIME) ?: MediaFormat.MIMETYPE_VIDEO_AVC

        val fxNorm = SpinPresetCatalog.normalizeFxId(studioLook.fx)
        val useParticles = SpinFxEngine.isParticleFx(fxNorm) && studioLook.fxOpacity > 0
        val opticalAsset = if (!useParticles && studioLook.fxOpacity > 0) SpinFxEngine.opticalAssetPath(ctx, fxNorm) else null
        val particleBuf = if (useParticles) SpinFxEngine.ParticleBuffer(outW, outH) else null

        val encInfo = createVideoEncoder(outW, outH, quality, longExport = plan.totalOutSec >= 29.0)
        val encoder = encInfo.codec
        val encSurface = encInfo.inputSurface
        val gl = SpinGlPipeline(
            encSurface, outW, outH, rawW, rawH, rotationDeg,
            colorLook, frameBmp, textBmp,
            particleW = particleBuf?.width ?: 0,
            particleH = particleBuf?.height ?: 0,
            enableOpticalFx = opticalAsset != null
        )

        var opticalDec: OpticalLoopDecoder? = null
        if (opticalAsset != null) {
            opticalDec = OpticalLoopDecoder.create(ctx, opticalAsset, gl, outW, outH)
            if (opticalDec == null) gl.disableOpticalFx()
        }

        // Cap reverse capture buffer to max 540px short edge so peak RAM stays <= ~29 MB & glReadPixels is ~44% faster
        // while full-res frame, text & FX still composite crisply at outW x outH on top!
        val revScale = min(1.0, 540.0 / min(outW, outH).toDouble())
        val revW = max(2, ((outW * revScale).toInt() / 2) * 2)
        val revH = max(2, ((outH * revScale).toInt() / 2) * 2)
        gl.initReverseFbo(revW, revH)

        val muxer = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        var muxTrack = -1
        var muxStarted = false
        val outInfo = MediaCodec.BufferInfo()
        var outFrameIdx = 0

        val fxOpacityFrac = (studioLook.fxOpacity.coerceIn(0, 100) / 100f)
        val fxSpeedMult = (studioLook.fxSpeed.coerceIn(20, 300) / 100.0)

        fun drainEncoder(endOfStream: Boolean) {
            if (endOfStream) encoder.signalEndOfInputStream()
            var eosTries = 0
            while (true) {
                val idx = encoder.dequeueOutputBuffer(outInfo, CODEC_TIMEOUT_US)
                if (idx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    if (!endOfStream || ++eosTries > 250) break
                } else if (idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    if (!muxStarted) {
                        muxTrack = muxer.addTrack(encoder.outputFormat)
                        muxer.start()
                        muxStarted = true
                    }
                } else if (idx >= 0) {
                    eosTries = 0
                    val buf = encoder.getOutputBuffer(idx)
                    if (buf != null && (outInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && outInfo.size > 0 && muxStarted) {
                        buf.position(outInfo.offset)
                        buf.limit(outInfo.offset + outInfo.size)
                        muxer.writeSampleData(muxTrack, buf, outInfo)
                    }
                    val eos = (outInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                    encoder.releaseOutputBuffer(idx, false)
                    if (eos) break
                }
            }
        }

        val startUs = (trimStart * 1_000_000.0).toLong()
        val endUs = ((trimStart + usableDur) * 1_000_000.0).toLong()
        val revStartUs = ((trimStart + plan.revSrcStartOffsetSec) * 1_000_000.0).toLong()
        val revEndUs = ((trimStart + plan.revSrcStartOffsetSec + plan.revSrcDurSec) * 1_000_000.0).toLong()
        val totalFwdFrames = max(2, (plan.totalFwdOutSec * OUT_FPS).roundToInt())
        val totalCycles = max(1, plan.cycles)
        val totalAllEstFrames = max(4, (plan.totalOutSec * OUT_FPS).roundToInt())
        val cycleFrames = max(4, ((plan.totalFwdOutSec + plan.revPassOutSec) * OUT_FPS).roundToInt())
        val totalRevFrames = max(2, cycleFrames - totalFwdFrames)

        // Reuse the same 14-buffer pool across chunks & cycles so peak RAM stays <= ~29 MB even for 20-25s Reels!
        val chunkDurUs = 450_000L
        val maxBatch = 14
        val frameBytes = revW * revH * 4
        val pool = ArrayList<ByteBuffer>(maxBatch)

        try {
            if (intro != null) drawEndClip(intro, 0, gl) { drainEncoder(false) }
            for (cycle in 0 until totalCycles) {
                // Pass 1: Forward retimed clip (supports Boomerang & Slow-Mo Roller multi-speed)
                val dec = MediaCodec.createDecoderByType(mime)
                dec.configure(inFmt, gl.decoderSurface, null, 0)
                dec.start()
                extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
                val info = MediaCodec.BufferInfo()
                var extAtEnd = false
                var extDone = false
                var decDone = false
                var prevPts = Long.MIN_VALUE
                var hasFwdFrame = false
                var fwdOutCount = 0

                fun nextTargetFwdSrcUs(): Long {
                    val outSec = fwdOutCount.toDouble() / OUT_FPS.toDouble()
                    return startUs + (mapOutToRelSrcSec(outSec, plan.segments) * 1_000_000.0).roundToLong()
                }

                fun emitFwdFrame() {
                    val outSec = outFrameIdx.toDouble() / OUT_FPS.toDouble()
                    if (particleBuf != null) {
                        gl.uploadParticleBitmap(particleBuf.renderFrame(fxNorm, outSec, studioLook))
                    }
                    opticalDec?.advanceTo(outSec * fxSpeedMult)
                    val zoom = computeZoom(outSec, plan, studioLook.zoom)
                    val flash = computeFlash(outSec, plan, studioLook.flash)
                    val textAlpha = computeTextAlpha(outSec, plan.totalOutSec, studioLook.textTiming)
                    gl.drawToEncoder((introFrames + outFrameIdx) * FRAME_US * 1000L, zoom, flash, textAlpha, if (opticalDec != null) fxOpacityFrac else 0f)
                    outFrameIdx++
                    fwdOutCount++
                    drainEncoder(false)
                    onProgress(0.08f + 0.78f * (outFrameIdx.toFloat() / totalAllEstFrames).coerceIn(0f, 1f))
                }

                try {
                    var fwdIdle = 0
                    while ((!decDone || fwdOutCount < totalFwdFrames) && fwdOutCount < totalFwdFrames) {
                        var prog = false
                        if (!extDone) {
                            val ii = dec.dequeueInputBuffer(CODEC_TIMEOUT_US)
                            if (ii >= 0) {
                                prog = true
                                if (extAtEnd) {
                                    dec.queueInputBuffer(ii, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                    extDone = true
                                } else {
                                    val ib = dec.getInputBuffer(ii)!!
                                    val sz = extractor.readSampleData(ib, 0)
                                    if (sz < 0) {
                                        dec.queueInputBuffer(ii, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                        extDone = true
                                    } else {
                                        val pts = extractor.sampleTime
                                        dec.queueInputBuffer(ii, 0, sz, pts, 0)
                                        extractor.advance()
                                        if (pts > endUs + 200_000L) extAtEnd = true
                                    }
                                }
                            }
                        }
                        if (!decDone) {
                            val oi = dec.dequeueOutputBuffer(info, CODEC_TIMEOUT_US)
                            if (oi >= 0) {
                                prog = true
                                val eos = (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                                val pts = info.presentationTimeUs
                                val want = info.size > 0 && pts >= startUs - 50_000L && pts <= endUs + 50_000L
                                dec.releaseOutputBuffer(oi, want)
                                if (want && pts >= prevPts) {
                                    prevPts = pts
                                    gl.awaitDecoderFrame()
                                    hasFwdFrame = true
                                    while (fwdOutCount < totalFwdFrames && nextTargetFwdSrcUs() <= pts + 16_000L) {
                                        emitFwdFrame()
                                        if (outFrameIdx % 30 == 0) Thread.yield()
                                    }
                                }
                                if (eos) decDone = true
                            }
                        } else if (hasFwdFrame) {
                            while (fwdOutCount < totalFwdFrames) {
                                emitFwdFrame()
                                if (outFrameIdx % 30 == 0) Thread.yield()
                            }
                            prog = true
                        } else {
                            break
                        }
                        if (prog) fwdIdle = 0 else if (++fwdIdle > MAX_IDLE_SPINS) break
                    }
                } finally {
                    try { dec.stop() } catch (_: Exception) { }
                    try { dec.release() } catch (_: Exception) { }
                }

                // Pass 2: Chunked reverse pass in small 0.45s batches (max ~14 buffers)
                // Captures color-graded base video only, then composites live FX/Flash/Frame/Text in forward time!
                var cursorEnd = revEndUs
                var revOutCount = 0
                while (cursorEnd > revStartUs + 20_000L) {
                    val cursorStart = max(revStartUs, cursorEnd - chunkDurUs)
                    val decRev = MediaCodec.createDecoderByType(mime)
                    decRev.configure(inFmt, gl.decoderSurface, null, 0)
                    decRev.start()
                    extractor.seekTo(cursorStart, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
                    val captured = mutableListOf<ByteBuffer>()
                    try {
                        val rInfo = MediaCodec.BufferInfo()
                        var eAtEnd = false
                        var eDone = false
                        var dDone = false
                        var lastPts = Long.MIN_VALUE
                        var revIdle = 0
                        while (!dDone && captured.size < maxBatch) {
                            var rProg = false
                            if (!eDone) {
                                val ii = decRev.dequeueInputBuffer(CODEC_TIMEOUT_US)
                                if (ii >= 0) {
                                    rProg = true
                                    if (eAtEnd) {
                                        decRev.queueInputBuffer(ii, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                        eDone = true
                                    } else {
                                        val ib = decRev.getInputBuffer(ii)!!
                                        val sz = extractor.readSampleData(ib, 0)
                                        if (sz < 0) {
                                            decRev.queueInputBuffer(ii, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                            eDone = true
                                        } else {
                                            val pts = extractor.sampleTime
                                            decRev.queueInputBuffer(ii, 0, sz, pts, 0)
                                            extractor.advance()
                                            if (pts >= cursorEnd + 150_000L) eAtEnd = true
                                        }
                                    }
                                }
                            }
                            val oi = decRev.dequeueOutputBuffer(rInfo, CODEC_TIMEOUT_US)
                            if (oi >= 0) {
                                rProg = true
                                val eos = (rInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                                val pts = rInfo.presentationTimeUs
                                val want = rInfo.size > 0 && pts >= cursorStart - 20_000L && pts < cursorEnd + 5_000L
                                decRev.releaseOutputBuffer(oi, want)
                                // About 30 pictures a second, whatever the camera records: at 60 a second the batch was full halfway
                                // and the other half was skipped, so the way back jumped.
                                if (want && pts > lastPts + 30_000L) {
                                    lastPts = pts
                                    gl.awaitDecoderFrame()
                                    val buf = if (pool.isNotEmpty()) pool.removeAt(pool.lastIndex)
                                        else ByteBuffer.allocateDirect(frameBytes).order(ByteOrder.nativeOrder())
                                    buf.clear()
                                    gl.captureCleanVideoToBuffer(buf)
                                    captured.add(buf)
                                }
                                if (eos) dDone = true
                            }
                            if (rProg) revIdle = 0 else if (++revIdle > MAX_IDLE_SPINS) break
                        }
                    } finally {
                        try { decRev.stop() } catch (_: Exception) { }
                        try { decRev.release() } catch (_: Exception) { }
                    }

                    // Each batch fills the video up to its own share of the reverse pass, whatever the camera's frame rate,
                    // so the pass has exactly its planned length.
                    val doneShare = if (cursorStart <= revStartUs + 20_000L) 1.0 else (revEndUs - cursorStart).toDouble() / max(1L, revEndUs - revStartUs).toDouble()
                    val batchFrom = revOutCount
                    val batchTo = (totalRevFrames * doneShare).roundToInt()
                    for (k in captured.indices.reversed()) {
                        val buf = captured[k]
                        val upTo = batchFrom + ((batchTo - batchFrom) * (captured.size - k).toDouble() / captured.size).roundToInt()
                        val copies = max(0, upTo - revOutCount)
                        revOutCount += copies
                        for (rep in 0 until copies) {
                            val outSec = outFrameIdx.toDouble() / OUT_FPS.toDouble()
                            if (particleBuf != null) {
                                gl.uploadParticleBitmap(particleBuf.renderFrame(fxNorm, outSec, studioLook))
                            }
                            opticalDec?.advanceTo(outSec * fxSpeedMult)
                            val zoom = computeZoom(outSec, plan, studioLook.zoom)
                            val flash = computeFlash(outSec, plan, studioLook.flash)
                            val textAlpha = computeTextAlpha(outSec, plan.totalOutSec, studioLook.textTiming)
                            gl.drawCapturedBufferToEncoder(
                                buf, (introFrames + outFrameIdx) * FRAME_US * 1000L,
                                zoom, flash, textAlpha, if (opticalDec != null) fxOpacityFrac else 0f
                            )
                            outFrameIdx++
                            drainEncoder(false)
                            if (outFrameIdx % 30 == 0) Thread.yield()
                        }
                        pool.add(buf)
                    }
                    captured.clear()
                    onProgress(0.08f + 0.78f * (outFrameIdx.toFloat() / totalAllEstFrames).coerceIn(0f, 1f))
                    cursorEnd = cursorStart
                }
            }
            if (outro != null) drawEndClip(outro, introFrames + outFrameIdx, gl) { drainEncoder(false) }
            drainEncoder(true)
        } finally {
            try { opticalDec?.release() } catch (_: Exception) { }
            try { particleBuf?.release() } catch (_: Exception) { }
            try { encoder.stop() } catch (_: Exception) { }
            try { encoder.release() } catch (_: Exception) { }
            try { if (muxStarted) muxer.stop() } catch (_: Exception) { }
            try { muxer.release() } catch (_: Exception) { }
            try { extractor.release() } catch (_: Exception) { }
            gl.release()
        }
        return outFrameIdx
    }

    // MARK: - Background Music / Original Audio Mux + Volume + Fade-In/Out

    private fun attachAudio(
        silentVideo: File,
        audioSource: File,
        outFile: File,
        startOffsetUs: Long,
        loop: Boolean,
        volumeGain: Float,
        loopStartUs: Long = 0L,
        segmentEndUs: Long = Long.MAX_VALUE,
        dipAtRepeats: Boolean = false
    ): Boolean {
        val vExt = MediaExtractor()
        val aExt = MediaExtractor()
        try {
            vExt.setDataSource(silentVideo.absolutePath)
            val vTrack = selectVideoTrack(vExt)
            if (vTrack < 0) return false
            vExt.selectTrack(vTrack)
            val vFmt = vExt.getTrackFormat(vTrack)
            val vDurUs = if (vFmt.containsKey(MediaFormat.KEY_DURATION)) vFmt.getLong(MediaFormat.KEY_DURATION) else 0L

            aExt.setDataSource(audioSource.absolutePath)
            var aTrack = -1
            for (i in 0 until aExt.trackCount) {
                val fmt = aExt.getTrackFormat(i)
                if ((fmt.getString(MediaFormat.KEY_MIME) ?: "").startsWith("audio/")) {
                    aTrack = i
                    break
                }
            }
            if (aTrack < 0) return false
            aExt.selectTrack(aTrack)
            val aFmt = aExt.getTrackFormat(aTrack)
            val headerSampleRate = if (aFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) aFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) else 44100
            val channels = min(2, max(1, if (aFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) aFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) else 2))

            val pcmFile = File(outFile.parentFile, "pb4u-pcm-${UUID.randomUUID()}.raw")
            try {
                // The decoder's own rate, not the file header's: for HE-AAC (AAC+) songs the header gives half the
                // real rate, which played the music at half speed and an octave lower ("slow-mo music").
                val sampleRate = decodeAudioToPcm(
                    aExt, aFmt, pcmFile, vDurUs, headerSampleRate, channels, startOffsetUs, loop, volumeGain,
                    loopStartUs, segmentEndUs, dipAtRepeats
                )
                if (sampleRate <= 0) return false
                return encodeAndMux(silentVideo, pcmFile, sampleRate, channels, outFile)
            } finally {
                try { pcmFile.delete() } catch (_: Exception) { }
            }
        } catch (_: Throwable) {
            return false
        } finally {
            try { vExt.release() } catch (_: Exception) { }
            try { aExt.release() } catch (_: Exception) { }
        }
    }

    /** Writes [outFile]: the picture of [silentVideo] plus the PCM in [pcmFile] as AAC. */
    private fun encodeAndMux(silentVideo: File, pcmFile: File, sampleRate: Int, channels: Int, outFile: File): Boolean {
        val vExt = MediaExtractor()
        var muxer: MediaMuxer? = null
        var muxStarted = false
        try {
            vExt.setDataSource(silentVideo.absolutePath)
            val vTrack = selectVideoTrack(vExt)
            if (vTrack < 0) return false
            vExt.selectTrack(vTrack)
            val vFmt = vExt.getTrackFormat(vTrack)

            val aacMime = MediaFormat.MIMETYPE_AUDIO_AAC
            val aacFmt = MediaFormat.createAudioFormat(aacMime, sampleRate, channels).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, 128_000)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)
            }
            val aEnc = MediaCodec.createEncoderByType(aacMime)
            aEnc.configure(aacFmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            aEnc.start()

            val m = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            muxer = m
            val outVTrack = m.addTrack(vFmt)
            var outATrack = -1

            val aBufInfo = MediaCodec.BufferInfo()
            val pcmStream = pcmFile.inputStream().buffered()
            val frameBytes = 1024 * channels * 2
            val pcmChunk = ByteArray(frameBytes)
            var pcmDone = false
            var audioEos = false
            var audioSampleCount = 0L

            val encodedAudioFrames = mutableListOf<Pair<ByteArray, MediaCodec.BufferInfo>>()
            try {
                while (!audioEos) {
                    if (!pcmDone) {
                        val inIdx = aEnc.dequeueInputBuffer(CODEC_TIMEOUT_US)
                        if (inIdx >= 0) {
                            val ib = aEnc.getInputBuffer(inIdx)!!
                            var readTotal = 0
                            while (readTotal < frameBytes) {
                                val r = pcmStream.read(pcmChunk, readTotal, frameBytes - readTotal)
                                if (r <= 0) break
                                readTotal += r
                            }
                            if (readTotal <= 0) {
                                aEnc.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                pcmDone = true
                            } else {
                                ib.clear()
                                ib.put(pcmChunk, 0, readTotal)
                                val ptsUs = audioSampleCount * 1_000_000L / sampleRate
                                audioSampleCount += (readTotal / (channels * 2))
                                aEnc.queueInputBuffer(inIdx, 0, readTotal, ptsUs, 0)
                            }
                        }
                    }
                    val oi = aEnc.dequeueOutputBuffer(aBufInfo, CODEC_TIMEOUT_US)
                    if (oi == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        if (outATrack < 0) outATrack = m.addTrack(aEnc.outputFormat)
                    } else if (oi >= 0) {
                        val ob = aEnc.getOutputBuffer(oi)
                        if (ob != null && (aBufInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && aBufInfo.size > 0) {
                            ob.position(aBufInfo.offset)
                            val copy = ByteArray(aBufInfo.size)
                            ob.get(copy)
                            val bi = MediaCodec.BufferInfo()
                            bi.set(0, copy.size, aBufInfo.presentationTimeUs, aBufInfo.flags)
                            encodedAudioFrames.add(Pair(copy, bi))
                        }
                        if ((aBufInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) audioEos = true
                        aEnc.releaseOutputBuffer(oi, false)
                    }
                }
            } finally {
                try { pcmStream.close() } catch (_: Exception) { }
                try { aEnc.stop() } catch (_: Exception) { }
                try { aEnc.release() } catch (_: Exception) { }
            }

            if (outATrack < 0 || encodedAudioFrames.isEmpty()) return false
            m.start()
            muxStarted = true

            val vBuf = ByteBuffer.allocate(512 * 1024)
            val vInfo = MediaCodec.BufferInfo()
            while (true) {
                val sz = vExt.readSampleData(vBuf, 0)
                if (sz < 0) break
                vInfo.offset = 0
                vInfo.size = sz
                vInfo.presentationTimeUs = vExt.sampleTime
                vInfo.flags = vExt.sampleFlags
                m.writeSampleData(outVTrack, vBuf, vInfo)
                vExt.advance()
            }
            for ((bytes, bi) in encodedAudioFrames) {
                m.writeSampleData(outATrack, ByteBuffer.wrap(bytes), bi)
            }
            return true
        } catch (_: Throwable) {
            return false
        } finally {
            try { if (muxStarted) muxer?.stop() } catch (_: Exception) { }
            try { muxer?.release() } catch (_: Exception) { }
            try { vExt.release() } catch (_: Exception) { }
        }
    }

    /** Music, or the camera's own sound. [overClips]: it may carry on over a silent intro or outro (music only). */
    private class BaseSound(
        val source: File,
        val gain: Float,
        val overClips: Boolean,
        val startOffsetUs: Long,
        val loop: Boolean,
        val loopStartUs: Long = 0L,
        val segmentEndUs: Long = Long.MAX_VALUE,
        val dipAtRepeats: Boolean = false
    )

    /** Stereo 16-bit samples and their rate. */
    private class Pcm(val samples: ShortArray, val rate: Int)

    private fun decodeToStereo(
        source: File, targetDurUs: Long, gain: Float, startOffsetUs: Long, loop: Boolean, loopStartUs: Long,
        segmentEndUs: Long, dipAtRepeats: Boolean, fade: Boolean, workDir: File?
    ): Pcm? {
        val ext = MediaExtractor()
        val tmp = File(workDir, "pb4u-pcm-${UUID.randomUUID()}.raw")
        return try {
            ext.setDataSource(source.absolutePath)
            var track = -1
            for (i in 0 until ext.trackCount) {
                if ((ext.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: "").startsWith("audio/")) { track = i; break }
            }
            if (track < 0) return null
            ext.selectTrack(track)
            val fmt = ext.getTrackFormat(track)
            val header = if (fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) else 44100
            val rate = decodeAudioToPcm(
                ext, fmt, tmp, targetDurUs, header, 2, startOffsetUs, loop, gain, loopStartUs, segmentEndUs, dipAtRepeats, fade
            )
            if (rate <= 0) return null
            val bytes = tmp.readBytes()
            val samples = ShortArray(bytes.size / 2)
            ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(samples)
            Pcm(samples, rate)
        } catch (_: Throwable) {
            null
        } finally {
            try { ext.release() } catch (_: Exception) { }
            try { tmp.delete() } catch (_: Exception) { }
        }
    }

    /** A clip's own sound, or null when it has none. A silent track counts as none (many design apps add one). */
    private fun clipSound(clip: EndClip?, workDir: File?): Pcm? {
        if (clip == null) return null
        val durUs = clip.frames * FRAME_US
        val pcm = decodeToStereo(clip.file, durUs, 1f, 0L, false, 0L, durUs, false, false, workDir) ?: return null
        return if (pcm.samples.any { it > 100 || it < -100 }) pcm else null
    }

    /** Copies [src] into [dst] from stereo frame [at], at [dstRate] samples a second. */
    private fun placeSound(dst: ShortArray, at: Int, maxFrames: Int, src: Pcm, dstRate: Int) {
        val srcFrames = src.samples.size / 2
        if (srcFrames <= 0) return
        val count = min(min(maxFrames.toLong(), srcFrames.toLong() * dstRate / src.rate), (dst.size / 2 - at).toLong()).toInt()
        val step = src.rate.toDouble() / dstRate
        for (i in 0 until count) {
            val pos = i * step
            val i0 = min(pos.toInt(), srcFrames - 1)
            val i1 = min(i0 + 1, srcFrames - 1)
            val f = (pos - i0).toFloat()
            for (c in 0..1) {
                dst[(at + i) * 2 + c] = (src.samples[i0 * 2 + c] * (1f - f) + src.samples[i1 * 2 + c] * f).toInt().toShort()
            }
        }
    }

    /** Sound for a video with an intro and / or outro: each clip's own sound over its part, [base] over the rest. */
    private fun attachTimelineAudio(
        silentVideo: File, outFile: File, intro: EndClip?, outro: EndClip?, spinFrames: Int, base: BaseSound?
    ): Boolean {
        val workDir = outFile.parentFile
        val pcmFile = File(workDir, "pb4u-mix-${UUID.randomUUID()}.raw")
        return try {
            val introUs = (intro?.frames ?: 0) * FRAME_US
            val spinUs = spinFrames * FRAME_US
            val totalUs = introUs + spinUs + (outro?.frames ?: 0) * FRAME_US
            val introPcm = clipSound(intro, workDir)
            val outroPcm = clipSound(outro, workDir)
            val baseStartUs = if (base?.overClips == true && introPcm == null) 0L else introUs
            val baseEndUs = if (base?.overClips == true && outroPcm == null) totalUs else introUs + spinUs
            val basePcm = base?.let {
                decodeToStereo(
                    it.source, max(1L, baseEndUs - baseStartUs), it.gain, it.startOffsetUs, it.loop, it.loopStartUs,
                    it.segmentEndUs, it.dipAtRepeats, true, workDir
                )
            }
            val rate = basePcm?.rate ?: introPcm?.rate ?: outroPcm?.rate ?: return false
            fun frameAt(us: Long): Int = (us * rate / 1_000_000L).toInt()
            val mix = ShortArray(frameAt(totalUs) * 2)
            if (basePcm != null) placeSound(mix, frameAt(baseStartUs), frameAt(baseEndUs - baseStartUs), basePcm, rate)
            if (introPcm != null) placeSound(mix, 0, frameAt(introUs), introPcm, rate)
            if (outroPcm != null) placeSound(mix, frameAt(introUs + spinUs), frameAt(totalUs - introUs - spinUs), outroPcm, rate)
            val bytes = ByteArray(mix.size * 2)
            ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(mix)
            pcmFile.writeBytes(bytes)
            encodeAndMux(silentVideo, pcmFile, rate, 2, outFile)
        } catch (_: Throwable) {
            false
        } finally {
            try { pcmFile.delete() } catch (_: Exception) { }
        }
    }

    /**
     * Decodes [targetDurUs] of sound to 16-bit PCM. Returns the PCM's real sample rate (the decoder's), or 0 on failure.
     * With [loop], later passes start at [loopStartUs]; every pass stops at [segmentEndUs]. [dipAtRepeats] fades each
     * pass in (0.15 s, not the first) and out (0.3 s, when the pass length is known) so the joins do not click.
     */
    private fun decodeAudioToPcm(
        ext: MediaExtractor,
        fmt: MediaFormat,
        pcmOut: File,
        targetDurUs: Long,
        headerSampleRate: Int,
        channels: Int,
        startOffsetUs: Long,
        loop: Boolean,
        volumeGain: Float,
        loopStartUs: Long = 0L,
        segmentEndUs: Long = Long.MAX_VALUE,
        dipAtRepeats: Boolean = false,
        fade: Boolean = true
    ): Int {
        val mime = fmt.getString(MediaFormat.KEY_MIME) ?: return 0
        var sampleRate = max(8000, headerSampleRate)
        var rateKnown = false
        var totalSamplesTarget = 0L
        var fadeInSamples = 0L
        var fadeOutSamples = 0L
        fun sizeForRate(rate: Int) {
            sampleRate = rate
            totalSamplesTarget = max(1L, (targetDurUs * rate) / 1_000_000L)
            fadeInSamples = if (fade && totalSamplesTarget > rate) (rate * 0.20).toLong() else 0L
            fadeOutSamples = if (fade && totalSamplesTarget > (rate * 0.8)) {
                min((rate * 0.6).toLong(), (totalSamplesTarget * 0.15).toLong())
            } else 0L
        }
        sizeForRate(sampleRate)

        val dec = MediaCodec.createDecoderByType(mime)
        dec.configure(fmt, null, null, 0)
        dec.start()
        val info = MediaCodec.BufferInfo()
        val out = pcmOut.outputStream().buffered()
        var samplesWritten = 0L

        try {
            var loopGuard = 0
            val maxPasses = if (loop) 60 else 1     // a short spin on a 45 s Super slow look repeats its sound many times
            while (samplesWritten < totalSamplesTarget && loopGuard < maxPasses) {
                loopGuard++
                val passStartUs = if (loopGuard == 1) startOffsetUs else loopStartUs
                ext.seekTo(passStartUs, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
                dec.flush()
                var extDone = false
                var decDone = false
                var producedThisPass = 0L
                while (!decDone && samplesWritten < totalSamplesTarget) {
                    if (!extDone) {
                        val ii = dec.dequeueInputBuffer(CODEC_TIMEOUT_US)
                        if (ii >= 0) {
                            val ib = dec.getInputBuffer(ii)!!
                            val sz = ext.readSampleData(ib, 0)
                            if (sz < 0 || ext.sampleTime > segmentEndUs) {
                                dec.queueInputBuffer(ii, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                extDone = true
                            } else {
                                dec.queueInputBuffer(ii, 0, sz, ext.sampleTime, 0)
                                ext.advance()
                            }
                        }
                    }
                    val oi = dec.dequeueOutputBuffer(info, CODEC_TIMEOUT_US)
                    if (oi >= 0) {
                        val ob = dec.getOutputBuffer(oi)
                        if (!rateKnown && samplesWritten == 0L) {
                            // First sound out: take the rate the decoder really produces (HE-AAC doubles the header's).
                            rateKnown = true
                            val outFmt = try { dec.outputFormat } catch (_: Exception) { null }
                            val realRate = if (outFmt != null && outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) else 0
                            if (realRate in 8000..192000 && realRate != sampleRate) sizeForRate(realRate)
                        }
                        if (ob != null && info.size > 0) {
                            ob.position(info.offset)
                            ob.limit(info.offset + info.size)
                            val raw = ByteArray(info.size)
                            ob.get(raw)
                            val decChannels = max(1, if (dec.outputFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) dec.outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT) else channels)
                            val srcFrames = raw.size / (decChannels * 2)
                            val keepFrames = min(srcFrames.toLong(), totalSamplesTarget - samplesWritten).toInt()
                            val shortIn = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                            val outBytes = ByteArray(keepFrames * channels * 2)
                            val shortOut = ByteBuffer.wrap(outBytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
                            // Soft dip at each repeat of the camera's sound (in on later passes, out before the pass ends).
                            val dipInSamples = if (dipAtRepeats && loopGuard > 1) (sampleRate * 0.15).toLong() else 0L
                            val passLenSamples = if (dipAtRepeats && segmentEndUs != Long.MAX_VALUE && segmentEndUs > passStartUs) {
                                ((segmentEndUs - passStartUs) * sampleRate) / 1_000_000L
                            } else 0L
                            val dipOutSamples = if (passLenSamples > sampleRate) (sampleRate * 0.3).toLong() else 0L
                            for (f in 0 until keepFrames) {
                                val idx = samplesWritten + f
                                var env = volumeGain
                                if (fadeInSamples > 0 && idx < fadeInSamples) {
                                    env *= (idx.toFloat() / fadeInSamples.toFloat()).coerceIn(0f, 1f)
                                }
                                if (fadeOutSamples > 0 && idx >= totalSamplesTarget - fadeOutSamples) {
                                    env *= ((totalSamplesTarget - idx).toFloat() / fadeOutSamples.toFloat()).coerceIn(0f, 1f)
                                }
                                val passIdx = producedThisPass + f
                                if (dipInSamples > 0 && passIdx < dipInSamples) {
                                    env *= (passIdx.toFloat() / dipInSamples.toFloat()).coerceIn(0f, 1f)
                                }
                                if (dipOutSamples > 0 && passIdx >= passLenSamples - dipOutSamples) {
                                    env *= ((passLenSamples - passIdx).toFloat() / dipOutSamples.toFloat()).coerceIn(0f, 1f)
                                }
                                if (channels == 1) {
                                    val s = (shortIn.get(f * decChannels) * env).toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
                                    shortOut.put(f, s)
                                } else {
                                    val l = shortIn.get(f * decChannels)
                                    val r = if (decChannels >= 2) shortIn.get(f * decChannels + 1) else l
                                    shortOut.put(f * 2, (l * env).toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort())
                                    shortOut.put(f * 2 + 1, (r * env).toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort())
                                }
                            }
                            out.write(outBytes)
                            samplesWritten += keepFrames
                            producedThisPass += keepFrames
                        }
                        val eos = (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                        dec.releaseOutputBuffer(oi, false)
                        if (eos) decDone = true
                    }
                }
                if (producedThisPass == 0L) break
            }
            return if (samplesWritten > 0L) sampleRate else 0
        } finally {
            try { out.close() } catch (_: Exception) { }
            try { dec.stop() } catch (_: Exception) { }
            try { dec.release() } catch (_: Exception) { }
        }
    }

    // MARK: - MediaCodec / Extractor Helpers

    private data class EncoderHolder(val codec: MediaCodec, val inputSurface: Surface)

    private fun createVideoEncoder(width: Int, height: Int, quality: Int, longExport: Boolean = false): EncoderHolder {
        val shortSide = min(width, height)
        val bitrate = when {
            shortSide <= 560 || quality <= 540 -> if (longExport) 1_400_000 else 1_600_000
            shortSide <= 740 || quality <= 720 -> if (longExport) 2_400_000 else 2_800_000
            else -> 5_000_000
        }
        val fmt = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
            setInteger(MediaFormat.KEY_FRAME_RATE, OUT_FPS)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        }
        val enc = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        enc.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        val surf = enc.createInputSurface()
        enc.start()
        return EncoderHolder(enc, surf)
    }

    private fun selectVideoTrack(ext: MediaExtractor): Int {
        for (i in 0 until ext.trackCount) {
            val fmt = ext.getTrackFormat(i)
            val mime = fmt.getString(MediaFormat.KEY_MIME) ?: continue
            if (mime.startsWith("video/")) return i
        }
        return -1
    }

    // MARK: - Layer B Optical H.264 Loop Decoder (`assets/spin-fx/*.mp4`)

    private class OpticalLoopDecoder private constructor(
        private val extractor: MediaExtractor,
        private val decoder: MediaCodec,
        private val gl: SpinGlPipeline,
        private val loopDurUs: Long
    ) {
        private var lastPtsUs = -1L
        private var extDone = false
        private val info = MediaCodec.BufferInfo()

        fun advanceTo(timeSec: Double) {
            if (loopDurUs <= 10_000L) return
            val targetUs = ((timeSec * 1_000_000.0).toLong() % loopDurUs + loopDurUs) % loopDurUs
            if (lastPtsUs >= 0L && targetUs < lastPtsUs - 50_000L) {
                extractor.seekTo(0L, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
                decoder.flush()
                lastPtsUs = -1L
                extDone = false
            }
            var iters = 0
            while ((lastPtsUs < 0L || lastPtsUs < targetUs - 14_000L) && iters < 75) {
                iters++
                if (!extDone) {
                    val ii = decoder.dequeueInputBuffer(4_000L)
                    if (ii >= 0) {
                        val ib = decoder.getInputBuffer(ii)!!
                        val sz = extractor.readSampleData(ib, 0)
                        if (sz < 0) {
                            decoder.queueInputBuffer(ii, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            extDone = true
                        } else {
                            decoder.queueInputBuffer(ii, 0, sz, extractor.sampleTime, 0)
                            extractor.advance()
                        }
                    }
                }
                val oi = decoder.dequeueOutputBuffer(info, 4_000L)
                if (oi >= 0) {
                    val eos = (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                    val pts = info.presentationTimeUs
                    val render = info.size > 0
                    decoder.releaseOutputBuffer(oi, render)
                    if (render) {
                        gl.awaitFxDecoderFrame()
                        lastPtsUs = pts
                    }
                    if (eos) {
                        extractor.seekTo(0L, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
                        decoder.flush()
                        extDone = false
                        break
                    }
                }
            }
        }

        fun release() {
            try { decoder.stop() } catch (_: Exception) { }
            try { decoder.release() } catch (_: Exception) { }
            try { extractor.release() } catch (_: Exception) { }
        }

        companion object {
            fun create(ctx: Context, assetPath: String, gl: SpinGlPipeline, outW: Int, outH: Int): OpticalLoopDecoder? {
                val fxSurf = gl.fxDecoderSurface ?: return null
                var ext: MediaExtractor? = null
                var dec: MediaCodec? = null
                return try {
                    ext = MediaExtractor()
                    ctx.assets.openFd(assetPath).use { afd ->
                        ext.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
                    }
                    val vTrack = selectVideoTrack(ext)
                    if (vTrack < 0) {
                        ext.release()
                        return null
                    }
                    ext.selectTrack(vTrack)
                    val fmt = ext.getTrackFormat(vTrack)
                    val fw = fmt.getInteger(MediaFormat.KEY_WIDTH)
                    val fh = fmt.getInteger(MediaFormat.KEY_HEIGHT)
                    val durUs = if (fmt.containsKey(MediaFormat.KEY_DURATION)) fmt.getLong(MediaFormat.KEY_DURATION) else 4_000_000L
                    val mime = fmt.getString(MediaFormat.KEY_MIME) ?: MediaFormat.MIMETYPE_VIDEO_AVC
                    gl.setFxAspectCrop(fw, fh, outW, outH)
                    dec = MediaCodec.createDecoderByType(mime)
                    dec.configure(fmt, fxSurf, null, 0)
                    dec.start()
                    OpticalLoopDecoder(ext, dec, gl, max(500_000L, durUs))
                } catch (_: Throwable) {
                    try { dec?.stop() } catch (_: Exception) { }
                    try { dec?.release() } catch (_: Exception) { }
                    try { ext?.release() } catch (_: Exception) { }
                    null
                }
            }
        }
    }

    // MARK: - Hardware OpenGL ES 2.0 Pipeline (Crop + Rotate + Zoom + 6 Grades + Flash + Hybrid FX + Frame + Fade Text)

    private class SpinGlPipeline(
        encSurface: Surface,
        private val outW: Int,
        private val outH: Int,
        rawW: Int,
        rawH: Int,
        rotationDeg: Int,
        colorLook: ColorLook,
        frameBmp: Bitmap?,
        textBmp: Bitmap?,
        private val particleW: Int,
        private val particleH: Int,
        enableOpticalFx: Boolean
    ) {
        private val waitThread = HandlerThread("SpinGlWait").apply { start() }
        private val frameLock = Object()
        private var frameAvailable = false
        private val fxLock = Object()
        private var fxFrameAvailable = false

        private val eglDisplay: EGLDisplay
        private val eglContext: EGLContext
        private val eglSurface: EGLSurface
        private val eglConfig: EGLConfig

        private val oesTexId: Int
        private val surfaceTexture: SurfaceTexture
        val decoderSurface: Surface

        private var fxOesTexId = 0
        private var fxSurfaceTexture: SurfaceTexture? = null
        var fxDecoderSurface: Surface? = null
            private set

        private val frameTexId: Int
        private val textTexId: Int
        private val particleTexId: Int
        private var opticalFxActive = enableOpticalFx

        private val oesProg: Int
        private val revCaptureProg: Int
        private val tex2dCompositeProg: Int

        private val posBuf: FloatBuffer
        private val uvVideoBuf: FloatBuffer
        private val uvOverlayBuf: FloatBuffer
        private val uvFboUpBuf: FloatBuffer
        private val stMatrix = FloatArray(16)
        private val cropRotMatrix = FloatArray(16)
        private val fxStMatrix = FloatArray(16).apply { Matrix.setIdentityM(this, 0) }
        private val fxCropMatrix = FloatArray(16).apply { Matrix.setIdentityM(this, 0) }
        private val identMatrix = FloatArray(16).apply { Matrix.setIdentityM(this, 0) }

        private var revFbo = 0
        private var revTex = 0
        private var revW = 0
        private var revH = 0

        // Intro / outro
        private var clipTexId = 0
        private var clipTexture: SurfaceTexture? = null
        private var clipSurface: Surface? = null
        private val clipLock = Object()
        private var clipFrameAvailable = false
        private val clipStMatrix = FloatArray(16)
        private var clipProg = 0
        private var blurProg = 0
        private var backFbo = 0
        private var backTex = 0
        private var backW = 0
        private var backH = 0

        init {
            eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
            if (eglDisplay == EGL14.EGL_NO_DISPLAY) throw RuntimeException("Unable to get EGL14 display")
            val ver = IntArray(2)
            if (!EGL14.eglInitialize(eglDisplay, ver, 0, ver, 1)) throw RuntimeException("Unable to init EGL14")

            val cfgAttrs = intArrayOf(
                EGL14.EGL_RED_SIZE, 8,
                EGL14.EGL_GREEN_SIZE, 8,
                EGL14.EGL_BLUE_SIZE, 8,
                EGL14.EGL_ALPHA_SIZE, 8,
                EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
                0x3142, 1, // EGL_RECORDABLE_ANDROID
                EGL14.EGL_NONE
            )
            val configs = arrayOfNulls<EGLConfig>(1)
            val numCfg = IntArray(1)
            EGL14.eglChooseConfig(eglDisplay, cfgAttrs, 0, configs, 0, 1, numCfg, 0)
            eglConfig = configs[0] ?: throw RuntimeException("No matching EGLConfig")

            eglContext = EGL14.eglCreateContext(
                eglDisplay, eglConfig, EGL14.EGL_NO_CONTEXT,
                intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0
            )
            eglSurface = EGL14.eglCreateWindowSurface(eglDisplay, eglConfig, encSurface, intArrayOf(EGL14.EGL_NONE), 0)
            EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)

            posBuf = floatBuf(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f))
            uvVideoBuf = floatBuf(floatArrayOf(0f, 0f, 1f, 0f, 0f, 1f, 1f, 1f))
            uvOverlayBuf = floatBuf(floatArrayOf(0f, 1f, 1f, 1f, 0f, 0f, 1f, 0f))
            uvFboUpBuf = floatBuf(floatArrayOf(0f, 0f, 1f, 0f, 0f, 1f, 1f, 1f))

            val waitHandler = Handler(waitThread.looper)

            // Main video OES texture
            val mainIds = IntArray(1)
            GLES20.glGenTextures(1, mainIds, 0)
            oesTexId = mainIds[0]
            setupOesTex(oesTexId)
            surfaceTexture = SurfaceTexture(oesTexId)
            surfaceTexture.setOnFrameAvailableListener({
                synchronized(frameLock) {
                    frameAvailable = true
                    frameLock.notifyAll()
                }
            }, waitHandler)
            decoderSurface = Surface(surfaceTexture)

            // Optional Layer B optical loop OES texture
            if (enableOpticalFx) {
                val fxIds = IntArray(1)
                GLES20.glGenTextures(1, fxIds, 0)
                fxOesTexId = fxIds[0]
                setupOesTex(fxOesTexId)
                fxSurfaceTexture = SurfaceTexture(fxOesTexId).apply {
                    setOnFrameAvailableListener({
                        synchronized(fxLock) {
                            fxFrameAvailable = true
                            fxLock.notifyAll()
                        }
                    }, waitHandler)
                }
                fxDecoderSurface = Surface(fxSurfaceTexture)
            }

            frameTexId = if (frameBmp != null && !frameBmp.isRecycled) uploadStatic2d(frameBmp) else 0
            textTexId = if (textBmp != null && !textBmp.isRecycled) uploadStatic2d(textBmp) else 0
            particleTexId = if (particleW > 0 && particleH > 0) allocDynamic2d(particleW, particleH) else 0

            computeCropRotMatrix(rawW, rawH, rotationDeg, outW, outH, cropRotMatrix)

            val linkedOes = linkProgram(
                VS_QUAD,
                fsComposite(
                    videoIsOes = true,
                    look = colorLook,
                    hasFrame = frameTexId != 0,
                    hasText = textTexId != 0,
                    hasParticles = particleTexId != 0,
                    hasOptical = enableOpticalFx
                )
            )
            // Some budget GPU drivers only allow 1 samplerExternalOES per fragment shader.
            // If linking with optical OES fails, gracefully re-link without optical FX so export never renders black!
            if (linkedOes == 0 && enableOpticalFx) {
                opticalFxActive = false
                oesProg = linkProgram(
                    VS_QUAD,
                    fsComposite(
                        videoIsOes = true,
                        look = colorLook,
                        hasFrame = frameTexId != 0,
                        hasText = textTexId != 0,
                        hasParticles = particleTexId != 0,
                        hasOptical = false
                    )
                )
            } else {
                oesProg = linkedOes
            }
            revCaptureProg = linkProgram(
                VS_QUAD,
                fsComposite(
                    videoIsOes = true,
                    look = colorLook,
                    hasFrame = false,
                    hasText = false,
                    hasParticles = false,
                    hasOptical = false
                )
            )
            tex2dCompositeProg = linkProgram(
                VS_QUAD,
                fsComposite(
                    videoIsOes = false,
                    look = ColorLook.NATURAL, // already color-graded in capture pass
                    hasFrame = frameTexId != 0,
                    hasText = textTexId != 0,
                    hasParticles = particleTexId != 0,
                    hasOptical = opticalFxActive
                )
            )
        }

        fun disableOpticalFx() {
            opticalFxActive = false
        }

        fun setFxAspectCrop(fxW: Int, fxH: Int, dstW: Int, dstH: Int) {
            computeCropRotMatrix(fxW, fxH, 0, dstW, dstH, fxCropMatrix)
        }

        private fun setupOesTex(id: Int) {
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, id)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
        }

        private fun uploadStatic2d(bmp: Bitmap): Int {
            val t = IntArray(1)
            GLES20.glGenTextures(1, t, 0)
            val id = t[0]
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, id)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
            GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bmp, 0)
            return id
        }

        private fun allocDynamic2d(w: Int, h: Int): Int {
            val t = IntArray(1)
            GLES20.glGenTextures(1, t, 0)
            val id = t[0]
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, id)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
            GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
            return id
        }

        fun uploadParticleBitmap(bmp: Bitmap) {
            if (particleTexId == 0 || bmp.isRecycled) return
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, particleTexId)
            GLUtils.texSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, 0, bmp)
        }

        private fun computeCropRotMatrix(rawW: Int, rawH: Int, rotDeg: Int, dstW: Int, dstH: Int, outM: FloatArray) {
            val swap = (rotDeg == 90 || rotDeg == 270)
            val effW = (if (swap) rawH else rawW).toFloat()
            val effH = (if (swap) rawW else rawH).toFloat()
            val effRatio = effW / max(1f, effH)
            val dstRatio = dstW.toFloat() / max(1f, dstH.toFloat())

            val cropScaleX = if (effRatio > dstRatio) dstRatio / effRatio else 1.0f
            val cropScaleY = if (effRatio < dstRatio) effRatio / dstRatio else 1.0f

            val m = FloatArray(16)
            Matrix.setIdentityM(m, 0)
            Matrix.translateM(m, 0, 0.5f, 0.5f, 0f)
            if (rotDeg != 0) Matrix.rotateM(m, 0, rotDeg.toFloat(), 0f, 0f, 1f)
            Matrix.scaleM(m, 0, cropScaleX, cropScaleY, 1f)
            Matrix.translateM(m, 0, -0.5f, -0.5f, 0f)
            System.arraycopy(m, 0, outM, 0, 16)
        }

        fun awaitDecoderFrame() {
            synchronized(frameLock) {
                val deadline = System.currentTimeMillis() + 600L
                while (!frameAvailable) {
                    val left = deadline - System.currentTimeMillis()
                    if (left <= 0) break
                    frameLock.wait(left)
                }
                frameAvailable = false
            }
            surfaceTexture.updateTexImage()
            surfaceTexture.getTransformMatrix(stMatrix)
        }

        fun awaitFxDecoderFrame() {
            val st = fxSurfaceTexture ?: return
            synchronized(fxLock) {
                val deadline = System.currentTimeMillis() + 400L
                while (!fxFrameAvailable) {
                    val left = deadline - System.currentTimeMillis()
                    if (left <= 0) break
                    fxLock.wait(left)
                }
                fxFrameAvailable = false
            }
            st.updateTexImage()
            st.getTransformMatrix(fxStMatrix)
        }

        fun drawToEncoder(ptsNs: Long, zoom: Float, flash: Float, textAlpha: Float, opticalOpacity: Float) {
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
            GLES20.glViewport(0, 0, outW, outH)
            val combined = FloatArray(16)
            Matrix.multiplyMM(combined, 0, stMatrix, 0, cropRotMatrix, 0)
            drawCompositeProgram(
                prog = oesProg,
                videoTexIsOes = true,
                videoTex = oesTexId,
                videoTexMatrix = combined,
                uvBuf = uvVideoBuf,
                zoom = zoom,
                flash = flash,
                textAlpha = textAlpha,
                opticalOpacity = if (opticalFxActive) opticalOpacity else 0f
            )
            EGLExt.eglPresentationTimeANDROID(eglDisplay, eglSurface, ptsNs)
            EGL14.eglSwapBuffers(eglDisplay, eglSurface)
        }

        /** A fresh surface for each clip, so a late picture from the intro is never taken for the outro's first one. */
        fun newClipSurface(): Surface {
            releaseClipSurface()
            val ids = IntArray(1)
            GLES20.glGenTextures(1, ids, 0)
            clipTexId = ids[0]
            setupOesTex(clipTexId)
            val st = SurfaceTexture(clipTexId)
            synchronized(clipLock) { clipFrameAvailable = false }
            st.setOnFrameAvailableListener({
                synchronized(clipLock) {
                    clipFrameAvailable = true
                    clipLock.notifyAll()
                }
            }, Handler(waitThread.looper))
            clipTexture = st
            return Surface(st).also { clipSurface = it }
        }

        fun awaitClipFrame() {
            val st = clipTexture ?: return
            synchronized(clipLock) {
                val deadline = System.currentTimeMillis() + 600L
                while (!clipFrameAvailable) {
                    val left = deadline - System.currentTimeMillis()
                    if (left <= 0) break
                    clipLock.wait(left)
                }
                clipFrameAvailable = false
            }
            st.updateTexImage()
            st.getTransformMatrix(clipStMatrix)
        }

        private fun releaseClipSurface() {
            try { clipSurface?.release() } catch (_: Exception) { }
            try { clipTexture?.release() } catch (_: Exception) { }
            if (clipTexId != 0) GLES20.glDeleteTextures(1, intArrayOf(clipTexId), 0)
            clipSurface = null
            clipTexture = null
            clipTexId = 0
        }

        /**
         * The clip alone, without the look, frame, text or effects of the spin. Nearly the video's shape: it fills. Another shape
         * (a wide clip in a tall video): all of it over a blurred copy, so a logo or names are never cut off.
         */
        fun drawClipToEncoder(rawW: Int, rawH: Int, rotDeg: Int, ptsNs: Long) {
            if (clipProg == 0) initClipPrograms()
            val swap = rotDeg == 90 || rotDeg == 270
            val clipRatio = (if (swap) rawH else rawW).toFloat() / max(1, if (swap) rawW else rawH)
            val outRatio = outW.toFloat() / outH
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
            GLES20.glViewport(0, 0, outW, outH)
            if (max(clipRatio / outRatio, outRatio / clipRatio) < 1.12f) {
                drawClipQuad(rawW, rawH, rotDeg, outW, outH)
            } else {
                GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, backFbo)
                GLES20.glViewport(0, 0, backW, backH)
                drawClipQuad(rawW, rawH, rotDeg, backW, backH)
                GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
                GLES20.glViewport(0, 0, outW, outH)
                drawBlurredBack()
                val vw = if (clipRatio > outRatio) outW else (outH * clipRatio).roundToInt()
                val vh = if (clipRatio > outRatio) (outW / clipRatio).roundToInt() else outH
                GLES20.glViewport((outW - vw) / 2, (outH - vh) / 2, vw, vh)
                drawClipQuad(rawW, rawH, rotDeg, vw, vh)
                GLES20.glViewport(0, 0, outW, outH)
            }
            EGLExt.eglPresentationTimeANDROID(eglDisplay, eglSurface, ptsNs)
            EGL14.eglSwapBuffers(eglDisplay, eglSurface)
        }

        private fun initClipPrograms() {
            clipProg = linkProgram(VS_CLIP, FS_CLIP)
            blurProg = linkProgram(VS_CLIP, FS_BACK)
            if (clipProg == 0 || blurProg == 0) throw IllegalStateException("This device cannot draw intro / outro clips.")
            backW = max(2, outW / 16)
            backH = max(2, outH / 16)
            backTex = allocDynamic2d(backW, backH)
            val f = IntArray(1)
            GLES20.glGenFramebuffers(1, f, 0)
            backFbo = f[0]
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, backFbo)
            GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, backTex, 0)
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
        }

        private fun drawClipQuad(rawW: Int, rawH: Int, rotDeg: Int, dstW: Int, dstH: Int) {
            val crop = FloatArray(16)
            computeCropRotMatrix(rawW, rawH, rotDeg, dstW, dstH, crop)
            val combined = FloatArray(16)
            Matrix.multiplyMM(combined, 0, clipStMatrix, 0, crop, 0)
            GLES20.glUseProgram(clipProg)
            GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(clipProg, "uTexM"), 1, false, combined, 0)
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, clipTexId)
            GLES20.glUniform1i(GLES20.glGetUniformLocation(clipProg, "uTex"), 0)
            quad(clipProg, uvVideoBuf)
        }

        private fun drawBlurredBack() {
            GLES20.glUseProgram(blurProg)
            GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(blurProg, "uTexM"), 1, false, identMatrix, 0)
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, backTex)
            GLES20.glUniform1i(GLES20.glGetUniformLocation(blurProg, "uTex"), 0)
            GLES20.glUniform2f(GLES20.glGetUniformLocation(blurProg, "uStep"), 1f / backW, 1f / backH)
            quad(blurProg, uvFboUpBuf)
        }

        private fun quad(prog: Int, uv: FloatBuffer) {
            val aPos = GLES20.glGetAttribLocation(prog, "aPos")
            val aUv = GLES20.glGetAttribLocation(prog, "aUv")
            GLES20.glEnableVertexAttribArray(aPos)
            GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, posBuf)
            GLES20.glEnableVertexAttribArray(aUv)
            GLES20.glVertexAttribPointer(aUv, 2, GLES20.GL_FLOAT, false, 0, uv)
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
        }

        fun initReverseFbo(w: Int, h: Int) {
            revW = w
            revH = h
            val t = IntArray(1)
            GLES20.glGenTextures(1, t, 0)
            revTex = t[0]
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, revTex)
            GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
            val f = IntArray(1)
            GLES20.glGenFramebuffers(1, f, 0)
            revFbo = f[0]
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, revFbo)
            GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, revTex, 0)
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
        }

        fun captureCleanVideoToBuffer(buf: ByteBuffer) {
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, revFbo)
            GLES20.glViewport(0, 0, revW, revH)
            val combined = FloatArray(16)
            Matrix.multiplyMM(combined, 0, stMatrix, 0, cropRotMatrix, 0)
            drawCompositeProgram(
                prog = revCaptureProg,
                videoTexIsOes = true,
                videoTex = oesTexId,
                videoTexMatrix = combined,
                uvBuf = uvVideoBuf,
                zoom = 1.0f,
                flash = 0.0f,
                textAlpha = 0.0f,
                opticalOpacity = 0.0f
            )
            buf.position(0)
            GLES20.glReadPixels(0, 0, revW, revH, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, buf)
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
        }

        fun drawCapturedBufferToEncoder(
            buf: ByteBuffer,
            ptsNs: Long,
            zoom: Float,
            flash: Float,
            textAlpha: Float,
            opticalOpacity: Float
        ) {
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
            GLES20.glViewport(0, 0, outW, outH)
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, revTex)
            buf.position(0)
            GLES20.glTexSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, 0, revW, revH, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, buf)

            drawCompositeProgram(
                prog = tex2dCompositeProg,
                videoTexIsOes = false,
                videoTex = revTex,
                videoTexMatrix = identMatrix,
                uvBuf = uvFboUpBuf,
                zoom = zoom,
                flash = flash,
                textAlpha = textAlpha,
                opticalOpacity = if (opticalFxActive) opticalOpacity else 0f
            )
            EGLExt.eglPresentationTimeANDROID(eglDisplay, eglSurface, ptsNs)
            EGL14.eglSwapBuffers(eglDisplay, eglSurface)
        }

        private fun drawCompositeProgram(
            prog: Int,
            videoTexIsOes: Boolean,
            videoTex: Int,
            videoTexMatrix: FloatArray,
            uvBuf: FloatBuffer,
            zoom: Float,
            flash: Float,
            textAlpha: Float,
            opticalOpacity: Float
        ) {
            GLES20.glUseProgram(prog)
            GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(prog, "uTexM"), 1, false, videoTexMatrix, 0)
            val uZoomLoc = GLES20.glGetUniformLocation(prog, "uZoom")
            if (uZoomLoc >= 0) GLES20.glUniform1f(uZoomLoc, max(1.0f, zoom))
            val uFlashLoc = GLES20.glGetUniformLocation(prog, "uFlash")
            if (uFlashLoc >= 0) GLES20.glUniform1f(uFlashLoc, flash)
            val uTextALoc = GLES20.glGetUniformLocation(prog, "uTextAlpha")
            if (uTextALoc >= 0) GLES20.glUniform1f(uTextALoc, textAlpha)
            val uFxOpLoc = GLES20.glGetUniformLocation(prog, "uFxOpacity")
            if (uFxOpLoc >= 0) GLES20.glUniform1f(uFxOpLoc, opticalOpacity)

            val uFxMLoc = GLES20.glGetUniformLocation(prog, "uFxTexM")
            if (uFxMLoc >= 0) {
                val fxCombined = FloatArray(16)
                Matrix.multiplyMM(fxCombined, 0, fxStMatrix, 0, fxCropMatrix, 0)
                GLES20.glUniformMatrix4fv(uFxMLoc, 1, false, fxCombined, 0)
            }

            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            GLES20.glBindTexture(if (videoTexIsOes) GLES11Ext.GL_TEXTURE_EXTERNAL_OES else GLES20.GL_TEXTURE_2D, videoTex)
            GLES20.glUniform1i(GLES20.glGetUniformLocation(prog, "uVideoTex"), 0)

            val uFrameLoc = GLES20.glGetUniformLocation(prog, "uOverlayTex")
            if (frameTexId != 0 && uFrameLoc >= 0) {
                GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
                GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, frameTexId)
                GLES20.glUniform1i(uFrameLoc, 1)
            }
            val uTextLoc = GLES20.glGetUniformLocation(prog, "uTextTex")
            if (textTexId != 0 && uTextLoc >= 0) {
                GLES20.glActiveTexture(GLES20.GL_TEXTURE2)
                GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, textTexId)
                GLES20.glUniform1i(uTextLoc, 2)
            }
            val uPartLoc = GLES20.glGetUniformLocation(prog, "uFxTex")
            if (particleTexId != 0 && uPartLoc >= 0) {
                GLES20.glActiveTexture(GLES20.GL_TEXTURE3)
                GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, particleTexId)
                GLES20.glUniform1i(uPartLoc, 3)
            }
            val uOptLoc = GLES20.glGetUniformLocation(prog, "uFxOesTex")
            if (fxOesTexId != 0 && uOptLoc >= 0) {
                GLES20.glActiveTexture(GLES20.GL_TEXTURE4)
                GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, fxOesTexId)
                GLES20.glUniform1i(uOptLoc, 4)
            }

            val aPos = GLES20.glGetAttribLocation(prog, "aPos")
            val aUv = GLES20.glGetAttribLocation(prog, "aUv")
            val aOvUv = GLES20.glGetAttribLocation(prog, "aOvUv")
            val aFxUv = GLES20.glGetAttribLocation(prog, "aFxUv")

            GLES20.glEnableVertexAttribArray(aPos)
            GLES20.glVertexAttribPointer(aPos, 2, GLES20.GL_FLOAT, false, 0, posBuf)
            GLES20.glEnableVertexAttribArray(aUv)
            GLES20.glVertexAttribPointer(aUv, 2, GLES20.GL_FLOAT, false, 0, uvBuf)
            if (aOvUv >= 0) {
                GLES20.glEnableVertexAttribArray(aOvUv)
                GLES20.glVertexAttribPointer(aOvUv, 2, GLES20.GL_FLOAT, false, 0, uvOverlayBuf)
            }
            if (aFxUv >= 0) {
                GLES20.glEnableVertexAttribArray(aFxUv)
                GLES20.glVertexAttribPointer(aFxUv, 2, GLES20.GL_FLOAT, false, 0, uvVideoBuf)
            }
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
        }

        fun release() {
            try {
                releaseClipSurface()
                if (backFbo != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(backFbo), 0)
                if (backTex != 0) GLES20.glDeleteTextures(1, intArrayOf(backTex), 0)
            } catch (_: Exception) { }
            try { decoderSurface.release() } catch (_: Exception) { }
            try { surfaceTexture.release() } catch (_: Exception) { }
            try { fxDecoderSurface?.release() } catch (_: Exception) { }
            try { fxSurfaceTexture?.release() } catch (_: Exception) { }
            try { waitThread.quitSafely() } catch (_: Exception) { }
            try {
                if (revFbo != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(revFbo), 0)
                if (revTex != 0) GLES20.glDeleteTextures(1, intArrayOf(revTex), 0)
                if (frameTexId != 0) GLES20.glDeleteTextures(1, intArrayOf(frameTexId), 0)
                if (textTexId != 0) GLES20.glDeleteTextures(1, intArrayOf(textTexId), 0)
                if (particleTexId != 0) GLES20.glDeleteTextures(1, intArrayOf(particleTexId), 0)
                if (fxOesTexId != 0) GLES20.glDeleteTextures(1, intArrayOf(fxOesTexId), 0)
                GLES20.glDeleteTextures(1, intArrayOf(oesTexId), 0)
            } catch (_: Exception) { }
            try {
                EGL14.eglMakeCurrent(eglDisplay, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
                EGL14.eglDestroySurface(eglDisplay, eglSurface)
                EGL14.eglDestroyContext(eglDisplay, eglContext)
                EGL14.eglTerminate(eglDisplay)
            } catch (_: Exception) { }
        }

        private fun floatBuf(arr: FloatArray): FloatBuffer =
            ByteBuffer.allocateDirect(arr.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
                put(arr); position(0)
            }

        private fun linkProgram(vs: String, fs: String): Int {
            val v = compile(GLES20.GL_VERTEX_SHADER, vs)
            val f = compile(GLES20.GL_FRAGMENT_SHADER, fs)
            if (v == 0 || f == 0) {
                if (v != 0) GLES20.glDeleteShader(v)
                if (f != 0) GLES20.glDeleteShader(f)
                return 0
            }
            val p = GLES20.glCreateProgram()
            GLES20.glAttachShader(p, v)
            GLES20.glAttachShader(p, f)
            GLES20.glLinkProgram(p)
            GLES20.glDeleteShader(v)
            GLES20.glDeleteShader(f)
            val status = IntArray(1)
            GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, status, 0)
            if (status[0] == 0) {
                GLES20.glDeleteProgram(p)
                return 0
            }
            return p
        }

        private fun compile(type: Int, src: String): Int {
            val s = GLES20.glCreateShader(type)
            GLES20.glShaderSource(s, src)
            GLES20.glCompileShader(s)
            val status = IntArray(1)
            GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, status, 0)
            if (status[0] == 0) {
                GLES20.glDeleteShader(s)
                return 0
            }
            return s
        }

        companion object {
            private const val VS_CLIP = """
                attribute vec2 aPos;
                attribute vec2 aUv;
                uniform mat4 uTexM;
                varying vec2 vUv;
                void main() {
                    gl_Position = vec4(aPos, 0.0, 1.0);
                    vUv = (uTexM * vec4(aUv, 0.0, 1.0)).xy;
                }
            """

            private const val FS_CLIP = """#extension GL_OES_EGL_image_external : require
                precision mediump float;
                uniform samplerExternalOES uTex;
                varying vec2 vUv;
                void main() { gl_FragColor = vec4(texture2D(uTex, vUv).rgb, 1.0); }
            """

            /** A soft, slightly darkened copy from the small picture (25 taps). */
            private const val FS_BACK = """
                precision mediump float;
                uniform sampler2D uTex;
                uniform vec2 uStep;
                varying vec2 vUv;
                void main() {
                    vec3 sum = vec3(0.0);
                    float total = 0.0;
                    for (int x = -2; x <= 2; x++) {
                        for (int y = -2; y <= 2; y++) {
                            float w = (3.0 - abs(float(x))) * (3.0 - abs(float(y)));
                            sum += texture2D(uTex, vUv + vec2(float(x), float(y)) * uStep).rgb * w;
                            total += w;
                        }
                    }
                    gl_FragColor = vec4(sum / total * 0.65, 1.0);
                }
            """

            private const val VS_QUAD = """
                attribute vec2 aPos;
                attribute vec2 aUv;
                attribute vec2 aOvUv;
                attribute vec2 aFxUv;
                uniform mat4 uTexM;
                uniform mat4 uFxTexM;
                uniform float uZoom;
                varying vec2 vUv;
                varying vec2 vOvUv;
                varying vec2 vFxOesUv;
                void main() {
                    gl_Position = vec4(aPos, 0.0, 1.0);
                    float z = max(1.0, uZoom);
                    vec2 zUv = (aUv - 0.5) / z + 0.5;
                    vUv = (uTexM * vec4(zUv, 0.0, 1.0)).xy;
                    vOvUv = aOvUv;
                    vFxOesUv = (uFxTexM * vec4(aFxUv, 0.0, 1.0)).xy;
                }
            """

            private fun fsComposite(
                videoIsOes: Boolean,
                look: ColorLook,
                hasFrame: Boolean,
                hasText: Boolean,
                hasParticles: Boolean,
                hasOptical: Boolean
            ): String {
                val needExt = videoIsOes || hasOptical
                val extDecl = if (needExt) "#extension GL_OES_EGL_image_external : require" else ""
                val vidSampler = if (videoIsOes) "uniform samplerExternalOES uVideoTex;" else "uniform sampler2D uVideoTex;"

                val colorFn = when (look) {
                    ColorLook.NATURAL -> ""
                    ColorLook.GLAM_BW -> """
                        float luma = dot(c.rgb, vec3(0.299, 0.587, 0.114));
                        c.rgb = vec3(clamp((luma - 0.5) * 1.18 + 0.52, 0.0, 1.0));
                    """
                    ColorLook.TEAL_ORANGE -> """
                        float lumaTO = dot(c.rgb, vec3(0.299, 0.587, 0.114));
                        vec3 shTO = vec3(0.0, 0.07, 0.10) * (1.0 - smoothstep(0.15, 0.65, lumaTO));
                        vec3 hiTO = vec3(0.10, 0.03, -0.05) * smoothstep(0.35, 0.85, lumaTO);
                        c.rgb = clamp(c.rgb + shTO + hiTO, 0.0, 1.0);
                        float lumaTO2 = dot(c.rgb, vec3(0.299, 0.587, 0.114));
                        c.rgb = clamp(mix(vec3(lumaTO2), c.rgb, 1.22), 0.0, 1.0);
                        c.rgb = clamp((c.rgb - 0.5) * 1.08 + 0.5, 0.0, 1.0);
                    """
                    ColorLook.WARM_GLOW -> """
                        c.r = clamp(c.r * 1.09 + 0.025, 0.0, 1.0);
                        c.g = clamp(c.g * 1.03 + 0.008, 0.0, 1.0);
                        c.b = clamp(c.b * 0.88, 0.0, 1.0);
                        float lumaW = dot(c.rgb, vec3(0.299, 0.587, 0.114));
                        c.rgb = clamp(mix(vec3(lumaW), c.rgb, 1.22), 0.0, 1.0);
                    """
                    ColorLook.VIBRANT -> """
                        float lumaV = dot(c.rgb, vec3(0.299, 0.587, 0.114));
                        c.rgb = clamp(mix(vec3(lumaV), c.rgb, 1.28), 0.0, 1.0);
                        c.rgb = clamp((c.rgb - 0.5) * 1.08 + 0.5, 0.0, 1.0);
                    """
                    ColorLook.VINTAGE -> """
                        float lumaVn = dot(c.rgb, vec3(0.299, 0.587, 0.114));
                        vec3 sep = vec3(
                            dot(c.rgb, vec3(0.393, 0.769, 0.189)),
                            dot(c.rgb, vec3(0.349, 0.686, 0.168)),
                            dot(c.rgb, vec3(0.272, 0.534, 0.131))
                        );
                        c.rgb = mix(c.rgb, sep, 0.35);
                        c.rgb = clamp(mix(vec3(lumaVn), c.rgb, 0.84) * 0.96 + vec3(0.03, 0.025, 0.015), 0.0, 1.0);
                    """
                }

                val partDecl = if (hasParticles) "uniform sampler2D uFxTex;" else ""
                val partCode = if (hasParticles) """
                    vec4 pfx = texture2D(uFxTex, vOvUv);
                    c.rgb = clamp(c.rgb * (1.0 - pfx.a) + pfx.rgb, 0.0, 1.0);
                """ else ""

                val optDecl = if (hasOptical) "uniform samplerExternalOES uFxOesTex; uniform float uFxOpacity;" else ""
                val optCode = if (hasOptical) """
                    if (uFxOpacity > 0.01) {
                        vec4 ofx = texture2D(uFxOesTex, vFxOesUv);
                        vec3 scr = vec3(1.0) - (vec3(1.0) - c.rgb) * (vec3(1.0) - ofx.rgb);
                        c.rgb = clamp(mix(c.rgb, scr, uFxOpacity), 0.0, 1.0);
                    }
                """ else ""

                val frameDecl = if (hasFrame) "uniform sampler2D uOverlayTex;" else ""
                val frameCode = if (hasFrame) """
                    vec4 ov = texture2D(uOverlayTex, vOvUv);
                    c.rgb = clamp(c.rgb * (1.0 - ov.a) + ov.rgb, 0.0, 1.0);
                """ else ""

                val textDecl = if (hasText) "uniform sampler2D uTextTex; uniform float uTextAlpha;" else ""
                val textCode = if (hasText) """
                    if (uTextAlpha > 0.01) {
                        vec4 tx = texture2D(uTextTex, vOvUv);
                        float ta = tx.a * uTextAlpha;
                        c.rgb = clamp(c.rgb * (1.0 - ta) + tx.rgb * uTextAlpha, 0.0, 1.0);
                    }
                """ else ""

                return """
                    $extDecl
                    precision mediump float;
                    $vidSampler
                    uniform float uFlash;
                    $partDecl
                    $optDecl
                    $frameDecl
                    $textDecl
                    varying vec2 vUv;
                    varying vec2 vOvUv;
                    varying vec2 vFxOesUv;
                    void main() {
                        vec4 c = texture2D(uVideoTex, vUv);
                        $colorFn
                        if (uFlash > 0.005) {
                            c.rgb = clamp(c.rgb + vec3(uFlash), 0.0, 1.0);
                        }
                        $partCode
                        $optCode
                        $frameCode
                        $textCode
                        gl_FragColor = vec4(c.rgb, 1.0);
                    }
                """
            }
        }
    }
}
