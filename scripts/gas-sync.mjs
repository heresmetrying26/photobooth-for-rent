#!/usr/bin/env node
// Used by .github/workflows/apps-script.yml. Puts apps-script/upload.gs into a project pulled with clasp, replacing ONLY the
// upload relay file. Other files in the project (for example the Drive cleanup script) and the manifest are left as they are.
//
//   node scripts/gas-sync.mjs <pulled project dir> <build stamp>       -> replaces the relay file, prints what it did
//   node scripts/gas-sync.mjs --deployment-id                          -> prints the deployment id from DRIVE_SCRIPT_URL
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const RELAY_MARK = 'Drive upload relay';

export function relayFileIn(files) {
  // files: [{ name, text }]. The relay is the one code file with the header mark and doPost.
  const hits = files.filter((f) => /\.(js|gs)$/i.test(f.name) && f.text.includes(RELAY_MARK) && /\bfunction doPost\s*\(/.test(f.text));
  if (hits.length !== 1) {
    throw new Error(hits.length === 0
      ? 'No file in the Apps Script project looks like the upload relay (header "' + RELAY_MARK + '" and doPost). Nothing changed.'
      : 'More than one file looks like the upload relay: ' + hits.map((h) => h.name).join(', ') + '. Nothing changed.');
  }
  const others = files.filter((f) => f !== hits[0] && /\.(js|gs)$/i.test(f.name) && /\bfunction doPost\s*\(/.test(f.text));
  if (others.length) throw new Error('Another file also defines doPost (' + others.map((o) => o.name).join(', ') + '). Nothing changed.');
  return hits[0].name;
}

export function stamp(source, build) {
  const re = /^var RELAY_BUILD = '[^']*';$/m;
  if (!re.test(source)) throw new Error('apps-script/upload.gs has no "var RELAY_BUILD = ...;" line.');
  const safe = String(build).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) || 'unknown';
  return source.replace(re, "var RELAY_BUILD = '" + safe + "';");
}

export function deploymentIdFromCore(coreText) {
  const m = /DRIVE_SCRIPT_URL\s*=\s*process\.env\.DRIVE_SCRIPT_URL\s*\|\|\s*'https:\/\/script\.google\.com\/macros\/s\/([A-Za-z0-9_-]{20,})\/exec'/.exec(coreText);
  if (!m) throw new Error('Could not read the deployment id from DRIVE_SCRIPT_URL in netlify/lib/core.mjs.');
  return m[1];
}

if (import.meta.url === 'file://' + process.argv[1]) {
  if (process.argv[2] === '--deployment-id') {
    process.stdout.write(deploymentIdFromCore(fs.readFileSync(path.join(ROOT, 'netlify/lib/core.mjs'), 'utf8')));
  } else {
    const dir = process.argv[2], build = process.argv[3];
    if (!dir || !build) { console.error('Usage: node scripts/gas-sync.mjs <pulled dir> <build>'); process.exit(2); }
    const files = fs.readdirSync(dir).filter((n) => fs.statSync(path.join(dir, n)).isFile()).map((name) => ({ name, text: fs.readFileSync(path.join(dir, name), 'utf8') }));
    const target = relayFileIn(files);
    const src = stamp(fs.readFileSync(path.join(ROOT, 'apps-script/upload.gs'), 'utf8'), build);
    fs.writeFileSync(path.join(dir, target), src);
    console.log('Replaced ' + target + ' with apps-script/upload.gs (build ' + build + ').');
    const kept = files.filter((f) => f.name !== target && !f.name.startsWith('.')).map((f) => f.name);
    console.log('Left unchanged: ' + (kept.join(', ') || '(none)'));
  }
}
