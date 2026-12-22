// The Printer 1 card must change Printer 1's own settings, never the strip printer's, while a strip template is open.
// Client 2026-12-22 (HiTi, separate strip printer): Print alignment looked "synced" between the two printers, because
// printPrefs holds the printing (strip) printer's profile and the card read and wrote it.
//
//   node scripts/test-printer1-card-profile.mjs      exit 1 on a problem
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../protected/booth.html', import.meta.url), 'utf8');
const line = (name) => {
  const at = src.indexOf('      function ' + name + '(');
  if (at < 0) throw new Error(name + ' not found');
  const eol = src.indexOf('\n', at);
  if (src.slice(at, eol).trimEnd().endsWith('}')) return src.slice(at, eol);      // one-line function
  return src.slice(at, src.indexOf('\n      }', at) + 8);
};

let bad = 0;
const check = (ok, what) => { if (!ok) bad++; console.log((ok ? 'PASS: ' : 'FAIL: ') + what); };

for (const [p1, strip] of [['HiTi 4x6', 'HiTi 2x6 cut'], ['DS-RX1', 'DS-RX1 (2x6 cut)']]) {
  const saved = { [p1]: { fit: 'auto' }, [strip]: { fit: 'fill' } };
  const c = {
    printSize: '4x6', printerMap: { '4x6': p1, 'strip:4x6': strip }, printPrefs: { fit: 'fill' }, live: strip,
    liveKey: () => c.live, wholePrinterFor: (k) => c.printerMap[k] || '',
    optsOfPrinter: (n) => Object.assign({}, saved[n]), saveOptsForPrinter: (n, p) => Object.assign(saved[n], p),
    printPrefsChanged: () => { }
  };
  vm.createContext(c);
  vm.runInContext(['p1OtherKey', 'p1Prefs', 'p1Save'].map(line).join('\n'), c);
  check(c.p1Prefs().fit === 'auto', p1 + ': strip template open, the card shows Printer 1');
  c.p1Save({ fit: 'size' });
  check(saved[p1].fit === 'size' && saved[strip].fit === 'fill' && c.printPrefs.fit === 'fill', p1 + ': the change stays on Printer 1');
  c.live = p1; c.p1Save({ fit: 'fill' });
  check(c.printPrefs.fit === 'fill' && saved[strip].fit === 'fill', p1 + ': 4R template open, the card changes the live settings as before');
  delete c.printerMap['strip:4x6'];
  check(c.p1OtherKey() === '', p1 + ': no separate strip printer, nothing changes');
}
process.exit(bad ? 1 : 0);
