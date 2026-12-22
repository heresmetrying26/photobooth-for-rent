package com.photobooth4u.booth

import java.io.ByteArrayOutputStream

/**
 * The part of the GoPro live picture that needs no Android classes: splitting the camera's MPEG-TS stream into pictures, noticing lost
 * data, and deciding which pictures may go to the decoder. Kept apart so it can be tested on a computer (scripts/test-gopro-stream).
 */

/** One coded picture. [damaged]: part of it was lost on the way. */
class GoProPicture(val data: ByteArray, val h264: Boolean, val damaged: Boolean)

/** MPEG-TS: finds the video stream in the PAT / PMT and hands over each picture's data (a PES payload). */
class GoProTsDemux {
    private var pmtPid = -1
    private var videoPid = -1
    private var h264 = true
    private val pes = ByteArrayOutputStream(256 * 1024)
    private var hasPes = false
    private var damaged = false
    private var lastCc = -1

    /** Places where the packet counter jumped, i.e. data was lost. */
    var gaps = 0L
        private set
    var packets = 0L
        private set

    /** Data was thrown away before it reached this class: the picture being put together is not complete. */
    fun markLoss() { damaged = true }

    fun feed(b: ByteArray, len: Int, onPicture: (GoProPicture) -> Unit) {
        var o = 0
        while (o + 188 <= len) {
            if (b[o] != 0x47.toByte()) { o++; continue }
            packet(b, o, onPicture)
            o += 188
        }
    }

    private fun packet(b: ByteArray, o: Int, onPicture: (GoProPicture) -> Unit) {
        val pusi = (b[o + 1].toInt() and 0x40) != 0
        val pid = ((b[o + 1].toInt() and 0x1F) shl 8) or (b[o + 2].toInt() and 0xFF)
        val afc = (b[o + 3].toInt() shr 4) and 3
        if ((afc and 1) == 0) return                      // no payload
        var p = o + 4
        if ((afc and 2) != 0) p += 1 + (b[o + 4].toInt() and 0xFF)
        val end = o + 188
        if (pid == videoPid) {
            packets++
            // Every packet of the video carries a counter 0..15. A jump means packets are missing (the same number twice is a repeat).
            val cc = b[o + 3].toInt() and 0x0F
            val jumpAnnounced = (afc and 2) != 0 && (b[o + 4].toInt() and 0xFF) > 0 && (b[o + 5].toInt() and 0x80) != 0
            if (lastCc >= 0 && !jumpAnnounced) {
                if (cc == lastCc) return
                if (cc != ((lastCc + 1) and 0x0F)) { gaps++; damaged = true }
            }
            lastCc = cc
        }
        if (p >= end) return
        if (pid == 0) { section(b, p, end, pusi, true); return }
        if (pid == pmtPid) { section(b, p, end, pusi, false); return }
        if (pid == videoPid) {
            if (pusi) { flush(onPicture); hasPes = true }
            if (hasPes) {
                if (pes.size() > 6 * 1024 * 1024) { pes.reset(); hasPes = false; damaged = true; return }
                pes.write(b, p, end - p)
            }
        }
    }

    private fun flush(onPicture: (GoProPicture) -> Unit) {
        val bad = damaged
        damaged = false
        if (hasPes && pes.size() > 0) {
            val d = pes.toByteArray()
            pes.reset()
            onPicture(GoProPicture(payloadOf(d) ?: ByteArray(0), h264, bad))
        } else {
            pes.reset()
            if (bad) onPicture(GoProPicture(ByteArray(0), h264, true))
        }
        hasPes = false
    }

    private fun payloadOf(d: ByteArray): ByteArray? {
        if (d.size < 9 || d[0].toInt() != 0 || d[1].toInt() != 0 || d[2].toInt() != 1) return null
        val start = 9 + (d[8].toInt() and 0xFF)
        if (start >= d.size) return null
        return d.copyOfRange(start, d.size)
    }

    private fun section(b: ByteArray, p0: Int, end: Int, pusi: Boolean, pat: Boolean) {
        if (!pusi) return
        val p = p0 + 1 + (b[p0].toInt() and 0xFF)         // after the pointer field
        if (p + 12 > end) return
        val secLen = ((b[p + 1].toInt() and 0x0F) shl 8) or (b[p + 2].toInt() and 0xFF)
        val secEnd = minOf(p + 3 + secLen - 4, end)       // without the CRC
        if (pat) {
            var q = p + 8
            while (q + 4 <= secEnd) {
                val prog = ((b[q].toInt() and 0xFF) shl 8) or (b[q + 1].toInt() and 0xFF)
                val pid = ((b[q + 2].toInt() and 0x1F) shl 8) or (b[q + 3].toInt() and 0xFF)
                if (prog != 0) { pmtPid = pid; return }
                q += 4
            }
        } else {
            val progInfo = ((b[p + 10].toInt() and 0x0F) shl 8) or (b[p + 11].toInt() and 0xFF)
            var q = p + 12 + progInfo
            while (q + 5 <= secEnd) {
                val type = b[q].toInt() and 0xFF
                val pid = ((b[q + 1].toInt() and 0x1F) shl 8) or (b[q + 2].toInt() and 0xFF)
                val esLen = ((b[q + 3].toInt() and 0x0F) shl 8) or (b[q + 4].toInt() and 0xFF)
                if (type == 0x1B || type == 0x24) {
                    if (pid != videoPid) lastCc = -1
                    videoPid = pid
                    h264 = (type == 0x1B)
                    return
                }
                q += 5 + esLen
            }
        }
    }
}

/**
 * Keeps broken pictures off the screen. In this kind of video most pictures only say what changed since the one before, so after one lost
 * piece everything that follows is drawn wrong (blocks, wrong colours: the "flicker" a client filmed on 2026-12-22) until the next full
 * picture (keyframe). While that lasts nothing is decoded and the last good picture stays on the screen.
 */
class GoProPictureGate {
    companion object {
        /** No full picture for this long after a loss: go on anyway, a broken picture is better than one that never moves again. */
        const val MAX_HOLD_MS = 3000L
        const val NOT_KEY = 0
        const val KEY = 1
        const val KEY_WITH_SETTINGS = 2     // also carries the stream settings (SPS / VPS), so a new decoder can start here

        fun kind(d: ByteArray, h264: Boolean): Int {
            var i = 0
            var settings = false
            val n = d.size - 3
            while (i < n) {
                if (d[i].toInt() == 0 && d[i + 1].toInt() == 0 && d[i + 2].toInt() == 1) {
                    val b = d[i + 3].toInt() and 0xFF
                    val t = if (h264) b and 0x1F else (b shr 1) and 0x3F
                    if (if (h264) t == 7 else t == 32) settings = true
                    val slice = if (h264) t in 1..5 else t < 32
                    if (slice) {
                        val full = if (h264) t == 5 else t in 16..23
                        return if (settings) KEY_WITH_SETTINGS else if (full) KEY else NOT_KEY
                    }
                    i += 4
                } else {
                    i++
                }
            }
            return if (settings) KEY_WITH_SETTINGS else NOT_KEY
        }
    }

    private var holding = false
    private var holdSince = 0L
    private var lastKeyAt = 0L

    /** Times the last good picture was held because data was lost. */
    var holds = 0L
        private set
    /** Holds that ended without a full picture. */
    var forced = 0L
        private set
    var held = 0L
        private set
    /** Milliseconds between the last two full pictures; 0 = not known yet. */
    var keyGapMs = 0L
        private set

    /** Something was lost outside the stream itself (decoder busy, queue full). */
    fun loss(now: Long) {
        if (!holding) { holding = true; holdSince = now; holds++ }
    }

    /** True when this picture may be decoded. */
    fun accept(p: GoProPicture, kind: Int, now: Long): Boolean {
        if (p.damaged) { loss(now); held++; return false }
        if (p.data.isEmpty()) return false
        if (kind != NOT_KEY) {
            if (lastKeyAt > 0L) keyGapMs = now - lastKeyAt
            lastKeyAt = now
            holding = false
            return true
        }
        if (!holding) return true
        if (now - holdSince >= MAX_HOLD_MS) { holding = false; forced++; return true }
        held++
        return false
    }
}
