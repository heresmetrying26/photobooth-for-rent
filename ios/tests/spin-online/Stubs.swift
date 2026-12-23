// Stand-ins for the parts of the app that SpinOnline.swift talks to, so its real code can run in a terminal on a Mac.
import Foundation

let testServer = ProcessInfo.processInfo.environment["PB_TEST_SERVER"] ?? "http://127.0.0.1:8099"
let testRoot = URL(fileURLWithPath: ProcessInfo.processInfo.environment["PB_TEST_ROOT"] ?? NSTemporaryDirectory())

var testAdminMode: String? = nil      // Admin > 360 mode in the licence (nil = a licence from before that setting)

final class AppLicence {
    struct Status { let payload: [String: Any]? }
    static let shared = AppLicence()
    static let serverUrl = testServer
    func currentLicenceString() -> String? { "LICENCE" }
    func machineId() -> String { "ABCD-EFGH-JKLM-NPQR" }
    func status() -> Status { Status(payload: ["feat": ["folderPrefix": "Test360App", "spin360Mode": testAdminMode ?? ""]]) }
    func checkin(force: Bool = false, completion: ((String) -> Void)? = nil) { DispatchQueue.main.async { completion?("ok") } }
}

final class PBLocal {
    struct Folder { let slug: String }
    struct SpinCloudContext { var folderKey = "Test360App"; var standaloneAllowed = true }
    var spinContext = SpinCloudContext()
    static let shared = PBLocal()
    static let internalRoot = testRoot
    func folderBySlug(_ slug: String) -> Folder? { slug == "ev" ? Folder(slug: slug) : nil }
    func dirOf(folder: Folder) -> URL { testRoot.appendingPathComponent(folder.slug) }
    func findFile(in dir: URL, name: String) -> URL? {
        let u = dir.appendingPathComponent(name)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }
}

final class PBBackgroundTask {
    init(name: String) {}
    func end() {}
}
