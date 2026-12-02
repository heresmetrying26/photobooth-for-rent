// Photo-spot detection on uploaded frames: white, grey / red / yellow windows (found by colour on their own),
// rounded corners, and stickers laid over the windows. Runs the real detectSpots code from protected/src/booth.src.html
// against a stand-in canvas, with frames drawn in code.
// Optional: node scripts/test-detect-spots.mjs file.rgba:W:H ...  (raw RGBA dumps, printed only, for eyeballing).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'protected/src/booth.src.html'), 'utf8').split('\n');
const from = src.findIndex((l) => l.includes('function keyDist(r, g, b, key)'));
const to = src.findIndex((l) => l.includes('// A spot in pixels of a W x H frame'));
if (from < 0 || to < 0) { console.error('FAIL: could not find the detection code'); process.exit(1); }
const code = src.slice(from, to).join('\n');

// ---- stand-in canvas: box-filter resize of an RGBA image ----
function makeCanvasEnv() {
  globalThis.document = {
    createElement() {
      const cv = { width: 0, height: 0, _img: null };
      cv.getContext = () => ({
        drawImage(img, sx, sy, sw, sh) {
          if (arguments.length <= 3) { sx = 0; sy = 0; }
          const W = cv.width, H = cv.height, out = new Uint8ClampedArray(W * H * 4);
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const x0 = Math.floor(x * img.width / W), x1 = Math.max(x0 + 1, Math.floor((x + 1) * img.width / W));
            const y0 = Math.floor(y * img.height / H), y1 = Math.max(y0 + 1, Math.floor((y + 1) * img.height / H));
            let r = 0, g = 0, b = 0, a = 0, n = 0;
            for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
              const i = (yy * img.width + xx) * 4; r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; a += img.data[i + 3]; n++;
            }
            const o = (y * W + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
          }
          cv._img = out;
        },
        getImageData() { return { data: cv._img }; },
      });
      return cv;
    },
  };
}
makeCanvasEnv();
const api = new Function('MAX_SPOTS', code + '\nreturn { detectSpots, detectSpotsAuto, autoWindowCandidates, measureCornerRadii };')(40);

// ---- tiny drawing kit ----
function frame(w, h, bg) {
  const data = new Uint8ClampedArray(w * h * 4);
  const f = { width: w, height: h, data };
  fill(f, 0, 0, w, h, bg); return f;
}
function put(f, x, y, c) { if (x < 0 || y < 0 || x >= f.width || y >= f.height) return; const i = (y * f.width + x) * 4; f.data[i] = c[0]; f.data[i + 1] = c[1]; f.data[i + 2] = c[2]; f.data[i + 3] = 255; }
function fill(f, x, y, w, h, c) { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) put(f, xx, yy, c); }
function roundBox(f, x, y, w, h, r, c, outline, ow) {
  const inside = (px, py, bx, by, bw, bh, br) => {
    const cx = Math.min(Math.max(px, bx + br), bx + bw - 1 - br), cy = Math.min(Math.max(py, by + br), by + bh - 1 - br);
    return (px - cx) ** 2 + (py - cy) ** 2 <= br * br + 0.5;
  };
  for (let yy = y - ow; yy < y + h + ow; yy++) for (let xx = x - ow; xx < x + w + ow; xx++) {
    if (inside(xx, yy, x, y, w, h, r)) put(f, xx, yy, c);
    else if (ow && inside(xx, yy, x - ow, y - ow, w + 2 * ow, h + 2 * ow, r + ow)) put(f, xx, yy, outline);
  }
}
function blob(f, cx, cy, rad, c) { for (let yy = cy - rad; yy <= cy + rad; yy++) for (let xx = cx - rad; xx <= cx + rad; xx++) if ((xx - cx) ** 2 + (yy - cy) ** 2 <= rad * rad) put(f, xx, yy, c); }
function noise(f, amp) { let s = 1; for (let i = 0; i < f.data.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; const n = ((s >> 8) % (2 * amp + 1)) - amp; for (let k = 0; k < 3; k++) f.data[i + k] = Math.max(0, Math.min(255, f.data[i + k] + n)); } }

let fails = 0;
function check(name, ok, info) { console.log((ok ? 'ok   ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; }
const near = (a, b, t) => Math.abs(a - b) <= t;
function matches(spots, want, tol = 0.02) {
  return spots.length === want.length && want.every((w) => spots.some((s) => near(s.x, w[0], tol) && near(s.y, w[1], tol) && near(s.w, w[2], tol) && near(s.h, w[3], tol) && !s.a));
}
const fmt = (spots) => spots.map((s) => [s.x, s.y, s.w, s.h].map((v) => v.toFixed(3)).join(',') + (s.a ? '@' + s.a : '')).join(' | ');

// 1. White rounded windows, comic-style stickers over three corners (frame 1 of the request)
{
  const f = frame(800, 1200, [250, 80, 40]);
  roundBox(f, 48, 58, 704, 540, 14, [255, 255, 255], 0, 0);
  roundBox(f, 24, 620, 372, 330, 14, [255, 255, 255], 0, 0);
  roundBox(f, 410, 620, 372, 330, 14, [255, 255, 255], 0, 0);
  blob(f, 740, 70, 55, [255, 235, 20]);       // sticker over the top-right corner
  blob(f, 40, 640, 48, [60, 190, 230]);       // sticker over the bottom-left photo's corner
  blob(f, 740, 600, 55, [240, 150, 30]);      // sticker over the corner between two windows
  const r = api.detectSpotsAuto(f);
  check('white windows + stickers: 3 straight spots, no colour key', !r.key && matches(r.spots, [[0.06, 0.048, 0.88, 0.45], [0.03, 0.517, 0.465, 0.275], [0.5125, 0.517, 0.465, 0.275]], 0.04), fmt(r.spots));
}

// 2. Grey rounded windows with a dark outline on a pale background (frame 2 of the request)
{
  const f = frame(500, 1500, [250, 248, 252]);
  [[18, 200, 464, 300], [18, 535, 464, 300], [18, 870, 464, 300]].forEach((b) => roundBox(f, b[0], b[1], b[2], b[3], 26, [200, 200, 200], [95, 60, 120], 4));
  blob(f, 460, 800, 24, [255, 190, 210]);     // heart sticker on a corner
  noise(f, 3);
  const r = api.detectSpotsAuto(f);
  check('grey windows: found by colour, 3 spots', !!r.key && matches(r.spots, [[0.036, 0.1333, 0.928, 0.2], [0.036, 0.3567, 0.928, 0.2], [0.036, 0.58, 0.928, 0.2]], 0.03), fmt(r.spots));
  check('grey windows: nothing found without the colour step', api.detectSpots(f).length === 0);
}

// 3. Red windows on a yellow background, a sticker nibbling one corner
{
  const f = frame(600, 900, [255, 220, 40]);
  roundBox(f, 40, 40, 520, 380, 30, [220, 30, 30], 0, 0);
  roundBox(f, 40, 460, 250, 390, 30, [220, 30, 30], 0, 0);
  roundBox(f, 310, 460, 250, 390, 30, [220, 30, 30], 0, 0);
  blob(f, 548, 52, 38, [30, 120, 230]);
  const r = api.detectSpotsAuto(f);
  if (process.env.DBG) console.log('candidates', JSON.stringify(api.autoWindowCandidates(f)));
  check('red windows on yellow: found by colour, 3 spots', !!r.key && r.spots.length === 3 && r.spots.every((s) => !s.a), fmt(r.spots));
}

// 3b. White windows joined to the picture's edge and to each other by thin white stripes (comic-style bands)
{
  const f = frame(800, 1200, [250, 80, 40]);
  roundBox(f, 60, 60, 680, 520, 14, [255, 255, 255], 0, 0);
  roundBox(f, 30, 640, 350, 400, 14, [255, 255, 255], 0, 0);
  roundBox(f, 420, 640, 350, 400, 14, [255, 255, 255], 0, 0);
  fill(f, 0, 330, 60, 28, [255, 255, 255]);          // stripe from the left edge into the top window
  fill(f, 380, 800, 40, 30, [255, 255, 255]);        // stripe joining the two lower windows
  const r = api.detectSpotsAuto(f);
  check('white windows joined by thin stripes: 3 separate spots', !r.key && matches(r.spots, [[0.075, 0.05, 0.85, 0.433], [0.0375, 0.533, 0.4375, 0.333], [0.525, 0.533, 0.4375, 0.333]], 0.04), fmt(r.spots));
}

// 5. Corner radius of the windows (Photoman spot "Rounded Corners"): measured, square stays 0, a sticker on one corner does not inflate it
{
  const f = frame(800, 1200, [250, 80, 40]);
  roundBox(f, 40, 60, 340, 400, 40, [255, 255, 255], 0, 0);     // radius 40
  roundBox(f, 420, 60, 340, 400, 0, [255, 255, 255], 0, 0);      // square
  roundBox(f, 40, 520, 720, 500, 20, [255, 255, 255], 0, 0);     // radius 20, sticker over its top-right corner
  blob(f, 745, 530, 50, [60, 190, 230]);
  const spots = api.detectSpots(f), radii = api.measureCornerRadii(f, spots, null);
  const byX = spots.map((s, i) => ({ s, r: radii[i] })).sort((a, b) => a.s.y - b.s.y || a.s.x - b.s.x);
  check('corner radius: 3 spots found', byX.length === 3, fmt(spots));
  if (byX.length === 3) {
    check('corner radius: round window reads about 40 px', near(byX[0].r, 40, 8), String(byX[0].r));
    check('corner radius: square window reads 0', byX[1].r === 0, String(byX[1].r));
    check('corner radius: sticker on a corner does not inflate it (about 20 px)', near(byX[2].r, 20, 8), String(byX[2].r));
  }
}

// 5b. Rounded window with a dark outline on white paper (white outside the outline must not read as a square corner), found by colour
{
  const f = frame(500, 800, [255, 255, 255]);
  roundBox(f, 30, 40, 440, 300, 36, [200, 200, 200], [95, 60, 120], 4);
  roundBox(f, 30, 400, 440, 300, 36, [200, 200, 200], [95, 60, 120], 4);
  const r = api.detectSpotsAuto(f), radii = api.measureCornerRadii(f, r.spots, r.key);
  check('corner radius: outlined grey windows on white paper read about 36 px', !!r.key && radii.length === 2 && radii.every((v) => near(v, 36, 9)), JSON.stringify(radii));
}

// 6. Round windows (round keychain, badge): the whole circle is the photo box and is marked round; rounded squares and ovals are not
{
  const W = 1200, H = 1800, win = [255, 255, 255];
  const f = frame(W, H, [240, 160, 180]);
  roundBox(f, 70, 70, 480, 520, 0, win, 0, 0);              // an ordinary strip window
  blob(f, 900, 420, 180, win);                              // a 360 px circle (a keychain)
  roundBox(f, 700, 1000, 400, 300, 0, win, 0, 0);           // a rectangle keychain
  const spots = api.detectSpots(f), radii = api.measureCornerRadii(f, spots, null);
  const byY = spots.map((s, i) => ({ s, r: radii[i] })).sort((a, b) => a.s.y - b.s.y || a.s.x - b.s.x);
  check('circle: strip, circle and rectangle all found', byY.length === 3, fmt(spots));
  const circ = byY.find((o) => o.s.round);
  check('circle: exactly one window is marked round', byY.filter((o) => o.s.round).length === 1);
  if (circ) {
    check('circle: the box is the whole circle (360 px, not trimmed)', near(circ.s.w * W, 360, 5) && near(circ.s.h * H, 360, 5), (circ.s.w * W).toFixed(1) + ' x ' + (circ.s.h * H).toFixed(1));
    check('circle: centred on the circle', near((circ.s.x + circ.s.w / 2) * W, 900, 4) && near((circ.s.y + circ.s.h / 2) * H, 420, 4), ((circ.s.x + circ.s.w / 2) * W).toFixed(1) + ',' + ((circ.s.y + circ.s.h / 2) * H).toFixed(1));
    check('circle: no corner radius is measured for it', circ.r === 0, String(circ.r));
  }
  check('circle: rectangles stay square boxes (not marked round)', byY.filter((o) => !o.s.round).length === 2);
}
{
  // a window with big rounded corners, and an oval, are not circles
  const f = frame(1200, 1800, [240, 160, 180]);
  roundBox(f, 100, 100, 400, 400, 110, [255, 255, 255], 0, 0);          // rounded square, radius 27% of the side
  for (let yy = 700; yy < 1100; yy++) for (let xx = 600; xx < 1100; xx++) {                      // an oval, 500 x 400
    if (((xx - 850) / 250) ** 2 + ((yy - 900) / 200) ** 2 <= 1) put(f, xx, yy, [255, 255, 255]);
  }
  const spots = api.detectSpots(f);
  check('circle: rounded square and oval are found but not marked round', spots.length === 2 && spots.every((s) => !s.round), fmt(spots) + ' round=' + spots.map((s) => !!s.round));
}
{
  // round windows in a flat window colour (red on yellow) are found by colour too, and still marked round
  const f = frame(800, 1200, [250, 220, 40]), red = [220, 30, 30];
  roundBox(f, 40, 40, 340, 400, 0, red, 0, 0);
  roundBox(f, 420, 40, 340, 400, 0, red, 0, 0);
  blob(f, 400, 800, 170, red);
  const r = api.detectSpotsAuto(f);
  check('circle: red circle among red boxes is found by colour', !!r.key && r.spots.length === 3, fmt(r.spots));
  const c = r.spots.find((s) => s.round);
  check('circle: the coloured circle is marked round with its full 340 px box', !!c && near(c.w * 800, 340, 5) && near(c.h * 1200, 340, 5), c ? (c.w * 800).toFixed(1) + ' x ' + (c.h * 1200).toFixed(1) : 'none');
}

// 4. A plain background colour is never mistaken for a window
{
  const f = frame(600, 900, [230, 60, 60]);
  blob(f, 300, 450, 100, [255, 255, 255]);
  const r = api.detectSpotsAuto(f);
  check('flat background: no colour key', !r.key);
}

for (const a of process.argv.slice(2)) {
  const m = a.match(/^(.*):([0-9]+):([0-9]+)$/), file = m[1], w = m[2], h = m[3];
  const img = { width: +w, height: +h, data: new Uint8ClampedArray(fs.readFileSync(file)) };
  const r = api.detectSpotsAuto(img);
  console.log(path.basename(file), r.key ? 'key ' + JSON.stringify(r.key) : 'white', fmt(r.spots), 'radii', JSON.stringify(api.measureCornerRadii(img, r.spots, r.key)));
}

if (fails) { console.error('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nOK');
