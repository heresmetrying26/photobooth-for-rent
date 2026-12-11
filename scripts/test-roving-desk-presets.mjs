// Laptop "My presets" in the roving phone app: the desk sends them in /rove-state, the phone tags the photo name with
// "__dp-<id>", the laptop keeps that name, and the desk applies the preset when the photo arrives.
// Run from the repo root:  node scripts/test-roving-desk-presets.mjs
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as P from '../desktop/lib/photos.mjs';

// 1. The booth page's tag reader, taken from the source so the test follows the real code.
const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
const reLine = /var DESK_PHONE_PRESET_RE = (\/.*\/);/.exec(src);
const fnSrc = /function deskPhonePreset\(name\) \{[\s\S]*?\n      \}/.exec(src);
assert(reLine && fnSrc, 'deskPhonePreset is in booth.src.html');
const myEditPresets = [{ id: 'pAbc1234', name: 'Wedding warm', adj: { b: 18, skb: 35, sks: 40 } }];
const deskPhonePreset = new Function('myEditPresets', 'var DESK_PHONE_PRESET_RE = ' + reLine[1] + ';\n' + fnSrc[0] + '\nreturn deskPhonePreset;')(myEditPresets);
const strip = (n) => String(n).replace(new Function('return ' + reLine[1])(), '');
assert(src.includes('editPresets: (typeof myEditPresets'), 'deskRemoteState sends My presets to the phone');

assert.equal(deskPhonePreset('lz3k_rove_1765400000000_0001__dp-pAbc1234.jpg')?.name, 'Wedding warm', 'a tagged photo finds its preset');
assert.equal(deskPhonePreset('lz3k_rove_1765400000000_0001__dp-pAbc1234 (2).jpg')?.name, 'Wedding warm', 'a renamed duplicate still finds it');
assert.equal(deskPhonePreset('lz3k_rove_1765400000000_0001__dp-pGone999.jpg'), null, 'a deleted preset: none (the desk default applies)');
assert.equal(deskPhonePreset('lz3k_rove_1765400000000_0001.jpg'), null, 'an untagged photo: none');
assert.equal(deskPhonePreset('x__dp-pAbc1234567.jpg'), null, 'only the whole id counts');
assert.equal(strip('lz3k_rove_1_0001__dp-pAbc1234.jpg'), 'lz3k_rove_1_0001.jpg', 'the tag is taken off the shown name');
console.log('PASS: the desk reads the preset tag from a phone photo name');

// 2. The laptop's share server passes My presets to the phone and keeps the tag on an uploaded photo.
const tmp = mkdtempSync(join(tmpdir(), 'pb-rove-presets-'));
P.initPhotos({ root: join(tmp, 'photos'), dataDir: tmp, makeThumb: null });
const port = await P.startShareServer();
assert(port, 'the share server started');
const T = P.rovePreviewBase().replace(/\/photos$/, '');
try {
  P.roveStateSet({
    layoutMode: 'solo', fillMode: 'multi', need: 1, rawShots: 1, activeLabel: 'Solo', layouts: [], queue: [], lastResult: null,
    editPresets: [
      { id: 'pAbc1234', name: '  Wedding   warm ', adj: { b: 18, sh: 30, skb: 35, bad: 'x', TOOLONG: 5, c: 999 } },
      { id: 'not-an-id', name: 'Bad id', adj: {} },
      { id: 'pNoName12', name: '   ', adj: {} },
      ...Array.from({ length: 40 }, (_, i) => ({ id: 'pMany' + String(i).padStart(4, '0'), name: 'P' + i, adj: {} }))
    ]
  });
  const st = await (await fetch(T + '/rove-state')).json();
  assert(Array.isArray(st.editPresets), 'rove-state carries editPresets');
  const w = st.editPresets.find((p) => p.id === 'pAbc1234');
  assert.deepEqual(w, { id: 'pAbc1234', name: 'Wedding warm', adj: { b: 18, sh: 30, skb: 35, c: 100 } }, 'a preset is cleaned (name, keys, range)');
  assert(!st.editPresets.some((p) => p.id === 'not-an-id' || p.id === 'pNoName12'), 'bad ids and empty names are dropped');
  assert(st.editPresets.length <= 30, 'at most 30 presets');
  console.log('PASS: /rove-state sends My presets to the phone');

  const name = 'rove_1765400000000_0001__dp-pAbc1234.jpg';
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const r = await fetch(T + '/photo?name=' + encodeURIComponent(name) + '&id=' + encodeURIComponent(name), {
    method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-rove-id': name }, body: jpeg
  });
  const up = await r.json();
  assert(up.ok, 'the upload is accepted');
  assert.equal(deskPhonePreset(up.name)?.id, 'pAbc1234', 'the saved photo name still carries the preset tag (' + up.name + ')');
  console.log('PASS: an uploaded phone photo keeps its preset tag on the laptop');
} finally {
  try { await P.stopShareServer?.(); } catch { /* ignore */ }
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
}
console.log('OK: laptop My presets reach the roving phone app and come back with its photos.');
process.exit(0);
