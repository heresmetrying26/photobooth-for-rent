package com.photobooth4u.booth

/**
 * One photo in, one sheet out: when may a photo be sent to a printer again?
 *
 * The app knows a few ways to ask for a borderless page and tries the next one when the printer says no. A client's Canon SELPHY CP1500
 * (USB, 2027-01-01) printed two sheets for every session although the booth asked for one page and one copy. An answer the app could not
 * read counted as a "no", so the photo went out again while the first sheet could already be printing.
 *
 * The rules for a printer that must get a photo once (every Canon SELPHY):
 *  1. Wait for the sheet before this one. Then whatever the printer does after it gets the photo is about this photo.
 *  2. Ask first without the photo (Validate-Job). Nothing can print from that, so finding the way that works costs no paper.
 *  3. Send the photo. After a clear "no" or "busy", watch the printer for a while: some print what they just refused, and take a few seconds
 *     to say that they are printing. Only when it stays idle all that time did it really not take the photo.
 *  4. Even then the photo goes out again by itself only to a printer that was busy, or one that cannot be asked as in rule 2. One that said
 *     yes without the photo and no with it ends the job. The next print then starts with another way of asking.
 *  5. Anything else (no answer, an answer that makes no sense, a "no" from a printer that is printing) ends the job. The operator looks at
 *     the printer and decides; the app never guesses with paper.
 *
 * No Android code in here, so android/tests/ipp-send-once can run it on a computer.
 */
object IppSendOnce {

    /** What the printer's answer means. */
    enum class Said {
        YES,        // it has the job
        NO,         // it read the request and refused it
        BUSY,       // it says it cannot take this one now
        NOT_HERE,   // no print queue at this address
        UNCLEAR     // no answer, or one that does not say whether it has the job
    }

    /** printer-state, as the printer reports it. 0: it did not say. */
    const val IDLE = 3
    const val PRINTING = 4
    const val STOPPED = 5

    /** How long a printer is watched after it said no: [WATCH_LOOKS] looks, [WATCH_EVERY_MS] apart (12 s). */
    const val WATCH_LOOKS = 6
    const val WATCH_EVERY_MS = 2_000L
    /** How long to wait for the sheet before this one (a SELPHY takes 41 to 60 s). */
    const val WAIT_LOOKS = 28
    const val WAIT_EVERY_MS = 2_500L
    /** The booth page gives up after two minutes. After this much watching no other way is tried: a sheet must not come out behind its back. */
    const val ENOUGH_MS = 70_000L

    enum class End { TAKEN, REFUSED, BUSY, MAY_HAVE_PRINTED }

    /**
     * @param ask the way of asking that was used last
     * @param alwaysPrinting it said "printing" all the time and then took the photo at once: its printer-state is of no use
     */
    class Result(val end: End, val ask: Int, val alwaysPrinting: Boolean = false)

    fun said(http: Int, ipp: Int): Said = when {
        http == 200 && ipp in 0x0000..0x00FF -> Said.YES              // every "successful-..." code, also "ok, but I ignored a setting"
        http == 200 && ipp == 0x0507 -> Said.BUSY
        http == 200 && ipp == 0x0406 -> Said.NOT_HERE
        http == 200 && ipp in 0x0400..0x05FF -> Said.NO
        http == 404 -> Said.NOT_HERE
        http in 300..499 -> Said.NO                                   // turned away before the print queue saw it
        else -> Said.UNCLEAR                                          // also HTTP 5xx: that can come after the job was taken
    }

    /** The same for a Validate-Job. A printer that does not know that request (0x0501) has not said anything about the settings. */
    fun saidToCheck(http: Int, ipp: Int): Said = if (http == 200 && ipp == 0x0501) Said.UNCLEAR else said(http, ipp)

    /**
     * Gets one photo printed once.
     *
     * @param asks how many ways of asking there are, best first
     * @param check asks way [it] without the photo
     * @param send sends the photo, asked in way [it]
     * @param state the printer-state now (see [IDLE])
     * @param pause waits that many milliseconds
     * @param refused way [it] was refused for real: nothing printed
     */
    fun run(asks: Int, check: (Int) -> Said, send: (Int) -> Said, state: () -> Int, pause: (Long) -> Unit, refused: (Int) -> Unit): Result {
        var looks = 0
        while (looks < WAIT_LOOKS && state() == PRINTING) { looks++; pause(WAIT_EVERY_MS) }
        val neverIdle = looks == WAIT_LOOKS

        val (first, sure) = firstTaken(asks, check)
        var ask = first
        var busy = 0
        var watched = 0L
        while (ask < asks) {
            val s = send(ask)
            when (s) {
                Said.YES -> return Result(End.TAKEN, ask, alwaysPrinting = neverIdle)
                Said.UNCLEAR -> return Result(End.MAY_HAVE_PRINTED, ask)
                Said.NOT_HERE -> ask++
                Said.BUSY, Said.NO -> {
                    if (s == Said.BUSY && neverIdle) return Result(End.BUSY, ask)        // still the sheet before: it did not take this one
                    when (watch(state, pause)) {
                        IDLE -> {
                            watched += WATCH_LOOKS * WATCH_EVERY_MS
                            if (s == Said.BUSY) {
                                if (++busy > 3 || watched >= ENOUGH_MS) return Result(End.BUSY, ask)
                            } else {
                                refused(ask)
                                if (sure || watched >= ENOUGH_MS) return Result(End.REFUSED, ask)
                                ask++
                            }
                        }
                        STOPPED -> return Result(End.REFUSED, ask)                       // no paper, no ink, a jam: asking another way will not help
                        else -> return Result(End.MAY_HAVE_PRINTED, ask)
                    }
                }
            }
        }
        return Result(End.REFUSED, asks - 1)
    }

    /** [IDLE] only when the printer said so at every look. Else the first other thing it said (0 when it did not answer). */
    private fun watch(state: () -> Int, pause: (Long) -> Unit): Int {
        for (i in 0 until WATCH_LOOKS) {
            pause(WATCH_EVERY_MS)
            val st = state()
            if (st != IDLE) return st
        }
        return IDLE
    }

    /** The first way of asking the printer says yes to, and true. When it cannot be asked like this: the first one it has not refused, and false. */
    private fun firstTaken(asks: Int, check: (Int) -> Said): Pair<Int, Boolean> {
        for (i in 0 until asks) {
            when (check(i)) {
                Said.NO, Said.NOT_HERE -> continue
                Said.YES -> return i to true
                else -> return i to false
            }
        }
        return 0 to false                                             // it refused them all without the photo: try them for real
    }
}
