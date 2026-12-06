// Laptop speed work for the Asus Vivobook S14 + Canon G570 client (2026-12-06):
// 1. normal graphics by default (checked in desktop/test/test-windows-stability.mjs),
// 2. laptop check (processor, memory, free space, Snapdragon),
// 3. prints-waiting count on the printer chip (helper GET /printer/queue),
// 4. "Share the work" sends the next print to the printer with the fewest waiting.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { assessLaptop, describeLaptopHealth, RECOMMENDED } from '../desktop/lib/laptop-health.mjs';
import { safeByDefaultFor } from '../desktop/lib/stability.mjs';

const GB = 1024 ** 3;

// 1
assert.equal(safeByDefaultFor('win32'), false);

// 2: laptop check
{
  const ok = assessLaptop({ cpuModel: '12th Gen Intel(R) Core(TM) i5-12500H', cores: 16, totalMemBytes: 15.7 * GB, freeDiskBytes: 80 * GB, appArch: 'x64', platform: 'win32' });
  assert.deepEqual(ok.warnings, []);
  assert.match(describeLaptopHealth(ok), /\| ok$/);

  const arm = assessLaptop({ cpuModel: 'Snapdragon(R) X Plus - X1P42100 - Qualcomm(R) Oryon(TM) CPU', cores: 8, totalMemBytes: 16 * GB, freeDiskBytes: 200 * GB, appArch: 'x64', platform: 'win32' });
  assert.equal(arm.emulated, true);
  assert.deepEqual(arm.warnings.map((w) => w.key + ':' + w.level), ['arm:bad']);
  // An ARM build of the app on the same laptop would not be translated.
  assert.equal(assessLaptop({ cpuModel: 'Snapdragon(R) X Elite', cores: 12, appArch: 'arm64', platform: 'win32' }).emulated, false);
  // Apple Silicon Mac: the Mac build is native.
  assert.equal(assessLaptop({ cpuModel: 'Apple M2', cores: 8, appArch: 'arm64', platform: 'darwin' }).emulated, false);

  const weak = assessLaptop({ cpuModel: 'Intel(R) Celeron(R) N4020 CPU @ 1.10GHz', cores: 2, totalMemBytes: 3.8 * GB, freeDiskBytes: 1.5 * GB, appArch: 'x64', platform: 'win32' });
  assert.deepEqual(weak.warnings.map((w) => w.key + ':' + w.level), ['mem:bad', 'disk:bad', 'cores:warn', 'cpu:warn']);
  const mid = assessLaptop({ cpuModel: 'AMD Ryzen 5 5500U with Radeon Graphics', cores: 12, totalMemBytes: 5.9 * GB, freeDiskBytes: 6 * GB, appArch: 'x64', platform: 'win32' });
  assert.deepEqual(mid.warnings.map((w) => w.key + ':' + w.level), ['mem:bad', 'disk:warn']);
  const eight = assessLaptop({ cpuModel: 'AMD Ryzen 5 5500U', cores: 12, totalMemBytes: 7.4 * GB, freeDiskBytes: 50 * GB, appArch: 'x64', platform: 'win32' });
  assert.deepEqual(eight.warnings, [], '8 GB laptops report about 7.4-7.9 GB and must not be warned');
  assert.equal(RECOMMENDED.memGb, 8);
  // No information: no warnings, nothing invented.
  assert.deepEqual(assessLaptop({}).warnings, []);
}

// 3 + 4: wiring
const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
assert.match(main, /ipcMain\.handle\('pb4u:laptopHealth'/);
assert.match(main, /writeCamLogAsync\(describeLaptopHealth\(readLaptopHealth\(photosRoot\(\)\)\)\)/);
const preload = readFileSync(new URL('../desktop/preload.cjs', import.meta.url), 'utf8');
assert.match(preload, /laptopHealth: \(\) => ipcRenderer\.invoke\('pb4u:laptopHealth'\)/);
const helper = readFileSync(new URL('../desktop/lib/helper.mjs', import.meta.url), 'utf8');
assert.match(helper, /path === '\/printer\/queue'/);
assert.match(helper, /pendingAdd\(name, 1\);\n\s+job\.then\(\(\) => pendingAdd\(name, -1\), \(\) => pendingAdd\(name, -1\)\);/);
const page = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
for (const needle of ["id=\"deskHealthBox\"", 'api.laptopHealth().then(renderHealth)', "helperFetch('/printer/queue?' + qs", 'lapQueueNote(name)',
  "kind: 'lap'", 'await lapQueueRefresh(shareList, 1500);', 'if (loads[cand] < loads[slot]) slot = cand;']) {
  assert.ok(page.includes(needle), 'missing in booth: ' + needle);
}
const dl = readFileSync(new URL('../public/downloads/index.html', import.meta.url), 'utf8');
assert.match(dl, /Recommended laptop for events/);

// 4: the least-busy choice itself (same loop as printSheets), on a copy.
function assign(n, sheets, poolTurn, loads) {
  const out = [];
  for (let i = 0; i < sheets; i++) {
    let slot = (i + poolTurn) % n;
    if (loads) {
      for (let k = 1; k < n; k++) { const cand = (i + poolTurn + k) % n; if (loads[cand] < loads[slot]) slot = cand; }
      loads[slot]++;
    }
    out.push(slot);
  }
  return out;
}
assert.deepEqual(assign(2, 1, 0, [3, 0]), [1], 'printer 1 has 3 waiting: the print goes to printer 2');
assert.deepEqual(assign(2, 4, 0, [2, 0]), [1, 1, 0, 1], 'fills the shorter queue first, then takes turns');
assert.deepEqual(assign(2, 2, 1, [0, 0]), [1, 0], 'even queues keep the turn order');
assert.deepEqual(assign(2, 2, 0, null), [0, 1], 'no count: turn order as before');

console.log('OK: laptop check, prints-waiting count and least-busy Share the work');
