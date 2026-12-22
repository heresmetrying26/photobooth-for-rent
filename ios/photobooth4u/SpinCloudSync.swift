import Foundation
import UIKit

/// Offline-first two-way cloud sync between Laptop 360 Desk and Phone 360 Arm Cam via `/api/setup`.
/// Authenticates cleanly with either a regular booth licence OR a slot-free `-360` licence (`PB4U-LIC1`).
/// Caches all presets, custom PNG frames, and trimmed `.m4a` music locally so venue day works 100% offline.
final class SpinCloudSync {

    static let shared = SpinCloudSync()

    private let ud = UserDefaults.standard
    private let keyLook = "pb4u_spin_studio_look_v2"
    private let keyPresets = "pb4u_spin_saved_presets_v1"
    private let keyDeleted = "pb4u_spin_saved_presets_del_v1"
    private let keyLastSyncAt = "pb4u_spin_cloud_last_sync_at"
    private let keyLastSyncLabel = "pb4u_spin_cloud_last_sync_label"

    private let session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 6.0
        cfg.timeoutIntervalForResource = 18.0
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: cfg)
    }()

    private init() {}

    // MARK: - Local Persistence

    func loadLocalLook() -> SpinStudioLook? {
        guard let data = ud.data(forKey: keyLook) else { return nil }
        return try? JSONDecoder().decode(SpinStudioLook.self, from: data)
    }

    func saveLocalLook(_ look: SpinStudioLook) {
        if let data = try? JSONEncoder().encode(look) {
            ud.set(data, forKey: keyLook)
        }
    }

    func loadSavedPresets() -> [SpinSavedPreset] {
        guard let data = ud.data(forKey: keyPresets),
              let list = try? JSONDecoder().decode([SpinSavedPreset].self, from: data) else {
            return []
        }
        return list.sorted { $0.savedAt > $1.savedAt }
    }

    func saveLocalPresets(_ presets: [SpinSavedPreset]) {
        if let data = try? JSONEncoder().encode(presets) {
            ud.set(data, forKey: keyPresets)
        }
    }

    func loadDeletedTombs() -> [String: Int64] {
        guard let data = ud.data(forKey: keyDeleted),
              let map = try? JSONDecoder().decode([String: Int64].self, from: data) else {
            return [:]
        }
        return map
    }

    func saveDeletedTombs(_ tombs: [String: Int64]) {
        if let data = try? JSONEncoder().encode(tombs) {
            ud.set(data, forKey: keyDeleted)
        }
    }

    var lastSyncAt: Int64 {
        get { Int64(ud.double(forKey: keyLastSyncAt)) }
        set { ud.set(Double(newValue), forKey: keyLastSyncAt) }
    }

    var lastSyncLabel: String {
        get { ud.string(forKey: keyLastSyncLabel) ?? "" }
        set { ud.set(newValue, forKey: keyLastSyncLabel) }
    }

    /// Edit time of the cloud's active look when this phone last saw it (a pull) or put it there (its own Save & Sync).
    /// A pull only takes a cloud look that is newer than that: the same old template is never put back over the
    /// phone's own text again (the echo of its own push, or a phone clock a little behind the server's).
    private let keySeenCloudLookAt = "pb4u_spin_cloud_seen_look_at"
    private var seenCloudLookAt: Int64 {
        get { Int64(ud.double(forKey: keySeenCloudLookAt)) }
        set { ud.set(Double(newValue), forKey: keySeenCloudLookAt) }
    }
    private static func lookTime(_ dict: [String: Any]?) -> Int64 {
        guard let v = dict?["updatedAt"] else { return 0 }
        if let n = v as? NSNumber { return n.int64Value }
        if let s = v as? String, let d = Double(s) { return Int64(d) }
        return 0
    }

    // MARK: - Auth Payload

    private func authFields() -> [String: Any]? {
        let ctx = PBLocal.shared.spinContext
        if !ctx.licence.isEmpty && !ctx.mid.isEmpty {
            return ["licence": ctx.licence, "mid": ctx.mid]
        }
        if let lic = AppLicence.shared.currentLicenceString(), !lic.isEmpty {
            return ["licence": lic, "mid": AppLicence.shared.machineId()]
        }
        if !ctx.token.isEmpty && !ctx.deviceId.isEmpty {
            return ["token": ctx.token, "deviceId": ctx.deviceId]
        }
        return nil
    }

    var canSyncToCloud: Bool {
        return authFields() != nil
    }

    // MARK: - Local Cached Asset Paths

    func cachedOverlayFileURL(for assetId: String) -> URL {
        return PBLocal.shared.overlaysDirectory().appendingPathComponent("spin_asset_\(assetId).png")
    }

    func cachedMusicFileURL(for assetId: String) -> URL {
        return PBLocal.shared.overlaysDirectory().appendingPathComponent("spin_asset_\(assetId).m4a")
    }

    func cachedOverlayImage(for assetId: String) -> UIImage? {
        guard !assetId.isEmpty else { return nil }
        let url = cachedOverlayFileURL(for: assetId)
        guard FileManager.default.fileExists(atPath: url.path),
              let data = try? Data(contentsOf: url) else { return nil }
        return UIImage(data: data)
    }

    func existingMusicURL(for assetId: String) -> URL? {
        guard !assetId.isEmpty else { return nil }
        let url = cachedMusicFileURL(for: assetId)
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    // MARK: - Pull From Cloud (Laptop -> Phone)

    struct PullResult {
        let ok: Bool
        let syncedLook: SpinStudioLook?
        let presets: [SpinSavedPreset]
        let appliedRemoteLook: Bool
        let error: String?
    }

    func pullFromCloud(currentLook: SpinStudioLook, forceApplyRemote: Bool = false, completion: @escaping (PullResult) -> Void) {
        guard let auth = authFields() else {
            DispatchQueue.main.async {
                completion(PullResult(ok: false, syncedLook: nil, presets: self.loadSavedPresets(), appliedRemoteLook: false, error: "Activate with your code to enable cloud template sync."))
            }
            return
        }
        guard PBLocal.shared.isOnline() else {
            DispatchQueue.main.async {
                completion(PullResult(ok: false, syncedLook: nil, presets: self.loadSavedPresets(), appliedRemoteLook: false, error: "Offline — using cached template."))
            }
            return
        }

        var body = auth
        body["action"] = "spin-get"
        postSetup(body) { [weak self] ok, json, err in
            guard let self = self else { return }
            guard ok, let json = json else {
                DispatchQueue.main.async {
                    completion(PullResult(ok: false, syncedLook: nil, presets: self.loadSavedPresets(), appliedRemoteLook: false, error: err ?? "Could not reach photobooth4u cloud."))
                }
                return
            }

            // Merge presets locally
            let remotePresetsRaw = (json["presets"] as? [[String: Any]]) ?? []
            let remotePresets = remotePresetsRaw.compactMap { SpinSavedPreset.fromDictionary($0) }
            let mergedPresets = self.mergePresets(local: self.loadSavedPresets(), remote: remotePresets, remoteDeleted: (json["deleted"] as? [String: Any]) ?? [:])
            self.saveLocalPresets(mergedPresets)

            var remoteLook: SpinStudioLook? = nil
            var shouldApply = false
            if let activeDict = json["activeLook"] as? [String: Any] {
                let parsed = SpinStudioLook.fromDictionary(activeDict, base: currentLook)
                remoteLook = parsed
                let cloudAt = SpinCloudSync.lookTime(activeDict)
                let isNewCloudLook = cloudAt > self.seenCloudLookAt
                if forceApplyRemote || (isNewCloudLook && parsed.updatedAt > currentLook.updatedAt) {
                    shouldApply = true
                }
                if isNewCloudLook { self.seenCloudLookAt = cloudAt }
            }

            // Download any missing custom PNG frame & trimmed M4A music assets referenced by active look or presets
            var assetIds = Set<String>()
            if let rl = remoteLook {
                if !rl.customFrameAssetId.isEmpty { assetIds.insert(rl.customFrameAssetId) }
                if !rl.musicAssetId.isEmpty { assetIds.insert(rl.musicAssetId) }
            }
            for p in mergedPresets {
                if !p.look.customFrameAssetId.isEmpty { assetIds.insert(p.look.customFrameAssetId) }
                if !p.look.musicAssetId.isEmpty { assetIds.insert(p.look.musicAssetId) }
            }

            self.downloadMissingAssets(ids: Array(assetIds)) { [weak self] in
                guard let self = self else { return }
                self.lastSyncAt = Int64(Date().timeIntervalSince1970 * 1000)
                if let rl = remoteLook, !rl.templateName.isEmpty {
                    self.lastSyncLabel = rl.templateName
                }
                DispatchQueue.main.async {
                    completion(PullResult(ok: true, syncedLook: remoteLook, presets: mergedPresets, appliedRemoteLook: shouldApply, error: nil))
                }
            }
        }
    }

    // MARK: - Push To Cloud (Phone -> Laptop / Other Devices)

    func pushToCloud(activeLook: SpinStudioLook, customOverlayImage: UIImage?, forceActiveLook: Bool = true, completion: ((Bool, String?) -> Void)? = nil) {
        guard let auth = authFields() else {
            DispatchQueue.main.async { completion?(false, "Activate with your code to sync.") }
            return
        }
        guard PBLocal.shared.isOnline() else {
            DispatchQueue.main.async { completion?(false, "Saved locally — will sync when online.") }
            return
        }

        var lookToSend = activeLook
        lookToSend.updatedAt = Int64(Date().timeIntervalSince1970 * 1000)
        lookToSend.source = "ios"

        let finishPush: (SpinStudioLook) -> Void = { [weak self] finalLook in
            guard let self = self else { return }
            self.saveLocalLook(finalLook)
            var body = auth
            body["action"] = "spin-save"
            body["activeLook"] = finalLook.toDictionary()
            body["presets"] = self.loadSavedPresets().map { $0.toDictionary() }
            body["deleted"] = self.loadDeletedTombs()
            body["forceActiveLook"] = forceActiveLook

            self.postSetup(body) { ok, json, err in
                if ok, let json = json {
                    if let arr = json["presets"] as? [[String: Any]] {
                        let synced = arr.compactMap { SpinSavedPreset.fromDictionary($0) }
                        self.saveLocalPresets(synced)
                    }
                    // The cloud look is now this phone's own (the server stamps it with its own time): not a new one to load back.
                    if forceActiveLook {
                        let cloudAt = SpinCloudSync.lookTime(json["activeLook"] as? [String: Any])
                        if cloudAt > self.seenCloudLookAt { self.seenCloudLookAt = cloudAt }
                    }
                    self.lastSyncAt = Int64(Date().timeIntervalSince1970 * 1000)
                    self.lastSyncLabel = finalLook.templateName
                }
                DispatchQueue.main.async {
                    completion?(ok, err)
                }
            }
        }

        // Upload custom PNG frame if selected and not yet assigned a cloud asset ID
        if lookToSend.frameStyle == "custom", lookToSend.customFrameAssetId.isEmpty, let img = customOverlayImage, let png = img.pngData(), png.count <= 2_500_000 {
            let aid = "a\(Int64(Date().timeIntervalSince1970))\(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(8))"
            let dataUrl = "data:image/png;base64," + png.base64EncodedString()
            try? png.write(to: cachedOverlayFileURL(for: aid))
            var putBody = auth
            putBody["action"] = "asset-put"
            putBody["id"] = aid
            putBody["data"] = dataUrl
            postSetup(putBody) { ok, _, _ in
                if ok { lookToSend.customFrameAssetId = aid }
                finishPush(lookToSend)
            }
        } else {
            finishPush(lookToSend)
        }
    }

    // MARK: - Asset Downloader (Deduplicated + Offline Cached)

    func downloadMissingAssets(ids: [String], completion: @escaping () -> Void) {
        guard let auth = authFields() else { completion(); return }
        let fm = FileManager.default
        let missing = ids.filter { aid in
            guard aid.hasPrefix("a"), aid.count >= 10 else { return false }
            let pngExists = fm.fileExists(atPath: cachedOverlayFileURL(for: aid).path)
            let m4aExists = fm.fileExists(atPath: cachedMusicFileURL(for: aid).path)
            return !pngExists && !m4aExists
        }
        guard !missing.isEmpty else { completion(); return }

        let group = DispatchGroup()
        for aid in missing {
            group.enter()
            var body = auth
            body["action"] = "asset-get"
            body["ids"] = [aid]
            postSetup(body) { [weak self] ok, json, _ in
                defer { group.leave() }
                guard let self = self, ok,
                      let assets = json?["assets"] as? [String: String],
                      let dataUrl = assets[aid] else { return }
                self.saveAssetDataUrl(aid: aid, dataUrl: dataUrl)
            }
        }
        group.notify(queue: .global(qos: .utility)) {
            completion()
        }
    }

    private func saveAssetDataUrl(aid: String, dataUrl: String) {
        guard let comma = dataUrl.firstIndex(of: ",") else { return }
        let header = String(dataUrl[..<comma]).lowercased()
        let b64 = String(dataUrl[dataUrl.index(after: comma)...])
        guard let raw = Data(base64Encoded: b64) else { return }
        if header.contains("audio/") {
            try? raw.write(to: cachedMusicFileURL(for: aid))
        } else if header.contains("image/") {
            try? raw.write(to: cachedOverlayFileURL(for: aid))
        }
    }

    // MARK: - Local Preset Merging & Networking

    private func mergePresets(local: [SpinSavedPreset], remote: [SpinSavedPreset], remoteDeleted: [String: Any]) -> [SpinSavedPreset] {
        var tombs = loadDeletedTombs()
        for (k, v) in remoteDeleted {
            if let ts = (v as? NSNumber)?.int64Value, ts > (tombs[k] ?? 0) {
                tombs[k] = ts
            }
        }
        saveDeletedTombs(tombs)

        var byId: [String: SpinSavedPreset] = [:]
        for p in local + remote {
            if let old = byId[p.id], old.savedAt > p.savedAt { continue }
            byId[p.id] = p
        }
        return byId.values
            .filter { p in !(tombs[p.id] ?? 0 >= p.savedAt) }
            .sorted { $0.savedAt > $1.savedAt }
    }

    private func postSetup(_ payload: [String: Any], completion: @escaping (Bool, [String: Any]?, String?) -> Void) {
        guard let url = URL(string: AppLicence.serverUrl + "/api/setup"),
              let body = try? JSONSerialization.data(withJSONObject: payload) else {
            completion(false, nil, "Bad sync request.")
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = body

        session.dataTask(with: req) { data, resp, err in
            if let err = err {
                completion(false, nil, err.localizedDescription)
                return
            }
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            guard let data = data,
                  let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
                completion(false, nil, "Invalid server response (\(code)).")
                return
            }
            let ok = (code == 200) && ((obj["ok"] as? Bool) == true)
            completion(ok, obj, obj["error"] as? String)
        }.resume()
    }
}

// MARK: - In-App Update Checker (360 Arm Cam & photobooth4u iOS)

struct SpinAppUpdateResult {
    let ok: Bool
    let hasUpdate: Bool
    let currentVersion: String
    let latestVersion: String
    let downloadUrl: String
    let error: String
}

final class SpinAppUpdateChecker {
    static let shared = SpinAppUpdateChecker()
    private init() {}

    static var isStandaloneSpinArm: Bool {
        // Not an exact match: Sideloadly adds the Apple team ID to the bundle ID, so sideloaded copies were offered the main app.
        (Bundle.main.bundleIdentifier ?? "").hasPrefix("com.photobooth4u.spinarm")
            || (Bundle.main.infoDictionary?["CFBundleExecutable"] as? String) == "SpinArm360"
    }

    static var appDisplayName: String {
        isStandaloneSpinArm ? "360 Arm Cam" : "photobooth4u"
    }

    static var installedVersion: String {
        (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? "1.0.0"
    }

    static var downloadsPageUrl: String {
        isStandaloneSpinArm
            ? "https://photobooth4u.netlify.app/downloads/#spinarm"
            : "https://photobooth4u.netlify.app/downloads/#ipad"
    }

    static func versionNewer(_ a: String, than b: String) -> Bool {
        let norm: (String) -> [Int] = { s in
            let cleaned = s.trimmingCharacters(in: .whitespacesAndNewlines)
            let stripped = cleaned.hasPrefix("v") ? String(cleaned.dropFirst()) : cleaned
            return stripped.split(separator: ".").map { Int($0) ?? 0 }
        }
        let x = norm(a)
        let y = norm(b)
        let n = max(x.count, y.count)
        for i in 0..<n {
            let p = i < x.count ? x[i] : 0
            let q = i < y.count ? y[i] : 0
            if p != q { return p > q }
        }
        return false
    }

    func checkLatest(completion: @escaping (SpinAppUpdateResult) -> Void) {
        let cur = Self.installedVersion
        let isSpin = Self.isStandaloneSpinArm
        let apiField = isSpin ? "spinarmIos" : "ios"
        let tagPrefix = isSpin ? "spinarm-ios-v" : "ios-v"
        let assetName = isSpin ? "photobooth4u-360-arm-cam-ios.ipa" : "photobooth4u-kiosk-ipad.ipa"

        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 8
        cfg.timeoutIntervalForResource = 12
        let sess = URLSession(configuration: cfg)

        func finish(_ res: SpinAppUpdateResult) {
            sess.finishTasksAndInvalidate()
            DispatchQueue.main.async { completion(res) }
        }

        func fallbackGitHub(prevErr: String) {
            guard let ghUrl = URL(string: "https://api.github.com/repos/heresmetrying26/photobooth-for-rent/releases?per_page=60") else {
                finish(SpinAppUpdateResult(ok: false, hasUpdate: false, currentVersion: cur, latestVersion: "", downloadUrl: "", error: prevErr))
                return
            }
            var req = URLRequest(url: ghUrl)
            req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
            req.setValue("photobooth4u-spinarm-ios", forHTTPHeaderField: "User-Agent")
            sess.dataTask(with: req) { data, resp, err in
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                guard err == nil, (200...299).contains(code),
                      let data = data,
                      let arr = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else {
                    let msg = err?.localizedDescription ?? (prevErr.isEmpty ? "Offline" : prevErr)
                    finish(SpinAppUpdateResult(ok: false, hasUpdate: false, currentVersion: cur, latestVersion: "", downloadUrl: "", error: msg))
                    return
                }
                var bestVer = ""
                var bestUrl = ""
                for rel in arr {
                    if (rel["draft"] as? Bool) == true { continue }
                    guard let tag = rel["tag_name"] as? String, tag.hasPrefix(tagPrefix) else { continue }
                    let ver = String(tag.dropFirst(tagPrefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                    if ver.isEmpty { continue }
                    let assets = (rel["assets"] as? [[String: Any]]) ?? []
                    if let match = assets.first(where: { ($0["name"] as? String) == assetName }),
                       let dl = match["browser_download_url"] as? String, dl.hasPrefix("https://") {
                        if bestVer.isEmpty || Self.versionNewer(ver, than: bestVer) {
                            bestVer = ver
                            bestUrl = dl
                        }
                    }
                }
                if !bestVer.isEmpty && !bestUrl.isEmpty {
                    finish(SpinAppUpdateResult(
                        ok: true,
                        hasUpdate: Self.versionNewer(bestVer, than: cur),
                        currentVersion: cur,
                        latestVersion: bestVer,
                        downloadUrl: bestUrl,
                        error: ""
                    ))
                } else {
                    finish(SpinAppUpdateResult(ok: false, hasUpdate: false, currentVersion: cur, latestVersion: "", downloadUrl: "", error: prevErr.isEmpty ? "No release found" : prevErr))
                }
            }.resume()
        }

        guard let apiUrl = URL(string: AppLicence.serverUrl + "/api/updates") else {
            fallbackGitHub(prevErr: "Bad server URL")
            return
        }
        var req = URLRequest(url: apiUrl)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        sess.dataTask(with: req) { data, resp, err in
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if err == nil, (200...299).contains(code),
               let data = data,
               let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
               let obj = root[apiField] as? [String: Any],
               let v = (obj["version"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty,
               let u = (obj["url"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), u.hasPrefix("https://") {
                finish(SpinAppUpdateResult(
                    ok: true,
                    hasUpdate: Self.versionNewer(v, than: cur),
                    currentVersion: cur,
                    latestVersion: v,
                    downloadUrl: u,
                    error: ""
                ))
            } else {
                fallbackGitHub(prevErr: err?.localizedDescription ?? "")
            }
        }.resume()
    }
}
