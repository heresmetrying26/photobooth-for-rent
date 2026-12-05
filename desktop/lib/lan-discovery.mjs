// Lightweight LAN auto-discovery responder (UDP port 47776) shared by
// photobooth4u Desktop (photos.mjs) and standalone photobooth4u Print Helper (bridge-ctrl.mjs).
//
// Lets the Android and iOS Photoman / Roving Bridge apps automatically find the laptop
// on the booth Wi-Fi or Windows Mobile Hotspot with zero manual IP entry — and auto-reconnect
// whenever DHCP assigns a new IP address.
//
// Security: NEVER broadcasts the 6-digit Print Station PIN or secret /send/<token> path.
// Only exposes public LAN discovery metadata (host name, HTTP port, local IPv4 addresses,
// available printer names if Print Station is enabled, and whether Photographer Desk is active).
import dgram from 'node:dgram';
import { hostname, networkInterfaces } from 'node:os';

export const LAN_DISCOVERY_PORT = 47776;
export const LAN_DISCOVERY_MAGIC = 'PB4U_DISCOVER';

let sock = null;
let infoProvider = null;
let logFn = () => { };

function localIpv4List() {
  const out = [];
  try {
    const nets = networkInterfaces();
    for (const list of Object.values(nets)) {
      if (!Array.isArray(list)) continue;
      for (const a of list) {
        if (!a || a.family !== 'IPv4' || a.internal || !a.address) continue;
        if (!out.includes(a.address)) out.push(a.address);
      }
    }
  } catch { /* ignore */ }
  return out;
}

function isDiscoverPacket(msg) {
  if (!msg || !msg.length || msg.length > 512) return false;
  const txt = msg.toString('utf8').trim();
  if (txt === LAN_DISCOVERY_MAGIC || txt.startsWith(LAN_DISCOVERY_MAGIC + '_') || txt.startsWith(LAN_DISCOVERY_MAGIC + ':')) {
    return true;
  }
  if (txt.startsWith('{') && txt.endsWith('}')) {
    try {
      const j = JSON.parse(txt);
      return !!(j && (j.discover === 'photobooth4u' || j.app === 'photobooth4u-discover'));
    } catch {
      return false;
    }
  }
  return false;
}

export function buildDiscoveryPayload(raw = {}) {
  const port = Number(raw.port) || 0;
  const ips = Array.isArray(raw.ips) && raw.ips.length ? raw.ips : localIpv4List();
  const station = raw.station && typeof raw.station === 'object' ? {
    enabled: !!raw.station.enabled,
    mode: raw.station.mode === 'queue' ? 'queue' : 'auto',
    printers: Array.isArray(raw.station.printers) ? raw.station.printers.slice(0, 32).map(String) : [],
    pendingCount: Math.max(0, Number(raw.station.pendingCount) || 0)
  } : { enabled: false, mode: 'auto', printers: [], pendingCount: 0 };
  const desk = raw.desk && typeof raw.desk === 'object' ? {
    enabled: !!raw.desk.enabled,
    printer: String(raw.desk.printer || ''),
    autoPrint: !!raw.desk.autoPrint,
    paperSize: String(raw.desk.paperSize || '')
  } : { enabled: false, printer: '', autoPrint: false, paperSize: '' };
  return {
    app: 'photobooth4u-lan',
    v: 1,
    kind: String(raw.kind || 'desktop'),
    version: String(raw.version || ''),
    host: String(raw.host || hostname()),
    port,
    ips,
    station,
    desk
  };
}

export function startLanDiscovery({ getInfo, logger = () => { }, port = LAN_DISCOVERY_PORT } = {}) {
  infoProvider = typeof getInfo === 'function' ? getInfo : null;
  logFn = typeof logger === 'function' ? logger : () => { };
  if (sock) return true;
  try {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', (err) => {
      try { logFn('[LAN Discovery] UDP error: ' + (err && err.message || err)); } catch { /* ignore */ }
      try { s.close(); } catch { /* ignore */ }
      if (sock === s) sock = null;
    });
    s.on('message', (msg, rinfo) => {
      if (!isDiscoverPacket(msg)) return;
      Promise.resolve(infoProvider ? infoProvider() : {}).then((raw) => {
        if (!raw || !Number(raw.port)) return;
        const payload = Buffer.from(JSON.stringify(buildDiscoveryPayload(raw)), 'utf8');
        try {
          s.send(payload, 0, payload.length, rinfo.port, rinfo.address, () => { });
        } catch { /* ignore */ }
      }).catch(() => { /* ignore */ });
    });
    s.bind(port, '0.0.0.0', () => {
      try { s.setBroadcast(true); } catch { /* ignore */ }
      try { logFn('[LAN Discovery] Listening on UDP :' + port); } catch { /* ignore */ }
    });
    sock = s;
    return true;
  } catch (e) {
    try { logFn('[LAN Discovery] Could not bind UDP :' + port + ': ' + (e && e.message || e)); } catch { /* ignore */ }
    sock = null;
    return false;
  }
}

export function stopLanDiscovery() {
  const s = sock;
  sock = null;
  infoProvider = null;
  if (s) {
    try { s.close(); } catch { /* ignore */ }
  }
}
