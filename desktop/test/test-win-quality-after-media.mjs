// The Epson L3210 / L8050 Windows drivers put the quality back to Standard whenever the paper type changes (checked on the installed
// drivers 2026-12-02: High, then Epson Matte -> Standard). Both copies of the print ticket script must set the quality again after the paper.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const here = (p) => new URL(p, import.meta.url);
for (const file of ['../lib/winprint-worker.mjs', '../lib/helper.mjs']) {
  const src = readFileSync(here(file), 'utf8');
  const media = src.indexOf("$mvo.GetAttribute('name') -eq $MediaType");
  const again = src.indexOf('set again after the paper type', media);
  const devmode = src.indexOf('$mdm = ', media);
  assert.ok(media > 0, file + ': media step found');
  assert.ok(src.includes('$best = $null'), file + ': $best starts empty on each try, so a stale value is never re-applied');
  assert.ok(again > media && again < devmode, file + ': quality is set again after the paper type and before the DEVMODE is built');
}
console.log('PASS: quality is set again after the paper type (winprint-worker.mjs and helper.mjs)');
