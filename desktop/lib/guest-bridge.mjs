// Tablet Guest Screen + Camera Bridge (Android / Huawei MatePad Pro over USB Tethering, ADB, or Wi-Fi).
//
// Shares the desktop share HTTP server (port 47777+) so nothing extra has to bind a new port:
//   - Tablet native Camera2 opens a WebSocket to  ws://<laptop>:<port>/bridge/<token>/ws?role=cam
//     and streams live JPEG preview frames (binary) + uploads full-res still JPEGs to
//     POST /bridge/<token>/cam/shot?id=<reqId>.
//   - Tablet WebView opens http://<laptop>:<port>/bridge/<token>/guest and connects over WebSocket to
//     ws://<laptop>:<port>/bridge/<token>/ws?role=guest for real-time Guest Screen state, ticks,
//     flashes, QR codes, print buttons/copies modal, and guest touch actions back to the laptop.
//   - Laptop renderer reads live preview frames at http://127.0.0.1:<port>/bridge-local/frame,
//     fires full-res tablet captures at POST http://127.0.0.1:<port>/bridge-local/capture, and
//     pushes binary media (result photo, welcome poster, brand logo, layout thumbs) to
//     POST http://127.0.0.1:<port>/bridge-local/media/<slot>.
import { createHash, randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_PAYLOAD = 8 * 1024 * 1024;
const MAX_HTTP_BODY = 32 * 1024 * 1024;
export const MAX_MEDIA_ITEMS = 60;
export const MAX_MEDIA_BYTES = 160 * 1024 * 1024;
export const MAX_WS_BUFFERED = 4 * 1024 * 1024;
const VIRTUAL_IFACE = /(vEthernet|VirtualBox|VMware|Hyper-V|docker|br-|veth|utun|awdl|llw|bridge|ZeroTier|Tailscale|Loopback|vboxnet|WSL|WireGuard|NordLynx|OpenVPN|TAP-Windows|CloudflareWARP|ProtonVPN|\bwg\d+\b|\btun\d+\b)/i;

let cfg = {
  getPort: () => 0,
  onStatus: () => { },
  onAction: () => { },
  logger: () => { }
};

let token = randomBytes(8).toString('hex');
let tokenFile = '';
let camSocket = null;
const guestSockets = new Set();
let hbTimer = null;

const WS_HB_MS = 5000;    // the guest screen takes a link that stays quiet for 18 s for dead (see its watchdog), so a few may get lost
const WS_STALE_MS = 35000;

function ensureHeartbeat() {
  if (hbTimer) return;
  hbTimer = setInterval(() => {
    const now = Date.now();
    if (camSocket) {
      if (camSocket.destroyed) {
        camSocket = null;
      } else if (camSocket._pbSeenAt && now - camSocket._pbSeenAt > WS_STALE_MS) {
        wsClose(camSocket, 1001, 'heartbeat timeout');
      } else {
        wsSendFrame(camSocket, 0x9, Buffer.alloc(0));
      }
    }
    for (const s of [...guestSockets]) {
      if (s.destroyed) {
        guestSockets.delete(s);
      } else if (s._pbSeenAt && now - s._pbSeenAt > WS_STALE_MS) {
        wsClose(s, 1001, 'heartbeat timeout');
      } else {
        wsSendFrame(s, 0x9, Buffer.alloc(0));
        wsSendJson(s, { type: 'hb' });
      }
    }
    if (!camSocket && guestSockets.size === 0) {
      clearInterval(hbTimer);
      hbTimer = null;
    }
  }, WS_HB_MS);
  if (typeof hbTimer.unref === 'function') hbTimer.unref();
}

const camState = {
  connected: false,
  deviceName: '',
  cameras: [],
  facing: 'front',
  width: 0,
  height: 0,
  latestFrame: null,
  frameSeq: 0,
  frameAt: 0
};

let lastStateMsg = null;
const mediaStore = new Map(); // slot -> { type, buf, seq } (insertion order = LRU, newest last)
let mediaBytes = 0;
let maxMediaBytes = MAX_MEDIA_BYTES;
let maxWsBuffered = MAX_WS_BUFFERED;
let mediaSeq = Date.now();   // goes into each picture's ?v=; starts at the clock so a restarted laptop never reuses an address the tablet kept
const pendingShots = new Map(); // reqId -> { resolve, reject, timer }
const frameWaiters = new Set(); // resolve functions waiting for next frame

function log(msg) {
  try { cfg.logger('[bridge] ' + msg); } catch { /* ignore */ }
}

// The pairing code is kept on disk (options.tokenFile), so a paired tablet reconnects by itself when the laptop app starts again
// (a freeze or crash restart, or the operator closing and reopening it). Before, every start made a new code: the tablet kept
// knocking with the old one, was refused, and sat on its last picture with "Reconnecting to laptop…" until the QR code was
// scanned again (client report 2026-12-15: app closed itself during an event, then the tablet guest screen hung).
// "New pairing code" in Setup (renewBridgeToken) still makes a new one, and saves that.
const TOKEN_RE = /^[A-Za-z0-9_-]{6,64}$/;
function loadSavedToken(file) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    const t = j && typeof j.token === 'string' ? j.token : '';
    return TOKEN_RE.test(t) ? t : '';
  } catch { return ''; }
}
function saveToken(file, t) {
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    writeFileSync(tmp, JSON.stringify({ token: t, savedAt: new Date().toISOString() }), 'utf8');
    renameSync(tmp, file);
  } catch (e) { log('could not save the pairing code: ' + ((e && e.message) || e)); }
}

export function initBridge(options = {}) {
  cfg = {
    getPort: typeof options.getPort === 'function' ? options.getPort : () => 0,
    onStatus: typeof options.onStatus === 'function' ? options.onStatus : () => { },
    onAction: typeof options.onAction === 'function' ? options.onAction : () => { },
    logger: typeof options.logger === 'function' ? options.logger : () => { }
  };
  lastStateMsg = null;
  maxMediaBytes = (Number.isFinite(Number(options.maxMediaBytes)) && Number(options.maxMediaBytes) > 0) ? Number(options.maxMediaBytes) : MAX_MEDIA_BYTES;
  maxWsBuffered = (Number.isFinite(Number(options.maxWsBuffered)) && Number(options.maxWsBuffered) > 0) ? Number(options.maxWsBuffered) : MAX_WS_BUFFERED;
  tokenFile = typeof options.tokenFile === 'string' ? options.tokenFile : '';
  if (tokenFile) {
    const saved = loadSavedToken(tokenFile);
    if (saved) token = saved;
    else saveToken(tokenFile, token);
  }
}

export function allBridgeUrls(nets = networkInterfaces()) {
  const port = Number(cfg.getPort()) || 0;
  if (!port) return [];
  const cands = [];
  for (const [name, list] of Object.entries(nets || {})) {
    for (const a of list || []) {
      if (a.internal || (a.family !== 'IPv4' && a.family !== 4)) continue;
      if (/^169\.254\./.test(a.address)) continue;
      // Dummy loopback subnet created by hotspot.mjs so Windows Mobile Hotspot can start offline.
      // Exclude by IP too so an unrenamed "Ethernet 2" loopback never hijacks primaryUrl.
      if (/^10\.254\.254\./.test(a.address)) continue;
      let score = 0;
      let kind = 'LAN';
      if (/rndis|usb|tether|remote ndis/i.test(name)) { score += 10; kind = 'USB Tether'; }
      else if (/^192\.168\.137\./.test(a.address)) { score += 8; kind = 'Hotspot'; }
      else if (/^(wi-?fi|wlan|en0|en1|wireless|local area connection\*)/i.test(name)) { score += 6; kind = 'Wi-Fi'; }
      // Windows names an Android phone or tablet in USB-tethering mode just "Ethernet 3" (its driver is called Remote NDIS), so the name
      // alone cannot tell it from a wired network. A numbered Ethernet adapter on a private address is listed first: either way it is
      // a cable, steadier than the venue's Wi-Fi, and the tablet takes the first address that answers.
      else if (/^ethernet \d+$/i.test(name)) { score += 11; kind = 'USB tether / Ethernet'; }
      else if (/^ethernet/i.test(name)) { score += 5; kind = 'Ethernet / USB'; }
      if (/^192\.168\./.test(a.address)) score += 3;
      else if (/^10\./.test(a.address)) score += 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) score += 1;
      if (VIRTUAL_IFACE.test(name)) {
        if (/^bridge100$/i.test(name) || (/^192\.168\.[23]\./.test(a.address) && /^bridge/i.test(name))) score += 4;
        else continue;
      }
      cands.push({ ip: a.address, name, kind, score, url: 'http://' + a.address + ':' + port + '/bridge/' + token });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  return cands;
}

// The laptop address a connected tablet came in on (so Setup can say "over Wi-Fi" or "over the USB cable").
function socketVia(socket) {
  return String((socket && socket.localAddress) || '').replace(/^::ffff:/, '');
}
function socketRemote(socket) {
  return String((socket && socket.remoteAddress) || '').replace(/^::ffff:/, '');
}
export function hasHotspotBridgeClient() {
  const isHs = (ip) => /^192\.168\.137\.(?!1$)\d+$/.test(ip);
  if (camSocket && !camSocket.destroyed && isHs(socketRemote(camSocket))) return true;
  for (const s of guestSockets) {
    if (s && !s.destroyed && isHs(socketRemote(s))) return true;
  }
  return false;
}

export function getBridgeInfo() {
  const port = Number(cfg.getPort()) || 0;
  const addresses = allBridgeUrls();
  let viaIp = '';
  if (camSocket && !camSocket.destroyed) viaIp = socketVia(camSocket);
  else if (guestSockets.size > 0) viaIp = socketVia([...guestSockets][0]);
  const viaHit = viaIp ? addresses.find((x) => x.ip === viaIp) : null;
  const via = viaIp ? { ip: viaIp, kind: viaIp === '127.0.0.1' ? 'USB cable (ADB)' : (viaHit ? viaHit.kind : 'LAN') } : null;
  const adbUrl = port ? 'http://127.0.0.1:' + port + '/bridge/' + token : null;
  const primaryUrl = addresses.length ? addresses[0].url : adbUrl;
  return {
    token,
    port,
    primaryUrl,
    adbUrl,
    addresses: addresses.map((x) => ({ ip: x.ip, name: x.name, kind: x.kind, url: x.url })),
    connected: camState.connected || guestSockets.size > 0,
    via,
    camConnected: camState.connected,
    guestConnected: guestSockets.size > 0,
    guestCount: guestSockets.size,
    deviceName: camState.deviceName || (guestSockets.size > 0 ? 'Tablet' : ''),
    cameras: camState.cameras,
    facing: camState.facing,
    width: camState.width,
    height: camState.height,
    frameSeq: camState.frameSeq,
    frameAt: camState.frameAt
  };
}

function notifyStatus() {
  try { cfg.onStatus(getBridgeInfo()); } catch { /* ignore */ }
}

export function renewBridgeToken() {
  token = randomBytes(8).toString('hex');
  saveToken(tokenFile, token);
  try { if (camSocket) wsClose(camSocket, 1000, 'token renewed'); } catch { /* ignore */ }
  for (const s of [...guestSockets]) {
    try { wsClose(s, 1000, 'token renewed'); } catch { /* ignore */ }
  }
  camState.connected = false;
  camState.latestFrame = null;
  notifyStatus();
  return getBridgeInfo();
}

// ---------- minimal RFC-6455 WebSocket implementation ----------
function wsSendFrame(socket, opcode, payloadBuf) {
  if (!socket || socket.destroyed || !socket.writable) return false;
  // Drop non-close frames when a slow/half-open tablet socket already has megabytes queued in RAM.
  if (opcode !== 0x8 && Number(socket.writableLength) > maxWsBuffered) return false;
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf || ''), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  try {
    socket.write(Buffer.concat([header, payload]));
    return true;
  } catch {
    return false;
  }
}

function wsSendJson(socket, obj) {
  return wsSendFrame(socket, 0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
}

function wsClose(socket, code = 1000, reason = '') {
  if (!socket || socket.destroyed) return;
  try {
    const r = Buffer.from(String(reason || '').slice(0, 100), 'utf8');
    const b = Buffer.allocUnsafe(2 + r.length);
    b.writeUInt16BE(code, 0);
    r.copy(b, 2);
    wsSendFrame(socket, 0x8, b);
  } catch { /* ignore */ }
  try { socket.end(); } catch { /* ignore */ }
  const kill = setTimeout(() => { try { if (!socket.destroyed) socket.destroy(); } catch { /* ignore */ } }, 1000);
  if (typeof kill.unref === 'function') kill.unref();
}

// Copy a masked WebSocket payload out of `buf` (mask at `off`, data after it) and XOR the mask off. Whole 32-bit words
// at a time (about 3x faster than one byte per loop turn); the last 0-3 bytes and any unaligned buffer go byte by byte.
function unmaskPayload(buf, off, len) {
  const payload = Buffer.allocUnsafe(len);
  buf.copy(payload, 0, off + 4, off + 4 + len);
  const m0 = buf[off], m1 = buf[off + 1], m2 = buf[off + 2], m3 = buf[off + 3];
  let i = 0;
  if (len >= 64 && (payload.byteOffset & 3) === 0) {
    const word = new Uint32Array(Uint8Array.of(m0, m1, m2, m3).buffer)[0];   // same byte order as the view below
    const v = new Uint32Array(payload.buffer, payload.byteOffset, len >>> 2);
    for (let k = 0; k < v.length; k++) v[k] ^= word;
    i = v.length << 2;
  }
  const mask = [m0, m1, m2, m3];
  for (; i < len; i++) payload[i] ^= mask[i & 3];
  return payload;
}

function attachWsReader(socket, onMessage, onDone) {
  let buf = Buffer.alloc(0);
  let fragOpcode = 0;
  let fragChunks = [];
  let fragLen = 0;

  // A large camera frame arrives in many 16-64 KB network chunks. Re-joining the whole pending buffer on every chunk
  // copies it again and again (a 6 MB frame took ~125 ms of frozen main thread). Once a frame's size is known, hold its
  // chunks in a list and join them once, when the last one arrives.
  let inChunks = [];
  let inHave = 0;
  let pendingNeed = 0;
  socket._pbSeenAt = Date.now();
  socket.on('data', (chunk) => {
    socket._pbSeenAt = Date.now();
    if (pendingNeed) {
      inChunks.push(chunk);
      inHave += chunk.length;
      if (inHave < pendingNeed) return;
      buf = Buffer.concat(inChunks, inHave);
      inChunks = []; inHave = 0; pendingNeed = 0;
    } else {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    }
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        const hi = buf.readUInt32BE(2);
        const lo = buf.readUInt32BE(6);
        if (hi !== 0 || lo > MAX_WS_PAYLOAD) { wsClose(socket, 1009, 'too big'); return; }
        len = lo;
        off = 10;
      }
      if (len > MAX_WS_PAYLOAD) { wsClose(socket, 1009, 'too big'); return; }
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) {
        if (need > 65536) { pendingNeed = need; inChunks = [buf]; inHave = buf.length; buf = Buffer.alloc(0); }
        return;
      }
      let payload;
      if (masked) {
        payload = unmaskPayload(buf, off, len);
      } else {
        payload = Buffer.from(buf.subarray(off, need));
      }
      buf = buf.subarray(need);

      if (opcode === 0x8) { wsClose(socket, 1000); return; }
      if (opcode === 0x9) { wsSendFrame(socket, 0xA, payload); continue; }
      if (opcode === 0xA) continue;

      if (opcode === 0x0) {
        if (!fragOpcode) continue;
        fragLen += payload.length;
        if (fragLen > MAX_WS_PAYLOAD) { wsClose(socket, 1009, 'too big'); return; }
        fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(fragChunks);
          const op = fragOpcode;
          fragOpcode = 0; fragChunks = []; fragLen = 0;
          onMessage(op, full);
        }
      } else if (!fin) {
        fragOpcode = opcode;
        fragChunks = [payload];
        fragLen = payload.length;
      } else {
        onMessage(opcode, payload);
      }
    }
  });

  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    onDone();
  };
  socket.on('close', finish);
  socket.on('end', finish);
  socket.on('error', finish);
}

function handleCamText(msg) {
  let j;
  try { j = JSON.parse(msg); } catch { return; }
  if (!j || typeof j !== 'object') return;
  if (j.type === 'hello') {
    camState.connected = true;
    camState.deviceName = String(j.deviceName || 'Huawei / Android Tablet').slice(0, 80);
    camState.cameras = Array.isArray(j.cameras) ? j.cameras.slice(0, 8) : [];
    camState.facing = j.facing === 'back' ? 'back' : 'front';
    camState.width = Number(j.width) || camState.width;
    camState.height = Number(j.height) || camState.height;
    log('Camera connected: ' + camState.deviceName + ' (' + camState.facing + ')');
    notifyStatus();
    return;
  }
  if (j.type === 'status') {
    if (j.facing) camState.facing = j.facing === 'back' ? 'back' : 'front';
    if (j.width) camState.width = Number(j.width) || camState.width;
    if (j.height) camState.height = Number(j.height) || camState.height;
    notifyStatus();
    return;
  }
  if (j.type === 'shotError' && j.id) {
    const p = pendingShots.get(String(j.id));
    if (p) {
      pendingShots.delete(String(j.id));
      clearTimeout(p.timer);
      p.reject(new Error(String(j.error || 'Tablet camera capture failed')));
    }
  }
}

function pushFrame(buf) {
  if (!buf || !buf.length) return;
  camState.latestFrame = buf;
  camState.frameSeq++;
  camState.frameAt = Date.now();
  if (frameWaiters.size) {
    for (const resolve of [...frameWaiters]) {
      frameWaiters.delete(resolve);
      try { resolve(true); } catch { /* ignore */ }
    }
  }
}

export function attachBridgeUpgrade(httpServer) {
  if (!httpServer) return;
  httpServer.on('upgrade', (req, socket) => {
    const onEarlyErr = () => { try { socket.destroy(); } catch { /* ignore */ } };
    socket.on('error', onEarlyErr);
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { socket.destroy(); return; }
    const m = /^\/bridge\/([A-Za-z0-9_-]{6,64})\/ws\/?$/.exec(url.pathname);
    if (!m || m[1] !== token) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const key = String(req.headers['sec-websocket-key'] || '').trim();
    if (!key) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const role = url.searchParams.get('role') === 'cam' ? 'cam' : 'guest';
    const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
    );
    socket.setNoDelay(true);
    try { socket.setKeepAlive(true, 10000); } catch { /* ignore */ }
    socket._pbSeenAt = Date.now();
    ensureHeartbeat();

    if (role === 'cam') {
      if (camSocket && camSocket !== socket) wsClose(camSocket, 1000, 'replaced');
      camSocket = socket;
      camState.connected = true;
      notifyStatus();
      attachWsReader(socket, (op, payload) => {
        if (op === 0x2) pushFrame(payload);
        else if (op === 0x1) handleCamText(payload.toString('utf8'));
      }, () => {
        if (camSocket === socket) {
          camSocket = null;
          camState.connected = false;
          for (const [id, p] of pendingShots) {
            clearTimeout(p.timer);
            p.reject(new Error('Tablet camera disconnected'));
            pendingShots.delete(id);
          }
          notifyStatus();
        }
      });
    } else {
      guestSockets.add(socket);
      notifyStatus();
      if (lastStateMsg) wsSendJson(socket, lastStateMsg);
      attachWsReader(socket, (op, payload) => {
        if (op !== 0x1) return;
        let j;
        try { j = JSON.parse(payload.toString('utf8')); } catch { return; }
        if (j && j.type === 'action') {
          try { cfg.onAction(j); } catch { /* ignore */ }
        }
      }, () => {
        guestSockets.delete(socket);
        notifyStatus();
      });
    }
  });
}

// ---------- Laptop -> Tablet controls ----------
export function pushBridgeState(state) {
  const msg = { type: 'state', state: state || {} };
  lastStateMsg = msg;
  if (guestSockets.size === 0) return 0;
  const payload = Buffer.from(JSON.stringify(msg), 'utf8');
  for (const s of guestSockets) wsSendFrame(s, 0x1, payload);
  return guestSockets.size;
}

export function sendBridgeEvent(ev) {
  if (!ev || typeof ev !== 'object') return 0;
  if (ev.type === 'state') return pushBridgeState(ev.state);
  if (guestSockets.size === 0) return 0;
  const payload = Buffer.from(JSON.stringify(ev), 'utf8');
  let n = 0;
  for (const s of guestSockets) {
    if (wsSendFrame(s, 0x1, payload)) n++;
  }
  return n;
}

// Immediately tear down detached WebSocket sockets and release cached bridge buffers on server shutdown / relaunch
// (http.Server.closeAllConnections does not close upgraded sockets).
export function closeBridgeSockets() {
  if (hbTimer) { clearInterval(hbTimer); hbTimer = null; }
  const cam = camSocket;
  camSocket = null;
  camState.connected = false;
  camState.latestFrame = null;
  if (cam) { try { cam.destroy(); } catch { /* ignore */ } }
  for (const s of [...guestSockets]) {
    guestSockets.delete(s);
    try { s.destroy(); } catch { /* ignore */ }
  }
  for (const [id, p] of pendingShots) {
    clearTimeout(p.timer);
    pendingShots.delete(id);
    try { p.reject(new Error('Bridge closed')); } catch { /* ignore */ }
  }
  for (const resolve of [...frameWaiters]) {
    frameWaiters.delete(resolve);
    try { resolve(false); } catch { /* ignore */ }
  }
  mediaStore.clear();
  mediaBytes = 0;
}

export function sendCamCommand(cmd) {
  if (!camSocket || camSocket.destroyed) return { ok: false, error: 'Tablet camera not connected' };
  const ok = wsSendJson(camSocket, cmd || {});
  return { ok };
}

async function requestTabletShot(timeoutMs = 15000) {
  if (!camSocket || camSocket.destroyed) {
    throw new Error('Tablet camera is not connected');
  }
  const id = randomBytes(6).toString('hex');
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingShots.delete(id);
      if (camState.latestFrame && Date.now() - camState.frameAt < 2500) {
        resolve(camState.latestFrame);
      } else {
        reject(new Error('Tablet camera timed out taking photo'));
      }
    }, timeoutMs);
    pendingShots.set(id, { resolve, reject, timer });
    if (!wsSendJson(camSocket, { type: 'capture', id })) {
      clearTimeout(timer);
      pendingShots.delete(id);
      reject(new Error('Could not send capture command to tablet'));
    }
  });
}

function readRawBody(req, maxBytes = MAX_HTTP_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(err);
    };
    req.on('data', (c) => {
      if (settled) return;
      total += c.length;
      if (total > maxBytes) {
        fail(new Error('Body too large'));
        try { req.destroy(); } catch { /* ignore */ }
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });
    req.on('error', fail);
    req.on('close', () => { if (!settled && !req.complete) fail(new Error('Request aborted')); });
  });
}

function send(res, status, type, body, extra) {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    ...(extra || {})
  });
  res.end(body);
  return true;
}

function isLoopback(req) {
  const a = String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
  return a === '127.0.0.1' || a === '::1';
}

// ---------- Direct local helpers (used by both Electron /bridge-local and Print Helper /bridge-ctrl) ----------
export async function waitLatestFrame(after = 0, waitMs = 0) {
  const afterSeq = Number(after) || 0;
  const maxWait = Math.min(2000, Math.max(0, Number(waitMs) || 0));
  if (maxWait > 0 && camState.frameSeq <= afterSeq && camState.connected) {
    await new Promise((resolve) => {
      const t = setTimeout(() => { frameWaiters.delete(done); resolve(false); }, maxWait);
      const done = () => { clearTimeout(t); resolve(true); };
      frameWaiters.add(done);
    });
  }
  if (!camState.latestFrame || (afterSeq > 0 && camState.frameSeq <= afterSeq)) {
    return { seq: camState.frameSeq, buf: null };
  }
  return { seq: camState.frameSeq, buf: camState.latestFrame };
}

export async function captureBridgeShot(timeoutMs = 15000) {
  return await requestTabletShot(timeoutMs);
}

export function setBridgeMedia(slot, contentType, buf) {
  const ct = String(contentType || 'application/octet-stream').split(';')[0].trim();
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  const prev = mediaStore.get(slot);
  if (prev) {
    mediaBytes = Math.max(0, mediaBytes - prev.buf.length);
    mediaStore.delete(slot);
  }
  if (data.length) {
    mediaSeq++;
    mediaStore.set(slot, { type: ct, buf: data, seq: mediaSeq });
    mediaBytes += data.length;
    for (const [k, v] of mediaStore) {
      if (mediaStore.size <= MAX_MEDIA_ITEMS && mediaBytes <= maxMediaBytes) break;
      if (k === slot) continue;
      mediaStore.delete(k);
      mediaBytes = Math.max(0, mediaBytes - v.buf.length);
    }
  }
  return { ok: true, seq: mediaSeq, slot };
}

// ---------- HTTP handlers (called from photos.mjs handleShare) ----------
export async function handleBridgeHttp(req, res, url) {
  const p = url.pathname;

  // 1. Loopback-only endpoints used by the laptop's Electron renderer
  if (p.startsWith('/bridge-local/')) {
    if (!isLoopback(req)) return send(res, 403, 'text/plain', 'Loopback only');
    const cors = { 'access-control-allow-origin': '*' };
    if (req.method === 'OPTIONS') {
      return send(res, 204, 'text/plain', '', { ...cors, 'access-control-allow-methods': 'GET,POST', 'access-control-allow-headers': 'content-type' });
    }
    if (p === '/bridge-local/frame' && req.method === 'GET') {
      const { seq, buf } = await waitLatestFrame(url.searchParams.get('after'), url.searchParams.get('wait'));
      if (!buf) {
        return send(res, 204, 'text/plain', '', { ...cors, 'x-pb-seq': String(seq) });
      }
      return send(res, 200, 'image/jpeg', buf, {
        ...cors,
        'x-pb-seq': String(seq),
        'access-control-expose-headers': 'x-pb-seq'
      });
    }
    if (p === '/bridge-local/capture' && req.method === 'POST') {
      try {
        const jpeg = await captureBridgeShot(15000);
        return send(res, 200, 'image/jpeg', jpeg, cors);
      } catch (e) {
        return send(res, 503, 'application/json', JSON.stringify({ ok: false, error: (e && e.message) || 'Capture failed' }), cors);
      }
    }
    const mm = /^\/bridge-local\/media\/([A-Za-z0-9_.:-]{1,80})$/.exec(p);
    if (mm && req.method === 'POST') {
      const slot = mm[1];
      // Start-screen idle videos (welvid_*) can be much bigger than a picture.
      const buf = await readRawBody(req, (/^welvid_/.test(slot) ? 400 : 20) * 1024 * 1024);
      const out = setBridgeMedia(slot, req.headers['content-type'], buf);
      return send(res, 200, 'application/json', JSON.stringify(out), cors);
    }
    return send(res, 404, 'text/plain', 'Not found', cors);
  }

  // 2. Public pairing check & token-protected tablet bridge routes
  const bm = /^\/bridge\/([A-Za-z0-9_-]{6,64})(?:\/(.*))?$/.exec(p);
  if (!bm) return false;
  if (bm[1] !== token) {
    return send(res, 403, 'text/html; charset=utf-8', '<!doctype html><html><body style="font-family:system-ui;text-align:center;padding:40px;background:#0d0c0e;color:#fff"><h2>Bridge pairing expired</h2><p>Scan the new QR code in photobooth4u Setup → Guest screen.</p></body></html>');
  }
  const rest = '/' + String(bm[2] || '').replace(/\/+$/, '');
  const cors = { 'access-control-allow-origin': '*' };

  if (rest === '/hello' && req.method === 'GET') {
    return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({
      ok: true,
      app: 'photobooth4u-bridge',
      port: Number(cfg.getPort()) || 0,
      camConnected: camState.connected,
      guestConnected: guestSockets.size > 0
    }), cors);
  }
  if ((rest === '' || rest === '/' || rest === '/guest') && req.method === 'GET') {
    return send(res, 200, 'text/html; charset=utf-8', guestBridgeHtml(bm[1]));
  }
  if (rest === '/cam/frame' && req.method === 'POST') {
    const buf = await readRawBody(req, 6 * 1024 * 1024);
    if (buf.length) pushFrame(buf);
    return send(res, 200, 'application/json', JSON.stringify({ ok: true, seq: camState.frameSeq }), cors);
  }
  if (rest === '/cam/shot' && req.method === 'POST') {
    const id = String(url.searchParams.get('id') || '');
    const buf = await readRawBody(req, MAX_HTTP_BODY);
    const pending = pendingShots.get(id);
    if (pending) {
      pendingShots.delete(id);
      clearTimeout(pending.timer);
      if (buf.length) pending.resolve(buf);
      else pending.reject(new Error('Empty capture from tablet'));
    }
    return send(res, 200, 'application/json', JSON.stringify({ ok: true, bytes: buf.length }), cors);
  }
  const gm = /^\/media\/([A-Za-z0-9_.:-]{1,80})$/.exec(rest);
  if (gm && req.method === 'GET') {
    const item = mediaStore.get(gm[1]);
    if (!item) return send(res, 404, 'text/plain', 'Not found');
    // Videos: Safari (iPad) only plays a video that is served in parts (Range requests); Chrome seeks and loops better with them too.
    const total = item.buf.length;
    const rm = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
    if (rm && (rm[1] !== '' || rm[2] !== '')) {
      let start, end;
      if (rm[1] === '') { start = Math.max(0, total - Number(rm[2])); end = total - 1; }
      else { start = Number(rm[1]); end = rm[2] === '' ? total - 1 : Math.min(Number(rm[2]), total - 1); }
      if (!(start <= end) || start >= total) {
        return send(res, 416, 'text/plain', '', { 'content-range': 'bytes */' + total, 'accept-ranges': 'bytes' });
      }
      return send(res, 206, item.type, item.buf.subarray(start, end + 1), {
        ...(/^video\//i.test(item.type) ? { 'cache-control': 'private, max-age=86400' } : {}),
        'accept-ranges': 'bytes',
        'content-range': 'bytes ' + start + '-' + end + '/' + total,
        'content-length': String(end - start + 1)
      });
    }
    // The address changes (?v=) when the video or picture does, so the tablet may keep it: without this it downloaded the
    // Result background again for every guest, and the screen showed before the picture did.
    const vidCache = (/^video\//i.test(item.type) || (url.searchParams.get('v') && /^image\//i.test(item.type)))
      ? { 'cache-control': 'private, max-age=86400' } : {};
    return send(res, 200, item.type, item.buf, { 'accept-ranges': 'bytes', 'content-length': String(total), ...vidCache });
  }
  return send(res, 404, 'text/plain', 'Not found');
}

export function guestBridgeHtml(tok) {
  const safeTok = JSON.stringify(String(tok || ''));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>Guest screen</title>
<style>
:root{--bg:#F5F1EA;--ink:#1C1A1E;--dim:#6B666C;--red:#C93D27;--ui-cd-scale:1;--ui-btn-scale:1;--ui-film-scale:1;--ui-filter-scale:1;--ui-cd-opacity:.6;--ui-btn-opacity:1;--ui-film-opacity:1;}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
html,body{margin:0;height:100%;background:transparent;color:var(--ink);font-family:Manrope,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,system-ui,sans-serif;overflow:hidden;user-select:none;}
.g{position:fixed;inset:0;display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:2.4vw;padding:3vh 2.4vw;align-items:center;background:var(--bg);}
.side{height:100%;width:100%;max-width:100%;display:flex;flex-direction:column;justify-content:space-between;align-items:center;text-align:center;gap:2vh;min-width:0;overflow:hidden;}
.logo{display:flex;align-items:center;gap:.7vw;max-width:100%;}
.mark{display:grid;grid-template-columns:1fr 1fr;gap:.25vw;width:2.2vw;height:2.2vw;min-width:22px;min-height:22px;}.mark i{background:var(--ink);border-radius:3px;}.mark i:nth-child(2){background:var(--red);}
.word{display:flex;align-items:flex-start;}.word b{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:clamp(20px,2.4vw,44px);letter-spacing:-.035em;line-height:1;}
.word em{font-style:normal;margin-left:.3vw;padding:.15em .4em .25em;border-radius:.4em;background:var(--red);color:#fff;font-weight:800;font-size:clamp(10px,1vw,19px);line-height:1;transform:rotate(-7deg);}
.ev{font-family:Fraunces,Georgia,serif;font-style:italic;font-size:clamp(18px,2vw,38px);margin:0;max-width:100%;overflow-wrap:anywhere;}.dt{font-weight:700;letter-spacing:.2em;font-size:clamp(10px,.9vw,16px);color:var(--dim);margin:.6vh 0 0;max-width:100%;overflow-wrap:anywhere;}
.msg{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:clamp(22px,2.6vw,52px);line-height:1.1;margin:0;letter-spacing:-.02em;max-width:100%;overflow-wrap:anywhere;}
.sub{font-weight:700;letter-spacing:.24em;text-transform:uppercase;font-size:clamp(10px,.85vw,15px);color:var(--red);margin:1.4vh 0 0;max-width:100%;overflow-wrap:anywhere;}
.frame{position:relative;height:min(94vh,calc(56vw / var(--fa,0.8)));aspect-ratio:var(--fa,0.8);border-radius:18px;overflow:hidden;background:transparent;box-shadow:0 20px 50px rgba(60,40,20,.22);}
body:not(.ps):not(.wel) .frame{max-width:56vw;max-height:94vh;}
.frame video.wvid{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none;z-index:2;background:#000;pointer-events:none;}
.frame img.vremote,.frame img.res{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;}.frame img.vremote{display:none;}.frame img.res{object-fit:contain;background:var(--bg);display:none;z-index:3;}
.guide{position:absolute;z-index:2;display:none;pointer-events:none;box-sizing:border-box;border:2px solid rgba(255,255,255,.85);border-radius:3px;box-shadow:0 0 0 9999px rgba(0,0,0,.62);}
.guide.on{display:block;}
.guide span{position:absolute;left:8px;top:6px;font:800 10px Manrope,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#fff;opacity:.85;text-shadow:0 1px 4px rgba(0,0,0,.6);}
body.ps .guide span{display:none;}
.cd{position:absolute;top:2.5%;right:2%;display:none;align-items:center;justify-content:center;z-index:4;opacity:var(--ui-cd-opacity,.6);}
.cdw{position:relative;width:calc(min(18vh,11vw) * var(--ui-cd-scale,1));aspect-ratio:1/1;display:flex;align-items:center;justify-content:center;}
.cdw svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);}
.cdw .trk{fill:rgba(20,18,22,.5);stroke:rgba(255,255,255,.25);stroke-width:4;}.cdw .bar{fill:none;stroke:var(--red);stroke-width:4;stroke-linecap:round;}
.num{position:relative;color:#fff;font-family:Fraunces,Georgia,serif;font-weight:600;font-size:calc(min(8vh,5vw) * var(--ui-cd-scale,1));line-height:1;text-shadow:0 0 20px rgba(0,0,0,.4);}
.num.word{font-size:calc(min(3vh,1.8vw) * var(--ui-cd-scale,1));letter-spacing:.04em;text-transform:uppercase;}
.cd.pausing,.cd.pausing .cdw{display:none !important;}
.flash{position:fixed;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:90;transition:opacity 120ms ease-out;}.flash.on{opacity:.92;transition:opacity 20ms;}
.film{display:flex;flex-direction:column;gap:1.2vh;align-items:center;opacity:var(--ui-film-opacity,1);}
.film div{position:relative;height:min(calc(min(15vh, calc(62vh / var(--n,3) - 1.2vh)) * var(--ui-film-scale,1)), calc(66vh / var(--n,3) - 1.2vh));aspect-ratio:var(--box-aspect,0.8);border-radius:8px;border:2px dashed #D6CEC1;background-size:cover;background-position:center;}
.film div.pick{cursor:pointer;}
.film div.pick::after{content:"↺ Tap to retake";position:absolute;left:0;right:0;bottom:0;padding:.5vh .3vw;border-radius:0 0 6px 6px;background:rgba(20,16,22,.62);color:#fff;font:800 clamp(10px,.85vw,15px) Manrope,sans-serif;text-align:center;}
.film div.sel{outline:5px solid var(--red);outline-offset:3px;}.film div.sel::after{content:"✓ Will retake";background:var(--red);}
.film div.f{border:2px solid var(--red);}
.gb{display:flex;flex-direction:column;gap:calc(1.4vh * min(var(--ui-btn-scale,1),2));width:min(100%,calc(22vw * max(1,min(var(--ui-btn-scale,1),2))));min-width:0;opacity:var(--ui-btn-opacity,1);}
.gbtn{min-height:calc(max(54px,7vh) * min(var(--ui-btn-scale,1),2));padding:calc(1vh * min(var(--ui-btn-scale,1),2)) calc(1.2vw * min(var(--ui-btn-scale,1),2));border-radius:99px;border:2px solid var(--ink);background:#fff;color:var(--ink);font:800 calc(clamp(14px,1.25vw,24px) * min(var(--ui-btn-scale,1),2)) Manrope,sans-serif;cursor:pointer;touch-action:manipulation;max-width:100%;}
.gbtn.strong{background:var(--red);border-color:transparent;color:#fff;}
.gbtn:disabled{opacity:.55;cursor:default;}
.gbtn small{display:block;font-size:.72em;font-weight:700;opacity:.88;margin-top:2px;}
.chip{padding:.8vh 1.2vw;border-radius:99px;background:var(--ink);color:#fff;font-weight:800;font-size:clamp(10px,.85vw,15px);letter-spacing:.18em;text-transform:uppercase;}
.qrs{display:flex;flex-direction:column;gap:2vh;align-items:center;}
.qrb{display:flex;flex-direction:column;align-items:center;gap:.8vh;}
.qr{width:min(22vh,14vw);min-width:120px;aspect-ratio:1/1;background:#fff;border-radius:14px;padding:10px;box-shadow:0 10px 30px rgba(60,40,20,.12);display:flex;align-items:center;justify-content:center;}
.qr img{width:100%;height:100%;display:block;}
.qr span{font-weight:700;color:var(--dim);font-size:clamp(11px,.85vw,15px);text-align:center;padding:8px;}
.qrl{font-weight:800;letter-spacing:.18em;text-transform:uppercase;font-size:clamp(10px,.9vw,16px);color:var(--red);}
.qrsub{font-weight:700;font-size:clamp(12px,1vw,18px);line-height:1.3;max-width:30vw;overflow-wrap:anywhere;text-align:center;}
.qrnote{display:flex;justify-content:center;flex-basis:100%;margin:0;max-width:30vw;font-weight:700;font-size:clamp(12px,1.05vw,19px);line-height:1.4;text-align:left;white-space:pre-line;overflow-wrap:anywhere;}
body.ps.is-result:not(.res-themed):not(.qrpop-show) .qrsub,body.ps.is-result:not(.res-themed):not(.qrpop-show) .qrnote{color:#fff;}
body.qrpop-show .qrnote{max-width:560px;}
body.qrpop-show .qrs.two{align-items:flex-start;}
@media (orientation:landscape){body.ps.is-result.qr-guide:not(.qrpop-show) .qr{width:min(20vh,13vw);}}@media (orientation:portrait){.qrsub{max-width:40vw;font-size:clamp(12px,1.8vw,19px);}.qrnote{max-width:84vw;font-size:clamp(12px,1.9vw,20px);}.qrs{align-items:flex-start;}body.ps.is-result.qr-guide:not(.qrpop-show):not(.res-win-on) .frame{max-height:45vh;width:min(92vw,calc(45vh * var(--ga,0.8))) !important;height:min(45vh,calc(92vw / var(--ga,0.8))) !important;}}
.res-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;width:100%;margin-top:8px;}
.res-actions .gbtn{min-width:140px;padding:12px 22px;font-size:clamp(14px,1.15vw,20px);}
.gallery-pill{position:fixed;right:2vw;bottom:2vh;z-index:20;padding:12px 18px;border:0;border-radius:99px;background:var(--red);color:#fff;font:800 clamp(12px,1vw,17px) Manrope,sans-serif;box-shadow:0 8px 24px rgba(28,26,30,.22);cursor:pointer;}
.gallery-card{position:fixed;right:2vw;bottom:calc(2vh + 58px);z-index:22;width:min(300px,90vw);padding:18px;border-radius:18px;background:#fff;color:var(--ink);box-shadow:0 18px 44px rgba(28,26,30,.28);text-align:center;}
.gallery-card h2{margin:0;font:600 22px Fraunces,Georgia,serif;}.gallery-card img{width:min(210px,60vw);aspect-ratio:1;object-fit:contain;margin:8px auto;display:block;}
.gallery-card button{margin-top:10px;min-height:42px;padding:0 20px;border:1px solid #D6CEC1;border-radius:99px;background:#fff;font:800 13px Manrope,sans-serif;cursor:pointer;}
.lk{position:absolute;left:0;right:0;bottom:2.6%;z-index:12;display:flex;flex-direction:column;align-items:center;gap:1vh;pointer-events:none;}.lk>*{pointer-events:auto;}
.lkpill{min-height:calc(max(48px,6vh) * var(--ui-filter-scale,1));padding:0 calc(2vw * var(--ui-filter-scale,1));border:0;border-radius:99px;background:rgba(20,18,22,.74);color:#fff;font:800 calc(clamp(14px,1.15vw,22px) * var(--ui-filter-scale,1)) Manrope,sans-serif;cursor:pointer;}
.lkrow{display:flex;gap:1.2vw;max-width:94%;overflow-x:auto;padding:1vh 1.4vw;border-radius:24px;background:rgba(20,18,22,.78);}
.lkb{flex:none;display:flex;flex-direction:column;align-items:center;gap:.6vh;border:0;background:none;color:#fff;font:700 calc(clamp(11px,.95vw,17px) * var(--ui-filter-scale,1)) Manrope,sans-serif;cursor:pointer;padding:calc(8px * var(--ui-filter-scale,1)) calc(14px * var(--ui-filter-scale,1));border-radius:99px;}
.lk.lk-wrap .lkrow{flex-wrap:wrap;justify-content:center;}
.lkb.on{background:var(--red);}
.gready{position:absolute;inset:0;z-index:10;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2.2vh;padding:4vh 4vw;background:radial-gradient(circle at center,rgba(0,0,0,.15),rgba(0,0,0,.48));text-align:center;color:#fff;}
.gready-title{margin:0;font-family:Fraunces,Georgia,serif;font-weight:600;font-size:clamp(34px,5vw,76px);line-height:1.05;text-shadow:0 4px 24px rgba(0,0,0,.5);}
/* "Are you ready?" is the title and the buttons only (no "3 photos · 5s countdown" line), as on the booth screen. */
.gready-sub{display:none !important;}
.gready-acts{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:14px;}
.gready-back{min-height:calc(max(52px,6.8vh) * min(var(--ui-btn-scale,1),1.45));padding:0 calc(clamp(20px,3vw,34px) * min(var(--ui-btn-scale,1),1.45));border:2px solid rgba(255,255,255,.72);border-radius:999px;background:rgba(255,255,255,.18);color:#fff;font:800 calc(clamp(15px,1.4vw,22px) * min(var(--ui-btn-scale,1),1.45)) Manrope,sans-serif;cursor:pointer;touch-action:manipulation;opacity:var(--ui-btn-opacity,1);}
.gready-btn{min-height:calc(max(58px,7.5vh) * min(var(--ui-btn-scale,1),1.45));padding:0 calc(clamp(28px,4vw,56px) * min(var(--ui-btn-scale,1),1.45));border:0;border-radius:999px;background:var(--red);color:#fff;font:800 calc(clamp(18px,1.8vw,30px) * min(var(--ui-btn-scale,1),1.45)) Manrope,sans-serif;cursor:pointer;box-shadow:0 14px 34px rgba(201,61,39,.45);opacity:var(--ui-btn-opacity,1);}
.pk{position:fixed;inset:0;z-index:30;background:rgba(13,12,14,.94);display:flex;flex-direction:column;align-items:center;gap:clamp(14px,3vh,34px);padding:4vh 4vw;overflow:hidden;}
.pkt{flex:none;margin:0;color:#fff;font-family:Fraunces,Georgia,serif;font-weight:600;font-size:clamp(26px,3.6vw,64px);}
.pksb{flex:none;margin:-1.8vh 0 0;font:600 clamp(13px,1.2vw,20px) Manrope,sans-serif;color:rgba(255,255,255,.7);}
.pkg{flex:1 1 auto;width:100%;min-height:0;overflow-y:auto;display:flex;gap:2.4vw;justify-content:center;align-items:flex-start;align-content:flex-start;flex-wrap:wrap;padding:0 1vw 3vh;}
.pkb{display:flex;flex-direction:column;align-items:center;gap:1.2vh;padding:1.2vh;border-radius:18px;border:4px solid transparent;background:rgba(255,255,255,.08);color:#fff;font:700 clamp(14px,1.3vw,24px) Manrope,sans-serif;cursor:pointer;}
.pkb img{height:44vh;max-width:28vw;object-fit:contain;border-radius:10px;background:#fff;}
.pkb img:not([src]),.pkb img[src=""]{min-width:min(22vw,116px);min-height:min(24vh,150px);background:rgba(255,255,255,.10);}
.pkg.tier .pkb img{height:46vh;max-width:36vw;}
.pkg.tier-bw .pkb img{filter:grayscale(1) contrast(1.06);}
.pkb .pks{font-size:clamp(10px,.8vw,14px);font-weight:700;color:rgba(255,255,255,.8);background:rgba(255,255,255,.14);padding:2px 10px;border-radius:99px;}
.pkb .pktag{font-size:clamp(10px,.85vw,15px);font-weight:800;padding:3px 10px;border-radius:99px;}
.pkb .pktag.thermal{background:#fef3c7;color:#92400e;}
.pkb .pktag.color{background:#e0f2fe;color:#0369a1;}
.pkb.sel{border-color:var(--red);background:rgba(255,255,255,.16);}
.pk-back{flex:none;min-height:46px;padding:0 28px;border:1.5px solid rgba(255,255,255,.45);border-radius:999px;background:rgba(255,255,255,.18);color:#fff;font:700 clamp(14px,1.1vw,18px) Manrope,sans-serif;cursor:pointer;}
.logo .lg{display:block;object-fit:contain;}.logo.off{visibility:hidden;}
.clogo{position:fixed;z-index:8;object-fit:contain;pointer-events:none;transform:translate(-50%,-50%);}
.pwr{display:flex;align-items:center;justify-content:center;gap:.4em;margin-top:1.4vh;color:var(--dim);font-weight:700;font-size:clamp(9px,.72vw,14px);letter-spacing:.06em;}
.pwr .mk{display:grid;grid-template-columns:1fr 1fr;gap:1px;width:1.1em;height:1.1em;}.pwr .mk i{background:var(--ink);border-radius:2px;}.pwr .mk i:nth-child(2){background:var(--red);}
.pwr b{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:1.4em;letter-spacing:-.03em;color:var(--ink);}.pwr b em{font-style:normal;color:var(--red);}
/* Photo Session clean full-screen mode */
body.ps{background:transparent;color:#F5F1EA;}
body.ps .g{background:transparent;display:block;padding:0;}
body.ps.opaque-bg .g{background:#0d0c0e;}
body.ps .side-l,body.ps .side-r .chip,body.ps .clogo,body.ps .gallery-pill{display:none !important;}
body.ps .side-r{display:contents !important;}
body.ps .frame{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(100vw,calc(100vh * var(--ga,1.3333))) !important;height:min(100vh,calc(100vw / var(--ga,1.3333))) !important;max-width:none !important;max-height:none !important;aspect-ratio:var(--ga,1.3333) !important;border-radius:0;box-shadow:none;background:transparent;}
body.ps.wel-full .frame{left:0;top:0;transform:none;width:100vw !important;height:100vh !important;max-width:none !important;max-height:none !important;aspect-ratio:auto !important;}
body.ps .frame img.res{background:#000;}
body.ps .cd{position:fixed;top:max(20px,2.4vh);left:50%;right:auto;transform:translateX(-50%);z-index:46;padding:0;border-radius:50%;background:none;border:0;}
body.ps .cdw{width:calc(clamp(56px,8vmin,84px) * var(--ui-cd-scale,1));}
body.ps .num{font-size:calc(clamp(30px,4.6vmin,48px) * var(--ui-cd-scale,1));text-shadow:none;}
body.ps .num.word{font-size:calc(clamp(13px,1.8vmin,18px) * var(--ui-cd-scale,1));}
body.cd-pos-center .cd{top:50%;bottom:auto;left:50%;right:auto;transform:translate(-50%,-50%);}
body.cd-pos-bottom .cd{top:auto;bottom:max(22px,2.8vh);left:50%;right:auto;transform:translateX(-50%);}
body.ps.cd-pos-bottom.has-gb .cd{bottom:calc(max(18px,2.4vh) + calc(56px * min(var(--ui-btn-scale,1),2)) + 16px);}
body.ps.cd-pos-bottom.in-pause.has-film-shots:not(.film-side) .cd,body.ps.cd-pos-bottom.edit-preview.has-film-shots:not(.film-side) .cd{bottom:calc(max(18px,2.4vh) + calc(56px * min(var(--ui-btn-scale,1),2)) + clamp(110px,18vh,200px) + 28px);}
body.ps .film{position:fixed;left:50%;right:auto;top:auto;bottom:max(16px,2vh);transform:translateX(-50%);z-index:50;display:flex !important;flex-direction:row;flex-wrap:nowrap;align-items:center;justify-content:safe center;gap:10px;padding:8px 10px;border-radius:18px;border:1px solid rgba(255,255,255,.16);background:rgba(12,11,16,.66);box-shadow:0 12px 32px rgba(0,0,0,.42);max-width:calc(100vw - 24px);overflow-x:auto;overflow-y:visible;box-sizing:border-box;transition:opacity .2s ease,transform .22s cubic-bezier(.16,1,.3,1),visibility .2s ease;}
body.ps.is-result .film{display:none !important;}
body.ps.has-gb .film{bottom:calc(max(18px,2.4vh) + calc(56px * min(var(--ui-btn-scale,1),2)) + 14px);}
body.ps.is-shooting:not(.in-pause):not(.in-review):not(.edit-preview) .film{opacity:0 !important;visibility:hidden !important;pointer-events:none !important;transform:translate(-50%,18px) !important;}
body.ps.film-side.is-shooting:not(.in-pause):not(.in-review):not(.edit-preview) .film{transform:translateX(18px) !important;}
body.ps.film-side .film{top:max(16px,2vh);right:max(16px,1.6vw);left:auto;bottom:auto;transform:none;flex-direction:column;gap:8px;padding:8px;border-radius:16px;border:0;background:rgba(0,0,0,.55);box-shadow:none;max-width:none;max-height:calc(100vh - 120px);overflow-y:auto;overflow-x:hidden;}
body.ps .film.no-shots{display:none !important;}
body.ps .film div{flex:0 0 auto;height:auto !important;width:max(64px, min(calc(clamp(90px, 15vh, 190px) * var(--box-aspect,.8) * var(--ui-film-scale,1)), calc((100vw - 56px) / min(var(--n,4), 8) - 10px), calc(28vh * var(--box-aspect,.8) * min(1.4, max(1, var(--ui-film-scale,1))))));aspect-ratio:var(--box-aspect,.8);border:2px solid rgba(255,255,255,.88);border-radius:10px;box-shadow:0 4px 14px rgba(0,0,0,.38);}
body.ps.film-side .film div{width:min(calc(clamp(64px,9vmin,120px) * var(--ui-film-scale,1)), calc(((100vh - 140px) / var(--n,4) - 10px) * var(--box-aspect,.8)));}
body.ps .film div:not(.f){display:none !important;}
body.ps .gb{position:fixed;left:50%;bottom:max(18px,2.4vh);transform:translateX(-50%);z-index:45;display:flex;flex-direction:row;justify-content:center;gap:calc(12px * min(var(--ui-btn-scale,1),2));width:max-content;max-width:calc(100vw - 32px);flex-wrap:wrap;}
body.ps .gbtn{background:rgba(0,0,0,.62);border:1.5px solid rgba(255,255,255,.32);color:#fff;padding:calc(12px * min(var(--ui-btn-scale,1),2)) calc(26px * min(var(--ui-btn-scale,1),2));min-height:calc(52px * min(var(--ui-btn-scale,1),2));font-size:calc(clamp(15px,1.3vw,24px) * min(var(--ui-btn-scale,1),2));max-width:calc(100vw - 32px);white-space:normal;text-align:center;}
body.ps .gbtn.strong{background:rgba(201,61,39,.95);border-color:transparent;}
.gbtn.printing,.res-actions .gbtn.printing,body.ps .gbtn.printing{font-size:calc(clamp(11px,.95vw,17px) * min(var(--ui-btn-scale,1),2));padding-left:calc(14px * min(var(--ui-btn-scale,1),2));padding-right:calc(14px * min(var(--ui-btn-scale,1),2));white-space:normal;line-height:1.15;}
body.ps.is-result .g{display:flex;align-items:center;justify-content:center;gap:3.5vw;padding:3vh 3.5vw;background:#0d0c0e;}
body.ps.is-result .frame{position:relative;left:auto;top:auto;transform:none;width:auto !important;height:86vh !important;max-width:60vw;border-radius:16px;box-shadow:0 24px 64px rgba(0,0,0,.55);}
body.ps.is-result .side-r-res{display:flex;flex-direction:column;align-items:center;gap:16px;z-index:10;max-width:34vw;}
body.ps.is-result .qrs{position:relative;z-index:10;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.16);border-radius:22px;padding:20px 24px;}
body.ps.is-result .qrl{color:#fff;}
body.ps.is-result:not(.has-qr):not(.has-res-actions) .frame{max-width:92vw;height:90vh !important;}body.ps.is-result:not(.has-qr):not(.has-res-actions) .side-r-res{display:none !important;}.qrtitle{display:none;margin:0 0 6px;font:600 clamp(22px,3.4vw,30px) Fraunces,Georgia,serif;text-align:center;color:var(--ink);}body.qrpop-wait .qrs,body.qrpop-wait .res-actions{display:none !important;}body.qrpop-wait.is-result .frame,body.qrpop-show.is-result .frame{max-width:92vw;max-height:90vh;}body.qrpop-show .g::after{content:"";position:fixed;inset:0;background:rgba(14,11,16,.62);z-index:55;pointer-events:none;}body.qrpop-show.is-result .side-r-res{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:60;max-width:none;width:min(640px,94vw);max-height:calc(100vh - 24px);overflow:auto;background:#fff;color:var(--ink);border-radius:26px;padding:26px 26px 20px;box-shadow:0 30px 90px rgba(0,0,0,.5);gap:12px;}body.qrpop-show .qrtitle{display:block;}body.qrpop-show.is-result .qrs{background:none;border:0;padding:0;backdrop-filter:none;flex-direction:row;flex-wrap:wrap;justify-content:center;gap:18px;}body.qrpop-show .qr{width:min(340px,74vw,46vh);min-width:0;box-shadow:none;border:1px solid #E6DED2;}body.qrpop-show .qrs.two .qr{width:min(260px,42vw,36vh);}body.qrpop-show.is-result .qrl{color:var(--red);}body.qrpop-show .gbtn{background:#fff;color:var(--ink);border:2px solid var(--ink);backdrop-filter:none;}body.qrpop-show .gbtn.strong{background:var(--red);border-color:var(--red);color:#fff;}
body.ps.is-result.res-themed .g,body.ps.is-result.res-custom-bg .g{background-color:var(--res-bg-color,#1C1A1E);background-image:var(--res-bg-img,none);background-size:var(--res-bg-size,cover);background-position:var(--res-bg-pos,center);background-repeat:var(--res-bg-repeat,no-repeat);}
body.ps.is-result.res-themed .frame,body.ps.is-result.res-custom-bg .frame{background:transparent;box-shadow:none;overflow:visible;}
body.ps.is-result.res-themed .frame img.res,body.ps.is-result.res-custom-bg .frame img.res{background:transparent;border-radius:12px;filter:drop-shadow(0 20px 48px rgba(28,26,30,.40));}
body.ps.is-result.qrpop-show.qr-own-bg .g{background-color:var(--qr-bg-color,#1C1A1E);background-image:var(--qr-bg-img,none);background-size:var(--qr-bg-size,cover);background-position:var(--qr-bg-pos,center);background-repeat:var(--qr-bg-repeat,no-repeat);}
body.ps.is-result.qrpop-show.qr-own-bg .g::after{display:none;}
#gResBrandLogo{display:none;position:fixed;top:calc(var(--rbr-logo-y,3) * 1vh);left:50%;transform:translateX(-50%);width:calc(var(--rbr-logo-w,24) * 1vw);max-width:92vw;max-height:55vh;object-fit:contain;z-index:25;pointer-events:none;}
#gResBrandLogo.align-left{left:4vw;transform:none;object-position:left center;}
#gResBrandLogo.align-right{left:auto;right:4vw;transform:none;object-position:right center;}
#gResBrandLogo.pos-custom{left:calc(var(--rbr-logo-x,50) * 1vw);right:auto;transform:none;object-position:left top;}
body.is-result #gResBrandLogo.on{display:block;}
#gResBrandFooter{display:none;position:fixed;left:0;right:0;bottom:0;width:100%;height:calc(var(--rbr-foot-h,7) * 1vh);background-image:var(--rbr-foot-img,none);background-size:var(--rbr-foot-size,auto 100%);background-repeat:var(--rbr-foot-repeat,repeat-x);background-position:var(--rbr-foot-pos,center bottom);z-index:25;pointer-events:none;}
body.is-result #gResBrandFooter.on-res,body.wel #gResBrandFooter.on-wel,body.wel-full #gResBrandFooter.on-wel{display:block;}
body.ps.is-result.res-themed .side-r-res{position:relative;background:var(--res-card-bg,#fff);color:var(--res-card-ink,#111827);border:1.5px solid var(--res-card-border,rgba(28,26,30,.08));border-radius:var(--res-card-radius,28px);padding:24px 26px;box-shadow:0 24px 64px rgba(28,26,30,.24);}
body.ps.is-result.res-themed.qrpop-wait .side-r-res,body.ps.is-result.res-themed:not(.has-qr):not(.has-res-actions) .side-r-res{display:none !important;}
body.ps.is-result.res-themed.qrpop-show .g::after{background:rgba(28,26,30,.34);}
body.ps.is-result.res-themed.qrpop-show .side-r-res{position:fixed;background:var(--res-card-bg,#fff);color:var(--res-card-ink,#111827);border:1.5px solid var(--res-card-border,rgba(28,26,30,.08));border-radius:var(--res-card-radius,28px);padding:28px 26px 22px;box-shadow:0 30px 90px rgba(28,26,30,.36);}
body.ps.is-result.res-themed[data-res-deco="pop-retro"] .side-r-res{border:2.5px solid #18181B;box-shadow:10px 10px 0 var(--res-deco-secondary,#F28DA0),10px 10px 0 2.5px #18181B;}
body.ps.is-result.res-themed[data-res-deco="coquette-stitch"] .side-r-res::after{content:"";position:absolute;inset:10px;border:2px dashed var(--res-deco-secondary,#F28DA0);border-radius:calc(var(--res-card-radius,28px) - 8px);pointer-events:none;}
body.ps.is-result.res-themed .qrtitle{font-family:var(--res-title-font,Fraunces,Georgia,serif);color:var(--res-card-ink,#111827);}
body.ps.is-result.res-themed .qrs{background:transparent;border:0;padding:0;}
body.ps.is-result.res-themed .qrl{color:var(--res-card-ink,#111827);}
body.ps.is-result.res-themed .gbtn{background:rgba(128,128,128,.08);color:var(--res-card-ink,#111827);border:1.5px solid var(--res-card-border,rgba(28,26,30,.18));}
body.ps.is-result.res-themed .gbtn.strong{background:var(--res-btn-bg,#C93D27);border-color:transparent;color:var(--res-btn-ink,#fff);}
#gPrintBtn,body.ps #gPrintBtn,body.qrpop-show #gPrintBtn,body.ps.is-result.res-themed #gPrintBtn{background:var(--print-btn-bg,var(--res-btn-bg,var(--red)));border:var(--print-btn-border,0 solid transparent);color:var(--print-btn-ink,var(--res-btn-ink,#fff));}
body.edit-preview .frame img.res,body.edit-preview .guide,body.edit-preview .gready,body.edit-preview .pk{display:none !important;}body.edit-preview .cd{display:flex !important;}body.edit-preview .gb{display:flex !important;}body.edit-preview .gb .gbtn{display:inline-flex !important;align-items:center;justify-content:center;}body.edit-preview .film{display:flex !important;}body.edit-preview .film div.f{display:block !important;}body.wel .g{display:block;padding:0;}body.wel .side,body.wel .clogo{display:none !important;}
body.wel .frame{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(100vw,calc(100vh * var(--wa,1.3333))) !important;height:min(100vh,calc(100vw / var(--wa,1.3333))) !important;max-width:none !important;max-height:none !important;aspect-ratio:var(--wa,1.3333) !important;border-radius:0;box-shadow:none;}
@media (orientation:portrait){
  body:not(.ps):not(.wel) .g{display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:1.4vh;padding:2vh 3vw;}
  body:not(.ps):not(.wel) .side{width:100%;height:auto;flex:none;gap:.8vh;}
  body:not(.ps):not(.wel) .side-l{justify-content:center;gap:.5vh;padding:0 2vw;}
  body:not(.ps):not(.wel) .logo.off{display:none;}
  body:not(.ps):not(.wel) .msg{font-size:clamp(18px,4.6vw,34px);}
  body:not(.ps):not(.wel) .sub{font-size:clamp(10px,2.2vw,14px);letter-spacing:.16em;margin-top:.3vh;}
  body:not(.ps):not(.wel) .ev{font-size:clamp(15px,3.6vw,26px);}
  body:not(.ps):not(.wel) .dt{font-size:clamp(10px,2.1vw,13px);margin-top:.2vh;}
  body:not(.ps):not(.wel) .frame{flex:none;max-width:94vw;border-radius:16px;}
  body:not(.ps):not(.wel) .side-r{gap:1vh;}
  body:not(.ps):not(.wel) .chip{font-size:clamp(10px,2.1vw,13px);padding:.5vh 3vw;}
  body:not(.ps):not(.wel) .film{flex-direction:row;flex-wrap:wrap;justify-content:center;gap:2vw;}
  body:not(.ps):not(.wel) .film div{height:calc(clamp(44px,8vh,84px) * var(--ui-film-scale,1));max-height:10vh;}
  body:not(.ps):not(.wel) .gb{flex-direction:row;flex-wrap:wrap;justify-content:center;width:100%;min-width:0;}
  body:not(.ps):not(.wel) .gbtn{min-height:calc(46px * min(var(--ui-btn-scale,1),2));padding:calc(10px * min(var(--ui-btn-scale,1),2)) calc(22px * min(var(--ui-btn-scale,1),2));font-size:calc(clamp(13px,3vw,18px) * min(var(--ui-btn-scale,1),2));}
  body:not(.ps):not(.wel) .qrs{flex-direction:row;flex-wrap:wrap;justify-content:center;gap:3vw;}
  body:not(.ps):not(.wel) .qr{width:min(18vh,30vw);min-width:96px;}
  body.ps.is-result .g{flex-direction:column;justify-content:center;align-items:center;gap:2vh;padding:2.5vh 4vw;}
  body.ps.is-result .frame{max-width:92vw;max-height:54vh;width:min(92vw,calc(54vh * var(--ga,0.8))) !important;height:min(54vh,calc(92vw / var(--ga,0.8))) !important;aspect-ratio:var(--ga,0.8) !important;}
  body.ps.is-result:not(.has-qr):not(.has-res-actions) .frame,body.ps.is-result.qrpop-wait .frame,body.ps.is-result.qrpop-show .frame{max-width:92vw;max-height:88vh;width:min(92vw,calc(88vh * var(--ga,0.8))) !important;height:min(88vh,calc(92vw / var(--ga,0.8))) !important;aspect-ratio:var(--ga,0.8) !important;}
  body.ps.is-result .side-r-res{max-width:92vw;width:auto;}
  body.ps.is-result .qrs{flex-direction:row;flex-wrap:wrap;justify-content:center;gap:3vw;padding:14px 18px;}
  body.ps.is-result .qr{width:min(18vh,32vw);min-width:96px;}
  .pkb img{height:auto;max-height:28vh;max-width:40vw;}
  .pkg.tier .pkb img{height:auto;max-height:32vh;max-width:42vw;}
}
/* Result Screen Designer: icon tiles, top floating icons, custom photo window, on-demand QR sheet & reveal animations */
.gqr-wrap{display:contents;}
.gqr-close{display:none;}
.g-tile-brk{display:none;}
body.rb-done-c #gNextBtn,body.ps.is-result.rb-done-c #gNextBtn,body.ps.is-result.res-themed.rb-done-c #gNextBtn{background:var(--done-btn-bg) !important;color:var(--done-btn-ink,#fff) !important;border-color:transparent !important;}
body.ps.is-result.rb-icon .res-actions{flex-wrap:wrap;align-items:flex-start;justify-content:center;gap:calc(16px * var(--rb-scale,1)) calc(2.4vw * var(--rb-scale,1));width:auto;margin-top:6px;}
body .res-actions .gbtn.rb-tilebtn,body.ps.is-result .res-actions .gbtn.rb-tilebtn,body.ps.is-result.res-themed .res-actions .gbtn.rb-tilebtn,body.qrpop-show .res-actions .gbtn.rb-tilebtn{background:none !important;border:0 !important;box-shadow:none !important;min-width:0 !important;min-height:0 !important;padding:0 !important;border-radius:0 !important;color:var(--rb-label-ink,var(--res-card-ink,#2b211a)) !important;display:inline-flex !important;flex-direction:column !important;align-items:center !important;gap:6px !important;flex:0 0 auto !important;}
body .res-actions .gbtn.rb-tilebtn.hide{display:none !important;}
.rb-h{font:700 calc(clamp(14px,2.4vw,28px) * var(--rb-scale,1))/1.1 var(--rb-font,inherit);letter-spacing:.05em;text-transform:uppercase;}
.rb-tile{display:flex;align-items:center;justify-content:center;width:calc(clamp(64px,11vw,130px) * var(--rb-scale,1));height:calc(clamp(64px,11vw,130px) * var(--rb-scale,1));border-radius:var(--rb-radius,22%);background:var(--print-btn-bg,var(--res-btn-bg,#C93D27));color:var(--rb-tile-ink,var(--print-btn-ink,#fff));box-shadow:0 10px 26px rgba(0,0,0,.18);overflow:hidden;}
#gScanBtn .rb-tile{background:var(--scan-btn-bg,var(--print-btn-bg,var(--res-btn-bg,#C93D27)));color:var(--rb-tile-ink,var(--scan-btn-ink,#fff));}
#gNextBtn .rb-tile{background:var(--done-btn-bg,var(--res-btn-bg,#C93D27));color:var(--rb-tile-ink,var(--done-btn-ink,#fff));}
#gDelBtn .rb-tile{background:#e11d48;color:#fff;}
.rb-tile img{width:62%;height:62%;object-fit:contain;display:block;}
.rb-tile svg{width:58%;height:58%;display:block;}
.rb-c{font:600 calc(clamp(10px,1.15vw,13px) * var(--rb-scale,1))/1.2 var(--rb-font,Manrope,sans-serif);max-width:12em;text-align:center;opacity:.85;text-transform:uppercase;}
body.ps.is-result.rb-nobox .side-r-res,body.ps.is-result.res-themed.qrpop-show.rb-nobox .side-r-res{background:transparent !important;border:0 !important;box-shadow:none !important;padding:8px !important;overflow:visible !important;}
body.ps.is-result.rb-nobox .side-r-res::after{display:none !important;}
body.rb-nobox.qrpop-show .g::after,body.rb-top.qrpop-show .g::after,body.res-win-on.qrpop-show .g::after{display:none !important;}
body.ps.is-result.rb-icon .gqr-wrap,body.ps.is-result.rb-top .gqr-wrap{display:none !important;}
body.ps.is-result.g-qr-open .side-r-res,body.ps.is-result.res-themed.qrpop-show.g-qr-open .side-r-res{position:fixed !important;inset:0 !important;left:0 !important;top:0 !important;right:0 !important;bottom:0 !important;width:100vw !important;height:100vh !important;max-width:none !important;max-height:none !important;transform:none !important;padding:0 !important;background:transparent !important;border:0 !important;box-shadow:none !important;z-index:70 !important;}
body.ps.is-result.g-qr-open .gqr-wrap{display:flex !important;position:fixed;inset:0;z-index:71;background:rgba(14,11,16,.74);flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;box-sizing:border-box;}
body.ps.is-result.g-qr-open .qrtitle{display:none !important;}
body.ps.is-result.g-qr-open #qrw{display:flex !important;flex-direction:row;flex-wrap:wrap;justify-content:center;gap:18px;background:var(--res-card-bg,#fff);color:var(--res-card-ink,#1c1a1e);padding:24px 28px;border-radius:24px;box-shadow:0 24px 64px rgba(0,0,0,.48);}
body.ps.is-result.g-qr-open .qrl{color:var(--res-card-ink,#1c1a1e);}
body.ps.is-result.g-qr-open .gqr-close{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:0 30px;border-radius:999px;border:0;background:var(--done-btn-bg,var(--res-btn-bg,#1c1a1e));color:var(--done-btn-ink,#fff);font:800 16px var(--rb-font,Manrope,sans-serif);cursor:pointer;}
body.ps.is-result.rb-icon .g-tile-brk.on{display:block;flex-basis:100%;height:0;}
body.ps.is-result.rb-icon #gNextBtn:not(.rb-tilebtn){min-width:calc(150px * var(--rb-scale,1));min-height:calc(48px * var(--rb-scale,1));padding:0 calc(30px * var(--rb-scale,1));border-radius:calc(var(--rb-radius,22%) * 0.65);font:700 calc(clamp(15px,2vw,22px) * var(--rb-scale,1)) var(--rb-font,inherit);text-transform:uppercase;letter-spacing:.08em;}
body.ps.is-result.rb-top:not(.rb-pos-custom):not(.g-qr-open) .side-r-res,body.ps.is-result.res-themed.qrpop-show.rb-top:not(.rb-pos-custom):not(.g-qr-open) .side-r-res{position:fixed !important;top:var(--rb-auto-top,max(14px,2.4vh)) !important;left:50% !important;right:auto !important;bottom:auto !important;transform:translateX(-50%) !important;z-index:40 !important;width:auto !important;max-width:94vw !important;background:transparent !important;border:0 !important;box-shadow:none !important;padding:0 !important;overflow:visible !important;}
body.ps.is-result.rb-pos-custom:not(.g-qr-open) .side-r-res,body.ps.is-result.res-themed.qrpop-show.rb-pos-custom:not(.g-qr-open) .side-r-res{position:fixed !important;left:calc(var(--rb-x,50) * 1%) !important;top:calc(var(--rb-y,50) * 1%) !important;right:auto !important;bottom:auto !important;transform:translate(calc(-50% + var(--rb-dx,0px)),calc(-50% + var(--rb-dy,0px))) !important;z-index:42 !important;width:auto !important;max-width:94vw !important;margin:0 !important;overflow:visible !important;}
body.ps.is-result.rb-top .res-actions{align-items:center;gap:calc(20px * var(--rb-scale,1));margin:0;width:auto;flex-wrap:nowrap;}
body.ps.is-result.rb-top .rb-h,body.ps.is-result.rb-top .rb-c{display:none !important;}
body.ps.is-result.rb-top .rb-tile{width:calc(clamp(56px,8.5vw,94px) * var(--rb-scale,1));height:calc(clamp(56px,8.5vw,94px) * var(--rb-scale,1));}
body.ps.is-result.rb-top #gPrintBtn{order:1;}
body.ps.is-result.rb-top #gScanBtn{order:2;}
body.ps.is-result.rb-top #gDelBtn{order:3;}
body.ps.is-result.rb-top #gNextBtn{order:3;}
body.ps.is-result.rb-top.rb-has-del #gNextBtn{position:fixed !important;top:max(14px,2.4vh) !important;right:max(14px,2.6vw) !important;z-index:45 !important;width:auto !important;min-width:82px !important;height:44px !important;min-height:44px !important;padding:0 22px !important;border-radius:999px !important;background:var(--done-btn-bg,#0284c7) !important;color:var(--done-btn-ink,#fff) !important;border:0 !important;font:800 15px/1 Manrope,sans-serif !important;box-shadow:0 6px 18px rgba(0,0,0,.28) !important;display:inline-flex !important;align-items:center !important;justify-content:center !important;}
body.ps.is-result.rb-top.rb-has-del #gNextBtn.hide{display:none !important;}
body.ps.is-result.rb-top:not(.res-win-on):not(.rb-pos-custom) .g{padding-top:calc(clamp(68px,10vw,108px) * var(--rb-scale,1) + 24px) !important;box-sizing:border-box;}
body.ps.is-result.has-res-footer:not(.res-win-on) .g{padding-bottom:calc(var(--rbr-foot-h,0) * 1vh + 20px) !important;box-sizing:border-box;}
body.ps.is-result.res-win-on .frame,body.ps.is-result.res-win-on.qrpop-wait .frame,body.ps.is-result.res-win-on.qrpop-show .frame,body.ps.is-result.res-win-on:not(.has-qr):not(.has-res-actions) .frame{position:fixed !important;left:var(--rw-x,6%) !important;top:var(--rw-y,14%) !important;width:var(--rw-w,88%) !important;height:var(--rw-h,44%) !important;max-width:none !important;max-height:none !important;aspect-ratio:auto !important;transform:none !important;border-radius:var(--rw-r,0px) !important;overflow:visible !important;background:transparent !important;box-shadow:none !important;z-index:20 !important;}
body.ps.is-result.res-win-on .frame img.res{width:100% !important;height:100% !important;object-fit:var(--rw-fit,contain) !important;border-radius:var(--rw-r,0px) !important;background:transparent !important;filter:drop-shadow(0 14px 32px rgba(0,0,0,.28));}
body.ps.is-result.res-win-on:not(.rb-top):not(.rb-pos-custom):not(.g-qr-open) .side-r-res,body.ps.is-result.res-themed.qrpop-show.res-win-on:not(.rb-top):not(.rb-pos-custom):not(.g-qr-open) .side-r-res{position:fixed !important;left:50% !important;top:auto !important;bottom:max(18px,calc(var(--rbr-foot-h,0) * 1vh + 16px)) !important;transform:translateX(-50%) !important;z-index:35 !important;max-width:92vw !important;}
.pb-receipt-slot{position:absolute;top:0;left:50%;transform:translate(-50%,-115%);width:min(92%,460px);z-index:12;pointer-events:none;opacity:0;visibility:hidden;transition:transform .28s cubic-bezier(.16,1,.3,1),opacity .28s ease,visibility 0s linear .28s;}
.pb-receipt-slot.on{transform:translate(-50%,0);opacity:1;visibility:visible;transition:transform .28s cubic-bezier(.16,1,.3,1),opacity .28s ease;}.pb-receipt-slot.on.retract{transform:translate(-50%,-120%);opacity:0;}
.pb-rs-lip{position:relative;display:flex;align-items:center;justify-content:center;gap:8px;height:30px;padding:0 14px;border-radius:0 0 14px 14px;background:linear-gradient(180deg,#27272A 0%,#141418 72%,#09090B 100%);border:1px solid rgba(255,255,255,.14);border-top:0;box-shadow:0 10px 26px rgba(0,0,0,.55);color:rgba(255,255,255,.78);font:800 10px/1 Manrope,monospace;letter-spacing:.16em;}
.pb-rs-lip i{width:7px;height:7px;border-radius:50%;background:#22C55E;box-shadow:0 0 9px #22C55E;display:inline-block;}.pb-receipt-slot.on .pb-rs-lip i{animation:pbLedPulse .45s ease-in-out infinite;}
.pb-print-sheen{position:absolute;inset:0;z-index:11;pointer-events:none;opacity:0;overflow:hidden;}.pb-print-sheen.on{opacity:1;}
.pb-print-sheen.on::after{content:"";position:absolute;inset:-25%;background:linear-gradient(112deg,transparent 36%,rgba(255,255,255,.56) 50%,transparent 64%);animation:pbResultSheen 1.45s cubic-bezier(.22,1,.36,1) forwards;}
.pb-print-sheen.is-develop{background:#fffdf8;animation:pbDevelopVeil 1.55s cubic-bezier(.22,1,.36,1) forwards;}
.pb-print-sheen.is-flash{background:#fff;animation:pbFlashVeil .65s ease-out forwards;}
@keyframes pbLedPulse{0%,100%{opacity:1;transform:scale(1);}50%{opacity:.35;transform:scale(.84);}}
@keyframes pbDevelopVeil{0%{opacity:.92;}32%{opacity:.62;}100%{opacity:0;}}
@keyframes pbFlashVeil{0%{opacity:.85;}100%{opacity:0;}}
@keyframes pbResultSheen{0%{transform:translateX(-130%) skewX(-16deg);opacity:0;}25%{opacity:1;}100%{transform:translateX(145%) skewX(-16deg);opacity:0;}}
@keyframes pbReceiptFeed{0%{transform:translate3d(0,-96%,0);opacity:.92;}7%{transform:translate3d(0,-88%,0);}13%{transform:translate3d(0,-86.5%,0);}21%{transform:translate3d(0,-76%,0);}27%{transform:translate3d(0,-74.5%,0);}36%{transform:translate3d(0,-61%,0);}42%{transform:translate3d(0,-59.5%,0);}51%{transform:translate3d(0,-45%,0);}57%{transform:translate3d(0,-43.5%,0);}66%{transform:translate3d(0,-29%,0);}72%{transform:translate3d(0,-27.5%,0);}81%{transform:translate3d(0,-13%,0);}87%{transform:translate3d(0,-11.5%,0);}94%{transform:translate3d(0,2.2%,0);opacity:1;}100%{transform:translate3d(0,0%,0);opacity:1;}}
@keyframes pbStudioSlide{0%{opacity:0;transform:translate3d(0,34px,0) scale(.94);}65%{opacity:1;transform:translate3d(0,-3px,0) scale(1.008);}100%{opacity:1;transform:translate3d(0,0,0) scale(1);}}
@keyframes pbPolaroidDev{0%{opacity:.2;transform:translate3d(0,-22px,0) rotate(-3.5deg) scale(1.04);}36%{opacity:.85;transform:translate3d(0,0,0) rotate(-1.1deg) scale(1);}100%{opacity:1;transform:translate3d(0,0,0) rotate(0) scale(1);}}
@keyframes pbFlashPop{0%{opacity:0;transform:scale(.86);}55%{opacity:1;transform:scale(1.028);}100%{opacity:1;transform:scale(1);}}
#frame.pb-anim-receipt-feed{overflow:hidden !important;}#frame.pb-anim-receipt-feed img.res{animation:pbReceiptFeed 1.95s linear forwards;}
#frame.pb-anim-studio-slide img.res{animation:pbStudioSlide 1.05s cubic-bezier(.16,1,.3,1) forwards;}
#frame.pb-anim-polaroid img.res{animation:pbPolaroidDev 1.60s cubic-bezier(.16,1,.3,1) forwards;}
#frame.pb-anim-flash-confetti img.res{animation:pbFlashPop .95s cubic-bezier(.22,1,.36,1) forwards;}
/* The photo's soft shadow is worked out again on every frame while it moves, which stuttered on tablets: off during the reveal. */
#frame[class*="pb-anim-"] img.res{filter:none !important;will-change:transform,opacity;}
body.is-result.pb-reveal-wait #frame img.res{opacity:0 !important;}
.copies-modal{position:fixed;inset:0;z-index:80;background:rgba(10,10,12,.76);display:flex;align-items:center;justify-content:center;padding:20px;}
.copies-card{background:#fff;color:var(--ink);border-radius:22px;padding:26px 28px;width:min(380px,92vw);text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.45);}
.copies-card h3{margin:0 0 14px;font:600 26px Fraunces,Georgia,serif;}
.stepper{display:inline-flex;align-items:center;gap:18px;background:#F5F1EA;border-radius:999px;padding:8px 14px;}
.stepper button{width:48px;height:48px;border-radius:50%;border:0;background:#1C1A1E;color:#fff;font:800 22px Manrope,sans-serif;cursor:pointer;}
.stepper button:disabled{opacity:.3;}
.stepper b{font:800 28px Manrope,sans-serif;min-width:44px;text-align:center;}
.copies-left{margin:12px 0 0;color:var(--dim);font-size:13px;font-weight:700;}
.copies-btns{display:flex;gap:10px;margin-top:20px;}
.copies-btns button{flex:1;min-height:50px;border-radius:99px;font:800 15px Manrope,sans-serif;cursor:pointer;border:1.5px solid #D6CEC1;background:#fff;color:var(--ink);}
.copies-btns button.go{background:var(--print-btn-bg,var(--red));border:var(--print-btn-border,1.5px solid transparent);color:var(--print-btn-ink,#fff);}
.toast{position:fixed;top:max(18px,2.4vh);left:50%;transform:translateX(-50%);z-index:95;background:rgba(20,18,22,.88);color:#fff;padding:12px 22px;border-radius:999px;font:700 14px Manrope,sans-serif;border:1px solid rgba(255,255,255,.18);pointer-events:none;transition:opacity .2s;}
.conn-dot{position:fixed;left:12px;top:12px;z-index:95;padding:5px 10px;border-radius:99px;background:rgba(201,61,39,.9);color:#fff;font:800 11px Manrope,sans-serif;}
.hide{display:none !important;}
.pay-sheet{position:fixed;inset:0;z-index:300;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(12,10,14,.86);overflow:auto;-webkit-overflow-scrolling:touch;}
.pay-sheet [hidden]{display:none !important;}
.g-lookup{position:fixed;top:clamp(18px,4vh,46px);left:50%;transform:translateX(-50%);z-index:48;display:none;flex-direction:column;align-items:center;gap:6px;pointer-events:none;}
.g-lookup.on{display:flex;animation:pbLookUpPop .22s cubic-bezier(.16,1,.3,1);}
.g-lookup svg{width:clamp(60px,11vmin,104px);height:clamp(60px,11vmin,104px);}
.g-lookup .ch1{animation:pbChevronUp .55s ease-out infinite;}.g-lookup .ch2{animation:pbChevronUp .55s ease-out .14s infinite;}
.g-lookup span{padding:6px 18px;border-radius:999px;background:rgba(18,16,22,.84);border:1.5px solid rgba(255,255,255,.35);color:#fff;font:800 clamp(13px,2vmin,19px)/1 Manrope,sans-serif;letter-spacing:.14em;text-transform:uppercase;}
@keyframes pbLookUpPop{from{opacity:0;transform:translate(-50%,16px) scale(.86);}to{opacity:1;transform:translate(-50%,0) scale(1);}}
@keyframes pbChevronUp{0%{transform:translateY(10px);opacity:.25;}55%{transform:translateY(-4px);opacity:1;}100%{transform:translateY(-14px);opacity:.15;}}
</style>
</head>
<body class="ps">
<div class="conn-dot" id="connDot">Connecting to laptop…</div>
<div class="toast hide" id="toast"></div>
<div class="pk hide" id="pk"><p class="pkt" id="pkt">Choose your layout</p><p class="pksb" id="pksb">Tap a design to start your session</p><div class="pkg" id="pkg"></div><button type="button" class="pk-back hide" id="pkBack">&larr; Back</button></div>
<div class="g" id="gGrid">
  <div class="side side-l" id="sideL">
    <div class="logo off" id="glogo"><img class="lg hide" id="lgImg" alt=""></div>
    <div><p class="msg" id="msg">Tap to start</p><p class="sub" id="sub"></p></div>
    <div><p class="ev" id="ev"></p><p class="dt" id="dt"></p><div class="pwr hide" id="pwr"></div></div>
  </div>
  <div class="frame" id="frame">
    <img id="vRemote" class="vremote" alt="">
    <div class="guide" id="guide" aria-hidden="true"><span>Photo area</span></div>
    <video id="welVid" class="wvid" muted loop playsinline webkit-playsinline autoplay preload="auto" disablepictureinpicture></video>
    <img id="res" class="res" alt="Your photo">
    <div class="pb-print-sheen" id="gPrintSheen" aria-hidden="true"></div>
    <div class="pb-receipt-slot" id="gReceiptSlot" aria-hidden="true"><div class="pb-rs-lip"><i></i><span>THERMAL RECEIPT PRINTER</span></div></div>
    <div class="gready hide" id="gReady"><p class="gready-title">Are you ready?</p><p class="gready-sub" id="gReadySub"></p><div class="gready-acts"><button type="button" class="gready-back hide" id="gReadyBack">&larr; Change layout</button><button type="button" class="gready-btn" id="gReadyBtn">Start</button></div></div>
    <div class="cd" id="cd"><div class="cdw"><svg viewBox="0 0 100 100"><circle class="trk" cx="50" cy="50" r="46"/><circle class="bar" id="bar" cx="50" cy="50" r="46" pathLength="100" stroke-dasharray="100" stroke-dashoffset="0"/></svg><div class="num" id="num">5</div></div></div>
    <div class="lk hide" id="lk"><button class="lkpill" id="lkPill" type="button"></button><div class="lkrow hide" id="lkRow"></div></div>
  </div>
  <div class="side side-r" id="sideR">
    <span class="chip" id="chip">Ready</span>
    <div class="film" id="film"></div>
    <div class="gb hide" id="gb"><button class="gbtn strong hide" id="gRetake" type="button"></button><button class="gbtn hide" id="gDone" type="button"></button></div>
    <div class="side-r-res" id="sideRRes">
      <div class="gqr-wrap" id="gQrWrap">
        <p class="qrtitle" id="qrTitle"></p>
        <div class="qrs hide" id="qrw"></div>
        <button type="button" class="gqr-close" id="gQrClose">Close</button>
      </div>
      <div class="res-actions hide" id="resActions">
        <button class="gbtn hide" id="gScanBtn" type="button"></button>
        <button class="gbtn strong hide" id="gPrintBtn" type="button"></button>
        <button class="gbtn hide" id="gDelBtn" type="button"></button>
        <span class="g-tile-brk" id="gTileBrk" aria-hidden="true"></span>
        <button class="gbtn hide" id="gNextBtn" type="button">Done</button>
      </div>
    </div>
  </div>
</div>
<div class="flash" id="flash"></div>
<div class="pb-ready-splash hide" id="gReadySplash" aria-hidden="true"><div class="pb-rs-curtain-l"></div><div class="pb-rs-curtain-r"></div><div class="pb-rs-fx" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div class="pb-rs-inner"><span class="pb-rs-kicker">READY</span><strong class="pb-rs-title">ARE YOU READY?</strong><span class="pb-rs-sub"></span></div></div>
<div class="pb-print-beat hide" id="gPrintBeat" aria-hidden="true"><div class="pb-pb-icon"><div class="pb-pb-body"></div><div class="pb-pb-paper"></div></div><div class="pb-pb-txt"><span class="pb-pb-title">Thank you!</span><span class="pb-pb-sub">Printing…</span></div></div>
<div class="g-lookup" id="gLookUp" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none" stroke-linecap="round" stroke-linejoin="round"><g class="ch1"><path d="M12 34L32 14L52 34" stroke="rgba(0,0,0,0.55)" stroke-width="11"/><path d="M12 34L32 14L52 34" stroke="#FFFFFF" stroke-width="7"/></g><g class="ch2"><path d="M12 52L32 32L52 52" stroke="rgba(0,0,0,0.55)" stroke-width="11"/><path d="M12 52L32 32L52 52" stroke="#FFFFFF" stroke-width="7"/></g></svg><span>Look Up!</span></div>
<div class="pay-sheet gpay" id="gPay" role="dialog" aria-modal="true" style="display:none"></div>
<button class="gallery-pill hide" id="galleryPill" type="button">▦ Event gallery</button>
<section class="gallery-card hide" id="guestGallery"><h2>All event photos</h2><img id="guestGalleryQr" alt="Gallery QR"><button id="guestGalleryClose" type="button">Close</button></section>
<div class="copies-modal hide" id="copiesModal"><div class="copies-card"><h3 id="copiesTitle">How many copies?</h3><div class="stepper"><button type="button" id="copiesMinus">&minus;</button><b id="copiesVal">1</b><button type="button" id="copiesPlus">+</button></div><p class="copies-left" id="copiesLeft"></p><div class="copies-btns"><button type="button" id="copiesCancel">Cancel</button><button type="button" class="go" id="copiesGo">Print</button></div></div></div>
<div class="copies-modal hide" id="delModal"><div class="copies-card"><h3>Delete this session?</h3><p class="copies-left">This removes the current photo and returns to the welcome screen.</p><div class="copies-btns"><button type="button" id="delCancel">Keep</button><button type="button" class="go" id="delConfirm" style="background:#e11d48;color:#fff;border-color:transparent;">Delete</button></div></div></div>
<img id="gResBrandLogo" alt="">
<div id="gResBrandFooter" aria-hidden="true"></div>
<img class="clogo hide" id="clogo" alt="">
<script>
(function(){
  var TOK = ${safeTok};
  var base = '/bridge/' + TOK;
  var $ = function(id){ return document.getElementById(id); };
  var els = {
    conn: $('connDot'), toast: $('toast'), pk: $('pk'), pkt: $('pkt'), pksb: $('pksb'), pkg: $('pkg'), pkBack: $('pkBack'),
    g: $('gGrid'), sideL: $('sideL'), sideR: $('sideR'), sideRRes: $('sideRRes'),
    glogo: $('glogo'), lgImg: $('lgImg'), clogo: $('clogo'), pwr: $('pwr'),
    msg: $('msg'), sub: $('sub'), ev: $('ev'), dt: $('dt'), chip: $('chip'),
    frame: $('frame'), vRemote: $('vRemote'), guide: $('guide'), res: $('res'), welVid: $('welVid'),
    gReady: $('gReady'), gReadySub: $('gReadySub'), gReadyBtn: $('gReadyBtn'), gReadyBack: $('gReadyBack'),
    cd: $('cd'), bar: $('bar'), num: $('num'), flash: $('flash'),
    lk: $('lk'), lkPill: $('lkPill'), lkRow: $('lkRow'),
    film: $('film'), gb: $('gb'), gRetake: $('gRetake'), gDone: $('gDone'),
    qrw: $('qrw'), qrTitle: $('qrTitle'), gQrWrap: $('gQrWrap'), gQrClose: $('gQrClose'),
    resActions: $('resActions'), gScanBtn: $('gScanBtn'), gPrintBtn: $('gPrintBtn'), gDelBtn: $('gDelBtn'), gTileBrk: $('gTileBrk'), gNextBtn: $('gNextBtn'),
    gResBrandLogo: $('gResBrandLogo'), gResBrandFooter: $('gResBrandFooter'),
    gPrintSheen: $('gPrintSheen'), gReceiptSlot: $('gReceiptSlot'),
    delModal: $('delModal'), delCancel: $('delCancel'), delConfirm: $('delConfirm'),
    galleryPill: $('galleryPill'), galleryCard: $('guestGallery'), galleryQr: $('guestGalleryQr'),
    copiesModal: $('copiesModal'), copiesTitle: $('copiesTitle'), copiesMinus: $('copiesMinus'),
    copiesVal: $('copiesVal'), copiesPlus: $('copiesPlus'), copiesLeft: $('copiesLeft'),
    copiesCancel: $('copiesCancel'), copiesGo: $('copiesGo'),
    gPay: $('gPay'), rs: $('gReadySplash'), beat: $('gPrintBeat'), lookUp: $('gLookUp')
  };
  var paySig = '', ovCssHref = '', beatTimer = null;
  // Styles for the pay screen, the ready splash and the print beat: the laptop sends its own (same look as the booth).
  function loadOvCss(u){
    if (!u) return;
    var href = u.indexOf('/media/') === 0 ? (base + u) : u;
    if (href === ovCssHref) return;
    ovCssHref = href;
    var ln = document.getElementById('ovCss');
    if (!ln) { ln = document.createElement('link'); ln.id = 'ovCss'; ln.rel = 'stylesheet'; document.head.appendChild(ln); }
    ln.href = href;
  }
  var ws = null, curState = null, toastTimer = null, remotePollOn = false, remoteGen = 0, remoteTick = 0;
  var copyCount = 1, copyMax = 1, lastRectSig = '', lastFitSig = '', revealTimers = [];
  var RB_SVG_SCAN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M5 12h14"/></svg>';
  var RB_SVG_PRINT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V4h12v5"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="6" rx="1"/><path d="M9 17h6"/></svg>';
  var RB_SVG_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  function escHtml(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(m){ return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]; });
  }
  function mediaUrl(u){
    if (!u) return '';
    return String(u).indexOf('/media/') === 0 ? (base + u) : String(u);
  }
  function rbTileHtml(head, icon, cap, kind){
    var fallback = kind === 'scan' ? RB_SVG_SCAN : (kind === 'done' ? RB_SVG_CLOSE : RB_SVG_PRINT);
    var src = icon ? mediaUrl(icon) : '';
    var img = src ? ('<img alt="" src="' + escHtml(src) + '">') : fallback;
    return '<span class="rb-h">' + escHtml(head) + '</span><span class="rb-tile">' + img + '</span>' + (cap ? '<span class="rb-c">' + escHtml(cap) + '</span>' : '');
  }
  function rbKeepOnScreen(){
    var el = els.sideRRes;
    if (!el) return;
    el.style.removeProperty('--rb-dx');
    el.style.removeProperty('--rb-dy');
    if (!document.body.classList.contains('rb-pos-custom') || document.body.classList.contains('g-qr-open')) return;
    var r = el.getBoundingClientRect();
    var vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    if (!r || !r.width || !r.height || !vw || !vh) return;
    var m = 8;
    var fit = function(lo, size, view){
      if (size > view - m * 2) return (view - size) / 2 - lo;
      if (lo < m) return m - lo;
      if (lo + size > view - m) return view - m - (lo + size);
      return 0;
    };
    var dx = Math.round(fit(r.left, r.width, vw)), dy = Math.round(fit(r.top, r.height, vh));
    if (dx) el.style.setProperty('--rb-dx', dx + 'px');
    if (dy) el.style.setProperty('--rb-dy', dy + 'px');
  }
  function clearReveal(){
    while (revealTimers.length) { try { clearTimeout(revealTimers.pop()); } catch(e){} }
    if (els.frame) els.frame.classList.remove('pb-anim-receipt-feed', 'pb-anim-studio-slide', 'pb-anim-polaroid', 'pb-anim-flash-confetti', 'pb-receipt-done');
    if (els.gReceiptSlot) els.gReceiptSlot.classList.remove('on', 'retract');
    if (els.gPrintSheen) els.gPrintSheen.classList.remove('on', 'is-develop', 'is-flash');
  }
  function playReveal(style){
    clearReveal();
    if (!els.frame || !style || style === 'none') return;
    var cls = 'pb-anim-' + style;
    void els.frame.offsetWidth;
    els.frame.classList.add(cls);
    if (style === 'receipt-feed') {
      if (els.gReceiptSlot) els.gReceiptSlot.classList.add('on');
      revealTimers.push(setTimeout(function(){
        if (els.gReceiptSlot) els.gReceiptSlot.classList.add('retract');
        if (els.frame) els.frame.classList.add('pb-receipt-done');
      }, 2150));
      revealTimers.push(setTimeout(function(){
        if (els.gReceiptSlot) els.gReceiptSlot.classList.remove('on', 'retract');
        if (els.frame) els.frame.classList.remove(cls, 'pb-receipt-done');
      }, 2750));
    } else if (style === 'studio-slide') {
      if (els.gPrintSheen) {
        els.gPrintSheen.classList.add('on');
        revealTimers.push(setTimeout(function(){ if (els.gPrintSheen) els.gPrintSheen.classList.remove('on'); }, 1750));
      }
      revealTimers.push(setTimeout(function(){ if (els.frame) els.frame.classList.remove(cls); }, 1850));
    } else if (style === 'polaroid') {
      if (els.gPrintSheen) {
        els.gPrintSheen.classList.add('is-develop');
        revealTimers.push(setTimeout(function(){ if (els.gPrintSheen) els.gPrintSheen.classList.remove('is-develop'); }, 2050));
      }
      revealTimers.push(setTimeout(function(){ if (els.frame) els.frame.classList.remove(cls); }, 2150));
    } else if (style === 'flash-confetti') {
      if (els.gPrintSheen) {
        els.gPrintSheen.classList.add('is-flash');
        revealTimers.push(setTimeout(function(){ if (els.gPrintSheen) els.gPrintSheen.classList.remove('is-flash'); }, 720));
      }
      revealTimers.push(setTimeout(function(){ if (els.frame) els.frame.classList.remove(cls); }, 2250));
    }
  }

  // Pictures loaded and decoded ahead of time, and held, so showing them later costs nothing.
  var warmed = {}, warmedKeys = [], pendingReveal = null;
  function warmImg(u){
    if (!u) return null;
    if (warmed[u]) return warmed[u];
    var im = new Image();
    im.src = u;
    if (im.decode) im.decode().catch(function(){});
    warmed[u] = im;
    warmedKeys.push(u);
    while (warmedKeys.length > 6) delete warmed[warmedKeys.shift()];
    return im;
  }
  function imgReady(im){
    if (!im || !im.decode || !(im.src || (im.getAttribute && im.getAttribute('src')))) return Promise.resolve();
    return im.decode().catch(function(){});
  }
  // The laptop says "reveal" before the finished photo has reached the tablet (it is still on its way over Wi-Fi), so the
  // animation used to start on the old picture and stutter while the new photo and the background loaded. Hold it until both
  // are ready.
  function cancelReveal(){
    if (pendingReveal) clearTimeout(pendingReveal.timer);
    pendingReveal = null;
    document.body.classList.remove('pb-reveal-wait');
  }
  function startReveal(){
    var style = pendingReveal && pendingReveal.style;
    cancelReveal();
    playReveal(style);
  }
  function askReveal(style){
    cancelReveal();
    clearReveal();
    if (!style || style === 'none') return;
    // Already on the result screen with its photo loaded: nothing to wait for.
    if (curState && curState.isResult && els.res.complete !== false) { playReveal(style); return; }
    var p = pendingReveal = { style: style, sawResult: false, n: 0, timer: 0 };
    // Never leave the photo hidden: play after 4 s whatever happened (or drop it if the result screen never came).
    p.timer = setTimeout(function(){ if (pendingReveal !== p) return; if (p.sawResult) startReveal(); else cancelReveal(); }, 4000);
    document.body.classList.add('pb-reveal-wait');
    if (curState && curState.isResult) readyReveal();
  }
  function readyReveal(){
    var p = pendingReveal;
    if (!p) return;
    p.sawResult = true;
    var n = ++p.n;
    var st = curState || {};
    var bg = (st.resBg && st.resBg.url) || (st.resTheme && st.resTheme.bg) || '';
    Promise.all([imgReady(els.res), imgReady(warmImg(mediaUrl(bg)))]).then(function(){ if (pendingReveal === p && p.n === n) startReveal(); });
  }

  function sendAction(action, extra){
    if (!ws || ws.readyState !== 1) return;
    try { ws.send(JSON.stringify(Object.assign({ type: 'action', action: action }, extra || {}))); } catch(e){}
  }
  function showToast(msg){
    if (!msg) return;
    els.toast.textContent = msg;
    els.toast.classList.remove('hide');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ els.toast.classList.add('hide'); }, 3500);
  }
  function fitFrame(){
    if (!els.frame) return;
    var st = curState || {};
    var ps = st.psMode !== false;
    var welFull = !!st.welFull;
    var fa = Number((!ps && st.isWelcome && st.wa) ? st.wa : (st.ga || 0.8));
    if (!(fa > 0)) fa = 0.8;
    fa = Math.max(0.35, Math.min(2.8, fa));
    document.body.style.setProperty('--fa', String(fa));
    var vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    if (!vw || !vh) return;
    if (ps && st.isResult && st.resWin) {
      document.body.style.setProperty('--rw-r', Math.round((Number(st.resWin.r) || 0) / 100 * vw) + 'px');
      if (lastFitSig !== 'reswin') {
        lastFitSig = 'reswin';
        els.frame.style.removeProperty('width');
        els.frame.style.removeProperty('height');
        els.frame.style.removeProperty('aspect-ratio');
      }
      return;
    }
    if ((ps && !st.isResult) || welFull) {
      if (lastFitSig !== 'css') {
        lastFitSig = 'css';
        els.frame.style.removeProperty('width');
        els.frame.style.removeProperty('height');
        els.frame.style.removeProperty('aspect-ratio');
      }
      return;
    }
    var port = vh > vw;
    var availW, availH;
    if (ps && st.isResult) {
      var qrPopShow = st.qrPop === 'show';
      var qrPopWait = st.qrPop === 'wait';
      var rbLay = (st.resBtn && st.resBtn.layout) || 'default';
      var rbFloat = rbLay === 'floating-top' || !!(st.resBtn && st.resBtn.hasPos);
      var hasSide = !!(st.showQr || st.printShow || st.nextShow) && !qrPopShow && !qrPopWait && !rbFloat;
      var topPad = (rbLay === 'floating-top' && !(st.resBtn && st.resBtn.hasPos)) ? Math.round(Math.min(108, Math.max(68, vw * 0.10)) * (Number(st.resBtn.scale) || 1) + 28) : 0;
      var footPad = (st.resFooter && st.resFooter.onRes) ? Math.round(vh * ((Number(st.resFooter.h) || 0) / 100) + 20) : 0;
      if (port) {
        var srH = (hasSide && els.sideRRes && els.sideRRes.offsetHeight) ? els.sideRRes.offsetHeight : 0;
        availW = vw * 0.92;
        availH = hasSide ? Math.max(150, vh * 0.91 - srH - footPad) : Math.max(150, vh * 0.88 - topPad - footPad);
      } else {
        availW = hasSide ? vw * 0.60 : vw * 0.92;
        availH = Math.max(150, (hasSide ? vh * 0.86 : vh * 0.90) - topPad - footPad);
      }
    } else {
      if (port) {
        var sLH = (els.sideL && els.sideL.offsetHeight) ? els.sideL.offsetHeight : 0;
        var sRH = (els.sideR && els.sideR.offsetHeight) ? els.sideR.offsetHeight : 0;
        availW = Math.max(120, vw * 0.94);
        availH = Math.max(140, vh * 0.92 - sLH - sRH);
      } else {
        availW = Math.max(160, vw * 0.56);
        availH = Math.max(160, vh * 0.94);
      }
    }
    var w = Math.max(80, Math.round(Math.min(availW, availH * fa)));
    var h = Math.max(80, Math.round(w / fa));
    var sig = w + 'x' + h + ':' + fa.toFixed(4);
    if (sig !== lastFitSig) {
      lastFitSig = sig;
      els.frame.style.setProperty('width', w + 'px', 'important');
      els.frame.style.setProperty('height', h + 'px', 'important');
      els.frame.style.setProperty('aspect-ratio', String(fa));
    }
  }
  function syncNativePreview(){
    var b = window.__PBTabletBridge;
    if (!b || typeof b.setPreviewRect !== 'function') return;
    var st = curState || {};
    var showCam = !st.hideCam && !st.useRemoteStream;
    var r = els.frame.getBoundingClientRect();
    var dpr = window.devicePixelRatio || 1;
    var left = Math.round(r.left * dpr), top = Math.round(r.top * dpr), w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    var bg = st.psMode ? '#0d0c0e' : '#F5F1EA';
    var mir = (st.mirror !== undefined) ? !!st.mirror : true;
    var sig = [left, top, w, h, showCam ? 1 : 0, mir ? 1 : 0, bg].join('|');
    if (sig !== lastRectSig) {
      lastRectSig = sig;
      try { b.setPreviewRect(left, top, w, h, !!showCam, mir, bg); } catch(e){}
    }
  }
  // The laptop camera's live picture, one frame after another. Each frame gets 4 s: a request that never answers (a Wi-Fi blip,
  // the laptop busy or restarting) used to stop the loop for good, with remotePollOn left on, so the tablet showed one frozen
  // picture until the page was opened again. A loop that has not moved for 6 s is replaced by a new one the next time the
  // laptop sends the screen.
  function startRemoteLoop(){
    if (remotePollOn && Date.now() - remoteTick < 6000) return;
    remotePollOn = true;
    var gen = ++remoteGen;
    remoteTick = Date.now();
    var img = els.vRemote;
    function step(){
      if (gen !== remoteGen) return;
      if (!curState || !curState.useRemoteStream) { remotePollOn = false; img.style.display = 'none'; return; }
      remoteTick = Date.now();
      var next = new Image(), settled = false;
      var guard = setTimeout(function(){ finish(false); }, 4000);
      function finish(ok){
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        next.onload = null;
        next.onerror = null;
        if (!ok) { try { next.src = ''; } catch(e){} }
        if (gen !== remoteGen) return;
        if (!curState || !curState.useRemoteStream) { remotePollOn = false; return; }
        if (ok) {
          img.src = next.src;
          img.style.display = 'block';
        }
        setTimeout(step, ok ? 35 : 200);
      }
      next.onload = function(){ finish(true); };
      next.onerror = function(){ finish(false); };
      next.src = base + '/media/remoteFrame?t=' + Date.now();
    }
    step();
  }
  // Each part of the screen is drawn on its own: an error in one (a bad picture, a missing field) must not stop the QR code,
  // the buttons or the photo from showing.
  function safe(name, fn){ try { fn(); } catch (e) { try { console.log('guest screen: ' + name + ' failed: ' + (e && e.message)); } catch (e2) { } } }
  function applyUi(ui){
    if (!ui) return;
    var rs = document.documentElement.style;
    var map = { cd: '--ui-cd-scale', btn: '--ui-btn-scale', film: '--ui-film-scale', filter: '--ui-filter-scale', cdOp: '--ui-cd-opacity', btnOp: '--ui-btn-opacity', filmOp: '--ui-film-opacity' };
    Object.keys(map).forEach(function(k){ var v = parseFloat(ui[k]); if (v > 0) rs.setProperty(map[k], String(v)); });
    document.body.classList.toggle('film-side', ui.filmPos === 'side');
    var cdPos = (ui.cdPos === 'top' || ui.cdPos === 'bottom') ? ui.cdPos : 'center';
    document.body.classList.toggle('cd-pos-center', cdPos === 'center');
    document.body.classList.toggle('cd-pos-bottom', cdPos === 'bottom');
  }
  // The chosen filter size, drawn only as big as fits under the "Start" button.
  var lkHome = null;
  function fitLooks(st){
    var el = els.lk, want = parseFloat(st.ui && st.ui.filter) || 1;
    var set = function(k){ el.style.setProperty('--ui-filter-scale', String(k)); };
    set(want); el.classList.add('lk-wrap');
    var btn = els.gReadyBtn, ready = btn && !els.gReady.classList.contains('hide');
    // An upright tablet has room under the camera picture, so the open looks move out of it on "Are you ready?".
    if (!lkHome) lkHome = el.parentNode;
    var below = !!(ready && !els.lkRow.classList.contains('hide') && window.innerHeight > window.innerWidth);
    var host = below ? document.body : lkHome;
    if (el.parentNode !== host) host.appendChild(el);
    el.style.position = below ? 'fixed' : '';
    if (els.lkRow.classList.contains('hide')) return;
    var limit = ready ? btn.getBoundingClientRect().bottom + 12 : window.innerHeight * 0.4;
    var fits = function(){ return els.lkRow.getBoundingClientRect().top >= limit; };
    var shrink = function(){ var k = want; set(k); while (!fits() && k > 1) { k = Math.max(1, Math.round((k - 0.1) * 100) / 100); set(k); } };
    shrink();
    if (!fits()) { el.classList.remove('lk-wrap'); shrink(); }   // too many looks to stack: one line that scrolls sideways
  }
  // The chosen size of the layout choices (Setup > Session > Display), drawn only as big as still shows one whole card.
  function fitChoices(st){
    var g = els.pkg, want = parseFloat(st.ui && st.ui.pick) || 1;
    if (!st.pickOpen || !g.children.length) return;
    var top = g.scrollTop;
    g.style.zoom = '';
    if (want === 1) return;
    var h = 0, w = 0, cs = getComputedStyle(g), px = function(k){ return parseFloat(cs[k]) || 0; };
    [].forEach.call(g.children, function(b){
      var im = b.querySelector('img'), ih = im ? im.offsetHeight : 0, full = ih;
      if (im && !(im.complete && im.naturalHeight)) full = Math.max(ih, parseFloat(getComputedStyle(im).maxHeight) || 0);
      h = Math.max(h, b.offsetHeight - ih + full); w = Math.max(w, b.offsetWidth);
    });
    var k = want;
    if (h > 0 && g.clientHeight > 0) {
      var max = 0.995 * Math.min(g.clientHeight / (h + px('paddingTop') + px('paddingBottom')), g.clientWidth / (w + px('paddingLeft') + px('paddingRight')));
      k = Math.max(Math.min(want, 1), Math.min(want, max));
    }
    g.style.zoom = String(Math.round(k * 1000) / 1000);
    g.scrollTop = top;
  }
  function applyState(st){
    st = st || {};
    curState = st;
    var ps = st.psMode !== false;
    safe('settings', function(){
      applyUi(st.ui);
      document.body.classList.toggle('ps', ps);
      document.body.classList.toggle('opaque-bg', !!(st.hideCam || st.useRemoteStream));
      document.body.classList.toggle('wel', !!st.welFull);
      document.body.classList.toggle('wel-full', !!st.welFullPs);
      var rb = (ps && st.isResult && st.resBtn) ? st.resBtn : null;
      var rbIsIcon = !!(rb && rb.layout === 'icon');
      var rbIsTop = !!(rb && rb.layout === 'floating-top');
      var rbShowScan = !!(ps && st.isResult && (rbIsIcon || rbIsTop) && st.showQr);
      document.body.classList.toggle('is-result', !!(ps && st.isResult));
      document.body.classList.toggle('has-qr', !!(ps && st.showQr));
      document.body.classList.toggle('has-res-actions', !!(ps && st.isResult && (st.printShow || st.nextShow || rbShowScan)));
      document.body.classList.toggle('edit-preview', !!st.editPreview);
      document.body.classList.toggle('qrpop-wait', st.qrPop === 'wait');
      document.body.classList.toggle('qrpop-show', st.qrPop === 'show');
      if (!st.isResult) {
        document.body.classList.remove('g-qr-open');
        if (els.delModal) els.delModal.classList.add('hide');
        clearReveal();
        if (pendingReveal && pendingReveal.sawResult) cancelReveal();
      }
      // Pictures the next screens need (the Result background), sent by the laptop before they are shown.
      (st.warm || []).forEach(function(u){ warmImg(mediaUrl(u)); });
      var rt = st.resTheme;
      var rtOn = !!(ps && st.isResult && rt && rt.on);
      var rbs = document.body.style;
      document.body.classList.toggle('res-themed', rtOn);
      if (rtOn) {
        var bgTarget = rt.bg ? mediaUrl(rt.bg) : '';
        rbs.setProperty('--res-bg-color', '#1C1A1E');
        rbs.setProperty('--res-bg-size', 'cover');
        rbs.setProperty('--res-bg-repeat', 'no-repeat');
        rbs.setProperty('--res-bg-pos', 'center');
        if (bgTarget) rbs.setProperty('--res-bg-img', 'url("' + bgTarget + '")');
        else rbs.removeProperty('--res-bg-img');
        if (rt.cardBg) rbs.setProperty('--res-card-bg', rt.cardBg);
        if (rt.ink) rbs.setProperty('--res-card-ink', rt.ink);
        if (rt.border) rbs.setProperty('--res-card-border', rt.border);
        if (rt.radius) rbs.setProperty('--res-card-radius', rt.radius + 'px');
        if (rt.btnBg) rbs.setProperty('--res-btn-bg', rt.btnBg);
        if (rt.btnInk) rbs.setProperty('--res-btn-ink', rt.btnInk);
        if (rt.decoSecondary) rbs.setProperty('--res-deco-secondary', rt.decoSecondary);
        if (rt.titleFont) rbs.setProperty('--res-title-font', rt.titleFont);
        document.body.setAttribute('data-res-deco', rt.decoStyle || 'none');
      } else {
        document.body.removeAttribute('data-res-deco');
      }
      var rbg = (ps && st.isResult && st.resBg && st.resBg.hasCustom) ? st.resBg : null;
      document.body.classList.toggle('res-custom-bg', !!rbg);
      if (rbg) {
        var rbgUrl = rbg.url ? mediaUrl(rbg.url) : '';
        var rbgImg = rbgUrl ? ('url("' + rbgUrl + '")' + (rbg.soft ? ', url("' + rbg.soft + '")' : '')) : 'none';
        rbs.setProperty('--res-bg-color', rbg.color || '#1C1A1E');
        rbs.setProperty('--res-bg-img', rbgImg);
        rbs.setProperty('--res-bg-size', rbg.size || 'cover');
        rbs.setProperty('--res-bg-repeat', rbg.repeat || 'no-repeat');
        rbs.setProperty('--res-bg-pos', rbg.pos || 'center');
      } else if (!rtOn) {
        rbs.removeProperty('--res-bg-color');
        rbs.removeProperty('--res-bg-img');
        rbs.removeProperty('--res-bg-size');
        rbs.removeProperty('--res-bg-repeat');
        rbs.removeProperty('--res-bg-pos');
      }
      var qbg = (ps && st.isResult && st.qrOwnBg && st.qrOwnBg.url) ? st.qrOwnBg : null;
      document.body.classList.toggle('qr-own-bg', !!qbg);
      if (qbg) {
        var qbgUrl = mediaUrl(qbg.url);
        var qbgImg = 'url("' + qbgUrl + '")' + (qbg.soft ? ', url("' + qbg.soft + '")' : '');
        rbs.setProperty('--qr-bg-color', qbg.color || '#1C1A1E');
        rbs.setProperty('--qr-bg-img', qbgImg);
        rbs.setProperty('--qr-bg-size', qbg.size || 'cover');
        rbs.setProperty('--qr-bg-repeat', qbg.repeat || 'no-repeat');
        rbs.setProperty('--qr-bg-pos', qbg.pos || 'center');
      } else {
        rbs.removeProperty('--qr-bg-color');
        rbs.removeProperty('--qr-bg-img');
        rbs.removeProperty('--qr-bg-size');
        rbs.removeProperty('--qr-bg-repeat');
        rbs.removeProperty('--qr-bg-pos');
      }
      var rw = (ps && st.isResult && st.resWin) ? st.resWin : null;
      document.body.classList.toggle('res-win-on', !!rw);
      if (rw) {
        var rvw = window.innerWidth || 1000;
        rbs.setProperty('--rw-x', rw.x + '%');
        rbs.setProperty('--rw-y', rw.y + '%');
        rbs.setProperty('--rw-w', rw.w + '%');
        rbs.setProperty('--rw-h', rw.h + '%');
        rbs.setProperty('--rw-r', Math.round((Number(rw.r) || 0) / 100 * rvw) + 'px');
        rbs.setProperty('--rw-fit', rw.fit === 'cover' ? 'cover' : 'contain');
      }
      var rlg = (ps && st.isResult && st.resLogo && st.resLogo.url) ? st.resLogo : null;
      if (els.gResBrandLogo) {
        if (rlg) {
          var lgU = mediaUrl(rlg.url);
          var hasLgX = rlg.x != null && isFinite(Number(rlg.x));
          rbs.setProperty('--rbr-logo-w', String(rlg.w || 24));
          rbs.setProperty('--rbr-logo-y', String(rlg.y != null ? rlg.y : 3));
          rbs.setProperty('--rbr-logo-x', String(hasLgX ? rlg.x : 50));
          if (els.gResBrandLogo.getAttribute('data-src') !== lgU) { els.gResBrandLogo.setAttribute('data-src', lgU); els.gResBrandLogo.src = lgU; }
          els.gResBrandLogo.classList.add('on');
          els.gResBrandLogo.classList.toggle('pos-custom', hasLgX);
          els.gResBrandLogo.classList.toggle('align-left', !hasLgX && rlg.align === 'left');
          els.gResBrandLogo.classList.toggle('align-right', !hasLgX && rlg.align === 'right');
        } else {
          els.gResBrandLogo.classList.remove('on');
        }
      }
      var rft = (st.resFooter && st.resFooter.url) ? st.resFooter : null;
      document.body.classList.toggle('has-res-footer', !!(ps && st.isResult && rft && rft.onRes));
      if (els.gResBrandFooter) {
        if (rft) {
          var ftU = mediaUrl(rft.url);
          rbs.setProperty('--rbr-foot-h', String(rft.h || 7));
          rbs.setProperty('--rbr-foot-img', 'url("' + ftU + '")');
          rbs.setProperty('--rbr-foot-size', rft.size || 'auto 100%');
          rbs.setProperty('--rbr-foot-repeat', rft.repeat || 'repeat-x');
          rbs.setProperty('--rbr-foot-pos', rft.pos || 'center bottom');
          els.gResBrandFooter.classList.toggle('on-res', !!rft.onRes);
          els.gResBrandFooter.classList.toggle('on-wel', !!rft.onWel);
        } else {
          rbs.removeProperty('--rbr-foot-h');
          rbs.removeProperty('--rbr-foot-img');
          els.gResBrandFooter.classList.remove('on-res', 'on-wel');
        }
      }
      var rbHasDel = !!(rbIsTop && rb && rb.showDeleteBtn);
      var rbHasPos = !!(rb && rb.hasPos && rb.posX != null && rb.posY != null);
      document.body.classList.toggle('rb-icon', rbIsIcon);
      document.body.classList.toggle('rb-top', rbIsTop);
      document.body.classList.toggle('rb-nobox', !!(rb && (rb.hideCardBox || rbIsTop)));
      document.body.classList.toggle('rb-has-del', rbHasDel);
      document.body.classList.toggle('rb-pos-custom', rbHasPos);
      document.body.classList.toggle('rb-done-c', !!(rb && rb.doneBg));
      if (rb) {
        rbs.setProperty('--rb-scale', String(rb.scale || 1));
        rbs.setProperty('--rb-radius', String(rb.radius != null ? rb.radius : 22) + '%');
        if (rb.font) rbs.setProperty('--rb-font', rb.font); else rbs.removeProperty('--rb-font');
        if (rb.tileInk) rbs.setProperty('--rb-tile-ink', rb.tileInk); else rbs.removeProperty('--rb-tile-ink');
        if (rb.labelInk) rbs.setProperty('--rb-label-ink', rb.labelInk); else rbs.removeProperty('--rb-label-ink');
        if (rb.scanBg) { rbs.setProperty('--scan-btn-bg', rb.scanBg); rbs.setProperty('--scan-btn-ink', rb.scanInk || '#ffffff'); }
        else { rbs.removeProperty('--scan-btn-bg'); rbs.removeProperty('--scan-btn-ink'); }
        if (rb.doneBg) { rbs.setProperty('--done-btn-bg', rb.doneBg); rbs.setProperty('--done-btn-ink', rb.doneInk || '#ffffff'); }
        else { rbs.removeProperty('--done-btn-bg'); rbs.removeProperty('--done-btn-ink'); }
        if (rbHasPos) { rbs.setProperty('--rb-x', String(rb.posX)); rbs.setProperty('--rb-y', String(rb.posY)); }
        else { rbs.removeProperty('--rb-x'); rbs.removeProperty('--rb-y'); }
        if (rbIsTop && !rbHasPos && rb.autoTop != null) rbs.setProperty('--rb-auto-top', rb.autoTop + 'vh');
        else rbs.removeProperty('--rb-auto-top');
      } else {
        ['--rb-scale', '--rb-radius', '--rb-font', '--rb-tile-ink', '--rb-label-ink', '--scan-btn-bg', '--scan-btn-ink', '--done-btn-bg', '--done-btn-ink', '--rb-x', '--rb-y', '--rb-auto-top'].forEach(function(k){ rbs.removeProperty(k); });
      }
      var pbt = st.printBtnTheme;
      var pbs = document.body.style;
      if (pbt && pbt.bg) {
        pbs.setProperty('--print-btn-bg', pbt.bg);
        if (pbt.ink) pbs.setProperty('--print-btn-ink', pbt.ink);
        if (pbt.border) pbs.setProperty('--print-btn-border', pbt.border);
      } else {
        pbs.removeProperty('--print-btn-bg');
        pbs.removeProperty('--print-btn-ink');
        pbs.removeProperty('--print-btn-border');
      }
      if (st.ga) document.body.style.setProperty('--ga', String(st.ga));
      if (st.wa) document.body.style.setProperty('--wa', String(st.wa));
      if (st.boxAspect) els.film.style.setProperty('--box-aspect', String(st.boxAspect));
      els.ev.textContent = st.ev || '';
      els.dt.textContent = st.dt || '';
      els.msg.textContent = st.msg || 'Tap to start';
      els.sub.textContent = st.sub || '';
      els.chip.textContent = st.chip || 'Ready';
    });

    safe('photo', function(){
      if (st.resSrc) {
        var target = st.resSrc.indexOf('/media/') === 0 ? (base + st.resSrc) : st.resSrc;
        if (els.res.getAttribute('data-src') !== target) { els.res.setAttribute('data-src', target); els.res.src = target; }
        els.res.style.display = 'block';
        els.res.style.background = (!st.hideCam || st.welVid) ? 'transparent' : '';
        var fit = (ps && st.isResult && st.resWin) ? (st.resWin.fit === 'cover' ? 'cover' : 'contain') : (st.resFit || 'contain');
        var vw = window.innerWidth || 0, vh = window.innerHeight || 0;
        var vpAr = (vw && vh) ? (vw / vh) : 0;
        if (st.welFullPs && st.welCard && st.wa && vpAr && (((vw < vh && st.wa > 1.05) || (vw > vh && st.wa < 0.95)) || Math.max(vpAr / st.wa, st.wa / vpAr) > 1.08)) {
          fit = 'contain';
        }
        els.res.style.objectFit = fit;
      } else {
        els.res.style.display = 'none';
        els.res.removeAttribute('data-src');
      }
    });
    safe('reveal', function(){ if (pendingReveal && ps && st.isResult) readyReveal(); });

    // Start-screen idle video: played here, muted (the laptop plays the sound). The laptop picks which video, so it always loops here.
    safe('idle video', function(){
      var wv = els.welVid;
      if (!wv) return;
      if (st.welVid && st.isWelcome) {
        var vt = st.welVid.indexOf('/media/') === 0 ? (base + st.welVid) : st.welVid;
        if (wv.getAttribute('data-src') !== vt) { wv.setAttribute('data-src', vt); wv.src = vt; }
        wv.muted = true;
        wv.style.objectFit = st.welVidFit || 'cover';
        wv.style.display = 'block';
        if (wv.paused) { try { var pp = wv.play(); if (pp && pp.catch) pp.catch(function(){}); } catch (e) { } }
      } else if (wv.getAttribute('data-src')) {
        try { wv.pause(); } catch (e) { }
        wv.removeAttribute('data-src');
        try { wv.removeAttribute('src'); wv.load(); } catch (e) { }
        wv.style.display = 'none';
      } else {
        wv.style.display = 'none';
      }
    });

    safe('payment', function(){
      var gp = els.gPay;
      if (st.payOn) {
        loadOvCss(st.ovCss);
        var html = st.payHtml || '';
        if (paySig !== html) {
          paySig = html;
          gp.innerHTML = html;
          var ims = gp.querySelectorAll('img');
          for (var i = 0; i < ims.length; i++) { var sv = ims[i].getAttribute('src') || ''; if (sv.indexOf('/media/') === 0) ims[i].setAttribute('src', base + sv); }
        }
        gp.style.display = '';
        document.body.classList.add('pay-open');
      } else if (paySig || gp.style.display !== 'none') {
        paySig = '';
        gp.innerHTML = '';
        gp.style.display = 'none';
        document.body.classList.remove('pay-open');
      }
    });

    safe('live picture', function(){
      if (st.useRemoteStream) {
        els.vRemote.style.transform = st.remoteMirror ? 'scaleX(-1)' : 'scaleX(1)';
        els.vRemote.style.filter = st.filterCss || '';
        startRemoteLoop();
      } else {
        els.vRemote.style.display = 'none';
      }
    });

    safe('photo guide', function(){
      var g = st.guide;
      var l = g ? Number(g.l) : -1, t = g ? Number(g.t) : -1, w = g ? Number(g.w) : 0, h = g ? Number(g.h) : 0;
      var on = !!(g && !st.hideCam && !st.isResult && !st.pickOpen && !st.editPreview && l >= 0 && l <= 100 && t >= 0 && t <= 100 && w > 0 && w <= 100 && h > 0 && h <= 100);
      if (on) {
        els.guide.style.left = l + '%';
        els.guide.style.top = t + '%';
        els.guide.style.width = w + '%';
        els.guide.style.height = h + '%';
      }
      els.guide.classList.toggle('on', on);
    });

    safe('countdown', function(){
      if (st.editPreview) {
        // The live resize preview (Setup: Resize on the guest screen): a sample countdown, sample photos and the buttons.
        els.cd.style.display = 'flex'; els.cd.classList.remove('pausing');
        els.num.textContent = '3'; els.num.classList.remove('word'); els.bar.style.strokeDashoffset = '0';
      } else if (!st.countingDown) {
        els.cd.style.display = 'none';
      }
    });

    safe('get ready', function(){
      els.gReady.classList.toggle('hide', !st.showReady);
      if (st.showReady) {
        els.gReadySub.textContent = '';
        els.gReadyBtn.textContent = st.readyBtn || 'Start';
      }
      if (els.gReadyBack) els.gReadyBack.classList.toggle('hide', !(st.showReady && st.readyBackShow));
    });

    safe('layout picker', function(){
      els.pk.classList.toggle('hide', !st.pickOpen);
      if (st.pickOpen) {
        els.pkt.textContent = st.pickTitle || 'Choose your layout';
        els.pksb.textContent = st.pickSub || 'Tap a design to start your session';
        if (els.pkBack) els.pkBack.classList.toggle('hide', !st.pickCanBack);
        els.pkg.classList.toggle('tier', !!st.pickTier);
        els.pkg.classList.toggle('tier-bw', !!st.pickBwStep);
        var list = st.layouts || [];
        var keysSig = (st.pickTier ? 'T:' : '') + (st.pickBwStep ? 'B:' : '') + list.map(function(x){ return x.k; }).join('|');
        var sig = (st.pickTier ? 'T:' : '') + (st.pickBwStep ? 'B:' : '') + list.map(function(x){ return x.k + ':' + x.thumb + ':' + (x.tag || ''); }).join('|');
        if (els.pkg.getAttribute('data-sig') !== sig) {
          els.pkg.setAttribute('data-sig', sig);
          var canPatch = els.pkg.getAttribute('data-ksig') === keysSig && els.pkg.children && els.pkg.children.length === list.length;
          if (canPatch) {
            list.forEach(function(item, idx){
              var b = els.pkg.children[idx];
              var im = b && b.querySelector && b.querySelector('img');
              var ns = item.thumb && item.thumb.indexOf('/media/') === 0 ? (base + item.thumb) : (item.thumb || '');
              if (im && im.src !== ns) im.src = ns;
            });
          } else {
            els.pkg.setAttribute('data-ksig', keysSig);
            els.pkg.innerHTML = '';
            list.forEach(function(item){
              var b = document.createElement('button');
              b.type = 'button'; b.className = 'pkb'; b.setAttribute('data-k', item.k);
              var im = document.createElement('img');
              im.src = item.thumb && item.thumb.indexOf('/media/') === 0 ? (base + item.thumb) : (item.thumb || '');
              var sp = document.createElement('span'); sp.textContent = item.name || '';
              var sh = document.createElement('span'); sh.className = 'pks'; sh.textContent = item.shots || '';
              b.append(im, sp, sh);
              if (item.tag) {
                var tg = document.createElement('span');
                tg.className = 'pktag' + (item.tagCls ? ' ' + item.tagCls : '');
                tg.textContent = item.tag;
                b.append(tg);
              }
              b.onclick = function(e){ e.stopPropagation(); sendAction('pickLayout', { key: item.k }); };
              els.pkg.appendChild(b);
            });
          }
        }
        [].forEach.call(els.pkg.children, function(b, idx){ b.classList.toggle('sel', idx === st.pickIdx); });
        fitChoices(st);
      }
    });

    safe('looks', function(){
      els.lk.classList.toggle('hide', !st.looksShow);
      if (st.looksShow) {
        els.lkPill.textContent = '✨ Look: ' + (st.lookLabel || st.lookKey || 'Normal');
        els.lkPill.classList.toggle('hide', !!st.looksPinned);
        els.lkRow.classList.toggle('hide', !st.looksOpen);
        var lsig = (st.looks || []).map(function(l){ return l.k; }).join(',');
        if (els.lkRow.getAttribute('data-sig') !== lsig) {
          els.lkRow.setAttribute('data-sig', lsig);
          els.lkRow.innerHTML = '';
          (st.looks || []).forEach(function(l){
            var lb = document.createElement('button');
            lb.type = 'button'; lb.className = 'lkb'; lb.setAttribute('data-k', l.k); lb.textContent = l.label;
            lb.onclick = function(e){ e.stopPropagation(); sendAction('pickLook', { key: l.k }); };
            els.lkRow.appendChild(lb);
          });
        }
        [].forEach.call(els.lkRow.children, function(b){ b.classList.toggle('on', b.getAttribute('data-k') === st.lookKey); });
        fitLooks(st);
      }
    });

    safe('photo strip', function(){
      var shots = st.shots || [];
      els.film.classList.toggle('hide', !!(st.showQr || st.isResult));
      var anyShot = !!st.editPreview || shots.some(function(s){ return !!s.src; });
      els.film.classList.toggle('no-shots', !anyShot);
      document.body.classList.toggle('has-film-shots', anyShot && !st.showQr);
      document.body.classList.toggle('is-shooting', !!st.isShooting);
      document.body.classList.toggle('in-pause', !!st.inPause);
      document.body.classList.toggle('in-review', !!st.inReview);
      els.film.style.setProperty('--n', String(Math.max(1, shots.length)));
      if (els.film.children.length !== shots.length) {
        els.film.innerHTML = '';
        for (var i = 0; i < shots.length; i++) els.film.appendChild(document.createElement('div'));
      }
      shots.forEach(function(s, i){
        var d = els.film.children[i];
        d.className = (s.src ? 'f ' : '') + (s.pick ? 'pick ' : '') + (s.sel ? 'sel' : '');
        d.style.backgroundImage = s.src ? 'url("' + s.src + '")' : '';
        d.onclick = s.pick ? function(e){ e.stopPropagation(); sendAction('retakeIndex', { index: i }); } : null;
      });
    });

    safe('retake and done', function(){
      els.gRetake.textContent = st.retakeText || 'Retake';
      els.gRetake.classList.toggle('hide', !st.retakeShow);
      els.gDone.textContent = st.doneText || 'Done';
      els.gDone.classList.toggle('hide', !st.doneShow);
      var showGb = !!(st.retakeShow || st.doneShow || st.editPreview);
      els.gb.classList.toggle('hide', !showGb);
      document.body.classList.toggle('has-gb', showGb);
    });

    safe('QR codes', function(){
      els.qrw.classList.toggle('hide', !st.showQr);
      els.qrw.classList.toggle('two', (st.qrs || []).length > 1);
      document.body.classList.toggle('qr-guide', !!(st.showQr && (st.qrNote || (st.qrs || []).some(function(q){ return q.kind === 'wifi'; }))));
      els.qrTitle.textContent = st.qrPop === 'show' ? (st.qrTitle || '') : '';
      if (st.showQr) {
        var qrs = st.qrs || [];
        var qsig = qrs.map(function(q){ return q.kind + '|' + (q.src ? q.src.length + ':' + q.src.slice(-24) : 'wait') + '|' + q.label + '|' + (q.sub || []).join('|'); }).join(',') + '|' + (st.qrNote || '');
        if (els.qrw.getAttribute('data-sig') !== qsig) {
          els.qrw.setAttribute('data-sig', qsig);
          els.qrw.innerHTML = '';
          qrs.forEach(function(q){
            var box = document.createElement('div'); box.className = 'qrb';
            var qbox = document.createElement('div'); qbox.className = 'qr';
            if (q.src) { var im = document.createElement('img'); im.src = q.src; im.alt = 'QR code'; qbox.appendChild(im); }
            else { var sp = document.createElement('span'); sp.textContent = q.wait || 'Preparing…'; qbox.appendChild(sp); }
            var lbl = document.createElement('span'); lbl.className = 'qrl'; lbl.textContent = q.label || '';
            box.append(qbox, lbl);
            (q.sub || []).forEach(function(t){ var sb = document.createElement('span'); sb.className = 'qrsub'; sb.textContent = t; box.appendChild(sb); });
            els.qrw.appendChild(box);
          });
          if (st.qrNote) { var nt = document.createElement('p'); nt.className = 'qrnote'; var ns = document.createElement('span'); ns.textContent = st.qrNote; nt.appendChild(ns); els.qrw.appendChild(nt); }
        }
      }
    });

    safe('print and done', function(){
      var rb = (ps && st.isResult && st.resBtn) ? st.resBtn : null;
      var isIcon = !!(rb && rb.layout === 'icon');
      var isTop = !!(rb && rb.layout === 'floating-top');
      var isCustomMode = isIcon || isTop;
      var hasDel = !!(isTop && rb && rb.showDeleteBtn);
      var showPrint = !!(st.isResult && st.printShow);
      var showNext = !!(st.isResult && st.nextShow);
      var showScan = !!(ps && st.isResult && isCustomMode && st.showQr);
      var showDel = !!(ps && st.isResult && hasDel);
      els.resActions.classList.toggle('hide', !showPrint && !showNext && !showScan && !showDel);
      if (els.gScanBtn) {
        els.gScanBtn.classList.toggle('hide', !showScan);
        els.gScanBtn.classList.toggle('rb-tilebtn', showScan);
        if (showScan) els.gScanBtn.innerHTML = rbTileHtml(rb.scanHeading || 'SCAN', rb.scanIcon, rb.scanCaption || '', 'scan');
      }
      if (els.gDelBtn) {
        els.gDelBtn.classList.toggle('hide', !showDel);
        els.gDelBtn.classList.toggle('rb-tilebtn', showDel);
        if (showDel) els.gDelBtn.innerHTML = rbTileHtml('DELETE', '', '', 'done');
      }
      els.gPrintBtn.classList.toggle('hide', !showPrint);
      els.gPrintBtn.classList.toggle('printing', !!(showPrint && st.printBusy && !isCustomMode));   // "Printing, please hold…" is long: smaller letters
      els.gPrintBtn.classList.toggle('rb-tilebtn', !!(showPrint && isCustomMode));
      if (showPrint) {
        els.gPrintBtn.disabled = !!st.printDisabled;
        if (isCustomMode) {
          var pHead = st.printBusy ? (st.printLabel || 'Printing') : (rb.printHeading || st.printLabel || 'Print');
          els.gPrintBtn.innerHTML = rbTileHtml(pHead, rb.printIcon, rb.printCaption || st.printSub || '', 'print');
        } else {
          els.gPrintBtn.innerHTML = '🖨️ ' + escHtml(st.printLabel || 'Print') + (st.printSub ? '<small>' + escHtml(st.printSub) + '</small>' : '');
        }
        copyMax = Math.max(1, Number(st.printMaxCopies) || 1);
        if (!st.printGuestCopies) els.copiesModal.classList.add('hide');
      } else {
        els.copiesModal.classList.add('hide');
      }
      var tileDone = !!(rb && ((isIcon && !!rb.doneIcon) || (isTop && !hasDel)));
      els.gNextBtn.classList.toggle('hide', !showNext);
      els.gNextBtn.classList.toggle('rb-tilebtn', !!(showNext && tileDone));
      if (showNext) {
        if (tileDone) {
          els.gNextBtn.innerHTML = rbTileHtml(rb.doneHeading || st.nextLabel || 'Done', rb.doneIcon, rb.doneCaption || '', 'done');
        } else {
          els.gNextBtn.textContent = (rb && rb.doneHeading) ? rb.doneHeading : (isIcon ? 'DONE' : (st.nextLabel || 'Done'));
        }
      }
      if (els.gTileBrk) els.gTileBrk.classList.toggle('on', !!(isIcon && !tileDone));
    });

    safe('event gallery', function(){
      els.galleryPill.classList.toggle('hide', !st.galleryShow);
      if (st.galleryShow && st.galleryQr) els.galleryQr.src = st.galleryQr;
      else els.galleryCard.classList.add('hide');
    });

    safe('corner logo', function(){
      if (!ps && st.clogo && st.clogo.url) {
        var cUrl = st.clogo.url.indexOf('/media/') === 0 ? (base + st.clogo.url) : st.clogo.url;
        if (st.clogo.x == null) {
          els.glogo.classList.remove('off');
          if (els.lgImg.getAttribute('data-src') !== cUrl) { els.lgImg.setAttribute('data-src', cUrl); els.lgImg.src = cUrl; }
          els.lgImg.style.cssText = 'width:' + st.clogo.w + 'vh;height:' + st.clogo.h + 'vh;max-width:100%;max-height:10vh;';
          els.lgImg.classList.remove('hide');
          els.clogo.classList.add('hide');
        } else {
          els.glogo.classList.add('off');
          if (els.clogo.getAttribute('data-src') !== cUrl) { els.clogo.setAttribute('data-src', cUrl); els.clogo.src = cUrl; }
          els.clogo.style.cssText = 'left:' + (Number(st.clogo.x) * 100).toFixed(2) + 'vw;top:' + (Number(st.clogo.y) * 100).toFixed(2) + 'vh;width:' + st.clogo.w + 'vh;height:' + st.clogo.h + 'vh;';
          els.clogo.classList.remove('hide');
          els.lgImg.classList.add('hide');
        }
      } else {
        els.glogo.classList.add('off');
        els.lgImg.classList.add('hide');
        els.clogo.classList.add('hide');
      }
    });

    safe('camera position', function(){
      fitFrame();
      rbKeepOnScreen();
      syncNativePreview();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function(){ fitFrame(); rbKeepOnScreen(); syncNativePreview(); });
      }
    });
  }

  function renderCopies(){
    els.copiesVal.textContent = String(copyCount);
    els.copiesMinus.disabled = copyCount <= 1;
    els.copiesPlus.disabled = copyCount >= copyMax;
    els.copiesLeft.textContent = curState && curState.printLimitText ? curState.printLimitText : '';
  }

  if (els.pkBack) els.pkBack.onclick = function(e){ e.stopPropagation(); sendAction('pickBack'); };
  if (els.gReadyBack) els.gReadyBack.onclick = function(e){ e.stopPropagation(); sendAction('readyBack'); };
  els.gReadyBtn.onclick = function(e){ e.stopPropagation(); sendAction('readyStart'); };
  els.gReady.onclick = function(e){ e.stopPropagation(); sendAction('readyStart'); };
  els.lk.onclick = function(e){ e.stopPropagation(); };
  els.lkPill.onclick = function(e){ e.stopPropagation(); sendAction('toggleLooks'); };
  els.gRetake.onclick = function(e){ e.stopPropagation(); sendAction('retake'); };
  els.gDone.onclick = function(e){ e.stopPropagation(); sendAction('done'); };
  els.gNextBtn.onclick = function(e){ e.stopPropagation(); document.body.classList.remove('g-qr-open'); sendAction('nextGuest'); };
  if (els.gScanBtn) els.gScanBtn.onclick = function(e){ e.stopPropagation(); document.body.classList.add('g-qr-open'); };
  if (els.gQrClose) els.gQrClose.onclick = function(e){ e.stopPropagation(); document.body.classList.remove('g-qr-open'); };
  if (els.gQrWrap) els.gQrWrap.onclick = function(e){ if (e.target === els.gQrWrap) { e.stopPropagation(); document.body.classList.remove('g-qr-open'); } };
  if (els.gDelBtn) els.gDelBtn.onclick = function(e){ e.stopPropagation(); if (els.delModal) els.delModal.classList.remove('hide'); };
  if (els.delCancel) els.delCancel.onclick = function(e){ e.stopPropagation(); if (els.delModal) els.delModal.classList.add('hide'); };
  if (els.delModal) els.delModal.onclick = function(e){ e.stopPropagation(); if (e.target === els.delModal) els.delModal.classList.add('hide'); };
  if (els.delConfirm) els.delConfirm.onclick = function(e){ e.stopPropagation(); if (els.delModal) els.delModal.classList.add('hide'); document.body.classList.remove('g-qr-open'); sendAction('deleteSession'); };
  els.gPrintBtn.onclick = function(e){
    e.stopPropagation();
    if (!curState || curState.printDisabled) return;
    if (curState.printGuestCopies && copyMax > 1) {
      copyCount = Math.max(1, Math.min(copyMax, Number(curState.printDefaultCopies) || 1));
      els.copiesTitle.textContent = curState.printCopiesTitle || 'How many copies?';
      els.copiesGo.textContent = curState.printLabel || 'Print';
      renderCopies();
      els.copiesModal.classList.remove('hide');
    } else {
      sendAction('print', { copies: Number(curState.printDefaultCopies) || 1 });
    }
  };
  els.copiesModal.onclick = function(e){ e.stopPropagation(); if (e.target === els.copiesModal) els.copiesModal.classList.add('hide'); };
  els.copiesMinus.onclick = function(){ if (copyCount > 1) { copyCount--; renderCopies(); } };
  els.copiesPlus.onclick = function(){ if (copyCount < copyMax) { copyCount++; renderCopies(); } };
  els.copiesCancel.onclick = function(){ els.copiesModal.classList.add('hide'); };
  els.copiesGo.onclick = function(){ els.copiesModal.classList.add('hide'); sendAction('print', { copies: copyCount }); };
  // The pay screen: a tap presses the same button on the laptop (found by its place on the screen).
  els.gPay.addEventListener('pointerdown', function(){ sendAction('payDown'); });
  els.gPay.addEventListener('click', function(e){
    e.stopPropagation();
    var t = e.target && e.target.closest ? e.target.closest('button, a, [data-k], [data-idx]') : null;
    if (!t || !els.gPay.contains(t)) return;
    e.preventDefault();
    var path = [], n = t;
    while (n && n !== els.gPay) { var par = n.parentNode; if (!par) return; path.unshift(Array.prototype.indexOf.call(par.children, n)); n = par; }
    sendAction('payTap', { path: path });
  });
  els.galleryPill.onclick = function(e){ e.stopPropagation(); els.galleryCard.classList.toggle('hide'); };
  els.galleryCard.onclick = function(e){ e.stopPropagation(); };
  $('guestGalleryClose').onclick = function(e){ e.stopPropagation(); els.galleryCard.classList.add('hide'); };
  document.addEventListener('click', function(){
    if (!curState) return;
    if (curState.retakeShow || curState.doneShow || curState.isResult || curState.pickOpen || curState.payOn) return;
    sendAction('trigger');
  });

  // ---- Spoken countdown: the laptop sends the words, this tablet says them (the laptop stays quiet) ----
  // The app's own text-to-speech (window.__PBVoice) is used when the tablet app has it; otherwise the page's speechSynthesis.
  // The tablet tells the laptop which voices it has ("voiceCaps"); with none, the laptop keeps speaking itself.
  var voiceReports = 0;
  function voiceNative(){
    try { var v = window.__PBVoice; return v && typeof v.speak === 'function' && typeof v.voices === 'function' ? v : null; } catch(e){ return null; }
  }
  function voiceWeb(){
    try { return window.speechSynthesis && typeof window.SpeechSynthesisUtterance === 'function' ? window.speechSynthesis : null; } catch(e){ return null; }
  }
  function voiceListFor(lang){
    var out = [];
    var nat = voiceNative();
    if (nat) {
      try {
        out = JSON.parse(nat.voices(lang) || '[]').map(function(v){ return { name: String(v.name), lang: String(v.lang || ''), localService: !!v.local }; });
      } catch(e){ out = []; }
    } else {
      var ss = voiceWeb();
      if (ss) {
        var re = lang === 'fil' ? /^(fil|tl)([-_]|$)/i : /^en([-_]|$)/i;
        try {
          out = (ss.getVoices() || []).filter(function(v){ return re.test(v.lang || ''); })
            .map(function(v){ return { name: v.name, lang: v.lang, localService: !!v.localService }; });
        } catch(e){ out = []; }
      }
    }
    return out;
  }
  function reportVoices(){
    var en = voiceListFor('en'), fil = voiceListFor('fil');
    sendAction('voiceCaps', { voices: { en: en, fil: fil } });
    // The speech engine takes a moment to start (and a browser fills its voice list late): look again for a while.
    if (!en.length && ++voiceReports < 14) setTimeout(reportVoices, 1500);
  }
  function voiceSpeak(m){
    var text = String(m.text || '');
    if (!text) return;
    var vol = Number(m.vol); if (!(vol > 0 && vol <= 1)) vol = 1;
    var rate = Number(m.rate); if (!(rate >= 0.7 && rate <= 1.4)) rate = 1;
    var pitch = Number(m.pitch); if (!(pitch >= 0.7 && pitch <= 1.5)) pitch = 1;
    var nat = voiceNative();
    if (nat) {
      try {
        if (typeof nat.speakStyled === 'function') nat.speakStyled(text, String(m.name || ''), vol, rate, pitch);
        else nat.speak(text, String(m.name || ''), vol);
      } catch(e){}
      return;
    }
    var ss = voiceWeb();
    if (!ss) return;
    try {
      if (ss.speaking || ss.pending) ss.cancel();      // never let a late word pile up behind the next one
      if (ss.paused) ss.resume();
      var u = new SpeechSynthesisUtterance(text);
      var vs = ss.getVoices() || [], pick = null, i;
      for (i = 0; i < vs.length; i++) { if (vs[i].name === m.name) { pick = vs[i]; break; } }
      if (pick) { u.voice = pick; u.lang = pick.lang; } else { u.lang = m.lang === 'fil' ? 'fil-PH' : 'en-US'; }
      u.volume = vol; u.rate = rate; u.pitch = pitch;
      ss.speak(u);
    } catch(e){}
  }
  function voiceHush(){
    var nat = voiceNative();
    if (nat) { try { nat.stop(); } catch(e){} return; }
    var ss = voiceWeb();
    try { if (ss && (ss.speaking || ss.pending)) ss.cancel(); } catch(e){}
  }
  try { var ssv = voiceWeb(); if (ssv && ssv.addEventListener) ssv.addEventListener('voiceschanged', function(){ voiceReports = 0; reportVoices(); }); } catch(e){}

  // ---- Beeps, "Pose" chime and the shutter click: the laptop sends the sound files once ("sounds"), then one "sound" message per beep ----
  // The tablet tells the laptop when it can play them ("soundCaps"): the files are decoded and its audio is running. Until then, and in a
  // browser that keeps audio locked until the first tap, the laptop plays them itself.
  var SND_KINDS = ['shut', 'b1', 'b2', 'pose', 'chime'];
  var snd = { ctx: null, bufs: {}, gen: 0, primed: false, lastOk: null };
  function sndCtx(){
    if (snd.ctx) return snd.ctx;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) { snd.ctx = new AC(); snd.ctx.onstatechange = function(){ reportSound(); }; }
    } catch(e){ snd.ctx = null; }
    return snd.ctx;
  }
  function sndUnlock(){
    var c = snd.ctx;
    if (!c) return;
    if (c.state === 'suspended') { try { var p = c.resume(); if (p && p.catch) p.catch(function(){}); } catch(e){} }
    if (!snd.primed) {
      snd.primed = true;
      try { var b = c.createBuffer(1, 1, 22050), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } catch(e){}
    }
  }
  function sndReady(){
    var c = snd.ctx, i;
    if (!c || c.state !== 'running') return false;
    for (i = 0; i < SND_KINDS.length; i++) { if (!snd.bufs[SND_KINDS[i]]) return false; }
    return true;
  }
  function reportSound(force){
    var ok = sndReady();
    if (force === true || ok !== snd.lastOk) { snd.lastOk = ok; sendAction('soundCaps', { ok: ok }); }
  }
  function sndBytes(url){
    var t = atob(String(url).split(',')[1] || ''), a = new Uint8Array(t.length), i;
    for (i = 0; i < t.length; i++) a[i] = t.charCodeAt(i);
    return a.buffer;
  }
  function sndDecode(c, ab){
    return new Promise(function(res, rej){ try { var pr = c.decodeAudioData(ab, res, rej); if (pr && pr.then) pr.then(res, rej); } catch(e){ rej(e); } });
  }
  function sndLoad(m){
    var c = sndCtx();
    if (!c || !m || !m.sounds) return;
    var gen = ++snd.gen;
    var left = 0;
    SND_KINDS.forEach(function(k){
      var url = m.sounds[k];
      if (typeof url !== 'string' || !url) return;
      left++;
      var done = function(){ if (--left === 0 && gen === snd.gen) reportSound(true); };
      var bytes;
      try { bytes = sndBytes(url); } catch(e){ done(); return; }
      sndDecode(c, bytes).then(function(buf){ if (gen === snd.gen) snd.bufs[k] = buf; done(); }, function(){ done(); });
    });
    if (!left) reportSound(true);
  }
  function sndPlay(kind, vol){
    var c = snd.ctx, b = snd.bufs[kind];
    if (!c || !b) return;
    if (c.state === 'suspended') sndUnlock();
    try {
      var s = c.createBufferSource(), g = c.createGain();
      s.buffer = b; g.gain.value = (vol > 0 && vol <= 2) ? vol : 0.7;
      s.connect(g); g.connect(c.destination); s.start(0);
    } catch(e){}
  }
  ['pointerdown', 'touchstart', 'keydown'].forEach(function(ev){ document.addEventListener(ev, sndUnlock, true); });

  var lastHbAt = 0, connectingAt = 0;
  function forceReconnect(){
    var stale = ws;
    ws = null;
    lastHbAt = 0;
    connectingAt = 0;
    if (stale) {
      try { stale.onopen = stale.onerror = stale.onclose = stale.onmessage = null; stale.close(); } catch(e){}
    }
    els.conn.textContent = 'Reconnecting to laptop…';
    els.conn.classList.remove('hide');
    setTimeout(connectWs, 1200);
  }
  if (typeof setInterval === 'function') {
    setInterval(function(){
      if (!ws) return;
      var now = Date.now();
      if (ws.readyState === 1 && lastHbAt && (now - lastHbAt) > 18000) forceReconnect();
      else if (ws.readyState === 0 && connectingAt && (now - connectingAt) > 8000) forceReconnect();
    }, 3000);
  }
  var lastVpSig = '', vpTimer = null;
  function reportViewport(forceInit){
    var vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    if (!vw || !vh) {
      if (forceInit) sendAction('viewportCaps', { vw: 0, vh: 0, init: true });
      return;
    }
    var sig = vw + 'x' + vh;
    if (!forceInit && sig === lastVpSig) return;
    lastVpSig = sig;
    sendAction('viewportCaps', forceInit ? { vw: vw, vh: vh, init: true } : { vw: vw, vh: vh });
  }
  function connectWs(){
    var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    var sock = new WebSocket(proto + location.host + base + '/ws?role=guest');
    ws = sock;
    connectingAt = Date.now();
    lastHbAt = 0;
    sock.onopen = function(){
      if (sock !== ws) return;
      connectingAt = 0;
      lastHbAt = Date.now();
      els.conn.classList.add('hide');
      syncNativePreview();
      lastVpSig = '';
      reportViewport(true);
      voiceReports = 0;
      reportVoices();
      reportSound(true);
    };
    sock.onerror = function(){
      if (sock !== ws) return;
      try { sock.close(); } catch(e){}
    };
    sock.onclose = function(){
      if (sock !== ws) return;
      connectingAt = 0;
      lastHbAt = 0;
      els.conn.textContent = 'Reconnecting to laptop…';
      els.conn.classList.remove('hide');
      setTimeout(connectWs, 1200);
    };
    sock.onmessage = function(ev){
      if (sock !== ws) return;
      lastHbAt = Date.now();
      var m; try { m = JSON.parse(ev.data); } catch(e){ return; }
      if (!m || !m.type) return;
      if (m.type === 'hb') { try { if (sock.readyState === 1) sock.send('{"type":"hb"}'); } catch(e){} return; }
      if (m.type === 'state') applyState(m.state);
      else if (m.type === 'tick') {
        els.cd.style.display = 'flex';
        els.cd.classList.toggle('pausing', m.num === '');
        document.body.classList.toggle('in-pause', m.num === '' && !m.wait);   // wait: no countdown, the booth waits for a tap or the camera's button with the live view on
        els.num.textContent = m.num || '';
        els.num.classList.toggle('word', !!m.word);
        els.bar.style.strokeDashoffset = String(100 * (1 - (Number(m.progress) || 0)));
        els.chip.textContent = m.chip || 'Smile!';
      } else if (m.type === 'flash') {
        els.flash.classList.add('on');
        els.cd.style.display = 'none';
        document.body.classList.remove('in-pause');
        setTimeout(function(){ els.flash.classList.remove('on'); }, 180);
      } else if (m.type === 'screenflash') {
        els.flash.style.cssText = m.on ? 'position:fixed;inset:0;background:#fff;opacity:1;z-index:99;transition:none;' : '';
      } else if (m.type === 'lookup') {
        els.lookUp.classList.remove('on');
        if (m.on) { void els.lookUp.offsetWidth; els.lookUp.classList.add('on'); }
      } else if (m.type === 'reveal') {
        askReveal(m.style);
      } else if (m.type === 'ovcss') {
        loadOvCss(m.url);
      } else if (m.type === 'readysplash') {
        var sp = els.rs;
        if (m.mode === 'hide') {
          sp.classList.remove('on', 'leaving', 'is-curtain', 'is-go');
          sp.removeAttribute('data-rtheme');
          sp.classList.add('hide');
        } else if (m.mode === 'leave') {
          sp.classList.add('leaving');
        } else {
          var acc = m.accent || '#C93D27';
          sp.style.setProperty('--pb-ready-accent', acc);
          if (m.ink) sp.style.setProperty('--pb-ready-ink', m.ink); else sp.style.removeProperty('--pb-ready-ink');
          if (m.theme) sp.setAttribute('data-rtheme', m.theme); else sp.removeAttribute('data-rtheme');
          var go = m.mode === 'go';
          // The splash says only its title (no tag above it, no line under it), as on the booth screen.
          sp.querySelector('.pb-rs-kicker').textContent = '';
          sp.querySelector('.pb-rs-title').textContent = m.title || (go ? "LET'S GO!" : 'ARE YOU READY?');
          sp.querySelector('.pb-rs-sub').textContent = '';
          sp.classList.remove('hide', 'on', 'leaving', 'is-curtain', 'is-go');
          if (m.mode === 'curtain') sp.classList.add('is-curtain');
          if (go) sp.classList.add('is-go');
          void sp.offsetWidth;
          sp.classList.add('on');
        }
      } else if (m.type === 'printbeat') {
        var bt = els.beat;
        bt.classList.toggle('is-receipt', !!m.receipt);
        bt.querySelector('.pb-pb-sub').textContent = m.sub || (m.receipt ? 'Printing your receipt…' : 'Printing your photo…');
        bt.style.setProperty('--pb-beat-accent', m.accent || '#C93D27');
        bt.classList.remove('hide', 'on');
        void bt.offsetWidth;
        bt.classList.add('on');
        clearTimeout(beatTimer);
        beatTimer = setTimeout(function(){ bt.classList.remove('on'); setTimeout(function(){ if (!bt.classList.contains('on')) bt.classList.add('hide'); }, 260); }, 3400);
      } else if (m.type === 'printbeatEnd') {
        clearTimeout(beatTimer);
        els.beat.classList.remove('on');
        els.beat.classList.add('hide');
      } else if (m.type === 'toast') {
        showToast(m.msg);
      } else if (m.type === 'voice') {
        voiceSpeak(m);
      } else if (m.type === 'voiceStop') {
        voiceHush();
      } else if (m.type === 'sounds') {
        sndLoad(m);
      } else if (m.type === 'sound') {
        sndPlay(m.kind, Number(m.vol));
      }
    };
  }
  window.addEventListener('resize', function(){
    lastRectSig = ''; lastFitSig = ''; fitFrame(); rbKeepOnScreen(); syncNativePreview();
    if (curState && curState.pickOpen) fitChoices(curState);
    clearTimeout(vpTimer); vpTimer = setTimeout(reportViewport, 90);
  });
  if (typeof ResizeObserver === 'function') {
    var roFit = new ResizeObserver(function(){ fitFrame(); syncNativePreview(); });
    [els.g, els.sideL, els.sideR, els.sideRRes].forEach(function(el){ if (el) roFit.observe(el); });
    new ResizeObserver(function(){ syncNativePreview(); }).observe(els.frame);
  }
  connectWs();
})();
</script>
</body>
</html>`;
}
