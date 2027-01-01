import Foundation
import UIKit
import Photos
import Network
import os

/**
 * photobooth4u — iOS / iPadOS Local Event & Photo Storage
 *
 * Mirrors desktop/lib/photos.mjs and Android's PBLocal.kt.
 * Saves photos directly onto the iPad's Documents/Pictures/photobooth4u folder
 * and Photos Library. Guests scanning QR codes over local Wi-Fi download photos
 * from LocalShareServer.
 */
class PBLocal {

    static let shared = PBLocal()

    struct Folder: Codable {
        let slug: String
        let id: String
        let name: String
        let sub: String
        var at: Int64
        /// The highest session number used before photos were deleted, so a deleted session's number (and file name) never comes back
        /// for another guest: the first guest's old link would open that guest's photo. Optional: older folders.json files have none.
        var lastN: Int? = nil
    }

    struct GuestCode: Codable {
        let slug: String
        var files: [String]
        let first: Int64
    }

    struct SpinCloudContext {
        var folderKey: String = ""
        var eventName: String = ""
        var driveFolderId: String = ""
        var opKey: String = ""
        var licence: String = ""
        var mid: String = ""
        var token: String = ""
        var deviceId: String = ""
        var standaloneAllowed: Bool = false
    }

    private let lock = NSLock()
    // Serialize Apple Photos imports so saving composite + 4 solo photos doesn't spawn 5 concurrent assetsd transactions.
    private let photosQueue = DispatchQueue(label: "com.photobooth4u.photos", qos: .utility)
    // Photos-app copies that failed since the app started (after a second try and the fallback), and the last reason.
    // Sent back with every save (saveStatus) so the booth can tell the operator; before, a failed copy was silent.
    private let photosStatLock = NSLock()
    private var photosFailedCount = 0
    private var photosLastError = ""
    private var folders: [String: Folder] = [:]
    private var activeSlug: String = ""
    private var codes: [String: GuestCode] = [:]
    private let indexFile: URL
    private let codesFile: URL
    private var _spinContext = SpinCloudContext()
    var spinContext: SpinCloudContext {
        get { lock.lock(); defer { lock.unlock() }; return _spinContext }
        set { lock.lock(); _spinContext = newValue; lock.unlock() }
    }

    let rootDir: URL
    var guestView: String = "all"

    private let pathMonitor = NWPathMonitor()
    private let onlineLock = NSLock()
    private var onlineNow = true
    private var cellularNow = false
    var onOnlineChange: ((Bool) -> Void)?
    var onNetworkUpdate: ((Bool, String, String) -> Void)?

    /// The app's own working files: event list, guest codes, the booth update (booth-ota.html), 360 overlays / music and raw
    /// 360 clips. Kept in Application Support, NOT in Documents: Documents is what the Files app shows (On My iPad ›
    /// photobooth4u, Info.plist UIFileSharingEnabled) so operators can reach their photos, and these must not be edited or
    /// deleted there. Older versions kept them in Documents: they are moved here once, the first time this is used (before
    /// anything reads them through the new paths).
    static let internalRoot: URL = {
        let fm = FileManager.default
        let root = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("pb4u-internal", isDirectory: true)
        try? fm.createDirectory(at: root, withIntermediateDirectories: true)
        let docs = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
        for name in PBLocal.internalNames {
            PBLocal.moveOutOfDocuments(docs.appendingPathComponent(name), to: root.appendingPathComponent(name))
        }
        return root
    }()
    static let internalNames = ["folders.json", "guestcodes.json", "booth-ota.html", "pb360_overlays", "pb360_pending"]

    /// Moves one old Documents item to its new place. A folder that already exists there gets the old one's items that
    /// it does not have yet; an old file whose new copy already exists is removed (the new copy is the live one).
    private static func moveOutOfDocuments(_ old: URL, to new: URL) {
        let fm = FileManager.default
        var oldIsDir: ObjCBool = false
        guard fm.fileExists(atPath: old.path, isDirectory: &oldIsDir) else { return }
        if !fm.fileExists(atPath: new.path) {
            if (try? fm.moveItem(at: old, to: new)) == nil, (try? fm.copyItem(at: old, to: new)) != nil {
                try? fm.removeItem(at: old)
            }
            return
        }
        if oldIsDir.boolValue {
            for item in (try? fm.contentsOfDirectory(at: old, includingPropertiesForKeys: nil)) ?? [] {
                moveOutOfDocuments(item, to: new.appendingPathComponent(item.lastPathComponent))
            }
            if ((try? fm.contentsOfDirectory(atPath: old.path)) ?? ["?"]).isEmpty { try? fm.removeItem(at: old) }
        } else {
            try? fm.removeItem(at: old)
        }
    }

    private init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.rootDir = docs.appendingPathComponent("Pictures/photobooth4u")
        self.indexFile = PBLocal.internalRoot.appendingPathComponent("folders.json")
        self.codesFile = PBLocal.internalRoot.appendingPathComponent("guestcodes.json")

        try? FileManager.default.createDirectory(at: rootDir, withIntermediateDirectories: true)
        loadIndex()
        loadCodes()

        pathMonitor.pathUpdateHandler = { [weak self] path in
            guard let self = self else { return }
            let online = (path.status == .satisfied)
            let cellular = (path.status == .satisfied && path.usesInterfaceType(.cellular))
            self.onlineLock.lock()
            let changed = (self.onlineNow != online)
            self.onlineNow = online
            self.cellularNow = cellular
            self.onlineLock.unlock()
            let lan = self.lanBase()
            let loc = self.localBase()
            DispatchQueue.main.async {
                self.onNetworkUpdate?(online, lan, loc)
                if changed {
                    self.onOnlineChange?(online)
                }
            }
        }
        pathMonitor.start(queue: DispatchQueue(label: "com.photobooth4u.netmon"))
    }

    func isOnline() -> Bool {
        onlineLock.lock()
        let v = onlineNow
        onlineLock.unlock()
        return v
    }

    /// True when the active default internet route goes over Cellular (e.g. Plan B: Cellular iPad joined to Wi-Fi Direct with blank Router).
    func isCellular() -> Bool {
        onlineLock.lock()
        let v = cellularNow
        onlineLock.unlock()
        return v
    }

    // MARK: - Index & Guest Code Persistence

    private func loadIndex() {
        guard let data = try? Data(contentsOf: indexFile),
              let list = try? JSONDecoder().decode([Folder].self, from: data) else { return }
        for f in list { folders[f.slug] = f }
    }

    private func saveIndex() {
        let list = Array(folders.values)
        if let data = try? JSONEncoder().encode(list) {
            try? data.write(to: indexFile)
        }
    }

    private func loadCodes() {
        guard let data = try? Data(contentsOf: codesFile),
              let map = try? JSONDecoder().decode([String: GuestCode].self, from: data) else { return }
        codes = map
    }

    private func saveCodes() {
        if let data = try? JSONEncoder().encode(codes) {
            try? data.write(to: codesFile)
        }
    }

    func folderBySlug(_ slug: String) -> Folder? {
        lock.lock()
        defer { lock.unlock() }
        return folders[slug]
    }

    func latestFolder() -> Folder? {
        lock.lock()
        defer { lock.unlock() }
        if !activeSlug.isEmpty, let active = folders[activeSlug] {
            return active
        }
        return folders.values.max { $0.at < $1.at }
    }

    func ensureDefaultEventFolder(name: String? = nil) -> Folder {
        let clean = safeName(name)
        if !clean.isEmpty {
            return folderFor(folderKey: clean, subfolder: nil)
        }
        let ctxKey = safeName(spinContext.folderKey)
        if !ctxKey.isEmpty {
            return folderFor(folderKey: ctxKey, subfolder: nil)
        }
        if let latest = latestFolder() {
            return latest
        }
        return folderFor(folderKey: nil, subfolder: nil)
    }

    /// The guest's own page of a 360 video (360 Settings > Online mode), ready before the upload has finished. nil = use the Wi-Fi link.
    func onlineShareUrl(slug: String, filename: String) -> String? {
        return SpinOnline.shared.link(slug: slug, filename: filename, noWifi: lanBase().isEmpty)
    }

    // Booth Wi-Fi for guests, set in the 360 Sharing Station card. The Sharing Station shows it as a Wi-Fi join QR
    // (step 1, before the video QR), so guests of an offline booth join the right network with one scan.
    private static let guestWifiSsidKey = "pb4u_guest_wifi_ssid"
    private static let guestWifiPassKey = "pb4u_guest_wifi_pass"

    // 360 videos recorded but not yet on the Sharing Station (rendering or waiting). Set by the 360 screen on the main
    // thread, read by the share server's threads for the station's "videos on the way" note.
    private let spinPendingLock = NSLock()
    private var spinPendingCount = 0

    func setSpinPendingVideos(_ count: Int) {
        spinPendingLock.lock()
        spinPendingCount = max(0, count)
        spinPendingLock.unlock()
    }

    func spinPendingVideos() -> Int {
        spinPendingLock.lock()
        defer { spinPendingLock.unlock() }
        return spinPendingCount
    }

    func guestWifi() -> (ssid: String, pass: String)? {
        let ud = UserDefaults.standard
        let ssid = (ud.string(forKey: PBLocal.guestWifiSsidKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ssid.isEmpty else { return nil }
        return (ssid, ud.string(forKey: PBLocal.guestWifiPassKey) ?? "")
    }

    func setGuestWifi(ssid: String, pass: String) {
        let ud = UserDefaults.standard
        let s = String(ssid.trimmingCharacters(in: .whitespacesAndNewlines).prefix(32))
        ud.set(s, forKey: PBLocal.guestWifiSsidKey)
        ud.set(s.isEmpty ? "" : String(pass.prefix(63)), forKey: PBLocal.guestWifiPassKey)
    }

    func overlaysDirectory() -> URL {
        let dir = PBLocal.internalRoot.appendingPathComponent("pb360_overlays", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    func findSessionFiles(in dir: URL, prefix: String) -> [URL] {
        guard !prefix.isEmpty else { return [] }
        return photosIn(dir: dir).filter {
            let n = $0.lastPathComponent
            return n.hasPrefix(prefix + "_") || n.hasPrefix(prefix + ".")
        }
    }

    func guestCode(_ code: String) -> GuestCode? {
        lock.lock()
        defer { lock.unlock() }
        return codes[code]
    }

    func dirOf(folder: Folder) -> URL {
        if !folder.sub.isEmpty {
            return rootDir.appendingPathComponent(folder.name).appendingPathComponent(folder.sub)
        }
        return rootDir.appendingPathComponent(folder.name)
    }

    func photomanDirOf(folder: Folder) -> URL {
        let pmRoot = rootDir.appendingPathComponent("Photoman")
        if !folder.sub.isEmpty {
            return pmRoot.appendingPathComponent(folder.name).appendingPathComponent(folder.sub)
        }
        return pmRoot.appendingPathComponent(folder.name)
    }

    private func photomanDirFor(dir: URL) -> URL? {
        let rootPrefix = rootDir.standardizedFileURL.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/"
        let dirPath = dir.standardizedFileURL.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard dirPath.hasPrefix(rootPrefix) else { return nil }
        let rel = String(dirPath.dropFirst(rootPrefix.count))
        guard !rel.isEmpty, !rel.hasPrefix("Photoman/") else { return nil }
        return rootDir.appendingPathComponent("Photoman").appendingPathComponent(rel)
    }

    func galleryTitle(folder: Folder) -> String {
        return folder.sub.isEmpty ? folder.name : "\(folder.name) · \(folder.sub)"
    }

    private func categoryOf(_ name: String) -> String {
        let lower = name.lowercased()
        // The guest ticked "OK to post on social media": all of that session's files go in one folder (masters excluded, as on the laptop).
        if lower.contains("_ok-to-post") && !lower.hasSuffix("_master.png") { return "OK to post" }
        if lower.hasSuffix(".gif") || lower.range(of: "_gif[._]", options: .regularExpression) != nil {
            return "GIFs"
        }
        if lower.hasSuffix(".mp4") || lower.hasSuffix(".webm") || lower.hasSuffix(".mov") || lower.hasSuffix(".m4v") || lower.hasPrefix("360_") {
            return "360 Videos"
        }
        if lower.range(of: "_solo_\\d+", options: .regularExpression) != nil {
            return "Solo Shots"
        }
        return "Prints"
    }

    private let subdirs = ["Prints", "Solo Shots", "GIFs", "360 Videos", "OK to post"]

    private func findInBase(_ baseDir: URL, name: String) -> URL? {
        let direct = baseDir.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: direct.path) { return direct }
        let cat = baseDir.appendingPathComponent(categoryOf(name)).appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: cat.path) { return cat }
        for sub in subdirs {
            let p = baseDir.appendingPathComponent(sub).appendingPathComponent(name)
            if FileManager.default.fileExists(atPath: p.path) { return p }
        }
        return nil
    }

    func findFile(in dir: URL, name: String) -> URL? {
        guard !name.isEmpty, !name.hasPrefix("."), !name.contains("/"), !name.contains("\\"), !name.contains("..") else {
            return nil
        }
        if let found = findInBase(dir, name: name) { return found }
        if let pmDir = photomanDirFor(dir: dir), let found = findInBase(pmDir, name: name) { return found }
        return nil
    }

    func photosIn(dir: URL) -> [URL] {
        let exts = Set(["jpg", "jpeg", "png", "webp", "gif", "mp4", "webm", "mov", "m4v"])
        var out: [URL] = []
        var seen = Set<String>()

        func scan(_ folderUrl: URL, rootLevel: Bool) {
            guard let items = try? FileManager.default.contentsOfDirectory(
                at: folderUrl,
                includingPropertiesForKeys: [.contentModificationDateKey, .isDirectoryKey]
            ) else { return }
            for u in items {
                let n = u.lastPathComponent
                if n.hasPrefix(".") || n == "done" || n == ".thumbs" { continue }
                let isDir = (try? u.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
                if isDir {
                    if rootLevel && subdirs.contains(n) { scan(u, rootLevel: false) }
                } else if exts.contains(u.pathExtension.lowercased()) {
                    if seen.insert(n).inserted { out.append(u) }
                }
            }
        }
        scan(dir, rootLevel: true)
        if let pmDir = photomanDirFor(dir: dir), FileManager.default.fileExists(atPath: pmDir.path) {
            scan(pmDir, rootLevel: true)
        }

        return out.sorted { u1, u2 in
            let d1 = (try? u1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let d2 = (try? u2.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return d1 > d2
        }
    }

    // MARK: - Safe Naming

    private func safeName(_ str: String?) -> String {
        guard let s = str else { return "" }
        let invalid = CharacterSet(charactersIn: "\\/:*?\"<>|\0")
        var cleaned = s.components(separatedBy: invalid).joined(separator: " ")
        cleaned = cleaned.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        if cleaned.count > 80 { cleaned = String(cleaned.prefix(80)).trimmingCharacters(in: .whitespaces) }
        return cleaned
    }

    private func todayString() -> String {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.dateFormat = "yyyy-MM-dd"
        return fmt.string(from: Date())
    }

    private func nextSessionNumber(in dir: URL, folder: Folder) -> Int {
        var maxNum = folder.lastN ?? 0
        for u in photosIn(dir: dir) {
            let n = u.lastPathComponent
            if let r = n.range(of: "^(?:BONUS_)?(\\d+)_", options: .regularExpression) {
                let sub = String(n[r]).replacingOccurrences(of: "BONUS_", with: "").replacingOccurrences(of: "_", with: "")
                if let val = Int(sub), val > maxNum { maxNum = val }
            }
        }
        return maxNum + 1
    }

    private func folderFor(folderKey: String?, subfolder: String?) -> Folder {
        lock.lock()
        defer { lock.unlock() }

        var name = safeName(folderKey)
        if name.isEmpty { name = "Photobooth " + todayString() }
        let sub = safeName(subfolder)
        let id = (name + (sub.isEmpty ? "" : "/\(sub)")).lowercased()

        let now = Int64(Date().timeIntervalSince1970 * 1000)
        if var existing = folders.values.first(where: { $0.id == id }) {
            let switched = (activeSlug != existing.slug)
            if switched || now - existing.at > 1000 {
                let maxAt = folders.values.map { $0.at }.max() ?? 0
                existing.at = max(now, maxAt + 1)
                folders[existing.slug] = existing
                activeSlug = existing.slug
                saveIndex()
            } else {
                activeSlug = existing.slug
            }
            let dir = dirOf(folder: existing)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            return existing
        }

        let slug = UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(10).lowercased()
        let maxAt = folders.values.map { $0.at }.max() ?? 0
        let newFolder = Folder(slug: String(slug), id: id, name: name, sub: sub, at: max(now, maxAt + 1))
        folders[newFolder.slug] = newFolder
        activeSlug = newFolder.slug
        saveIndex()

        let dir = dirOf(folder: newFolder)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return newFolder
    }

    private func noteGuestFile(code: String?, slug: String, file: String) {
        guard let c = code, c.range(of: "^[A-Za-z0-9_-]{16,40}$", options: .regularExpression) != nil else { return }
        lock.lock()
        defer { lock.unlock() }
        var gc = codes[c] ?? GuestCode(slug: slug, files: [], first: Int64(Date().timeIntervalSince1970 * 1000))
        if gc.slug == slug && !gc.files.contains(file) && gc.files.count < 40 {
            gc.files.append(file)
        }
        codes[c] = gc
        saveCodes()
    }

    // MARK: - Deleting photos (Browse & Reprint, and the gallery page opened on this iPad)

    static let ownerNote = "They are deleted from this app and guests\u{2019} QR links to them stop working. This cannot be undone. Copies in the iPad\u{2019}s Photos app stay: delete those in Photos."

    /// Deletes these files of one event from the app. The copy in the Photos app stays: the booth may only add there, not delete.
    /// Returns {"ok":true,"deleted":[...],"failed":[...]}, with "error" when something was left.
    func deletePhotos(slug: String, names: [String]) -> String {
        guard let folder = folderBySlug(slug) else { return jsonErr("This event is not on this iPad anymore.") }
        guard !names.isEmpty else { return jsonErr("No photos were chosen.") }
        let dir = dirOf(folder: folder)
        let used = nextSessionNumber(in: dir, folder: folder) - 1
        let exts = Set(["jpg", "jpeg", "png", "webp", "gif", "mp4", "webm", "mov", "m4v"])
        var gone: [String] = []
        var failed: [String] = []
        for n in names.prefix(200) where !gone.contains(n) && !failed.contains(n) {
            guard !n.isEmpty, !n.hasPrefix("."), !n.contains("/"), !n.contains("\\"), !n.contains(".."),
                  exts.contains((n as NSString).pathExtension.lowercased()) else {
                failed.append(n)
                continue
            }
            if let url = findFile(in: dir, name: n) {
                do {
                    try FileManager.default.removeItem(at: url)
                } catch {
                    if FileManager.default.fileExists(atPath: url.path) {
                        failed.append(n)
                        continue
                    }
                }
            }
            gone.append(n)
        }
        if !gone.isEmpty {
            lock.lock()
            if var f = folders[slug], used > (f.lastN ?? 0) {
                f.lastN = used
                folders[slug] = f
                saveIndex()
            }
            var changed = false      // guests' own pages forget the files too
            for (key, value) in codes where value.slug == slug {
                var gc = value
                gc.files.removeAll { gone.contains($0) }
                if gc.files.count != value.files.count {
                    codes[key] = gc
                    changed = true
                }
            }
            if changed { saveCodes() }
            lock.unlock()
        }
        var reply: [String: Any] = ["ok": true, "deleted": gone, "failed": failed]
        if !failed.isEmpty { reply["error"] = "Some files could not be deleted. Try again in a moment." }
        return jsonStr(reply)
    }

    /// The booth page's window.__PBLocal.deletePhotos(slug, namesJson).
    func deletePhotos(json raw: String) -> String {
        guard let data = raw.data(using: .utf8),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let slug = obj["slug"] as? String, let names = obj["files"] as? [String] else { return jsonErr("Bad request") }
        return deletePhotos(slug: slug, names: names)
    }

    // MARK: - Drive Save Operation (window.__PBLocal.drive)

    func drive(body: String) -> String {
        // Parse JSON, decode base64, and write to disk inside a tight autoreleasepool so the multi-megabyte
        // UTF-8 body, parsed NSDictionary, base64 NSString, and decoded JPEG Data are all released BEFORE
        // guest-code metadata indexing and Apple Photos Library import begin (critical on 3 GB iPads).
        enum DriveOutcome {
            case earlyReturn(String)
            case saved(folderSlug: String, folderUrl: String, shownName: String, dirPath: String, candidate: String, destFile: URL, guestCode: String?, reused: Bool)
        }

        let outcome: DriveOutcome = autoreleasepool {
            guard let data = body.data(using: .utf8),
                  let dict = (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String: Any] else {
                return .earlyReturn(jsonErr("Bad request"))
            }

            let folder = folderFor(folderKey: dict["folderKey"] as? String, subfolder: dict["subfolder"] as? String)
            let dir = dirOf(folder: folder)
            let folderUrl = "pb4u-local:\(folder.slug)"
            let shownName = folder.sub.isEmpty ? folder.name : "\(folder.name) / \(folder.sub)"

            if let resolveOnly = dict["resolveOnly"] as? Bool, resolveOnly {
                return .earlyReturn(jsonStr([
                    "ok": true,
                    "folderUrl": folderUrl,
                    "folderName": shownName,
                    "nextSessionNumber": nextSessionNumber(in: dir, folder: folder),
                    "folderPath": dir.path
                ]))
            }

            guard let b64 = dict["imageBase64"] as? String, !b64.isEmpty,
                  let imgData = Data(base64Encoded: b64, options: .ignoreUnknownCharacters), !imgData.isEmpty else {
                return .earlyReturn(jsonErr("No photo data"))
            }

            var rawName = safeName(dict["filename"] as? String)
            if rawName.isEmpty { rawName = "photo-\(Int64(Date().timeIntervalSince1970 * 1000)).jpg" }
            let extRegex = "\\.(jpe?g|png|webp|gif|mp4|webm)$"
            if rawName.range(of: extRegex, options: [.regularExpression, .caseInsensitive]) == nil {
                rawName += ".jpg"
            }

            let isPhotoman = (dict["photoman"] as? Bool == true) ||
                ((dict["photoman"] as? Int) == 1) ||
                ((dict["photoman"] as? String) == "1") ||
                ((dict["source"] as? String)?.lowercased() == "photoman")
            let pmDir = photomanDirOf(folder: folder)
            let baseDir = isPhotoman ? pmDir : dir
            let cat = categoryOf(rawName)
            let targetDir = baseDir.appendingPathComponent(cat)
            try? FileManager.default.createDirectory(at: targetDir, withIntermediateDirectories: true)

            var candidate = rawName
            var idx = 2
            var reused = false
            lock.lock()
            while FileManager.default.fileExists(atPath: targetDir.appendingPathComponent(candidate).path) ||
                  FileManager.default.fileExists(atPath: baseDir.appendingPathComponent(candidate).path) ||
                  FileManager.default.fileExists(atPath: dir.appendingPathComponent(candidate).path) ||
                  FileManager.default.fileExists(atPath: dir.appendingPathComponent(cat).appendingPathComponent(candidate).path) ||
                  FileManager.default.fileExists(atPath: pmDir.appendingPathComponent(candidate).path) ||
                  FileManager.default.fileExists(atPath: pmDir.appendingPathComponent(cat).appendingPathComponent(candidate).path) ||
                  findFile(in: dir, name: candidate) != nil {
                // The very same picture sent again: the page stopped waiting while this file was still being written (files
                // are written one at a time) and tried again. Answer with the file already saved instead of a copy "name (2)".
                if PBLocal.sameBytes(targetDir.appendingPathComponent(candidate), imgData) {
                    reused = true
                    break
                }
                let base = (rawName as NSString).deletingPathExtension
                let ext = (rawName as NSString).pathExtension
                candidate = "\(base) (\(idx)).\(ext)"
                idx += 1
            }
            let destFile = targetDir.appendingPathComponent(candidate)
            if !reused {
                do {
                    try imgData.write(to: destFile)
                } catch {
                    lock.unlock()
                    var err: [String: Any] = ["ok": false, "error": "Write failed: \(error.localizedDescription)"]
                    err.merge(saveStatus()) { a, _ in a }
                    return .earlyReturn(jsonStr(err))
                }
            }
            lock.unlock()

            return .saved(
                folderSlug: folder.slug,
                folderUrl: folderUrl,
                shownName: shownName,
                dirPath: dir.path,
                candidate: candidate,
                destFile: destFile,
                guestCode: dict["guestCode"] as? String,
                reused: reused
            )
        }

        switch outcome {
        case .earlyReturn(let reply):
            return reply
        case .saved(let slug, let folderUrl, let shownName, let dirPath, let candidate, let destFile, let guestCode, let reused):
            noteGuestFile(code: guestCode, slug: slug, file: candidate)

            // Save photos, animated GIFs, and videos directly to Apple Photos Library (a resent copy is already there)
            if !reused {
                saveToPhotosLibrary(fileUrl: destFile)
            }

            var reply: [String: Any] = [
                "ok": true,
                "fileId": "\(slug)/\(candidate)",
                "downloadUrl": "pb4u-local:\(slug)/\(candidate)",
                "folderUrl": folderUrl,
                "folderName": shownName,
                "folderPath": dirPath,
                "filename": candidate,
                "url": "/e/\(slug)/f/\(candidate)",
                "pageUrl": "/e/\(slug)/p/\(candidate)"
            ]
            if reused { reply["reused"] = true }
            reply.merge(saveStatus()) { a, _ in a }
            return jsonStr(reply)
        }
    }

    /// true when the file at url holds exactly these bytes (size first, so a different photo costs no read).
    private static func sameBytes(_ url: URL, _ data: Data) -> Bool {
        guard !data.isEmpty,
              let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
              let size = (attrs[.size] as? NSNumber)?.intValue,
              size == data.count else { return false }
        return autoreleasepool { () -> Bool in
            guard let existing = try? Data(contentsOf: url, options: .mappedIfSafe) else { return false }
            return existing == data
        }
    }

    /// Sent back with each save so the booth can warn the operator: may this app add to the Photos app, how many copies the
    /// Photos app refused since the app started, and the free storage in MB.
    private func saveStatus() -> [String: Any] {
        var out: [String: Any] = [:]
        let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        out["photosAccess"] = (status == .denied || status == .restricted) ? "denied" : (status == .notDetermined ? "unknown" : "ok")
        photosStatLock.lock()
        out["photosFailed"] = photosFailedCount
        if !photosLastError.isEmpty { out["photosLastError"] = photosLastError }
        photosStatLock.unlock()
        var volume = rootDir
        volume.removeAllCachedResourceValues()   // off the main thread a URL keeps the first answer: the free space would never change
        if let vals = try? volume.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
           let bytes = vals.volumeAvailableCapacityForImportantUsage {
            out["freeMB"] = Int(bytes / 1_048_576)
        }
        return out
    }

    struct SavedVideoResult {
        let ok: Bool
        let slug: String
        let eventTitle: String
        let filename: String
        let destURL: URL?
        let url: String
        let pageUrl: String
        let sessionUrl: String
        let error: String?
    }

    func saveVideoFile(from sourceURL: URL, folderKey: String?, subfolder: String?, filename: String?, saveToPhotos: Bool) -> SavedVideoResult {
        let folder = (folderKey ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? ensureDefaultEventFolder()
            : folderFor(folderKey: folderKey, subfolder: subfolder)
        let dir = dirOf(folder: folder)
        let targetDir = dir.appendingPathComponent("360 Videos", isDirectory: true)
        try? FileManager.default.createDirectory(at: targetDir, withIntermediateDirectories: true)

        let sessionNum = nextSessionNumber(in: dir, folder: folder)
        var rawName = safeName(filename)
        if rawName.isEmpty {
            rawName = "\(sessionNum)_360_spin.mp4"
        }
        let extRegex = "\\.(mp4|mov|webm|m4v)$"
        if rawName.range(of: extRegex, options: [.regularExpression, .caseInsensitive]) == nil {
            rawName += ".mp4"
        }

        var candidate = rawName
        var idx = 2
        lock.lock()
        while FileManager.default.fileExists(atPath: targetDir.appendingPathComponent(candidate).path) ||
              FileManager.default.fileExists(atPath: dir.appendingPathComponent(candidate).path) {
            let base = (rawName as NSString).deletingPathExtension
            let ext = (rawName as NSString).pathExtension
            candidate = "\(base) (\(idx)).\(ext)"
            idx += 1
        }
        let destFile = targetDir.appendingPathComponent(candidate)
        do {
            try FileManager.default.copyItem(at: sourceURL, to: destFile)
        } catch {
            lock.unlock()
            return SavedVideoResult(ok: false, slug: folder.slug, eventTitle: galleryTitle(folder: folder), filename: "", destURL: nil, url: "", pageUrl: "", sessionUrl: "", error: error.localizedDescription)
        }
        lock.unlock()

        if saveToPhotos {
            saveToPhotosLibrary(fileUrl: destFile)
        }

        let prefix = candidate.components(separatedBy: "_").first ?? candidate
        let encName = candidate.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? candidate
        let encPref = prefix.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? prefix
        return SavedVideoResult(
            ok: true,
            slug: folder.slug,
            eventTitle: galleryTitle(folder: folder),
            filename: candidate,
            destURL: destFile,
            url: "/e/\(folder.slug)/f/\(encName)",
            pageUrl: "/e/\(folder.slug)/p/\(encName)",
            sessionUrl: "/e/\(folder.slug)/s/\(encPref)",
            error: nil
        )
    }

    func saveImage(fileName: String, base64: String) -> String {
        let name = safeName(fileName).isEmpty ? "photobooth4u.png" : safeName(fileName)
        guard let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters), !data.isEmpty,
              UIImage(data: data) != nil else {
            return jsonErr("Could not decode image.")
        }
        let dest = rootDir.appendingPathComponent(name)
        try? data.write(to: dest)
        saveToPhotosLibrary(fileUrl: dest)
        return jsonStr(["ok": true, "dir": "Photos & Files"])
    }

    /// Asks for permission to add photos to the Photos app when the app starts, so the iPad's permission box does not
    /// pop up over the camera during the first guest's photo. Does nothing once the question has been answered.
    func requestPhotosAccess() {
        if #available(iOS 14, *) {
            if PHPhotoLibrary.authorizationStatus(for: .addOnly) == .notDetermined {
                PHPhotoLibrary.requestAuthorization(for: .addOnly) { _ in }
            }
        } else if PHPhotoLibrary.authorizationStatus() == .notDetermined {
            PHPhotoLibrary.requestAuthorization { _ in }
        }
    }

    private func saveToPhotosLibrary(fileUrl: URL) {
        let ext = fileUrl.pathExtension.lowercased()
        let isVideo = (ext == "mp4" || ext == "mov" || ext == "m4v")
        let isImage = (ext == "jpg" || ext == "jpeg" || ext == "png" || ext == "gif" || ext == "webp")
        guard isVideo || isImage else { return }

        let performSave: () -> Void = { [weak self] in
            // Started on the main thread: a background task keeps the app running for a short while if the iPad goes to the
            // background (Home, app switcher, lock) while copies are still waiting here, so they are not dropped.
            DispatchQueue.main.async {
                guard let self = self else { return }
                let bg = PBBackgroundTask(name: "pb4u-photos-copy")
                self.photosQueue.async {
                    defer { bg.end() }
                    // A refused copy used to be dropped without a word (GIFs and videos had no second way in).
                    // Now: a second try after a pause (Photos busy: iCloud sync, another import), then the older UIKit way in.
                    var res = self.importToPhotos(fileUrl: fileUrl, isVideo: isVideo, gifAsResource: false)
                    if !res.ok {
                        Thread.sleep(forTimeInterval: 1.5)
                        res = self.importToPhotos(fileUrl: fileUrl, isVideo: isVideo, gifAsResource: ext == "gif")
                    }
                    if !res.ok && !self.fallbackToPhotos(fileUrl: fileUrl, isVideo: isVideo, ext: ext) {
                        self.notePhotosFailure(fileUrl.lastPathComponent, res.error)
                    }
                }
            }
        }

        let status: PHAuthorizationStatus
        if #available(iOS 14, *) {
            status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        } else {
            status = PHPhotoLibrary.authorizationStatus()
        }
        if status == .authorized || status == .limited {
            performSave()
        } else if status == .notDetermined {
            if #available(iOS 14, *) {
                PHPhotoLibrary.requestAuthorization(for: .addOnly) { newStatus in
                    if newStatus == .authorized || newStatus == .limited {
                        performSave()
                    }
                }
            } else {
                PHPhotoLibrary.requestAuthorization { newStatus in
                    if newStatus == .authorized {
                        performSave()
                    }
                }
            }
        }
    }

    /// One Photos-app import, waited for (the photos queue does one at a time). A GIF can go in as a plain resource
    /// (keeps the animation when the image request refuses it).
    private func importToPhotos(fileUrl: URL, isVideo: Bool, gifAsResource: Bool) -> (ok: Bool, error: String) {
        guard FileManager.default.fileExists(atPath: fileUrl.path) else { return (false, "file missing") }
        let sema = DispatchSemaphore(value: 0)
        let result = PhotosImportResult()
        PHPhotoLibrary.shared().performChanges({
            if isVideo {
                PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: fileUrl)
            } else if gifAsResource {
                PHAssetCreationRequest.forAsset().addResource(with: .photo, fileURL: fileUrl, options: nil)
            } else {
                PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: fileUrl)
            }
        }) { ok, err in
            result.ok = ok
            result.error = err?.localizedDescription ?? ""
            sema.signal()
        }
        // Up to 30 s (a big video): with 10 s the next import started while this one was still running.
        if sema.wait(timeout: .now() + 30.0) == .timedOut {
            return (true, "")   // still going inside Photos: not a failure
        }
        return (result.ok, result.error)
    }

    /// The older UIKit way into the Photos app, when the Photos framework refused twice. false = no way in for this file.
    private func fallbackToPhotos(fileUrl: URL, isVideo: Bool, ext: String) -> Bool {
        if isVideo {
            let path = fileUrl.path
            guard UIVideoAtPathIsCompatibleWithSavedPhotosAlbum(path) else { return false }
            DispatchQueue.main.async { UISaveVideoAtPathToSavedPhotosAlbum(path, nil, nil, nil) }
            return true
        }
        if ext == "gif" { return false }   // UIImage would keep only the first frame
        return autoreleasepool { () -> Bool in
            guard let data = try? Data(contentsOf: fileUrl), let img = UIImage(data: data) else { return false }
            DispatchQueue.main.async { UIImageWriteToSavedPhotosAlbum(img, nil, nil, nil) }
            return true
        }
    }

    private func notePhotosFailure(_ name: String, _ err: String) {
        photosStatLock.lock()
        photosFailedCount += 1
        photosLastError = err.isEmpty ? name : "\(name): \(err)"
        photosStatLock.unlock()
        NSLog("[PBLocal] Photos copy failed for %@: %@", name, err)
    }

    func guestViewSet(_ mode: String) {
        lock.lock()
        guestView = mode.isEmpty ? "all" : mode
        lock.unlock()
    }

    func lanBase() -> String {
        let port = LocalShareServer.shared.activePort
        guard port > 0, let ip = getWiFiAddress() else { return "" }
        return "http://\(ip):\(port)"
    }

    func localBase() -> String {
        let port = LocalShareServer.shared.activePort
        return port > 0 ? "http://127.0.0.1:\(port)" : ""
    }

    func stationUrl() -> String {
        let base = lanBase()
        return base.isEmpty ? "" : "\(base)/station"
    }

    /// 360 Settings > Guest QR. false = one QR per video (the default), true = one QR for the whole event.
    var spinQrWholeEvent: Bool {
        get { UserDefaults.standard.bool(forKey: "pb4u_spin_qr_whole_event") }
        set { UserDefaults.standard.set(newValue, forKey: "pb4u_spin_qr_whole_event") }
    }

    /// Where "one QR for the whole event" points. `local` opens on a phone on the booth Wi-Fi (this phone's event page);
    /// `online` opens on any phone, and only exists while Online mode is on and the internet works (the online event
    /// gallery). Either is "" when it is not available.
    func spinEventLinks(slug: String) -> (local: String, online: String) {
        let lan = lanBase()
        let local = (lan.isEmpty || slug.isEmpty) ? "" : "\(lan)/e/\(slug)/"
        return (local, SpinOnline.shared.eventLink())
    }

    /// Where an operator finds the photos in the Files app (Documents is shared there: Info.plist UIFileSharingEnabled).
    /// The event folders sit in Documents/Pictures/photobooth4u, so two levels below the app's own folder.
    func photosPath() -> String {
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
        // The app's own folder in Files carries the app's name ("photobooth4u", or "360 Arm Cam" for the standalone 360 app).
        let appName = (Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String) ?? "photobooth4u"
        return "Files › On My \(device) › \(appName) › Pictures › photobooth4u"
    }

    // MARK: - Event videos (360 app: Select all → Share / Save all to Photos)

    private static let videoExts: Set<String> = ["mp4", "mov", "m4v", "webm"]

    /// The finished videos of one event folder, newest first. GIF clips (a short mp4 named "..._gif") are not listed:
    /// the screen is for the videos a client wants to take home.
    func videoFiles(in folder: Folder) -> [URL] {
        return photosIn(dir: dirOf(folder: folder)).filter { u in
            guard PBLocal.videoExts.contains(u.pathExtension.lowercased()) else { return false }
            return u.lastPathComponent.lowercased().range(of: "_gif[._]", options: .regularExpression) == nil
        }
    }

    /// Every event that has at least one video, newest event first (an empty event folder is not worth a line).
    func foldersWithVideos() -> [(folder: Folder, videos: [URL])] {
        lock.lock()
        let all = Array(folders.values).sorted { $0.at > $1.at }
        lock.unlock()
        var out: [(folder: Folder, videos: [URL])] = []
        for f in all {
            let vids = videoFiles(in: f)
            if !vids.isEmpty { out.append((f, vids)) }
        }
        return out
    }

    /// Copies many videos into the Photos app one after the other (the same two tries and older fallback as a single
    /// copy), so one stuck file does not stop the rest. `progress` and `completion` are called on the main thread.
    /// `denied` = the person has not allowed adding to Photos (nothing was copied).
    func saveVideosToPhotos(_ urls: [URL],
                            progress: @escaping (_ done: Int, _ total: Int) -> Void,
                            completion: @escaping (_ added: Int, _ failed: Int, _ denied: Bool) -> Void) {
        let total = urls.count
        guard total > 0 else { completion(0, 0, false); return }

        let run: () -> Void = { [weak self] in
            DispatchQueue.main.async {
                guard let self = self else { return }
                // Keeps the copy going for a while if the phone is locked or switched to another app halfway.
                let bg = PBBackgroundTask(name: "pb4u-photos-batch")
                self.photosQueue.async {
                    defer { bg.end() }
                    var added = 0
                    var failed = 0
                    for (i, url) in urls.enumerated() {
                        let ext = url.pathExtension.lowercased()
                        var res = self.importToPhotos(fileUrl: url, isVideo: true, gifAsResource: false)
                        if !res.ok {
                            Thread.sleep(forTimeInterval: 1.5)
                            res = self.importToPhotos(fileUrl: url, isVideo: true, gifAsResource: false)
                        }
                        if res.ok || self.fallbackToPhotos(fileUrl: url, isVideo: true, ext: ext) {
                            added += 1
                        } else {
                            failed += 1
                            self.notePhotosFailure(url.lastPathComponent, res.error)
                        }
                        let done = i + 1
                        DispatchQueue.main.async { progress(done, total) }
                    }
                    DispatchQueue.main.async { completion(added, failed, false) }
                }
            }
        }

        let status: PHAuthorizationStatus
        if #available(iOS 14, *) {
            status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        } else {
            status = PHPhotoLibrary.authorizationStatus()
        }
        if status == .authorized || status == .limited {
            run()
        } else if status == .notDetermined {
            let answered: (PHAuthorizationStatus) -> Void = { newStatus in
                if newStatus == .authorized || newStatus == .limited {
                    run()
                } else {
                    DispatchQueue.main.async { completion(0, total, true) }
                }
            }
            if #available(iOS 14, *) {
                PHPhotoLibrary.requestAuthorization(for: .addOnly, handler: answered)
            } else {
                PHPhotoLibrary.requestAuthorization(answered)
            }
        } else {
            completion(0, total, true)
        }
    }

    // MARK: - Network Address Picker (Wi-Fi en0 / Hotspot bridge100)

    private func getWiFiAddress() -> String? {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let firstAddr = ifaddr else { return nil }
        defer { freeifaddrs(ifaddr) }

        var bestIp: String?
        var bestScore = -100

        for ptr in sequence(first: firstAddr, next: { $0.pointee.ifa_next }) {
            let flags = Int32(ptr.pointee.ifa_flags)
            guard (flags & (IFF_UP | IFF_RUNNING | IFF_LOOPBACK)) == (IFF_UP | IFF_RUNNING) else { continue }
            guard let ifaAddr = ptr.pointee.ifa_addr, ifaAddr.pointee.sa_family == UInt8(AF_INET) else { continue }

            let name = String(cString: ptr.pointee.ifa_name).lowercased()
            var hostname = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            getnameinfo(ifaAddr, socklen_t(ifaAddr.pointee.sa_len), &hostname, socklen_t(hostname.count), nil, socklen_t(0), NI_NUMERICHOST)
            let ip = String(cString: hostname)
            if ip.hasPrefix("10.5.5.") { continue }     // the GoPro's own Wi-Fi: guests can never open a QR with that address (Android does the same)

            var score: Int
            if ip.hasPrefix("192.168.") { score = 3 }
            else if ip.hasPrefix("10.") { score = 2 }
            else if ip.range(of: "^172\\.(1[6-9]|2\\d|3[01])\\.", options: .regularExpression) != nil { score = 1 }
            else { continue }

            if name == "en0" || name == "en1" || name.hasPrefix("bridge") { score += 3 }
            if name.hasPrefix("pdp_ip") || name.hasPrefix("utun") || name.hasPrefix("ipsec") { score -= 10 }

            if score > bestScore {
                bestScore = score
                bestIp = ip
            }
        }
        return bestScore > -5 ? bestIp : nil
    }

    private func jsonErr(_ msg: String) -> String {
        return jsonStr(["ok": false, "error": msg])
    }

    private func jsonStr(_ dict: [String: Any]) -> String {
        guard let d = try? JSONSerialization.data(withJSONObject: dict, options: []),
              let s = String(data: d, encoding: .utf8) else { return "{}" }
        return s
    }
}

/// What one Photos import answered (written by its completion handler, read after the semaphore).
private final class PhotosImportResult {
    var ok = false
    var error = ""
}

/// A UIKit background task that ends exactly once: from the work's own queue, or from iOS when the time runs out.
/// Create it on the main thread; end() may be called from any thread.
final class PBBackgroundTask {
    private let lock = NSLock()
    private var id: UIBackgroundTaskIdentifier = .invalid
    private let app: UIApplication

    init(name: String) {
        app = UIApplication.shared
        id = app.beginBackgroundTask(withName: name) { [weak self] in self?.end() }
    }

    func end() {
        lock.lock()
        let t = id
        id = .invalid
        lock.unlock()
        if t != .invalid { app.endBackgroundTask(t) }
    }
}

/// What support needs to know about this run of the iPad app, handed to the booth page as window.__PB.iosRun on every page load:
/// which iPad it is, how much memory it has and has left, why the booth page was (re)loaded, and how the app's last run ended.
/// (Client 2026-12-17: an iPad restarted its booth page about 80 times in 12 minutes and the log could not say why.)
/// iOS does not let an app see which other apps are open, so that cannot be logged: the free memory, memory warnings, heat and
/// Low Power Mode say whether the iPad was short of resources instead.
enum PBRunInfo {
    private static let lock = NSLock()
    private static let stateKey = "pb4u_run_state"       // "fg" on screen, "bg" in the background, "exit" after a normal quit
    private static let launchKey = "pb4u_launch_no"
    private static var started = false
    private static var pendingWhy = "app start"
    private static var loads = 0
    private static var kills = 0
    private static var warnings = 0
    private static let startedAt = Date()

    /// Read once when this run starts: this run's number, and how the run before it ended
    /// (still "fg" = it died while on screen: a crash or iOS memory; "bg" = it was closed in the background).
    private static let launch: (no: Int, prev: String) = {
        let d = UserDefaults.standard
        let no = d.integer(forKey: launchKey) + 1
        let was = d.string(forKey: stateKey) ?? ""
        d.set(no, forKey: launchKey)
        d.set("fg", forKey: stateKey)
        switch was {
        case "fg": return (no, "last run ended on screen (crash or memory)")
        case "bg": return (no, "last run ended in the background")
        case "exit": return (no, "last run was quit normally")
        default: return (no, "")
        }
    }()

    private static let names: [String: String] = [
        "iPad15,7": "iPad (A16, 11th generation)", "iPad15,8": "iPad (A16, 11th generation)",
        "iPad13,18": "iPad (10th generation)", "iPad13,19": "iPad (10th generation)",
        "iPad12,1": "iPad (9th generation)", "iPad12,2": "iPad (9th generation)",
        "iPad11,6": "iPad (8th generation)", "iPad11,7": "iPad (8th generation)",
        "iPad7,11": "iPad (7th generation)", "iPad7,12": "iPad (7th generation)",
        "iPad7,5": "iPad (6th generation)", "iPad7,6": "iPad (6th generation)",
        "iPad6,11": "iPad (5th generation)", "iPad6,12": "iPad (5th generation)",
        "iPad5,3": "iPad Air 2", "iPad5,4": "iPad Air 2",
        "iPad11,3": "iPad Air (3rd generation)", "iPad11,4": "iPad Air (3rd generation)",
        "iPad13,1": "iPad Air (4th generation)", "iPad13,2": "iPad Air (4th generation)",
        "iPad13,16": "iPad Air (5th generation)", "iPad13,17": "iPad Air (5th generation)",
        "iPad11,1": "iPad mini (5th generation)", "iPad11,2": "iPad mini (5th generation)",
        "iPad14,1": "iPad mini (6th generation)", "iPad14,2": "iPad mini (6th generation)"
    ]

    private static func setState(_ s: String) {
        UserDefaults.standard.set(s, forKey: stateKey)
    }

    /// Call once, early (the booth screen's viewDidLoad): numbers this run and starts watching the app going to the background.
    static func start() {
        lock.lock()
        let already = started
        started = true
        lock.unlock()
        if already { return }
        _ = launch
        _ = startedAt
        let nc = NotificationCenter.default
        nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in PBRunInfo.setState("fg") }
        nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in PBRunInfo.setState("bg") }
        nc.addObserver(forName: UIApplication.willTerminateNotification, object: nil, queue: .main) { _ in PBRunInfo.setState("exit") }
    }

    private static let killedWhy = "iOS ended the booth page"

    /// Say why the next booth page load happens (read and cleared by json()). The reason "iOS ended the booth page" stays: the
    /// reload that follows (even one held back until the app returns to the screen) is because of it.
    static func willReload(_ why: String) {
        lock.lock()
        if pendingWhy != killedWhy { pendingWhy = why }
        lock.unlock()
    }

    /// iOS ended the booth page's own process (memory, or a crash inside it); the app reloads the page.
    static func webProcessEnded() {
        lock.lock()
        kills += 1
        pendingWhy = killedWhy
        lock.unlock()
    }

    static func memoryWarning() {
        lock.lock()
        warnings += 1
        lock.unlock()
    }

    private static func modelId() -> String {
        var sys = utsname()
        uname(&sys)
        var out = ""
        for c in Mirror(reflecting: sys.machine).children {
            if let v = c.value as? Int8, v > 0 { out.append(Character(UnicodeScalar(UInt8(v)))) }
        }
        return out
    }

    /// The JSON object the booth page reads as window.__PB.iosRun. Call it once per page load: it counts the load and clears the reason.
    static func json() -> String {
        lock.lock()
        loads += 1
        let why = pendingWhy
        pendingWhy = "page reloaded"           // a later load that nobody gave a reason for
        let n = loads, k = kills, w = warnings
        lock.unlock()
        let pi = ProcessInfo.processInfo
        let thermal: String
        switch pi.thermalState {
        case .nominal: thermal = "nominal"
        case .fair: thermal = "fair"
        case .serious: thermal = "serious"
        case .critical: thermal = "critical"
        @unknown default: thermal = "unknown"
        }
        let id = modelId()
        let obj: [String: Any] = [
            "model": id,
            "name": names[id] ?? "",
            "ramMB": Int(pi.physicalMemory / 1_048_576),
            "run": launch.no,
            "prev": n == 1 ? launch.prev : "",
            "load": n,
            "why": why,
            "up": Int(Date().timeIntervalSince(startedAt)),
            "avail": os_proc_available_memory() / 1_048_576,
            "therm": thermal,
            "lowPower": pi.isLowPowerModeEnabled,
            "warn": w,
            "kills": k
        ]
        guard let d = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let s = String(data: d, encoding: .utf8) else { return "{}" }
        return s
    }
}

// MARK: - Photos sent by a phone (Roving DSLR Bridge or the phone's browser), same addresses as the Android tablet app.
extension PBLocal {
    static let roveMax = 80 * 1024 * 1024

    var roveDir: URL {
        let d = PBLocal.internalRoot.appendingPathComponent("Roving inbox", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    /// The random part of the phone upload address (kept between runs, so a saved QR keeps working).
    var roveToken: String {
        let key = "pb4u_rove_token"
        if let t = UserDefaults.standard.string(forKey: key), t.count >= 8 { return t }
        let chars = Array("abcdefghijklmnopqrstuvwxyz0123456789")
        var rng = SystemRandomNumberGenerator()
        let t = String((0..<12).map { _ in chars.randomElement(using: &rng)! })
        UserDefaults.standard.set(t, forKey: key)
        return t
    }

    /// "" when this device is not on a Wi-Fi network.
    func roveInfo() -> String {
        let base = lanBase()
        return base.isEmpty ? "" : "\(base)/send/\(roveToken)/photos"
    }

    private func roveIsPhoto(_ name: String) -> Bool {
        return !name.hasPrefix(".") && ["jpg", "jpeg", "png", "webp"].contains((name as NSString).pathExtension.lowercased())
    }

    /// A safe, unused file name for a photo a phone sent.
    func roveNewName(_ raw: String) -> String {
        var name = (raw as NSString).lastPathComponent
            .components(separatedBy: CharacterSet(charactersIn: "\\/:*?\"<>|\0\r\n")).joined(separator: "_")
        name = String(name.suffix(100))
        while name.hasPrefix(".") { name.removeFirst() }
        if name.isEmpty { name = "photo.jpg" }
        if !roveIsPhoto(name) { name = (name as NSString).deletingPathExtension + ".jpg" }
        return String(Int(Date().timeIntervalSince1970 * 1000), radix: 36) + "_" + String(UUID().uuidString.prefix(4)) + "_" + name
    }

    /// The photos phones sent that the desk has not taken yet, oldest first, as JSON: [{name, size, mtime}].
    func roveScan() -> String {
        let keys: [URLResourceKey] = [.contentModificationDateKey, .fileSizeKey]
        let files = (try? FileManager.default.contentsOfDirectory(at: roveDir, includingPropertiesForKeys: keys)) ?? []
        let rows: [[String: Any]] = files.filter { roveIsPhoto($0.lastPathComponent) }.map { f in
            let v = try? f.resourceValues(forKeys: Set(keys))
            let ms = Int64((v?.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000)
            return ["name": f.lastPathComponent, "size": v?.fileSize ?? 0, "mtime": ms]
        }.sorted { ($0["mtime"] as? Int64 ?? 0) < ($1["mtime"] as? Int64 ?? 0) }
        guard let data = try? JSONSerialization.data(withJSONObject: Array(rows.prefix(200))) else { return "[]" }
        return String(data: data, encoding: .utf8) ?? "[]"
    }

    /// One photo as base64 (it then moves to done/, so it is never taken twice); "" when it is not there.
    func roveTake(_ raw: String) -> String {
        let name = (raw as NSString).lastPathComponent
        let src = roveDir.appendingPathComponent(name)
        guard roveIsPhoto(name), let data = try? Data(contentsOf: src) else { return "" }
        let done = roveDir.appendingPathComponent("done", isDirectory: true)
        try? FileManager.default.createDirectory(at: done, withIntermediateDirectories: true)
        if (try? FileManager.default.moveItem(at: src, to: done.appendingPathComponent(name))) == nil {
            try? FileManager.default.removeItem(at: src)
        }
        roveTidyOnce(done)
        return data.base64EncodedString()
    }

    /// Photos the desk took stay in done/ as a spare copy nobody can open on an iPad: remove those older than 14 days (once per run).
    private func roveTidyOnce(_ done: URL) {
        struct Once { static var ran = false }
        guard !Once.ran else { return }      // roveTake only runs on the main thread
        Once.ran = true
        DispatchQueue.global(qos: .utility).async {
            let old = Date().addingTimeInterval(-14 * 86_400)
            let files = (try? FileManager.default.contentsOfDirectory(at: done, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
            for f in files {
                if let d = (try? f.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate, d < old {
                    try? FileManager.default.removeItem(at: f)
                }
            }
        }
    }
}
