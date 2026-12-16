// "Send diagnostics log" (/api/diagmail) and Live hang trace (/api/ipaddiag) must work from the desktop
// app (app://booth) whenever the laptop is online — including in Offline Mode — and from Android offline mode,
// without relaxing desktop/lib/netguard.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIAG_API_PATHS, forwardDiag } from '../lib/diag.mjs';
import { allowBoothRequest } from '../lib/netguard.mjs';
import { handleDiagMail } from '../../netlify/functions/diagmail.mjs';
import { handleIpadDiag } from '../../netlify/functions/ipaddiag.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(HERE, '..', '..', ...p), 'utf8');
const SERVER = 'https://photobooth4u.netlify.app/';
const post = (path, body) => new Request('app://booth' + path, {
  method: 'POST',
  headers: { 'content-type': 'text/plain;charset=utf-8' },
  body
});

test('forwardDiag: forwards /api/diagmail to handleDiagMail and passes through ok + appLog', async () => {
  const sent = [];
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, init });
    return handleDiagMail(new Request(url, init), {
      sendMail: async (o) => { sent.push(o); return true; },
      throttle: async () => ({ blocked: false, rec: { count: 0 }, key: 'k' }),
      recordFail: async () => { },
      clientIp: () => '203.0.113.5'
    });
  };
  const payload = JSON.stringify({
    v: 1, sentAt: Date.now(), label: 'Studio A', online: true,
    device: { uaShort: 'Windows desktop' },
    crumbs: [{ t: Date.now(), g: 'ERR', m: 'sample' }],
    appLog: '2026-12-17T00:00:00Z Camera: ready'
  });
  const res = await forwardDiag(fetchFn, SERVER, post('/api/diagmail', payload), '/api/diagmail');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.appLogLines, 1);
  assert.equal(seen[0].url, 'https://photobooth4u.netlify.app/api/diagmail');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(sent.length, 1);
});

test('forwardDiag: forwards /api/ipaddiag to handleIpadDiag', async () => {
  const map = new Map();
  const store = {
    get: async (k) => (map.has(k) ? map.get(k) : null),
    setJSON: async (k, v) => { map.set(k, v); },
    delete: async (k) => { map.delete(k); }
  };
  const fetchFn = async (url, init) => handleIpadDiag(new Request(url, init), store);
  const payload = JSON.stringify({
    sid: 'DESK42', source: 'web-booth',
    events: [{ t: Date.now(), dt: 5, tag: 'STEP', msg: 'tap' }]
  });
  const res = await forwardDiag(fetchFn, SERVER, post('/api/ipaddiag', payload), '/api/ipaddiag');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.sid, 'DESK42');
  assert.equal(j.count, 1);
});

test('forwardDiag: preserves upstream error status and returns 503 when offline or timed out', async () => {
  const rate = await forwardDiag(
    async () => new Response(JSON.stringify({ ok: false, error: 'Too many logs sent recently.' }), { status: 429, headers: { 'content-type': 'application/json' } }),
    SERVER, post('/api/diagmail', '{}'), '/api/diagmail'
  );
  assert.equal(rate.status, 429);
  assert.match((await rate.json()).error, /Too many/);

  const offline = await forwardDiag(
    async () => { throw new TypeError('fetch failed'); },
    SERVER, post('/api/diagmail', '{}'), '/api/diagmail'
  );
  assert.equal(offline.status, 503);
  assert.deepEqual(await offline.json(), { ok: false, error: 'No internet connection right now' });

  const timedOut = await forwardDiag(
    (_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))),
    SERVER, post('/api/diagmail', '{}'), '/api/diagmail', 15
  );
  assert.equal(timedOut.status, 503);
});

test('forwardDiag: rejects disallowed paths and empty or oversized bodies without fetching', async () => {
  let called = 0;
  const fetchFn = async () => { called++; return new Response('ok'); };
  assert.equal((await forwardDiag(fetchFn, SERVER, post('/api/admin', '{}'), '/api/admin')).status, 404);
  assert.equal((await forwardDiag(fetchFn, SERVER, post('/api/diagmail/extra', '{}'), '/api/diagmail/extra')).status, 404);
  assert.equal((await forwardDiag(fetchFn, SERVER, post('/api/diagmail', ''), '/api/diagmail')).status, 400);
  assert.equal((await forwardDiag(fetchFn, SERVER, post('/api/ipaddiag', 'x'.repeat(180001)), '/api/ipaddiag')).status, 400);
  assert.equal(called, 0);
  assert.deepEqual([...DIAG_API_PATHS].sort(), ['/api/diagmail', '/api/ipaddiag']);
});

test('wiring: desktop main.mjs forwards diagnostics before isOnlineMode, netguard stays closed, Android allows both when online', () => {
  const main = read('desktop', 'main.mjs');
  assert.match(main, /import \{ DIAG_API_PATHS, forwardDiag \} from '\.\/lib\/diag\.mjs';/);
  const diagIdx = main.indexOf("if (DIAG_API_PATHS.has(p) && req.method === 'POST') return await forwardDiag(net.fetch.bind(net), L.SERVER, req, p);");
  const onlineIdx = main.indexOf('if (isOnlineMode() && CLOUD_API_PATHS.has(p))');
  const localIdx = main.indexOf('return await handleApi(req, p);');
  assert(diagIdx > 0, 'main.mjs forwards DIAG_API_PATHS POST requests');
  assert(diagIdx < onlineIdx && onlineIdx < localIdx, 'diagnostics forwarding runs before isOnlineMode and local handleApi');
  assert.equal(allowBoothRequest('https://photobooth4u.netlify.app/api/diagmail', 0), false, 'netguard remains closed to remote hosts');

  const kt = read('android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'MainActivity.kt');
  assert.match(kt, /isNetworkAvailable\(\)[\s\S]*path\.startsWith\("\/api\/diagmail"\)/, 'Android offline interceptor allows /api/diagmail when online');
  assert.match(kt, /isNetworkAvailable\(\)[\s\S]*path\.startsWith\("\/api\/ipaddiag"\)/, 'Android offline interceptor allows /api/ipaddiag when online');
});
