// Tests Setup > Camera > "Camera setup guides" (protected/src/camera/model-guides.js): every button opens a guide, every guide has
// a button, and the Sony A7 III steps are complete and in order, in the booth and on the /cameras/ page.
//   node scripts/test-camera-model-guides.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const m = /const guides = (\{[\s\S]*?\n        \});/.exec(read('protected/src/camera/model-guides.js'));
if (!m) { console.log('FAIL: could not find the guides in model-guides.js'); process.exit(1); }
const guides = new Function('return ' + m[1])();
const buttons = [...read('protected/booth.html').matchAll(/data-camera-guide="([a-z0-9]+)"/g)].map(x => x[1]);

let fails = 0;
function check(name, ok, got) {
  if (ok) console.log('ok   ' + name);
  else { console.log('FAIL ' + name + '\n     got: ' + JSON.stringify(got)); fails++; }
}
// The steps have to be there, one after the other.
function inOrder(steps, wanted) {
  let at = -1;
  return wanted.every(re => { const i = steps.findIndex((s, k) => k > at && re.test(s)); if (i < 0) return false; at = i; return true; });
}

check('every button has a guide', buttons.length > 0 && buttons.every(b => guides[b]), buttons);
check('every guide has one button', Object.keys(guides).every(g => buttons.filter(b => b === g).length === 1), Object.keys(guides));
check('every guide has a title, connection steps and settings', Object.values(guides).every(g => g.title && g.connection.length && g.settings.length));

const order = [/Ctrl w\/ Smartphone → Ctrl w\/ Smartphone → Off/, /MENU → Setup → USB Connection → PC Remote/, /USB data cable/, /pick the camera/i];
check('A7 III in the booth: phone control off, PC Remote, cable, pick the camera', guides.a7iii && inOrder(guides.a7iii.connection, order), guides.a7iii);

const page = /title: 'Sony A7 III \(ILCE-7M3\)'[\s\S]*?requirements: (\[[\s\S]*?\])\s*\};/.exec(read('public/cameras/index.html'));
const steps = page ? new Function('return ' + page[1])() : [];
check('A7 III on /cameras/: the same steps in the same order', inOrder(steps, order), steps);

if (fails) { console.log('FAIL (' + fails + ')'); process.exit(1); }
console.log('PASS');
