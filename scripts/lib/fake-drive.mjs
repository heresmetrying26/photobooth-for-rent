// A pretend Google Drive with the real upload relay (apps-script/upload.gs) running on it. For tests only.
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import vm from 'node:vm';

/** relay(text) = what the relay answers to a POST, list(folder) = to the gallery's question, nodes = every file and folder. */
export function fakeDrive(uploadSecret, opts = {}) {
  let seq = 0; const nodes = new Map();
  const mk = (name, parent, kind, extra = {}) => { const x = { id: 'ID' + String(++seq).padStart(12, '0') + 'abcdefgh', name, parent, kind, kids: [], trashed: false, at: Date.now(), ...extra }; nodes.set(x.id, x); if (parent) parent.kids.push(x); return x; };
  const it = (a) => { let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; };
  const F = (x) => ({ getId: () => x.id, getName: () => x.name, isTrashed: () => x.trashed, getMimeType: () => x.mime, getSize: () => x.bytes.length, getDateCreated: () => new Date(x.at), setSharing: (a) => { x.access = a; }, setTrashed: (v) => { x.trashed = !!v; }, getParents: () => it(x.parent ? [D(x.parent)] : []) });
  const D = (x) => ({
    getId: () => x.id, getName: () => x.name, isTrashed: () => x.trashed, getUrl: () => 'https://drive.google.com/drive/folders/' + x.id, setSharing: (a) => { x.access = a; }, getDescription: () => '',
    getParents: () => it(x.parent ? [D(x.parent)] : []), getFolders: () => it(x.kids.filter((k) => k.kind === 'dir').map(D)), getFoldersByName: (m) => it(x.kids.filter((k) => k.kind === 'dir' && k.name === m).map(D)),
    getFiles: () => it(x.kids.filter((k) => k.kind === 'file').map(F)), getFilesByName: (m) => it(x.kids.filter((k) => k.kind === 'file' && k.name === m).map(F)),
    createFolder: (m) => D(mk(m, x, 'dir')), createFile: (b) => F(mk(b.name, x, 'file', { mime: b.mime, bytes: b.bytes }))
  });
  const cache = new Map();
  // Google's own "resumable upload": the relay opens one, the laptop app sends the pieces with put(address, 'bytes 0-9/20', bytes).
  const sessions = new Map(); let sseq = 0;
  const open = (u, o) => {
    if (opts.pieces === false) throw new Error('You do not have permission to call UrlFetchApp.fetch');
    const j = JSON.parse(o.payload), loc = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=S' + (++sseq);
    sessions.set(loc, { name: j.name, mime: j.mimeType, parent: j.parents[0], got: 0, parts: [], file: null });
    return { getResponseCode: () => 200, getHeaders: () => ({ Location: loc }), getContentText: () => '' };
  };
  const put = (loc, range, bytes) => {
    const s = sessions.get(loc); if (!s) return { status: 404 };
    if (s.file) return { status: 200, json: { id: s.file.id } };
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range || '');
    if (m) {
      if (Number(m[1]) !== s.got) return { status: 503 };
      const end = Number(m[2]) + 1, total = Number(m[3]);
      if (end !== total && (end - s.got) % 262144) return { status: 400 };       // Google's rule: every piece but the last is a multiple of 256 KB
      s.parts.push(bytes); s.got = end;
      if (end === total) {
        s.file = mk(s.name, nodes.get(s.parent), 'file', { mime: s.mime, bytes: s.parts.every(Buffer.isBuffer) ? Buffer.concat(s.parts) : { length: total } });
        return { status: 200, json: { id: s.file.id } };
      }
    }
    return { status: 308, range: s.got ? 'bytes=0-' + (s.got - 1) : null };
  };
  const gas = {
    console, JSON, Date, Math, parseInt, String, Error, RegExp, Array, Object, Number,
    DriveApp: { getFileById: (id) => { const x = nodes.get(id); if (!x || x.kind !== 'file') throw new Error('No item with the given ID could be found'); return F(x); }, getFolderById: (id) => { const x = nodes.get(id); if (!x || x.kind !== 'dir') throw new Error('No item with the given ID could be found'); return D(x); }, Access: { ANYONE_WITH_LINK: 'link' }, Permission: { VIEW: 'view' } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'UPLOAD_SECRET' ? uploadSecret : null) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) || null, put: (k, v) => cache.set(k, v) }) },
    UrlFetchApp: { fetch: open }, ScriptApp: { getOAuthToken: () => 'token' },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    Utilities: {
      Charset: { UTF_8: 'utf8' }, computeHmacSha256Signature: (d, k) => [...createHmac('sha256', k).update(d).digest()],
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64url'), base64DecodeWebSafe: (s) => [...Buffer.from(s, 'base64url')],
      base64Decode: (s) => Buffer.from(s, 'base64'), newBlob: (bytes, mime, name) => ({ bytes, mime, name, getDataAsString: () => Buffer.from(bytes).toString('utf8') })
    }
  };
  vm.createContext(gas);
  vm.runInContext(opts.script || readFileSync(new URL('../../apps-script/upload.gs', import.meta.url), 'utf8'), gas);
  if (opts.decode) gas.Utilities.base64Decode = opts.decode;
  const root = mk('photobooth4u', null, 'dir'); nodes.delete(root.id); root.id = gas.ROOT_FOLDER_ID; nodes.set(root.id, root);
  const relay = (text) => JSON.parse(gas.doPost({ postData: { contents: text } }).text);
  const list = (folder) => JSON.parse(gas.doGet({ parameter: { action: 'list', folder } }).text);
  return { relay, list, nodes, root, put, open, folderOf: (id) => nodes.get(id) };
}
