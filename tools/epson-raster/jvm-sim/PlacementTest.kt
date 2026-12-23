package com.photobooth4u.booth

import android.graphics.Bitmap

// Checks, on the real engine, what the capture charts never touch: a page that has to be scaled onto the raster (and, at Best
// 1440x720, onto dots half as wide as they are tall), and the Black ink setting. Exits non-zero on the first failure.
object PlacementTest {
    private const val RED = 0xFFFF0000.toInt()
    private const val BLUE = 0xFF0000FF.toInt()
    private const val GREEN = 0xFF00FF00.toInt()
    private const val BLACK = 0xFF000000.toInt()
    private const val WHITE = -1

    private var checks = 0
    private fun check(ok: Boolean, what: String) {
        checks++
        if (!ok) { println("FAIL: $what"); kotlin.system.exitProcess(1) }
    }

    /** An upright page: white, a red / blue / green square in three corners and a black square (not a rectangle) in the middle. */
    private fun page(w: Int, h: Int): Bitmap {
        val b = Bitmap(w, h, IntArray(w * h) { WHITE })
        val c = w / 6
        fun box(x0: Int, y0: Int, n: Int, col: Int) { for (y in y0 until y0 + n) for (x in x0 until x0 + n) b.set(x, y, col) }
        box(0, 0, c, RED); box(w - c, 0, c, BLUE); box(0, h - c, c, GREEN)
        box(w / 2 - w / 4, h / 2 - w / 4, w / 2, BLACK)
        return b
    }

    /** Runs a job and returns the raster rows the engine read while building it. */
    private fun raster(src: Bitmap, cfg: EpsonL3210RasterJob.Config): List<IntArray> {
        val rows = ArrayList<IntArray>()
        Bitmap.onRead = { b, row -> if (b !== src) rows.add(row.copyOf()) }
        try { EpsonL3210RasterJob.stream(src, 101.6, 152.4, cfg) { _, _ -> } } finally { Bitmap.onRead = null }
        return rows
    }

    @JvmStatic
    fun main(args: Array<String>) {
        val paper = EpsonL3210RasterJob.matchPaper(101.6, 152.4)
        for (bl in listOf(true, false)) {
            val base = if (bl) paper.sw + 144 else paper.sw - 168
            val ah = if (bl) paper.sh + 170 else paper.sh - 168
            for ((w, h, turn) in listOf(Triple(2880, 4320, false), Triple(1200, 1800, false), Triple(4320, 2880, true))) {
                val std = EpsonL3210RasterJob.placement(w, h, base, ah, 1, bl)
                val best = EpsonL3210RasterJob.placement(w, h, base * 2, ah, 2, bl)
                check(std.turn == turn, "${w}x$h bl=$bl at 720: turned ${std.turn}")
                check(best == std, "${w}x$h bl=$bl: Best places the page differently: $best, 720: $std")
            }
        }

        // the real engine, an upright 4x6 page: corners stay where they were and the middle square stays square on paper
        for (dpi in listOf(720, 1440)) for (bl in listOf(true, false)) {
            val hx = if (dpi == 1440) 2 else 1
            val stats = EpsonL3210RasterJob.JobStats()
            val rows = raster(page(960, 1440), EpsonL3210RasterJob.Config(dpiH = dpi, borderless = bl, stats = stats))
            val what = "dpi=$dpi bl=$bl"
            val ah = rows.size
            val aw = rows[0].size
            check(aw == stats.rasterW && ah == stats.rasterH, "$what: raster ${aw}x$ah, stats ${stats.rasterW}x${stats.rasterH}")
            check(!stats.turned, "$what: an upright page was turned")
            fun at(fx: Double, fy: Double) = rows[(fy * (ah - 1)).toInt()][(fx * (aw - 1)).toInt()]
            check(at(0.08, 0.06) == RED, "$what: top left is not red")
            check(at(0.92, 0.06) == BLUE, "$what: top right is not blue")
            check(at(0.08, 0.94) == GREEN, "$what: bottom left is not green")
            val across = rows[ah / 2].count { it == BLACK } / hx
            val down = rows.count { it[aw / 2] == BLACK }
            check(Math.abs(across - down) <= down / 50, "$what: middle square is ${across} x $down (in 720 dpi units)")
            check(stats.inkPct.all { it > 0f && it < 60f } && stats.table == "glossy $dpi", "$what: stats ${stats.table} ${stats.inkPct.toList()}")
        }

        // Black ink: 0 changes nothing, more of it moves black towards black ink and leaves white, mid greys and colours alone
        for (use1440 in listOf(false, true)) {
            val glossy = EpsonL3210RasterJob.lutFor(use1440, EpsonL3210RasterJob.MEDIA_GLOSSY)
            val matte = EpsonL3210RasterJob.lutFor(use1440, EpsonL3210RasterJob.MEDIA_MATTE)
            check(EpsonL3210RasterJob.withBlackInk(glossy, matte, 0) === glossy, "black ink 0 must return the table itself")
            val half = EpsonL3210RasterJob.withBlackInk(glossy, matte, 50)
            val full = EpsonL3210RasterJob.withBlackInk(glossy, matte, 100)
            fun v(t: ByteArray, r: Int, g: Int, b: Int, ch: Int) = t[(r * 81 + g * 9 + b) * 4 + ch].toInt() and 0xFF
            for (ch in 0 until 4) {
                check(v(full, 0, 0, 0, ch) == v(matte, 0, 0, 0, ch), "black ink 100: black is not the matte black")
                val a = v(glossy, 0, 0, 0, ch); val z = v(matte, 0, 0, 0, ch); val m = v(half, 0, 0, 0, ch)
                check(Math.abs(m - (a + z) / 2) <= 1, "black ink 50: black channel $ch is $m between $a and $z")
                for ((r, g, b) in listOf(Triple(8, 8, 8), Triple(4, 4, 4), Triple(8, 0, 0), Triple(0, 8, 0), Triple(6, 5, 3), Triple(8, 6, 4)))
                    check(v(full, r, g, b, ch) == v(glossy, r, g, b, ch), "black ink changed node $r,$g,$b")
            }
            check(v(full, 0, 0, 0, 3) > v(glossy, 0, 0, 0, 3), "black ink 100 must use more K")
        }

        // and through a whole job: more black ink, less colour ink
        for (dpi in listOf(720, 1440)) {
            val solid = { Bitmap(960, 1440, IntArray(960 * 1440) { BLACK }) }
            val a = EpsonL3210RasterJob.JobStats(); val b = EpsonL3210RasterJob.JobStats()
            raster(solid(), EpsonL3210RasterJob.Config(dpiH = dpi, stats = a))
            raster(solid(), EpsonL3210RasterJob.Config(dpiH = dpi, stats = b, blackInk = 100))
            check(b.inkPct[3] > a.inkPct[3] * 1.3f, "dpi=$dpi K ${a.inkPct[3]} -> ${b.inkPct[3]}")
            check(b.inkPct[0] < a.inkPct[0] / 2 && b.inkPct[2] < a.inkPct[2] / 2, "dpi=$dpi C/Y ${a.inkPct.toList()} -> ${b.inkPct.toList()}")
            println("solid black at $dpi: C M Y K  normal ${a.inkPct.map { "%.1f".format(it) }}  black ink 100 ${b.inkPct.map { "%.1f".format(it) }}")
        }
        println("PlacementTest OK ($checks checks)")
    }
}
