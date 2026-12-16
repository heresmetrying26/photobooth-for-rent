// An app update must never download or install by itself (not on a timer, not when the app is closed).
// Two taps, both on purpose: Download, then Restart now / Install now (installNow). Closing the app with an update
// waiting asks once and points to Setup → App & device → App updates. Android: Update, then Install now.
// Source-level check (updater.mjs imports electron, so it can't be loaded in plain node).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(here, '..', ...p), 'utf8');
const updater = read('lib', 'updater.mjs');
const main = read('main.mjs');
const preload = read('preload.cjs');
const booth = readFileSync(join(here, '..', '..', 'protected', 'src', 'booth.src.html'), 'utf8');

let bad = 0;
const ok = (c, m) => { if (c) console.log('ok   - ' + m); else { bad++; console.log('FAIL - ' + m); } };

const calls = [...updater.matchAll(/\brunInstaller\(/g)].length;   // 1 definition + 1 call in installNow
ok(calls === 2, 'runInstaller is only defined and called once (installNow)');
ok(/export function installNow\(\) \{\s*if \(!runInstaller\(true\)\)/.test(updater), 'installNow is the only caller of runInstaller');
ok(!/installOnQuit/.test(updater + main + preload), 'installOnQuit is gone');
ok(/export function stopUpdater\(\) \{\s*if \(timer\)[^}]*\}\s*\}/.test(updater) && !/stopUpdater[^]*?runInstaller/.test(updater.split('export function stopUpdater')[1].split('\n}')[0]), 'stopUpdater only stops the timer');
const beforeQuit = main.split("app.on('before-quit'")[1].split('\n});')[0];
ok(!/installNow|runInstaller|spawn\(/.test(beforeQuit), 'before-quit installs nothing');
ok(/win\.on\('close', \(e\) => \{ if \(holdCloseForUpdate\(\)\) e\.preventDefault\(\); \}\)/.test(main), 'closing the window asks about a waiting update');
ok(/ipcMain\.handle\('pb4u:quit', \(\) => \{ if \(holdCloseForUpdate\(\)\) return true;/.test(main), 'the in-app Quit asks about a waiting update');
ok(/query-session-end/.test(main) && /sessionEnding/.test(main), 'a Windows shutdown is never held for the question');
ok(/updateCloseAsked = true/.test(main), 'it asks only once per launch (cannot trap the renter)');
ok(/pb4u:openAppUpdates/.test(main) && /onOpenAppUpdates/.test(preload) && /onOpenAppUpdates/.test(booth), 'main, preload and booth page are wired to open App updates');
ok(/switchTab\('setup'\); goStep\(6\); setSharePane\('device', true\)/.test(booth), 'the booth page opens Setup → App & device');
ok(!/installs when you close the app/i.test(booth), 'no text promises an install on close');

// ---- Nothing downloads by itself either: tap Download, then tap Install (Windows) / Open installer (Mac) ----
const android = readFileSync(join(here, '..', '..', 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'AppUpdater.kt'), 'utf8');
ok(!/\bdownload\(\)\s*\.catch/.test(updater), 'the update check never starts a download (Windows or Mac)');
ok(!/setTimeout\([^;]*download\(\)/.test(updater), 'a failed download is not retried on a timer');
ok(/export async function download\(/.test(updater) && /ipcMain\.handle\('pb4u:updateDownload', \(\) => U\.download\(\)\)/.test(main), 'download() runs only from the Download button');
ok((updater.match(/shell\.openPath\(/g) || []).length === 1 && /export function openDownloaded\(\) \{[^}]*shell\.openPath\(st\.file\)/.test(updater), 'the Mac disk image opens only on a tap (Open installer)');
ok(/else if \(u\.state === 'error'\) h =/.test(booth) && /data-u="download">Download<\/button>';\s*updBar\.innerHTML/.test(booth), 'Setup bar shows Download and Try again on Windows too');
ok(/closeDialog\(\); showReady\(apk, url, version\)/.test(android) && !/closeDialog\(\); install\(apk/.test(android), 'Android waits for "Install now" after the download');
ok(/private fun showReady\(/.test(android) && /setPositiveButton\("Install now"\)/.test(android), 'Android shows Install now / Later');

console.log(bad ? '\n' + bad + ' check(s) FAILED' : '\nOK');
process.exit(bad ? 1 : 0);
