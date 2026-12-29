import Foundation
import UIKit
import CoreGraphics
import ImageIO
import Network
import Darwin

/**
 * RovingPrinterManager — Unified auto-discover & auto-connect printer engine for iOS Photoman Roving.
 *
 * Compatible with ALL printers supported by photobooth4u on iOS:
 *   1. Direct Wi-Fi & Wi-Fi Direct:
 *        - Epson EcoTank L8050 / L18050 / L3250 / L3256 / L3150 / ET-8500 / PM-520
 *          (ESC/P-R over LPD :515, Raw :9100, IPP :631, Wi-Fi Direct 192.168.223.1)
 *        - Canon SELPHY CP1500 / CP1300 / CP1200 / CP1000 / CP910 / QX10
 *          (IPP :631 full-bleed + dye-sub idle pacing, Direct AP 192.168.18.1 / 192.168.0.1)
 *        - Canon PIXMA / MegaTank, HP Smart Tank / ENVY, Brother (Direct 192.168.118.1),
 *          Liene Amber, DNP WCM Plus, AirPrint / IPP Everywhere
 *        - Network Thermal Receipt Printers (Raw TCP :9100, 58mm & 80mm ESC/POS)
 *   2. Native Apple AirPrint (UIPrinter — silent zero-dialog print once chosen!)
 *   3. Bluetooth LE Thermal Printers (via BtPrinterBridge.shared — Vozy, Xprinter, Epson TM BLE,
 *      Rongta, Munbyn, Goojprt, HOIN, Cat / FunPrint / LIOTOG C19)
 *   4. Offline Laptop Print Station (UDP :47776 auto-discovery + DHCP reconnect + /lan-station/print):
 *        ALL Windows & Mac driver printers (DNP, HiTi, Citizen, Mitsubishi, Sinfonia, Fujifilm ASK, Kodak, Canon, Epson, Thermal)
 *   5. Laptop Photographer Desk (/send/<token>/rove-cmd with copies & printNow)
 */
final class RovingPrinterManager {

    static let discoveryUdpPort: UInt16 = 47776
    static let discoveryMagic = "PB4U_DISCOVER_V1"
    static let wifiDirectIps = [
        "192.168.223.1",   // Epson / HP Wi-Fi Direct (L8050, L3250, ET-8500, PM-520...)
        "192.168.118.1",   // Brother Wi-Fi Direct
        "192.168.18.1",    // Canon SELPHY Direct AP
        "192.168.0.1",     // Canon SELPHY / Brother / HP Direct AP
        "192.168.1.1"      // Generic Wi-Fi Direct / DNP WCM Plus AP
    ]

    enum TargetKind: String, Comparable {
        case wifiDirect = "WIFI_DIRECT"
        case wifiLan = "WIFI_LAN"
        case airprint = "AIRPRINT"
        case bluetooth = "BLUETOOTH"
        case laptopStation = "LAPTOP_STATION"
        case laptopDesk = "LAPTOP_DESK"

        private var sortRank: Int {
            switch self {
            case .wifiDirect: return 0
            case .wifiLan: return 1
            case .airprint: return 2
            case .bluetooth: return 3
            case .laptopStation: return 4
            case .laptopDesk: return 5
            }
        }
        static func < (lhs: TargetKind, rhs: TargetKind) -> Bool { lhs.sortRank < rhs.sortRank }
    }

    struct PaperSize {
        let key: String
        let label: String
        let widthMm: Double
        let heightMm: Double
        let twoUp: Bool
        let isReceipt: Bool
    }

    let paperSizes: [PaperSize] = [
        PaperSize(key: "4x6", label: "4×6 (4R)", widthMm: 101.6, heightMm: 152.4, twoUp: false, isReceipt: false),
        PaperSize(key: "2x6", label: "2×6 Strips (2-up)", widthMm: 101.6, heightMm: 152.4, twoUp: true, isReceipt: false),
        PaperSize(key: "selphy", label: "SELPHY 4×6 (100×148)", widthMm: 100.0, heightMm: 148.0, twoUp: false, isReceipt: false),
        PaperSize(key: "3.5x5", label: "3.5×5 (3R)", widthMm: 88.9, heightMm: 127.0, twoUp: false, isReceipt: false),
        PaperSize(key: "5x7", label: "5×7 (5R)", widthMm: 127.0, heightMm: 177.8, twoUp: false, isReceipt: false),
        PaperSize(key: "a4", label: "A4", widthMm: 210.0, heightMm: 297.0, twoUp: false, isReceipt: false),
        PaperSize(key: "80mm", label: "80mm Thermal", widthMm: 80.0, heightMm: 200.0, twoUp: false, isReceipt: true),
        PaperSize(key: "58mm", label: "58mm Thermal", widthMm: 58.0, heightMm: 160.0, twoUp: false, isReceipt: true)
    ]

    struct PrinterTarget {
        let id: String
        let name: String
        let kind: TargetKind
        let address: String           // IP, AirPrint URL string, BLE UUID, or "http://ip:port"
        let subPrinterName: String    // Printer name on Laptop Station / Desk
        let hostName: String          // Laptop hostname for IP-change auto-reconnect
        let isThermal: Bool
        let isWifiDirect: Bool
        let needsPin: Bool
        let hasIpp: Bool
        let hasLpd: Bool
        let hasRaw: Bool
        let isEpsonL: Bool
        let isL8050: Bool
        let isSelphy: Bool
        let btProto: String

        func badge() -> String {
            switch kind {
            case .wifiDirect: return "Wi-Fi Direct"
            case .wifiLan: return "Wi-Fi"
            case .airprint: return "AirPrint"
            case .bluetooth: return "Bluetooth LE"
            case .laptopStation: return needsPin ? "Laptop · PIN needed" : "Laptop Print Station"
            case .laptopDesk: return "Laptop Desk"
            }
        }
    }

    struct DiscoveredLaptop {
        let ip: String
        let port: Int
        let host: String
        let kind: String
        let stationEnabled: Bool
        let stationMode: String
        let printers: [String]
        let deskEnabled: Bool
        let deskPrinter: String
        let deskAutoPrint: Bool
    }

    enum JobStatus { case queued, printing, done, failed }

    final class PrintJob {
        let id: String = String(UUID().uuidString.prefix(8))
        let sourceUrl: URL
        let label: String
        let target: PrinterTarget
        let paperKey: String
        let copies: Int
        let brightness: Int
        let overlayPath: String
        let edit: PhotoEdit
        let createdAt: Date = Date()
        var status: JobStatus = .queued
        var error: String = ""

        init(sourceUrl: URL, label: String, target: PrinterTarget, paperKey: String, copies: Int, brightness: Int, overlayPath: String, edit: PhotoEdit? = nil) {
            self.sourceUrl = sourceUrl
            self.label = label
            self.target = target
            self.paperKey = paperKey
            self.copies = copies
            self.brightness = edit?.exposure ?? brightness
            self.overlayPath = overlayPath
            self.edit = edit ?? PhotoEdit(exposure: brightness)
        }
    }

    // MARK: - Persistence Keys

    private enum Prefs {
        static let targetId = "pb4u_rp_target_id"
        static let targetName = "pb4u_rp_target_name"
        static let targetKind = "pb4u_rp_target_kind"
        static let targetAddr = "pb4u_rp_target_addr"
        static let stationHost = "pb4u_rp_station_host"
        static let stationPort = "pb4u_rp_station_port"
        static let stationPin = "pb4u_rp_station_pin"
        static let stationHostname = "pb4u_rp_station_hostname"
        static let stationPrinter = "pb4u_rp_station_printer"
        static let airprintUrl = "pb4u_rp_airprint_url"
        static let airprintName = "pb4u_rp_airprint_name"
        static let autoPrint = "pb4u_rp_auto_print"
        static let holdQueue = "pb4u_rp_hold_queue"
        static let paperKey = "pb4u_rp_paper_key"
        static let copies = "pb4u_rp_copies"
        static let overlayPath = "pb4u_rp_overlay_path"
    }

    // MARK: - State

    private let lock = NSLock()
    private let scanQueue = DispatchQueue(label: "com.photobooth4u.rove.prscan", qos: .userInitiated)
    private let manualQueue = DispatchQueue(label: "com.photobooth4u.rove.manual", qos: .userInitiated, attributes: .concurrent)
    private let printQueueExec = DispatchQueue(label: "com.photobooth4u.rove.print", qos: .userInitiated)

    // Fast in-memory preview caches (zero repeated JPEG/PNG disk decodes during swipes & Snapseed editing!)
    private let basePreviewCache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.countLimit = 14
        return c
    }()
    private let overlayCacheLock = NSLock()
    private var cachedOvPath = ""
    private var cachedOvImage: UIImage?

    private var targetsMap: [String: PrinterTarget] = [:]
    private var laptopsMap: [String: DiscoveredLaptop] = [:]
    private(set) var printJobs: [PrintJob] = []

    private var scanning = false
    private var seenAt: [String: Date] = [:]          // when each Wi-Fi printer last answered
    private var missing = false                       // the printer in use did not answer the last check
    private var airprintJob: UIPrintInteractionController?   // kept while its job runs
    private var draining = false

    private(set) var activeTarget: PrinterTarget?
    var autoPrintEnabled: Bool = false
    var holdQueueManual: Bool = false
    var activePaperKey: String = "4x6"
    var defaultCopies: Int = 1
    var activeOverlayPath: String = ""

    var stationHost: String = ""
    var stationPort: Int = 47777
    var stationPin: String = ""
    var stationHostname: String = ""
    var stationPrinter: String = ""

    var airprintUrlString: String = ""
    var airprintName: String = ""

    var deskUrl: String = ""
    var deskPrinterName: String = ""
    var deskPrinters: [String] = []

    var onStateChanged: (() -> Void)?
    var onPrintToast: ((String) -> Void)?

    init() {
        loadPrefs()
    }

    // MARK: - Prefs

    private func loadPrefs() {
        let ud = UserDefaults.standard
        stationHost = ud.string(forKey: Prefs.stationHost) ?? ""
        let sp = ud.integer(forKey: Prefs.stationPort)
        stationPort = sp > 0 ? sp : 47777
        stationPin = ud.string(forKey: Prefs.stationPin) ?? ""
        stationHostname = ud.string(forKey: Prefs.stationHostname) ?? ""
        stationPrinter = ud.string(forKey: Prefs.stationPrinter) ?? ""
        airprintUrlString = ud.string(forKey: Prefs.airprintUrl) ?? ""
        airprintName = ud.string(forKey: Prefs.airprintName) ?? ""
        autoPrintEnabled = ud.bool(forKey: Prefs.autoPrint)
        holdQueueManual = ud.bool(forKey: Prefs.holdQueue)
        activePaperKey = ud.string(forKey: Prefs.paperKey) ?? "4x6"
        let c = ud.integer(forKey: Prefs.copies)
        defaultCopies = max(1, min(10, c > 0 ? c : 1))
        activeOverlayPath = ud.string(forKey: Prefs.overlayPath) ?? ""
        if !activeOverlayPath.isEmpty && !FileManager.default.fileExists(atPath: activeOverlayPath) {
            activeOverlayPath = ""
        }

        if !airprintUrlString.isEmpty {
            let ap = PrinterTarget(
                id: "airprint:\(airprintUrlString)",
                name: airprintName.isEmpty ? "AirPrint Printer" : airprintName,
                kind: .airprint,
                address: airprintUrlString,
                subPrinterName: "",
                hostName: "",
                isThermal: false,
                isWifiDirect: false,
                needsPin: false,
                hasIpp: true,
                hasLpd: false,
                hasRaw: false,
                isEpsonL: false,
                isL8050: false,
                isSelphy: Self.looksSelphy(airprintName),
                btProto: ""
            )
            targetsMap[ap.id] = ap
        }

        let sid = ud.string(forKey: Prefs.targetId) ?? ""
        let sname = ud.string(forKey: Prefs.targetName) ?? ""
        let skind = ud.string(forKey: Prefs.targetKind) ?? ""
        let saddr = ud.string(forKey: Prefs.targetAddr) ?? ""
        if !sid.isEmpty, !sname.isEmpty, let k = TargetKind(rawValue: skind) {
            activeTarget = PrinterTarget(
                id: sid,
                name: sname,
                kind: k,
                address: saddr,
                subPrinterName: k == .laptopStation ? stationPrinter : "",
                hostName: stationHostname,
                isThermal: Self.looksThermal(sname),
                isWifiDirect: k == .wifiDirect,
                needsPin: false,
                hasIpp: k == .wifiLan || k == .wifiDirect || k == .airprint,
                hasLpd: PrinterProbe.isEpsonLSeries(sname) || saddr == "192.168.223.1",
                hasRaw: Self.looksThermal(sname) || PrinterProbe.isEpsonLSeries(sname),
                isEpsonL: PrinterProbe.isEpsonLSeries(sname) || saddr == "192.168.223.1",
                isL8050: PrinterProbe.isL8050Name(sname) || saddr == "192.168.223.1",
                isSelphy: Self.looksSelphy(sname) || saddr == "192.168.18.1",
                btProto: ""
            )
        }
    }

    func savePrefs() {
        let ud = UserDefaults.standard
        ud.set(stationHost, forKey: Prefs.stationHost)
        ud.set(stationPort, forKey: Prefs.stationPort)
        ud.set(stationPin, forKey: Prefs.stationPin)
        ud.set(stationHostname, forKey: Prefs.stationHostname)
        ud.set(stationPrinter, forKey: Prefs.stationPrinter)
        ud.set(airprintUrlString, forKey: Prefs.airprintUrl)
        ud.set(airprintName, forKey: Prefs.airprintName)
        ud.set(autoPrintEnabled, forKey: Prefs.autoPrint)
        ud.set(holdQueueManual, forKey: Prefs.holdQueue)
        ud.set(activePaperKey, forKey: Prefs.paperKey)
        ud.set(defaultCopies, forKey: Prefs.copies)
        ud.set(activeOverlayPath, forKey: Prefs.overlayPath)
        if let t = activeTarget {
            ud.set(t.id, forKey: Prefs.targetId)
            ud.set(t.name, forKey: Prefs.targetName)
            ud.set(t.kind.rawValue, forKey: Prefs.targetKind)
            ud.set(t.address, forKey: Prefs.targetAddr)
        } else {
            ud.removeObject(forKey: Prefs.targetId)
            ud.removeObject(forKey: Prefs.targetName)
            ud.removeObject(forKey: Prefs.targetKind)
            ud.removeObject(forKey: Prefs.targetAddr)
        }
    }

    // MARK: - Accessors

    func paperFor(_ key: String) -> PaperSize {
        return paperSizes.first(where: { $0.key == key }) ?? paperSizes[0]
    }

    func isScanning() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return scanning
    }

    /// The printer in use is off, unplugged or on another Wi-Fi. It is looked for again until it answers.
    func activeMissing() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return activeTarget != nil && missing
    }

    private func setMissing(_ v: Bool) {
        lock.lock(); missing = v; lock.unlock()
    }

    func getDiscoveredTargets() -> [PrinterTarget] {
        lock.lock(); defer { lock.unlock() }
        return targetsMap.values.sorted {
            if $0.kind != $1.kind { return $0.kind < $1.kind }
            return $0.name.lowercased() < $1.name.lowercased()
        }
    }

    func getDiscoveredLaptops() -> [DiscoveredLaptop] {
        lock.lock(); defer { lock.unlock() }
        return laptopsMap.values.sorted { $0.host.lowercased() < $1.host.lowercased() }
    }

    func getPrintJobs() -> [PrintJob] {
        lock.lock(); defer { lock.unlock() }
        return printJobs
    }

    func pendingQueueCount() -> Int {
        lock.lock(); defer { lock.unlock() }
        return printJobs.filter { $0.status == .queued || $0.status == .printing }.count
    }

    func failedQueueCount() -> Int {
        lock.lock(); defer { lock.unlock() }
        return printJobs.filter { $0.status == .failed }.count
    }

    func retryAllFailed() {
        var any = false
        lock.lock()
        for j in printJobs where j.status == .failed {
            j.status = .queued
            j.error = ""
            any = true
        }
        lock.unlock()
        if any {
            notifyChanged()
            scheduleDrain()
        }
    }

    func selectTarget(_ target: PrinterTarget?) {
        lock.lock()
        let samePrinter = target != nil && activeTarget?.kind == target?.kind && activeTarget?.name == target?.name
        activeTarget = target
        missing = false
        lock.unlock()
        if let t = target {
            if t.kind == .laptopStation {
                if !t.subPrinterName.isEmpty { stationPrinter = t.subPrinterName }
                if !t.hostName.isEmpty { stationHostname = t.hostName }
            }
            if samePrinter {
                // same printer at a new address: leave the paper the person set
            } else if t.isThermal && !paperFor(activePaperKey).isReceipt {
                let low = t.name.lowercased()
                activePaperKey = (low.contains("58") || low.contains("mp210") || low.contains("p50") || low.contains("c19")) ? "58mm" : "80mm"
            } else if !t.isThermal && paperFor(activePaperKey).isReceipt {
                activePaperKey = t.isSelphy ? "selphy" : "4x6"
            }
        }
        savePrefs()
        notifyChanged()
    }

    func setAirPrintPrinter(_ printer: UIPrinter) {
        airprintUrlString = printer.url.absoluteString
        airprintName = printer.displayName
        let t = PrinterTarget(
            id: "airprint:\(airprintUrlString)",
            name: airprintName.isEmpty ? "AirPrint Printer" : airprintName,
            kind: .airprint,
            address: airprintUrlString,
            subPrinterName: "",
            hostName: "",
            isThermal: false,
            isWifiDirect: false,
            needsPin: false,
            hasIpp: true,
            hasLpd: false,
            hasRaw: false,
            isEpsonL: false,
            isL8050: false,
            isSelphy: Self.looksSelphy(airprintName),
            btProto: ""
        )
        lock.lock()
        targetsMap[t.id] = t
        lock.unlock()
        selectTarget(t)
    }

    func updateDeskInfo(url: String, printerName: String, printers: [String]) {
        deskUrl = url
        deskPrinterName = printerName
        deskPrinters = printers
        guard !url.isEmpty else { return }
        let label = printerName.isEmpty ? "Laptop Photographer Desk" : "Desk · \(printerName)"
        let t = PrinterTarget(
            id: "desk:primary",
            name: label,
            kind: .laptopDesk,
            address: url,
            subPrinterName: printerName,
            hostName: "",
            isThermal: Self.looksThermal(printerName),
            isWifiDirect: false,
            needsPin: false,
            hasIpp: false,
            hasLpd: false,
            hasRaw: false,
            isEpsonL: false,
            isL8050: false,
            isSelphy: Self.looksSelphy(printerName),
            btProto: ""
        )
        lock.lock()
        targetsMap[t.id] = t
        let cur = activeTarget
        lock.unlock()
        if cur == nil {
            selectTarget(t)
        } else if cur?.kind == .laptopDesk {
            lock.lock(); activeTarget = t; lock.unlock()
            notifyChanged()
        }
    }

    // MARK: - Laptop Print Station Pairing (QR or Manual PIN)

    func pairLaptopStation(host: String, port: Int, pin: String, completion: @escaping (Bool, String, [String]) -> Void) {
        let cleanHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanPin = pin.trimmingCharacters(in: .whitespacesAndNewlines)
        let usePort = port > 0 ? port : 47777
        manualQueue.async { [weak self] in
            guard let self = self else { return }
            let (code, body) = Self.lanGet("http://\(cleanHost):\(usePort)/lan-station/status?refresh=1", pin: cleanPin, timeout: 4.5)
            if code == 401 {
                completion(false, "Wrong 6-digit PIN for \(cleanHost)", [])
                return
            }
            guard code == 200, let d = body.data(using: .utf8),
                  let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                  (j["ok"] as? Bool) == true else {
                completion(false, "Could not connect to Laptop Print Station at \(cleanHost):\(usePort)", [])
                return
            }
            let printers = (j["printers"] as? [String] ?? []).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            let hname = (j["host"] as? String) ?? cleanHost
            self.stationHost = cleanHost
            self.stationPort = usePort
            self.stationPin = cleanPin
            self.stationHostname = hname
            if !printers.isEmpty && (self.stationPrinter.isEmpty || !printers.contains(self.stationPrinter)) {
                self.stationPrinter = printers[0]
            }
            self.registerStationPrinters(host: cleanHost, port: usePort, hostname: hname, printers: printers, needsPin: false)
            if !printers.isEmpty {
                self.lock.lock()
                let chosen = self.targetsMap["station:\(cleanHost):\(usePort):\(self.stationPrinter)"]
                    ?? self.targetsMap.values.first(where: { $0.kind == .laptopStation && !$0.needsPin })
                self.lock.unlock()
                if let c = chosen { self.selectTarget(c) }
            }
            self.savePrefs()
            completion(true, "Connected to \(hname) (\(printers.count) printer(s))", printers)
        }
    }

    @discardableResult
    func tryHandleStationQr(_ raw: String, completion: @escaping (Bool, String) -> Void) -> Bool {
        guard raw.lowercased().hasPrefix("pb4u://lan-station") else { return false }
        guard let comps = URLComponents(string: raw), let items = comps.queryItems else {
            completion(false, "Could not read Print Station QR")
            return true
        }
        func qp(_ k: String) -> String { items.first(where: { $0.name == k })?.value ?? "" }
        let host = !qp("host").isEmpty ? qp("host") : (qp("ips").split(separator: ",").first.map { String($0).trimmingCharacters(in: .whitespaces) } ?? "")
        let port = Int(qp("port")) ?? 47777
        let pin = qp("pin")
        if host.isEmpty || pin.count != 6 {
            completion(false, "Incomplete Print Station QR code")
            return true
        }
        pairLaptopStation(host: host, port: port, pin: pin) { ok, msg, _ in
            completion(ok, msg)
        }
        return true
    }

    // MARK: - Automatic Discovery & Auto-Connect

    func startAutoDiscovery(onDone: (() -> Void)? = nil) {
        lock.lock()
        if scanning { lock.unlock(); return }
        scanning = true
        lock.unlock()
        notifyChanged()

        scanQueue.async { [weak self] in
            guard let self = self else { return }
            defer {
                self.lock.lock()
                self.scanning = false
                self.lock.unlock()
                self.notifyChanged()
                onDone?()
            }

            let myIp = WirelessCameraHelper.localWifiIp()
            let grp = DispatchGroup()

            // 1. Instant Wi-Fi Direct gateway probe (Epson L8050 192.168.223.1, Brother 192.168.118.1, Canon SELPHY 192.168.18.1 / 192.168.0.1, current gateway)
            var directIps = Self.wifiDirectIps
            if !myIp.isEmpty {
                let parts = myIp.split(separator: ".")
                if parts.count == 4 {
                    let gw = "\(parts[0]).\(parts[1]).\(parts[2]).1"
                    if !directIps.contains(gw) { directIps.insert(gw, at: 0) }
                }
            }
            for ip in directIps where ip != myIp {
                grp.enter()
                DispatchQueue.global(qos: .userInitiated).async {
                    self.probeAndRegisterNetworkPrinter(ip: ip, bonjourName: "", myIp: myIp, timeout: 1.0)
                    grp.leave()
                }
            }

            // 2. Bonjour discovery (_ipp._tcp, _printer._tcp, _pdl-datastream._tcp)
            grp.enter()
            DispatchQueue.global(qos: .userInitiated).async {
                let bPrinters = IppNet.discoverBonjourPrinters(wait: 2.5)
                var seenIps = Set<String>()
                for bp in bPrinters {
                    if !seenIps.insert(bp.ip).inserted { continue }
                    self.probeAndRegisterNetworkPrinter(ip: bp.ip, bonjourName: bp.name, myIp: myIp, timeout: 1.5)
                }
                grp.leave()
            }

            // 3. UDP :47776 Laptop Discovery Beacon (Desktop App & Print Helper)
            grp.enter()
            DispatchQueue.global(qos: .userInitiated).async {
                self.discoverLaptopsUdp()
                self.reconnectSavedLaptopStation()
                grp.leave()
            }

            // 4. Register saved/connected BLE thermal printer
            self.collectBluetoothPrinter()

            _ = grp.wait(timeout: .now() + 5.0)
            self.checkActivePrinter(myIp: myIp)
            self.autoSelectBestPrinter(myIp: myIp)
            self.notifyChanged()
        }
    }

    func addManualIpPrinter(_ ipRaw: String, completion: @escaping (Bool, String) -> Void) {
        let ip = ipRaw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ip.isEmpty else { completion(false, "Enter printer IP address"); return }
        manualQueue.async { [weak self] in
            guard let self = self else { return }
            let myIp = WirelessCameraHelper.localWifiIp()
            if let t = self.probeAndRegisterNetworkPrinter(ip: ip, bonjourName: "", myIp: myIp, timeout: 2.2) {
                self.selectTarget(t)
                completion(true, "Connected to \(t.name) (\(ip))")
            } else {
                completion(false, "No printer answered on \(ip) (checked IPP :631, LPD :515, Raw :9100)")
            }
        }
    }

    @discardableResult
    private func probeAndRegisterNetworkPrinter(ip: String, bonjourName: String, myIp: String, timeout: TimeInterval) -> PrinterTarget? {
        let ports = PrinterProbe.probePorts(ip: ip, timeout: timeout)
        guard ports.anyOpen else { return nil }

        var model = ""
        var caps: IppNet.Caps?
        if ports.ippPort > 0 {
            caps = IppNet.fetchCaps(ip: ip, port: ports.ippPort)
            if let c = caps {
                model = !c.model.isEmpty ? c.model : c.serviceName
            }
        }
        if model.isEmpty {
            let web = PrinterProbe.fetchWebModel(ip: ip)
            if !web.model.isEmpty { model = web.model }
            else if !web.vendorHint.isEmpty && !bonjourName.isEmpty { model = bonjourName }
            else if !web.vendorHint.isEmpty { model = "\(web.vendorHint) Printer (\(ip))" }
        }
        let finalName: String
        if !model.isEmpty {
            finalName = model
        } else if !bonjourName.isEmpty {
            finalName = bonjourName
        } else if ip == "192.168.223.1" {
            finalName = "Epson Wi-Fi Direct (\(ip))"
        } else if ip == "192.168.18.1" {
            finalName = "Canon SELPHY Direct (\(ip))"
        } else if ip == "192.168.118.1" {
            finalName = "Brother Wi-Fi Direct (\(ip))"
        } else if ports.rawPort > 0 && ports.ippPort == 0 && ports.lpdPort == 0 {
            finalName = "Thermal Receipt Printer (\(ip))"
        } else {
            finalName = "Wi-Fi Printer (\(ip))"
        }

        let isWd = Self.wifiDirectIps.contains(ip) || (ip.hasSuffix(".1") && Self.same24(ip, myIp))
        let isEpsonL = PrinterProbe.isEpsonLSeries(finalName) || ip == "192.168.223.1"
        let isL8050 = PrinterProbe.isL8050Name(finalName) || (ip == "192.168.223.1" && finalName.lowercased().contains("epson"))
        let isSelphy = (caps.map { IppNet.isSelphy($0) } ?? false) || Self.looksSelphy(finalName) || ip == "192.168.18.1"
        let isTherm = (!isEpsonL && !isSelphy && ports.rawPort > 0 && ports.ippPort == 0 && ports.lpdPort == 0) || Self.looksThermal(finalName)

        let target = PrinterTarget(
            id: "net:\(ip)",
            name: finalName,
            kind: isWd ? .wifiDirect : .wifiLan,
            address: ip,
            subPrinterName: "",
            hostName: "",
            isThermal: isTherm,
            isWifiDirect: isWd,
            needsPin: false,
            hasIpp: ports.ippPort > 0,
            hasLpd: ports.lpdPort > 0,
            hasRaw: ports.rawPort > 0,
            isEpsonL: isEpsonL,
            isL8050: isL8050,
            isSelphy: isSelphy,
            btProto: ""
        )
        lock.lock()
        targetsMap[target.id] = target
        seenAt[target.id] = Date()
        lock.unlock()
        return target
    }

    // MARK: - Is the saved printer still there?

    /// Asks the printer in use whether it is there. A Wi-Fi printer that came back at a new address is followed by its name.
    private func checkActivePrinter(myIp: String) {
        lock.lock()
        let current = activeTarget
        let busy = printJobs.contains(where: { $0.status == .printing })
        lock.unlock()
        guard let cur = current, !busy else { return }     // a printer in the middle of a job may not answer
        switch cur.kind {
        case .wifiDirect, .wifiLan:
            if probeAndRegisterNetworkPrinter(ip: cur.address, bonjourName: "", myIp: myIp, timeout: 1.5) != nil {
                setMissing(false)
                return
            }
            lock.lock()
            let moved = targetsMap.values.first(where: {
                $0.id != cur.id && ($0.kind == .wifiLan || $0.kind == .wifiDirect)
                    && $0.name.caseInsensitiveCompare(cur.name) == .orderedSame
                    && Date().timeIntervalSince(seenAt[$0.id] ?? .distantPast) < 30
            })
            if moved != nil { targetsMap[cur.id] = nil }
            // Only when the person has not picked another printer while this was asking
            let stillCurrent = activeTarget?.id == cur.id
            if stillCurrent && moved == nil { missing = true }
            lock.unlock()
            if let m = moved, stillCurrent { selectTarget(m) }
        case .airprint:
            let there = reachAirPrint(cur) != nil
            lock.lock()
            if activeTarget?.id == cur.id || (there && activeTarget?.kind == .airprint) { missing = !there }
            lock.unlock()
        default:
            setMissing(false)
        }
    }

    /// iPadOS must be asked to contact a printer made from a saved address before it can print to it (Apple: UIPrinter.contactPrinter).
    /// Without this a saved AirPrint printer, Wi-Fi or on the USB cable, only worked after it was picked again.
    private func contactAirPrint(_ url: URL, timeout: TimeInterval = 8.0) -> UIPrinter? {
        let sema = DispatchSemaphore(value: 0)
        let box = NSLock()
        var result: UIPrinter?
        DispatchQueue.main.async {
            let printer = UIPrinter(url: url)
            printer.contactPrinter { available in
                box.lock(); if available { result = printer }; box.unlock()
                sema.signal()
            }
        }
        _ = sema.wait(timeout: .now() + timeout)
        box.lock(); defer { box.unlock() }
        return result
    }

    /// The AirPrint printer at its saved address, or at the address its name has now. nil when it is off or unplugged. Not on the main thread.
    private func reachAirPrint(_ t: PrinterTarget) -> UIPrinter? {
        guard let url = URL(string: t.address) else { return nil }
        if let p = contactAirPrint(url) { return p }
        let want = t.name.lowercased()
        guard !want.isEmpty,
              let hit = IppNet.discoverBonjourPrinters(serviceTypes: ["_ipp._tcp"], wait: 2.0).first(where: { $0.name.lowercased() == want }),
              let newUrl = URL(string: "ipp://\(hit.ip):\(hit.port)/ipp/print"), newUrl != url,
              let p = contactAirPrint(newUrl) else { return contactAirPrint(url) }   // once more: the first knock can be what wakes it
        let moved = PrinterTarget(
            id: "airprint:\(newUrl.absoluteString)", name: t.name, kind: .airprint, address: newUrl.absoluteString,
            subPrinterName: "", hostName: "", isThermal: false, isWifiDirect: false, needsPin: false,
            hasIpp: true, hasLpd: false, hasRaw: false, isEpsonL: false, isL8050: false, isSelphy: t.isSelphy, btProto: ""
        )
        lock.lock()
        targetsMap[t.id] = nil
        targetsMap[moved.id] = moved
        let isCurrent = activeTarget?.id == t.id
        lock.unlock()
        if isCurrent {
            airprintUrlString = moved.address
            selectTarget(moved)
        }
        return p
    }

    /// Where a waiting job's printer is now: it may have come back at a new address after the job was made.
    private func currentTarget(for t: PrinterTarget) -> PrinterTarget {
        lock.lock(); defer { lock.unlock() }
        if targetsMap[t.id] == nil, let a = activeTarget, a.kind == t.kind, a.name.caseInsensitiveCompare(t.name) == .orderedSame { return a }
        return t
    }

    private func collectBluetoothPrinter() {
        let info = BtPrinterBridge.shared.nativeConnectedInfo()
        let name = info.connected ? info.name : info.savedName
        let addr = info.connected ? info.address : info.savedAddress
        guard !name.isEmpty, !addr.isEmpty else { return }
        let t = PrinterTarget(
            id: "bt:\(addr)",
            name: name,
            kind: .bluetooth,
            address: addr,
            subPrinterName: "",
            hostName: "",
            isThermal: true,
            isWifiDirect: false,
            needsPin: false,
            hasIpp: false,
            hasLpd: false,
            hasRaw: false,
            isEpsonL: false,
            isL8050: false,
            isSelphy: false,
            btProto: info.proto
        )
        lock.lock()
        targetsMap[t.id] = t
        lock.unlock()
    }

    private func discoverLaptopsUdp() {
        let sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard sock >= 0 else { return }
        defer { Darwin.close(sock) }
        var broadcast: Int32 = 1
        setsockopt(sock, SOL_SOCKET, SO_BROADCAST, &broadcast, socklen_t(MemoryLayout<Int32>.size))
        var tv = timeval(tv_sec: 1, tv_usec: 300_000)
        setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        var targets = Set<String>(["255.255.255.255"])
        let myIp = WirelessCameraHelper.localWifiIp()
        let parts = myIp.split(separator: ".")
        if parts.count == 4 {
            targets.insert("\(parts[0]).\(parts[1]).\(parts[2]).255")
        }

        let payload = Array(Self.discoveryMagic.utf8)
        for bcast in targets {
            var dst = sockaddr_in()
            dst.sin_family = sa_family_t(AF_INET)
            dst.sin_port = Self.discoveryUdpPort.bigEndian
            dst.sin_addr.s_addr = inet_addr(bcast)
            _ = withUnsafePointer(to: &dst) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    sendto(sock, payload, payload.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
        }

        var buf = [UInt8](repeating: 0, count: 4096)
        let deadline = Date().addingTimeInterval(1.4)
        while Date() < deadline {
            var from = sockaddr_in()
            var fl = socklen_t(MemoryLayout<sockaddr_in>.size)
            let n = withUnsafeMutablePointer(to: &from) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    recvfrom(sock, &buf, buf.count, 0, $0, &fl)
                }
            }
            if n <= 0 { break }
            var ipBuf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            var sinAddr = from.sin_addr
            guard inet_ntop(AF_INET, &sinAddr, &ipBuf, socklen_t(INET_ADDRSTRLEN)) != nil else { continue }
            let senderIp = String(cString: ipBuf)
            let data = Data(buf[0..<n])
            guard let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (j["app"] as? String) == "photobooth4u-lan" else { continue }

            let port = (j["port"] as? Int) ?? 47777
            let host = (j["host"] as? String) ?? senderIp
            let kind = (j["kind"] as? String) ?? "desktop"
            let st = j["station"] as? [String: Any]
            let stEnabled = (st?["enabled"] as? Bool) ?? false
            let stMode = (st?["mode"] as? String) ?? "print"
            let stPrinters = (st?["printers"] as? [String]) ?? []
            let dk = j["desk"] as? [String: Any]
            let dkEnabled = (dk?["enabled"] as? Bool) ?? false
            let dkPrinter = (dk?["printer"] as? String) ?? ""
            let dkAuto = (dk?["autoPrint"] as? Bool) ?? false

            let lap = DiscoveredLaptop(
                ip: senderIp,
                port: port,
                host: host,
                kind: kind,
                stationEnabled: stEnabled,
                stationMode: stMode,
                printers: stPrinters,
                deskEnabled: dkEnabled,
                deskPrinter: dkPrinter,
                deskAutoPrint: dkAuto
            )
            lock.lock()
            laptopsMap["\(senderIp):\(port)"] = lap
            lock.unlock()

            if stEnabled {
                let sameSaved = !stationPin.isEmpty && (
                    stationHost == senderIp ||
                    (!stationHostname.isEmpty && stationHostname.caseInsensitiveCompare(host) == .orderedSame)
                )
                if sameSaved && (stationHost != senderIp || stationPort != port) {
                    stationHost = senderIp
                    stationPort = port
                    savePrefs()
                }
                let list = stPrinters.isEmpty ? ["Laptop Default Printer"] : stPrinters
                registerStationPrinters(host: senderIp, port: port, hostname: host, printers: list, needsPin: !sameSaved)
            }
        }
    }

    private func reconnectSavedLaptopStation() {
        guard !stationHost.isEmpty, !stationPin.isEmpty else { return }
        let (code, body) = Self.lanGet("http://\(stationHost):\(stationPort)/lan-station/status", pin: stationPin, timeout: 2.5)
        guard code == 200, let d = body.data(using: .utf8),
              let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
              (j["ok"] as? Bool) == true else { return }
        let list = (j["printers"] as? [String] ?? []).filter { !$0.isEmpty }
        let hname = (j["host"] as? String) ?? (stationHostname.isEmpty ? stationHost : stationHostname)
        stationHostname = hname
        if !list.isEmpty {
            registerStationPrinters(host: stationHost, port: stationPort, hostname: hname, printers: list, needsPin: false)
        }
    }

    private func registerStationPrinters(host: String, port: Int, hostname: String, printers: [String], needsPin: Bool) {
        let base = "http://\(host):\(port)"
        lock.lock()
        for p in printers {
            let t = PrinterTarget(
                id: "station:\(host):\(port):\(p)",
                name: "\(p) · \(hostname)",
                kind: .laptopStation,
                address: base,
                subPrinterName: p,
                hostName: hostname,
                isThermal: Self.looksThermal(p),
                isWifiDirect: false,
                needsPin: needsPin,
                hasIpp: false,
                hasLpd: false,
                hasRaw: false,
                isEpsonL: false,
                isL8050: false,
                isSelphy: Self.looksSelphy(p),
                btProto: ""
            )
            targetsMap[t.id] = t
        }
        lock.unlock()
    }

    private func autoSelectBestPrinter(myIp: String) {
        lock.lock()
        let all = Array(targetsMap.values).filter { !$0.needsPin }
        let cur = activeTarget
        lock.unlock()
        guard !all.isEmpty else { return }

        // A printer that no longer answers must not hold the place of the one this iPad is joined to (Wi-Fi Direct, below)
        if let cur = cur, !activeMissing(), let exact = all.first(where: { $0.id == cur.id }) {
            lock.lock(); activeTarget = exact; lock.unlock()
            return
        }
        if let cur = cur, cur.kind == .laptopStation, !stationHostname.isEmpty,
           let matched = all.first(where: { $0.kind == .laptopStation && $0.hostName.caseInsensitiveCompare(stationHostname) == .orderedSame && ($0.subPrinterName == stationPrinter || stationPrinter.isEmpty) }) {
            selectTarget(matched)
            return
        }
        // If phone is joined to printer's Wi-Fi Direct AP, immediately auto-connect it!
        if let wd = all.first(where: { $0.kind == .wifiDirect && Self.same24($0.address, myIp) }) {
            selectTarget(wd)
            return
        }
        if cur == nil {
            let ranked = all.sorted { $0.kind < $1.kind }
            if let best = ranked.first {
                selectTarget(best)
            }
        }
    }

    // MARK: - Print Queue & Execution

    @discardableResult
    func enqueuePrint(
        sourceUrl: URL,
        label: String,
        copies: Int? = nil,
        paperKey: String? = nil,
        brightness: Int = 0,
        overlayPath: String? = nil,
        forcePrintNow: Bool = false,
        edit: PhotoEdit? = nil
    ) -> PrintJob? {
        lock.lock()
        let target = activeTarget
        lock.unlock()
        guard let t = target else {
            onPrintToast?("No printer connected yet — open the Printers tab to auto-connect")
            return nil
        }
        if t.needsPin {
            onPrintToast?("Enter the 6-digit PIN or scan Print Station QR on your laptop first")
            return nil
        }
        let job = PrintJob(
            sourceUrl: sourceUrl,
            label: label,
            target: t,
            paperKey: paperKey ?? activePaperKey,
            copies: max(1, min(20, copies ?? defaultCopies)),
            brightness: brightness,
            overlayPath: overlayPath ?? activeOverlayPath,
            edit: edit
        )
        lock.lock()
        printJobs.insert(job, at: 0)
        if printJobs.count > 120 { printJobs.removeLast(printJobs.count - 120) }
        lock.unlock()
        notifyChanged()

        if forcePrintNow || !holdQueueManual {
            scheduleDrain()
        } else {
            onPrintToast?("Added to print queue (\(pendingQueueCount()) queued)")
        }
        return job
    }

    func printAllQueued() {
        scheduleDrain()
    }

    func retryJob(_ jobId: String) {
        lock.lock()
        if let j = printJobs.first(where: { $0.id == jobId }) {
            j.status = .queued
            j.error = ""
        }
        lock.unlock()
        notifyChanged()
        scheduleDrain()
    }

    func removeJob(_ jobId: String) {
        lock.lock()
        printJobs.removeAll { $0.id == jobId && $0.status != .printing }
        lock.unlock()
        notifyChanged()
    }

    func clearCompletedJobs() {
        lock.lock()
        printJobs.removeAll { $0.status == .done || $0.status == .failed }
        lock.unlock()
        notifyChanged()
    }

    private func scheduleDrain() {
        lock.lock()
        if draining { lock.unlock(); return }
        draining = true
        lock.unlock()

        printQueueExec.async { [weak self] in
            guard let self = self else { return }
            defer {
                self.lock.lock(); self.draining = false; self.lock.unlock()
                self.notifyChanged()
            }
            while true {
                self.lock.lock()
                let next = self.printJobs.reversed().first(where: { $0.status == .queued })
                self.lock.unlock()
                guard let job = next else { break }

                job.status = .printing
                job.error = ""
                self.notifyChanged()
                self.onPrintToast?("🖨️ Printing to \(job.target.name)…")

                let (ok, err) = self.executeJob(job)
                if ok {
                    job.status = .done
                    job.error = ""
                    self.onPrintToast?("✅ Printed to \(job.target.name)!")
                } else {
                    job.status = .failed
                    job.error = err
                    self.onPrintToast?("❌ Print failed: \(err)")
                }
                self.notifyChanged()
            }
        }
    }

    private func executeJob(_ job: PrintJob) -> (Bool, String) {
        let paper = paperFor(job.paperKey)
        guard let composedJpeg = composePhotoJpeg(
            sourceUrl: job.sourceUrl,
            paper: paper,
            edit: job.edit,
            overlayPath: job.overlayPath
        ) else {
            return (false, "Could not prepare photo for printing")
        }

        switch job.target.kind {
        case .wifiDirect, .wifiLan:
            return printToWifiPrinter(job: job, paper: paper, jpeg: composedJpeg)
        case .airprint:
            return printToAirPrint(job: job, jpeg: composedJpeg)
        case .bluetooth:
            return printToBluetooth(job: job, paper: paper, jpeg: composedJpeg)
        case .laptopStation:
            return printToLaptopStation(job: job, paper: paper, jpeg: composedJpeg)
        case .laptopDesk:
            return printToLaptopDesk(job: job, jpeg: composedJpeg)
        }
    }

    // MARK: - 1. Wi-Fi & Wi-Fi Direct Print (ESC/P-R Epson L8050, IPP Canon SELPHY/HP/Brother, Raw :9100 Thermal)

    private func printToWifiPrinter(job: PrintJob, paper: PaperSize, jpeg: Data) -> (Bool, String) {
        let t = currentTarget(for: job.target)
        let ip = t.address
        do {
            // A. Network Thermal (:9100)
            if t.isThermal || paper.isReceipt {
                let widthDots = paper.key == "58mm" ? 384 : 576
                guard let escpos = RovingReceiptRaster.encodeEscPos(jpegData: jpeg, widthDots: widthDots) else {
                    return (false, "Could not rasterize receipt photo")
                }
                for _ in 0..<job.copies {
                    try Self.sendRawTcp(ip: ip, port: 9100, data: escpos)
                }
                return (true, "")
            }

            // B. Epson EcoTank L8050 / L-series via ESC/P-R LPD :515 or Raw :9100 (Wi-Fi Direct & Router Wi-Fi!)
            if t.isEpsonL || t.isL8050 || (!t.hasIpp && (t.hasLpd || t.hasRaw)) {
                let cfg = t.isL8050
                    ? EscprNet.l8050EscprConfig(opts: ["media": "photo", "quality": "high"], borderless: true, widthMm: paper.widthMm, heightMm: paper.heightMm)
                    : EscprNet.genericEscprConfig(opts: ["quality": "normal"], borderless: true)
                for _ in 0..<job.copies {
                    if t.hasLpd || ip == "192.168.223.1" {
                        do {
                            try EscprNet.netLpdStream(ip: ip, port: 515, jpegData: jpeg, widthMm: paper.widthMm, heightMm: paper.heightMm, cfg: cfg)
                        } catch {
                            if t.hasRaw {
                                try EscprNet.netRawStream(ip: ip, port: 9100, jpegData: jpeg, widthMm: paper.widthMm, heightMm: paper.heightMm, cfg: cfg)
                            } else if t.hasIpp {
                                try IppNet.printPage(ip: ip, port: 631, jpegIn: jpeg, job: job.label, wMm: paper.widthMm, hMm: paper.heightMm, quality: "high", color: "color", media: "photo", borderless: true)
                            } else {
                                throw error
                            }
                        }
                    } else if t.hasRaw {
                        try EscprNet.netRawStream(ip: ip, port: 9100, jpegData: jpeg, widthMm: paper.widthMm, heightMm: paper.heightMm, cfg: cfg)
                    }
                }
                return (true, "")
            }

            // C. Standard IPP :631 (Canon SELPHY CP1500/CP1300/CP1200, Canon PIXMA, HP, Brother, Liene, DNP WCM Plus)
            let caps = IppNet.fetchCaps(ip: ip, port: 631)
            let isSelphy = t.isSelphy || (caps.map { IppNet.isSelphy($0) } ?? false)
            for copyIdx in 0..<job.copies {
                let jobId = try IppNet.printPage(
                    ip: ip,
                    port: 631,
                    jpegIn: jpeg,
                    job: job.label,
                    wMm: paper.widthMm,
                    hMm: paper.heightMm,
                    quality: "high",
                    color: "color",
                    media: "photo",
                    borderless: true,
                    known: caps
                )
                if isSelphy && copyIdx + 1 < job.copies {
                    IppNet.waitJobIdle(ip: ip, port: 631, path: caps?.path ?? "/ipp/print", jobId: jobId)
                }
            }
            return (true, "")
        } catch let f as IppNet.Failure {
            return (false, f.message)
        } catch {
            return (false, error.localizedDescription)
        }
    }

    // MARK: - 2. Silent Native AirPrint (UIPrinter)

    private func printToAirPrint(job: PrintJob, jpeg: Data) -> (Bool, String) {
        guard let printer = reachAirPrint(currentTarget(for: job.target)) else {
            setMissing(true)
            return (false, "\(job.target.name) did not answer. Check that it is on and its cable or Wi-Fi is connected, then tap Retry.")
        }
        setMissing(false)

        for _ in 0..<job.copies {
            let sema = DispatchSemaphore(value: 0)
            let box = NSLock()
            var ok = false
            var err = "AirPrint canceled or printer unavailable"
            DispatchQueue.main.async {
                // A new controller for every job: on iPadOS 27 a used one (also .shared) accepts the next job and never prints it
                let ctrl = UIPrintInteractionController()
                self.airprintJob = ctrl
                let info = UIPrintInfo(dictionary: nil)
                info.outputType = .photo
                info.jobName = job.label
                ctrl.printInfo = info
                ctrl.printingItem = jpeg
                let started = ctrl.print(to: printer) { _, completed, error in
                    box.lock()
                    ok = completed
                    if let e = error { err = e.localizedDescription }
                    box.unlock()
                    sema.signal()
                }
                if !started { sema.signal() }
            }
            if sema.wait(timeout: .now() + 60.0) == .timedOut {
                return (false, "AirPrint timed out")
            }
            box.lock(); let done = ok, why = err; box.unlock()
            if !done { return (false, why) }
        }
        return (true, "")
    }

    // MARK: - 3. Bluetooth LE Thermal Print

    private func printToBluetooth(job: PrintJob, paper: PaperSize, jpeg: Data) -> (Bool, String) {
        if !BtPrinterBridge.shared.nativeIsConnected() {
            let connSema = DispatchSemaphore(value: 0)
            var connOk = false
            var connErr = ""
            BtPrinterBridge.shared.nativeConnect(saved: true) { ok, msg, _, _ in
                connOk = ok
                connErr = msg
                connSema.signal()
            }
            _ = connSema.wait(timeout: .now() + 14.0)
            if !connOk {
                return (false, connErr.isEmpty ? "Bluetooth printer not connected" : connErr)
            }
        }

        let info = BtPrinterBridge.shared.nativeConnectedInfo()
        let isTspl = info.proto == "tspl" || job.target.btProto == "tspl"
        let isCat = !isTspl && (info.proto == "cat" || job.target.btProto == "cat")
        let widthDots = isCat ? 384 : (paper.key == "58mm" ? 384 : 576)
        let payloadOpt: Data?
        if isTspl {
            payloadOpt = RovingReceiptRaster.encodeTspl(jpegData: jpeg, widthDots: widthDots)
        } else if isCat {
            payloadOpt = RovingReceiptRaster.encodeCatPrinter(jpegData: jpeg, widthDots: 384)
        } else {
            payloadOpt = RovingReceiptRaster.encodeEscPos(jpegData: jpeg, widthDots: widthDots)
        }
        guard let payload = payloadOpt else {
            return (false, "Could not rasterize Bluetooth thermal photo")
        }

        for _ in 0..<job.copies {
            let wSema = DispatchSemaphore(value: 0)
            var wOk = false
            var wErr = ""
            BtPrinterBridge.shared.nativeWrite(data: payload, chunk: isCat ? 80 : 100, delayMs: isCat ? 16 : 12) { ok, err in
                wOk = ok
                wErr = err
                wSema.signal()
            }
            if wSema.wait(timeout: .now() + 45.0) == .timedOut {
                return (false, "Bluetooth print timed out")
            }
            if !wOk { return (false, wErr.isEmpty ? "Bluetooth write failed" : wErr) }
        }
        return (true, "")
    }

    // MARK: - 4. Offline Laptop Print Station (/lan-station/print)

    private func printToLaptopStation(job: PrintJob, paper: PaperSize, jpeg: Data) -> (Bool, String) {
        let base = job.target.address.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let b64 = "data:image/jpeg;base64," + jpeg.base64EncodedString()
        var payload: [String: Any] = [
            "printer": job.target.subPrinterName.isEmpty ? stationPrinter : job.target.subPrinterName,
            "widthMm": paper.widthMm,
            "heightMm": paper.heightMm,
            "twoUp": paper.twoUp,
            "copies": job.copies,
            "paperLabel": paper.label,
            "fromName": "Photoman iOS",
            "pages": [b64]
        ]
        if paper.isReceipt { payload["fit"] = "width" }
        guard let jsonData = try? JSONSerialization.data(withJSONObject: payload),
              let jsonStr = String(data: jsonData, encoding: .utf8) else {
            return (false, "JSON encoding failed")
        }
        let (code, body) = Self.lanPost("\(base)/lan-station/print", jsonBody: jsonStr, pin: stationPin, timeout: 45.0)
        if (200...299).contains(code) { return (true, "") }
        if code == 401 { return (false, "Laptop Print Station PIN expired — re-scan QR") }
        return (false, body.isEmpty ? "Laptop Print Station error HTTP \(code)" : body)
    }

    // MARK: - 5. Laptop Photographer Desk (/photo + /rove-cmd)

    private func printToLaptopDesk(job: PrintJob, jpeg: Data) -> (Bool, String) {
        let clean = job.target.address.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let ms = Int64(Date().timeIntervalSince1970 * 1000)
        guard let uploadUrl = URL(string: "\(clean)/photo?name=studio_\(ms).jpg&id=studio_\(ms).jpg") else {
            return (false, "Invalid Laptop Desk URL")
        }
        var req = URLRequest(url: uploadUrl, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20.0)
        req.httpMethod = "POST"
        req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        req.httpBody = jpeg

        let cfg = URLSessionConfiguration.ephemeral
        cfg.allowsCellularAccess = false
        let sess = URLSession(configuration: cfg)
        let sema = DispatchSemaphore(value: 0)
        var status = 0
        var savedName = ""
        let task = sess.dataTask(with: req) { data, resp, _ in
            if let http = resp as? HTTPURLResponse { status = http.statusCode }
            if let d = data, let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
               let nm = j["name"] as? String {
                savedName = nm
            }
            sema.signal()
        }
        task.resume()
        _ = sema.wait(timeout: .now() + 25.0)
        sess.finishTasksAndInvalidate()
        guard (200...299).contains(status) else {
            return (false, "Could not upload to Laptop Desk (HTTP \(status))")
        }

        let encName = (savedName.isEmpty ? "latest" : savedName)
            .addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "latest"
        let (cCode, cBody) = Self.lanPost("\(clean)/rove-cmd?do=make&name=\(encName)&copies=\(job.copies)&printNow=1", jsonBody: "", pin: "", timeout: 8.0)
        if (200...299).contains(cCode) { return (true, "") }
        return (false, cBody.isEmpty ? "Laptop Desk print command failed (HTTP \(cCode))" : cBody)
    }

    // MARK: - CoreGraphics High-Quality Photo + Snapseed Crop/Tune + Overlay/Frame + 2-up Strip Compositor

    func loadBasePreviewImage(sourceUrl: URL, maxPixelSize: Int = 1280) -> UIImage? {
        let key = "\(sourceUrl.path):\(maxPixelSize)" as NSString
        if let cached = basePreviewCache.object(forKey: key) { return cached }
        guard let img = loadUprightImage(url: sourceUrl, maxPixelSize: maxPixelSize) else { return nil }
        basePreviewCache.setObject(img, forKey: key)
        return img
    }

    func loadOverlayPreviewImage(overlayPath: String, maxPixelSize: Int = 1280) -> UIImage? {
        guard !overlayPath.isEmpty, FileManager.default.fileExists(atPath: overlayPath) else { return nil }
        overlayCacheLock.lock()
        if cachedOvPath == overlayPath, let img = cachedOvImage {
            overlayCacheLock.unlock()
            return img
        }
        overlayCacheLock.unlock()
        let url = URL(fileURLWithPath: overlayPath)
        guard let img = loadUprightImage(url: url, maxPixelSize: maxPixelSize) else { return nil }
        overlayCacheLock.lock()
        cachedOvPath = overlayPath
        cachedOvImage = img
        overlayCacheLock.unlock()
        return img
    }

    func renderPreviewImage(sourceUrl: URL, brightness: Int, overlayPath: String, maxDim: CGFloat = 1280) -> UIImage? {
        return renderPreviewImage(sourceUrl: sourceUrl, edit: PhotoEdit(exposure: brightness), overlayPath: overlayPath, maxDim: maxDim)
    }

    func renderPreviewImage(sourceUrl: URL, edit: PhotoEdit, overlayPath: String, maxDim: CGFloat = 1280) -> UIImage? {
        guard let src = loadBasePreviewImage(sourceUrl: sourceUrl, maxPixelSize: Int(maxDim)) else { return nil }
        let adjusted = edit.hasToneEdits ? PhotoEditRenderer.bakeTone(image: src, edit: edit) : src
        let ovImg = loadOverlayPreviewImage(overlayPath: overlayPath, maxPixelSize: Int(maxDim))
        if ovImg == nil && !edit.hasCropEdits { return adjusted }

        let photoAspect = adjusted.size.width / max(1, adjusted.size.height)
        let ovAspect = ovImg.map { $0.size.width / max(1, $0.size.height) }
        let paper = paperFor(activePaperKey)
        let paperAspect: CGFloat = paper.twoUp ? (1.0 / 3.0) : {
            let s = CGFloat(min(paper.widthMm, paper.heightMm))
            let l = CGFloat(max(paper.widthMm, paper.heightMm))
            return photoAspect >= 1.0 ? (l / s) : (s / l)
        }()
        let ratio = max(0.25, min(3.0, edit.targetAspect(overlayAspect: ovAspect, paperAspect: paperAspect, photoAspect: photoAspect, paperIsTwoUp: paper.twoUp)))
        let targetSize: CGSize = ratio >= 1.0
            ? CGSize(width: maxDim, height: max(1, (maxDim / ratio).rounded()))
            : CGSize(width: max(1, (maxDim * ratio).rounded()), height: maxDim)

        let fmt = UIGraphicsImageRendererFormat.default()
        fmt.scale = 1.0
        fmt.opaque = true
        return UIGraphicsImageRenderer(size: targetSize, format: fmt).image { rendererCtx in
            let cgCtx = rendererCtx.cgContext
            UIColor.white.setFill()
            rendererCtx.fill(CGRect(origin: .zero, size: targetSize))
            PhotoEditRenderer.drawTransformed(adjusted, in: CGRect(origin: .zero, size: targetSize), ctx: cgCtx, edit: edit)
            ovImg?.draw(in: CGRect(origin: .zero, size: targetSize))
        }
    }

    func renderBakedEditJpeg(sourceUrl: URL, edit: PhotoEdit, maxDim: CGFloat = 3600) -> Data? {
        guard let src = loadUprightImage(url: sourceUrl, maxPixelSize: Int(maxDim)) else { return nil }
        let toned = edit.hasToneEdits ? PhotoEditRenderer.bakeTone(image: src, edit: edit) : src
        guard edit.hasCropEdits else { return toned.jpegData(compressionQuality: 0.96) }
        let photoAspect = toned.size.width / max(1, toned.size.height)
        let ratio = max(0.25, min(3.0, edit.targetAspect(overlayAspect: nil, paperAspect: photoAspect, photoAspect: photoAspect)))
        let longSide = min(maxDim, max(toned.size.width, toned.size.height))
        let targetSize = ratio >= 1.0
            ? CGSize(width: longSide, height: max(1, (longSide / ratio).rounded()))
            : CGSize(width: max(1, (longSide * ratio).rounded()), height: longSide)
        let fmt = UIGraphicsImageRendererFormat.default()
        fmt.scale = 1.0
        fmt.opaque = true
        let img = UIGraphicsImageRenderer(size: targetSize, format: fmt).image { rctx in
            UIColor.white.setFill()
            rctx.fill(CGRect(origin: .zero, size: targetSize))
            PhotoEditRenderer.drawTransformed(toned, in: CGRect(origin: .zero, size: targetSize), ctx: rctx.cgContext, edit: edit)
        }
        return img.jpegData(compressionQuality: 0.96)
    }

    func composePhotoJpeg(sourceUrl: URL, paper: PaperSize, edit: PhotoEdit, overlayPath: String) -> Data? {
        // High-res 3600px decode so 4x6, 5x7, A4 & Epson L8050 720dpi prints look razor sharp!
        guard let src = loadUprightImage(url: sourceUrl, maxPixelSize: 3600) else { return nil }
        let adjusted = edit.hasToneEdits ? PhotoEditRenderer.bakeTone(image: src, edit: edit) : src
        let hasOv = !overlayPath.isEmpty && FileManager.default.fileExists(atPath: overlayPath)
        let ovImg = hasOv ? UIImage(contentsOfFile: overlayPath) : nil

        let fmt = UIGraphicsImageRendererFormat.default()
        fmt.scale = 1.0
        fmt.opaque = true

        if paper.isReceipt {
            let rW = paper.widthMm <= 60.0 ? 384 : 576
            let photoRatio = adjusted.size.width / max(1, adjusted.size.height)
            let ovRatio = ovImg.map { $0.size.width / max(1, $0.size.height) }
            let wantRatio = max(0.35, min(2.5, edit.targetAspect(overlayAspect: ovRatio, paperAspect: photoRatio, photoAspect: photoRatio, paperIsTwoUp: false)))
            let rH = max(200, min(1400, Int((CGFloat(rW) / wantRatio).rounded())))
            let recRect = CGRect(x: 0, y: 0, width: CGFloat(rW), height: CGFloat(rH))
            let recImg = UIGraphicsImageRenderer(size: recRect.size, format: fmt).image { rctx in
                UIColor.white.setFill()
                rctx.fill(recRect)
                PhotoEditRenderer.drawTransformed(adjusted, in: recRect, ctx: rctx.cgContext, edit: edit)
                ovImg?.draw(in: recRect)
            }
            return recImg.jpegData(compressionQuality: 0.96)
        }

        let dpi: Double = 300.0
        var outW = max(600, min(2480, Int((min(paper.widthMm, paper.heightMm) / 25.4 * dpi).rounded())))
        var outH = max(900, min(3508, Int((max(paper.widthMm, paper.heightMm) / 25.4 * dpi).rounded())))

        if !paper.twoUp {
            let rotSwapped = (((edit.rotate90 % 360) + 360) % 360) == 90 || (((edit.rotate90 % 360) + 360) % 360) == 270
            let effW = rotSwapped ? adjusted.size.height : adjusted.size.width
            let effH = rotSwapped ? adjusted.size.width : adjusted.size.height
            let wantLand = ovImg != nil ? (ovImg!.size.width > ovImg!.size.height) : (effW > effH)
            if wantLand && outH > outW { swap(&outW, &outH) }
            else if !wantLand && outW > outH { swap(&outW, &outH) }
        }

        if paper.twoUp {
            let stripW = CGFloat(outW / 2)
            let stripH = CGFloat(outH)
            let stripRect = CGRect(x: 0, y: 0, width: stripW, height: stripH)
            let stripImg = UIGraphicsImageRenderer(size: CGSize(width: stripW, height: stripH), format: fmt).image { rctx in
                UIColor.white.setFill()
                rctx.fill(stripRect)
                PhotoEditRenderer.drawTransformed(adjusted, in: stripRect, ctx: rctx.cgContext, edit: edit)
                if let ov = ovImg, ov.size.width < ov.size.height * 0.55 {
                    ov.draw(in: stripRect)
                }
            }
            let sheetRect = CGRect(x: 0, y: 0, width: CGFloat(outW), height: stripH)
            let sheet = UIGraphicsImageRenderer(size: sheetRect.size, format: fmt).image { rctx in
                UIColor.white.setFill()
                rctx.fill(sheetRect)
                stripImg.draw(in: CGRect(x: 0, y: 0, width: stripW, height: stripH))
                stripImg.draw(in: CGRect(x: stripW, y: 0, width: stripW, height: stripH))
                if let ov = ovImg, ov.size.width >= ov.size.height * 0.55 {
                    ov.draw(in: sheetRect)
                }
            }
            return sheet.jpegData(compressionQuality: 0.96)
        }

        let fullRect = CGRect(x: 0, y: 0, width: CGFloat(outW), height: CGFloat(outH))
        let drawRect: CGRect
        if ovImg == nil && edit.aspectKey != "frame" {
            let photoRatio = adjusted.size.width / max(1, adjusted.size.height)
            let sheetRatio = fullRect.width / max(1, fullRect.height)
            let wantRatio = max(0.25, min(3.0, edit.targetAspect(overlayAspect: nil, paperAspect: sheetRatio, photoAspect: photoRatio, paperIsTwoUp: false)))
            if abs(wantRatio - sheetRatio) > 0.03 {
                let rw: CGFloat
                let rh: CGFloat
                if sheetRatio > wantRatio {
                    rh = fullRect.height
                    rw = rh * wantRatio
                } else {
                    rw = fullRect.width
                    rh = rw / wantRatio
                }
                drawRect = CGRect(x: (fullRect.width - rw) * 0.5, y: (fullRect.height - rh) * 0.5, width: rw, height: rh)
            } else {
                drawRect = fullRect
            }
        } else {
            drawRect = fullRect
        }
        let full = UIGraphicsImageRenderer(size: fullRect.size, format: fmt).image { rctx in
            UIColor.white.setFill()
            rctx.fill(fullRect)
            PhotoEditRenderer.drawTransformed(adjusted, in: drawRect, ctx: rctx.cgContext, edit: edit)
            ovImg?.draw(in: fullRect)
        }
        return full.jpegData(compressionQuality: 0.96)
    }

    private func loadUprightImage(url: URL, maxPixelSize: Int) -> UIImage? {
        guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
        return UIImage(cgImage: cg)
    }

    // MARK: - Network & Classification Helpers

    private static func same24(_ a: String, _ b: String) -> Bool {
        let pa = a.split(separator: ".")
        let pb = b.split(separator: ".")
        return pa.count == 4 && pb.count == 4 && pa[0] == pb[0] && pa[1] == pb[1] && pa[2] == pb[2]
    }

    private static func looksThermal(_ name: String) -> Bool {
        let s = name.lowercased()
        let keys = ["thermal", "receipt", "pos", "58mm", "80mm", "xprinter", "vozy", "voxy", "tm-t", "tm-m", "tsp", "rongta", "munbyn", "goojprt", "hoin", "peripage", "phomemo", "cat", "c19", "liotog", "mp210", "p50", "g80"]
        return keys.contains { s.contains($0) }
    }

    private static func looksSelphy(_ name: String) -> Bool {
        let s = name.lowercased()
        return s.contains("selphy") || s.contains("cp1500") || s.contains("cp1300") || s.contains("cp1200") || s.contains("cp1000") || s.contains("cp910") || s.contains("qx10")
    }

    private static func sendRawTcp(ip: String, port: UInt16, data: Data) throws {
        guard let nwPort = NWEndpoint.Port(rawValue: port) else {
            throw NSError(domain: "RawPrint", code: -1, userInfo: [NSLocalizedDescriptionKey: "Invalid port"])
        }
        let params = NWParameters.tcp
        params.prohibitedInterfaceTypes = [.cellular]
        let conn = NWConnection(host: NWEndpoint.Host(ip), port: nwPort, using: params)
        let q = DispatchQueue(label: "com.photobooth4u.raw9100")
        let sema = DispatchSemaphore(value: 0)
        var outErr: Error?
        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                conn.send(content: data, isComplete: true, completion: .contentProcessed { err in
                    outErr = err
                    sema.signal()
                })
            case .failed(let err):
                outErr = err
                sema.signal()
            default:
                break
            }
        }
        conn.start(queue: q)
        if sema.wait(timeout: .now() + 25.0) == .timedOut {
            conn.cancel()
            throw NSError(domain: "RawPrint", code: -2, userInfo: [NSLocalizedDescriptionKey: "Thermal printer timed out on \(ip):\(port)"])
        }
        conn.cancel()
        if let e = outErr { throw e }
    }

    private static func lanGet(_ urlStr: String, pin: String, timeout: TimeInterval) -> (Int, String) {
        guard let url = URL(string: urlStr) else { return (0, "") }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.httpMethod = "GET"
        if !pin.isEmpty { req.setValue(pin, forHTTPHeaderField: "X-PB-Pin") }
        let cfg = URLSessionConfiguration.ephemeral
        cfg.allowsCellularAccess = false
        let sess = URLSession(configuration: cfg)
        let sema = DispatchSemaphore(value: 0)
        var code = 0
        var body = ""
        let task = sess.dataTask(with: req) { d, r, _ in
            if let http = r as? HTTPURLResponse { code = http.statusCode }
            if let d = d { body = String(data: d, encoding: .utf8) ?? "" }
            sema.signal()
        }
        task.resume()
        _ = sema.wait(timeout: .now() + timeout + 1.0)
        task.cancel()
        sess.finishTasksAndInvalidate()
        return (code, body)
    }

    private static func lanPost(_ urlStr: String, jsonBody: String, pin: String, timeout: TimeInterval) -> (Int, String) {
        guard let url = URL(string: urlStr) else { return (0, "Invalid URL") }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        req.httpMethod = "POST"
        if !pin.isEmpty { req.setValue(pin, forHTTPHeaderField: "X-PB-Pin") }
        if !jsonBody.isEmpty {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = Data(jsonBody.utf8)
        }
        let cfg = URLSessionConfiguration.ephemeral
        cfg.allowsCellularAccess = false
        let sess = URLSession(configuration: cfg)
        let sema = DispatchSemaphore(value: 0)
        var code = 0
        var body = ""
        let task = sess.dataTask(with: req) { d, r, err in
            if let http = r as? HTTPURLResponse { code = http.statusCode }
            if let d = d { body = String(data: d, encoding: .utf8) ?? "" }
            else if let err = err { body = err.localizedDescription }
            sema.signal()
        }
        task.resume()
        _ = sema.wait(timeout: .now() + timeout + 1.0)
        task.cancel()
        sess.finishTasksAndInvalidate()
        return (code, body)
    }

    private func notifyChanged() {
        DispatchQueue.main.async { [weak self] in
            self?.onStateChanged?()
        }
    }
}

// MARK: - ESC/POS & Cat Printer Thermal Rasterizer (iOS)

enum RovingReceiptRaster {

    /// Floyd-Steinberg dithered 1-bit monochrome raster for standard ESC/POS 58mm (384 dots) & 80mm (576 dots) thermal printers.
    static func encodeEscPos(jpegData: Data, widthDots: Int = 576) -> Data? {
        guard let (bits, widthBytes, height) = rasterizeMono(jpegData: jpegData, widthDots: widthDots) else { return nil }
        var out = Data()
        out.append(contentsOf: [0x1B, 0x40])               // ESC @ init
        out.append(contentsOf: [0x1B, 0x61, 0x01])         // center align

        // Send in 128-row GS v 0 bands so small thermal buffers never overflow
        let bandMax = 128
        var y = 0
        while y < height {
            let bh = min(bandMax, height - y)
            out.append(contentsOf: [
                0x1D, 0x76, 0x30, 0x00,
                UInt8(widthBytes & 0xFF), UInt8((widthBytes >> 8) & 0xFF),
                UInt8(bh & 0xFF), UInt8((bh >> 8) & 0xFF)
            ])
            let start = y * widthBytes
            out.append(contentsOf: bits[start..<(start + bh * widthBytes)])
            y += bh
        }
        out.append(contentsOf: [0x1B, 0x64, 0x04])         // feed 4 lines
        out.append(contentsOf: [0x1D, 0x56, 0x42, 0x10])   // partial cut
        return out
    }

    /// Cat / FunPrint / LIOTOG C19 BLE thermal protocol (384 dots wide, 48 bytes/row, CRC8 packet framing).
    static func encodeCatPrinter(jpegData: Data, widthDots: Int = 384) -> Data? {
        guard let (bits, widthBytes, height) = rasterizeMono(jpegData: jpegData, widthDots: 384, lsbFirst: true) else { return nil }
        var out = Data()
        func pkt(_ cmd: UInt8, _ payload: [UInt8]) {
            var p: [UInt8] = [0x51, 0x78, cmd, 0x00, UInt8(payload.count & 0xFF), UInt8((payload.count >> 8) & 0xFF)]
            p.append(contentsOf: payload)
            p.append(crc8(payload))
            p.append(0xFF)
            out.append(contentsOf: p)
        }
        pkt(0xA4, [0x33])            // quality / energy
        pkt(0xAF, [0x00, 0x00])      // heat time
        pkt(0xA6, [0xAA, 0x55, 0x17, 0x38, 0x44, 0x5F, 0x5F, 0x5F, 0x44, 0x38, 0x2C]) // lattice start
        for y in 0..<height {
            let start = y * widthBytes
            pkt(0xA2, Array(bits[start..<(start + widthBytes)]))
        }
        pkt(0xA1, [0x48, 0x00])      // feed paper
        pkt(0xA6, [0xAA, 0x55, 0x17, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x17]) // lattice end
        return out
    }

    /// TSPL2 label printer protocol (Qirui QR-368BT / AiYin / Beeprt, 203 dpi = 8 dots/mm, continuous GAP 0 mm,0 mm).
    static func encodeTspl(jpegData: Data, widthDots: Int = 576) -> Data? {
        guard let (bits, widthBytes, height) = rasterizeMono(jpegData: jpegData, widthDots: widthDots) else { return nil }
        var out = Data()
        let wMm = max(1, widthBytes)
        let maxPageH = 1600
        var y = 0
        while y < height {
            let pageH = min(maxPageH, height - y)
            let hMm = max(1, (pageH + 7) / 8)
            let header = "SIZE \(wMm) mm,\(hMm) mm\r\nREFERENCE 0,0\r\nGAP 0 mm,0 mm\r\nOFFSET 0 mm\r\nCLS\r\nBITMAP 0,0,\(widthBytes),\(pageH),0,"
            out.append(contentsOf: header.utf8)
            let start = y * widthBytes
            let end = start + pageH * widthBytes
            // TSPL2 BITMAP uses 0 = black printed dot, 1 = white unprinted dot.
            for i in start..<end {
                out.append(bits[i] ^ 0xFF)
            }
            out.append(contentsOf: "\r\nPRINT 1,1\r\n".utf8)
            y += pageH
        }
        out.append(contentsOf: "FEED 96\r\n".utf8)
        return out
    }

    private static func rasterizeMono(jpegData: Data, widthDots: Int, lsbFirst: Bool = false) -> ([UInt8], Int, Int)? {
        guard let img = UIImage(data: jpegData), let cg = img.cgImage else { return nil }
        let w = (widthDots / 8) * 8
        let h = max(32, min(2000, Int((Double(cg.height) * Double(w) / max(1.0, Double(cg.width))).rounded())))
        var gray = [UInt8](repeating: 255, count: w * h)
        let cs = CGColorSpaceCreateDeviceGray()
        guard let ctx = CGContext(data: &gray, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: cs, bitmapInfo: 0) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))

        var err = gray.map { Float($0) }
        let widthBytes = w / 8
        var out = [UInt8](repeating: 0, count: widthBytes * h)

        for y in 0..<h {
            let rowOff = y * w
            for x in 0..<w {
                let old = err[rowOff + x]
                let black = old < 128.0
                let newVal: Float = black ? 0.0 : 255.0
                let q = old - newVal
                if black {
                    let byteIdx = y * widthBytes + (x >> 3)
                    let bit = lsbFirst ? UInt8(1 << (x & 7)) : UInt8(0x80 >> (x & 7))
                    out[byteIdx] |= bit
                }
                if x + 1 < w { err[rowOff + x + 1] += q * 7.0 / 16.0 }
                if y + 1 < h {
                    let nextOff = (y + 1) * w
                    if x > 0 { err[nextOff + x - 1] += q * 3.0 / 16.0 }
                    err[nextOff + x] += q * 5.0 / 16.0
                    if x + 1 < w { err[nextOff + x + 1] += q * 1.0 / 16.0 }
                }
            }
        }
        return (out, widthBytes, h)
    }

    private static func crc8(_ data: [UInt8]) -> UInt8 {
        var crc: UInt8 = 0
        for b in data {
            crc ^= b
            for _ in 0..<8 {
                if (crc & 0x80) != 0 {
                    crc = (crc << 1) ^ 0x07
                } else {
                    crc <<= 1
                }
            }
        }
        return crc
    }
}
