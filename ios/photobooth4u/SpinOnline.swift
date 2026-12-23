import Foundation
import UIKit
import AVFoundation
import Security

/// Online mode of the 360 camera (360 Settings > Online mode), in the standalone 360 Arm Cam app and in the photobooth4u app.
///
/// Admin decides per code (360 mode): "both" lets the operator switch it here, "online" keeps it on, "offline" keeps it off.
/// With "both" it is OFF until the operator turns it on.
///
/// ON: every finished 360 video gets its own guest page (<site>/p/<code>) at once, so its QR is on the screen before the
/// upload starts. The guest can scan with their own mobile data and leave; the page shows the video when it has arrived.
/// The uploads run by themselves while the next guest spins. One video at a time gets the whole signal, and the next one
/// starts as soon as the last byte is out (Google is then still saving the first). The list is kept on the phone, so a lost
/// signal or a closed app only delays a video: it goes on when the internet is back and the app is open.
/// OFF: no new uploads. Videos whose QR was already shown still finish, because their guests are waiting for them.
///
/// Way of one video: /api/ticket (which folder may this code use) -> Drive relay (the file) -> /api/guestview (puts it on
/// the guest's page). Android has the same thing in SpinOnline.kt: change both.
final class SpinOnline: NSObject, URLSessionDataDelegate {
    static let shared = SpinOnline()

    private static let relayURL = "https://script.google.com/macros/s/AKfycbxv0WfF9rxFY9QlseCoSjrA7vePwHE-Uc8QTURZYyN6yIzcTj4SIlktEWT6Xnaw6Pv9OA/exec"
    private static let enabledKey = "pb4u_spin_online_mode"
    private static let albumKey = "pb4u_spin_online_album"
    /// The relay takes 40 MB of base64 text (30 MB of video). A bigger video is sent as a smaller copy.
    private static let maxBytes = 29 * 1024 * 1024
    private static let maxAtOnce = 3
    /// How far a video is when all of it has been sent and only the saving is left.
    private static let sentMark = 0.95
    private static let keepSec: Double = 7 * 86_400     // the online gallery keeps files 7 days

    enum Step: String, Codable { case upload, link, done, tooBig }
    enum Mode: String { case both, online, offline }

    struct Item: Codable {
        let code: String            // the guest page's secret
        let slug: String            // local event folder
        let filename: String        // local file
        let title: String
        let album: String           // the online album: the event's name and date
        let booth: String           // the booth's own event folder, when the booth app opened the camera
        let at: Double
        var step: Step = .upload
        var folderKey = ""
        var folderId = ""
        var fileId = ""
        var tries = 0
    }

    struct Status {
        var waiting = 0             // videos not on their guest's page yet
        var percent = 0             // of the ones going up now
        var problem = ""            // why uploads are not moving ("" = fine)
        var blocked = false         // the server said no (licence, no online access)
        var ready = false           // the last talk with the server worked
    }

    private struct Ticket {
        let value: String
        let exp: Double
        let folderKey: String
    }

    private let q = DispatchQueue(label: "com.photobooth4u.spinonline", qos: .userInitiated)
    private let lock = NSLock()
    private var items: [Item] = []
    private var tickets: [String: Ticket] = [:]         // booth folder + album -> ticket
    private var albumFolders: [String: String] = [:]    // folder name -> Drive folder id
    private var running: [String: Double] = [:]         // code -> 0...1
    private var notBefore: [String: Double] = [:]       // code -> do not try again before
    private var problem = ""
    private var blocked = false
    private var reachable = false                       // the last talk with the server worked
    private var warmingUp = false
    private var nextPing: Double = 0
    private var relayFails = 0                          // uploads refused in a row (having internet is not enough: see `fails`)
    private var relayHold: Double = 0                   // no upload before this time, so a phone does not burn its data on refused videos
    private var relayProblem = ""
    /// After this many refused uploads in a row the online gallery counts as down: Wi-Fi QR, and one try after 1, 2, 4, 8, then
    /// every 10 minutes.
    private static let fails = 3
    private static let holdSec: Double = 60
    private var started = false
    private var mode = Mode.both                        // what Admin allows (from the licence)
    private var nextModeRead: Double = 0
    private var lastCheckin: Double = 0
    private var bgTask: PBBackgroundTask?

    private var uploads: [Int: Upload] = [:]            // URLSession task id -> what it carries
    private final class Upload {
        let code: String
        let body: URL
        var data = Data()
        let finish: (Data?, Int) -> Void
        init(code: String, body: URL, finish: @escaping (Data?, Int) -> Void) {
            self.code = code
            self.body = body
            self.finish = finish
        }
    }

    private lazy var session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 90      // nothing moved for 90 s
        cfg.timeoutIntervalForResource = 900
        cfg.waitsForConnectivity = false
        cfg.urlCache = nil
        cfg.httpMaximumConnectionsPerHost = 4
        return URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
    }()

    private let storeFile = PBLocal.internalRoot.appendingPathComponent("spin-online.json")

    private override init() {
        super.init()
        if let data = try? Data(contentsOf: storeFile), let saved = try? JSONDecoder().decode([Item].self, from: data) {
            let oldest = Date().timeIntervalSince1970 - SpinOnline.keepSec
            items = saved.filter { $0.at > oldest }
        }
    }

    // MARK: - The switch

    /// The code has the 360 (a phone that is only paired to the laptop's 360 Desk has none).
    static var available: Bool { PBLocal.shared.spinContext.standaloneAllowed }

    /// What Admin set for this code (360 mode).
    var adminMode: Mode {
        lock.lock()
        defer { lock.unlock() }
        return mode
    }

    private func readMode() {
        let feat = AppLicence.shared.status().payload?["feat"] as? [String: Any]
        let now = Mode(rawValue: (feat?["spin360Mode"] as? String) ?? "") ?? .both      // licences from before this setting: both
        lock.lock()
        mode = now
        nextModeRead = Date().timeIntervalSince1970 + 20
        lock.unlock()
    }

    var enabled: Bool {
        get {
            guard SpinOnline.available else { return false }
            switch adminMode {
            case .online: return true
            case .offline: return false
            case .both: return UserDefaults.standard.bool(forKey: SpinOnline.enabledKey)
            }
        }
        set {
            UserDefaults.standard.set(newValue, forKey: SpinOnline.enabledKey)
            lock.lock()
            problem = ""
            blocked = false
            notBefore = [:]
            relayFails = 0
            relayHold = 0
            relayProblem = ""
            lock.unlock()
            if newValue { start(fresh: true) }
        }
    }

    /// The operator's own name for the event. The date is always added, so two events never share one online album.
    var albumName: String {
        get { UserDefaults.standard.string(forKey: SpinOnline.albumKey) ?? "" }
        set {
            UserDefaults.standard.set(String(newValue.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40)), forKey: SpinOnline.albumKey)
            if enabled { warmUp() }
        }
    }

    /// Lifetime codes get one online album per event. A booking has one fixed album, and inside the booth app the booth's own
    /// event is used, so then there is no name to choose.
    var usesAlbumName: Bool {
        let feat = AppLicence.shared.status().payload?["feat"] as? [String: Any]
        let prefix = (feat?["folderPrefix"] as? String) ?? ""
        return !prefix.isEmpty && !PBLocal.shared.spinContext.folderKey.hasPrefix(prefix + " · ")
    }

    /// The album as the server named it ("" until it has answered).
    var albumOnline: String {
        let key = SpinOnline.ticketKey(PBLocal.shared.spinContext.folderKey, album)
        lock.lock()
        defer { lock.unlock() }
        return tickets[key]?.folderKey ?? ""
    }

    private static func ticketKey(_ booth: String, _ album: String) -> String { return booth + "\n" + album }

    /// "Santos Wedding Dec 27 2026". A party that goes on after midnight stays in the same album until 6 in the morning.
    var album: String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "MMM d yyyy"
        let name = albumName.isEmpty ? "360" : albumName
        return "\(name) \(f.string(from: Date().addingTimeInterval(-6 * 3600)))"
    }

    /// Call when the 360 screen opens or comes back to the front, and when the app starts (videos may be waiting from last time).
    /// `fresh`: ask the server again even when there is a ticket, because Admin may have changed the code since.
    func start(fresh: Bool = false) {
        lock.lock()
        let waiting = items.contains { $0.step == .upload || $0.step == .link }
        lock.unlock()
        guard SpinOnline.available || waiting else { return }
        readMode()
        let ask = askAdminMode()
        lock.lock()
        let first = !started
        started = true
        notBefore = [:]
        lock.unlock()
        if first {
            Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in
                guard let self = self else { return }
                self.lock.lock()
                let readAgain = Date().timeIntervalSince1970 >= self.nextModeRead
                self.lock.unlock()
                if readAgain { self.readMode() }
                self.pump()
                self.knockIfUnreachable()
            }
        }
        if enabled { warmUp(fresh: fresh || ask) }
        pump()
    }

    /// Fetches the licence again when the 360 screen opens (at most every 10 minutes), so a change in Admin is there without
    /// waiting for the daily check.
    private func askAdminMode() -> Bool {
        let now = Date().timeIntervalSince1970
        lock.lock()
        let due = now - lastCheckin > 600
        if due { lastCheckin = now }
        lock.unlock()
        guard due else { return false }
        AppLicence.shared.checkin(force: true) { [weak self] result in
            guard result == "ok", let self = self else { return }
            let before = self.enabled
            self.readMode()
            if self.enabled && !before { self.warmUp(fresh: true) }
        }
        return true
    }

    // MARK: - What the screens ask

    /// Queues a finished video. Returns at once; `link` then gives its guest page.
    func add(slug: String, filename: String, title: String) {
        guard enabled, !slug.isEmpty, !filename.isEmpty else { return }
        let item = Item(code: SpinOnline.newCode(), slug: slug, filename: filename, title: title, album: album, booth: PBLocal.shared.spinContext.folderKey, at: Date().timeIntervalSince1970)
        lock.lock()
        let known = items.contains { $0.slug == slug && $0.filename == filename }
        if !known { items.append(item) }
        lock.unlock()
        if known { return }
        save()
        pump()
    }

    /// The guest page of this video, or nil when the QR must stay on the booth Wi-Fi link: Online mode is off, or the server
    /// cannot be reached right now. With no booth Wi-Fi either (`noWifi`), the guest page is still the best QR: the guest can
    /// open it later, when the signal is back and the video has gone up.
    func link(slug: String, filename: String, noWifi: Bool) -> String? {
        guard SpinOnline.available else { return nil }
        let on = enabled
        lock.lock()
        defer { lock.unlock() }
        guard let it = items.last(where: { $0.slug == slug && $0.filename == filename }), it.step != .tooBig else { return nil }
        let willArrive = on && !blocked && relayFails < SpinOnline.fails && (reachable || (noWifi && tickets[SpinOnline.ticketKey(it.booth, it.album)] != nil))
        guard it.step == .done || willArrive else { return nil }
        return "\(AppLicence.serverUrl)/p/\(it.code)?v=1"
    }

    /// True when this video is on its guest page already.
    func isReady(slug: String, filename: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return items.last(where: { $0.slug == slug && $0.filename == filename })?.step == .done
    }

    /// 0...100 while this video goes up, nil when it waits for its turn.
    func percent(slug: String, filename: String) -> Int? {
        lock.lock()
        defer { lock.unlock() }
        guard let it = items.last(where: { $0.slug == slug && $0.filename == filename }), let p = running[it.code] else { return nil }
        return Int((p * 100).rounded())
    }

    /// The online page with every video of the current event ("Guest QR: Whole event"). "" until the album exists.
    func eventLink() -> String {
        guard enabled else { return "" }
        let key = SpinOnline.ticketKey(PBLocal.shared.spinContext.folderKey, album)
        lock.lock()
        defer { lock.unlock() }
        guard reachable, !blocked, relayFails < SpinOnline.fails, let t = tickets[key], let id = albumFolders[t.folderKey] else { return "" }
        return "\(AppLicence.serverUrl)/g/\(id)"
    }

    func status() -> Status {
        lock.lock()
        defer { lock.unlock() }
        var s = Status()
        s.waiting = items.filter { $0.step == .upload || $0.step == .link }.count
        if !running.isEmpty { s.percent = Int((running.values.reduce(0, +) / Double(running.count) * 100).rounded()) }
        s.problem = problem.isEmpty ? relayProblem : problem
        s.blocked = blocked
        s.ready = reachable && relayFails < SpinOnline.fails
        return s
    }

    /// The guest code inside one of our /p/<code> links (the server's email needs it), or nil.
    static func guestCode(in link: String) -> String? {
        guard let u = URLComponents(string: link), u.path.hasPrefix("/p/") else { return nil }
        let code = String(u.path.dropFirst(3))
        return code.range(of: "^[A-Za-z0-9_-]{16,40}$", options: .regularExpression) != nil ? code : nil
    }

    // MARK: - The queue

    private func save() {
        lock.lock()
        let copy = items
        lock.unlock()
        q.async { [storeFile] in
            if let data = try? JSONEncoder().encode(copy) { try? data.write(to: storeFile, options: .atomic) }
        }
    }

    private func change(_ code: String, _ edit: (inout Item) -> Void) {
        lock.lock()
        if let i = items.firstIndex(where: { $0.code == code }) { edit(&items[i]) }
        lock.unlock()
        save()
    }

    private func setProblem(_ text: String, blocked: Bool = false) {
        lock.lock()
        problem = text
        self.blocked = blocked
        reachable = false
        lock.unlock()
    }

    private func setFine() {
        lock.lock()
        problem = ""
        blocked = false
        reachable = true
        lock.unlock()
    }

    /// Asks for the ticket and makes the album before the first guest, so their video does not wait for it.
    private func warmUp(fresh: Bool = false) {
        let name = album
        let booth = PBLocal.shared.spinContext.folderKey
        lock.lock()
        let busy = warmingUp
        if !busy { warmingUp = true }
        lock.unlock()
        if busy { return }
        // Not on `q`: this waits for the network, and the queue must go on meanwhile.
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            defer {
                self.lock.lock()
                self.warmingUp = false
                self.lock.unlock()
            }
            guard let t = self.ticket(for: name, booth: booth, fresh: fresh) else { return }
            self.lock.lock()
            let known = self.albumFolders[t.folderKey] != nil
            self.lock.unlock()
            if known { return }
            let r = self.postJSON(SpinOnline.relayURL, ["ticket": t.value, "resolveOnly": true], type: "text/plain;charset=utf-8", timeout: 40)
            if let id = SpinOnline.folderId(in: r.obj) { self.rememberFolder(t.folderKey, id) }
        }
    }

    /// Online mode is on but the last try failed: ask again now and then, so the QR goes back online by itself.
    private func knockIfUnreachable() {
        guard enabled else { return }
        let now = Date().timeIntervalSince1970
        let key = SpinOnline.ticketKey(PBLocal.shared.spinContext.folderKey, album)
        lock.lock()
        let due = (!reachable || tickets[key] == nil) && now >= nextPing
        if due { nextPing = now + (blocked ? 120 : 15) }
        lock.unlock()
        if due { warmUp(fresh: true) }
    }

    private func rememberFolder(_ key: String, _ id: String) {
        lock.lock()
        albumFolders[key] = id
        lock.unlock()
    }

    /// Starts what can start. Called every 3 s, when a video is added, and when an upload ends.
    private func pump() {
        q.async { [weak self] in
            guard let self = self else { return }
            let now = Date().timeIntervalSince1970
            self.lock.lock()
            var next: [Item] = []
            for it in self.items where (it.step == .upload || it.step == .link) && self.running[it.code] == nil && (self.notBefore[it.code] ?? 0) <= now {
                if self.running.count >= SpinOnline.maxAtOnce { break }
                if it.step == .upload && (now < self.relayHold || self.running.values.contains(where: { $0 < SpinOnline.sentMark })
                    || (self.relayFails >= SpinOnline.fails && !self.running.isEmpty)) { continue }
                self.running[it.code] = it.step == .link ? SpinOnline.sentMark : 0
                next.append(it)
            }
            let idle = self.running.isEmpty
            if idle {
                self.bgTask?.end()
                self.bgTask = nil
            }
            let needTask = !idle && self.bgTask == nil
            self.lock.unlock()
            if needTask {
                // Leaving the app in the middle of an upload: iOS gives it a little time to finish.
                DispatchQueue.main.async {
                    let task = PBBackgroundTask(name: "pb4u-360-online")
                    self.lock.lock()
                    self.bgTask = task
                    self.lock.unlock()
                }
            }
            for it in next {
                DispatchQueue.global(qos: .userInitiated).async { self.run(it) }
            }
        }
    }

    private func finished(_ code: String, ok: Bool) {
        lock.lock()
        running[code] = nil
        if ok {
            notBefore[code] = nil
        } else {
            var tries = 1
            if let i = items.firstIndex(where: { $0.code == code }) {
                items[i].tries += 1
                tries = items[i].tries
            }
            // 3, 6, 12, 24, 48, then every 60 s; a refused licence only every 5 minutes.
            let wait = blocked ? 300.0 : min(60.0, 3.0 * pow(2.0, Double(min(tries, 6) - 1)))
            notBefore[code] = Date().timeIntervalSince1970 + wait
        }
        lock.unlock()
        save()
        pump()
    }

    private func run(_ item: Item) {
        guard let t = ticket(for: item.album, booth: item.booth) else { return finished(item.code, ok: false) }
        if item.step == .link { return putOnGuestPage(item) }

        guard let folder = PBLocal.shared.folderBySlug(item.slug),
              let file = PBLocal.shared.findFile(in: PBLocal.shared.dirOf(folder: folder), name: item.filename) else {
            // The operator deleted the video: nothing to send any more.
            lock.lock()
            items.removeAll { $0.code == item.code }
            lock.unlock()
            return finished(item.code, ok: true)
        }
        guard let small = SpinOnline.fitting(file) else {
            change(item.code) { $0.step = .tooBig }
            lock.lock()
            problem = "One video is too long to send online. Its guest can still use the Wi-Fi QR or Save / AirDrop."
            lock.unlock()
            return finished(item.code, ok: true)
        }
        let written = uploadBody(file: small.url, item: item, ticket: t.value)
        if small.temporary { try? FileManager.default.removeItem(at: small.url) }
        guard let body = written else {
            setProblem("The phone is almost full, so videos cannot be sent. Free some space.")
            return finished(item.code, ok: false)
        }

        guard let url = URL(string: SpinOnline.relayURL) else { return finished(item.code, ok: false) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("text/plain;charset=utf-8", forHTTPHeaderField: "Content-Type")
        let task = session.uploadTask(with: req, fromFile: body)
        let up = Upload(code: item.code, body: body) { [weak self] data, status in
            guard let self = self else { return }
            let obj = data.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
            guard status == 200, (obj?["ok"] as? Bool) == true, let fileId = obj?["fileId"] as? String, !fileId.isEmpty,
                  let folderId = SpinOnline.folderId(in: obj) else {
                let said = (obj?["error"] as? String) ?? ""
                if said.contains("ticket") {
                    self.lock.lock()
                    self.tickets[SpinOnline.ticketKey(item.booth, item.album)] = nil
                    self.lock.unlock()
                }
                self.noteRelayRefusal(said, status: status)
                return self.finished(item.code, ok: false)
            }
            self.lock.lock()
            self.relayFails = 0
            self.relayHold = 0
            self.relayProblem = ""
            self.lock.unlock()
            self.rememberFolder(t.folderKey, folderId)
            self.change(item.code) {
                $0.step = .link
                $0.fileId = fileId
                $0.folderId = folderId
                $0.folderKey = t.folderKey
            }
            self.lock.lock()
            let now = self.items.first { $0.code == item.code }
            self.lock.unlock()
            if let now = now { self.putOnGuestPage(now) } else { self.finished(item.code, ok: true) }
        }
        lock.lock()
        uploads[task.taskIdentifier] = up
        lock.unlock()
        task.resume()
    }

    private func putOnGuestPage(_ item: Item) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            var p = self.signIn()
            p["action"] = "link"
            p["folderKey"] = item.folderKey
            p["folder"] = item.folderId
            p["code"] = item.code
            p["name"] = item.title.isEmpty ? "Your 360 video" : item.title
            p["files"] = [["id": item.fileId, "name": SpinOnline.uploadName(item), "mime": "video/mp4"]]
            let r = self.postJSON("\(AppLicence.serverUrl)/api/guestview", p, type: "application/json", timeout: 20)
            guard r.status == 200, (r.obj?["ok"] as? Bool) == true else {
                self.noteRefusal(r)
                return self.finished(item.code, ok: false)
            }
            self.setFine()
            self.change(item.code) { $0.step = .done }
            self.finished(item.code, ok: true)
        }
    }

    // MARK: - Talking to the server

    private func signIn() -> [String: Any] {
        return [
            "licence": AppLicence.shared.currentLicenceString() ?? "",
            "mid": AppLicence.shared.machineId(),
            "spin360": true         // the 360 camera's own setting in Admin counts, not the booth's Online / Offline
        ]
    }

    /// A valid ticket for this album (kept for its 12 hours, so a video does not wait for one).
    private func ticket(for album: String, booth: String, fresh: Bool = false) -> Ticket? {
        let now = Date().timeIntervalSince1970
        let kept = SpinOnline.ticketKey(booth, album)
        lock.lock()
        let have = tickets[kept]
        lock.unlock()
        if !fresh, let t = have, t.exp > now + 600 { return t }
        var p = signIn()
        p["event"] = album
        p["folderKey"] = booth
        let r = postJSON("\(AppLicence.serverUrl)/api/ticket", p, type: "application/json", timeout: 15)
        guard r.status == 200, let v = r.obj?["ticket"] as? String, !v.isEmpty, let key = r.obj?["folderKey"] as? String else {
            noteRefusal(r)
            return nil
        }
        let exp = ((r.obj?["exp"] as? NSNumber)?.doubleValue ?? 0) / 1000
        let t = Ticket(value: v, exp: exp, folderKey: key)
        lock.lock()
        tickets[kept] = t
        lock.unlock()
        setFine()
        return t
    }

    /// The upload itself failed. One hiccup keeps the online QR (the next try is seconds away). A full Drive, or three failures
    /// in a row, takes new guests back to the Wi-Fi QR: a page whose video never comes is worse than no page.
    private func noteRelayRefusal(_ said: String, status: Int) {
        if status == 0 { return setProblem("No internet right now. Videos go up by themselves when it is back.") }
        let full = said.range(of: "quota|storage", options: [.regularExpression, .caseInsensitive]) != nil
        lock.lock()
        relayFails = full ? max(relayFails + 1, SpinOnline.fails) : relayFails + 1
        relayProblem = full ? "The online storage is full. Tell photobooth4u." : "The online gallery is busy. Trying again by itself."
        if relayFails >= SpinOnline.fails {
            relayHold = Date().timeIntervalSince1970 + min(600, SpinOnline.holdSec * pow(2, Double(min(relayFails - SpinOnline.fails, 4))))
        }
        lock.unlock()
    }

    private func noteRefusal(_ r: (obj: [String: Any]?, status: Int)) {
        let said = (r.obj?["error"] as? String) ?? ""
        if r.status == 401 || r.status == 403 {
            lock.lock()
            tickets = [:]
            lock.unlock()
            setProblem(said.isEmpty || said == "locked" ? "This code cannot use Online mode right now. Ask photobooth4u." : said, blocked: true)
        } else if r.status == 400 {
            setProblem(said.isEmpty ? "The online album name was not accepted." : said, blocked: true)
        } else {
            setProblem(r.status == 0 ? "No internet right now. Videos go up by themselves when it is back." : "The online gallery is busy. Trying again by itself.")
        }
    }

    /// Waits for the answer: never call it on the main thread.
    private func postJSON(_ to: String, _ obj: [String: Any], type: String, timeout: Double) -> (obj: [String: Any]?, status: Int) {
        guard let url = URL(string: to), let body = try? JSONSerialization.data(withJSONObject: obj) else { return (nil, 0) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = timeout
        req.setValue(type, forHTTPHeaderField: "Content-Type")
        req.httpBody = body
        let sem = DispatchSemaphore(value: 0)
        var out: (obj: [String: Any]?, status: Int) = (nil, 0)
        URLSession.shared.dataTask(with: req) { data, resp, _ in
            out.status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            out.obj = data.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
            sem.signal()
        }.resume()
        if sem.wait(timeout: .now() + timeout + 5) == .timedOut { return (nil, 0) }
        return out
    }

    private static func folderId(in obj: [String: Any]?) -> String? {
        guard let u = obj?["folderUrl"] as? String, let r = u.range(of: "/folders/") else { return nil }
        let id = String(u[r.upperBound...].prefix { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" })
        return id.count >= 10 ? id : nil
    }

    // MARK: - The file

    /// Two phones on one code both number their videos from 1: a bit of the guest's code keeps the names apart.
    private static func uploadName(_ item: Item) -> String {
        let base = (item.filename as NSString).deletingPathExtension
        return "\(base)_\(item.code.filter { $0.isLetter || $0.isNumber }.prefix(6)).mp4"
    }

    private static func newCode() -> String {
        var bytes = [UInt8](repeating: 0, count: 16)
        if SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) != errSecSuccess {
            for i in bytes.indices { bytes[i] = UInt8.random(in: 0...255) }
        }
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private static func size(_ url: URL) -> Int {
        return (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    }

    /// The video itself, or a smaller copy when it is over the limit. nil = it cannot be made small enough.
    private static func fitting(_ file: URL) -> (url: URL, temporary: Bool)? {
        let bytes = size(file)
        if bytes > 0 && bytes <= maxBytes { return (file, false) }
        guard bytes > 0 else { return nil }
        for preset in [AVAssetExportPreset1280x720, AVAssetExportPreset960x540] {
            guard let ex = AVAssetExportSession(asset: AVURLAsset(url: file), presetName: preset) else { continue }
            let out = FileManager.default.temporaryDirectory.appendingPathComponent("pb4u-online-\(UUID().uuidString).mp4")
            ex.outputURL = out
            ex.outputFileType = .mp4
            ex.shouldOptimizeForNetworkUse = true
            let sem = DispatchSemaphore(value: 0)
            ex.exportAsynchronously { sem.signal() }
            if sem.wait(timeout: .now() + 180) == .timedOut { ex.cancelExport() }
            let small = size(out)
            if ex.status == .completed && small > 0 && small <= maxBytes { return (out, true) }
            try? FileManager.default.removeItem(at: out)
        }
        return nil
    }

    /// Writes the relay's request to a file piece by piece, so a video is never in memory as a whole next to a running render.
    private func uploadBody(file: URL, item: Item, ticket: String) -> URL? {
        let head: [String: Any] = ["filename": SpinOnline.uploadName(item), "mimeType": "video/mp4", "ticket": ticket]
        guard let headData = try? JSONSerialization.data(withJSONObject: head), headData.last == UInt8(ascii: "}"),
              let input = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? input.close() }
        let out = FileManager.default.temporaryDirectory.appendingPathComponent("pb4u-upload-\(item.code).json")
        try? FileManager.default.removeItem(at: out)
        guard FileManager.default.createFile(atPath: out.path, contents: nil), let output = try? FileHandle(forWritingTo: out) else { return nil }
        defer { try? output.close() }
        do {
            try output.write(contentsOf: headData.dropLast())
            try output.write(contentsOf: Data(",\"imageBase64\":\"".utf8))
            var more = true
            while more {
                more = try autoreleasepool { () -> Bool in
                    // A multiple of 3 bytes: the pieces of base64 can then simply follow each other.
                    guard let part = try input.read(upToCount: 3 * 256 * 1024), !part.isEmpty else { return false }
                    try output.write(contentsOf: part.base64EncodedData())
                    return true
                }
            }
            try output.write(contentsOf: Data("\"}".utf8))
            return out
        } catch {
            try? FileManager.default.removeItem(at: out)
            return nil
        }
    }

    // MARK: - URLSession

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        guard totalBytesExpectedToSend > 0 else { return }
        let allSent = totalBytesSent >= totalBytesExpectedToSend
        lock.lock()
        if let up = uploads[task.taskIdentifier] {
            running[up.code] = allSent ? SpinOnline.sentMark : min(SpinOnline.sentMark - 0.01, Double(totalBytesSent) / Double(totalBytesExpectedToSend) * SpinOnline.sentMark)
        }
        lock.unlock()
        if allSent { pump() }       // the signal is free again: the next guest's video can go
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        uploads[dataTask.taskIdentifier]?.data.append(data)
        lock.unlock()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        let ended = uploads.removeValue(forKey: task.taskIdentifier)
        lock.unlock()
        guard let up = ended else { return }
        try? FileManager.default.removeItem(at: up.body)
        let status = error == nil ? ((task.response as? HTTPURLResponse)?.statusCode ?? 0) : 0
        up.finish(error == nil ? up.data : nil, status)
    }
}
