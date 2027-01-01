package com.photobooth4u.booth

/**
 * One photo in, one sheet out: when may a photo be sent to a printer again?
 *
 * The app knows a few ways to ask for a borderless page and tries the next one when the printer says no. A client's Canon SELPHY CP1500
 * (USB, 2027-01-01) printed two sheets for every session although the booth asked for one page and one copy. An answer the app could not
 * read counted as a "no", so the photo went out again while the first sheet was already printing.
 *
 * The rules for a printer that must get a photo once (every Canon SELPHY):
 *  1. Ask first without the photo (Validate-Job). Nothing can print from that, so finding the way that works costs no paper.
 *  2. Send the photo. Only a clear "no" from a printer that also says it is idle lets it go out once more, asked another way.
 *  3. Anything else (no answer, an answer that makes no sense, a "no" from a printer that is printing) ends the job. The operator looks at
 *     the printer and decides; the app never guesses with paper.
 *
 * No Android code in here, so android/tests/ipp-send-once can run it on a computer.
 */
object IppSendOnce {

    /** What the printer's answer means. */
    enum class Said {
        YES,        // it has the job
        NO,         // it read the request and refused it
        BUSY,       // it is still printing the sheet before this one and did not take this one
        NOT_HERE,   // no print queue at this address
        UNCLEAR     // no answer, or one that does not say whether it has the job
    }

    /** printer-state, as the printer reports it. 0: it did not say. */
    const val IDLE = 3
    const val PRINTING = 4
    const val STOPPED = 5

    enum class End { TAKEN, REFUSED, BUSY, MAY_HAVE_PRINTED }

    /** @param ask which way of asking was the last one. @param photos how many times the photo left the tablet. */
    class Result(val end: End, val ask: Int, val photos: Int)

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
     */
    fun run(asks: Int, check: (Int) -> Said, send: (Int) -> Said, state: () -> Int, pause: (Long) -> Unit, busyTries: Int = 24): Result {
        var ask = firstTaken(asks, check)
        var photos = 0
        while (ask < asks) {
            var s = send(ask)
            photos++
            var tries = 0
            while (s == Said.BUSY && tries < busyTries) {
                tries++
                pause(2500)
                if (state() == PRINTING) continue                     // still on the sheet before this one: wait, without sending the photo again
                s = send(ask)
                photos++
            }
            when (s) {
                Said.YES -> return Result(End.TAKEN, ask, photos)
                Said.BUSY -> return Result(End.BUSY, ask, photos)
                Said.UNCLEAR -> return Result(End.MAY_HAVE_PRINTED, ask, photos)
                Said.NOT_HERE -> ask++
                Said.NO -> {
                    pause(1500)                                       // a printer that took the photo after all has started on it by now
                    when (state()) {
                        IDLE -> ask++
                        STOPPED -> return Result(End.REFUSED, ask, photos)          // no paper, no ink, a jam: asking another way will not help
                        else -> return Result(End.MAY_HAVE_PRINTED, ask, photos)
                    }
                }
            }
        }
        return Result(End.REFUSED, asks - 1, photos)
    }

    /** The first way of asking the printer says yes to. When it cannot be asked like this: the first one it has not refused. */
    private fun firstTaken(asks: Int, check: (Int) -> Said): Int {
        for (i in 0 until asks) {
            when (check(i)) {
                Said.NO, Said.NOT_HERE -> continue
                else -> return i
            }
        }
        return 0                                                      // it refused them all without the photo: try them for real
    }
}
