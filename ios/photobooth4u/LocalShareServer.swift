import Foundation
import UIKit
import ImageIO
import AVFoundation

/**
 * photobooth4u — iOS Local Share Server
 *
 * Runs an embedded HTTP server on port 47777 (or fallback ports 47778..47797)
 * serving event photo galleries and direct downloads to guests scanning the QR code
 * over local Wi-Fi.
 *
 * Endpoints:
 *   /station            -> Sharing Station (auto-resolves latest event)
 *   /station/list       -> JSON feed for Sharing Station
 *   /qr.js              -> Bundled QR generator script
 *   /e/<slug>/          -> Event gallery page
 *   /e/<slug>/p/<file>  -> Single photo viewing page with Save button
 *   /e/<slug>/f/<file>  -> Direct file download (JPEG / PNG / GIF / MP4 / WebM)
 *   /e/<slug>/t/<file>  -> Thumbnail preview
 *   /e/<slug>/s/<pref>  -> Session landing page
 *   /e/<slug>/list.json -> JSON array of items in event
 *   /owner.js, POST /e/<slug>/delete -> Delete photos, only for this iPad itself (guests get an empty script and a 403)
 *   /o/<code>           -> Guest's own session page
 */
class LocalShareServer {

    static let shared = LocalShareServer()
    static let ports: [UInt16] = [47777, 47778, 47779, 47787, 47797]

    private let serverLock = NSLock()
    private var serverSocket: Int32 = -1
    private var _activePort: UInt16 = 0
    var activePort: UInt16 {
        serverLock.lock()
        let p = _activePort
        serverLock.unlock()
        return p
    }
    private var isRunning = false
    private var serverGeneration: Int = 0
    private var restartScheduled = false
    // .userInitiated, not .utility: iOS slows utility work (file reads too) while the 360 renderer is busy, which is
    // just when a guest or the Sharing Station loads the newest video, so it loaded slowly "sometimes".
    private let acceptQueue = DispatchQueue(label: "com.photobooth4u.shareserver.accept", qos: .userInitiated, attributes: .concurrent)
    private let clientQueue = DispatchQueue(label: "com.photobooth4u.shareserver.client", qos: .userInitiated, attributes: .concurrent)
    private let connLimit = DispatchSemaphore(value: 32)
    private let roveLock = NSLock()
    private var roveRecent: [String: (name: String, at: Date)] = [:]

    func start() -> UInt16 {
        serverLock.lock()
        if isRunning && serverSocket >= 0 {
            let p = _activePort
            serverLock.unlock()
            return p
        }
        isRunning = true
        let p = restartListenerLocked()
        serverLock.unlock()
        return p
    }

    func stop() {
        serverLock.lock()
        isRunning = false
        serverGeneration &+= 1
        closeListenerLocked()
        _activePort = 0
        serverLock.unlock()
    }

    func ensureListening(forceRestart: Bool = false) {
        serverLock.lock()
        guard isRunning else {
            serverLock.unlock()
            _ = start()
            return
        }
        var restartNeeded = forceRestart || serverSocket < 0
        if !restartNeeded && serverSocket >= 0 {
            var err: Int32 = 0
            var len = socklen_t(MemoryLayout<Int32>.size)
            if getsockopt(serverSocket, SOL_SOCKET, SO_ERROR, &err, &len) != 0 || err != 0 {
                restartNeeded = true
            }
        }
        if restartNeeded {
            _ = restartListenerLocked()
        }
        serverLock.unlock()
    }

    private func closeListenerLocked() {
        if serverSocket >= 0 {
            let s = serverSocket
            serverSocket = -1
            Darwin.shutdown(s, SHUT_RDWR)
            Darwin.close(s)
        }
    }

    private func isCurrentListener(sock: Int32, generation: Int) -> Bool {
        serverLock.lock()
        let ok = isRunning && serverGeneration == generation && serverSocket == sock
        serverLock.unlock()
        return ok
    }

    @discardableResult
    private func restartListenerLocked() -> UInt16 {
        serverGeneration &+= 1
        let gen = serverGeneration
        closeListenerLocked()
        _activePort = 0

        for port in LocalShareServer.ports {
            let sock = bindAndListen(port: port)
            if sock >= 0 {
                serverSocket = sock
                _activePort = port
                print("[LocalShareServer] Sharing photos on port \(port)")
                acceptQueue.async { [weak self] in
                    self?.acceptConnections(sock: sock, generation: gen)
                }
                return port
            }
        }

        print("[LocalShareServer] Failed to bind to any share server port")
        if isRunning && !restartScheduled {
            restartScheduled = true
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.35) { [weak self] in
                guard let self = self else { return }
                self.serverLock.lock()
                self.restartScheduled = false
                if self.isRunning && self.serverSocket < 0 {
                    _ = self.restartListenerLocked()
                }
                self.serverLock.unlock()
            }
        }
        return 0
    }

    private func scheduleRestart() {
        serverLock.lock()
        if !isRunning || restartScheduled {
            serverLock.unlock()
            return
        }
        restartScheduled = true
        serverLock.unlock()
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.35) { [weak self] in
            guard let self = self else { return }
            self.serverLock.lock()
            self.restartScheduled = false
            if self.isRunning {
                _ = self.restartListenerLocked()
            }
            self.serverLock.unlock()
        }
    }

    private func bindAndListen(port: UInt16) -> Int32 {
        let sock = socket(AF_INET, SOCK_STREAM, 0)
        guard sock >= 0 else { return -1 }

        var opt: Int32 = 1
        setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &opt, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(sock, SOL_SOCKET, SO_REUSEPORT, &opt, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr.s_addr = INADDR_ANY

        let bindRes = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(sock, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }

        if bindRes < 0 {
            close(sock)
            return -1
        }

        if listen(sock, 32) < 0 {
            close(sock)
            return -1
        }

        return sock
    }

    private func acceptConnections(sock: Int32, generation: Int) {
        while sock >= 0 && isCurrentListener(sock: sock, generation: generation) {
            var clientAddr = sockaddr_in()
            var clientLen = socklen_t(MemoryLayout<sockaddr_in>.size)
            let clientSock = withUnsafeMutablePointer(to: &clientAddr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    accept(sock, $0, &clientLen)
                }
            }

            if clientSock < 0 {
                let err = errno
                if err == EINTR { continue }
                if err == EAGAIN || err == EWOULDBLOCK || err == EMFILE || err == ENFILE {
                    usleep(20_000)
                    continue
                }
                if isCurrentListener(sock: sock, generation: generation) {
                    scheduleRestart()
                }
                break
            }
            let limit = connLimit
            if limit.wait(timeout: .now() + 0.5) == .timedOut {
                close(clientSock)
                continue
            }
            clientQueue.async { [weak self] in
                defer { limit.signal() }
                self?.handleRequest(clientSock)
            }
        }
    }

    private func handleRequest(_ sock: Int32) {
        defer { close(sock) }
        var noSigPipe: Int32 = 1
        setsockopt(sock, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size))
        var rcvTv = timeval(tv_sec: 10, tv_usec: 0)
        setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &rcvTv, socklen_t(MemoryLayout<timeval>.size))
        // A phone that takes nothing for 15 s (left the Wi-Fi, screen locked, browser paused buffering) is dropped:
        // sendFileResponse stops at the first failed write. A browser that comes back asks again with a Range request.
        var sndTv = timeval(tv_sec: 15, tv_usec: 0)
        setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO, &sndTv, socklen_t(MemoryLayout<timeval>.size))

        // Loop read() until end-of-headers (\r\n\r\n or \n\n) so split mobile TCP packets are never truncated.
        var reqBytes = Data()
        var chunk = [UInt8](repeating: 0, count: 4096)
        let crlfcrlf = Data([13, 10, 13, 10])
        let lflf = Data([10, 10])
        while reqBytes.count < 16384 {
            let n = read(sock, &chunk, chunk.count)
            if n <= 0 { break }
            reqBytes.append(contentsOf: chunk[0..<n])
            if reqBytes.range(of: crlfcrlf) != nil || reqBytes.range(of: lflf) != nil { break }
        }
        guard !reqBytes.isEmpty else { return }

        let req = String(data: reqBytes, encoding: .utf8) ?? String(data: reqBytes, encoding: .isoLatin1) ?? ""
        let reqLines = req.components(separatedBy: "\r\n")
        guard let line = reqLines.first else { return }
        let parts = line.components(separatedBy: " ")
        guard parts.count >= 2 else { return }

        var rangeHeader: String? = nil
        var contentLength: Int = 0
        var roveId = ""
        var ownerHeader = ""
        var hostHeader = ""
        for h in reqLines.dropFirst() {
            if h.isEmpty { break }   // the body starts here
            if let colon = h.firstIndex(of: ":") {
                let k = h[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
                let v = h[h.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                if k == "range" {
                    rangeHeader = v
                } else if k == "content-length" {
                    contentLength = Int(v) ?? 0
                } else if k == "x-rove-id" {
                    roveId = v
                } else if k == "x-pb4u-owner" {
                    ownerHeader = v
                } else if k == "host" {
                    hostHeader = v
                }
            }
        }

        let method = parts[0]
        let rawTarget = parts[1]
        let comps = rawTarget.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        let path = String(comps[0])
        let query = comps.count > 1 ? String(comps[1]) : ""

        if path.hasPrefix("/send/") {
            handleRove(sock: sock, method: method, path: path, query: query, initial: reqBytes, contentLength: contentLength, headerId: roveId)
            return
        }

        if method == "POST" && path == "/station-mail" {
            let bodyData = readHttpBody(sock: sock, initialData: reqBytes, contentLength: contentLength)
            handleStationMailProxy(sock: sock, bodyData: bodyData)
            return
        }

        // Deleting photos from the gallery page: only from this iPad, and only from that page. The extra header makes a browser ask
        // first when another website tries it (and nothing here says yes), and the address must be a plain IP or localhost.
        let pathParts = path.split(separator: "/").map(String.init)
        if method == "POST" && pathParts.count == 3 && pathParts[0] == "e" && pathParts[2] == "delete" {
            func deny(_ why: String) {
                let d = (try? JSONSerialization.data(withJSONObject: ["ok": false, "error": why])) ?? Data()
                sendResponse(sock, status: 403, type: "application/json; charset=utf-8", body: d)
            }
            guard isThisDevice(sock) else { return deny("Photos can only be deleted on the booth iPad.") }
            let plainHost = hostHeader.range(of: "^([0-9]{1,3}(\\.[0-9]{1,3}){3}|localhost)(:[0-9]+)?$", options: .regularExpression) != nil
            guard ownerHeader == "1", plainHost else { return deny("Open the gallery from the booth to delete photos.") }
            let bodyData = readHttpBody(sock: sock, initialData: reqBytes, contentLength: contentLength)
            let names = ((try? JSONSerialization.jsonObject(with: bodyData)) as? [String: Any])?["files"] as? [String] ?? []
            let reply = PBLocal.shared.deletePhotos(slug: pathParts[1], names: names)
            sendResponse(sock, status: 200, type: "application/json; charset=utf-8", body: Data(reply.utf8))
            return
        }
        if path == "/owner.js" && (method == "GET" || method == "HEAD") {
            var js = Data()
            if isThisDevice(sock), let url = Bundle.main.url(forResource: "owner", withExtension: "js"), let code = try? Data(contentsOf: url),
               let note = try? JSONSerialization.data(withJSONObject: [PBLocal.ownerNote]) {
                js = Data("window.PB_OWNER_NOTE=".utf8) + note + Data("[0];\n".utf8) + code
            }
            sendResponse(sock, status: 200, type: "application/javascript; charset=utf-8", body: js, headOnly: method == "HEAD")
            return
        }

        if method != "GET" && method != "HEAD" {
            sendResponse(sock, status: 405, type: "text/plain", body: Data("Method Not Allowed".utf8))
            return
        }

        route(sock: sock, path: path, query: query, rangeHeader: rangeHeader, headOnly: method == "HEAD")
    }

    // /send/<token>/photos = upload page; /hello = connection check; POST /photo?name=...&id=... = one photo.
    private func handleRove(sock: Int32, method: String, path: String, query: String, initial: Data, contentLength: Int, headerId: String) {
        let c = path.split(separator: "/").map(String.init)
        func json(_ status: Int, _ obj: [String: Any]) {
            let d = (try? JSONSerialization.data(withJSONObject: obj)) ?? Data()
            sendResponse(sock, status: status, type: "application/json; charset=utf-8", body: d)
        }
        guard c.count == 3, c[1] == PBLocal.shared.roveToken else {
            sendResponse(sock, status: 404, type: "text/plain", body: Data("Not found".utf8))
            return
        }
        let get = method == "GET" || method == "HEAD"
        if c[2] == "photos" && get {
            guard let url = Bundle.main.url(forResource: "rove", withExtension: "html"), let html = try? Data(contentsOf: url) else {
                sendResponse(sock, status: 404, type: "text/plain", body: Data("Page missing".utf8))
                return
            }
            sendResponse(sock, status: 200, type: "text/html; charset=utf-8", body: html, headOnly: method == "HEAD")
            return
        }
        if c[2] == "hello" && get {
            json(200, ["ok": true, "app": "photobooth4u", "kind": "tablet"])
            return
        }
        guard c[2] == "photo", method == "POST" else {
            sendResponse(sock, status: 404, type: "text/plain", body: Data("Not found".utf8))
            return
        }
        guard contentLength > 0, contentLength <= PBLocal.roveMax else {
            json(413, ["ok": false, "error": "Too big"])
            return
        }
        var params: [String: String] = [:]
        for pair in query.split(separator: "&") {
            let kv = pair.split(separator: "=", maxSplits: 1).map(String.init)
            if kv.count == 2 { params[kv[0]] = kv[1].removingPercentEncoding ?? kv[1] }
        }
        let id = String((headerId.isEmpty ? (params["id"] ?? "") : headerId).prefix(120))

        // Stream the photo to a hidden file, then rename it: the desk never sees half a photo.
        let name = PBLocal.shared.roveNewName(params["name"] ?? "")
        let part = PBLocal.shared.roveDir.appendingPathComponent(".\(name).part")
        guard FileManager.default.createFile(atPath: part.path, contents: nil), let fh = try? FileHandle(forWritingTo: part) else {
            json(500, ["ok": false, "error": "Could not save"])
            return
        }
        var left = contentLength
        var ok = true
        if let sep = initial.range(of: Data("\r\n\r\n".utf8)) {
            let early = Data(initial[sep.upperBound...].prefix(left))
            ok = (try? fh.write(contentsOf: early)) != nil
            left -= early.count
        }
        var buf = [UInt8](repeating: 0, count: 65536)
        while ok && left > 0 {
            let n = read(sock, &buf, min(buf.count, left))
            if n <= 0 { ok = false; break }
            ok = (try? fh.write(contentsOf: Data(buf[0..<n]))) != nil
            left -= n
        }
        try? fh.close()

        roveLock.lock()
        defer { roveLock.unlock() }
        // The phone sends a photo again when it did not hear the answer: keep only the first copy.
        if ok, !id.isEmpty, let prev = roveRecent[id], Date().timeIntervalSince(prev.at) < 30 * 60 {
            try? FileManager.default.removeItem(at: part)
            json(200, ["ok": true, "name": prev.name, "duplicate": true])
            return
        }
        guard ok, (try? FileManager.default.moveItem(at: part, to: PBLocal.shared.roveDir.appendingPathComponent(name))) != nil else {
            try? FileManager.default.removeItem(at: part)
            json(500, ["ok": false, "error": "Could not save"])
            return
        }
        if !id.isEmpty {
            if roveRecent.count > 500 { roveRecent.removeAll() }
            roveRecent[id] = (name, Date())
        }
        json(200, ["ok": true, "name": name])
    }

    /// Is the other end of this connection this iPad itself (the operator), not a guest's phone? Then both ends have the same address:
    /// 127.0.0.1, or the iPad's own Wi-Fi address.
    private func isThisDevice(_ sock: Int32) -> Bool {
        func address(_ ask: (UnsafeMutablePointer<sockaddr>, UnsafeMutablePointer<socklen_t>) -> Int32) -> UInt32? {
            var a = sockaddr_in()
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            let r = withUnsafeMutablePointer(to: &a) { p in
                p.withMemoryRebound(to: sockaddr.self, capacity: 1) { ask($0, &len) }
            }
            return r == 0 && a.sin_family == sa_family_t(AF_INET) ? a.sin_addr.s_addr : nil
        }
        guard let peer = address({ getpeername(sock, $0, $1) }), let mine = address({ getsockname(sock, $0, $1) }) else { return false }
        return peer == mine
    }

    private func readHttpBody(sock: Int32, initialData: Data, contentLength: Int) -> Data {
        guard contentLength > 0, contentLength <= 8192 else { return Data() }
        let crlfSep = Data("\r\n\r\n".utf8)
        let lfSep = Data("\n\n".utf8)
        var body = Data()
        if let rng = initialData.range(of: crlfSep) {
            body.append(initialData[rng.upperBound...])
        } else if let rng = initialData.range(of: lfSep) {
            body.append(initialData[rng.upperBound...])
        }
        var extra = [UInt8](repeating: 0, count: 2048)
        while body.count < contentLength {
            let need = min(extra.count, contentLength - body.count)
            let n = read(sock, &extra, need)
            if n <= 0 { break }
            body.append(extra, count: n)
        }
        return Data(body.prefix(contentLength))
    }

    private func handleStationMailProxy(sock: Int32, bodyData: Data) {
        guard let obj = (try? JSONSerialization.jsonObject(with: bodyData)) as? [String: Any] else {
            sendResponse(sock, status: 400, type: "application/json", body: Data("{\"ok\":false,\"error\":\"Bad request\"}".utf8))
            return
        }
        var payload = obj
        let ctx = PBLocal.shared.spinContext
        if !ctx.driveFolderId.isEmpty && payload["folderId"] == nil { payload["folderId"] = ctx.driveFolderId }
        if !ctx.opKey.isEmpty && payload["k"] == nil { payload["k"] = ctx.opKey }
        if let code = SpinOnline.guestCode(in: (payload["shareUrl"] as? String) ?? "") { payload["guestCode"] = code }
        let licStr = ctx.licence.isEmpty ? (AppLicence.shared.currentLicenceString() ?? "") : ctx.licence
        let midStr = ctx.mid.isEmpty ? AppLicence.shared.machineId() : ctx.mid
        if !licStr.isEmpty && payload["licence"] == nil { payload["licence"] = licStr }
        if !midStr.isEmpty && payload["mid"] == nil { payload["mid"] = midStr }
        if !ctx.token.isEmpty && payload["token"] == nil { payload["token"] = ctx.token }
        if !ctx.deviceId.isEmpty && payload["deviceId"] == nil { payload["deviceId"] = ctx.deviceId }

        guard let outBody = try? JSONSerialization.data(withJSONObject: payload),
              let url = URL(string: "\(AppLicence.serverUrl)/api/station-mail") else {
            sendResponse(sock, status: 400, type: "application/json", body: Data("{\"ok\":false,\"error\":\"Invalid email payload\"}".utf8))
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = outBody

        let sem = DispatchSemaphore(value: 0)
        var respStatus = 502
        var respData = Data("{\"ok\":false,\"error\":\"Could not reach email service\"}".utf8)
        URLSession.shared.dataTask(with: req) { data, resp, _ in
            if let http = resp as? HTTPURLResponse { respStatus = http.statusCode }
            if let d = data, !d.isEmpty { respData = d }
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 16)
        sendResponse(sock, status: respStatus, type: "application/json; charset=utf-8", body: respData)
    }

    private func route(sock: Int32, path: String, query: String, rangeHeader: String?, headOnly: Bool) {
        let components = path.split(separator: "/").map { String($0).removingPercentEncoding ?? String($0) }

        if components.isEmpty {
            sendResponse(sock, status: 200, type: "text/plain", body: Data("photobooth4u booth".utf8), headOnly: headOnly)
            return
        }

        if components == ["qr.js"] {
            if let qrUrl = Bundle.main.url(forResource: "qr", withExtension: "js"),
               let qrData = try? Data(contentsOf: qrUrl) {
                sendResponse(sock, status: 200, type: "application/javascript; charset=utf-8", body: qrData, extraHeaders: ["Cache-Control: public, max-age=86400"], headOnly: headOnly)
                return
            }
            sendResponse(sock, status: 404, type: "text/plain", body: Data("qr.js missing".utf8), headOnly: headOnly)
            return
        }

        // Sharing Station routes: /station, /station/list, /station/<slug>, /station/<slug>/list
        if components[0] == "station" {
            let isList = (components.count == 2 && components[1] == "list") || (components.count == 3 && components[2] == "list")
            let rawSlug: String? = (components.count >= 2 && components[1] != "list") ? components[1] : nil
            let folder = (rawSlug.flatMap { PBLocal.shared.folderBySlug($0) }) ?? PBLocal.shared.latestFolder()
            if isList {
                // Guest Wi-Fi (360 Sharing Station card): the station shows it as a "join Wi-Fi" QR before the video QR.
                let wifiObj: [String: Any]? = PBLocal.shared.guestWifi().map { ["ssid": $0.ssid, "pass": $0.pass] }
                guard let f = folder else {
                    var empty: [String: Any] = ["ok": true, "slug": NSNull(), "files": [Any]()]
                    empty["pending"] = PBLocal.shared.spinPendingVideos()
                    if let w = wifiObj { empty["wifi"] = w }
                    let emptyData = (try? JSONSerialization.data(withJSONObject: empty)) ?? Data("{\"ok\":true,\"slug\":null,\"files\":[]}".utf8)
                    sendResponse(sock, status: 200, type: "application/json; charset=utf-8", body: emptyData, headOnly: headOnly)
                    return
                }
                let dir = PBLocal.shared.dirOf(folder: f)
                let items = PBLocal.shared.photosIn(dir: dir)
                var arr: [[String: Any]] = []
                for fileUrl in items {
                    let name = fileUrl.lastPathComponent
                    let lower = name.lowercased()
                    let isVid = lower.hasSuffix(".mp4") || lower.hasSuffix(".mov") || lower.hasSuffix(".webm") || lower.hasSuffix(".m4v")
                    let isGif = lower.hasSuffix(".gif") || (isVid && lower.range(of: "_gif[._]", options: .regularExpression) != nil)
                    let isSolo = lower.range(of: "_solo_\\d+", options: .regularExpression) != nil
                    let kind = (isVid && lower.contains("_guestbook")) ? "guestbook" : isGif ? "gif" : isVid ? "video" : isSolo ? "solo" : "photo"
                    let prefix = name.components(separatedBy: "_").first ?? name
                    let encName = urlEsc(name)
                    let encPref = urlEsc(prefix)
                    let mtimeDate = (try? fileUrl.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date()
                    let mtimeMs = Int64(mtimeDate.timeIntervalSince1970 * 1000)
                    var row: [String: Any] = [
                        "name": name,
                        "kind": kind,
                        "isVideo": isVid,
                        "url": "/e/\(f.slug)/f/\(encName)",
                        "thumbUrl": "/e/\(f.slug)/t/\(encName)",
                        "pageUrl": "/e/\(f.slug)/p/\(encName)",
                        "sessionUrl": "/e/\(f.slug)/s/\(encPref)",
                        "mtime": mtimeMs
                    ]
                    if let onlineUrl = PBLocal.shared.onlineShareUrl(slug: f.slug, filename: name) {
                        row["onlineUrl"] = onlineUrl
                    }
                    arr.append(row)
                }
                var jsonObj: [String: Any] = [
                    "ok": true,
                    "slug": f.slug,
                    "name": PBLocal.shared.galleryTitle(folder: f),
                    "count": arr.count,
                    "files": arr
                ]
                if let w = wifiObj { jsonObj["wifi"] = w }
                jsonObj["pending"] = PBLocal.shared.spinPendingVideos()
                // 360 Settings > Guest QR: "whole event" makes the station's QR and share links point at the event page.
                jsonObj["eventQr"] = [
                    "on": PBLocal.shared.spinQrWholeEvent,
                    "local": "/e/\(f.slug)/",
                    "online": PBLocal.shared.spinEventLinks(slug: f.slug).online
                ] as [String: Any]
                let data = (try? JSONSerialization.data(withJSONObject: jsonObj)) ?? Data("{\"ok\":true,\"files\":[]}".utf8)
                sendResponse(sock, status: 200, type: "application/json; charset=utf-8", body: data, headOnly: headOnly)
                return
            }

            let slug = folder?.slug ?? ""
            let title = folder.map { PBLocal.shared.galleryTitle(folder: $0) } ?? "Sharing Station"
            let pinned = rawSlug.flatMap { PBLocal.shared.folderBySlug($0) } != nil
            let html = renderStationHtml(slug: slug, title: title, pinned: pinned)
            sendResponse(sock, status: 200, type: "text/html; charset=utf-8", body: Data(html.utf8), headOnly: headOnly)
            return
        }

        // Guest own-photos link: /o/<code>
        if components.count >= 2 && components[0] == "o" {
            let code = components[1]
            guard let gc = PBLocal.shared.guestCode(code),
                  let folder = PBLocal.shared.folderBySlug(gc.slug) else {
                let html = renderWaitingHtml(title: "Your photos are on their way", message: "Wait a moment — this page refreshes automatically.", allHref: nil)
                sendResponse(sock, status: 200, type: "text/html; charset=utf-8", body: Data(html.utf8), headOnly: headOnly)
                return
            }
            let dir = PBLocal.shared.dirOf(folder: folder)
            let files = gc.files.compactMap { PBLocal.shared.findFile(in: dir, name: $0) }
            if files.isEmpty {
                let showAll = PBLocal.shared.guestView != "only"
                let html = renderWaitingHtml(title: "Your photos are on their way", message: "Wait a moment — this page refreshes automatically.", allHref: showAll ? "/e/\(folder.slug)/" : nil)
                sendResponse(sock, status: 200, type: "text/html; charset=utf-8", body: Data(html.utf8), headOnly: headOnly)
                return
            }
            let showAll = PBLocal.shared.guestView != "only"
            let html = renderGalleryHtml(folder: folder, files: files, showAllLink: showAll, headOnlyTitle: "Your Photos — \(PBLocal.shared.galleryTitle(folder: folder))")
            sendResponse(sock, status: 200, type: "text/html; charset=utf-8", body: Data(html.utf8), headOnly: headOnly)
            return
        }

        guard components.count >= 2, components[0] == "e" else {
            sendResponse(sock, status: 404, type: "text/plain", body: Data("Not Found".utf8), headOnly: headOnly)
            return
        }

        let slug = components[1]
        guard let folder = PBLocal.shared.folderBySlug(slug) else {
            sendResponse(sock, status: 404, type: "text/html; charset=utf-8", body: Data(renderErrorHtml(title: "Event Not Found", message: "Check the QR code or link.").utf8), headOnly: headOnly)
            return
        }

        let dir = PBLocal.shared.dirOf(folder: folder)

        // /e/<slug>/ or /e/<slug>
        if components.count == 2 {
            let files = PBLocal.shared.photosIn(dir: dir)
            let html = renderGalleryHtml(folder: folder, files: files, showAllLink: false, headOnlyTitle: nil)
            sendResponse(sock, status: 200, type: "text/html; charset=utf-8", body: Data(html.utf8), headOnly: headOnly)
            return
        }

        let action = components[2]

        // /e/<slug>/list.json
        if action == "list.json" {
            let files = PBLocal.shared.photosIn(dir: dir).map { $0.lastPathComponent }
            let json = try? JSONSerialization.data(withJSONObject: ["ok": true, "files": files], options: [])
            sendResponse(sock, status: 200, type: "application/json", body: json ?? Data(), headOnly: headOnly)
            return
        }

        guard components.count >= 4 else {
            sendResponse(sock, status: 404, type: "text/plain", body: Data("Not Found".utf8), headOnly: headOnly)
            return
        }

        let filename = components[3]

        // /e/<slug>/s/<prefix> -> Session landing page for all items sharing prefix
        if action == "s" {
            let files = PBLocal.shared.findSessionFiles(in: dir, prefix: filename)
            let showAll = PBLocal.shared.guestView != "only"
            let html = renderGalleryHtml(folder: folder, files: files, showAllLink: showAll, headOnlyTitle: "Your Session — \(PBLocal.shared.galleryTitle(folder: folder))")
            sendResponse(sock, status: 200, type: "text/html; charset=utf-8", body: Data(html.utf8), headOnly: headOnly)
            return
        }

        guard let fileUrl = PBLocal.shared.findFile(in: dir, name: filename) else {
            if action == "p" {
                let showAll = PBLocal.shared.guestView != "only"
                let html = renderWaitingHtml(title: "Your photo is on its way", message: "Wait a moment — this page refreshes automatically.", allHref: showAll ? "/e/\(slug)/" : nil)
                sendResponse(sock, status: 200, type: "text/html; charset=utf-8", body: Data(html.utf8), headOnly: headOnly)
                return
            }
            sendResponse(sock, status: 404, type: "text/plain", body: Data("File Not Found".utf8), headOnly: headOnly)
            return
        }

        // /e/<slug>/t/<filename> -> Thumbnail for images or direct stream for videos
        if action == "t" {
            let lower = filename.lowercased()
            let isImg = lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") || lower.hasSuffix(".png") || lower.hasSuffix(".webp")
            if isImg {
                let thumbJpg: Data? = autoreleasepool {
                    if let src = CGImageSourceCreateWithURL(fileUrl as CFURL, nil) {
                        let opts: [CFString: Any] = [
                            kCGImageSourceCreateThumbnailFromImageAlways: true,
                            kCGImageSourceCreateThumbnailWithTransform: true,
                            kCGImageSourceShouldCache: false,
                            kCGImageSourceShouldCacheImmediately: true,
                            kCGImageSourceThumbnailMaxPixelSize: 640
                        ]
                        if let cgImg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) {
                            let destData = NSMutableData()
                            if let dest = CGImageDestinationCreateWithData(destData as CFMutableData, "public.jpeg" as CFString, 1, nil) {
                                let saveOpts: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.78]
                                CGImageDestinationAddImage(dest, cgImg, saveOpts as CFDictionary)
                                if CGImageDestinationFinalize(dest) {
                                    return destData as Data
                                }
                            }
                        }
                    }
                    return nil
                }
                if let jpg = thumbJpg {
                    sendResponse(sock, status: 200, type: "image/jpeg", body: jpg, extraHeaders: ["Cache-Control: public, max-age=86400"], headOnly: headOnly)
                    return
                }
            }
            // A video gets a still JPEG for the grid. With none, say so: sending the whole video to an <img> would download it
            // for nothing (the grid then falls back to a <video> tile).
            let isVid = lower.hasSuffix(".mp4") || lower.hasSuffix(".m4v") || lower.hasSuffix(".mov")
            if isVid {
                if let jpg = videoThumbJpeg(fileUrl) {
                    sendResponse(sock, status: 200, type: "image/jpeg", body: jpg, extraHeaders: ["Cache-Control: public, max-age=600"], headOnly: headOnly)
                } else {
                    sendResponse(sock, status: 404, type: "text/plain", body: Data("No preview".utf8), headOnly: headOnly)
                }
                return
            }
            sendFileResponse(sock, fileUrl: fileUrl, filename: filename, query: "", rangeHeader: rangeHeader, headOnly: headOnly)
            return
        }

        // /e/<slug>/f/<filename> -> Direct raw image/video (supports HTTP 206 Range streaming)
        if action == "f" {
            sendFileResponse(sock, fileUrl: fileUrl, filename: filename, query: query, rangeHeader: rangeHeader, headOnly: headOnly)
            return
        }

        // /e/<slug>/p/<filename> -> Single item display page with Save button
        if action == "p" {
            let html = renderPhotoPageHtml(slug: slug, filename: filename, eventName: PBLocal.shared.galleryTitle(folder: folder))
            sendResponse(sock, status: 200, type: "text/html; charset=utf-8", body: Data(html.utf8), headOnly: headOnly)
            return
        }

        sendResponse(sock, status: 404, type: "text/plain", body: Data("Not Found".utf8), headOnly: headOnly)
    }

    // A still from the middle of a video (its start can be the same intro for every guest), longest side 360, kept in the event folder's .thumbs (made again if the video is newer).
    // A grid of <video> tiles makes an iPad download part of every big video: later tiles stay black and the tapped one loads slowly.
    private func videoThumbJpeg(_ fileUrl: URL) -> Data? {
        let fm = FileManager.default
        let tdir = fileUrl.deletingLastPathComponent().appendingPathComponent(".thumbs", isDirectory: true)
        let tf = tdir.appendingPathComponent(fileUrl.deletingPathExtension().lastPathComponent + ".jpg")
        let vidDate = (try? fm.attributesOfItem(atPath: fileUrl.path)[.modificationDate] as? Date) ?? nil
        if let tDate = (try? fm.attributesOfItem(atPath: tf.path)[.modificationDate] as? Date) ?? nil,
           vidDate == nil || tDate >= vidDate!, let cached = try? Data(contentsOf: tf), !cached.isEmpty {
            return cached
        }
        return autoreleasepool { () -> Data? in
            let asset = AVURLAsset(url: fileUrl)
            let gen = AVAssetImageGenerator(asset: asset)
            gen.appliesPreferredTrackTransform = true
            gen.maximumSize = CGSize(width: 360, height: 360)
            gen.requestedTimeToleranceBefore = CMTime(seconds: 1, preferredTimescale: 600)
            gen.requestedTimeToleranceAfter = CMTime(seconds: 1, preferredTimescale: 600)
            var cg: CGImage? = try? gen.copyCGImage(at: CMTimeMultiplyByFloat64(asset.duration, multiplier: 0.5), actualTime: nil)
            if cg == nil { cg = try? gen.copyCGImage(at: .zero, actualTime: nil) }
            guard let img = cg, let jpg = UIImage(cgImage: img).jpegData(compressionQuality: 0.72) else { return nil }
            try? fm.createDirectory(at: tdir, withIntermediateDirectories: true)
            try? jpg.write(to: tf, options: .atomic)
            return jpg
        }
    }

    private func esc(_ s: String) -> String {
        return s
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "'", with: "&#39;")
    }

    private func urlEsc(_ s: String) -> String {
        return s.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? s
    }

    private func parseByteRange(_ header: String?, total: Int) -> (start: Int, end: Int)? {
        guard total > 0, let h = header?.lowercased(), h.hasPrefix("bytes=") else { return nil }
        let spec = h.dropFirst(6).split(separator: ",", maxSplits: 1)[0].trimmingCharacters(in: .whitespaces)
        let parts = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return nil }
        let sStr = String(parts[0]), eStr = String(parts[1])
        if sStr.isEmpty {
            guard let suffix = Int(eStr), suffix > 0 else { return nil }
            let start = max(0, total - suffix)
            return (start, total - 1)
        }
        guard let start = Int(sStr), start >= 0, start < total else { return nil }
        let end = eStr.isEmpty ? (total - 1) : min(total - 1, Int(eStr) ?? (total - 1))
        guard end >= start else { return nil }
        return (start, end)
    }

    private func mimeTypeFor(path: String) -> String {
        let lower = path.lowercased()
        if lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") { return "image/jpeg" }
        if lower.hasSuffix(".png") { return "image/png" }
        if lower.hasSuffix(".webp") { return "image/webp" }
        if lower.hasSuffix(".gif") { return "image/gif" }
        if lower.hasSuffix(".mp4") || lower.hasSuffix(".m4v") { return "video/mp4" }
        if lower.hasSuffix(".mov") { return "video/quicktime" }
        if lower.hasSuffix(".webm") { return "video/webm" }
        return "application/octet-stream"
    }

    private func renderStationHtml(slug: String, title: String, pinned: Bool = false) -> String {
        if let url = Bundle.main.url(forResource: "station", withExtension: "html"),
           let tpl = try? String(contentsOf: url, encoding: .utf8) {
            return tpl
                .replacingOccurrences(of: "__SLUG__", with: esc(slug))
                .replacingOccurrences(of: "__TITLE__", with: esc(title))
                .replacingOccurrences(of: "__PINNED__", with: pinned ? "true" : "false")
        }
        return "<!doctype html><html><body style='font-family:sans-serif;background:#0F0E13;color:#fff;text-align:center;padding:40px'><h1>\(esc(title))</h1><p>Sharing Station ready.</p></body></html>"
    }

    private func sendFileResponse(_ sock: Int32, fileUrl: URL, filename: String, query: String, rangeHeader: String?, headOnly: Bool) {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: fileUrl.path),
              let sizeNum = attrs[.size] as? NSNumber else {
            sendResponse(sock, status: 500, type: "text/plain", body: Data("Read Error".utf8), headOnly: headOnly)
            return
        }
        let total = sizeNum.intValue
        let mime = mimeTypeFor(path: filename)
        var extra: [String] = ["Accept-Ranges: bytes"]
        if query.contains("dl=1") {
            let safeFile = filename.replacingOccurrences(of: "\"", with: "_")
            extra.append("Content-Disposition: attachment; filename=\"\(safeFile)\"")
        }

        var start = 0
        var end = max(0, total - 1)
        var status = 200
        if !query.contains("dl=1"), let rng = parseByteRange(rangeHeader, total: total) {
            start = rng.start
            end = rng.end
            status = 206
            extra.append("Content-Range: bytes \(start)-\(end)/\(total)")
        }
        let length = total > 0 ? (end - start + 1) : 0
        let reason = status == 206 ? "Partial Content" : "OK"
        let extraStr = extra.isEmpty ? "" : (extra.joined(separator: "\r\n") + "\r\n")
        let header = "HTTP/1.1 \(status) \(reason)\r\n" +
            "Content-Type: \(mime)\r\n" +
            "Content-Length: \(length)\r\n" +
            "Cache-Control: no-store\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            extraStr +
            "Connection: close\r\n\r\n"

        guard let headerData = header.data(using: .utf8), writeAll(sock, data: headerData) else { return }
        guard !headOnly, length > 0, let fh = try? FileHandle(forReadingFrom: fileUrl) else { return }
        defer { try? fh.close() }
        do {
            try fh.seek(toOffset: UInt64(start))
            var remaining = length
            while remaining > 0 {
                let chunkSize = min(65536, remaining)
                // Stop when a write fails. Before, a failed write was ignored and the loop went on to the next 64 KB,
                // waiting the full send timeout each time: a guest phone that left mid-video held this connection
                // (one of 32) for many minutes, and after a few guests the next phones could not open their QR.
                let sentBytes: Int = autoreleasepool {
                    let chunk = fh.readData(ofLength: chunkSize)
                    if chunk.isEmpty { return 0 }
                    return writeAll(sock, data: chunk) ? chunk.count : 0
                }
                if sentBytes <= 0 { break }
                remaining -= sentBytes
            }
        } catch {
            // Connection closed or seek failed
        }
    }

    private func renderGalleryHtml(folder: PBLocal.Folder, files: [URL], showAllLink: Bool, headOnlyTitle: String?) -> String {
        let title = PBLocal.shared.galleryTitle(folder: folder)
        var itemsHtml = ""

        for photo in files {
            let name = photo.lastPathComponent
            let encName = urlEsc(name)
            let lower = name.lowercased()
            // Other videos get a still from /t/, like photos.
            let isWebm = lower.hasSuffix(".webm")
            if isWebm {
                itemsHtml += """
                <div class="card">
                    <a href="/e/\(folder.slug)/p/\(encName)">
                        <video src="/e/\(folder.slug)/f/\(encName)#t=0.1" preload="metadata" muted playsinline></video>
                    </a>
                </div>
                """
            } else {
                itemsHtml += """
                <div class="card">
                    <a href="/e/\(folder.slug)/p/\(encName)">
                        <img src="/e/\(folder.slug)/t/\(encName)" loading="lazy" alt="Photo" />
                    </a>
                </div>
                """
            }
        }

        if itemsHtml.isEmpty {
            itemsHtml = "<p class='empty'>No photos taken yet for this event.</p>"
        }

        let allBtn = showAllLink ? "<p style='margin-top:10px'><a class='pill' href='/e/\(folder.slug)/'>See all event photos</a></p>" : ""
        let pageTitle = esc(headOnlyTitle ?? title)

        return """
        <!doctype html>
        <html lang="en">
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <title>\(pageTitle) — photobooth4u</title>
            <style>
                * { box-sizing: border-box; }
                body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #F5F1EA; color: #1C1A1E; }
                header { padding: 28px 16px 14px; text-align: center; }
                h1 { margin: 0 0 6px; font-size: 22px; font-weight: 800; }
                .sub { color: #6B666C; font-size: 13px; margin: 0; }
                .pill { display: inline-block; padding: 8px 16px; border-radius: 999px; background: #fff; border: 1px solid #E4DCCF; color: #1C1A1E; text-decoration: none; font-weight: 700; font-size: 13px; }
                .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; padding: 16px; max-width: 900px; margin: 0 auto; }
                .card { border-radius: 10px; overflow: hidden; background: #fff; box-shadow: 0 4px 14px rgba(0,0,0,0.06); }
                .card img, .card video { width: 100%; height: 180px; object-fit: cover; display: block; }
                .empty { grid-column: 1 / -1; text-align: center; color: #6B666C; padding: 40px; }
            </style>
        </head>
        <body>
            <header>
                <h1>\(esc(title))</h1>
                <p class="sub">photobooth4u Live Event Gallery</p>
                \(allBtn)
            </header>
            <div class="grid">
                \(itemsHtml)
            </div>
            <script src="/owner.js"></script>
        </body>
        </html>
        """
    }

    private func renderPhotoPageHtml(slug: String, filename: String, eventName: String) -> String {
        let encName = urlEsc(filename)
        let safeFile = esc(filename)
        let lower = filename.lowercased()
        let isVideo = lower.hasSuffix(".mp4") || lower.hasSuffix(".webm") || lower.hasSuffix(".mov") || lower.hasSuffix(".m4v")
        let isGif = lower.hasSuffix(".gif") || (isVideo && lower.range(of: "_gif[._]", options: .regularExpression) != nil)
        let mediaTag = isVideo ?
            "<video src='/e/\(slug)/f/\(encName)' controls autoplay muted playsinline loop></video>" :
            "<img src='/e/\(slug)/f/\(encName)' alt='Photo' />"
        let printBtn = (!isVideo && !isGif) ? "<button class=\"btn alt\" type=\"button\" onclick=\"window.print()\">Print photo</button>" : ""

        return """
        <!doctype html>
        <html lang="en">
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <title>\(esc(eventName)) — \(isGif ? "GIF" : isVideo ? "Video" : "Photo")</title>
            <style>
                * { box-sizing: border-box; }
                body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #F5F1EA; color: #1C1A1E; text-align: center; min-height: 100vh; display: flex; flex-direction: column; justify-content: center; padding: 20px; }
                .box { max-width: 500px; margin: 0 auto; width: 100%; }
                img, video { max-width: 100%; max-height: 72vh; border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,0.15); display: block; margin: 0 auto; }
                .actions { margin-top: 20px; display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
                .btn { display: inline-block; padding: 14px 24px; border-radius: 12px; text-decoration: none; font-weight: 700; font-size: 15px; background: #C93D27; color: #fff; border: 0; cursor: pointer; font-family: inherit; }
                .btn.alt { background: #fff; color: #1C1A1E; border: 1.5px solid #E4DCCF; }
                .tip { color: #6B666C; font-size: 13px; line-height: 1.5; margin: 14px auto 0; max-width: 420px; text-align: left; }
                .saved-note { display: none; background: #e8f6ee; border: 1px solid #b7e2c8; color: #1b5e36; border-radius: 10px; padding: 10px 12px; font-size: 13px; font-weight: 600; margin-top: 14px; }
                @media print { @page { margin: 0; } body { padding: 0; background: #fff; } .actions, .tip, .saved-note { display: none !important; } .box { max-width: none; } img { max-width: 100vw; max-height: 100vh; border-radius: 0; box-shadow: none; } }
            </style>
        </head>
        <body>
            <div class="box">
                \(mediaTag)
                <div class="actions">
                    <a class="btn" id="btnDl" href="/e/\(slug)/f/\(encName)?dl=1" download="\(safeFile)">\(isVideo ? "Save Video" : isGif ? "Save GIF" : "Save Photo")</a>
                    \(printBtn)
                    <a class="btn alt" href="/e/\(slug)/">All Photos</a>
                </div>
                <div class="saved-note" id="pbSavedNote">Saved! You can now switch back to your regular Wi-Fi or Mobile Data so the next guest can connect fast.</div>
                <p class="tip" id="pbIosHow" style="display:none"></p>
                <p class="tip"><b>Stuck loading?</b> Check you’re on the Booth Wi-Fi, turn <b>Mobile Data (4G/5G) OFF</b> for 5 seconds, then tap Reload. On Android, if Wi-Fi says “No internet”, tap <b>Stay connected</b>.</p>
            </div>
            <script>(function(){
                var isVid=\(isVideo ? "true" : "false"),isGif=\(isGif ? "true" : "false"),isIos=/iPad|iPhone|iPod/.test(navigator.userAgent)&&!window.MSStream;
                var dl=document.getElementById('btnDl'),sn=document.getElementById('pbSavedNote'),iosHow=document.getElementById('pbIosHow');
                if(isIos){
                    var saveItem=isVid?'Save Video':'Save Image',btnWord=isVid?'Save Video':(isGif?'Save GIF':'Save Photo');
                    if(iosHow){
                        iosHow.style.display='block';
                        iosHow.innerHTML='<b>How to save to iPhone Photos:</b><br>1. Tap <b>'+btnWord+'</b>, then tap <b>Download</b>.<br>2. Open <b>Downloads</b> (tap the blue <b>↓</b> arrow or <b>•••</b> → Downloads) and tap the file.<br>3. Tap Share → <b>'+saveItem+'</b>.';
                    }
                    if(sn){
                        sn.innerHTML='<b>Downloaded!</b> Next on iPhone: open <b>Downloads</b> (<b>↓</b> or <b>•••</b> → Downloads) → tap the file → Share → <b>'+saveItem+'</b>. Then you can switch back to your regular Wi-Fi or Mobile Data.';
                    }
                }
                if(dl&&sn)dl.addEventListener('click',function(){setTimeout(function(){sn.style.display='block'},900)});
                var im=document.querySelector('.box img');
                if(im){var base=im.getAttribute('src')||'',tries=0;im.addEventListener('error',function(){
                    if(tries<4){tries++;setTimeout(function(){im.src=base+(base.indexOf('?')<0?'?':'&')+'_r='+tries+'_'+Date.now()},900*tries);return;}
                    var b=document.createElement('div');b.className='tip';b.style.cssText='background:#fff4e6;border:1px solid #f0cfa0;border-radius:10px;padding:10px 12px;text-align:center';
                    b.innerHTML='<b>Photo couldn’t load over Wi-Fi.</b><br>Turn Mobile Data OFF briefly, stay on Booth Wi-Fi, then tap below.<br><button type="button" class="btn" style="margin-top:10px" onclick="location.reload()">Reload photo</button>';
                    im.parentNode.insertBefore(b,im.nextSibling);
                });}
            })();</script>
            <script src="/owner.js"></script>
        </body>
        </html>
        """
    }

    private func renderWaitingHtml(title: String, message: String, allHref: String?) -> String {
        let allBtn = allHref != nil ? "<p style=\"margin-top:14px\"><a style=\"display:inline-block;padding:12px 20px;border-radius:12px;background:#fff;border:1.5px solid #E4DCCF;color:#1C1A1E;text-decoration:none;font-weight:700\" href=\"\(allHref!)\">All Photos</a></p>" : ""
        return """
        <!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>\(esc(title))</title>
        <style>body{margin:0;font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#F5F1EA;color:#1C1A1E;text-align:center;padding:48px 20px}
        .sp{margin:24px auto;width:44px;height:44px;border:4px solid #E4DCCF;border-top-color:#C93D27;border-radius:50%;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}
        .tip{max-width:400px;margin:16px auto 0;color:#6B666C;font-size:13px;line-height:1.5}</style></head>
        <body><h2>\(esc(title))</h2><div class="sp"></div><p style="color:#6B666C">\(esc(message))</p>\(allBtn)
        <p class="tip"><b>Stays stuck?</b> Turn <b>Mobile Data (4G/5G) OFF</b> for 5 seconds and check you’re still on the Booth Wi-Fi (iPhone or Android).</p>
        <script>setTimeout(function(){location.reload()},3000)</script></body></html>
        """
    }

    private func renderErrorHtml(title: String, message: String) -> String {
        return """
        <!doctype html><html><body style="font-family:sans-serif;text-align:center;padding:50px;background:#F5F1EA;">
        <h2>\(esc(title))</h2><p style="color:#666;">\(esc(message))</p>
        </body></html>
        """
    }

    /// true when every byte went out; false when the phone closed, vanished or took nothing for the send timeout.
    @discardableResult
    private func writeAll(_ sock: Int32, data: Data) -> Bool {
        if data.isEmpty { return true }
        return data.withUnsafeBytes { rawBuf -> Bool in
            guard let base = rawBuf.baseAddress else { return false }
            var sent = 0
            while sent < data.count {
                let n = Darwin.write(sock, base.advanced(by: sent), data.count - sent)
                if n < 0 && errno == EINTR { continue }
                if n <= 0 { return false }
                sent += n
            }
            return true
        }
    }

    private func sendResponse(_ sock: Int32, status: Int, type: String, body: Data, extraHeaders: [String] = [], headOnly: Bool = false) {
        let reason: String
        switch status {
        case 200: reason = "OK"
        case 206: reason = "Partial Content"
        case 404: reason = "Not Found"
        case 405: reason = "Method Not Allowed"
        case 413: reason = "Too Large"
        default: reason = "Error"
        }
        let extra = extraHeaders.isEmpty ? "" : (extraHeaders.joined(separator: "\r\n") + "\r\n")
        let header = "HTTP/1.1 \(status) \(reason)\r\n" +
            "Content-Type: \(type)\r\n" +
            "Content-Length: \(body.count)\r\n" +
            "Cache-Control: no-store\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            extra +
            "Connection: close\r\n\r\n"

        guard let headerData = header.data(using: .utf8), writeAll(sock, data: headerData) else { return }
        if !headOnly && !body.isEmpty {
            writeAll(sock, data: body)
        }
    }
}
