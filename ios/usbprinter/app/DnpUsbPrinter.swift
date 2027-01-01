import Metal
import UIKit

/// The DNP RX1 on a USB cable, for the booth page. It shows up in the page's printer list the same way a USB DNP does in the
/// Android app (window.__PBNet.list / usbAllow / printDnp), so the page itself needs no change.
/// Only in the "USB printer" build of the iPad app: see ios/usbprinter/README.md.
final class DnpUsbPrinter {
    static let shared = DnpUsbPrinter()
    static let message = "pbUsbDnp"
    // Two ids: the page holds prints for a printer that is not in the list and sends them when it is back, so the line that only
    // explains what to do must not look like the printer.
    private static let printerId = "usb:dnp-rx1", helpId = "usb:dnp-help"

    private let lock = NSLock()
    private var connected = false
    private var watching = false
    private let watchQueue = DispatchQueue(label: "com.photobooth4u.usbprinter")

    static let pageScript = """
    (function(){
      var net = window.__PBNet;
      if (!net || net.printDnp) return;
      function post(m) { window.webkit.messageHandlers.\(message).postMessage(m); }
      net.usbAllow = function(id) { post({ op: 'help' }); return 'asked'; };
      net.printDnp = function(job, id, widthMm, heightMm, copies, pagesJson, optionsJson) {
        post({ op: 'print', job: String(job || ''), widthMm: Number(widthMm) || 0, heightMm: Number(heightMm) || 0,
               copies: Number(copies) || 1, pagesJson: String(pagesJson || '[]'), optionsJson: String(optionsJson || '{}') });
        return 'started';
      };
    })();
    """

    /// USB drivers only run on iPads with an M-series chip, and the chip's name is the only thing that says so. Only used to choose
    /// what the help says: a printer that the driver has found is always offered.
    static let iPadCanPrint: Bool = {
        guard UIDevice.current.userInterfaceIdiom == .pad else { return false }
        return MTLCreateSystemDefaultDevice()?.name.range(of: #"^Apple M\d"#, options: .regularExpression) != nil
    }()

    /// Looks for the printer now and each time it is plugged in or out.
    func start(changed: @escaping () -> Void) {
        lock.lock(); let first = !watching; watching = true; lock.unlock()
        guard first else { return }
        let look = { [weak self] in
            guard let self = self else { return }
            let here = pb_dnp_count() > 0
            self.lock.lock(); let was = self.connected; self.connected = here; self.lock.unlock()
            if here != was { changed() }
        }
        pb_dnp_watch(watchQueue) { [watchQueue] in
            look()
            watchQueue.asyncAfter(deadline: .now() + 1, execute: look)      // a pulled printer can still be counted for a moment
        }
    }

    /// Its line in the printer list. Before the driver is switched on (or without a cable) the line explains what to do when tapped.
    func listEntries() -> [[String: Any]] {
        lock.lock(); let here = connected; lock.unlock()
        let id = here ? Self.printerId : Self.helpId
        var e: [String: Any] = ["id": id, "ip": id, "usb": true]
        for k in ["ipp", "raw", "escpr", "epsonL", "escp2", "canon", "selphy", "noDriver", "borderless", "bcap"] { e[k] = false }
        for k in ["qualities", "colorModes", "mediaTypes"] { e[k] = [Any]() }
        e["name"] = here ? "DNP DS-RX1 (USB)" : "DNP RX1 by USB cable"
        e["dnp"] = here
        e["dnpModel"] = here ? "DS-RX1" : ""
        e["needsPermission"] = !here
        e["vid"] = here ? 4931 : 0
        e["pid"] = here ? 5 : 0
        return [e]
    }

    /// A message from the page. `done` gets the job and nil, or the job and what went wrong.
    func handle(_ body: [String: Any], on queue: DispatchQueue, over screen: UIViewController, done: @escaping (String, String?) -> Void) {
        guard (body["op"] as? String) == "print" else { help(over: screen); return }
        let job = (body["job"] as? String) ?? ""
        guard !job.isEmpty else { return }
        let bg = PBBackgroundTask(name: "pb4u-usb-print")      // keep sending if the iPad leaves the app for a moment
        queue.async {
            defer { bg.end() }
            do {
                try self.print(body)
                done(job, nil)
            } catch let f as DnpJob.Failure {
                done(job, f.message)
            } catch {
                done(job, error.localizedDescription)
            }
        }
    }

    private func print(_ body: [String: Any]) throws {
        func json(_ key: String) -> Any? {
            (body[key] as? String).flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) }
        }
        guard let pages = json("pagesJson") as? [String], !pages.isEmpty else { throw DnpJob.Failure("Nothing to print.") }
        let options = json("optionsJson") as? [String: Any] ?? [:]
        let cable = try UsbCable()        // first, so a missing printer is said at once
        let jobs: [Data] = try pages.map { page in
            try autoreleasepool {
                let b64 = page.hasPrefix("data:") ? page.drop { $0 != "," }.dropFirst() : page[...]
                guard let picture = Data(base64Encoded: String(b64), options: .ignoreUnknownCharacters) else {
                    throw DnpJob.Failure("Could not read the picture to print.")
                }
                return try DnpJob.build(picture: picture,
                                        widthMm: (body["widthMm"] as? NSNumber)?.doubleValue ?? 0,
                                        heightMm: (body["heightMm"] as? NSNumber)?.doubleValue ?? 0,
                                        copies: (body["copies"] as? NSNumber)?.intValue ?? 1,
                                        matte: (options["media"] as? String) == "matte",
                                        stripCut: (options["stripCut"] as? Bool) ?? false,
                                        adjust: DnpJob.ColorAdjust(options))
            }
        }
        try DnpPrinter(cable: cable).run(jobs)
    }

    private func help(over screen: UIViewController) {
        let can = Self.iPadCanPrint
        let alert = UIAlertController(
            title: can ? "Turn on the DNP printer" : "This iPad can't print by cable",
            message: can
                ? "1. Tap Open Settings, then Drivers, and turn on photobooth4u DNP printer. If Drivers is not there, look in Settings > General > Drivers.\n\n2. Switch the printer on and plug its USB cable into the iPad. If it was already plugged in, unplug it and plug it in again.\n\n3. Come back here and choose DNP DS-RX1."
                : "A USB printer needs an iPad Pro or iPad Air with an M1 chip or newer, on iPadOS 16 or later. On this iPad, use the Laptop Print Station or a DNP WCM Plus.",
            preferredStyle: .alert)
        if can, let url = URL(string: UIApplication.openSettingsURLString) {
            alert.addAction(UIAlertAction(title: "Open Settings", style: .default) { _ in UIApplication.shared.open(url) })
        }
        alert.addAction(UIAlertAction(title: can ? "Close" : "OK", style: .cancel))
        (screen.presentedViewController ?? screen).present(alert, animated: true)
    }
}

/// The real cable: the driver extension, through DnpUsbLink.
private final class UsbCable: DnpCable {
    private var connection: UInt32 = 0
    private var buffer = [UInt8](repeating: 0, count: pb_dnp_max_receive())
    let maxSend = pb_dnp_max_send()

    init() throws {
        let ret = pb_dnp_open(&connection)
        if ret != 0 {
            throw DnpJob.Failure("The DNP printer is not connected. Check that it is on, its USB cable is in, and its driver is turned on in iPad Settings. (\(Self.code(ret)))")
        }
    }
    deinit { pb_dnp_close(connection) }

    func send(_ bytes: UnsafeRawBufferPointer, timeoutMs: UInt32) throws -> Int {
        var moved: UInt32 = 0
        guard let start = bytes.baseAddress else { return 0 }
        let ret = pb_dnp_send(connection, start, bytes.count, timeoutMs, &moved)
        if ret != 0 { throw DnpJob.Failure("The DNP printer stopped answering. Check the cable, turn the printer off and on, then try again. (\(Self.code(ret)))") }
        return Int(moved)
    }

    func receive(timeoutMs: UInt32) -> Data {
        var moved: UInt32 = 0
        _ = pb_dnp_receive(connection, &buffer, buffer.count, timeoutMs, &moved)
        return Data(buffer.prefix(Int(moved)))
    }

    private static func code(_ ret: Int32) -> String { String(format: "code %08x", UInt32(bitPattern: ret)) }
}
