// TEST BUILD ONLY (CI checkout, never released): lets desktop/scripts/e2e-photoman.mjs run the app on the iOS Simulator.
// It swaps in a throwaway licence key (this build cannot accept real licences, release builds cannot accept test ones) and lets
// the test run page code by dropping a file in the app's Documents folder.
//   node ios/scripts/make-test-build.mjs <pub.txt>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'photobooth4u');
const raw = Buffer.from(readFileSync(process.argv[2], 'utf8').trim(), 'base64').subarray(-32);

function edit(file, pairs) {
  const f = join(DIR, file);
  let s = readFileSync(f, 'utf8');
  for (const [from, to, why] of pairs) {
    const hits = (s.match(new RegExp(from.source, 'g')) || []).length;
    if (hits !== 1) { console.error('Test build: ' + file + ' - expected 1 match for ' + why + ', found ' + hits + '.'); process.exit(1); }
    s = s.replace(from, () => to);
  }
  writeFileSync(f, s);
}

edit('AppLicence.swift', [
  [/private static let pubKeyBytes: \[UInt8\] = \[[\s\S]*?\]\r?\n/, 'private static let pubKeyBytes: [UInt8] = [' + [...raw].join(', ') + ']\n', 'the licence key'],
  [/static let serverUrl = "https:\/\/photobooth4u\.netlify\.app"/, 'static let serverUrl = "http://127.0.0.1:1"', 'the server'],
  [/private func store\(_ licText: String\) \{/, 'func testStore(_ t: String) { store(t) }\n\n    private func store(_ licText: String) {', 'the licence store'],
]);
edit('ViewController.swift', [
  [/super\.viewDidLoad\(\)\r?\n\s*PBRunInfo\.start\(\)[^\n]*/, `super.viewDidLoad()
        PBRunInfo.start()
        NSLog("PBTEST mid=%@", AppLicence.shared.machineId())
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? AppLicence.shared.machineId().write(to: docs.appendingPathComponent("pbtest-mid"), atomically: true, encoding: .utf8)
        if let lic = ProcessInfo.processInfo.environment["PBTEST_LIC"] { AppLicence.shared.testStore(lic) }
        Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { [weak self] _ in
            let cmd = docs.appendingPathComponent("pbtest-cmd.js")
            guard let js = try? String(contentsOf: cmd, encoding: .utf8) else { return }
            try? FileManager.default.removeItem(at: cmd)
            self?.webView.evaluateJavaScript(js) { r, e in
                let out: [String: Any] = e == nil ? ["value": r ?? NSNull()] : ["error": String(describing: e!)]
                let data = (try? JSONSerialization.data(withJSONObject: out)) ?? Data("{}".utf8)
                try? data.write(to: docs.appendingPathComponent("pbtest-out.json"), options: .atomic)
            }
        }`, 'the start'],
]);
console.log('iOS test build ready');

// The Simulator has no camera accessories: asking permission for them there stops the app (a real iPad has the call).
{
  const f = join(DIR, 'IccCameraHelper.swift');
  let s = readFileSync(f, 'utf8');
  if (!/self\.browser\.requestContentsAuthorization/.test(s) || !/class IccCameraHelper[^{]*\{/.test(s)) { console.error('Test build: IccCameraHelper.swift changed.'); process.exit(1); }
  s = s.replace(/self\.browser\.request(Contents|Control)Authorization/g, 'self.noAuth')
    .replace(/self\.browser\.(contents|control)AuthorizationStatus/g, 'ICAuthorizationStatus.authorized')
    .replace(/class IccCameraHelper[^{]*\{/, (m) => m + '\n    private func noAuth(_ done: @escaping (ICAuthorizationStatus) -> Void) {}');
  writeFileSync(f, s);
}
console.log('iOS test build: camera accessory permission calls skipped');
