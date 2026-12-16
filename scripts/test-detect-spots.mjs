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
const api = new Function('MAX_SPOTS', code + '\nreturn { detectSpots, detectSpotsAuto, autoWindowCandidates, measureCornerRadii, clearSamplePictures };')(40);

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

// 7. A colour per photo (client's keychain sheet): green = photo 1, blue = 2, red = 3, each in a strip box AND a keychain box
//    (a rectangle and two circles), a number printed in every window, thin divider lines, two slightly different reds.
const punchApi = (() => {
  const grab = (name) => {
    const i = src.findIndex((l) => l.startsWith('      function ' + name + '('));
    if (i < 0) throw new Error('function ' + name + ' not found');
    let j = i; while (src[j] !== '      }') j++;
    return src.slice(i, j + 1).join('\n');
  };
  return new Function('MAX_SPOTS', code + '\n' + ['spotPx', 'spotLocal', 'punchEnclosedLabels', 'punchOneSpotOnCanvas'].map(grab).join('\n') + '\nreturn { punchOneSpotOnCanvas };')(40);
})();
function ctxFor(f) {
  return {
    getImageData(x0, y0, rw, rh) {
      const out = new Uint8ClampedArray(rw * rh * 4);
      for (let yy = 0; yy < rh; yy++) for (let xx = 0; xx < rw; xx++) { const s = ((y0 + yy) * f.width + x0 + xx) * 4, o = (yy * rw + xx) * 4; for (let k = 0; k < 4; k++) out[o + k] = f.data[s + k]; }
      return { data: out, width: rw, height: rh };
    },
    putImageData(id, x0, y0) {
      for (let yy = 0; yy < id.height; yy++) for (let xx = 0; xx < id.width; xx++) { const s = ((y0 + yy) * f.width + x0 + xx) * 4, o = (yy * id.width + xx) * 4; for (let k = 0; k < 4; k++) f.data[s + k] = id.data[o + k]; }
    },
  };
}
const alphaAt = (f, x, y) => f.data[(y * f.width + x) * 4 + 3];
{
  const W = 468, H = 699, navy = [39, 47, 66], green = [115, 212, 77], blue = [15, 184, 218], red = [255, 77, 77], red2 = [255, 43, 43], black = [0, 0, 0];
  const f = frame(W, H, navy);
  const digit = (cx, cy) => { fill(f, cx - 12, cy - 35, 24, 70, black); fill(f, cx - 25, cy + 21, 50, 14, black); };   // a chunky number
  roundBox(f, 14, 18, 215, 187, 0, green, 0, 0); digit(121, 111);
  roundBox(f, 14, 212, 215, 186, 0, blue, 0, 0); digit(121, 305);
  roundBox(f, 14, 405, 215, 187, 0, red, 0, 0); digit(121, 498);
  roundBox(f, 249, 22, 207, 220, 0, green, 0, 0); digit(352, 132);
  blob(f, 353, 405, 87, blue); digit(353, 405);
  blob(f, 353, 592, 87, red2); digit(353, 592);
  fill(f, 234, 0, 1, H, [220, 220, 225]); fill(f, 235, 297, 233, 1, [220, 220, 225]);
  const auto = api.detectSpotsAuto(f), spots = auto.spots;
  check('colour per photo: all 6 windows found (3 strip boxes, a keychain box, 2 keychain circles)', spots.length === 6, fmt(spots));
  const colourOf = (s) => s.k ? (s.k.c[1] > 150 && s.k.c[0] < 150 && s.k.c[2] < 120 ? 'green' : s.k.c[2] > 180 && s.k.c[0] < 60 ? 'blue' : 'red') : '?';
  const want = { green: 1, blue: 2, red: 3 };
  check('colour per photo: every window of one colour shares one photo number (green 1, blue 2, red 3)', spots.length === 6 && spots.every((s) => s.s === want[colourOf(s)]), spots.map((s) => colourOf(s) + '#' + s.s).join(' '));
  check('colour per photo: the two shades of red are one photo (3)', spots.filter((s) => colourOf(s) === 'red').length === 2);
  const rounds = spots.filter((s) => s.round);
  check('colour per photo: the two circles are round and whole (about 174 px, number inside does not matter)', rounds.length === 2 && rounds.every((s) => near(s.w * W, 174, 5) && near(s.h * H, 174, 5)), rounds.map((s) => (s.w * W).toFixed(1) + 'x' + (s.h * H).toFixed(1)).join(' '));
  check('colour per photo: the rectangles are not round and keep their full box', spots.filter((s) => !s.round).length === 4 && spots.filter((s) => !s.round).every((s) => near(s.w * W, 215, 10) || near(s.w * W, 207, 10)));
  check('colour per photo: a main window colour is returned for older callers', !!auto.key);
  // cut out: each window in its own colour, the numbers inside go with it, the design around and the circles' corners stay
  spots.forEach((s) => punchApi.punchOneSpotOnCanvas(ctxFor(f), W, H, s, auto.key));
  check('cut-out: green, blue and red windows are all see-through', [[60, 40], [60, 230], [60, 425], [300, 40], [320, 380], [320, 570]].every((p) => alphaAt(f, p[0], p[1]) === 0), 'alpha ' + [[60, 40], [60, 230], [60, 425], [300, 40], [320, 380], [320, 570]].map((p) => alphaAt(f, p[0], p[1])).join(','));
  check('cut-out: the numbers inside the windows are cut out with them', [[121, 111], [121, 305], [121, 498], [352, 132], [353, 405], [353, 592]].every((p) => alphaAt(f, p[0], p[1]) === 0), 'alpha ' + [[121, 111], [121, 305], [121, 498], [352, 132], [353, 405], [353, 592]].map((p) => alphaAt(f, p[0], p[1])).join(','));
  check('cut-out: the background, the divider lines and the circles’ box corners stay', alphaAt(f, 5, 5) === 255 && alphaAt(f, 234, 500) === 255 && alphaAt(f, 300, 297) === 255 && alphaAt(f, 270, 322) === 255 && alphaAt(f, 270, 509) === 255, 'alpha ' + [alphaAt(f, 5, 5), alphaAt(f, 234, 500), alphaAt(f, 300, 297), alphaAt(f, 270, 322), alphaAt(f, 270, 509)].join(','));
}
{
  // a big dark area inside a window is a picture, not a label: it is not cut out
  const f = frame(300, 300, [39, 47, 66]), green = [115, 212, 77];
  roundBox(f, 50, 50, 200, 200, 0, green, 0, 0);
  fill(f, 75, 75, 150, 150, [0, 0, 0]);
  punchApi.punchOneSpotOnCanvas(ctxFor(f), 300, 300, { x: 50 / 300, y: 50 / 300, w: 200 / 300, h: 200 / 300 }, { c: green, t: 26 });
  check('cut-out: a big dark area inside a window stays (not a label)', alphaAt(f, 150, 150) === 255 && alphaAt(f, 60, 60) === 0);
}
{
  // one window colour plus a thin title bar of another colour: still one colour, no photo numbers
  const f = frame(600, 900, [250, 220, 40]);
  roundBox(f, 40, 40, 520, 380, 30, [220, 30, 30], 0, 0);
  roundBox(f, 40, 460, 250, 340, 30, [220, 30, 30], 0, 0);
  roundBox(f, 310, 460, 250, 340, 30, [220, 30, 30], 0, 0);
  fill(f, 40, 830, 520, 40, [30, 30, 200]);
  const r = api.detectSpotsAuto(f);
  check('title bar of another colour is not a window; windows are not numbered', r.spots.length === 3 && r.spots.every((s) => !s.k && !s.s), fmt(r.spots) + ' k=' + r.spots.map((s) => !!s.k));
}
{
  // a round wreath (a white ring around a picture) is not a round window
  const f = frame(600, 900, [39, 47, 66]);
  blob(f, 300, 450, 120, [255, 255, 255]); blob(f, 300, 450, 95, [39, 47, 66]);
  check('round wreath ring is not found as a window', api.detectSpots(f).length === 0, fmt(api.detectSpots(f)));
}

// 9. Sample pictures in the windows (a Canva "DIY photo card": every window shows a pale sky, white clouds and green hills).
//    Only the flat sky is found as the window colour; the hills and clouds would print over the guest's photo. The app grows the sky
//    box over the whole sample picture and clears it, so the photo fills the window. (Straight on white paper, and tilted on black.)
const SKY = [186, 222, 250], HILL1 = [128, 168, 24], HILL2 = [96, 140, 12], WHITE = [255, 255, 255];
// colour of the sample picture at (u, v), both 0..1 across the picture (clouds, a sky, two hills with a wavy top)
function samplePicture(u, v) {
  const cloud = (cu, cv, rx, ry) => ((u - cu) / rx) ** 2 + ((v - cv) / ry) ** 2 <= 1;
  if (v < 0.62 + 0.07 * Math.sin(u * 7)) return (cloud(0.3, 0.2, 0.2, 0.11) || cloud(0.62, 0.3, 0.16, 0.09) || cloud(0.18, 0.26, 0.1, 0.07)) ? WHITE : SKY;
  if (v < 0.8 + 0.05 * Math.sin(u * 5 + 1)) return HILL1;
  return HILL2;
}
function drawSample(f, x, y, w, h) { for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) put(f, x + xx, y + yy, samplePicture((xx + 0.5) / w, (yy + 0.5) / h)); }
{
  const W = 600, H = 1800, f = frame(W, H, [255, 255, 255]);
  const wins = [[60, 130, 480, 270], [60, 420, 480, 270], [60, 710, 480, 270], [60, 1000, 480, 270]];
  wins.forEach((b) => drawSample(f, ...b));
  blob(f, 70, 150, 40, [110, 130, 70]); blob(f, 540, 1260, 44, [110, 130, 70]);       // leaves over two corners
  for (let k = 0; k < 6; k++) fill(f, 120 + k * 60, 1380 + (k % 2) * 6, 40, 3, [60, 60, 60]);   // a line of small lettering under the windows
  noise(f, 3);
  const auto = api.detectSpotsAuto(f);
  console.log('info  Canva strip, normal detection alone finds: ' + fmt(auto.spots) + (auto.key ? ' (window colour ' + auto.key.c.join(',') + ')' : ' (white)'));
  const found = api.detectSpotsAuto(f, { pictures: true });
  const want = wins.map((b) => [b[0] / W, b[1] / H, b[2] / W, b[3] / H]);
  check('sample pictures: the 4 whole picture boxes are found (not the sky or the clouds)', !!found.picture && matches(found.spots, want, 0.012), fmt(found.spots));
  if (found.picture) {
    api.clearSamplePictures(f.data, W, H, found.spots, found.picture.bg);
    const r = api.detectSpotsAuto(f);
    check('sample pictures: once cleared the 4 windows are plain see-through spots (no window colour)', !r.key && matches(r.spots, want, 0.012), fmt(r.spots));
    const a = (x, y) => alphaAt(f, x, y);
    check('sample pictures: sky, cloud, hills and the lowest hill are all cleared', [[300, 140], [140, 190], [300, 300], [300, 390], [100, 1250]].every(([x, y]) => a(x, y) === 0), [[300, 140], [140, 190], [300, 300], [300, 390], [100, 1250]].map(([x, y]) => a(x, y)).join(','));
    check('sample pictures: the paper round the windows and the lettering stay', a(20, 300) === 255 && a(300, 410) === 255 && a(300, 1381) === 255, [a(20, 300), a(300, 410), a(300, 1381)].join(','));
  }
}
{
  // the same on black, with a white photo border and every window turned a little (a collage; the white border stays as design)
  const W = 1200, H = 1200, f = frame(W, H, [8, 8, 10]);
  const wins = [[300, 300, 440, 340, -3], [880, 300, 440, 340, 4], [300, 820, 440, 340, -2], [880, 820, 440, 340, 3]];   // cx, cy, w, h (the picture), degrees
  const border = 14;
  wins.forEach(([cx, cy, ww, hh, deg]) => {
    const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), R = Math.hypot(ww, hh) / 2 + border + 4;
    for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, lx = dx * c + dy * s, ly = -dx * s + dy * c;
      if (Math.abs(lx) <= ww / 2 && Math.abs(ly) <= hh / 2) put(f, x, y, samplePicture((lx + ww / 2) / ww, (ly + hh / 2) / hh));
      else if (Math.abs(lx) <= ww / 2 + border && Math.abs(ly) <= hh / 2 + border) put(f, x, y, WHITE);
    }
  });
  for (let k = 0; k < 9; k++) fill(f, 120 + k * 110, 40, 60, 40, WHITE);          // a row of big white letters at the top
  noise(f, 2);
  const auto = api.detectSpotsAuto(f);
  console.log('info  tilted collage, normal detection alone finds: ' + fmt(auto.spots) + (auto.key ? ' (window colour)' : ' (white)'));
  const found = api.detectSpotsAuto(f, { pictures: true });
  const expectArea = 440 * 340 / (W * H);
  check('sample pictures (tilted, on black): the 4 whole picture boxes are found', !!found.picture && found.spots.length === 4 && found.spots.every((s) => near(s.w * W * s.h * H / (W * H), expectArea, expectArea * 0.1)), found.spots.map((s) => (s.w * W).toFixed(0) + 'x' + (s.h * H).toFixed(0) + '@' + (s.a || 0)).join(' '));
  if (found.picture) {
    api.clearSamplePictures(f.data, W, H, found.spots, found.picture.bg);
    const a = (x, y) => alphaAt(f, x, y);
    check('sample pictures (tilted): the whole picture is cleared, the white photo border stays', a(300, 300) === 0 && a(300, 440) === 0 && a(300, 300 + 170 - 4) === 0 && a(300, 300 - 170 - 8) === 255, [a(300, 300), a(300, 440), a(300, 466), a(300, 122)].join(','));
  }
}
{
  // nothing else to go by (no clouds, the sky runs into the white paper): equal picture boxes are windows, boxes of very different sizes are not
  const mk = (boxes) => { const f = frame(600, 1500, [255, 255, 255]); boxes.forEach((b) => { for (let yy = 0; yy < b[3]; yy++) for (let xx = 0; xx < b[2]; xx++) { const v = yy / b[3]; put(f, b[0] + xx, b[1] + yy, v < 0.6 ? SKY : v < 0.8 ? HILL1 : HILL2); } }); noise(f, 3); return f; };
  const same = mk([[60, 100, 480, 300], [60, 460, 480, 300], [60, 820, 480, 300]]);
  const rs = api.detectSpotsAuto(same, { pictures: true });
  check('sample pictures: three equal picture boxes (no clouds) are found as windows', !!rs.picture && rs.spots.length === 3, fmt(rs.spots));
  const odd = mk([[60, 100, 480, 300], [60, 460, 160, 100]]);
  check('no sample pictures: two boxes of very different sizes are not taken for windows', !api.detectSpotsAuto(odd, { pictures: true }).picture);
}
// 9b. The real Canva placeholder: the sky is a GRADIENT that fades to almost white at the bottom, so the lower half of every window looked
//     like paper (white card, or grey textured paper) and the boxes came out as thin strips, merged, or missing. And a flower or leaf laid
//     over one window joined it and stretched (or hid) its box. Drawn like the two real templates that failed (a wedding strip on a white
//     card with leaves over window 1, and a newspaper card with three big windows on grey textured paper).
function gradSample(u, v) {
  const cloud = (cu, cv, rx, ry) => ((u - cu) / rx) ** 2 + ((v - cv) / ry) ** 2 <= 1;
  const top = 0.74 + 0.05 * Math.sin(u * 6);
  if (v < top) {
    if (cloud(0.5, 0.2, 0.17, 0.1) || cloud(0.02, 0.18, 0.08, 0.06)) return WHITE;       // one cloud inside, one cut by the window's left edge
    const t = Math.min(1, v / top);
    return [Math.round(197 + 38 * t), Math.round(235 + 15 * t), 254];                     // (197,235,254) at the top to (235,250,254) at the bottom
  }
  if (v < 0.86 + 0.04 * Math.sin(u * 5 + 1)) return [197, 223, 130];
  return [136, 162, 1];
}
function drawGrad(f, x, y, w, h) { for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) put(f, x + xx, y + yy, gradSample((xx + 0.5) / w, (yy + 0.5) / h)); }
{
  const W = 400, H = 1200, f = frame(W, H, [255, 255, 255]);
  const wins = [[66, 50, 260, 170], [66, 235, 260, 170], [66, 420, 260, 170], [66, 605, 260, 170]];
  wins.forEach((b) => drawGrad(f, ...b));
  // leaves over window 1: a branch down its left edge that runs off the left side of the picture, and a bunch over its top-left corner
  fill(f, 0, 20, 78, 140, [70, 100, 85]); fill(f, 0, 20, 160, 40, [70, 100, 85]); blob(f, 90, 70, 22, [240, 238, 225]);
  for (let k = 0; k < 6; k++) fill(f, 80 + k * 36, 900 + (k % 2) * 5, 22, 3, [110, 125, 130]);          // a line of small lettering
  noise(f, 2);
  const want = wins.map((b) => [b[0] / W, b[1] / H, b[2] / W, b[3] / H]);
  const found = api.detectSpotsAuto(f, { pictures: true });
  check('gradient sky on a white card: all 4 whole picture boxes are found, even with leaves over window 1', !!found.picture && found.spots.length === 4 && matches(found.spots, want, 0.012), fmt(found.spots));
  if (found.picture) {
    const left = found.spots.map((s) => s.x * W).sort((p, q) => p - q);
    check('gradient sky: the 4 boxes are one size and line up exactly (window 1 is cut back from the leaves)', found.spots.every((s) => near(s.w, found.spots[1].w, 0.004) && near(s.h, found.spots[1].h, 0.004)) && left[3] - left[0] <= 1.5, found.spots.map((s) => (s.x * W).toFixed(1) + ',' + (s.y * H).toFixed(1) + ' ' + (s.w * W).toFixed(0) + 'x' + (s.h * H).toFixed(0)).join(' | '));
    api.clearSamplePictures(f.data, W, H, found.spots, found.picture.bg);
    const a = (x, y) => alphaAt(f, x, y);
    check('gradient sky: the pale lower sky, the cloud, the hills are all cleared; the card and the lettering stay', [[200, 120], [200, 200], [150, 210], [200, 400]].every(([x, y]) => a(x, y) === 0) && a(30, 400) === 255 && a(200, 410) === 255 && a(90, 901) === 255, [[200, 120], [200, 200], [150, 210], [200, 400], [30, 400], [200, 410]].map(([x, y]) => a(x, y)).join(','));
    const r = api.detectSpotsAuto(f);
    check('gradient sky: once cleared there are 4 plain see-through windows of the same size', !r.key && r.spots.length === 4 && matches(r.spots, want, 0.03), fmt(r.spots));
  }
}
{
  // the same sky on the card itself with no margin at the picture's edge (a card cropped to its edge): window 1 runs into the leaves and the picture's
  // edge and is not found as a box of its own; it is found by lining up with the others
  const W = 330, H = 800, f = frame(W, H, [253, 253, 252]);
  const wins = [[35, 20, 260, 170], [35, 205, 260, 170], [35, 390, 260, 170], [35, 575, 260, 170]];
  wins.forEach((b) => drawGrad(f, ...b));
  fill(f, 0, 0, 48, 200, [70, 100, 85]); fill(f, 0, 0, 150, 34, [70, 100, 85]);
  noise(f, 2);
  const want = wins.map((b) => [b[0] / W, b[1] / H, b[2] / W, b[3] / H]);
  const found = api.detectSpotsAuto(f, { pictures: true });
  check('gradient sky, leaves running into the picture edge: window 1 is still found by lining up with the other 3', !!found.picture && found.spots.length === 4 && matches(found.spots, want, 0.015), fmt(found.spots));
}
{
  // grey textured paper (grain and darker patches), three big windows, dark label bars above and below, big dark lettering over the top
  const W = 600, H = 1800, f = frame(W, H, [237, 234, 230]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (x > 540 || y > 1700) { const i = (y * W + x) * 4; f.data[i] -= 8; f.data[i + 1] -= 9; f.data[i + 2] -= 11; } }   // a darker edge patch of the paper
  const wins = [[42, 490, 516, 380], [42, 885, 516, 380], [42, 1275, 516, 380]];
  wins.forEach((b) => drawGrad(f, ...b));
  fill(f, 42, 428, 516, 48, [64, 64, 64]); fill(f, 42, 1665, 516, 48, [64, 64, 64]);                  // label bars
  for (let k = 0; k < 7; k++) fill(f, 90 + k * 60, 180 + (k % 3) * 20, 40, 110, [64, 64, 64]);       // big dark title lettering
  noise(f, 9);
  const want = wins.map((b) => [b[0] / W, b[1] / H, b[2] / W, b[3] / H]);
  const found = api.detectSpotsAuto(f, { pictures: true });
  check('gradient sky on grey textured paper: the 3 big windows are found (not the label bars or the lettering)', !!found.picture && found.spots.length === 3 && matches(found.spots, want, 0.012), fmt(found.spots));
  if (found.picture) {
    api.clearSamplePictures(f.data, W, H, found.spots, found.picture.bg);
    const r = api.detectSpotsAuto(f);
    check('gradient sky on grey paper: once cleared, 3 see-through windows and the bars stay', !r.key && r.spots.length === 3 && matches(r.spots, want, 0.015) && alphaAt(f, 300, 450) === 255, fmt(r.spots));
  }
}
{
  // the same real-looking pictures at half and double size, and noisy like a JPEG: the same windows each time
  const R = Math.round;
  const mkStrip = (S, amp) => { const W = R(400 * S), H = R(1200 * S), f = frame(W, H, [255, 255, 255]); [[66, 50], [66, 235], [66, 420], [66, 605]].forEach((b) => drawGrad(f, R(b[0] * S), R(b[1] * S), R(260 * S), R(170 * S))); fill(f, 0, R(20 * S), R(78 * S), R(140 * S), [70, 100, 85]); noise(f, amp); return f; };
  const res = [[0.5, 2], [1, 6], [2, 2]].map(([S, amp]) => { const f = mkStrip(S, amp), r = api.detectSpotsAuto(f, { pictures: true }); return { S, ok: !!r.picture && r.spots.length === 4 && matches(r.spots, [[66, 50], [66, 235], [66, 420], [66, 605]].map((b) => [b[0] / 400, b[1] / 1200, 260 / 400, 170 / 1200]), 0.015), n: r.spots.length }; });
  check('gradient sky: the same 4 windows at half size, normal size (JPEG-like noise) and double size', res.every((x) => x.ok), res.map((x) => x.S + 'x:' + (x.ok ? 'ok' : x.n + ' boxes')).join(' '));
}

// not sample pictures: a flat window with an outline, a coloured panel all round a window, and plain colour windows stay as they were
{
  // pale flat windows (nearly white, a faint blue) on white paper are not pictures, even though they now count as "tinted"
  const f = frame(500, 1500, [255, 255, 255]);
  [[30, 100, 440, 320], [30, 520, 440, 320], [30, 940, 440, 320]].forEach((b) => fill(f, b[0], b[1], b[2], b[3], [232, 246, 255]));
  noise(f, 2);
  check('no sample pictures: flat pale-blue windows on white paper are left alone', !api.detectSpotsAuto(f, { pictures: true }).picture);
}
{
  // a cream card with a faint tint and one soft-shadow-like darker patch: nothing to find
  const f = frame(500, 1500, [250, 246, 236]);
  fill(f, 40, 1300, 420, 100, [236, 231, 220]); noise(f, 4);
  check('no sample pictures: plain cream paper with a soft patch has no picture boxes', !api.detectSpotsAuto(f, { pictures: true }).picture);
}
{
  const f = frame(500, 1500, [250, 248, 252]);
  [[18, 200, 464, 300], [18, 535, 464, 300], [18, 870, 464, 300]].forEach((b) => roundBox(f, b[0], b[1], b[2], b[3], 26, [200, 200, 200], [95, 60, 120], 4));
  noise(f, 3);
  const auto = api.detectSpotsAuto(f);
  check('no sample pictures: grey windows with a thin outline are left alone', !!auto.key && !api.detectSpotsAuto(f, { pictures: true }).picture);
}
{
  const f = frame(600, 900, [255, 220, 40]);
  roundBox(f, 40, 40, 520, 380, 30, [220, 30, 30], 0, 0); roundBox(f, 40, 460, 250, 390, 30, [220, 30, 30], 0, 0); roundBox(f, 310, 460, 250, 390, 30, [220, 30, 30], 0, 0);
  const auto = api.detectSpotsAuto(f);
  check('no sample pictures: red windows on yellow are left alone', !!auto.key && !api.detectSpotsAuto(f, { pictures: true }).picture);
}
{
  // a pink panel all round a grey window on white paper is a panel (grown on all four sides), not a picture carrying on
  const f = frame(500, 1200, [255, 255, 255]);
  [[30, 60, 440, 340], [30, 460, 440, 340]].forEach((b) => { fill(f, b[0], b[1], b[2], b[3], [240, 150, 190]); fill(f, b[0] + 40, b[1] + 40, b[2] - 80, b[3] - 80, [200, 200, 200]); });
  const auto = api.detectSpotsAuto(f);
  check('no sample pictures: a coloured panel all round a window is not grown over', !api.detectSpotsAuto(f, { pictures: true }).picture, auto.key ? 'key ' + auto.key.c.join(',') : 'white');
}
{
  const f = frame(800, 1200, [250, 80, 40]);
  roundBox(f, 48, 58, 704, 540, 14, [255, 255, 255], 0, 0); roundBox(f, 24, 620, 372, 330, 14, [255, 255, 255], 0, 0);
  check('no sample pictures: white windows (no window colour) are left alone', !api.detectSpotsAuto(f, { pictures: true }).picture);
}

// 4. A plain background colour is never mistaken for a window
{
  const f = frame(600, 900, [230, 60, 60]);
  blob(f, 300, 450, 100, [255, 255, 255]);
  const r = api.detectSpotsAuto(f);
  check('flat background: no colour key', !r.key);
}

// 8. Saving and loading frames (the local copy, the account sync): every spot keeps its own window colour (k), its round flag and its
//    photo number. Losing k after the first save is what made the blue and red windows come back with their numbers in a photo session.
//    Round (circle) spots, also added by hand with "+ Add circle", cut and clip to their circle only.
const frameApi = (() => {
  const grabFn = (name) => {
    const i = src.findIndex((l) => l.startsWith('      function ' + name + '('));
    if (i < 0) throw new Error('function ' + name + ' not found');
    let j = i; while (src[j] !== '      }') j++;
    return src.slice(i, j + 1).join('\n');
  };
  const stubs = 'var frameRepeat = function () { return 0; }, frameOverlayList = function () { return []; }, cleanFrameOverlays = function () { return undefined; }, okFrameAssetId = function () { return true; }, frameManualize = function () { }, frameManual = function () { return false; }, reconcileFrameSections = function () { };';
  const names = ['normalizeSpotRot', 'spotPx', 'spotLocal', 'punchEnclosedLabels', 'punchOneSpotOnCanvas', 'serializeFramesList', 'sanitizeFrameObj', 'cloneFrameSpot'];
  return new Function('MAX_SPOTS', code + '\n' + stubs + '\n' + names.map(grabFn).join('\n') + '\nreturn { serializeFramesList, sanitizeFrameObj, cloneFrameSpot, punchOneSpotOnCanvas };')(40);
})();
{
  const green = [115, 212, 77], blue = [15, 184, 218];
  const fr = { id: 'aTestFrame1234', w: 468, h: 699, key: { c: green, t: 26 }, savedAt: 1, spots: [
    { x: 0.03, y: 0.03, w: 0.46, h: 0.27, s: 1, k: { c: green, t: 26 } },
    { x: 0.57, y: 0.45, w: 0.37, h: 0.25, s: 2, k: { c: blue, t: 26 }, round: true },
  ] };
  const saved = JSON.parse(JSON.stringify(frameApi.serializeFramesList([fr])[0]));
  check('save: a spot keeps its own window colour and its round flag', !!saved.spots[1].k && saved.spots[1].k.c.join() === blue.join() && saved.spots[1].k.t === 26 && saved.spots[1].round === true && saved.spots[0].k.c.join() === green.join() && !saved.spots[0].round, JSON.stringify(saved.spots));
  const back = frameApi.sanitizeFrameObj(saved);
  check('load: the colour, round flag and photo number are still there after a save and a load', !!back && back.spots[1].k.c.join() === blue.join() && back.spots[1].round === true && back.spots[1].s === 2 && back.spots[0].k.c.join() === green.join() && !back.spots[0].round, JSON.stringify(back && back.spots));
  const cl = { id: fr.id, w: 468, h: 699, spots: fr.spots.map((s) => ({ ...s, k: s.k && { c: s.k.c.slice(), t: s.k.t } })) };
  const c = frameApi.cloneFrameSpot(cl, 1, true, 40);
  check('duplicate: a copy of a round spot is round and has the same colour', !!c && c.round === true && c.k.c.join() === blue.join() && c.k.c !== cl.spots[1].k.c);
}
{
  // "In front of frame" (a photo drawn over the artwork): kept by a save and a load, by a copy, and by the editor wiring
  const fr = { id: 'aTestFrame5678', w: 468, h: 699, savedAt: 1, spots: [{ x: 0.1, y: 0.1, w: 0.4, h: 0.3, s: 1, top: true }, { x: 0.1, y: 0.5, w: 0.4, h: 0.3, s: 2 }] };
  const saved = JSON.parse(JSON.stringify(frameApi.serializeFramesList([fr])[0]));
  check('layer: a save keeps "In front of frame" on that spot only', saved.spots[0].top === true && !saved.spots[1].top, JSON.stringify(saved.spots));
  const back = frameApi.sanitizeFrameObj(saved);
  check('layer: a load keeps it too', !!back && back.spots[0].top === true && !back.spots[1].top, JSON.stringify(back && back.spots));
  const cl = frameApi.cloneFrameSpot({ id: fr.id, w: 468, h: 699, spots: fr.spots.map((s) => ({ ...s })) }, 0, false, 40);
  check('layer: a copy of a spot keeps it', !!cl && cl.top === true);
  const page = src.join('\n'), has = (s) => page.includes(s);
  check('layer: Layer chips, their handler, the drawing order (behind spots, artwork, spots in front) and the cache key are in the page',
    has('id="spotLayerChips"') && has('data-spot-layer="front"') && has("'#spotLayerChips [data-spot-layer]'") && has('order.forEach(function (i) { if (!f.spots[i].top) drawSpot(i, false); });') && has('order.forEach(function (i) { if (f.spots[i].top) drawSpot(i, true); });') && has("(s.top ? 'T' : '')"));
}
{
  // a round spot over a white window on a white sheet cuts only its circle (a box would cut the white corners too)
  const box = { x: 50 / 300, y: 50 / 300, w: 200 / 300, h: 200 / 300 };
  const fr = frame(300, 300, [255, 255, 255]), fb = frame(300, 300, [255, 255, 255]);
  frameApi.punchOneSpotOnCanvas(ctxFor(fr), 300, 300, { ...box, round: true }, null);
  frameApi.punchOneSpotOnCanvas(ctxFor(fb), 300, 300, { ...box }, null);
  check('round spot: the white circle is cut, its box corners stay', alphaAt(fr, 150, 150) === 0 && alphaAt(fr, 60, 60) === 255 && alphaAt(fr, 240, 240) === 255, 'alpha centre/corners ' + [alphaAt(fr, 150, 150), alphaAt(fr, 60, 60), alphaAt(fr, 240, 240)].join(','));
  check('box spot: the whole white box is cut (unchanged)', alphaAt(fb, 150, 150) === 0 && alphaAt(fb, 60, 60) === 0, 'alpha ' + [alphaAt(fb, 150, 150), alphaAt(fb, 60, 60)].join(','));
  // a window colour: a round spot cuts that colour inside its circle only
  const g = [115, 212, 77], fg = frame(300, 300, [39, 47, 66]);
  fill(fg, 40, 40, 220, 220, g);
  frameApi.punchOneSpotOnCanvas(ctxFor(fg), 300, 300, { ...box, round: true, k: { c: g, t: 26 } }, null);
  check('round spot: its own window colour is cut inside the circle only', alphaAt(fg, 150, 150) === 0 && alphaAt(fg, 60, 60) === 255, 'alpha ' + [alphaAt(fg, 150, 150), alphaAt(fg, 60, 60)].join(','));
}
{
  // the editor wiring (a page test, not a browser run): + Add circle, Box / Circle chips, circle outline, square-locked resize, circle clip
  const page = src.join('\n');
  const has = (s) => page.includes(s);
  check('editor: + Add circle button, Box / Circle chips, circle outline, square resize and circle clip are in the page',
    has('id="spotAddCircle"') && has('data-spot-shape="circle"') && has("getElementById('spotAddCircle')") && has('ctx.ellipse(0, 0, w / 2, h / 2') && has('if (s.round) { var dRound') && has('c2.ellipse(0, 0, drawW / 2 + e, drawH / 2 + e'));
}

for (const a of process.argv.slice(2)) {
  const m = a.match(/^(.*):([0-9]+):([0-9]+)$/), file = m[1], w = m[2], h = m[3];
  const img = { width: +w, height: +h, data: new Uint8ClampedArray(fs.readFileSync(file)) };
  const r = api.detectSpotsAuto(img);
  console.log(path.basename(file), r.key ? 'key ' + JSON.stringify(r.key) : 'white', fmt(r.spots), 'radii', JSON.stringify(api.measureCornerRadii(img, r.spots, r.key)));
}

if (fails) { console.error('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nOK');
