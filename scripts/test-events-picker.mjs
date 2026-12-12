// My events picker: the server's event list merge, and the booth's wiring (per-event setup on the apps).
// Run: node scripts/test-events-picker.mjs
import { readFileSync } from 'node:fs';
import { mergeEventIndex, cleanEventIndex } from '../netlify/lib/profiles-merge.mjs';

let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.error('FAIL:', msg); } };

// Newest save wins, a removal beats an older save only.
let m = mergeEventIndex({ events: { a: { name: 'Santos Wedding', at: 5 } } }, { events: { b: { name: 'Receipt Booth', at: 3 } }, del: { 'santos wedding': 4 } });
ok(m.events['santos wedding'] && m.events['receipt booth'], 'both events kept when the removal is older than the save');
m = mergeEventIndex(m, { events: {}, del: { 'santos wedding': 9 } });
ok(!m.events['santos wedding'] && m.del['santos wedding'] === 9, 'a newer removal hides the event');
m = mergeEventIndex(m, { events: { x: { name: 'Santos Wedding', at: 12 } } });
ok(m.events['santos wedding'] && !m.del['santos wedding'], 'saving the event again brings it back');
// Junk in, nothing stored.
const c = cleanEventIndex({ events: { a: { name: '<script>', at: 1 }, b: { name: '', at: 5 }, c: null }, del: 'x' });
ok(Object.keys(c.events).length === 1 && c.events.script, 'bad names cleaned, empty ones dropped');
ok(Object.keys(cleanEventIndex(null).events).length === 0, 'null index is empty');
// Cap.
const many = { events: {} };
for (let i = 0; i < 260; i++) many.events['e' + i] = { name: 'Event ' + i, at: i + 1 };
ok(Object.keys(mergeEventIndex(many, {}).events).length === 200, 'list capped at 200, newest kept');

// Server: app licences scope per event only when asked, and list events.
const setup = readFileSync(new URL('../netlify/functions/setup.mjs', import.meta.url), 'utf8');
ok(/appPerEvent = !folderPrefix && b\.perEvent === true && \(!!\(b\.licence && b\.mid\) \|\| codeKey === 'LOCAL'\)/.test(setup), 'server: per-event only for app licences that ask (and the laptop\'s own copy)');
ok(/scope \+= '\|ev\|'/.test(setup), 'server: app event scope separate from Lifetime scope');
ok(/case 'events-list'/.test(setup), 'server: events-list action');
ok(/carried: true/.test(setup), 'server: new app event starts from the old single setup');

// Booth page.
const html = readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');
for (const id of ['eventsSheet', 'evPickRow', 'evPickBtn', 'evNewBtn', 'menuEvents', 'evList', 'evNew', 'evClose']) ok(html.includes('id="' + id + '"'), 'booth has #' + id);
ok(/function perEventSetup\(\)/.test(html) && /function setupEventScope\(\)/.test(html), 'booth: per-event setup helpers');
ok(/return localSetupBase\(\) \+ \(ev \? '\|' \+ ev\.toLowerCase\(\) : ''\)/.test(html), 'booth: setup key follows the event');
ok(/perEvent: true/.test(html), 'booth: asks the server for per-event setups');
ok(/if \(carriedIn\) \{ imageDirty = !!j\.image; lastSavedJson = null; setupReady = true; saveSetupNow\(\); \}/.test(html), 'booth: a carried setup is saved under the event');
ok(/var baseLocal = null/.test(html), 'booth: a new app event on this device starts from its old single setup');
ok(/if \(!perEventSetup\(\)\) return;/.test(html), 'booth: typing an event name switches setup on the apps too');
ok(/function setupScopeEvent\(\) \{\s*var pb = window\.__PB;\s*return \(pb && pb\.folderPrefix\)/.test(html), 'booth: voucher scope unchanged (Lifetime only)');

if (fails) { console.error(fails + ' check(s) failed'); process.exit(1); }
console.log('OK: events picker');
