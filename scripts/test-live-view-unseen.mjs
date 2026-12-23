// The laptop app slows the camera's live view only while nobody can see it: the result screen or a plain welcome screen covers
// the booth and nothing else needs the picture. Run: node scripts/test-live-view-unseen.mjs   (no camera, browser or network)
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8').replace(/\r\n/g, '\n');
const start = src.indexOf('function usbLiveUnseen()');
assert.ok(start > 0, 'usbLiveUnseen is in the booth page');
const code = src.slice(start, src.indexOf('async function usbLiveLoop', start));

// The booth between two guests: result screen up, nothing else open.
const world = (change) => {
  const w = {
    DESKTOP: true, PHOTOMAN_APP: false, usbCam: { shooting: false }, flowBusy: false, state: 'result',
    welcome: false, setupHidden: true, guest: false, vg: false, fx: { hands: 'off' }, deskOverlay: { hidden: true }, deskPhotomanWinOpen: false
  };
  Object.assign(w, change);
  w.isWelcomeCoveringCamera = () => w.welcome;
  w.tabSetup = { classList: { contains: () => w.setupHidden } };
  w.guestOpen = () => w.guest;
  w.vgIsOpen = () => w.vg;
  return vm.runInNewContext(code + '\nusbLiveUnseen();', w);
};

const cases = [
  ['result screen', {}, true],
  ['welcome screen covering the camera', { state: 'idle', welcome: true }, true],
  ['idle with the live picture on screen', { state: 'idle' }, false],
  ['taking photos', { state: 'capturing' }, false],
  ['counting down', { flowBusy: true }, false],
  ['shutter firing', { usbCam: { shooting: true } }, false],
  ['Setup open', { setupHidden: false }, false],
  ['guest second screen or tablet open', { guest: true }, false],
  ['video guestbook open', { vg: true }, false],
  ['wave or smile to start', { fx: { hands: 'wave' } }, false],
  ['Photographer desk open', { deskOverlay: { hidden: false } }, false],
  ['Photographer desk in its own window', { deskPhotomanWinOpen: true }, false],
  ['Photoman app', { PHOTOMAN_APP: true }, false],
  ['tablet or web booth', { DESKTOP: false }, false]
];
for (const [name, change, expected] of cases) {
  assert.equal(world(change), expected, name);
  console.log('PASS: ' + name + (expected ? ' -> slowed' : ' -> full speed'));
}
console.log('\n' + cases.length + ' checks passed');
