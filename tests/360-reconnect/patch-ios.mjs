// Test copy only. A simulated iPhone never loses its listening socket in the background; a real one can, with no error shown.
// This makes the simulator do the same: on "background" the socket is swapped for one that nobody can reach.
import { readFileSync, writeFileSync } from 'node:fs';
const f = 'ios/photobooth4u/LocalShareServer.swift'; let s = readFileSync(f, 'utf8');
const put = (a, b) => { if (s.split(a).length !== 2) throw new Error('not found once: ' + a); s = s.replace(a, () => b); };
put('    func start() -> UInt16 {\n', `    private lazy var testHook: NSObjectProtocol = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { [weak self] _ in
        guard let self = self else { return }
        self.serverLock.lock()
        let old = self.serverSocket
        self.serverSocket = socket(AF_INET, SOCK_STREAM, 0)
        Darwin.shutdown(old, SHUT_RDWR); Darwin.close(old)
        self.serverLock.unlock()
    }

    func start() -> UInt16 {
        _ = testHook
`);
writeFileSync(f, s);
