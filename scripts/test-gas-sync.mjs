// scripts/gas-sync.mjs (used by the "Apps Script relay" GitHub workflow): replaces only the relay file, stamps the build,
// and reads the deployment id the website uses.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { relayFileIn, stamp, deploymentIdFromCore } from './gas-sync.mjs';

let passed = 0;
function test(name, fn) { fn(); console.log('PASS:', name); passed++; }

const relay = fs.readFileSync('apps-script/upload.gs', 'utf8');
const cleanup = fs.readFileSync('apps-script/cleanup.gs', 'utf8');

test('finds the relay file by its header and doPost, whatever it is called', () => {
  assert.equal(relayFileIn([{ name: 'appsscript.json', text: '{}' }, { name: 'Code.js', text: relay }, { name: 'cleanup.js', text: cleanup }]), 'Code.js');
});

test('refuses when no file or two files look like the relay, or another file has doPost', () => {
  assert.throws(() => relayFileIn([{ name: 'cleanup.js', text: cleanup }]), /No file/);
  assert.throws(() => relayFileIn([{ name: 'a.js', text: relay }, { name: 'b.js', text: relay }]), /More than one/);
  assert.throws(() => relayFileIn([{ name: 'a.js', text: relay }, { name: 'b.js', text: 'function doPost(e) {}' }]), /Another file/);
});

test('stamps the build and keeps the rest of the file byte for byte', () => {
  const out = stamp(relay, 'abc1234');
  assert.match(out, /^var RELAY_BUILD = 'abc1234';$/m);
  assert.equal(out.replace("var RELAY_BUILD = 'abc1234';", "var RELAY_BUILD = 'manual';"), relay);
  assert.match(stamp(relay, "x';evil()//"), /^var RELAY_BUILD = 'xevil';$/m);
  assert.match(relay, /build: RELAY_BUILD/, 'doGet reports the build');
});

test('reads the deployment id the website uses (DRIVE_SCRIPT_URL)', () => {
  const id = deploymentIdFromCore(fs.readFileSync('netlify/lib/core.mjs', 'utf8'));
  assert.match(id, /^AKfycb[A-Za-z0-9_-]+$/);
  assert.equal(execFileSync(process.execPath, ['scripts/gas-sync.mjs', '--deployment-id'], { encoding: 'utf8' }), id);
});

test('CLI replaces only the relay file in a pulled project and leaves the others alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gas-'));
  fs.writeFileSync(path.join(dir, 'appsscript.json'), '{"timeZone":"Asia/Manila"}');
  fs.writeFileSync(path.join(dir, 'Code.js'), relay.replace('Daily email limit', 'OLD'));
  fs.writeFileSync(path.join(dir, 'cleanup.js'), cleanup);
  fs.writeFileSync(path.join(dir, '.clasp.json'), '{}');
  const log = execFileSync(process.execPath, ['scripts/gas-sync.mjs', dir, 'f00ba12'], { encoding: 'utf8' });
  assert.match(log, /Replaced Code\.js/);
  assert.match(log, /Left unchanged: appsscript\.json, cleanup\.js/);
  assert.equal(fs.readFileSync(path.join(dir, 'Code.js'), 'utf8'), stamp(relay, 'f00ba12'));
  assert.equal(fs.readFileSync(path.join(dir, 'cleanup.js'), 'utf8'), cleanup);
  assert.equal(fs.readFileSync(path.join(dir, 'appsscript.json'), 'utf8'), '{"timeZone":"Asia/Manila"}');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('workflow: runs on upload.gs changes on main, pins clasp, updates the same deployment, checks the live build', () => {
  const wf = fs.readFileSync('.github/workflows/apps-script.yml', 'utf8');
  assert.match(wf, /branches: \[main\]\n\s+paths: \['apps-script\/upload\.gs'\]/);
  assert.match(wf, /@google\/clasp@2\.4\.2 pull/);
  assert.match(wf, /@google\/clasp@2\.4\.2 deploy --deploymentId "\$DEP"/);
  assert(wf.includes('grep -q "\\"build\\":\\"$want\\""'), 'checks the live relay reports this build');
  assert.match(wf, /rm -f ~\/\.clasprc\.json/);
  assert.match(wf, /ready=no/);
});

console.log(passed + ' passed');
