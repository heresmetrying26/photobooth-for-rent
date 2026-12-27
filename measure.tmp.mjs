// temp: which photo sizes are seen as cut off when a phone stops reading and is then gone
import http from 'node:http'; import net from 'node:net'; import os from 'node:os'; import { join } from 'node:path'; import { writeFileSync, createReadStream } from 'node:fs';
import { trackGuestPage, pipeStreamSafe } from './desktop/lib/photos.mjs'; import { wifiLog } from './desktop/lib/wifi-log.mjs';
for (const kb of [20, 100, 200, 300, 500, 1000, 3000, 8000]) {
  let line = '(not seen)'; wifiLog.setLogger((m) => { line = m; });
  const f = join(os.tmpdir(), 'm' + kb + '.jpg'); writeFileSync(f, Buffer.alloc(kb * 1024, 7));
  const s = http.createServer((req, res) => { Object.defineProperty(req.socket, 'remoteAddress', { value: '192.168.137.' + (10 + kb % 90), configurable: true }); trackGuestPage(req, res); res.pbSize = kb * 1024; res.writeHead(200, { 'content-length': kb * 1024 }); pipeStreamSafe(createReadStream(f), res); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  await new Promise((r) => { const c = net.connect({ port: s.address().port, host: '127.0.0.1' }, () => { c.pause(); c.write('GET /e/Slug/f/a.jpg HTTP/1.1\r\nHost: x\r\n\r\n'); }); setTimeout(() => { c.resetAndDestroy(); setTimeout(r, 300); }, 2300); });
  console.log(kb + ' KB: ' + line); s.closeAllConnections(); s.close();
}
process.exit(0);
