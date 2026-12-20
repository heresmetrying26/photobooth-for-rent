// Social-media consent tick on the Welcome screen (protected/src/booth.src.html).
// Checks the file-name tag rules: feature off = no tag, ticked = _OK-TO-POST, not ticked = _PRIVATE,
// the tick is cleared for the next guest, and the tag is part of deviceTag() so every saved file carries it.
//   node scripts/test-consent-tag.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
let bad = 0;
const check = (ok, m) => { if (ok) console.log('PASS: ' + m); else { bad++; console.error('FAIL: ' + m); } };

const a = src.indexOf('var welcomeConsentOn = false;');
const b = src.indexOf('function captureSessionConsent()');
const end = src.indexOf('\n      }\n', b) + 9;
check(a > 0 && b > a && end > b, 'consent block found in booth.src.html');
const block = src.slice(a, end);
const dt = /function deviceTag\(\) \{[\s\S]*?\n      \}/.exec(src);
check(!!dt, 'deviceTag() found');

const ctx = { window: { __PB: {} }, document: { getElementById: () => null, activeElement: null }, setTimeout, clearTimeout };
vm.createContext(ctx);
vm.runInContext(block + '\n' + dt[0], ctx);
const run = (c) => vm.runInContext(c, ctx);

check(run('deviceTag()') === '', 'feature off: no tag');
run('welcomeConsentOn = true');
run('captureSessionConsent()');
check(run('deviceTag()') === '_PRIVATE', 'feature on, nothing ticked: _PRIVATE');
run('consentChipOn = true; captureSessionConsent()');
check(run('deviceTag()') === '_OK-TO-POST', 'ticked: _OK-TO-POST');
check(run('consentChipOn') === false, 'tick is cleared for the next guest');
check(run('deviceTag()') === '_OK-TO-POST', 'late saves of the same session keep its tag');
run('captureSessionConsent()');
check(run('deviceTag()') === '_PRIVATE', 'next guest who does not tick is _PRIVATE');
run('window.__PB.multiDevice = true; window.__PB.deviceNo = 2; consentChipOn = true; captureSessionConsent()');
check(run('deviceTag()') === '_cam2_OK-TO-POST', 'works together with the multi-device tag');
run('welcomeConsentOn = false; consentChipOn = true; captureSessionConsent()');
check(run('sessionConsent') === false, 'feature turned off: a stray tick is ignored');
check(/startSession\(skipReady, opts\) \{\s+if \(state === 'capturing'\) return;\s+try \{ captureSessionConsent\(\)/.test(src), 'startSession captures the tick');
check(/bindReliableTap\(welcomeOverlay, triggerWelcomeTap, '#welcomeIconDock, #welcomeConsentChip'\)/.test(src), 'tapping the tick does not start the session');
process.exit(bad ? 1 : 0);
