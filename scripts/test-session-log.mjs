// Guest list (consent answer + 1-5 rating) kept per event folder and exported as CSV: runs the real functions from the booth source.
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS: ' : 'FAIL: ') + m); if (!c) fails++; };
const grab = (name) => { const i = src.indexOf('function ' + name + '('); if (i < 0) throw new Error('missing ' + name); let d = 0, j = src.indexOf('{', i); for (let k = j; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1); } };
const store = {};
const ctx = `
var localStorage = { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); } };
var currentFolderKey = function () { return 'Evt'; };
var filePrefix = function () { return 'PB'; };
var welcomeConsentOn = true, resultRatingOn = true, sessionConsent = true;
var syncSessLogUI = function () { };
${['sessLogKey', 'sessLogRead', 'sessLogWrite', 'sessLogNote', 'sessLogDrop', 'sessLogStart', 'sessLogCsv'].map(grab).join('\n')}
return { sessLogStart, sessLogNote, sessLogDrop, sessLogCsv, sessLogRead, set: function (c) { sessionConsent = c; }, off: function () { welcomeConsentOn = false; resultRatingOn = false; } };`;
const L = new Function('store', ctx)(store);
L.sessLogStart(1); L.sessLogStart(1); L.set(false); L.sessLogStart(2); L.sessLogNote(1, { rating: 5 }); L.sessLogNote(2, { rating: 3 });
ok(L.sessLogRead().length === 2, 'two sessions logged');
ok(L.sessLogRead()[0].consent === 'yes' && L.sessLogRead()[1].consent === 'no', 'consent yes / no stored');
ok(L.sessLogRead()[0].rating === 5, 'rating stored on the right session');
ok(L.sessLogRead().length === 2, 'a retake of the same session does not add a line');
const csv = L.sessLogCsv();
ok(csv.charCodeAt(0) === 0xfeff, 'CSV starts with a byte-order mark (Excel)');
ok(/Session,Time,OK to post,Rating,File names start with\r\n/.test(csv), 'CSV header');
ok(/\r\n1,[^,]*,Yes,5,PB1_\r\n/.test(csv), 'row 1: Yes, 5, file prefix');
ok(/\r\n2,[^,]*,No \(private\),3,PB2_\r\n/.test(csv), 'row 2: No (private), 3');
L.sessLogDrop(2); ok(L.sessLogRead().length === 1, 'deleted session leaves the list');
L.off(); L.sessLogStart(9); ok(L.sessLogRead().length === 1, 'nothing logged while both features are off');
const body = src.slice(src.indexOf('<div class="res-rating"'), src.indexOf('<div class="res-rating"') + 900);
ok(/data-r="1"/.test(body), 'rating markup present');
ok((src.match(/resultRatingOn: !!resultRatingOn/g) || []).length === 2, 'rating setting saved in both save paths');
ok(/resultRatingOn = !!s\.resultRatingOn/.test(src) && /w\.resultRatingOn/.test(src), 'rating setting loaded in both load paths');
process.exit(fails ? 1 : 0);
