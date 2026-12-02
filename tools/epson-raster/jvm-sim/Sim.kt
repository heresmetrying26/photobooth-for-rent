package com.photobooth4u.booth

import android.graphics.Bitmap
import java.io.ByteArrayOutputStream
import java.io.File

// Stand-in for the real colour-adjust class (the real one needs Android ColorMatrix); "no adjustment" is what a default print uses.
data class PrintColorAdj(val isNoop: Boolean = true) { fun toColorFilter(): Any? = null }

// The 729-colour chart the driver was captured printing (tools/epson-raster/paper-lut/cube-capture.ps1), on the engine's print area.
var RAND = false
fun chartPixel(bx: Int, by: Int): Int {
    val lv = intArrayOf(0, 32, 64, 96, 128, 160, 192, 224, 255)
    var r = 255; var g = 255; var b = 255
    if (bx in 30 until 1170 && by in 30 until 1770) { r = 0; g = 0; b = 0 }          // black frame
    if (bx in 50 until 1150 && by in 50 until 1750) { r = 255; g = 255; b = 255 }     // white inside
    if (bx >= 60 && by >= 60 && bx < 60 + 27 * 40 && by < 60 + 27 * 62) {
        val i = ((by - 60) / 62) * 27 + (bx - 60) / 40
        if (RAND) { r = (i * 73 + 29) % 256; g = (i * 151 + 71) % 256; b = (i * 211 + 113) % 256 } else { r = lv[i / 81]; g = lv[(i / 9) % 9]; b = lv[i % 9] }
    }
    return (0xFF shl 24) or (r shl 16) or (g shl 8) or b
}

fun main(args: Array<String>) {
    val outDir = args[0]
    RAND = args.size > 1 && args[1] == "rand"
    val tag = if (RAND) "simr_" else "sim_"
    val jobs = listOf(
        Triple("glossy_std", EpsonL3210RasterJob.MEDIA_GLOSSY, 720),
        Triple("glossy_high", EpsonL3210RasterJob.MEDIA_GLOSSY, 1440),
        Triple("matte_std", EpsonL3210RasterJob.MEDIA_MATTE, 720),
        Triple("matte_high", EpsonL3210RasterJob.MEDIA_MATTE, 1440)
    )
    for ((name, media, dpi) in jobs) {
        val hx = if (dpi >= 1440) 2 else 1
        val paper = EpsonL3210RasterJob.matchPaper(101.6, 152.4)
        val aw = (paper.sw - 168) * hx
        val ah = paper.sh - 168
        val px = IntArray(aw * ah)
        for (y in 0 until ah) {
            val by = y * 1800 / ah
            for (x in 0 until aw) px[y * aw + x] = chartPixel(x * 1200 / aw, by)
        }
        val os = ByteArrayOutputStream()
        val t0 = System.currentTimeMillis()
        val n = EpsonL3210RasterJob.stream(Bitmap(aw, ah, px), 101.6, 152.4,
            EpsonL3210RasterJob.Config(dpiH = dpi, mediaCode = media, borderless = false)) { b, len -> os.write(b, 0, len) }
        File(outDir, "$tag$name.prn").writeBytes(os.toByteArray())
        println("$name: engine wrote ${os.size()} bytes (returned $n) in ${System.currentTimeMillis() - t0} ms")
    }
}
