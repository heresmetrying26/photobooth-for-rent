// Prints small copies of the pictures into the run's log (between BEGIN and END), so they can be looked at without the artifact.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const req = createRequire(process.cwd() + '/'), { PNG } = req('pngjs'), jpeg = req('jpeg-js');
for (const f of readdirSync('.').filter((x) => x.endsWith('.png')).sort()) {
  try {
    const p = PNG.sync.read(readFileSync(f)), W = 340, k = p.width / W, H = Math.round(p.height / k), d = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * k), x1 = Math.min(p.width, Math.max(x0 + 1, Math.floor((x + 1) * k))), y0 = Math.floor(y * k), y1 = Math.min(p.height, Math.max(y0 + 1, Math.floor((y + 1) * k)));
      let r = 0, g = 0, b = 0, n = 0; for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const o = (j * p.width + i) * 4; r += p.data[o]; g += p.data[o + 1]; b += p.data[o + 2]; n++; }
      const o = (y * W + x) * 4; d[o] = r / n; d[o + 1] = g / n; d[o + 2] = b / n; d[o + 3] = 255;
    }
    const s = jpeg.encode({ data: d, width: W, height: H }, 62).data.toString('base64');
    console.log('BEGIN ' + f); for (let i = 0; i < s.length; i += 4000) console.log(s.slice(i, i + 4000)); console.log('END ' + f);
  } catch (e) { console.log('no picture ' + f + ': ' + e.message); }
}
