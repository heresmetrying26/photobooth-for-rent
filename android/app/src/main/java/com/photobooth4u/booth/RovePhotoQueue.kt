package com.photobooth4u.booth

/**
 * Roving: the photos the camera has announced that are not safely on the phone yet.
 *
 * A camera tells about a new photo once. Before this list, a photo whose download failed at that moment (camera still writing the card,
 * a USB or Wi-Fi hiccup, the camera dropping off) was forgotten and stayed only on the SD card. Now a photo leaves the list when it is
 * saved, when it is not a JPEG, or after [MAX_TRIES] tries.
 *
 * After a reconnect, [catchUp] compares the card with what was there before, and adds the photos taken in between.
 * K is what the camera calls a photo: a PTP handle (USB, Wi-Fi) or a path / URL (Canon CCAPI, Sony, GoPro).
 */
internal class RovePhotoQueue<K : Any>(private val clock: () -> Long = { System.nanoTime() / 1_000_000L }) {

    companion object {
        const val MAX_TRIES = 12
        private const val SAME_NEWS_MS = 15_000L                    // the same photo announced twice (two event channels)
        private const val CATCH_UP_WITHIN_MS = 3 * 3600_000L        // after a longer break it is another event
        private const val CATCH_UP_MAX = 150
        private const val RAW_ALONE_MS = 7_000L                     // the JPEG of a RAW + JPEG can follow a moment later

        fun isJpeg(b: ByteArray): Boolean = b.size > 4 && b[0] == 0xFF.toByte() && b[1] == 0xD8.toByte()

        /** Its end mark is there, and not only the one of the small preview near the start. */
        fun hasEnd(b: ByteArray): Boolean {
            for (k in b.size - 2 downTo b.size / 2) if (b[k] == 0xFF.toByte() && b[k + 1] == 0xD9.toByte()) return true
            return false
        }
    }

    class Item<K>(val key: K, var fmt: Int, var size: Int, val ram: Boolean, val fromCard: Boolean) {
        var tries = 0
        var dueAt = 0L
        private var lastBytes = -1

        /** All of it? A camera can announce a wrong size: the same complete JPEG twice in a row is all of it too. */
        fun whole(b: ByteArray): Boolean {
            if (b.size <= 4) return false
            if (size <= 0 || b.size >= size) return true
            val same = b.size == lastBytes
            lastBytes = b.size
            return same && isJpeg(b) && hasEnd(b)
        }
    }

    private val items = ArrayList<Item<K>>()
    private val done = HashMap<K, Long>()                           // saved or skipped on purpose, and when
    private val savedSizes = HashSet<Int>()
    private var newestDate = ""                                     // camera clock, "20261227T190000", of the newest photo saved
    private var baseCamera = ""
    private var baseline: Set<K>? = null
    private var contactAt = 0L
    private var rawAt = 0L
    private var savedAt = -100_000L
    private var lost = 0
    private var caughtUp = 0

    /** The camera announced a photo. A new announcement counts even for a known number: a formatted card starts counting again. */
    @Synchronized fun add(key: K, fmt: Int = 0, size: Int = 0, ram: Boolean = false): Boolean {
        if (!ram) {
            if (items.any { !it.ram && it.key == key }) return false
            val at = done[key]
            if (at != null && clock() - at < SAME_NEWS_MS) return false
        }
        items.add(Item(key, fmt, size, ram, false))
        return true
    }

    /** From a list of files that is read again and again: only what was never seen. */
    @Synchronized fun addUnseen(key: K): Boolean {
        if (done.containsKey(key) || baseline?.contains(key) == true) return false
        return add(key)
    }

    @Synchronized fun next(): Item<K>? { val t = clock(); return items.firstOrNull { it.dueAt <= t } }
    @Synchronized fun waiting(): Int = items.size
    @Synchronized fun knowsCard(): Boolean = baseline != null

    @Synchronized fun saved(item: Item<K>, bytes: Int) { items.remove(item); if (item.fromCard) caughtUp++; if (!item.ram) done[item.key] = clock(); noteSaved(bytes) }
    @Synchronized fun savedDirect(key: K, bytes: Int) { items.removeAll { !it.ram && it.key == key }; done[key] = clock(); noteSaved(bytes) }
    @Synchronized fun noteSaved(bytes: Int) { if (bytes > 0) savedSizes.add(bytes); savedAt = clock(); rawAt = 0L }
    @Synchronized fun noteDate(date: String) { if (date.length >= 15 && date > newestDate) newestDate = date }

    @Synchronized fun skipped(item: Item<K>, raw: Boolean = false) {
        items.remove(item)
        if (!item.ram) done[item.key] = clock()
        if (raw && !item.fromCard && rawAt == 0L && clock() - savedAt > RAW_ALONE_MS) rawAt = clock()
    }

    /** The download did not work: later again, or (true) given up. */
    @Synchronized fun failed(item: Item<K>): Boolean {
        item.tries++
        if (item.tries >= MAX_TRIES) { items.remove(item); if (!item.ram) done[item.key] = clock(); lost++; return true }
        item.dueAt = clock() + minOf(8_000L, 250L shl minOf(item.tries - 1, 5))
        return false
    }

    /** Is this file from the card really one we miss, not an older photo from another card or one that came through under another number? */
    @Synchronized fun wanted(size: Int, date: String): Boolean =
        !(size > 0 && savedSizes.contains(size)) && !(date.length >= 15 && newestDate.isNotEmpty() && date < newestDate)

    /** The connection is fine right now. */
    @Synchronized fun contact() { contactAt = clock() }

    /** The camera went away: what only waited in its memory cannot be fetched any more. */
    @Synchronized fun connectionLost() {
        val n = items.count { it.ram }
        if (n > 0) { items.removeAll { it.ram }; lost += n }
    }

    /**
     * Connected: [onCard] is every photo on the card now. The first time this is only remembered. When the same camera comes back
     * soon, what was added since is put on the list. Returns how many.
     */
    @Synchronized fun catchUp(camera: String, onCard: List<K>): Int {
        val before = baseline
        val now = HashSet(onCard)
        val again = before != null && camera == baseCamera && clock() - contactAt < CATCH_UP_WITHIN_MS
        baseCamera = camera
        contactAt = clock()
        baseline = now
        if (!again) { items.clear(); done.clear(); savedSizes.clear(); newestDate = ""; return 0 }
        items.removeAll { !it.ram && it.key !in now }               // deleted, or another card
        if (before!!.isNotEmpty() && before.none { it in now }) { items.clear(); return 0 }
        // The newest ones: photos that came through the camera's memory are on the card under another number, and are sorted out by wanted().
        val fresh = onCard.filter { k -> k !in before && !done.containsKey(k) && items.none { it.key == k } }.takeLast(CATCH_UP_MAX)
        for (k in fresh) items.add(Item(k, 0, 0, false, true))
        return fresh.size
    }

    /** The booth itself used the camera in between: its photos are not roving photos. */
    @Synchronized fun forget() {
        items.clear(); done.clear(); savedSizes.clear(); newestDate = ""; baseline = null; baseCamera = ""; rawAt = 0L; lost = 0; caughtUp = 0
    }

    /** Something the photographer should know, once; "" when all is well. */
    @Synchronized fun notice(): String {
        if (lost > 0) {
            val n = lost; lost = 0
            return (if (n == 1) "1 photo" else "$n photos") + " did not come through from the camera. Check the camera's SD card."
        }
        if (caughtUp > 0 && items.none { it.fromCard }) {
            val n = caughtUp; caughtUp = 0
            return "Camera is back. Got " + (if (n == 1) "1 photo" else "$n photos") + " taken while it was disconnected."
        }
        if (rawAt > 0L && clock() - rawAt > RAW_ALONE_MS) {
            rawAt = 0L
            return "The camera saved a RAW photo only, so it did not reach this phone. Set Image quality to JPEG or RAW + JPEG."
        }
        return ""
    }
}
