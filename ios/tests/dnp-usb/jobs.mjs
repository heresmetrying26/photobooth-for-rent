// Makes the test pictures and the jobs the laptop app (desktop/lib/dnpusb.mjs) would send for them, for main.swift to compare with.
//   node ios/tests/dnp-usb/jobs.mjs <folder>
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeDnpJob } from '../../../desktop/lib/dnpusb.mjs';

const dir = process.argv[2];
// Every corner has its own colour and the picture is smooth, so a turned, mirrored or shifted print is caught, and resizing
// (which the two apps do with different methods) changes each dot only a little.
function picture(w, h) {
  const b = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    b[p] = Math.round(20 + 200 * x / (w - 1));                        // blue: left to right
    b[p + 1] = Math.round(30 + 190 * y / (h - 1));                    // green: top to bottom
    b[p + 2] = Math.round(40 + 170 * ((x / (w - 1)) * (y / (h - 1)))); // red: only the far corner
    b[p + 3] = 255;
  }
  return b;
}
// exact: the picture already has the printer's dots, so the printed area must be the same to the last bit.
const cases = [
  { name: '4x6 lying', width: 1844, height: 1240, widthMm: 152.4, heightMm: 101.6, exact: true },
  { name: '4x6 standing', width: 1240, height: 1844, widthMm: 101.6, heightMm: 152.4, matte: true, copies: 3, exact: true },
  { name: '4x6 booth page', width: 1200, height: 1800, widthMm: 101.6, heightMm: 152.4 },
  { name: '4x6 two strips, cut', width: 1240, height: 1844, widthMm: 101.6, heightMm: 152.4, stripCut: true, exact: true },
  { name: '2x6 strip', width: 620, height: 1844, widthMm: 50.8, heightMm: 152.4, exact: true },
  { name: '2x6 strip lying', width: 1800, height: 600, widthMm: 152.4, heightMm: 50.8 },
  { name: '6x8', width: 1800, height: 2400, widthMm: 152.4, heightMm: 203.2, stripCut: true },
];
const list = cases.map((c, i) => {
  const bgra = picture(c.width, c.height);
  const job = encodeDnpJob({ bgra, width: c.width, height: c.height, widthMm: c.widthMm, heightMm: c.heightMm, copies: c.copies || 1, matte: !!c.matte, stripCut: !!c.stripCut });
  writeFileSync(join(dir, i + '.bgra'), bgra);
  writeFileSync(join(dir, i + '.job'), job.data);
  return { copies: 1, matte: false, stripCut: false, exact: false, ...c, cols: job.sheet.cols, rows: job.sheet.rows, printCols: job.sheet.printCols, cut: job.cut };
});
writeFileSync(join(dir, 'cases.json'), JSON.stringify(list));
