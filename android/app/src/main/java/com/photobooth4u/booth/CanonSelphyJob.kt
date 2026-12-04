package com.photobooth4u.booth

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import java.io.ByteArrayOutputStream

/**
 * Direct dye-sublimation print driver for Canon SELPHY CP-series photo printers over USB:
 * CP820 / CP910 / CP1000 / CP1200 / CP1300 / CP1500.
 *
 * Implements the Canon SELPHY Neo USB protocol (32-byte header + 3-plane YUV444 raster).
 * Supports Postcard (4x6" / 100x148 mm), L size (3.5x5" / 89x119 mm), and Card size (54x86 mm).
 */
object CanonSelphyJob {

    const val VENDOR_ID = 0x04a9

    val MODEL_NAMES: Map<Int, String> = mapOf(
        0x327a to "CP910",
        0x327b to "CP820",
        0x32ae to "CP1000",
        0x32b1 to "CP1200",
        0x32db to "CP1300",
        0x3302 to "CP1500"
    )

    val PRODUCT_IDS: Set<Int> = MODEL_NAMES.keys

    fun modelName(vendorId: Int, productId: Int): String? =
        if (vendorId == VENDOR_ID) MODEL_NAMES[productId] else null

    /**
     * One Canon SELPHY paper spec at 300 dpi:
     *   cols x rows       = full-bleed hardware raster (includes borderless overscan past edges / onto tear-off tabs)
     *   paperCols x paperRows = exact physical card area centered inside cols x rows (100x148, 89x119, 86x54 mm)
     */
    class PaperSpec(val code: Byte, val cols: Int, val rows: Int, val paperCols: Int, val paperRows: Int, val name: String)

    val SPEC_P = PaperSpec(0x50.toByte(), 1248, 1872, 1180, 1748, "Postcard 4x6\"")
    val SPEC_L = PaperSpec(0x4C.toByte(), 1152, 1472, 1052, 1406, "L size 3.5x5\"")
    val SPEC_C = PaperSpec(0x43.toByte(), 1088, 668, 1016, 638, "Card size")

    fun specFor(widthMm: Double, heightMm: Double): PaperSpec {
        val w = minOf(widthMm, heightMm)
        val h = maxOf(widthMm, heightMm)
        fun near(a: Double, b: Double, tol: Double = 10.0) = Math.abs(a - b) < tol
        return when {
            near(w, 54.0) && near(h, 86.0) -> SPEC_C
            near(w, 89.0) && near(h, 119.0) -> SPEC_L
            else -> SPEC_P // Default to 4x6 Postcard (Canon KP-108IN / RP-108)
        }
    }

    /** Exact spec match for IPP bleed padding, or null when widthMm x heightMm is not a known SELPHY size. */
    private fun matchSpec(widthMm: Double, heightMm: Double): PaperSpec? {
        if (widthMm <= 0.0 || heightMm <= 0.0) return null
        val w = minOf(widthMm, heightMm)
        val h = maxOf(widthMm, heightMm)
        return when {
            Math.abs(w - 54.0) <= 6.0 && Math.abs(h - 86.0) <= 6.0 -> SPEC_C
            Math.abs(w - 89.0) <= 6.0 && Math.abs(h - 119.0) <= 8.0 -> SPEC_L
            w in 95.0..106.0 && h in 142.0..158.0 -> SPEC_P
            else -> null
        }
    }

    /**
     * Renders src centered inside the physical paper box (paperW x paperH) of a full-bleed canvas (pageW x pageH),
     * repeating the outermost 1-pixel edges across the bleed rim so borderless overscan never trims outer margins
     * (keeping 2-up 4R strips centered) and mechanical paper-feed jitter never leaves a white edge.
     */
    private fun renderBleedCanvas(src: Bitmap, pageW: Int, pageH: Int, paperW: Int, paperH: Int, adj: PrintColorAdj = PrintColorAdj()): Bitmap {
        val target = Bitmap.createBitmap(pageW, pageH, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(target)
        canvas.drawColor(Color.WHITE)
        val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
        val edge = Paint()
        val filter = adj.toColorFilter()
        if (filter != null) {
            paint.colorFilter = filter
            edge.colorFilter = filter
        }
        val sw = src.width
        val sh = src.height
        val l = (pageW - paperW) / 2
        val t = (pageH - paperH) / 2
        val r = l + paperW
        val bt = t + paperH
        if (t > 0) canvas.drawBitmap(src, Rect(0, 0, sw, 1), Rect(l, 0, r, t), edge)
        if (bt < pageH) canvas.drawBitmap(src, Rect(0, sh - 1, sw, sh), Rect(l, bt, r, pageH), edge)
        if (l > 0) canvas.drawBitmap(src, Rect(0, 0, 1, sh), Rect(0, t, l, bt), edge)
        if (r < pageW) canvas.drawBitmap(src, Rect(sw - 1, 0, sw, sh), Rect(r, t, pageW, bt), edge)
        if (l > 0 && t > 0) canvas.drawBitmap(src, Rect(0, 0, 1, 1), Rect(0, 0, l, t), edge)
        if (r < pageW && t > 0) canvas.drawBitmap(src, Rect(sw - 1, 0, sw, 1), Rect(r, 0, pageW, t), edge)
        if (l > 0 && bt < pageH) canvas.drawBitmap(src, Rect(0, sh - 1, 1, sh), Rect(0, bt, l, pageH), edge)
        if (r < pageW && bt < pageH) canvas.drawBitmap(src, Rect(sw - 1, sh - 1, sw, sh), Rect(r, bt, pageW, pageH), edge)
        canvas.drawBitmap(src, null, Rect(l, t, r, bt), paint)
        return target
    }

    /**
     * Pads a raw JPEG with SELPHY borderless edge-clamped bleed when not already at the full-bleed raster size
     * (e.g. raw-IP SELPHYs or Android LAN Print Station). Uses inJustDecodeBounds first so pages already padded
     * by booth.html JS return immediately with zero pixel allocation or JPEG re-compression.
     */
    fun bleedJpeg(jpeg: ByteArray, widthMm: Double, heightMm: Double): ByteArray {
        val spec = matchSpec(widthMm, heightMm) ?: return jpeg
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        try { BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, bounds) } catch (_: Exception) { return jpeg }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return jpeg
        val land = bounds.outWidth > bounds.outHeight
        val shortPage = minOf(spec.cols, spec.rows)
        val longPage = maxOf(spec.cols, spec.rows)
        val shortPaper = minOf(spec.paperCols, spec.paperRows)
        val longPaper = maxOf(spec.paperCols, spec.paperRows)
        val pageW = if (land) longPage else shortPage
        val pageH = if (land) shortPage else longPage
        val paperW = if (land) longPaper else shortPaper
        val paperH = if (land) shortPaper else longPaper
        if (bounds.outWidth == pageW && bounds.outHeight == pageH) return jpeg
        val bmp = try { BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size) } catch (_: Exception) { null } ?: return jpeg
        try {
            val padded = renderBleedCanvas(bmp, pageW, pageH, paperW, paperH)
            try {
                val out = ByteArrayOutputStream()
                if (!padded.compress(Bitmap.CompressFormat.JPEG, 95, out)) return jpeg
                return out.toByteArray()
            } finally {
                try { padded.recycle() } catch (_: Exception) {}
            }
        } finally {
            try { bmp.recycle() } catch (_: Exception) {}
        }
    }

    fun build(src: Bitmap, widthMm: Double, heightMm: Double, brightness: Int = 0): ByteArray =
        build(src, widthMm, heightMm, PrintColorAdj(brightness = brightness))

    fun build(src: Bitmap, widthMm: Double, heightMm: Double, adj: PrintColorAdj): ByteArray {
        val spec = specFor(widthMm, heightMm)
        val cols = spec.cols
        val rows = spec.rows

        // Rotate if needed to match the printer's feed orientation (cols vs rows)
        val needsRotate = (src.width > src.height) != (cols > rows)
        val rotatedSrc: Bitmap
        val shouldRecycleRotated: Boolean
        if (needsRotate) {
            rotatedSrc = Bitmap.createBitmap(src, 0, 0, src.width, src.height, Matrix().apply { postRotate(90f) }, true)
            shouldRecycleRotated = (rotatedSrc !== src)
        } else {
            rotatedSrc = src
            shouldRecycleRotated = false
        }

        // Place artwork into the centered physical paper box with edge-clamped bleed (skip re-padding if already cols x rows).
        val bmp = if (rotatedSrc.width == cols && rotatedSrc.height == rows) {
            if (adj.isNoop) {
                rotatedSrc
            } else {
                val target = Bitmap.createBitmap(cols, rows, Bitmap.Config.ARGB_8888)
                val canvas = Canvas(target)
                val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
                adj.toColorFilter()?.let { paint.colorFilter = it }
                canvas.drawBitmap(rotatedSrc, 0f, 0f, paint)
                target
            }
        } else {
            renderBleedCanvas(rotatedSrc, cols, rows, spec.paperCols, spec.paperRows, adj)
        }
        if (shouldRecycleRotated && bmp !== rotatedSrc) {
            try { rotatedSrc.recycle() } catch (_: Exception) {}
        }

        val planeSize = cols * rows
        val totalSize = 32 + planeSize * 3
        val out = ByteArray(totalSize)

        // 32-byte Canon SELPHY Neo header
        out[0] = 0x0F.toByte()
        out[3] = 0x40.toByte()
        out[14] = 0x01.toByte()
        out[16] = 0x01.toByte()
        out[18] = spec.code // 0x50 ('P'), 0x4C ('L'), or 0x43 ('C')
        out[23] = 0x00.toByte() // 0x00 = YUV444 format

        // cols (32-bit Little Endian)
        out[24] = (cols and 0xFF).toByte()
        out[25] = ((cols shr 8) and 0xFF).toByte()
        out[26] = ((cols shr 16) and 0xFF).toByte()
        out[27] = ((cols shr 24) and 0xFF).toByte()

        // rows (32-bit Little Endian)
        out[28] = (rows and 0xFF).toByte()
        out[29] = ((rows shr 8) and 0xFF).toByte()
        out[30] = ((rows shr 16) and 0xFF).toByte()
        out[31] = ((rows shr 24) and 0xFF).toByte()

        // Three sequential planes: Y (Luma), U (Cb), V (Cr)
        val yOffset = 32
        val uOffset = 32 + planeSize
        val vOffset = 32 + planeSize * 2

        val pixels = IntArray(cols)
        for (y in 0 until rows) {
            bmp.getPixels(pixels, 0, cols, 0, y, cols, 1)
            val rowStart = y * cols
            for (x in 0 until cols) {
                val pix = pixels[x]
                val r = (pix ushr 16) and 0xFF
                val g = (pix ushr 8) and 0xFF
                val b = pix and 0xFF

                // Standard ITU-R BT.601 integer fixed-point conversion
                val luma = ((77 * r + 150 * g + 29 * b + 128) shr 8).coerceIn(0, 255)
                val cb = (((-43 * r - 85 * g + 128 * b + 128) shr 8) + 128).coerceIn(0, 255)
                val cr = (((128 * r - 107 * g - 21 * b + 128) shr 8) + 128).coerceIn(0, 255)

                val idx = rowStart + x
                out[yOffset + idx] = luma.toByte()
                out[uOffset + idx] = cb.toByte()
                out[vOffset + idx] = cr.toByte()
            }
        }

        if (bmp !== src) {
            try { bmp.recycle() } catch (_: Exception) {}
        }

        return out
    }

    fun statusDescription(statusByte: Int): String = when (statusByte) {
        0x01 -> "Idle"
        0x02 -> "Feeding paper"
        0x04 -> "Printing Yellow pass"
        0x08 -> "Printing Magenta pass"
        0x10 -> "Printing Cyan pass"
        0x20 -> "Laminating protective coat"
        else -> "Working (0x%02x)".format(statusByte)
    }

    fun errorDescription(errorCode: Int): String = when (errorCode) {
        0x00 -> ""
        0x01 -> "Low battery"
        0x02 -> "Paper feed error — check paper cassette"
        0x03 -> "No paper cassette inserted"
        0x04 -> "Incorrect paper cassette"
        0x05 -> "Incorrect paper loaded"
        0x06 -> "Ink cassette empty"
        0x07 -> "No ink cassette inserted"
        0x08 -> "Incorrect ink cassette"
        0x09 -> "No paper and no ink"
        0x0A -> "Media/job mismatch — check paper vs ink"
        0x0B -> "Paper jam"
        0x0C -> "Ink ribbon jam"
        0x0D -> "Ink ribbon invalid"
        0x0E -> "Unknown ink cassette"
        0x0F -> "Unknown paper"
        0x10 -> "Unknown command"
        else -> "Printer error (0x%02x)".format(errorCode)
    }
}

