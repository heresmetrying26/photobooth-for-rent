import Foundation
import Network
import Darwin

/**
 * WirelessCameraHelper — Cable-free camera engine for Roving Photoman (iOS / iPadOS).
 *
 * Runs alongside IccCameraHelper (USB) so photographers can shoot 100% wirelessly with ANY
 * Wi-Fi-enabled camera from our compatibility list:
 *   1. PTP/IP (ISO 15740, TCP :15740):
 *        - Canon EOS M (M50, M50 II, M200), EOS R (R50, R100, R10, R8, R7, R6/II/III, R5/II, RP),
 *          EOS DSLR (200D/II, 750D-850D, 70D/77D/80D/90D, 6D/II, 5D IV)
 *        - Nikon Z (Z5/II, Z6/II/III, Z7/II, Z8, Z9, Z30, Z50/II, Zf, Zfc) & Wi-Fi DSLRs
 *        - Sony Alpha Wi-Fi PC Remote (A7 IV/V, A7C II, A7CR, A7R V, A6700, ZV-E10 II, ZV-E1, FX3/30, A9/A1)
 *        - Fujifilm X & GFX Wi-Fi (X-T3/T4/T5, X-S10/S20, X-H2/H2S, X-M5, GFX) & generic PTP/IP
 *   2. Canon CCAPI (HTTP/JSON :8080): Canon R-series / M50 II / M200 / 90D / 200D II / RP
 *   3. Sony Camera Remote HTTP API (JSON-RPC :8080 / :10000): A6000-A6600, A7 III, ZV-E10, RX0 II
 *   4. GoPro Wi-Fi HTTP API (10.5.5.9:8080)
 *   5. Embedded Passive FTP Auto-Receive Server (TCP :2121):
 *        Instant physical-shutter auto-push from Canon R, Sony Alpha, Nikon Z, and Fujifilm cameras
 */
final class WirelessCameraHelper {

    static let ptpIpPort = 15740
    static let ccapiPort = 8080
    static let ftpDefaultPort = 2121
    static let maxJpegBytes = 45 * 1024 * 1024

    enum ProtocolKind: Int {
        case ptpIp = 0
        case ccapi = 1
        case sonyHttp = 2
        case gopro = 3
        case ftp = 4
    }

    struct DiscoveredCamera {
        let ip: String
        let port: Int
        let proto: ProtocolKind
        let name: String
        let brand: String
        let endpointUrl: String

        var id: String { "\(proto.rawValue):\(ip):\(port)" }

        func label() -> String {
            switch proto {
            case .ptpIp: return "\(name) (\(ip) · PTP/IP Wi-Fi)"
            case .ccapi: return "\(name) (\(ip) · Canon CCAPI)"
            case .sonyHttp: return "\(name) (\(ip) · Sony Wi-Fi)"
            case .gopro: return "\(name) (\(ip) · GoPro Wi-Fi)"
            case .ftp: return "FTP Auto-Receive (\(ip):\(port))"
            }
        }
    }

    // MARK: - State

    private let lock = NSLock()
    private let scanQueue = DispatchQueue(label: "com.photobooth4u.wcam.scan", qos: .userInitiated, attributes: .concurrent)

    private var activeCam: DiscoveredCamera?
    private var ptpSession: PtpIpSession?
    private var ccapiSession: CcapiSession?
    private var sonySession: SonyHttpSession?
    private var goproSession: GoProSession?
    private var saveToCard = true
    private var lastError = ""

    // Photos announced over PTP/IP that are not here yet. Kept here so they outlive a dropped connection.
    private let ptpPhotos = RovePhotoQueue<UInt32>()
    private var ptpIp = ""
    private var ptpListBroke = false                // this camera hung up while listing its card: don't ask again
    // The camera dropped off the Wi-Fi by itself (not by the Disconnect button): connect again when it is back.
    private var droppedCam: DiscoveredCamera?
    private var nextReconnectAt: TimeInterval = 0
    private var reconnectTries = 0
    private var reconnecting = false
    private let connectLock = NSLock()              // one connection attempt at a time

    private var discoveredMap: [String: DiscoveredCamera] = [:]
    private var scanning = false

    // Embedded Passive FTP server
    private var ftpServer: EmbeddedFtpServer?
    private let ftpLock = NSLock()
    private var ftpPhotos: [Data] = []
    private(set) var ftpEnabled = false
    var ftpPort: Int = WirelessCameraHelper.ftpDefaultPort
    var ftpUser: String = "photo"
    var ftpPass: String = "1234"
    private(set) var ftpReceivedCount = 0

    // MARK: - Public Status API

    func isConnected() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return (ptpSession?.isAlive() == true) ||
            (ccapiSession?.isAlive() == true) ||
            (sonySession?.isAlive() == true) ||
            (goproSession?.isAlive() == true)
    }

    func isAnySourceActive() -> Bool {
        return isConnected() || ftpEnabled
    }

    func activeCamera() -> DiscoveredCamera? {
        lock.lock(); defer { lock.unlock() }
        let alive = (ptpSession?.isAlive() == true) ||
            (ccapiSession?.isAlive() == true) ||
            (sonySession?.isAlive() == true) ||
            (goproSession?.isAlive() == true)
        return alive ? activeCam : nil
    }

    func cameraName() -> String {
        if let c = activeCamera() { return c.name }
        if ftpEnabled { return "Wireless FTP Receiver (:\(ftpPort))" }
        return "No Wireless Camera"
    }

    func protocolLabel() -> String {
        if let c = activeCamera() {
            switch c.proto {
            case .ptpIp: return "Wi-Fi PTP/IP"
            case .ccapi: return "Canon CCAPI"
            case .sonyHttp: return "Sony Wi-Fi"
            case .gopro: return "GoPro Wi-Fi"
            case .ftp: return "Wi-Fi FTP"
            }
        }
        if ftpEnabled { return "Wi-Fi FTP :\(ftpPort)" }
        return "Wi-Fi"
    }

    func lastStatusError() -> String {
        lock.lock(); defer { lock.unlock() }
        return lastError
    }

    func isScanning() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return scanning
    }

    func setSaveToCard(_ on: Bool) {
        lock.lock()
        saveToCard = on
        let s = ptpSession
        lock.unlock()
        s?.setSaveToCard(on)
    }

    func getDiscoveredCameras() -> [DiscoveredCamera] {
        lock.lock(); defer { lock.unlock() }
        return discoveredMap.values.sorted {
            if $0.proto.rawValue != $1.proto.rawValue { return $0.proto.rawValue < $1.proto.rawValue }
            if $0.name.lowercased() != $1.name.lowercased() { return $0.name.lowercased() < $1.name.lowercased() }
            return $0.ip < $1.ip
        }
    }

    // MARK: - Local Wi-Fi IP Helper

    static func localWifiIp() -> String {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return "" }
        defer { freeifaddrs(ifaddr) }
        var fallback = ""
        var ptr: UnsafeMutablePointer<ifaddrs>? = first
        while let p = ptr {
            defer { ptr = p.pointee.ifa_next }
            let flags = Int32(p.pointee.ifa_flags)
            if (flags & (IFF_UP | IFF_RUNNING)) != (IFF_UP | IFF_RUNNING) { continue }
            if (flags & IFF_LOOPBACK) != 0 { continue }
            guard let sa = p.pointee.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) else { continue }
            let name = String(cString: p.pointee.ifa_name)
            var buf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            var sin = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee }
            if inet_ntop(AF_INET, &sin.sin_addr, &buf, socklen_t(INET_ADDRSTRLEN)) != nil {
                let ip = String(cString: buf)
                if ip.hasPrefix("169.254.") || ip == "127.0.0.1" { continue }
                if name == "en0" { return ip }
                if name.hasPrefix("en") || name.hasPrefix("bridge") {
                    if fallback.isEmpty { fallback = ip }
                }
            }
        }
        return fallback
    }

    func localWifiIp() -> String { Self.localWifiIp() }

    // MARK: - Auto-Discovery (Bonjour + SSDP + Known Camera APs + Subnet Sweep)

    func scanAsync(
        onUpdate: (([DiscoveredCamera]) -> Void)? = nil,
        onDone: (([DiscoveredCamera]) -> Void)? = nil
    ) {
        lock.lock()
        if scanning {
            let cur = Array(discoveredMap.values)
            lock.unlock()
            onUpdate?(cur)
            return
        }
        scanning = true
        discoveredMap.removeAll()
        lock.unlock()

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let grp = DispatchGroup()

            func record(_ cam: DiscoveredCamera) {
                self.lock.lock()
                self.discoveredMap[cam.id] = cam
                self.lock.unlock()
                onUpdate?(self.getDiscoveredCameras())
            }

            // 1. Bonjour (_ptp._tcp, _canon-chmp._tcp)
            grp.enter()
            self.scanQueue.async {
                let found = IppNet.discoverBonjourPrinters(serviceTypes: ["_ptp._tcp", "_canon-chmp._tcp"], wait: 2.0)
                for b in found {
                    let port = b.port > 0 ? b.port : Self.ptpIpPort
                    record(DiscoveredCamera(
                        ip: b.ip,
                        port: port,
                        proto: .ptpIp,
                        name: b.name.isEmpty ? "Wi-Fi Camera" : b.name,
                        brand: Self.detectBrand(b.name),
                        endpointUrl: ""
                    ))
                }
                grp.leave()
            }

            // 2. SSDP M-SEARCH (Canon, Sony, Nikon, Fujifilm)
            grp.enter()
            self.scanQueue.async {
                self.probeSsdp { cam in record(cam) }
                grp.leave()
            }

            // 3. Known Camera Wi-Fi AP gateways & current Wi-Fi gateway
            var priorityIps = ["192.168.1.2", "192.168.1.1", "192.168.0.1", "192.168.122.1", "10.5.5.9"]
            let myIp = self.localWifiIp()
            if !myIp.isEmpty {
                let parts = myIp.split(separator: ".")
                if parts.count == 4 {
                    let prefix = "\(parts[0]).\(parts[1]).\(parts[2])"
                    for host in ["\(prefix).1", "\(prefix).2"] where !priorityIps.contains(host) {
                        priorityIps.insert(host, at: 0)
                    }
                }
            }
            for ip in priorityIps where ip != myIp {
                grp.enter()
                self.scanQueue.async {
                    for cam in self.probeIp(ip, timeoutSec: 0.9) { record(cam) }
                    grp.leave()
                }
            }

            // 4. Fast /24 subnet sweep (limited concurrency)
            if !myIp.isEmpty {
                let parts = myIp.split(separator: ".")
                if parts.count == 4 {
                    let prefix = "\(parts[0]).\(parts[1]).\(parts[2])"
                    let sem = DispatchSemaphore(value: 28)
                    for h in 1...254 {
                        let ip = "\(prefix).\(h)"
                        if ip == myIp || priorityIps.contains(ip) { continue }
                        grp.enter()
                        self.scanQueue.async {
                            sem.wait()
                            defer { sem.signal(); grp.leave() }
                            if Self.tcpProbe(ip: ip, port: Self.ptpIpPort, timeoutSec: 0.35) {
                                record(DiscoveredCamera(ip: ip, port: Self.ptpIpPort, proto: .ptpIp, name: "Wi-Fi Camera (\(ip))", brand: "", endpointUrl: ""))
                            } else if Self.tcpProbe(ip: ip, port: Self.ccapiPort, timeoutSec: 0.35) {
                                for cam in self.probeHttpCamera(ip: ip, timeoutSec: 1.0) { record(cam) }
                            }
                        }
                    }
                }
            }

            _ = grp.wait(timeout: .now() + 6.5)
            self.lock.lock()
            self.scanning = false
            self.lock.unlock()
            onDone?(self.getDiscoveredCameras())
        }
    }

    func probeIp(_ ip: String, timeoutSec: TimeInterval = 1.2) -> [DiscoveredCamera] {
        var hits: [DiscoveredCamera] = []
        if ip == "10.5.5.9" {
            let (code, body) = Self.httpGetText("http://10.5.5.9:8080/gopro/camera/state", timeout: timeoutSec)
            if code == 200 && body.contains("status") {
                hits.append(DiscoveredCamera(ip: ip, port: 8080, proto: .gopro, name: "GoPro Wi-Fi", brand: "GoPro", endpointUrl: "http://10.5.5.9:8080"))
                return hits
            }
        }
        if Self.tcpProbe(ip: ip, port: Self.ptpIpPort, timeoutSec: timeoutSec) {
            hits.append(DiscoveredCamera(ip: ip, port: Self.ptpIpPort, proto: .ptpIp, name: "Wi-Fi Camera (\(ip))", brand: "", endpointUrl: ""))
        }
        if Self.tcpProbe(ip: ip, port: Self.ccapiPort, timeoutSec: timeoutSec) {
            hits.append(contentsOf: probeHttpCamera(ip: ip, timeoutSec: max(1.0, timeoutSec)))
        }
        if Self.tcpProbe(ip: ip, port: 10000, timeoutSec: min(timeoutSec, 0.7)) {
            let ep = "http://\(ip):10000/sony/camera"
            if probeSonyJsonRpc(endpoint: ep, timeout: 1.2) {
                hits.append(DiscoveredCamera(ip: ip, port: 10000, proto: .sonyHttp, name: "Sony Camera (\(ip))", brand: "Sony", endpointUrl: ep))
            }
        }
        return hits
    }

    private func probeHttpCamera(ip: String, timeoutSec: TimeInterval) -> [DiscoveredCamera] {
        var out: [DiscoveredCamera] = []
        let (cCode, cBody) = Self.httpGetText("http://\(ip):8080/ccapi/ver100/deviceinformation", timeout: timeoutSec)
        if cCode == 200 && cBody.contains("productname") {
            let name = Self.jsonString(cBody, key: "productname") ?? "Canon CCAPI (\(ip))"
            out.append(DiscoveredCamera(ip: ip, port: 8080, proto: .ccapi, name: name, brand: "Canon", endpointUrl: "http://\(ip):8080"))
            return out
        }
        let (rCode, rBody) = Self.httpGetText("http://\(ip):8080/ccapi", timeout: timeoutSec)
        if rCode == 200 && rBody.contains("ver100") {
            out.append(DiscoveredCamera(ip: ip, port: 8080, proto: .ccapi, name: "Canon CCAPI (\(ip))", brand: "Canon", endpointUrl: "http://\(ip):8080"))
            return out
        }
        let sonyEp = "http://\(ip):8080/sony/camera"
        if probeSonyJsonRpc(endpoint: sonyEp, timeout: timeoutSec) {
            out.append(DiscoveredCamera(ip: ip, port: 8080, proto: .sonyHttp, name: "Sony Camera (\(ip))", brand: "Sony", endpointUrl: sonyEp))
        }
        return out
    }

    private func probeSonyJsonRpc(endpoint: String, timeout: TimeInterval) -> Bool {
        let payload = #"{"method":"getVersions","params":[],"id":1,"version":"1.0"}"#
        let (code, body) = Self.httpPostJson(endpoint, body: payload, timeout: timeout)
        return code == 200 && body.contains("result")
    }

    private func probeSsdp(onFound: (DiscoveredCamera) -> Void) {
        let sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard sock >= 0 else { return }
        defer { close(sock) }
        var reuse: Int32 = 1
        setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
        var tv = timeval(tv_sec: 1, tv_usec: 600_000)
        setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        var dst = sockaddr_in()
        dst.sin_family = sa_family_t(AF_INET)
        dst.sin_port = UInt16(1900).bigEndian
        dst.sin_addr.s_addr = inet_addr("239.255.255.250")

        let targets = [
            "urn:schemas-sony-com:service:ScalarWebAPI:1",
            "urn:schemas-canon-com:service:ICPO-SmartPhoneEOSSystemService:1",
            "ssdp:all"
        ]
        for st in targets {
            let msg = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 1\r\nST: \(st)\r\n\r\n"
            let data = Array(msg.utf8)
            _ = withUnsafePointer(to: &dst) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    sendto(sock, data, data.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
        }

        var seenLoc = Set<String>()
        var buf = [UInt8](repeating: 0, count: 4096)
        let deadline = Date().addingTimeInterval(2.0)
        while Date() < deadline {
            var from = sockaddr_in()
            var fromLen = socklen_t(MemoryLayout<sockaddr_in>.size)
            let n = withUnsafeMutablePointer(to: &from) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    recvfrom(sock, &buf, buf.count, 0, $0, &fromLen)
                }
            }
            if n <= 0 { break }
            let resp = String(decoding: buf[0..<n], as: UTF8.self)
            var ipBuf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            var sinAddr = from.sin_addr
            guard inet_ntop(AF_INET, &sinAddr, &ipBuf, socklen_t(INET_ADDRSTRLEN)) != nil else { continue }
            let ip = String(cString: ipBuf)
            let low = resp.lowercased()
            let loc = Self.firstHeaderValue(resp, name: "location")
            if !loc.isEmpty && !seenLoc.insert(loc).inserted { continue }

            if low.contains("scalarwebapi") || low.contains("sony") {
                if !loc.isEmpty {
                    let (dc, xml) = Self.httpGetText(loc, timeout: 1.5)
                    if dc == 200 && !xml.isEmpty {
                        let friendly = Self.xmlTag(xml, "friendlyName") ?? "Sony Camera"
                        if let act = Self.xmlTag(xml, "av:X_ScalarWebAPI_ActionList_URL") ?? Self.xmlTag(xml, "X_ScalarWebAPI_ActionList_URL") {
                            let ep = act.hasSuffix("/") ? "\(act)camera" : "\(act)/camera"
                            let port = URL(string: ep)?.port ?? 8080
                            onFound(DiscoveredCamera(ip: ip, port: port, proto: .sonyHttp, name: friendly, brand: "Sony", endpointUrl: ep))
                            continue
                        }
                    }
                }
                if Self.tcpProbe(ip: ip, port: Self.ptpIpPort, timeoutSec: 0.7) {
                    onFound(DiscoveredCamera(ip: ip, port: Self.ptpIpPort, proto: .ptpIp, name: "Sony Alpha (\(ip))", brand: "Sony", endpointUrl: ""))
                }
            } else if low.contains("canon") || low.contains("nikon") || low.contains("fujifilm") || low.contains("camera") {
                var nm = "Wi-Fi Camera (\(ip))"
                if !loc.isEmpty {
                    let (dc, xml) = Self.httpGetText(loc, timeout: 1.5)
                    if dc == 200, let fn = Self.xmlTag(xml, "friendlyName"), !fn.isEmpty { nm = fn }
                }
                let brand = Self.detectBrand(nm + " " + resp)
                if Self.tcpProbe(ip: ip, port: Self.ptpIpPort, timeoutSec: 0.8) {
                    onFound(DiscoveredCamera(ip: ip, port: Self.ptpIpPort, proto: .ptpIp, name: nm, brand: brand, endpointUrl: ""))
                } else {
                    for cam in probeHttpCamera(ip: ip, timeoutSec: 1.2) { onFound(cam) }
                }
            }
        }
    }

    // MARK: - Connect / Disconnect

    func connectByIp(_ ipRaw: String) -> (Bool, String) {
        let ip = ipRaw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ip.isEmpty else { return (false, "Enter the camera's Wi-Fi IP address.") }
        let found = probeIp(ip, timeoutSec: 1.8)
        if let first = found.first {
            return connect(first)
        }
        return connect(DiscoveredCamera(ip: ip, port: Self.ptpIpPort, proto: .ptpIp, name: "Wi-Fi Camera (\(ip))", brand: "", endpointUrl: ""))
    }

    func connect(_ cam: DiscoveredCamera) -> (Bool, String) {
        connectLock.lock(); defer { connectLock.unlock() }
        lock.lock()
        droppedCam = nil
        if cam.ip != ptpIp {                        // another camera
            ptpIp = cam.ip
            ptpListBroke = false
            ptpPhotos.forget()
        }
        lock.unlock()
        return openCamera(cam)
    }

    /// Called again and again by the roving worker: brings a camera back that dropped off the Wi-Fi. Never waits for it.
    func reconnectIfDropped() {
        let now = ProcessInfo.processInfo.systemUptime
        lock.lock()
        if droppedCam == nil, let p = ptpSession, !p.isAlive(), let cam = activeCam {
            disconnectLocked()
            ptpPhotos.connectionLost()
            droppedCam = cam
            reconnectTries = 0
            nextReconnectAt = now + 1.5
        }
        guard let cam = droppedCam, !reconnecting, now >= nextReconnectAt else { lock.unlock(); return }
        reconnecting = true
        lock.unlock()
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            // A quick knock first: a camera that is still off is not worth a long wait.
            if Self.tcpProbe(ip: cam.ip, port: cam.port > 0 ? cam.port : Self.ptpIpPort, timeoutSec: 1.2) {
                self.connectLock.lock()
                self.lock.lock()
                let wanted = self.droppedCam?.id == cam.id
                self.lock.unlock()
                if wanted {
                    let ok = self.openCamera(cam).0
                    self.lock.lock()
                    if self.droppedCam == nil { self.disconnectLocked() }       // Disconnect was tapped meanwhile
                    else if ok { self.droppedCam = nil }
                    self.lock.unlock()
                }
                self.connectLock.unlock()
            }
            self.lock.lock()
            self.reconnectTries += 1
            self.nextReconnectAt = ProcessInfo.processInfo.systemUptime + min(15.0, 2.0 + Double(self.reconnectTries))
            self.reconnecting = false
            self.lock.unlock()
        }
    }

    /// Something the photographer should know about missing photos; "" when all is well.
    func notice() -> String {
        let n = ptpPhotos.notice()
        if !n.isEmpty { return n }
        lock.lock()
        let c = ccapiSession, s = sonySession, g = goproSession
        lock.unlock()
        return c?.photos.notice() ?? s?.photos.notice() ?? g?.photos.notice() ?? ""
    }

    private func openCamera(_ cam: DiscoveredCamera) -> (Bool, String) {
        lock.lock()
        disconnectLocked()
        let listCard = !ptpListBroke
        let keepCard = saveToCard
        lock.unlock()

        do {
            switch cam.proto {
            case .ptpIp:
                var s = PtpIpSession(ip: cam.ip, port: cam.port, saveToCard: keepCard, photos: ptpPhotos, listCard: listCard)
                do { try s.open() } catch {
                    let broke = s.listBroke
                    s.close()
                    guard broke else { throw error }
                    lock.lock(); ptpListBroke = true; lock.unlock()             // connect without the list then
                    s = PtpIpSession(ip: cam.ip, port: cam.port, saveToCard: keepCard, photos: ptpPhotos, listCard: false)
                    do { try s.open() } catch { s.close(); throw error }
                }
                let resolved = DiscoveredCamera(
                    ip: cam.ip,
                    port: cam.port,
                    proto: .ptpIp,
                    name: s.displayName.isEmpty ? cam.name : s.displayName,
                    brand: s.brandName.isEmpty ? cam.brand : s.brandName,
                    endpointUrl: ""
                )
                lock.lock()
                ptpSession = s
                activeCam = resolved
                lastError = ""
                lock.unlock()
                return (true, "Connected to \(resolved.name) via PTP/IP Wi-Fi")

            case .ccapi:
                let base = cam.endpointUrl.isEmpty ? "http://\(cam.ip):\(cam.port)" : cam.endpointUrl
                let s = CcapiSession(baseUrl: base)
                try s.open()
                let resolved = DiscoveredCamera(
                    ip: cam.ip,
                    port: cam.port,
                    proto: .ccapi,
                    name: s.displayName.isEmpty ? cam.name : s.displayName,
                    brand: "Canon",
                    endpointUrl: base
                )
                lock.lock()
                ccapiSession = s
                activeCam = resolved
                lastError = ""
                lock.unlock()
                return (true, "Connected to \(resolved.name) via Canon CCAPI")

            case .sonyHttp:
                let ep = cam.endpointUrl.isEmpty ? "http://\(cam.ip):\(cam.port)/sony/camera" : cam.endpointUrl
                let s = SonyHttpSession(endpointUrl: ep)
                try s.open()
                let resolved = DiscoveredCamera(
                    ip: cam.ip,
                    port: cam.port,
                    proto: .sonyHttp,
                    name: s.displayName.isEmpty ? cam.name : s.displayName,
                    brand: "Sony",
                    endpointUrl: ep
                )
                lock.lock()
                sonySession = s
                activeCam = resolved
                lastError = ""
                lock.unlock()
                return (true, "Connected to \(resolved.name) via Sony Wi-Fi")

            case .gopro:
                let s = GoProSession(ip: cam.ip)
                try s.open()
                let resolved = DiscoveredCamera(ip: cam.ip, port: 8080, proto: .gopro, name: "GoPro Wi-Fi", brand: "GoPro", endpointUrl: "http://\(cam.ip):8080")
                lock.lock()
                goproSession = s
                activeCam = resolved
                lastError = ""
                lock.unlock()
                return (true, "Connected to GoPro over Wi-Fi")

            case .ftp:
                return startFtpServer(port: ftpPort, user: ftpUser, pass: ftpPass)
            }
        } catch {
            let msg = error.localizedDescription
            lock.lock()
            lastError = msg
            disconnectLocked()
            lock.unlock()
            return (false, msg)
        }
    }

    func disconnect() {
        lock.lock()
        droppedCam = nil
        disconnectLocked()
        lock.unlock()
    }

    private func disconnectLocked() {
        ptpSession?.close()
        ccapiSession?.close()
        sonySession?.close()
        goproSession?.close()
        ptpSession = nil
        ccapiSession = nil
        sonySession = nil
        goproSession = nil
        activeCam = nil
    }

    func shutdown() {
        disconnect()
        stopFtpServer()
    }

    // MARK: - Unified Capture / Live View / Poll API

    func cameraBattery() -> Int {
        lock.lock()
        let p = ptpSession
        let c = ccapiSession
        let g = goproSession
        lock.unlock()
        if let p = p { return p.battery() }
        if let c = c { return c.battery() }
        if let g = g { return g.battery() }
        return -1
    }

    func setLiveView(_ on: Bool) {
        lock.lock()
        let p = ptpSession
        let c = ccapiSession
        let s = sonySession
        lock.unlock()
        p?.setLiveView(on)
        c?.setLiveView(on)
        s?.setLiveView(on)
    }

    func fetchLiveFrame() -> Data? {
        lock.lock()
        let p = ptpSession
        let c = ccapiSession
        let s = sonySession
        lock.unlock()
        if let p = p { return p.fetchLiveFrame() }
        if let c = c { return c.fetchLiveFrame() }
        if let s = s { return s.fetchLiveFrame() }
        return nil
    }

    func triggerCapture() -> Data? {
        lock.lock()
        let p = ptpSession
        let c = ccapiSession
        let s = sonySession
        let g = goproSession
        lock.unlock()
        do {
            if let p = p { return try p.triggerCapture() }
            if let c = c { return try c.triggerCapture() }
            if let s = s { return try s.triggerCapture() }
            if let g = g { return try g.triggerCapture() }
        } catch {
            lock.lock()
            lastError = error.localizedDescription
            lock.unlock()
        }
        return nil
    }

    func pollNewPhotos() -> [Data] {
        var out: [Data] = []
        ftpLock.lock()
        if !ftpPhotos.isEmpty { out.append(ftpPhotos.removeFirst()) }           // one at a time, so a burst never fills the memory
        ftpLock.unlock()

        lock.lock()
        let p = ptpSession
        let c = ccapiSession
        let s = sonySession
        let g = goproSession
        lock.unlock()

        if let p = p { out.append(contentsOf: p.pollNewPhotos()) }
        else if let c = c { out.append(contentsOf: c.pollNewPhotos()) }
        else if let s = s { out.append(contentsOf: s.pollNewPhotos()) }
        else if let g = g { out.append(contentsOf: g.pollNewPhotos()) }
        return out
    }

    // MARK: - Embedded Passive FTP Auto-Receive Server

    @discardableResult
    func startFtpServer(port: Int = WirelessCameraHelper.ftpDefaultPort, user: String = "photo", pass: String = "1234") -> (Bool, String) {
        stopFtpServer()
        let p = max(1024, min(65535, port))
        ftpPort = p
        ftpUser = user.isEmpty ? "photo" : user
        ftpPass = pass
        let srv = EmbeddedFtpServer(port: UInt16(p), user: ftpUser, pass: ftpPass) { [weak self] data in
            guard let self = self, Self.isValidJpeg(data) else { return }
            self.ftpLock.lock()
            self.ftpReceivedCount += 1
            self.ftpPhotos.append(data)
            self.ftpLock.unlock()
        }
        do {
            try srv.start()
            ftpServer = srv
            ftpEnabled = true
            let ip = localWifiIp()
            return (true, "FTP ready at \(ip.isEmpty ? "phone Wi-Fi IP" : ip):\(srv.boundPort) (user: \(ftpUser))")
        } catch {
            ftpEnabled = false
            return (false, "Could not start FTP server: \(error.localizedDescription)")
        }
    }

    func stopFtpServer() {
        ftpEnabled = false
        ftpServer?.stop()
        ftpServer = nil
    }

    // MARK: - Low-level Socket & HTTP Helpers (Cellular Prohibited for Offline Camera Wi-Fi)

    fileprivate static func isValidJpeg(_ data: Data) -> Bool {
        return data.count > 1024 && data.count <= maxJpegBytes && data[0] == 0xFF && data[1] == 0xD8
    }

    fileprivate static func detectBrand(_ text: String) -> String {
        let s = text.lowercased()
        if s.contains("canon") || s.contains("eos") { return "Canon" }
        if s.contains("nikon") { return "Nikon" }
        if s.contains("sony") || s.contains("ilce") || s.contains("zv-") { return "Sony" }
        if s.contains("fuji") || s.contains("x-t") || s.contains("x-s") || s.contains("x-h") || s.contains("gfx") { return "Fujifilm" }
        if s.contains("gopro") { return "GoPro" }
        if s.contains("panasonic") || s.contains("lumix") { return "Panasonic" }
        if s.contains("olympus") || s.contains("om-") { return "OM System" }
        return ""
    }

    fileprivate static func connectTcp(ip: String, port: Int, connectTimeout: TimeInterval, ioTimeout: TimeInterval) throws -> Int32 {
        let s = socket(AF_INET, SOCK_STREAM, 0)
        guard s >= 0 else {
            throw NSError(domain: "WirelessCam", code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "Socket error"])
        }
        var one: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(s, IPPROTO_TCP, TCP_NODELAY, &one, socklen_t(MemoryLayout<Int32>.size))

        // Non-blocking connect with poll() timeout so dead IPs return immediately
        let flags = fcntl(s, F_GETFL, 0)
        _ = fcntl(s, F_SETFL, flags | O_NONBLOCK)

        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = UInt16(port).bigEndian
        guard inet_pton(AF_INET, ip, &addr.sin_addr) == 1 else {
            close(s)
            throw NSError(domain: "WirelessCam", code: -1, userInfo: [NSLocalizedDescriptionKey: "Invalid IP \(ip)"])
        }

        let res = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.connect(s, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        if res < 0 && errno != EINPROGRESS {
            let e = errno
            close(s)
            throw NSError(domain: "WirelessCam", code: Int(e), userInfo: [NSLocalizedDescriptionKey: "Cannot connect to \(ip):\(port)"])
        }
        if res != 0 {
            var pfd = pollfd(fd: s, events: Int16(POLLOUT), revents: 0)
            let waitMs = Int32(max(100, Int(connectTimeout * 1000)))
            let pr = Darwin.poll(&pfd, 1, waitMs)
            if pr <= 0 {
                close(s)
                throw NSError(domain: "WirelessCam", code: Int(ETIMEDOUT), userInfo: [NSLocalizedDescriptionKey: "Timed out connecting to \(ip):\(port)"])
            }
            var soErr: Int32 = 0
            var soLen = socklen_t(MemoryLayout<Int32>.size)
            getsockopt(s, SOL_SOCKET, SO_ERROR, &soErr, &soLen)
            if soErr != 0 {
                close(s)
                throw NSError(domain: "WirelessCam", code: Int(soErr), userInfo: [NSLocalizedDescriptionKey: "Connection refused by \(ip):\(port)"])
            }
        }

        // Switch back to blocking with read/write timeouts
        _ = fcntl(s, F_SETFL, flags & ~O_NONBLOCK)
        let sec = Int(ioTimeout)
        let usec = Int32((ioTimeout - Double(sec)) * 1_000_000)
        var tv = timeval(tv_sec: sec, tv_usec: usec)
        setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        return s
    }

    fileprivate static func setReadTimeout(_ sock: Int32, seconds: Int) {
        guard sock >= 0 else { return }
        var tv = timeval()
        tv.tv_sec = numericCast(seconds)
        setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
    }

    /// The next photo of an HTTP camera. One that does not come through stays on the list and is asked for again.
    fileprivate static func nextHttpPhoto(_ photos: RovePhotoQueue<String>, url: (String) -> String) -> [Data] {
        while let item = photos.next() {
            let (code, data) = httpGetData(url(item.key), timeout: 15.0)
            if code == 200 && isValidJpeg(data) { photos.saved(item, bytes: data.count); return [data] }
            photos.failed(item)
        }
        return []
    }

    fileprivate static func tcpProbe(ip: String, port: Int, timeoutSec: TimeInterval) -> Bool {
        guard let s = try? connectTcp(ip: ip, port: port, connectTimeout: timeoutSec, ioTimeout: timeoutSec) else { return false }
        close(s)
        return true
    }

    fileprivate static func sendAll(_ sock: Int32, _ data: Data) throws {
        try data.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var off = 0
            while off < data.count {
                let n = Darwin.send(sock, base.advanced(by: off), data.count - off, 0)
                if n < 0 {
                    if errno == EINTR { continue }
                    throw NSError(domain: "WirelessCam", code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "Socket write failed"])
                }
                if n == 0 {
                    throw NSError(domain: "WirelessCam", code: -1, userInfo: [NSLocalizedDescriptionKey: "Socket closed"])
                }
                off += n
            }
        }
    }

    fileprivate static func readExact(_ sock: Int32, count: Int) throws -> Data {
        if count <= 0 { return Data() }
        var out = Data(count: count)
        try out.withUnsafeMutableBytes { raw in
            guard let base = raw.baseAddress else { return }
            var got = 0
            while got < count {
                let n = Darwin.recv(sock, base.advanced(by: got), count - got, 0)
                if n < 0 {
                    if errno == EINTR { continue }
                    throw NSError(domain: "WirelessCam", code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "Socket read timeout/error"])
                }
                if n == 0 {
                    throw NSError(domain: "WirelessCam", code: -1, userInfo: [NSLocalizedDescriptionKey: "Camera disconnected"])
                }
                got += n
            }
        }
        return out
    }

    fileprivate static func lanSession(timeout: TimeInterval) -> URLSession {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.allowsCellularAccess = false
        cfg.waitsForConnectivity = false
        cfg.timeoutIntervalForRequest = timeout
        cfg.timeoutIntervalForResource = max(timeout + 8, 20)
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: cfg)
    }

    fileprivate static func httpGetText(_ urlStr: String, timeout: TimeInterval = 2.0) -> (Int, String) {
        let (code, data) = httpGetData(urlStr, timeout: timeout)
        return (code, String(data: data, encoding: .utf8) ?? "")
    }

    fileprivate static func httpGetData(_ urlStr: String, timeout: TimeInterval = 8.0) -> (Int, Data) {
        guard let url = URL(string: urlStr) else { return (0, Data()) }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.httpMethod = "GET"
        req.setValue("close", forHTTPHeaderField: "Connection")
        let sess = lanSession(timeout: timeout)
        let sema = DispatchSemaphore(value: 0)
        var status = 0
        var body = Data()
        let task = sess.dataTask(with: req) { d, r, _ in
            if let http = r as? HTTPURLResponse { status = http.statusCode }
            if let d = d { body = d }
            sema.signal()
        }
        task.resume()
        _ = sema.wait(timeout: .now() + timeout + 1.0)
        task.cancel()
        sess.finishTasksAndInvalidate()
        return (status, body)
    }

    fileprivate static func httpPostJson(_ urlStr: String, body: String, timeout: TimeInterval = 5.0) -> (Int, String) {
        guard let url = URL(string: urlStr) else { return (0, "") }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("close", forHTTPHeaderField: "Connection")
        req.httpBody = Data(body.utf8)
        let sess = lanSession(timeout: timeout)
        let sema = DispatchSemaphore(value: 0)
        var status = 0
        var respBody = ""
        let task = sess.dataTask(with: req) { d, r, _ in
            if let http = r as? HTTPURLResponse { status = http.statusCode }
            if let d = d { respBody = String(data: d, encoding: .utf8) ?? "" }
            sema.signal()
        }
        task.resume()
        _ = sema.wait(timeout: .now() + timeout + 1.0)
        task.cancel()
        sess.finishTasksAndInvalidate()
        return (status, respBody)
    }

    fileprivate static func jsonString(_ text: String, key: String) -> String? {
        guard let d = text.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let val = obj[key] as? String else { return nil }
        return val
    }

    fileprivate static func firstHeaderValue(_ raw: String, name: String) -> String {
        let lowKey = name.lowercased() + ":"
        for line in raw.components(separatedBy: "\r\n") {
            if line.lowercased().hasPrefix(lowKey) {
                return line.dropFirst(lowKey.count).trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
        return ""
    }

    fileprivate static func xmlTag(_ xml: String, _ tag: String) -> String? {
        guard let start = xml.range(of: "<\(tag)>", options: .caseInsensitive),
              let end = xml.range(of: "</\(tag)>", options: .caseInsensitive, range: start.upperBound..<xml.endIndex) else { return nil }
        return String(xml[start.upperBound..<end.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: - 1. ISO 15740 PTP/IP Session (Canon EOS, Nikon Z/DSLR, Sony Alpha, Fujifilm X/GFX)

private final class PtpIpSession {
    private static let pktInitCmdReq: UInt32 = 1
    private static let pktInitCmdAck: UInt32 = 2
    private static let pktInitEvtReq: UInt32 = 3
    private static let pktInitEvtAck: UInt32 = 4
    private static let pktInitFail: UInt32 = 5
    private static let pktCmdReq: UInt32 = 6
    private static let pktCmdResp: UInt32 = 7
    private static let pktStartData: UInt32 = 9
    private static let pktData: UInt32 = 10
    private static let pktEndData: UInt32 = 12

    private static let ptpOk: UInt16 = 0x2001
    private static let ptpAlreadyOpen: UInt16 = 0x201E
    private static let sonyPhotoHandle: UInt32 = 0xFFFFC001
    private static let sonyLvHandle: UInt32 = 0xFFFFC002

    private enum Brand { case canon, nikon, sony, generic }

    let ip: String
    let port: Int
    private var saveToCard: Bool

    private let ioLock = NSLock()
    private var cmdSock: Int32 = -1
    private var evtSock: Int32 = -1
    private var alive = false
    private var connNum: UInt32 = 0
    private var txId: UInt32 = 1
    private var brand: Brand = .generic
    private var ops = Set<UInt16>()
    private let photos: RovePhotoQueue<UInt32>
    private let listCard: Bool
    private(set) var listBroke = false
    private var lastListAt: TimeInterval = 0
    private var liveViewActive = false

    private(set) var displayName = ""
    private(set) var brandName = ""

    init(ip: String, port: Int, saveToCard: Bool, photos: RovePhotoQueue<UInt32>, listCard: Bool) {
        self.photos = photos
        self.listCard = listCard
        self.ip = ip
        self.port = port
        self.saveToCard = saveToCard
    }

    func isAlive() -> Bool {
        ioLock.lock(); defer { ioLock.unlock() }
        return alive && cmdSock >= 0
    }

    func setSaveToCard(_ on: Bool) {
        ioLock.lock()
        saveToCard = on
        let isCanon = (brand == .canon && alive)
        ioLock.unlock()
        if isCanon {
            _ = try? setCanonProperty(prop: 0xD11C, value: on ? 3 : 2)
        }
    }

    func open() throws {
        ioLock.lock(); defer { ioLock.unlock() }
        let cs = try WirelessCameraHelper.connectTcp(ip: ip, port: port, connectTimeout: 3.5, ioTimeout: 8.0)
        cmdSock = cs

        // 1. Init Command Request (GUID + UTF-16LE host name + protocol version 0x00010000)
        var initBody = Data()
        let guid = UUID().uuid
        withUnsafeBytes(of: guid) { initBody.append(contentsOf: $0) }
        for ch in "photobooth4u".utf16 {
            appendLE16(&initBody, ch)
        }
        appendLE16(&initBody, 0)
        appendLE32(&initBody, 0x00010000)
        try writePacket(cs, type: Self.pktInitCmdReq, payload: initBody)

        let (ackType, ackData) = try readPacket(cs)
        guard ackType == Self.pktInitCmdAck, ackData.count >= 4 else {
            let reason = (ackType == Self.pktInitFail && ackData.count >= 4) ? readLE32(ackData, 0) : 0
            closeLocked()
            throw NSError(domain: "PtpIp", code: Int(reason), userInfo: [NSLocalizedDescriptionKey: "Camera rejected PTP/IP pairing (0x\(String(reason, radix: 16))). Accept the connection on the camera screen and retry."])
        }
        connNum = readLE32(ackData, 0)
        if ackData.count > 24 {
            let camUtf16 = parseUtf16Null(ackData.subdata(in: 20..<(ackData.count - 4)))
            if !camUtf16.isEmpty { displayName = camUtf16 }
        }

        // 2. Init Event Channel
        let es = try WirelessCameraHelper.connectTcp(ip: ip, port: port, connectTimeout: 3.0, ioTimeout: 4.0)
        evtSock = es
        var evtBody = Data()
        appendLE32(&evtBody, connNum)
        try writePacket(es, type: Self.pktInitEvtReq, payload: evtBody)
        let (eAck, _) = try readPacket(es)
        guard eAck == Self.pktInitEvtAck else {
            closeLocked()
            throw NSError(domain: "PtpIp", code: -2, userInfo: [NSLocalizedDescriptionKey: "Camera rejected PTP/IP event channel"])
        }

        // 3. PTP OpenSession + GetDeviceInfo
        let os = try sendOpLocked(0x1002, params: [1])
        guard os.code == Self.ptpOk || os.code == Self.ptpAlreadyOpen else {
            closeLocked()
            throw NSError(domain: "PtpIp", code: Int(os.code), userInfo: [NSLocalizedDescriptionKey: "PTP OpenSession failed (0x\(String(os.code, radix: 16)))"])
        }

        let di = try sendOpLocked(0x1001)
        if di.code == Self.ptpOk && !di.data.isEmpty {
            parseDeviceInfo(di.data)
        }

        alive = true
        // Before remote control starts: what is on the card? A Sony shows its card only when it is not remote controlled.
        if brand != .sony && listCard { try catchUpLocked() }
        initVendorModeLocked()
        guard alive else {
            throw NSError(domain: "PtpIp", code: -4, userInfo: [NSLocalizedDescriptionKey: "The camera hung up while connecting"])
        }
    }

    /// First connection: remember what is on the card. Back after a drop: the photos taken meanwhile go on the list.
    private func catchUpLocked() throws {
        WirelessCameraHelper.setReadTimeout(cmdSock, seconds: 30)       // a full card takes a while to list
        defer { WirelessCameraHelper.setReadTimeout(cmdSock, seconds: 8) }
        do {
            guard let onCard = try listObjectHandlesLocked() else { return }
            let n = photos.catchUp(camera: displayName, onCard: onCard)
            if n == 0, let last = onCard.last, let i = try objectInfoLocked(last) { photos.noteDate(i.date) }
        } catch {
            listBroke = true                                            // the next connection works without the list
            throw error
        }
    }

    func close() {
        ioLock.lock()
        closeLocked()
        ioLock.unlock()
    }

    private func closeLocked() {
        let answers = alive
        alive = false
        liveViewActive = false
        if cmdSock >= 0 {
            if answers { _ = try? sendOpLocked(0x1003) } // CloseSession
            Darwin.close(cmdSock)
            cmdSock = -1
        }
        if evtSock >= 0 {
            Darwin.close(evtSock)
            evtSock = -1
        }
    }

    private func initVendorModeLocked() {
        switch brand {
        case .canon:
            _ = try? sendOpLocked(0x9114, params: [1]) // EOS SetRemoteMode
            _ = try? sendOpLocked(0x9115, params: [1]) // EOS SetEventMode
            _ = try? setCanonPropertyLocked(prop: 0xD11C, value: saveToCard ? 3 : 2)
            _ = try? sendOpLocked(0x9116) // Drain initial event queue
        case .sony:
            if ops.contains(0x9201) {
                _ = try? sendOpLocked(0x9201, params: [1, 0, 0])
                _ = try? sendOpLocked(0x9201, params: [2, 0, 0])
                _ = try? sendOpLocked(0x9202, params: [0x012C])
                _ = try? sendOpLocked(0x9201, params: [3, 0, 0])
            }
        case .nikon, .generic:
            break
        }
    }

    func battery() -> Int {
        ioLock.lock(); defer { ioLock.unlock() }
        guard alive else { return -1 }
        if let r = try? sendOpLocked(0x1015, params: [0x5001]), r.code == Self.ptpOk, !r.data.isEmpty {
            return Int(r.data[0])
        }
        return -1
    }

    func setLiveView(_ on: Bool) {
        ioLock.lock(); defer { ioLock.unlock() }
        guard alive else { return }
        liveViewActive = on
        switch brand {
        case .canon:
            _ = try? setCanonPropertyLocked(prop: 0xD1B0, value: on ? 2 : 0)
        case .nikon:
            _ = try? sendOpLocked(on ? 0x9201 : 0x9202)
        case .sony, .generic:
            break
        }
    }

    func fetchLiveFrame() -> Data? {
        ioLock.lock(); defer { ioLock.unlock() }
        guard alive else { return nil }
        switch brand {
        case .canon:
            if !liveViewActive {
                _ = try? setCanonPropertyLocked(prop: 0xD1B0, value: 2)
                liveViewActive = true
            }
            if let r = try? sendOpLocked(0x9153, params: [0x00100000, 0, 0]), r.code == Self.ptpOk {
                return extractJpeg(r.data)
            }
        case .nikon:
            if !liveViewActive {
                _ = try? sendOpLocked(0x9201)
                liveViewActive = true
                Thread.sleep(forTimeInterval: 0.25)
            }
            if let r = try? sendOpLocked(0x9203), r.code == Self.ptpOk {
                return extractJpeg(r.data)
            }
        case .sony:
            if let r = try? sendOpLocked(0x1009, params: [Self.sonyLvHandle]), r.code == Self.ptpOk {
                return extractJpeg(r.data)
            }
        case .generic:
            return nil
        }
        return nil
    }

    func triggerCapture() throws -> Data? {
        ioLock.lock(); defer { ioLock.unlock() }
        guard alive else { throw NSError(domain: "PtpIp", code: -1, userInfo: [NSLocalizedDescriptionKey: "Camera disconnected"]) }
        switch brand {
        case .canon:
            if ops.contains(0x9128) {
                _ = try? sendOpLocked(0x9128, params: [3, 0])
                Thread.sleep(forTimeInterval: 0.15)
                _ = try? sendOpLocked(0x9129, params: [3])
            } else if ops.contains(0x910F) {
                _ = try? sendOpLocked(0x910F)
            } else {
                _ = try? sendOpLocked(0x100E, params: [0, 0])
            }
            for _ in 0..<25 {
                let got = pollCanonEventsLocked()
                if let first = got.first { return first }
                Thread.sleep(forTimeInterval: 0.18)
            }
            return nil

        case .nikon:
            if ops.contains(0x9207) {
                _ = try? sendOpLocked(0x9207, params: [0xFFFFFFFF, saveToCard ? 0 : 1])
            } else if ops.contains(0x90C0) {
                _ = try? sendOpLocked(0x90C0, params: [0xFFFFFFFF])
            } else {
                _ = try? sendOpLocked(0x100E, params: [0, 0])
            }
            for _ in 0..<25 {
                let got = pollNikonEventsLocked()
                if let first = got.first { return first }
                Thread.sleep(forTimeInterval: 0.2)
            }
            return nil

        case .sony:
            var halfDown = Data(); appendLE16(&halfDown, 2)
            var fullDown = Data(); appendLE16(&fullDown, 2)
            var up = Data(); appendLE16(&up, 1)
            _ = try? sendOpLocked(0x9207, params: [0xD2C1], sendData: halfDown)
            Thread.sleep(forTimeInterval: 0.15)
            _ = try? sendOpLocked(0x9207, params: [0xD2C2], sendData: fullDown)
            Thread.sleep(forTimeInterval: 0.12)
            _ = try? sendOpLocked(0x9207, params: [0xD2C2], sendData: up)
            _ = try? sendOpLocked(0x9207, params: [0xD2C1], sendData: up)
            for _ in 0..<30 {
                let got = pollSonyLocked()
                if let first = got.first { return first }
                Thread.sleep(forTimeInterval: 0.18)
            }
            return nil

        case .generic:
            _ = try? sendOpLocked(0x100E, params: [0, 0])
            for _ in 0..<20 {
                let got = pollGenericHandlesLocked()
                if let first = got.first { return first }
                Thread.sleep(forTimeInterval: 0.25)
            }
            return nil
        }
    }

    func pollNewPhotos() -> [Data] {
        ioLock.lock(); defer { ioLock.unlock() }
        guard alive else { return [] }
        switch brand {
        case .canon: return pollCanonEventsLocked()
        case .nikon: return pollNikonEventsLocked()
        case .sony: return pollSonyLocked()
        case .generic: return pollGenericHandlesLocked()
        }
    }

    // MARK: Vendor Event Polling

    private func pollCanonEventsLocked() -> [Data] {
        guard let r = try? sendOpLocked(0x9116) else { return [] }
        var off = 0
        while off + 8 <= r.data.count {
            let sz = Int(readLE32(r.data, off))
            let ev = readLE32(r.data, off + 4)
            if sz < 8 || off + sz > r.data.count { break }
            // Saved on the card (C181, C1A7), or waiting in the camera's memory (C186; C1A9 / C1B8 on newer bodies). Same layout as over USB.
            let onCard = ev == 0xC181 || ev == 0xC1A7
            let inMemory = ev == 0xC186 || ev == 0xC1A9 || ev == 0xC1B8
            if (onCard || inMemory) && sz >= 20 {
                let handle = readLE32(r.data, off + 8)
                let fmt = readLE16(r.data, off + (onCard ? 0x10 : 0x0C))
                let sizeAt = onCard ? 0x1C : 0x14
                let size = sizeAt + 4 <= sz ? Int(readLE32(r.data, off + sizeAt)) : 0
                if handle != 0 && fmt != 0x3001 { photos.add(handle, format: fmt, size: size <= WirelessCameraHelper.maxJpegBytes ? size : 0, ram: inMemory) }
            }
            off += sz
        }
        return nextPhotoLocked()
    }

    /// Format, size and when the photo was taken. Nil when the camera can't say right now.
    private func objectInfoLocked(_ h: UInt32) throws -> (format: UInt16, size: Int, date: String)? {
        let oi = try sendOpLocked(0x1008, params: [h])
        guard oi.code == Self.ptpOk, oi.data.count >= 12 else { return nil }
        var p = 52
        _ = readPtpString(oi.data, &p)                                  // file name
        let size = Int(readLE32(oi.data, 8))
        return (readLE16(oi.data, 4), size <= WirelessCameraHelper.maxJpegBytes ? size : 0, String(readPtpString(oi.data, &p).prefix(15)))
    }

    private func releaseLocked(_ item: RovePhotoQueue<UInt32>.Item, taken: Bool) {
        if brand == .canon && item.ram { _ = try? sendOpLocked(taken ? 0x9117 : 0x9118, params: [item.key]) }      // TransferComplete / CancelTransfer
    }

    /// The next photo on the list that can be fetched now, one at a time so a burst never fills the memory.
    /// It leaves the list only when it is here, or is not a JPEG. A lost connection costs it nothing: it waits for the next one.
    private func nextPhotoLocked() -> [Data] {
        do {
            while alive, let item = photos.next() {
                let h = item.key
                var date = ""
                if item.format == 0 || item.size == 0 || item.fromCard {
                    if let i = brand == .canon && item.ram ? nil : try objectInfoLocked(h) {
                        if i.format != 0 { item.format = i.format }
                        item.size = i.size
                        date = i.date
                    } else if !item.ram && (item.fromCard || item.tries < 4) { photos.failed(item); continue }      // still writing the card
                }
                if item.fromCard && !photos.wanted(size: item.size, date: date) { photos.skipped(item); continue }
                if item.format != 0x3801 && item.format != 0x3808 && item.format != 0 {     // RAW, video, folder: stays on the card
                    releaseLocked(item, taken: false)
                    photos.skipped(item, raw: item.format != 0x3001)
                    continue
                }
                var r = try sendOpLocked(brand == .canon ? 0x9107 : 0x1009, params: [h])
                if brand == .canon && !(r.code == Self.ptpOk && WirelessCameraHelper.isValidJpeg(r.data) && r.data.count >= item.size) {
                    r = try sendOpLocked(0x1009, params: [h])
                }
                if r.code == Self.ptpOk && WirelessCameraHelper.isValidJpeg(r.data) && item.whole(r.data) {
                    photos.saved(item, bytes: r.data.count)
                    photos.noteDate(date)
                    releaseLocked(item, taken: true)
                    return [r.data]
                }
                if photos.failed(item) { releaseLocked(item, taken: false) }
            }
        } catch { }                                                     // connection lost
        return []
    }

    private func pollNikonEventsLocked() -> [Data] {
        if ops.contains(0x90C7), let r = try? sendOpLocked(0x90C7), r.code == Self.ptpOk, r.data.count >= 2 {
            let cnt = Int(readLE16(r.data, 0))
            var off = 2
            for _ in 0..<cnt where off + 6 <= r.data.count {
                let code = readLE16(r.data, off)
                let param = readLE32(r.data, off + 2)
                off += 6
                if (code == 0x4002 || code == 0xC101) && param != 0 {
                    photos.add(param)
                }
            }
        }
        let out = nextPhotoLocked()
        return out.isEmpty ? pollGenericHandlesLocked() : out
    }

    private func pollSonyLocked() -> [Data] {
        guard let r = try? sendOpLocked(0x9209, params: [0, 0]), r.code == Self.ptpOk, r.data.count > 12 else { return [] }
        // Check Sony ObjectInMemory property 0xD215
        guard sonyHasObjectInMemory(r.data) else { return [] }
        if let dl = try? sendOpLocked(0x1009, params: [Self.sonyPhotoHandle]), dl.code == Self.ptpOk, WirelessCameraHelper.isValidJpeg(dl.data) {
            return [dl.data]
        }
        return []
    }

    private func sonyHasObjectInMemory(_ data: Data) -> Bool {
        // Scan for property code 0xD215 (LE: 0x15, 0xD2) followed by datatype 0x0004 (UINT16) and current value >= 0x8000
        let b = [UInt8](data)
        guard b.count >= 16 else { return false }
        var i = 8
        while i + 10 <= b.count {
            if b[i] == 0x15 && b[i + 1] == 0xD2 && b[i + 2] == 0x04 && b[i + 3] == 0x00 {
                // After code(2) + type(2) + getSet(1) + isEnable(1) + factory(2) + current(2)
                let cur = UInt16(b[i + 8]) | (UInt16(b[i + 9]) << 8)
                if cur >= 0x8000 { return true }
                // Some Sony bodies omit isEnable byte (offset +7/+8)
                let curAlt = UInt16(b[i + 7]) | (UInt16(b[i + 8]) << 8)
                if curAlt >= 0x8000 { return true }
            }
            i += 1
        }
        return false
    }

    private func pollGenericHandlesLocked() -> [Data] {
        let now = ProcessInfo.processInfo.systemUptime
        if alive && photos.waiting() == 0 && now - lastListAt >= 1.2 {
            lastListAt = now
            if !photos.knowsCard() { try? catchUpLocked() }             // it would not list the card when it was connected
            else if let all = (try? listObjectHandlesLocked()) ?? nil { for h in all { photos.addUnseen(h) } }
        }
        return nextPhotoLocked()
    }

    /// Every JPEG on the card; nil when the camera won't say.
    private func listObjectHandlesLocked() throws -> [UInt32]? {
        let r = try sendOpLocked(0x1007, params: [0xFFFFFFFF, 0x3801, 0])
        guard r.code == Self.ptpOk, r.data.count >= 4 else { return nil }
        let cnt = min(Int(readLE32(r.data, 0)), (r.data.count - 4) / 4)
        var out: [UInt32] = []
        out.reserveCapacity(cnt)
        for i in 0..<cnt {
            out.append(readLE32(r.data, 4 + i * 4))
        }
        return out
    }

    private func setCanonProperty(prop: UInt32, value: UInt32) throws {
        ioLock.lock(); defer { ioLock.unlock() }
        try setCanonPropertyLocked(prop: prop, value: value)
    }

    private func setCanonPropertyLocked(prop: UInt32, value: UInt32) throws {
        var payload = Data()
        appendLE32(&payload, 12)
        appendLE32(&payload, prop)
        appendLE32(&payload, value)
        _ = try sendOpLocked(0x9110, sendData: payload)
    }

    // MARK: PTP/IP Wire Framing

    private struct PtpResp {
        let code: UInt16
        let data: Data
    }

    private func sendOpLocked(_ opCode: UInt16, params: [UInt32] = [], sendData: Data? = nil) throws -> PtpResp {
        guard cmdSock >= 0 else {
            throw NSError(domain: "PtpIp", code: -1, userInfo: [NSLocalizedDescriptionKey: "PTP/IP socket closed"])
        }
        txId &+= 1
        let tid = txId
        let dataPhase: UInt32 = sendData != nil ? 2 : 1
        var req = Data()
        appendLE32(&req, dataPhase)
        appendLE16(&req, opCode)
        appendLE32(&req, tid)
        for p in params { appendLE32(&req, p) }

        do {
            try writePacket(cmdSock, type: Self.pktCmdReq, payload: req)
            if let sd = sendData {
                var startP = Data()
                appendLE32(&startP, tid)
                appendLE32(&startP, UInt32(sd.count))
                appendLE32(&startP, 0)
                try writePacket(cmdSock, type: Self.pktStartData, payload: startP)

                var endP = Data()
                appendLE32(&endP, tid)
                endP.append(sd)
                try writePacket(cmdSock, type: Self.pktEndData, payload: endP)
            }

            var rxData = Data()
            while true {
                let (ptype, body) = try readPacket(cmdSock)
                switch ptype {
                case Self.pktStartData:
                    rxData.removeAll(keepingCapacity: true)
                case Self.pktData, Self.pktEndData:
                    if body.count > 4 {
                        rxData.append(body.subdata(in: 4..<body.count))
                    }
                case Self.pktCmdResp:
                    let code: UInt16 = body.count >= 2 ? readLE16(body, 0) : 0x2002
                    photos.contact()
                    return PtpResp(code: code, data: rxData)
                default:
                    continue
                }
            }
        } catch {
            alive = false
            throw error
        }
    }

    private func writePacket(_ sock: Int32, type: UInt32, payload: Data) throws {
        var hdr = Data()
        appendLE32(&hdr, UInt32(8 + payload.count))
        appendLE32(&hdr, type)
        hdr.append(payload)
        try WirelessCameraHelper.sendAll(sock, hdr)
    }

    private func readPacket(_ sock: Int32) throws -> (UInt32, Data) {
        let hdr = try WirelessCameraHelper.readExact(sock, count: 8)
        let total = Int(readLE32(hdr, 0))
        let ptype = readLE32(hdr, 4)
        guard total >= 8 && total <= WirelessCameraHelper.maxJpegBytes + 65536 else {
            throw NSError(domain: "PtpIp", code: -3, userInfo: [NSLocalizedDescriptionKey: "Invalid PTP/IP packet length \(total)"])
        }
        let body = total > 8 ? try WirelessCameraHelper.readExact(sock, count: total - 8) : Data()
        return (ptype, body)
    }

    private func parseDeviceInfo(_ d: Data) {
        var p = 0
        guard d.count >= 12 else { return }
        p += 2 // standardVersion
        let vendorExt = readLE32(d, p); p += 4
        p += 2 // vendorExtVer
        _ = readPtpString(d, &p) // vendorExtDesc
        p += 2 // functionalMode
        ops = Set(readU16Array(d, &p))
        _ = readU16Array(d, &p) // events
        _ = readU16Array(d, &p) // props
        _ = readU16Array(d, &p) // captureFormats
        _ = readU16Array(d, &p) // imageFormats
        let maker = readPtpString(d, &p)
        let model = readPtpString(d, &p)
        let combined = "\(maker) \(model)".trimmingCharacters(in: .whitespacesAndNewlines)
        if !combined.isEmpty { displayName = model.isEmpty ? combined : model }
        let low = combined.lowercased()
        if vendorExt == 0x0000000B || low.contains("canon") || ops.contains(0x9114) {
            brand = .canon; brandName = "Canon"
        } else if vendorExt == 0x0000000A || low.contains("nikon") || ops.contains(0x90C7) || ops.contains(0x9201) && low.contains("nikon") {
            brand = .nikon; brandName = "Nikon"
        } else if vendorExt == 0x00000011 || low.contains("sony") || (ops.contains(0x9201) && ops.contains(0x9209)) {
            brand = .sony; brandName = "Sony"
        } else {
            brand = .generic; brandName = WirelessCameraHelper.detectBrand(combined)
        }
    }

    private func extractJpeg(_ data: Data) -> Data? {
        let bytes = [UInt8](data)
        guard bytes.count > 100 else { return nil }
        for i in 0..<(bytes.count - 3) {
            if bytes[i] == 0xFF && bytes[i + 1] == 0xD8 && bytes[i + 2] == 0xFF {
                return data.subdata(in: i..<bytes.count)
            }
        }
        return nil
    }

    private func appendLE16(_ d: inout Data, _ v: UInt16) {
        d.append(UInt8(v & 0xFF))
        d.append(UInt8((v >> 8) & 0xFF))
    }

    private func appendLE32(_ d: inout Data, _ v: UInt32) {
        d.append(UInt8(v & 0xFF))
        d.append(UInt8((v >> 8) & 0xFF))
        d.append(UInt8((v >> 16) & 0xFF))
        d.append(UInt8((v >> 24) & 0xFF))
    }

    private func readLE16(_ d: Data, _ off: Int) -> UInt16 {
        return UInt16(d[off]) | (UInt16(d[off + 1]) << 8)
    }

    private func readLE32(_ d: Data, _ off: Int) -> UInt32 {
        return UInt32(d[off]) |
            (UInt32(d[off + 1]) << 8) |
            (UInt32(d[off + 2]) << 16) |
            (UInt32(d[off + 3]) << 24)
    }

    private func readPtpString(_ d: Data, _ p: inout Int) -> String {
        guard p < d.count else { return "" }
        let len = Int(d[p]); p += 1
        guard len > 0, p + len * 2 <= d.count else { return "" }
        var units: [UInt16] = []
        for _ in 0..<len {
            let u = readLE16(d, p); p += 2
            if u != 0 { units.append(u) }
        }
        return String(utf16CodeUnits: units, count: units.count)
    }

    private func readU16Array(_ d: Data, _ p: inout Int) -> [UInt16] {
        guard p + 4 <= d.count else { return [] }
        let n = Int(readLE32(d, p)); p += 4
        let safe = min(n, max(0, (d.count - p) / 2))
        var arr: [UInt16] = []
        arr.reserveCapacity(safe)
        for _ in 0..<safe {
            arr.append(readLE16(d, p)); p += 2
        }
        return arr
    }

    private func parseUtf16Null(_ d: Data) -> String {
        var units: [UInt16] = []
        var i = 0
        while i + 1 < d.count {
            let u = readLE16(d, i); i += 2
            if u == 0 { break }
            units.append(u)
        }
        return String(utf16CodeUnits: units, count: units.count)
    }
}

// MARK: - Photos announced by the camera that are not on the phone yet

// MARK: - 2. Canon CCAPI HTTP/JSON Session (:8080)

private final class CcapiSession {
    let baseUrl: String
    private(set) var displayName = "Canon CCAPI"
    private var alive = false
    let photos = RovePhotoQueue<String>()

    init(baseUrl: String) { self.baseUrl = baseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/")) }
    func isAlive() -> Bool { alive }
    func close() { setLiveView(false); alive = false }

    func open() throws {
        let (code, body) = WirelessCameraHelper.httpGetText("\(baseUrl)/ccapi/ver100/deviceinformation", timeout: 3.5)
        guard code == 200 else {
            throw NSError(domain: "CCAPI", code: code, userInfo: [NSLocalizedDescriptionKey: "Canon CCAPI not enabled on this camera (HTTP \(code))."])
        }
        if let name = WirelessCameraHelper.jsonString(body, key: "productname"), !name.isEmpty {
            displayName = name
        }
        alive = true
    }

    func battery() -> Int {
        let (code, body) = WirelessCameraHelper.httpGetText("\(baseUrl)/ccapi/ver100/devicestatus/battery", timeout: 2.0)
        guard code == 200, let d = body.data(using: .utf8),
              let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let lvl = j["level"] as? String else { return -1 }
        switch lvl.lowercased() {
        case "full": return 100
        case "high": return 75
        case "half": return 50
        case "low": return 20
        default: return Int(lvl) ?? -1
        }
    }

    func setLiveView(_ on: Bool) {
        let payload = on
            ? #"{"liveviewsize":"medium","cameradisplay":"on"}"#
            : #"{"liveviewsize":"off","cameradisplay":"on"}"#
        _ = WirelessCameraHelper.httpPostJson("\(baseUrl)/ccapi/ver100/shooting/liveview", body: payload, timeout: 3.0)
    }

    func fetchLiveFrame() -> Data? {
        let (code, data) = WirelessCameraHelper.httpGetData("\(baseUrl)/ccapi/ver100/shooting/liveview/flip", timeout: 2.5)
        return (code == 200 && WirelessCameraHelper.isValidJpeg(data)) ? data : nil
    }

    func triggerCapture() throws -> Data? {
        let (code, _) = WirelessCameraHelper.httpPostJson("\(baseUrl)/ccapi/ver100/shooting/control/shutterbutton", body: #"{"af":true}"#, timeout: 6.0)
        guard (200...299).contains(code) else {
            throw NSError(domain: "CCAPI", code: code, userInfo: [NSLocalizedDescriptionKey: "Canon CCAPI shutter failed (HTTP \(code))"])
        }
        for _ in 0..<20 {
            let got = pollNewPhotos()
            if let first = got.first { return first }
            Thread.sleep(forTimeInterval: 0.25)
        }
        return nil
    }

    func pollNewPhotos() -> [Data] {
        guard alive else { return [] }
        let (code, body) = WirelessCameraHelper.httpGetText("\(baseUrl)/ccapi/ver100/event/polling", timeout: 1.8)
        guard code == 200 else { return [] }       // out of reach right now: what waits keeps its tries
        if let d = body.data(using: .utf8),
           let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
           let added = j["addedcontents"] as? [String] {
            for u in added {
                let low = u.lowercased()
                if low.hasSuffix(".jpg") || low.hasSuffix(".jpeg") { photos.add(u) }
            }
        }
        return WirelessCameraHelper.nextHttpPhoto(photos) { $0.hasPrefix("http") ? $0 : "\(baseUrl)\($0)" }
    }
}

// MARK: - 3. Sony Camera Remote HTTP JSON-RPC Session

private final class SonyHttpSession {
    let endpointUrl: String
    private(set) var displayName = "Sony Wi-Fi Camera"
    private var alive = false
    private var liveUrl = ""
    let photos = RovePhotoQueue<String>()

    init(endpointUrl: String) { self.endpointUrl = endpointUrl }
    func isAlive() -> Bool { alive }
    func close() { setLiveView(false); alive = false }

    func open() throws {
        let (code, body) = WirelessCameraHelper.httpPostJson(endpointUrl, body: #"{"method":"getVersions","params":[],"id":1,"version":"1.0"}"#, timeout: 3.5)
        guard code == 200 && body.contains("result") else {
            throw NSError(domain: "SonyHttp", code: code, userInfo: [NSLocalizedDescriptionKey: "Sony Camera Remote API did not answer"])
        }
        _ = WirelessCameraHelper.httpPostJson(endpointUrl, body: #"{"method":"startRecMode","params":[],"id":2,"version":"1.0"}"#, timeout: 3.5)
        alive = true
    }

    func setLiveView(_ on: Bool) {
        if on {
            let (code, body) = WirelessCameraHelper.httpPostJson(endpointUrl, body: #"{"method":"startLiveview","params":[],"id":3,"version":"1.0"}"#, timeout: 3.5)
            if code == 200, let d = body.data(using: .utf8),
               let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
               let arr = j["result"] as? [String], let u = arr.first {
                liveUrl = u
            }
        } else {
            liveUrl = ""
            _ = WirelessCameraHelper.httpPostJson(endpointUrl, body: #"{"method":"stopLiveview","params":[],"id":4,"version":"1.0"}"#, timeout: 2.0)
        }
    }

    func fetchLiveFrame() -> Data? {
        guard !liveUrl.isEmpty, let url = URL(string: liveUrl), let host = url.host else { return nil }
        let port = url.port ?? 8080
        let path = url.path.isEmpty ? "/" : url.path + (url.query.map { "?\($0)" } ?? "")
        guard let sock = try? WirelessCameraHelper.connectTcp(ip: host, port: port, connectTimeout: 1.8, ioTimeout: 2.0) else { return nil }
        defer { Darwin.close(sock) }
        let req = "GET \(path) HTTP/1.1\r\nHost: \(host):\(port)\r\nConnection: close\r\n\r\n"
        guard (try? WirelessCameraHelper.sendAll(sock, Data(req.utf8))) != nil else { return nil }
        var buf = Data()
        var tmp = [UInt8](repeating: 0, count: 4096)
        for _ in 0..<40 {
            let n = Darwin.recv(sock, &tmp, tmp.count, 0)
            if n <= 0 { break }
            buf.append(tmp, count: n)
            if buf.count > 128 * 1024 { break }
        }
        // Extract first SOI..EOI JPEG frame from Sony LiveView packet stream
        let bytes = [UInt8](buf)
        var soi = -1
        for i in 0..<max(0, bytes.count - 2) {
            if bytes[i] == 0xFF && bytes[i + 1] == 0xD8 && bytes[i + 2] == 0xFF { soi = i; break }
        }
        guard soi >= 0 else { return nil }
        for j in (soi + 2)..<max(soi + 2, bytes.count - 1) {
            if bytes[j] == 0xFF && bytes[j + 1] == 0xD9 {
                return buf.subdata(in: soi..<(j + 2))
            }
        }
        return nil
    }

    func triggerCapture() throws -> Data? {
        let (code, body) = WirelessCameraHelper.httpPostJson(endpointUrl, body: #"{"method":"actTakePicture","params":[],"id":5,"version":"1.0"}"#, timeout: 10.0)
        guard code == 200, let d = body.data(using: .utf8),
              let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let res = j["result"] as? [[String]], let imgUrl = res.first?.first else {
            throw NSError(domain: "SonyHttp", code: code, userInfo: [NSLocalizedDescriptionKey: "Sony camera did not return photo URL"])
        }
        let (dc, data) = WirelessCameraHelper.httpGetData(imgUrl, timeout: 15.0)
        guard dc == 200 && WirelessCameraHelper.isValidJpeg(data) else { photos.addUnseen(imgUrl); return nil }     // asked for again with the next poll
        photos.savedDirect(imgUrl, bytes: data.count)
        return data
    }

    /// Photos taken with the camera's own button.
    func pollNewPhotos() -> [Data] {
        guard alive else { return [] }
        let (code, body) = WirelessCameraHelper.httpPostJson(endpointUrl, body: #"{"method":"getEvent","params":[false],"id":6,"version":"1.0"}"#, timeout: 2.5)
        guard code == 200 else { return [] }                            // out of reach right now
        if let d = body.data(using: .utf8),
           let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
           let res = j["result"] as? [Any] {
            for case let item as [String: Any] in res where item["type"] as? String == "takePicture" {
                for u in (item["takePictureUrl"] as? [String]) ?? [] where !u.isEmpty { photos.addUnseen(u) }
            }
        }
        return WirelessCameraHelper.nextHttpPhoto(photos) { $0 }
    }
}

// MARK: - 4. GoPro Wi-Fi HTTP Session (10.5.5.9:8080)

private final class GoProSession {
    let baseUrl: String
    private var alive = false
    let photos = RovePhotoQueue<String>()

    init(ip: String) { self.baseUrl = "http://\(ip):8080" }
    func isAlive() -> Bool { alive }
    func close() { alive = false }

    func open() throws {
        let (code, _) = WirelessCameraHelper.httpGetText("\(baseUrl)/gopro/camera/state", timeout: 3.0)
        guard code == 200 else {
            throw NSError(domain: "GoPro", code: code, userInfo: [NSLocalizedDescriptionKey: "GoPro did not answer on \(baseUrl)"])
        }
        alive = true
        if let l = listJpegs() { photos.catchUp(camera: baseUrl, onCard: l) }
    }

    func battery() -> Int {
        let (code, body) = WirelessCameraHelper.httpGetText("\(baseUrl)/gopro/camera/state", timeout: 2.0)
        guard code == 200, let d = body.data(using: .utf8),
              let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let st = j["status"] as? [String: Any],
              let pct = st["70"] as? Int else { return -1 }
        return pct
    }

    func triggerCapture() throws -> Data? {
        _ = WirelessCameraHelper.httpGetText("\(baseUrl)/gopro/camera/shutter/start", timeout: 4.0)
        for _ in 0..<18 {
            Thread.sleep(forTimeInterval: 0.35)
            let got = pollNewPhotos()
            if let first = got.first { return first }
        }
        return nil
    }

    func pollNewPhotos() -> [Data] {
        guard alive else { return [] }
        if let l = listJpegs() {
            if photos.knowsCard() { for path in l { photos.addUnseen(path) } } else { photos.catchUp(camera: baseUrl, onCard: l) }
        }
        return WirelessCameraHelper.nextHttpPhoto(photos) { "\(baseUrl)/videos/DCIM/\($0)" }
    }

    /// Nil when the camera did not answer.
    private func listJpegs() -> [String]? {
        let (code, body) = WirelessCameraHelper.httpGetText("\(baseUrl)/gopro/media/list", timeout: 3.0)
        guard code == 200, let d = body.data(using: .utf8),
              let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              let media = j["media"] as? [[String: Any]] else { return nil }
        var out: [String] = []
        for folder in media {
            let dir = (folder["d"] as? String) ?? ""
            guard let fs = folder["fs"] as? [[String: Any]] else { continue }
            for item in fs {
                if let n = item["n"] as? String, n.lowercased().hasSuffix(".jpg") {
                    out.append("\(dir)/\(n)")
                }
            }
        }
        return out
    }
}

// MARK: - 5. Embedded RFC 959 Passive FTP Auto-Receive Server (TCP :2121)

private final class EmbeddedFtpServer {
    let port: UInt16
    let user: String
    let pass: String
    let onPhoto: (Data) -> Void

    private(set) var boundPort: UInt16 = 0
    private var listenSock: Int32 = -1
    private var running = false
    private var cutOff: [String: Int] = [:]      // file name -> how often it came in incomplete
    private let lock = NSLock()

    init(port: UInt16, user: String, pass: String, onPhoto: @escaping (Data) -> Void) {
        self.port = port
        self.user = user
        self.pass = pass
        self.onPhoto = onPhoto
    }

    func start() throws {
        let s = socket(AF_INET, SOCK_STREAM, 0)
        guard s >= 0 else {
            throw NSError(domain: "FTP", code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "Cannot create FTP socket"])
        }
        var opt: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &opt, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(s, SOL_SOCKET, SO_REUSEPORT, &opt, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr.s_addr = INADDR_ANY.bigEndian

        let bindOk = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(s, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindOk == 0, Darwin.listen(s, 8) == 0 else {
            let e = errno
            Darwin.close(s)
            throw NSError(domain: "FTP", code: Int(e), userInfo: [NSLocalizedDescriptionKey: "Port \(port) unavailable"])
        }

        lock.lock()
        listenSock = s
        boundPort = port
        running = true
        lock.unlock()

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            self?.acceptLoop(sock: s)
        }
    }

    func stop() {
        lock.lock()
        running = false
        let s = listenSock
        listenSock = -1
        lock.unlock()
        if s >= 0 {
            Darwin.shutdown(s, SHUT_RDWR)
            Darwin.close(s)
        }
    }

    private func isRunning() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return running
    }

    private func acceptLoop(sock: Int32) {
        while isRunning() {
            var ca = sockaddr_in()
            var cl = socklen_t(MemoryLayout<sockaddr_in>.size)
            let client = withUnsafeMutablePointer(to: &ca) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    Darwin.accept(sock, $0, &cl)
                }
            }
            if client < 0 {
                if errno == EINTR { continue }
                break
            }
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.handleClient(client)
            }
        }
    }

    private func handleClient(_ sock: Int32) {
        var pasvListen: Int32 = -1
        defer {
            if pasvListen >= 0 { Darwin.close(pasvListen) }
            Darwin.close(sock)
        }
        var one: Int32 = 1
        setsockopt(sock, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
        var tv = timeval(tv_sec: 30, tv_usec: 0)
        setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        func sendLine(_ line: String) {
            _ = try? WirelessCameraHelper.sendAll(sock, Data("\(line)\r\n".utf8))
        }

        sendLine("220 photobooth4u Roving FTP Ready")
        var pendingBuf = Data()
        var chunk = [UInt8](repeating: 0, count: 1024)

        func readLine() -> String? {
            while isRunning() {
                if let nl = pendingBuf.firstIndex(of: 0x0A) {
                    let lineData = pendingBuf.subdata(in: 0..<nl)
                    pendingBuf.removeSubrange(0...nl)
                    return String(data: lineData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
                }
                let n = Darwin.recv(sock, &chunk, chunk.count, 0)
                if n < 0 && errno == EINTR { continue }
                if n <= 0 { return nil }
                pendingBuf.append(chunk, count: n)
                if pendingBuf.count > 8192 { return nil }
            }
            return nil
        }

        while let line = readLine() {
            if line.isEmpty { continue }
            let parts = line.split(separator: " ", maxSplits: 1, omittingEmptySubsequences: true)
            let cmd = parts.first.map { String($0).uppercased() } ?? ""
            let arg = parts.count > 1 ? String(parts[1]).trimmingCharacters(in: .whitespaces) : ""

            switch cmd {
            case "USER":
                sendLine("331 Password required")
            case "PASS":
                if !pass.isEmpty && !arg.isEmpty && arg != pass {
                    sendLine("530 Login incorrect")
                } else {
                    sendLine("230 Logged in")
                }
            case "SYST":
                sendLine("215 UNIX Type: L8")
            case "FEAT":
                sendLine("211-Features:\r\n PASV\r\n UTF8\r\n211 End")
            case "OPTS", "NOOP", "TYPE", "CWD", "MKD", "XMKD":
                sendLine("200 OK")
            case "PWD", "XPWD":
                sendLine("257 \"/\" is current directory")
            case "PASV":
                if pasvListen >= 0 { Darwin.close(pasvListen); pasvListen = -1 }
                let ds = socket(AF_INET, SOCK_STREAM, 0)
                if ds < 0 { sendLine("425 Can't open data socket"); continue }
                var a = sockaddr_in()
                a.sin_family = sa_family_t(AF_INET)
                a.sin_port = 0
                a.sin_addr.s_addr = INADDR_ANY.bigEndian
                let bOk = withUnsafePointer(to: &a) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        Darwin.bind(ds, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
                    }
                }
                if bOk != 0 || Darwin.listen(ds, 2) != 0 {
                    Darwin.close(ds)
                    sendLine("425 Can't listen on data port")
                    continue
                }
                var bound = sockaddr_in()
                var bl = socklen_t(MemoryLayout<sockaddr_in>.size)
                _ = withUnsafeMutablePointer(to: &bound) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        Darwin.getsockname(ds, $0, &bl)
                    }
                }
                let p = Int(UInt16(bigEndian: bound.sin_port))
                pasvListen = ds
                let ip = WirelessCameraHelper.localWifiIp().isEmpty ? "127.0.0.1" : WirelessCameraHelper.localWifiIp()
                let oct = ip.replacingOccurrences(of: ".", with: ",")
                sendLine("227 Entering Passive Mode (\(oct),\(p / 256),\(p % 256)).")

            case "STOR":
                guard pasvListen >= 0 else {
                    sendLine("425 Use PASV first")
                    continue
                }
                sendLine("150 Opening binary data connection")
                var whole = true
                let ds = pasvListen
                pasvListen = -1
                var pfd = pollfd(fd: ds, events: Int16(POLLIN), revents: 0)
                let ready = Darwin.poll(&pfd, 1, 10_000)
                if ready > 0 {
                    var da = sockaddr_in()
                    var dl = socklen_t(MemoryLayout<sockaddr_in>.size)
                    let dataSock = withUnsafeMutablePointer(to: &da) {
                        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                            Darwin.accept(ds, $0, &dl)
                        }
                    }
                    if dataSock >= 0 {
                        var dtv = timeval(tv_sec: 15, tv_usec: 0)
                        setsockopt(dataSock, SOL_SOCKET, SO_RCVTIMEO, &dtv, socklen_t(MemoryLayout<timeval>.size))
                        var rx = Data()
                        var rbuf = [UInt8](repeating: 0, count: 16384)
                        while rx.count < WirelessCameraHelper.maxJpegBytes {
                            let n = Darwin.recv(dataSock, &rbuf, rbuf.count, 0)
                            if n < 0 && errno == EINTR { continue }
                            if n <= 0 { break }
                            rx.append(rbuf, count: n)
                        }
                        Darwin.close(dataSock)
                        let low = arg.lowercased()
                        if low.hasSuffix(".jpg") || low.hasSuffix(".jpeg") || low.isEmpty {
                            lock.lock()
                            let times = cutOff[arg] ?? 0
                            // Cut off half way: say so, and the camera sends it again. "Complete" would lose the photo.
                            whole = low.isEmpty || times >= 5 || (WirelessCameraHelper.isValidJpeg(rx) && RoveJpeg.hasEnd(rx))
                            cutOff[arg] = whole ? nil : times + 1
                            lock.unlock()
                            if whole && WirelessCameraHelper.isValidJpeg(rx) { onPhoto(rx) }
                        }
                    }
                }
                Darwin.close(ds)
                sendLine(whole ? "226 Transfer complete" : "426 Connection closed; transfer aborted")

            case "QUIT":
                sendLine("221 Goodbye")
                return
            default:
                sendLine("502 Command not implemented")
            }
        }
    }
}
