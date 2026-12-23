// A pretend Google Drive with the real upload relay (apps-script/upload.gs) running on it. For tests only.
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import vm from 'node:vm';

/** relay(text) = what the relay answers to a POST, list(folder) = to the gallery's question, nodes = every file and folder. */
export function fakeDrive(uploadSecret) {
  let seq = 0; const nodes = new Map();
  const mk = (name, parent, kind, extra = {}) => { const x = { id: 'ID' + String(++seq).padStart(12, '0') + 'abcdefgh', name, parent, kind, kids: [], trashed: false, at: Date.now(), ...extra }; nodes.set(x.id, x); if (parent) parent.kids.push(x); return x; };
  const it = (a) => { let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; };
  const F = (x) => ({ getId: () => x.id, getName: () => x.name, isTrashed: () => x.trashed, getMimeType: () => x.mime, getSize: () => x.bytes.length, getDateCreated: () => new Date(x.at), setSharing: (a) => { x.access = a; } });
  const D = (x) => ({
    getId: () => x.id, getName: () => x.name, isTrashed: () => x.trashed, getUrl: () => 'https://drive.google.com/drive/folders/' + x.id, setSharing: (a) => { x.access = a; }, getDescription: () => '',
    getParents: () => it(x.parent ? [D(x.parent)] : []), getFolders: () => it(x.kids.filter((k) => k.kind === 'dir').map(D)), getFoldersByName: (m) => it(x.kids.filter((k) => k.kind === 'dir' && k.name === m).map(D)),
    getFiles: () => it(x.kids.filter((k) => k.kind === 'file').map(F)), getFilesByName: (m) => it(x.kids.filter((k) => k.kind === 'file' && k.name === m).map(F)),
    createFolder: (m) => D(mk(m, x, 'dir')), createFile: (b) => F(mk(b.name, x, 'file', { mime: b.mime, bytes: b.bytes }))
  });
  const cache = new Map();
  const gas = {
    console, JSON, Date, Math, parseInt, String, Error, RegExp, Array, Object, Number,
    DriveApp: { getFolderById: (id) => { const x = nodes.get(id); if (!x || x.kind !== 'dir') throw new Error('No item with the given ID could be found'); return D(x); }, Access: { ANYONE_WITH_LINK: 'link' }, Permission: { VIEW: 'view' } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'UPLOAD_SECRET' ? uploadSecret : null) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) || null, put: (k, v) => cache.set(k, v) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    Utilities: {
      Charset: { UTF_8: 'utf8' }, computeHmacSha256Signature: (d, k) => [...createHmac('sha256', k).update(d).digest()],
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64url'), base64DecodeWebSafe: (s) => [...Buffer.from(s, 'base64url')],
      base64Decode: (s) => Buffer.from(s, 'base64'), newBlob: (bytes, mime, name) => ({ bytes, mime, name, getDataAsString: () => Buffer.from(bytes).toString('utf8') })
    }
  };
  vm.createContext(gas);
  vm.runInContext(readFileSync(new URL('../../apps-script/upload.gs', import.meta.url), 'utf8'), gas);
  const root = mk('photobooth4u', null, 'dir'); nodes.delete(root.id); root.id = gas.ROOT_FOLDER_ID; nodes.set(root.id, root);
  const relay = (text) => JSON.parse(gas.doPost({ postData: { contents: text } }).text);
  const list = (folder) => JSON.parse(gas.doGet({ parameter: { action: 'list', folder } }).text);
  return { relay, list, nodes, root };
}
