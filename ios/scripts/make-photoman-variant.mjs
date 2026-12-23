// Turns the iPhone and iPad booth project into the separate "photobooth4u Photoman" app (camera + Photographer desk), in the CI checkout
// only (see .github/workflows/photoman-ios.yml). The booth's own files are never changed in git.
// It uses the booth page bundled with the app (not the live website), so it always has the Photoman mode it was built with.
// Every edit must match the expected number of times, or the build stops.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(process.argv[2] || join(fileURLToPath(new URL('.', import.meta.url)), '..'));

function edit(rel, pairs) {
  const f = join(ROOT, rel);
  let s = readFileSync(f, 'utf8');
  const nl = s.includes('\r\n') ? '\r\n' : '\n';
  for (const [a, b, why, times = 1] of pairs) {
    const from = typeof a === 'string' ? a.replace(/\n/g, nl) : a;
    const hits = typeof from === 'string' ? s.split(from).length - 1 : (s.match(new RegExp(from.source, 'g')) || []).length;
    if (hits !== times) { console.error('Photoman variant: ' + rel + ' - expected ' + times + ' match(es) for ' + why + ', found ' + hits + '.'); process.exit(1); }
    const to = () => b.replace(/\n/g, nl);
    s = typeof from === 'string' ? s.split(from).join(to()) : s.replace(new RegExp(from.source, 'g'), to);
  }
  writeFileSync(f, s);
  console.log('patched ' + rel);
}

edit('photobooth4u.xcodeproj/project.pbxproj', [
  ['PRODUCT_BUNDLE_IDENTIFIER = com.photobooth4u.booth;', 'PRODUCT_BUNDLE_IDENTIFIER = com.photobooth4u.photoman;', 'the bundle id', 2],
]);
edit('photobooth4u/Info.plist', [
  [/<key>CFBundleDisplayName<\/key>\s*<string>photobooth4u<\/string>/, '<key>CFBundleDisplayName</key>\n    <string>Photoman</string>', 'the app name'],
]);
edit('photobooth4u/ViewController.swift', [
  ['        window.__PB=window.__PB||{};\n        window.__PB.desktop=', '        window.__PB_PHOTOMAN=true;\n        window.__PB=window.__PB||{};\n        window.__PB.desktop=', 'the page config'],
  // No over-the-air booth page: a newer website page could be without the Photoman mode.
  ['if savedBundledHash == bundled.hash,', 'if false, savedBundledHash == bundled.hash,', 'the downloaded booth page'],
]);
console.log('Photoman iOS variant ready: com.photobooth4u.photoman');
