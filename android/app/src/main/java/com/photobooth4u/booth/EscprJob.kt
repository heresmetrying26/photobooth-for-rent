package com.photobooth4u.booth

import android.graphics.Bitmap
import android.graphics.Matrix
import java.io.ByteArrayOutputStream
import java.util.Calendar

/**
 * EXPERIMENTAL. Builds one print job in Epson's ESC/P-R raster language, the language older ink-tank
 * printers such as the Epson L120 / L210 understand, from the layout documented by Epson's open-source
 * Linux driver (epson-inkjet-printer-escpr). Written from that layout, not copied from the driver.
 *
 * One 24-bit RGB page at 360 dpi with 3 mm borders, plain paper, normal quality. No ink levels, no
 * borderless, no photo-paper settings: the printer's own driver does those and this does not.
 */
object EscprJob {
    private const val DPI = 360
    private const val BORDER = 42                       // 3 mm at 360 dpi

    private fun bytes(vararg v: Int) = ByteArray(v.size) { v[it].toByte() }
    private fun be16(v: Int) = bytes(v shr 8, v)
    private fun be32(v: Int) = bytes(v ushr 24, v shr 16, v shr 8, v)
    private fun ascii(s: String) = s.toByteArray(Charsets.ISO_8859_1)

    private fun ByteArrayOutputStream.put(vararg parts: ByteArray) { for (p in parts) write(p) }

    /** Page size in 1/360 inch for a sheet widthMm x heightMm; the feed is always portrait (short side first). */
    fun paperPixels(widthMm: Double, heightMm: Double): Pair<Int, Int> {
        val w = Math.round(minOf(widthMm, heightMm) / 25.4 * DPI).toInt()
        val h = Math.round(maxOf(widthMm, heightMm) / 25.4 * DPI).toInt()
        return w to h
    }

    fun build(
        src: Bitmap,
        widthMm: Double,
        heightMm: Double,
        mono: Boolean,
        borderless: Boolean = false,
        photoMedia: Boolean = false,
        draft: Boolean = false,
        brightness: Int = 0
    ): ByteArray = build(src, widthMm, heightMm, mono, borderless, photoMedia, draft, PrintColorAdj(brightness = brightness))

    fun build(
        src: Bitmap,
        widthMm: Double,
        heightMm: Double,
        mono: Boolean,
        borderless: Boolean = false,
        photoMedia: Boolean = false,
        draft: Boolean = false,
        adj: PrintColorAdj = PrintColorAdj(),
        epsonBorderless: Boolean = false
    ): ByteArray {
        // Borderless the way Epson's own driver sends it (epson-inkjet-printer-escpr, lib/epson-escpr-media.h, 360 dpi): the sheet size
        // is the table's size, the page area starts 36 px left of and 42 px above the sheet (negative margins) and is 72 px wider and
        // 112 px taller than the sheet, so the printer prints a little past every edge. Only for the sheet sizes below, only when asked
        // for (printEscpr: Epson L-series over Wi-Fi). Any other job keeps the earlier layout (the USB L8050 / L3210 path is untouched).
        val ep = if (borderless && epsonBorderless) epsonBorderlessPaper(widthMm, heightMm) else null
        val (paperW, paperH) = ep ?: paperPixels(widthMm, heightMm)
        val border = if (borderless) 0 else BORDER
        val areaW = if (ep != null) paperW + BL_EXTRA_W else paperW - 2 * border
        val areaH = if (ep != null) paperH + BL_EXTRA_H else paperH - 2 * border
        val marginTop = if (ep != null) -BL_TOP else border
        val marginLeft = if (ep != null) -BL_LEFT else border
        require(areaW > 0 && areaH > 0) { "Sheet too small" }

        // Turn a landscape picture to match the portrait feed, then fit it to the printable area.
        val needsRotate = (src.width > src.height) != (areaW > areaH)
        val rotatedSrc: Bitmap
        val shouldRecycleRotated: Boolean
        if (needsRotate) {
            rotatedSrc = Bitmap.createBitmap(src, 0, 0, src.width, src.height, Matrix().apply { postRotate(90f) }, true)
            shouldRecycleRotated = (rotatedSrc !== src)
        } else {
            rotatedSrc = src
            shouldRecycleRotated = false
        }
        val bmp = if (ep != null) {
            epsonBleedPage(rotatedSrc, paperW, paperH, areaW, areaH)
        } else if (rotatedSrc.width == areaW && rotatedSrc.height == areaH) {
            rotatedSrc
        } else {
            Bitmap.createScaledBitmap(rotatedSrc, areaW, areaH, true)
        }
        if (shouldRecycleRotated) {
            try { rotatedSrc.recycle() } catch (_: Exception) {}
        }

        val out = ByteArrayOutputStream()
        // ── job start ──
        out.put(bytes(0x00, 0x00, 0x00, 0x1B, 0x01), ascii("@EJL 1284.4\n@EJL     \n"))         // leave IEEE-1284.4 packet mode
        out.put(bytes(0x1B, 0x40))                                                              // initialise
        out.put(bytes(0x1B, 0x28, 0x52, 0x08, 0x00, 0x00), ascii("REMOTE1"))                    // enter remote mode
        val now = Calendar.getInstance()
        out.put(bytes(0x54, 0x49, 0x08, 0x00, 0x00), be16(now.get(Calendar.YEAR)),
            bytes(now.get(Calendar.MONTH) + 1, now.get(Calendar.DAY_OF_MONTH), now.get(Calendar.HOUR_OF_DAY),
                now.get(Calendar.MINUTE), now.get(Calendar.SECOND)))                           // TI: time
        out.put(bytes(0x4A, 0x53, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00))                          // JS: job start
        out.put(bytes(0x4A, 0x48, 0x0E, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00), ascii("ESCPRLib")) // JH
        out.put(bytes(0x48, 0x44, 0x03, 0x00, 0x00, 0x03, 0x04))                                // HD: host (linux)
        out.put(bytes(0x50, 0x50, 0x03, 0x00, 0x00, 0x01, 0xFF))                                // PP: any paper source
        out.put(bytes(0x1B, 0x00, 0x00, 0x00))                                                  // leave remote mode
        out.put(bytes(0x1B, 0x28, 0x52, 0x06, 0x00, 0x00), ascii("ESCPR"))                      // ESC/P-R mode
        // print quality: media type, quality (0x00 draft, 0x01 normal), colour/mono.
        // Media type ids are Epson's (lib/epson-escpr-media.h): 0x00 plain, 0x0B Premium Glossy Photo Paper. The L805's own driver file
        // allows borderless only on its photo papers (not plain), and 0x01 ("360 dpi ink jet paper", sent before) is not a paper it has:
        // with it the printer stayed in its bordered mode and started the picture 3 mm inside the sheet whatever the margins said.
        // The Epson borderless job therefore goes out as Premium Glossy. Other jobs keep the earlier values.
        val media = if (ep != null) MEDIA_PREMIUM_GLOSSY else if (photoMedia || borderless) 0x01 else 0x00
        val quality = if (draft) 0x00 else 0x01
        out.put(bytes(0x1B, 0x71, 0x09, 0x00, 0x00, 0x00), ascii("setq"),
            bytes(media, quality, if (mono) 1 else 0, 0, 0, 0, 0x00, 0x00, 0x00))
        if (ep != null) {
            // seti and chku, as Epson's Linux driver sends them before the job. Without them the L805 ignored the negative margins and
            // started the picture 3 mm inside the sheet (tried on an L805 with 4 variants: the full-bleed / media remote commands of
            // Epson's Windows driver changed nothing, these two put the picture on the sheet edge to edge).
            out.put(bytes(0x1B, 0x71, 0x0A, 0x00, 0x00, 0x00), ascii("seti"), ByteArray(10))
            out.put(bytes(0x1B, 0x75, 0x02, 0x00, 0x00, 0x00), ascii("chku"), bytes(0x01, 0x01))
        }
        // job: page size and printable area, 360 dpi, bidirectional
        out.put(bytes(0x1B, 0x6A, 0x16, 0x00, 0x00, 0x00), ascii("setj"),
            be32(paperW), be32(paperH), be16(marginTop), be16(marginLeft), be32(areaW), be32(areaH), bytes(0x00, 0x00))
        // ── page ──
        out.put(bytes(0x1B, 0x70, 0x00, 0x00, 0x00, 0x00), ascii("sttp"))
        out.put(bytes(0x1B, 0x70, 0x01, 0x00, 0x00, 0x00), ascii("setn"), bytes(0x01))
        val bOff = (adj.brightness.coerceIn(-100, 100) * 2.55).toInt()
        val rOff = bOff + (adj.red.coerceIn(-100, 100) * 2.55).toInt()
        val gOff = bOff + (adj.green.coerceIn(-100, 100) * 2.55).toInt()
        val bOff2 = bOff + (adj.blue.coerceIn(-100, 100) * 2.55).toInt()
        val px = IntArray(areaW)
        val row = ByteArray(areaW * 3)
        for (y in 0 until areaH) {
            bmp.getPixels(px, 0, areaW, 0, y, areaW, 1)
            var white = true
            for (x in 0 until areaW) {
                val c = px[x]
                var r = (c shr 16) and 0xFF
                var g = (c shr 8) and 0xFF
                var b = c and 0xFF
                if (mono) { val l = (0.299 * r + 0.587 * g + 0.114 * b).toInt(); r = l; g = l; b = l }
                if (!adj.isNoop) {
                    r = (r + rOff).coerceIn(0, 255)
                    g = (g + gOff).coerceIn(0, 255)
                    b = (b + bOff2).coerceIn(0, 255)
                }
                row[x * 3] = r.toByte(); row[x * 3 + 1] = g.toByte(); row[x * 3 + 2] = b.toByte()
                if (r != 0xFF || g != 0xFF || b != 0xFF) white = false
            }
            if (white) continue                                                                 // blank rows are skipped
            val rle = packBits(row, 3)
            val useRle = rle.size < row.size
            val data = if (useRle) rle else row
            val len = 7 + data.size
            out.put(bytes(0x1B, 0x64), bytes(len, len shr 8, len shr 16, len shr 24),
                ascii("dsnd"), be16(0), be16(y), bytes(if (useRle) 1 else 0), be16(data.size), data)
        }
        // ── page end, job end ──
        out.put(bytes(0x1B, 0x70, 0x01, 0x00, 0x00, 0x00), ascii("endp"), bytes(0x00))
        out.put(bytes(0x1B, 0x6A, 0x00, 0x00, 0x00, 0x00), ascii("endj"))
        out.put(bytes(0x1B, 0x40))
        out.put(bytes(0x1B, 0x28, 0x52, 0x08, 0x00, 0x00), ascii("REMOTE1"))
        out.put(bytes(0x4A, 0x45, 0x01, 0x00, 0x00))                                            // JE: job end
        out.put(bytes(0x1B, 0x00, 0x00, 0x00))
        if (bmp !== src) {
            try { bmp.recycle() } catch (_: Exception) {}
        }
        return out.toByteArray()
    }

    const val MEDIA_PLAIN = 0x00
    const val MEDIA_MATTE = 0x05
    const val MEDIA_PREMIUM_GLOSSY = 0x0B     // EPS_MTID_PGPHOTO (High-Gloss / Premium Glossy)
    const val MEDIA_SEMI_GLOSS = 0x0C
    const val MEDIA_EPSON_GLOSSY = 0x34       // Epson Photo Paper Glossy (L8050 Windows driver setq byte 0)

    private const val BL_LEFT = 36                    // borderless: the page area starts this far left of the sheet (360 dpi)
    private const val BL_TOP = 42                     // ... and this far above it
    private const val BL_EXTRA_W = 72                 // ... and is this much wider than the sheet (36 each side)
    private const val BL_EXTRA_H = 112                // ... and this much taller (42 above, 70 below)

    /**
     * Explicit ESC/P-R parameters for L8050 & wireless diagnostics (port 9100): lets the tester
     * compare 360 vs 720 dpi, quality 0/1/2 (Draft/Standard/High), media codes (0x34 Epson Glossy,
     * 0x0B Premium Glossy, 0x0C Semi-Gloss, 0x05 Matte, 0x00 Plain), and L8050 vs L805 borderless geometry.
     *
     * [rhv2] enables ESC/P-R2 RHV2 compression (`bsnd` 16-row bands, `setq[6]=0x03`, `seti[0]=0x01`,
     * `setn=0x00`) required by printers like the Epson EcoTank L8050 (`*ESCPRCompression: 3, 16`).
     */
    data class Config(
        val dpi: Int = 360,
        val mediaCode: Int = MEDIA_EPSON_GLOSSY,
        val qualityCode: Int = 2,                     // 0 draft, 1 standard, 2 high
        val borderless: Boolean = true,
        val l8050Geo: Boolean = true,
        val sendSetiChku: Boolean = true,
        val mono: Boolean = false,
        val adj: PrintColorAdj = PrintColorAdj(),
        val sendSetm: Boolean = false,
        val rhv2: Boolean = false
    )

    private const val STREAM_STRIP_H = 64

    /**
     * Builds an ESC/P-R job with explicit dpi (360 or 720), media byte, quality byte, and geometry.
     * For L8050 4x6 borderless (tools/epson-l8050/README.md):
     *   720 dpi -> sheet 2880x4320, area 3032x4400, origin top -22, left -76, setj res byte 0x01
     *   360 dpi -> sheet 1440x2160, area 1516x2200, origin top -11, left -38, setj res byte 0x00
     */
    fun buildWithConfig(src: Bitmap, widthMm: Double, heightMm: Double, cfg: Config): ByteArray {
        val out = ByteArrayOutputStream()
        streamWithConfig(src, widthMm, heightMm, cfg) { buf, len -> out.write(buf, 0, len) }
        return out.toByteArray()
    }

    /**
     * Streams an ESC/P-R job directly into [writeChunk] in <=64 KB chunks using a seam-free 64-row
     * strip renderer (~0.8 MB bitmap RAM at 720 dpi instead of ~53 MB full-page + ~80 MB output buffer).
     *
     * [writeChunk] receives a reusable buffer and byte length and must consume bytes before returning.
     * Returns total bytes streamed.
     */
    fun streamWithConfig(
        src: Bitmap,
        widthMm: Double,
        heightMm: Double,
        cfg: Config,
        writeChunk: (ByteArray, Int) -> Unit
    ): Long {
        val useDpi = if (cfg.dpi >= 720) 720 else 360
        val scale = useDpi / 360
        val shortMm = minOf(widthMm, heightMm)
        val longMm = maxOf(widthMm, heightMm)
        val is4x6 = Math.abs(shortMm - 101.6) <= 1.5 && Math.abs(longMm - 152.4) <= 1.5

        val paperW: Int
        val paperH: Int
        val areaW: Int
        val areaH: Int
        val marginTop: Int
        val marginLeft: Int
        val blLeft: Int
        val blTop: Int
        val useBleed: Boolean

        val ep = if (cfg.borderless) epsonBorderlessPaper(widthMm, heightMm) else null
        if (cfg.borderless && cfg.l8050Geo && is4x6) {
            paperW = 1440 * scale
            paperH = 2160 * scale
            blLeft = 38 * scale                       // 76 at 720 dpi, 38 at 360 dpi
            blTop = 11 * scale                        // 22 at 720 dpi, 11 at 360 dpi
            areaW = 1516 * scale                      // 3032 at 720 dpi, 1516 at 360 dpi
            areaH = 2200 * scale                      // 4400 at 720 dpi, 2200 at 360 dpi
            marginTop = -blTop
            marginLeft = -blLeft
            useBleed = true
        } else if (cfg.borderless) {
            val baseW = ep?.first ?: Math.round(shortMm / 25.4 * 360).toInt()
            val baseH = ep?.second ?: Math.round(longMm / 25.4 * 360).toInt()
            paperW = baseW * scale
            paperH = baseH * scale
            blLeft = BL_LEFT * scale
            blTop = BL_TOP * scale
            areaW = (baseW + BL_EXTRA_W) * scale
            areaH = (baseH + BL_EXTRA_H) * scale
            marginTop = -blTop
            marginLeft = -blLeft
            useBleed = true
        } else {
            paperW = Math.round(shortMm / 25.4 * useDpi).toInt()
            paperH = Math.round(longMm / 25.4 * useDpi).toInt()
            val border = BORDER * scale
            areaW = paperW - 2 * border
            areaH = paperH - 2 * border
            marginTop = border
            marginLeft = border
            blLeft = 0
            blTop = 0
            useBleed = false
        }
        require(areaW > 0 && areaH > 0) { "Sheet too small" }

        val l = if (useBleed) blLeft.coerceIn(0, areaW - paperW) else 0
        val t = if (useBleed) blTop.coerceIn(0, areaH - paperH) else 0
        val dstW = if (useBleed) paperW else areaW
        val dstH = if (useBleed) paperH else areaH
        val rEdge = l + dstW
        val bEdge = t + dstH

        val needsRotate = (src.width > src.height) != (areaW > areaH)
        val rotW = if (needsRotate) src.height else src.width
        val rotH = if (needsRotate) src.width else src.height
        val sx = dstW.toFloat() / rotW
        val sy = dstH.toFloat() / rotH

        val chunk = ByteArray(65536)
        var chunkPos = 0
        var totalBytes = 0L
        fun flushChunk() {
            if (chunkPos > 0) {
                writeChunk(chunk, chunkPos)
                totalBytes += chunkPos
                chunkPos = 0
            }
        }
        fun emit(b: ByteArray, off: Int = 0, len: Int = b.size) {
            var p = off
            var rem = len
            while (rem > 0) {
                val space = chunk.size - chunkPos
                if (space == 0) { flushChunk(); continue }
                val n = minOf(space, rem)
                System.arraycopy(b, p, chunk, chunkPos, n)
                chunkPos += n
                p += n
                rem -= n
            }
        }

        // ── job start header ──
        val hdr = ByteArrayOutputStream(256)
        hdr.put(bytes(0x00, 0x00, 0x00, 0x1B, 0x01), ascii("@EJL 1284.4\n@EJL     \n"))
        hdr.put(bytes(0x1B, 0x40))
        hdr.put(bytes(0x1B, 0x28, 0x52, 0x08, 0x00, 0x00), ascii("REMOTE1"))
        val now = Calendar.getInstance()
        hdr.put(bytes(0x54, 0x49, 0x08, 0x00, 0x00), be16(now.get(Calendar.YEAR)),
            bytes(now.get(Calendar.MONTH) + 1, now.get(Calendar.DAY_OF_MONTH), now.get(Calendar.HOUR_OF_DAY),
                now.get(Calendar.MINUTE), now.get(Calendar.SECOND)))
        hdr.put(bytes(0x4A, 0x53, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00))
        hdr.put(bytes(0x4A, 0x48, 0x0E, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00), ascii("ESCPRLib"))
        hdr.put(bytes(0x48, 0x44, 0x03, 0x00, 0x00, 0x03, 0x04))
        hdr.put(bytes(0x50, 0x50, 0x03, 0x00, 0x00, 0x01, 0xFF))
        hdr.put(bytes(0x1B, 0x00, 0x00, 0x00))
        hdr.put(bytes(0x1B, 0x28, 0x52, 0x06, 0x00, 0x00), ascii("ESCPR"))

        val media = cfg.mediaCode.coerceIn(0, 0xFF)
        val quality = cfg.qualityCode.coerceIn(0, 2)
        // Byte 6 is colorPlane (cp):
        //   0x00 = EPS_CP_FULLCOLOR (24-bit RGB dsnd scanlines)
        //   0x03 = RHV2 compressed 16-row bsnd bands (required by ESC/P-R2 models like L8050).
        // Keep setq[2]=0x00 for RHV2 even in mono mode and render luminance-equal RGBX pixels
        // so all 4 RHV2 channels follow the verified RGBX encoding.
        hdr.put(bytes(0x1B, 0x71, 0x09, 0x00, 0x00, 0x00), ascii("setq"),
            bytes(media, quality, if (!cfg.rhv2 && cfg.mono) 1 else 0, 0, 0, 0, if (cfg.rhv2) 0x03 else 0x00, 0x00, 0x00))
        if (cfg.rhv2) {
            // ESC/P-R2 (libescpr2 clsPrvCmdSeti): bit 1 of seti[0]=0x01 is ALWAYS sent for RHV2 jobs.
            hdr.put(bytes(0x1B, 0x71, 0x0A, 0x00, 0x00, 0x00), ascii("seti"),
                bytes(0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0))
            // Captured from the real Windows "EPSON L8050 Series" driver (every paper type, 360 + 720 dpi):
            // seti(0x71) -> seti(0x6d)=00 -> setm(0a bl 00 63 00 00 00) -> chku(01 00) -> setj.
            if (is4x6) {
                hdr.put(bytes(0x1B, 0x6D, 0x01, 0x00, 0x00, 0x00), ascii("seti"), bytes(0x00))
                hdr.put(bytes(0x1B, 0x6D, 0x07, 0x00, 0x00, 0x00), ascii("setm"),
                    bytes(0x0A, if (cfg.borderless) 0x01 else 0x00, 0x00, 0x63, 0x00, 0x00, 0x00))
            }
            hdr.put(bytes(0x1B, 0x75, 0x02, 0x00, 0x00, 0x00), ascii("chku"), bytes(0x01, 0x00))
        } else if (cfg.borderless && cfg.sendSetiChku) {
            // Standard epson-inkjet-printer-escpr dsnd borderless handshake:
            //   0x71 seti = all zeros (keeps the printer's built-in 6-ink sRGB color engine active)
            //   0x75 chku = 01 01 (enables negative-margin borderless in dsnd mode)
            hdr.put(bytes(0x1B, 0x71, 0x0A, 0x00, 0x00, 0x00), ascii("seti"), ByteArray(10))
            hdr.put(bytes(0x1B, 0x75, 0x02, 0x00, 0x00, 0x00), ascii("chku"), bytes(0x01, 0x01))
        }
        if (cfg.sendSetm && !cfg.rhv2 && is4x6) {
            // Optional 4x6 media-mode command (0x0A = 4x6 media size ID, byte 1 = borderless flag) for diagnostic A/B testing only.
            hdr.put(bytes(0x1B, 0x6D, 0x01, 0x00, 0x00, 0x00), ascii("seti"), bytes(0x00))
            hdr.put(bytes(0x1B, 0x6D, 0x07, 0x00, 0x00, 0x00), ascii("setm"),
                bytes(0x0A, if (cfg.borderless) 0x01 else 0x00, 0x00, 0x63, 0x00, 0x00, 0x00))
        }
        val resByte = if (useDpi >= 720) 0x01 else 0x00
        hdr.put(bytes(0x1B, 0x6A, 0x16, 0x00, 0x00, 0x00), ascii("setj"),
            be32(paperW), be32(paperH), be16(marginTop), be16(marginLeft), be32(areaW), be32(areaH), bytes(resByte, 0x00))
        hdr.put(bytes(0x1B, 0x70, 0x00, 0x00, 0x00, 0x00), ascii("sttp"))
        if (cfg.rhv2) {
            // Page-level setq the Windows L8050 driver sends after sttp (byte 2: 0x13 plain paper, 0x06 every photo paper).
            hdr.put(bytes(0x1B, 0x70, 0x0C, 0x00, 0x00, 0x00), ascii("setq"),
                bytes(0x00, 0x03, if (media == 0x00) 0x13 else 0x06, 0x00, 0xDC, 0, 0, 0, 0, 0, 0, 0))
        }
        hdr.put(bytes(0x1B, 0x70, 0x01, 0x00, 0x00, 0x00), ascii("setn"), bytes(if (cfg.rhv2) 0x00 else 0x01))
        emit(hdr.toByteArray())

        // ── seam-free streaming strip rendering ──
        val stripBmp = Bitmap.createBitmap(areaW, minOf(STREAM_STRIP_H, areaH), Bitmap.Config.ARGB_8888)
        try {
            val stripCanvas = android.graphics.Canvas(stripBmp)
            val paint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
            val matrix = Matrix()

            fun fillHorizBleed(linePx: IntArray) {
                if (!useBleed) return
                val lv = linePx[l]
                for (x in 0 until l) linePx[x] = lv
                val rv = linePx[rEdge - 1]
                for (x in rEdge until areaW) linePx[x] = rv
            }

            fun drawSheetSlice(yOffsetInStrip: Float, clipTop: Int, clipBot: Int) {
                stripCanvas.save()
                stripCanvas.clipRect(l, clipTop, rEdge, clipBot)
                stripCanvas.drawColor(android.graphics.Color.WHITE)
                matrix.reset()
                if (needsRotate) {
                    matrix.postRotate(90f)
                    matrix.postTranslate(src.height.toFloat(), 0f)
                }
                matrix.postScale(sx, sy)
                matrix.postTranslate(l.toFloat(), yOffsetInStrip)
                stripCanvas.drawBitmap(src, matrix, paint)
                stripCanvas.restore()
            }

            val topEdgePx = if (useBleed && t > 0) {
                drawSheetSlice(0f, 0, 1)
                IntArray(areaW).also {
                    stripBmp.getPixels(it, l, areaW, l, 0, dstW, 1)
                    fillHorizBleed(it)
                }
            } else null
            val bottomEdgePx = if (useBleed && bEdge < areaH) IntArray(areaW) else null

            val adj = cfg.adj
            val bOff = (adj.brightness.coerceIn(-100, 100) * 2.55).toInt()
            val rOff = bOff + (adj.red.coerceIn(-100, 100) * 2.55).toInt()
            val gOff = bOff + (adj.green.coerceIn(-100, 100) * 2.55).toInt()
            val bOff2 = bOff + (adj.blue.coerceIn(-100, 100) * 2.55).toInt()
            val px = IntArray(areaW)

            if (cfg.rhv2) {
                // ESC/P-R2 16-row RHV2 band streaming (bit-exact with epson-inkjet-printer-escpr2 RGBXVip2Rhv2Compress).
                val alignedW = (areaW + 7) and 7.inv()
                val bandSamplesMax = alignedW * 16
                val bandR = ByteArray(bandSamplesMax) { 0xFF.toByte() }
                val bandG = ByteArray(bandSamplesMax) { 0xFF.toByte() }
                val bandB = ByteArray(bandSamplesMax) { 0xFF.toByte() }
                val bandX = ByteArray(bandSamplesMax)
                val compR = ByteArray(bandSamplesMax + 16)
                val compG = ByteArray(bandSamplesMax + 16)
                val compB = ByteArray(bandSamplesMax + 16)
                val compX = ByteArray(bandSamplesMax + 16)
                val bsndHdr = ByteArray(44)
                bsndHdr[0] = 0x1B
                bsndHdr[1] = 0x64
                bsndHdr[6] = 'b'.code.toByte()
                bsndHdr[7] = 's'.code.toByte()
                bsndHdr[8] = 'n'.code.toByte()
                bsndHdr[9] = 'd'.code.toByte()
                // subheader[1..2] = BE16(areaW), subheader[7] = 0x01
                bsndHdr[11] = ((areaW shr 8) and 0xFF).toByte()
                bsndHdr[12] = (areaW and 0xFF).toByte()
                bsndHdr[17] = 0x01
                val zeroPad = ByteArray(8)

                var bandY0 = 0
                var bandRow = 0
                var bandWhite = true

                fun flushRhv2Band() {
                    if (bandRow <= 0) return
                    if (!bandWhite) {
                        val n = alignedW * bandRow
                        val lenR = rhv2CompressChannel(bandR, n, compR)
                        val lenG = rhv2CompressChannel(bandG, n, compG)
                        val lenB = rhv2CompressChannel(bandB, n, compB)
                        val lenX = rhv2CompressChannel(bandX, n, compX)
                        val pR = (lenR + 7) and 7.inv()
                        val pG = (lenG + 7) and 7.inv()
                        val pB = (lenB + 7) and 7.inv()
                        val pX = (lenX + 7) and 7.inv()
                        val totalLen = 18 + 16 + pR + pG + pB + pX
                        bsndHdr[2] = (totalLen and 0xFF).toByte()
                        bsndHdr[3] = ((totalLen shr 8) and 0xFF).toByte()
                        bsndHdr[4] = ((totalLen shr 16) and 0xFF).toByte()
                        bsndHdr[5] = ((totalLen shr 24) and 0xFF).toByte()
                        bsndHdr[10] = bandRow.toByte()
                        bsndHdr[13] = ((bandY0 ushr 24) and 0xFF).toByte()
                        bsndHdr[14] = ((bandY0 ushr 16) and 0xFF).toByte()
                        bsndHdr[15] = ((bandY0 ushr 8) and 0xFF).toByte()
                        bsndHdr[16] = (bandY0 and 0xFF).toByte()
                        fun putBe32(pos: Int, v: Int) {
                            bsndHdr[pos] = ((v ushr 24) and 0xFF).toByte()
                            bsndHdr[pos + 1] = ((v ushr 16) and 0xFF).toByte()
                            bsndHdr[pos + 2] = ((v ushr 8) and 0xFF).toByte()
                            bsndHdr[pos + 3] = (v and 0xFF).toByte()
                        }
                        putBe32(28, lenR); putBe32(32, lenG); putBe32(36, lenB); putBe32(40, lenX)
                        emit(bsndHdr, 0, 44)
                        emit(compR, 0, lenR); if (pR > lenR) emit(zeroPad, 0, pR - lenR)
                        emit(compG, 0, lenG); if (pG > lenG) emit(zeroPad, 0, pG - lenG)
                        emit(compB, 0, lenB); if (pB > lenB) emit(zeroPad, 0, pB - lenB)
                        emit(compX, 0, lenX); if (pX > lenX) emit(zeroPad, 0, pX - lenX)
                    }
                    bandY0 += bandRow
                    bandRow = 0
                    bandWhite = true
                }

                fun pushRhv2Row(y: Int, linePx: IntArray) {
                    val rowOff = bandRow * alignedW
                    var rowWhite = true
                    for (x in 0 until areaW) {
                        val c = linePx[x]
                        var r = (c shr 16) and 0xFF
                        var g = (c shr 8) and 0xFF
                        var b = c and 0xFF
                        if (cfg.mono) { val lum = (0.299 * r + 0.587 * g + 0.114 * b).toInt(); r = lum; g = lum; b = lum }
                        if (!adj.isNoop) {
                            r = (r + rOff).coerceIn(0, 255)
                            g = (g + gOff).coerceIn(0, 255)
                            b = (b + bOff2).coerceIn(0, 255)
                        }
                        bandR[rowOff + x] = r.toByte()
                        bandG[rowOff + x] = g.toByte()
                        bandB[rowOff + x] = b.toByte()
                        if (r != 0xFF || g != 0xFF || b != 0xFF) rowWhite = false
                    }
                    for (x in areaW until alignedW) {
                        bandR[rowOff + x] = 0xFF.toByte()
                        bandG[rowOff + x] = 0xFF.toByte()
                        bandB[rowOff + x] = 0xFF.toByte()
                    }
                    if (!rowWhite) bandWhite = false
                    bandRow++
                    if (bandRow == 16 || y == areaH - 1) flushRhv2Band()
                }

                var y0 = 0
                while (y0 < areaH) {
                    val sh = minOf(stripBmp.height, areaH - y0)
                    val ovTop = maxOf(0, t - y0)
                    val ovBot = minOf(sh, bEdge - y0)
                    if (ovTop < ovBot) {
                        drawSheetSlice((t - y0).toFloat(), ovTop, ovBot)
                    }
                    for (ry in 0 until sh) {
                        val y = y0 + ry
                        when {
                            y < t && topEdgePx != null -> pushRhv2Row(y, topEdgePx)
                            y >= bEdge && bottomEdgePx != null -> pushRhv2Row(y, bottomEdgePx)
                            else -> {
                                stripBmp.getPixels(px, l, areaW, l, ry, dstW, 1)
                                fillHorizBleed(px)
                                if (bottomEdgePx != null && y == bEdge - 1) {
                                    System.arraycopy(px, 0, bottomEdgePx, 0, areaW)
                                }
                                pushRhv2Row(y, px)
                            }
                        }
                    }
                    y0 += sh
                }
            } else {
                val row = ByteArray(areaW * 3)
                val rleBuf = ByteArray(areaW * 3)
                val dsndHdr = ByteArray(17)
                dsndHdr[0] = 0x1B
                dsndHdr[1] = 0x64
                dsndHdr[6] = 'd'.code.toByte()
                dsndHdr[7] = 's'.code.toByte()
                dsndHdr[8] = 'n'.code.toByte()
                dsndHdr[9] = 'd'.code.toByte()
                dsndHdr[10] = 0
                dsndHdr[11] = 0

                fun emitRow(y: Int, linePx: IntArray) {
                    var white = true
                    for (x in 0 until areaW) {
                        val c = linePx[x]
                        var r = (c shr 16) and 0xFF
                        var g = (c shr 8) and 0xFF
                        var b = c and 0xFF
                        if (cfg.mono) { val lum = (0.299 * r + 0.587 * g + 0.114 * b).toInt(); r = lum; g = lum; b = lum }
                        if (!adj.isNoop) {
                            r = (r + rOff).coerceIn(0, 255)
                            g = (g + gOff).coerceIn(0, 255)
                            b = (b + bOff2).coerceIn(0, 255)
                        }
                        val o = x * 3
                        row[o] = r.toByte(); row[o + 1] = g.toByte(); row[o + 2] = b.toByte()
                        if (r != 0xFF || g != 0xFF || b != 0xFF) white = false
                    }
                    if (white) return
                    val rleLen = packBitsInto(row, 3, rleBuf)
                    val useRle = rleLen in 1 until row.size
                    val data = if (useRle) rleBuf else row
                    val dataLen = if (useRle) rleLen else row.size
                    val len = 7 + dataLen
                    dsndHdr[2] = (len and 0xFF).toByte()
                    dsndHdr[3] = ((len shr 8) and 0xFF).toByte()
                    dsndHdr[4] = ((len shr 16) and 0xFF).toByte()
                    dsndHdr[5] = ((len shr 24) and 0xFF).toByte()
                    dsndHdr[12] = ((y shr 8) and 0xFF).toByte()
                    dsndHdr[13] = (y and 0xFF).toByte()
                    dsndHdr[14] = if (useRle) 1 else 0
                    dsndHdr[15] = ((dataLen shr 8) and 0xFF).toByte()
                    dsndHdr[16] = (dataLen and 0xFF).toByte()
                    emit(dsndHdr, 0, 17)
                    emit(data, 0, dataLen)
                }

                var y0 = 0
                while (y0 < areaH) {
                    val sh = minOf(stripBmp.height, areaH - y0)
                    val ovTop = maxOf(0, t - y0)
                    val ovBot = minOf(sh, bEdge - y0)
                    if (ovTop < ovBot) {
                        drawSheetSlice((t - y0).toFloat(), ovTop, ovBot)
                    }
                    for (ry in 0 until sh) {
                        val y = y0 + ry
                        when {
                            y < t && topEdgePx != null -> emitRow(y, topEdgePx)
                            y >= bEdge && bottomEdgePx != null -> emitRow(y, bottomEdgePx)
                            else -> {
                                stripBmp.getPixels(px, l, areaW, l, ry, dstW, 1)
                                fillHorizBleed(px)
                                if (bottomEdgePx != null && y == bEdge - 1) {
                                    System.arraycopy(px, 0, bottomEdgePx, 0, areaW)
                                }
                                emitRow(y, px)
                            }
                        }
                    }
                    y0 += sh
                }
            }

            // ── page end, job end ──
            val trl = ByteArrayOutputStream(64)
            trl.put(bytes(0x1B, 0x70, 0x01, 0x00, 0x00, 0x00), ascii("endp"), bytes(0x00))
            trl.put(bytes(0x1B, 0x6A, 0x00, 0x00, 0x00, 0x00), ascii("endj"))
            trl.put(bytes(0x1B, 0x40))
            trl.put(bytes(0x1B, 0x28, 0x52, 0x08, 0x00, 0x00), ascii("REMOTE1"))
            // LD (Load Default, as libescpr2 SendEndJob & the Windows L8050 driver end a job). The plain RGB (dsnd) L8050 job
            // ends without it, exactly as the November rainbow-fix job (Android 1.2.15) that printed on clients' L8050s over USB.
            if (cfg.rhv2 || !cfg.l8050Geo) trl.put(bytes(0x4C, 0x44, 0x00, 0x00))
            trl.put(bytes(0x4A, 0x45, 0x01, 0x00, 0x00))
            trl.put(bytes(0x1B, 0x00, 0x00, 0x00))
            emit(trl.toByteArray())
            flushChunk()
            return totalBytes
        } finally {
            try { stripBmp.recycle() } catch (_: Exception) {}
        }
    }

    // Huffman length and code tables extracted from Epson libescpr2 RHV2Comp (.rodata).
    private val RHV2_LENG = intArrayOf(
        3, 3, 4, 4, 6, 6, 6, 6, 7, 7, 7, 7, 7, 7, 7, 7,
        9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9,
        11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
        11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        7, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13,
        13, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
        11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11, 11,
        11, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9,
        9, 7, 7, 7, 7, 7, 7, 7, 7, 6, 6, 6, 6, 4, 4, 3
    )

    private val RHV2_CODE = intArrayOf(
        0x5, 0x4, 0xA, 0xE, 0x21, 0x29, 0x31, 0x39, 0x43, 0x4B, 0x53, 0x5B, 0x63, 0x6B, 0x73, 0x7B,
        0x107, 0x117, 0x127, 0x137, 0x147, 0x157, 0x167, 0x177, 0x187, 0x197, 0x1A7, 0x1B7, 0x1C7, 0x1D7, 0x1E7, 0x1F7,
        0x40F, 0x42F, 0x44F, 0x46F, 0x48F, 0x4AF, 0x4CF, 0x4EF, 0x50F, 0x52F, 0x54F, 0x56F, 0x58F, 0x5AF, 0x5CF, 0x5EF,
        0x60F, 0x62F, 0x64F, 0x66F, 0x68F, 0x6AF, 0x6CF, 0x6EF, 0x70F, 0x72F, 0x74F, 0x76F, 0x78F, 0x7AF, 0x7CF, 0x7EF,
        0x101F, 0x105F, 0x109F, 0x10DF, 0x111F, 0x115F, 0x119F, 0x11DF, 0x121F, 0x125F, 0x129F, 0x12DF, 0x131F, 0x135F, 0x139F, 0x13DF,
        0x141F, 0x145F, 0x149F, 0x14DF, 0x151F, 0x155F, 0x159F, 0x15DF, 0x161F, 0x165F, 0x169F, 0x16DF, 0x171F, 0x175F, 0x179F, 0x17DF,
        0x181F, 0x185F, 0x189F, 0x18DF, 0x191F, 0x195F, 0x199F, 0x19DF, 0x1A1F, 0x1A5F, 0x1A9F, 0x1ADF, 0x1B1F, 0x1B5F, 0x1B9F, 0x1BDF,
        0x1C1F, 0x1C5F, 0x1C9F, 0x1CDF, 0x1D1F, 0x1D5F, 0x1D9F, 0x1DDF, 0x1E1F, 0x1E5F, 0x1E9F, 0x1EDF, 0x1F1F, 0x1F5F, 0x1F9F, 0x1FDF,
        0x3F, 0x1F, 0x5F, 0x9F, 0xDF, 0x11F, 0x15F, 0x19F, 0x1DF, 0x21F, 0x25F, 0x29F, 0x2DF, 0x31F, 0x35F, 0x39F,
        0x3DF, 0x41F, 0x45F, 0x49F, 0x4DF, 0x51F, 0x55F, 0x59F, 0x5DF, 0x61F, 0x65F, 0x69F, 0x6DF, 0x71F, 0x75F, 0x79F,
        0x7DF, 0x81F, 0x85F, 0x89F, 0x8DF, 0x91F, 0x95F, 0x99F, 0x9DF, 0xA1F, 0xA5F, 0xA9F, 0xADF, 0xB1F, 0xB5F, 0xB9F,
        0xBDF, 0xC1F, 0xC5F, 0xC9F, 0xCDF, 0xD1F, 0xD5F, 0xD9F, 0xDDF, 0xE1F, 0xE5F, 0xE9F, 0xEDF, 0xF1F, 0xF5F, 0xF9F,
        0xFDF, 0xF, 0x2F, 0x4F, 0x6F, 0x8F, 0xAF, 0xCF, 0xEF, 0x10F, 0x12F, 0x14F, 0x16F, 0x18F, 0x1AF, 0x1CF,
        0x1EF, 0x20F, 0x22F, 0x24F, 0x26F, 0x28F, 0x2AF, 0x2CF, 0x2EF, 0x30F, 0x32F, 0x34F, 0x36F, 0x38F, 0x3AF, 0x3CF,
        0x3EF, 0x7, 0x17, 0x27, 0x37, 0x47, 0x57, 0x67, 0x77, 0x87, 0x97, 0xA7, 0xB7, 0xC7, 0xD7, 0xE7,
        0xF7, 0x3, 0xB, 0x13, 0x1B, 0x23, 0x2B, 0x33, 0x3B, 0x1, 0x9, 0x11, 0x19, 0x2, 0x6, 0x0
    )

    /** Compresses one contiguous channel of length [n] into [dst] using Epson RHV2; returns byte length. */
    internal fun rhv2CompressChannel(src: ByteArray, n: Int, dst: ByteArray): Int {
        var pos = 0
        var bits = 0
        var bitlen = 0
        fun emitBits(v: Int, blen: Int): Boolean {
            bits = bits or (v shl bitlen)
            bitlen += blen
            while (bitlen > 7) {
                if (pos >= n) return false
                dst[pos++] = (bits and 0xFF).toByte()
                bits = bits ushr 8
                bitlen -= 8
            }
            return true
        }
        fun emitRunVal(rIn: Int): Boolean {
            var r10d = rIn
            while (r10d > 0xFE) {
                if (!emitBits(0x1FDF, 13)) return false
                r10d -= 0xFF
            }
            if (r10d == 0) return emitBits(0x3F, 7)
            val idx = if ((r10d and 1) != 0) (r10d ushr 1) and 0x7F else (-(r10d ushr 1)) and 0xFF
            return emitBits(RHV2_CODE[idx], RHV2_LENG[idx])
        }
        var ebp = 2
        var r14 = 0xFF
        var r15 = 0x00
        var prevR34 = 1
        var curR3c = 1
        var i = 0
        var overflow = false
        outer@ while (i < n) {
            val r10 = src[i].toInt() and 0xFF
            if (r10 == r14) {
                var j = i + 1
                while (j < n && (src[j].toInt() and 0xFF) == r14) j++
                val run = j - i
                if (!emitBits(if (ebp == 2) 3 else 7, if (ebp == 2) 3 else 4)) { overflow = true; break }
                if (curR3c == run) prevR34 = run
                curR3c = run
                val r10d = if (j == n) 0 else run
                i = j
                if (!emitRunVal(r10d)) { overflow = true; break }
                continue
            } else if (r10 == r15) {
                val dil = (if (r15 < r14) -(r14 + r15) else (r15 - r14)) and 0xFF
                if (dil > 7) {
                    var j = i + 1
                    while (j < n && (src[j].toInt() and 0xFF) == r15) j++
                    val run = j - i
                    if (!emitBits(if (ebp == 2) 1 else 0x0F, if (ebp == 2) 2 else 5)) { overflow = true; break }
                    ebp = 2
                    val tmp = r14; r14 = r15; r15 = tmp
                    if (curR3c == run) prevR34 = run
                    curR3c = run
                    val r10d = if (j == n) 0 else run
                    i = j
                    if (!emitRunVal(r10d)) { overflow = true; break }
                    continue
                }
            }
            val nextSame = i + 1 < n && (src[i + 1].toInt() and 0xFF) == r10
            if (nextSame || i + 1 == n) {
                val diff = if (i > 0) (r10 - (src[i - 1].toInt() and 0xFF)) and 0xFF else r10
                val j: Int
                val r6c: Int
                if (i + 1 == n) {
                    j = n; r6c = 0
                } else {
                    var k = i + 1
                    while (k < n && (src[k].toInt() and 0xFF) == r10) k++
                    // A new colour is one pixel plus a run: Epson's encoder writes the pixels AFTER the first one. Writing the full
                    // count made the printer draw one pixel too many at every new colour, which smeared text sideways (2026-12-21).
                    j = k; r6c = k - i - 1
                }
                if (ebp == 4 && prevR34 == r6c) {
                    if (!emitBits(0, 1) || !emitBits(RHV2_CODE[diff], RHV2_LENG[diff])) { overflow = true; break }
                    r15 = r14; r14 = r10; ebp = 4; curR3c = r6c; i = j
                    continue
                } else {
                    if (!emitBits(if (ebp == 2) 7 else 1, if (ebp == 2) 4 else 2)) { overflow = true; break }
                    if (!emitBits(RHV2_CODE[diff], RHV2_LENG[diff])) { overflow = true; break }
                    if (r6c != 0) {
                        if (curR3c == r6c) prevR34 = r6c
                        r15 = r14; r14 = r10; ebp = 4
                        val r10d = if (j == n) 0 else r6c
                        curR3c = r6c; i = j
                        if (!emitRunVal(r10d)) { overflow = true; break }
                        continue
                    } else {
                        r15 = r14; r14 = r10; ebp = 4; curR3c = 0; i = n
                        continue
                    }
                }
            }
            when (ebp) {
                2 -> if (!emitBits(0x0F, 5)) { overflow = true; break@outer }
                3 -> {
                    bitlen += 1
                    if (bitlen > 7) {
                        if (pos >= n) { overflow = true; break@outer }
                        dst[pos++] = (bits and 0xFF).toByte()
                        bits = bits ushr 8; bitlen -= 8
                    }
                }
                else -> if (!emitBits(0x1F, 6)) { overflow = true; break@outer }
            }
            while (true) {
                val v = src[i].toInt() and 0xFF
                if (r14 == v) r14 = r15
                val diff = if (i > 0) (v - (src[i - 1].toInt() and 0xFF)) and 0xFF else v
                if (!emitBits(RHV2_CODE[diff], RHV2_LENG[diff])) { overflow = true; break@outer }
                i++
                if (i == n) break
                if ((src[i].toInt() and 0xFF) == v && i + 1 < n && (src[i + 1].toInt() and 0xFF) == v) {
                    if (!emitBits(0x7F, 7)) { overflow = true; break@outer }
                    r15 = r14; r14 = v
                    var j = i + 1
                    while (j < n && (src[j].toInt() and 0xFF) == v) j++
                    val run = j - i
                    ebp = 3
                    if (curR3c == run) prevR34 = run
                    curR3c = run
                    val r10d = if (j == n) 0 else run
                    i = j
                    if (!emitRunVal(r10d)) { overflow = true; break@outer }
                    break
                }
                r15 = r14; r14 = v
            }
        }
        if (!overflow && bitlen > 0) {
            if (pos >= n) overflow = true else dst[pos++] = (bits and 0xFF).toByte()
        }
        if (overflow || pos > n) {
            dst[0] = 0x7F.toByte()
            System.arraycopy(src, 0, dst, 1, n)
            return n + 1
        }
        return pos
    }

    /**
     * PackBits over whole pixels (bpp bytes each) written directly into [dst] with zero heap allocations.
     * Returns encoded byte length, or -1 if RLE would not be smaller than [row].size.
     */
    private fun packBitsInto(row: ByteArray, bpp: Int, dst: ByteArray): Int {
        val n = row.size / bpp
        val limit = row.size
        var pos = 0
        fun same(a: Int, b: Int): Boolean {
            val ia = a * bpp
            val ib = b * bpp
            for (k in 0 until bpp) if (row[ia + k] != row[ib + k]) return false
            return true
        }
        var i = 0
        while (i < n) {
            var run = 1
            while (i + run < n && run < 128 && same(i, i + run)) run++
            if (run >= 2) {
                if (pos + 1 + bpp >= limit) return -1
                dst[pos++] = (0xFF - run + 2).toByte()
                System.arraycopy(row, i * bpp, dst, pos, bpp)
                pos += bpp
                i += run
            } else {
                var lit = 1
                while (i + lit < n && lit < 127 && !(i + lit + 1 < n && same(i + lit, i + lit + 1))) lit++
                val litBytes = lit * bpp
                if (pos + 1 + litBytes >= limit) return -1
                dst[pos++] = (lit - 1).toByte()
                System.arraycopy(row, i * bpp, dst, pos, litBytes)
                pos += litBytes
                i += lit
            }
        }
        return pos
    }

    /** The sheet in 1/360 inch as Epson's media table lists it, for the sizes borderless is sent for; null for any other size. */
    fun epsonBorderlessPaper(widthMm: Double, heightMm: Double): Pair<Int, Int>? {
        val a = minOf(widthMm, heightMm)
        val b = maxOf(widthMm, heightMm)
        fun near(x: Double, y: Double) = Math.abs(a - x) <= 1.5 && Math.abs(b - y) <= 1.5
        // The sizes the L805's Epson driver file lists as borderless, in 1/360 inch (its points x 5; the same as Epson's media table).
        return when {
            near(88.9, 127.0) -> 1261 to 1800        // L / 3R (3.5 x 5 in)
            near(100.0, 148.0) -> 1417 to 2098       // 100 x 148 mm
            near(101.6, 152.4) -> 1440 to 2160       // 4 x 6 in
            near(101.6, 180.6) -> 1440 to 2560       // 16:9 wide (102 x 181 mm)
            near(127.0, 177.8) -> 1800 to 2522       // 5 x 7 in
            near(203.2, 254.0) -> 2880 to 3600       // 8 x 10 in
            near(210.0, 297.0) -> 2976 to 4209       // A4
            near(215.9, 279.4) -> 3060 to 3960       // Letter
            else -> null
        }
    }

    /**
     * The page for a borderless job: the picture fills the sheet exactly (nothing is cut off), and the strip past each edge, which the
     * printer prints off the paper, repeats the picture's edge pixels so a hair of misalignment never shows white.
     */
    private fun epsonBleedPage(pic: Bitmap, paperW: Int, paperH: Int, areaW: Int, areaH: Int): Bitmap =
        epsonBleedPageCustom(pic, paperW, paperH, areaW, areaH, BL_LEFT, BL_TOP)

    private fun epsonBleedPageCustom(pic: Bitmap, paperW: Int, paperH: Int, areaW: Int, areaH: Int, blLeft: Int, blTop: Int): Bitmap {
        val page = Bitmap.createBitmap(areaW, areaH, Bitmap.Config.ARGB_8888)
        val cv = android.graphics.Canvas(page)
        val l = blLeft.coerceIn(0, areaW - paperW)
        val t = blTop.coerceIn(0, areaH - paperH)
        val r = l + paperW
        val bt = t + paperH
        val w = pic.width
        val h = pic.height
        val paint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
        if (t > 0) cv.drawBitmap(pic, android.graphics.Rect(0, 0, w, 1), android.graphics.Rect(l, 0, r, t), null)
        if (bt < areaH) cv.drawBitmap(pic, android.graphics.Rect(0, h - 1, w, h), android.graphics.Rect(l, bt, r, areaH), null)
        if (l > 0) cv.drawBitmap(pic, android.graphics.Rect(0, 0, 1, h), android.graphics.Rect(0, t, l, bt), null)
        if (r < areaW) cv.drawBitmap(pic, android.graphics.Rect(w - 1, 0, w, h), android.graphics.Rect(r, t, areaW, bt), null)
        val fill = android.graphics.Paint()
        fun corner(px: Int, py: Int, x0: Int, y0: Int, x1: Int, y1: Int) {
            if (x1 <= x0 || y1 <= y0) return
            fill.color = pic.getPixel(px, py)
            cv.drawRect(x0.toFloat(), y0.toFloat(), x1.toFloat(), y1.toFloat(), fill)
        }
        corner(0, 0, 0, 0, l, t)
        corner(w - 1, 0, r, 0, areaW, t)
        corner(0, h - 1, 0, bt, l, areaH)
        corner(w - 1, h - 1, r, bt, areaW, areaH)
        cv.drawBitmap(pic, null, android.graphics.Rect(l, t, r, bt), paint)
        return page
    }

    /** PackBits over whole pixels (bpp bytes each): repeat runs up to 128, literal runs up to 127. */
    internal fun packBits(row: ByteArray, bpp: Int): ByteArray {
        val n = row.size / bpp
        val out = ByteArrayOutputStream()
        fun same(a: Int, b: Int): Boolean {
            for (k in 0 until bpp) if (row[a * bpp + k] != row[b * bpp + k]) return false
            return true
        }
        var i = 0
        while (i < n) {
            var run = 1
            while (i + run < n && run < 128 && same(i, i + run)) run++
            if (run >= 2) {
                out.write(0xFF - run + 2)
                out.write(row, i * bpp, bpp)
                i += run
            } else {
                var lit = 1
                while (i + lit < n && lit < 127 && !(i + lit + 1 < n && same(i + lit, i + lit + 1))) lit++
                out.write(lit - 1)
                out.write(row, i * bpp, lit * bpp)
                i += lit
            }
        }
        return out.toByteArray()
    }
}
