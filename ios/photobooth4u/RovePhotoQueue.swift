import Foundation

/// Roving: the photos the camera has announced that are not safely on the iPad / iPhone yet. Same rules as Android's RovePhotoQueue.kt.
///
/// A camera tells about a new photo once. Before this list, a photo whose download failed at that moment (camera still writing the card,
/// a USB or Wi-Fi hiccup, the camera dropping off) was forgotten and stayed only on the SD card. Now a photo leaves the list when it is
/// saved, when it is not a JPEG, or after `maxTries` tries.
///
/// After a reconnect, `catchUp` compares the card with what was there before, and adds the photos taken in between.
/// Key is what the camera calls a photo: a PTP handle (USB, Wi-Fi) or a path / URL (Canon CCAPI, Sony, GoPro).
final class RovePhotoQueue<Key: Hashable> {

    final class Item {
        let key: Key
        var format: UInt16
        var size: Int
        let ram: Bool                       // waits in the camera's memory, not on its card
        let fromCard: Bool                  // found by catchUp
        fileprivate(set) var tries = 0
        fileprivate var dueAt: Int64 = 0
        private var lastBytes = -1

        fileprivate init(key: Key, format: UInt16, size: Int, ram: Bool, fromCard: Bool) {
            self.key = key; self.format = format; self.size = size; self.ram = ram; self.fromCard = fromCard
        }

        /// All of it? A camera can announce a wrong size: the same complete JPEG twice in a row is all of it too.
        func whole(_ b: Data) -> Bool {
            if b.count <= 4 { return false }
            if size <= 0 || b.count >= size { return true }
            let same = b.count == lastBytes
            lastBytes = b.count
            return same && RoveJpeg.isJpeg(b) && RoveJpeg.hasEnd(b)
        }
    }

    private let maxTries = 12
    private let sameNewsMs: Int64 = 15_000              // the same photo announced twice (two event channels)
    private let catchUpWithinMs: Int64 = 3 * 3_600_000  // after a longer break it is another event
    private let catchUpMax = 150
    private let rawAloneMs: Int64 = 7_000               // the JPEG of a RAW + JPEG can follow a moment later

    private let lock = NSLock()
    private var items: [Item] = []
    private var done: [Key: Int64] = [:]                // saved or skipped on purpose, and when
    private var savedSizes = Set<Int>()
    private var newestDate = ""                         // camera clock, "20261227T190000", of the newest photo saved
    private var baseCamera = ""
    private var baseline: Set<Key>?
    private var contactAt: Int64 = 0
    private var rawAt: Int64 = 0
    private var savedAt: Int64 = -100_000
    private var lost = 0
    private var caughtUp = 0

    private func clock() -> Int64 { Int64(DispatchTime.now().uptimeNanoseconds / 1_000_000) }
    private func locked<T>(_ f: () -> T) -> T { lock.lock(); defer { lock.unlock() }; return f() }

    /// The camera announced a photo. A new announcement counts even for a known number: a formatted card starts counting again.
    func add(_ key: Key, format: UInt16 = 0, size: Int = 0, ram: Bool = false) { locked { addLocked(key, format, size, ram) } }

    private func addLocked(_ key: Key, _ format: UInt16, _ size: Int, _ ram: Bool) {
        if !ram {
            if items.contains(where: { !$0.ram && $0.key == key }) { return }
            if let at = done[key], clock() - at < sameNewsMs { return }
        }
        items.append(Item(key: key, format: format, size: size, ram: ram, fromCard: false))
    }

    /// From a list of files that is read again and again: only what was never seen.
    func addUnseen(_ key: Key) {
        locked { if done[key] == nil && baseline?.contains(key) != true { addLocked(key, 0, 0, false) } }
    }

    func next() -> Item? { locked { let t = clock(); return items.first { $0.dueAt <= t } } }
    func waiting() -> Int { locked { items.count } }
    func knowsCard() -> Bool { locked { baseline != nil } }

    func saved(_ item: Item, bytes: Int) {
        locked { items.removeAll { $0 === item }; if !item.ram { done[item.key] = clock() }; if item.fromCard { caughtUp += 1 }; noteLocked(bytes) }
    }
    func savedDirect(_ key: Key, bytes: Int) {
        locked { items.removeAll { !$0.ram && $0.key == key }; done[key] = clock(); noteLocked(bytes) }
    }
    func noteSaved(bytes: Int) { locked { noteLocked(bytes) } }
    private func noteLocked(_ bytes: Int) { if bytes > 0 { savedSizes.insert(bytes) }; savedAt = clock(); rawAt = 0 }
    func noteDate(_ date: String) { locked { if date.count >= 15 && date > newestDate { newestDate = date } } }

    func skipped(_ item: Item, raw: Bool = false) {
        locked {
            items.removeAll { $0 === item }
            if !item.ram { done[item.key] = clock() }
            if raw && !item.fromCard && rawAt == 0 && clock() - savedAt > rawAloneMs { rawAt = clock() }
        }
    }

    /// The download did not work: later again, or (true) given up.
    @discardableResult
    func failed(_ item: Item) -> Bool {
        locked {
            item.tries += 1
            if item.tries >= maxTries {
                items.removeAll { $0 === item }
                if !item.ram { done[item.key] = clock() }
                lost += 1
                return true
            }
            item.dueAt = clock() + min(8_000, 250 << Int64(min(item.tries - 1, 5)))
            return false
        }
    }

    /// Is this file from the card really one we miss, not an older photo from another card or one that came through under another number?
    func wanted(size: Int, date: String) -> Bool {
        locked { !(size > 0 && savedSizes.contains(size)) && !(date.count >= 15 && !newestDate.isEmpty && date < newestDate) }
    }

    /// The connection is fine right now.
    func contact() { locked { contactAt = clock() } }

    /// The camera went away: what only waited in its memory cannot be fetched any more.
    func connectionLost() {
        locked { let n = items.filter { $0.ram }.count; if n > 0 { items.removeAll { $0.ram }; lost += n } }
    }

    /// Connected: `onCard` is every photo on the card now. The first time this is only remembered. When the same camera comes back
    /// soon, what was added since is put on the list. Returns how many.
    @discardableResult
    func catchUp(camera: String, onCard: [Key]) -> Int {
        locked {
            let before = baseline
            let now = Set(onCard)
            let again = before != nil && camera == baseCamera && clock() - contactAt < catchUpWithinMs
            baseCamera = camera
            contactAt = clock()
            baseline = now
            guard again, let old = before else {
                items.removeAll(); done.removeAll(); savedSizes.removeAll(); newestDate = ""
                return 0
            }
            items.removeAll { !$0.ram && !now.contains($0.key) }        // deleted, or another card
            if !old.isEmpty && old.isDisjoint(with: now) { items.removeAll(); return 0 }
            let queued = Set(items.filter { !$0.ram }.map { $0.key })
            // The newest ones: photos that came through the camera's memory are on the card under another number, and are sorted out by wanted().
            let fresh = onCard.filter { !old.contains($0) && done[$0] == nil && !queued.contains($0) }.suffix(catchUpMax)
            for k in fresh { items.append(Item(key: k, format: 0, size: 0, ram: false, fromCard: true)) }
            return fresh.count
        }
    }

    /// The booth itself used the camera in between: its photos are not roving photos.
    func forget() {
        locked {
            items.removeAll(); done.removeAll(); savedSizes.removeAll(); newestDate = ""; baseline = nil; baseCamera = ""
            rawAt = 0; lost = 0; caughtUp = 0
        }
    }

    /// Something the photographer should know, once; "" when all is well.
    func notice() -> String {
        locked {
            if lost > 0 {
                let n = lost; lost = 0
                return (n == 1 ? "1 photo" : "\(n) photos") + " did not come through from the camera. Check the camera's SD card."
            }
            if caughtUp > 0 && !items.contains(where: { $0.fromCard }) {
                let n = caughtUp; caughtUp = 0
                return "Camera is back. Got " + (n == 1 ? "1 photo" : "\(n) photos") + " taken while it was disconnected."
            }
            if rawAt > 0 && clock() - rawAt > rawAloneMs {
                rawAt = 0
                return "The camera saved a RAW photo only, so it did not reach this device. Set Image quality to JPEG or RAW + JPEG."
            }
            return ""
        }
    }
}

enum RoveJpeg {
    static func isJpeg(_ b: Data) -> Bool { b.count > 4 && b[b.startIndex] == 0xFF && b[b.startIndex + 1] == 0xD8 }

    /// Its end mark is there, and not only the one of the small preview near the start.
    static func hasEnd(_ b: Data) -> Bool {
        guard b.count > 4 else { return false }
        return b.withUnsafeBytes { p -> Bool in
            var k = p.count - 2
            while k >= p.count / 2 { if p[k] == 0xFF && p[k + 1] == 0xD9 { return true }; k -= 1 }
            return false
        }
    }

    /// Tells the same photo that came in twice (by the camera's news and by iPadOS' own) from two different ones.
    static func mark(_ b: Data) -> String {
        var h: UInt64 = 1_469_598_103_934_665_603
        for v in b.suffix(4096) { h = (h ^ UInt64(v)) &* 1_099_511_628_211 }
        for v in b.prefix(4096) { h = (h ^ UInt64(v)) &* 1_099_511_628_211 }
        return "\(b.count)-\(h)"
    }
}
