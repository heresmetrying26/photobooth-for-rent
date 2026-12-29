// Setup > after the photos > "No QR": the QR must stay hidden on the guest monitor and the tablet guest screen, not only on the main screen.
// Runs the real showQr lines from the sources and the built page.
// Run: node scripts/test-no-qr-guest-screens.mjs   (exit 1 on a problem)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(ROOT, 'protected', ...p), 'utf8');
const src = read('src', 'booth.src.html'), bridge = read('src', 'bridge', 'tablet-bridge.js'), built = read('booth.html');
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.error('FAIL: ' + m); } };
const line = /const showQr = (result && slots\.length > 0[^;]*);/g;
const exprs = (text) => [...text.matchAll(line)].map((m) => m[1]);

for (const [name, text, count] of [['guest monitor (source)', src, 1], ['tablet bridge (source)', bridge, 1], ['built page', built, 2]]) {
  const list = exprs(text);
  ok(list.length === count, name + ': expected ' + count + ' showQr line(s), found ' + list.length);
  for (const e of list) {
    const run = (o) => vm.runInNewContext(e, { result: true, slots: [1], printFirstHolding: false, hideQrOn: false, qrPopPhase: '', ...o });
    ok(run({}) === true, name + ': QR on must show the QR');
    ok(run({ hideQrOn: true }) === false, name + ': No QR must hide it');
    ok(run({ hideQrOn: true, qrPopPhase: 'show' }) === false, name + ': No QR pop-up must hide it');
    ok(run({ printFirstHolding: true }) === false, name + ': still hidden while waiting for the print');
    ok(run({ result: false }) === false, name + ': still hidden before the result');
  }
}
if (bad) { console.error(bad + ' check(s) failed.'); process.exit(1); }
{ // The booth's own result screen: the rule must not sit inside a screen-size block (landscape tablets and laptops kept the QR)
  const page = (await import('node:fs')).readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');
  const at = page.indexOf('#qrSection.qr-off #qrResults'), css = page.slice(page.lastIndexOf('<style', at), at).replace(/\/\*[\s\S]*?\*\//g, '');
  const depth = css.split('{').length - css.split('}').length;
  if (at < 0 || depth !== 0) { console.error('FAIL: No QR does not hide the QR code on every screen size (depth ' + depth + ')'); process.exit(1); }
}
console.log('OK: No QR is followed on the guest monitor and the tablet guest screen.');
