// Photographer Desk develop engine (protected/src/camera/develop-engine.js).
// 1. Old presets look exactly as before: the shared tone curve equals the Desk's original curve for the old sliders.
// 2. The new Lightroom-style sliders (Whites, Blacks, Temp, Tint, Vibrance) do what their names say, and do nothing at 0.
// 3. The GPU shader carries the same constants as the JS maths.
// 4. No-lag wiring: the GPU is only opened by the Desk editor and given back on close; presets sync keeps the new keys.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const eng = readFileSync(new URL('protected/src/camera/develop-engine.js', root), 'utf8');
const src = readFileSync(new URL('protected/src/booth.src.html', root), 'utf8');
const ctx = { Math, Float32Array, performance: { now: () => 0 } };
vm.runInNewContext(eng + '\nthis.pbDevRef = pbDevRef; this.pbDevelop = pbDevelop;', ctx);
const R = ctx.pbDevRef;
let fail = 0;
const bad = (m) => { console.error('FAIL: ' + m); fail++; };

// The Desk's tone curve before this change (copied from booth.src.html at origin/main fd0873b5). One fix kept here too:
// Math.pow(1 - t, 2.2) went NaN when exposure left t a hair above 1 (pure white turned black at e.g. Exposure -60 +
// Shadows -40); the new curve clamps 1 - t at 0, which changes nothing else.
function oldLut(b, sh, hi, c) {
  const lut = new Float32Array(256);
  const hasExp = !!b, g = hasExp ? Math.pow(2, (b / 32) * 1.15) : 1;
  const sAmt = (sh || 0) / 100, hAmt = (hi || 0) / 100, cf = 1 + (c || 0) / 100;
  for (let i = 0; i < 256; i++) {
    let t = i / 255;
    if (hasExp) t = (t * g) / (1 + t * (g - 1));
    if (sAmt) t += sAmt * 0.48 * Math.pow(Math.max(0, 1 - t), 2.2) * (1 - Math.exp(-t * 14));
    if (hAmt) t += hAmt * 0.30 * (t * t) * (1 - t * 0.15);
    if (t < 0) t = 0; else if (t > 1) t = 1;
    if (cf !== 1) t = (t - 0.5) * cf + 0.5;
    lut[i] = t < 0 ? 0 : (t > 1 ? 255 : t * 255);
  }
  return lut;
}
function oldPixel(rgb, a) {
  const lut = (a.b || a.sh || a.hi || a.c) ? oldLut(a.b || 0, a.sh || 0, a.hi || 0, a.c || 0) : null;
  let [r, g, b] = lut ? rgb.map((v) => lut[v]) : rgb;
  const sf = 1 + (a.s || 0) / 100, wo = (a.w || 0) * 0.4;
  if (sf !== 1) { const y = 0.299 * r + 0.587 * g + 0.114 * b; r = y + (r - y) * sf; g = y + (g - y) * sf; b = y + (b - y) * sf; }
  if (wo) { r += wo; b -= wo; }
  return [r, g, b].map((v) => Math.max(0, Math.min(255, v)));
}

// 1. Old presets (and some extremes) match the old maths to within float noise.
const oldPresets = [
  { b: 18, c: 6, s: 6 }, { b: 22, c: 8 }, { w: 26, s: 10 }, { w: -26 }, { c: 16, s: 24 }, { c: 16, s: -100 },
  { b: 14, c: 6, sh: 38, hi: -26 }, { b: 20, c: 8, sh: 55, hi: -40 }, { b: 4, c: 4, sh: 42, hi: -65 },
  { b: -60, c: -50, sh: -40, hi: 40, s: 60, w: 50 }, { b: 60, c: 50, sh: 100, hi: -100, s: -100, w: -50 }
];
const samples = [];
for (let r = 0; r < 256; r += 17) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) samples.push([r, g, b]);
let worst = 0;
for (const a of oldPresets) {
  const P = R.prep(a);
  for (const px of samples) {
    const o = oldPixel(px, a), n = R.pixel(px[0], px[1], px[2], P, [0, 0, 0]);
    for (let i = 0; i < 3; i++) worst = Math.max(worst, Math.abs(o[i] - n[i]));
  }
}
if (worst > 1e-3) bad('old presets changed (worst difference ' + worst.toFixed(4) + ' of 255)');

// 2. New sliders.
const id = R.prep({});
for (const px of samples) { const n = R.pixel(px[0], px[1], px[2], id); if (n.some((v, i) => Math.abs(v - px[i]) > 1e-6)) { bad('no sliders should leave ' + px + ' alone'); break; } }
const T = (a, v) => R.tone(v, R.prep(a));
if (!(T({ wh: 60 }, 0.85) - 0.85 > 4 * (T({ wh: 60 }, 0.15) - 0.15))) bad('Whites + should lift the bright end far more than the dark end');
if (!(T({ wh: -60 }, 0.9) < 0.9)) bad('Whites - should pull the bright end down');
if (!(0.12 - T({ bk: -60 }, 0.12) > 4 * (0.85 - T({ bk: -60 }, 0.85)))) bad('Blacks - should deepen the dark end far more than the bright end');
if (!(T({ bk: 60 }, 0.05) > 0.05)) bad('Blacks + should lift the dark end');
const grey = [128, 128, 128];
const warm = R.pixel(...grey, R.prep({ tmp: 60 })), cool = R.pixel(...grey, R.prep({ tmp: -60 }));
if (!(warm[0] > warm[2] + 15 && cool[2] > cool[0] + 15)) bad('Temp should turn grey yellow (+) and blue (-): ' + warm + ' / ' + cool);
const Y = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
if (Math.abs(Y(warm) - 128) > 6) bad('Temp should keep the brightness of grey (got ' + Y(warm).toFixed(1) + ')');
const mag = R.pixel(...grey, R.prep({ tnt: 60 })), grn = R.pixel(...grey, R.prep({ tnt: -60 }));
if (!(mag[1] < mag[0] - 10 && grn[1] > grn[0] + 10)) bad('Tint should go magenta (+) and green (-): ' + mag + ' / ' + grn);
const satOf = (p) => (Math.max(...p) - Math.min(...p)) / Math.max(...p);
const dull = [150, 130, 120], vivid = [230, 40, 30], Pv = R.prep({ vib: 60 });
const gainDull = satOf(R.pixel(...dull, Pv)) - satOf(dull), gainVivid = satOf(R.pixel(...vivid, Pv)) - satOf(vivid);
if (!(gainDull > 0.03 && gainDull > gainVivid * 3)) bad('Vibrance should lift dull colours far more than strong ones (' + gainDull.toFixed(3) + ' vs ' + gainVivid.toFixed(3) + ')');
if (!(satOf(R.pixel(...dull, R.prep({ vib: -100 }))) < 0.01)) bad('Vibrance -100 should take the colour out');
if (R.active({}) || R.active({ n: 50, cn: 20, skb: 30 }) || !R.active({ vib: 5 }) || !R.active({ sp: 10 })) bad('pbDevRef.active() picks the wrong keys');

// 3. Shader constants mirror the JS maths.
for (const s of ['(t*u_g)/(1.0+t*(u_g-1.0))', 'u_sh*0.48*pow(max(0.0,1.0-t),2.2)*(1.0-exp(-t*14.0))', 'u_hi*0.30*(t*t)*(1.0-t*0.15)', 'u_wh*0.30*t*t*t',
  'u_bk*0.20*pow(max(0.0,1.0-t),3.0)', '(t-0.5)*u_cf+0.5', 'vec3(2.2)', 'vec3(0.299,0.587,0.114)', 'vec3(77.0,150.0,29.0)/256.0', 'abs(df)>3.5', 'clamp(e*u_sp,-44.0,44.0)']) {
  if (!eng.includes(s)) bad('shader is missing ' + s);
}
for (const s of ['0.48 * Math.pow(Math.max(0, 1 - t), 2.2) * (1 - Math.exp(-t * 14))', '0.30 * (t * t) * (1 - t * 0.15)', 'P.wh * 0.30 * t * t * t', 'P.bk * 0.20 * Math.pow(Math.max(0, 1 - t), 3)', 'Math.pow(l > 1 ? 1 : l, 1 / 2.2)']) {
  if (!eng.includes(s)) bad('JS maths is missing ' + s);
}

// 4. Wiring and no-lag rules.
if (!/^[ \t]*\/\*@include camera\/develop-engine\.js\*\/$/m.test(src)) bad('booth.src.html does not include camera/develop-engine.js');
if (/^\s*(const|let) /m.test(eng)) bad('develop-engine.js must use var at top level');
const open = src.match(/async function deskEdOpen\([\s\S]*?\n      }\n/), close = src.match(/function deskEdClose\(\) \{[\s\S]*?\n      }\n/);
if (!open || !open[0].includes('pbDevelop.open()')) bad('deskEdOpen must open the GPU engine');
if (!close || !close[0].includes('pbDevelop.close()')) bad('deskEdClose must give the GPU back');
if ((src.match(/pbDevelop\.open\(\)/g) || []).length !== 1) bad('only the Desk editor may open the GPU engine');
if (!ctx.pbDevelop.ready || ctx.pbDevelop.ready()) bad('GPU engine must be off until the editor opens it');
if (!/if \(pt && pbDevelop\.ready\(\)\)/.test(src)) bad('deskApplyGlobal must only use the GPU while the editor has it open');
if (!/function deskEdPaint\(\) \{[\s\S]{0,200}deskEdGuestBusy\(\)/.test(src)) bad('editor repaint must slow down while a guest is being photographed');
for (const k of ['wh', 'bk', 'tmp', 'tnt', 'vib']) {
  if (!new RegExp("\\['" + k + "', '").test(src)) bad('no Desk slider for ' + k);
  if (k.length > 4 || !/^[a-z]+$/.test(k)) bad(k + ' must be <= 4 lowercase letters');
}
const pm = await import(new URL('netlify/lib/profiles-merge.mjs', root));
const kept = pm.cleanEditAdj({ wh: 30, bk: -20, tmp: 15, tnt: -5, vib: 40, b: 10 });
for (const k of ['wh', 'bk', 'tmp', 'tnt', 'vib']) if (!kept[k]) bad('My presets sync drops ' + k);

// 5. Effects and Colour mixer (phase 2).
const out3 = () => [0, 0, 0];
const flatMap = (v) => ({ w: 1, h: 1, data: new Uint8Array([v]) });
const dv = (rgb, a, map, u = 0.5, v = 0.5) => R.dev(rgb[0], rgb[1], rgb[2], R.prep(a), u, v, map, out3());
// with no Effects / mixer / vignette slider, dev() equals pixel() (the old maths) everywhere
for (const a of oldPresets.concat([{ wh: 40, bk: -30, tmp: 20, tnt: -10, vib: 30 }])) {
  const P = R.prep(a);
  for (const px of samples) { const x = R.dev(px[0], px[1], px[2], P, 0.3, 0.7, null, out3()), y = R.pixel(px[0], px[1], px[2], P); if (x.some((q, i) => Math.abs(q - y[i]) > 0.05)) { bad('dev() and pixel() disagree for ' + JSON.stringify(a)); break; } }
}
const bright = [170, 170, 170], m120 = flatMap(120);
if (!(dv(bright, { cla: 60 }, m120)[0] > dv(bright, {}, m120)[0] + 3)) bad('Clarity + should lift a pixel brighter than its surroundings');
if (!(dv(bright, { cla: -60 }, m120)[0] < 168)) bad('Clarity - should soften (pull towards the surroundings)');
if (Math.abs(dv(bright, { cla: 60 }, flatMap(170))[0] - dv(bright, {}, flatMap(170))[0]) > 0.6) bad('Clarity must do nothing on a flat area');
// Texture (medium-scale detail, edge-safe): lifts small detail cleanly, softens when negative, silent on flat areas, restrained on hard edges.
const m150 = { w: 1, h: 1, data: new Uint8Array([150]), dark: new Uint8Array([150]), tex: new Uint8Array([150]) };
const texPos = dv(bright, { tex: 60 }, m150)[0] - dv(bright, {}, m150)[0];
const texNeg = dv(bright, { tex: -60 }, m150)[0] - dv(bright, {}, m150)[0];
if (!(texPos > 3 && texNeg < -3)) bad('Texture +/- should boost and soften detail (' + texPos.toFixed(1) + ' / ' + texNeg.toFixed(1) + ')');
if (Math.abs(dv(bright, { tex: 60 }, flatMap(170))[0] - dv(bright, {}, flatMap(170))[0]) > 0.6) bad('Texture must do nothing on a flat area');
const hardEdgeRatio = (dv(bright, { tex: 60 }, flatMap(40))[0] - 170) / (170 - 40);
const fineDetailRatio = texPos / (170 - 150);
if (!(fineDetailRatio > hardEdgeRatio * 2)) bad('Texture should attenuate hard edges relative to fine detail');
// Dark-Channel Dehaze: cuts milky haze using dark channel (G) without dark halos when dark channel is clean beside bright walls.
if (!(dv([150, 150, 160], { dhz: 60 }, flatMap(200))[0] < 140)) bad('Dehaze + should cut the haze (darker, clearer)');
const cleanDarkBesideWall = { w: 1, h: 1, data: new Uint8Array([220]), dark: new Uint8Array([12]), tex: new Uint8Array([150]) };
if (!(dv([150, 130, 120], { dhz: 60 }, cleanDarkBesideWall)[0] > 140)) bad('Dark-channel Dehaze should not crush clean dark subjects beside bright walls');
if (!(dv([40, 40, 40], { dhz: -60 }, flatMap(60))[0] > 60)) bad('Dehaze - should add a mist');
const corner = dv(grey, { vig: -80 }, null, 0.02, 0.02)[0], centre = dv(grey, { vig: -80 }, null, 0.5, 0.5)[0];
if (!(corner < 100 && Math.abs(centre - 128) < 0.5)) bad('Vignette - should darken corners only (' + corner.toFixed(1) + ' / ' + centre.toFixed(1) + ')');
if (!(dv(grey, { vig: 80 }, null, 0.02, 0.98)[0] > 150)) bad('Vignette + should lighten corners');
const blue = [40, 70, 210], red = [210, 40, 40], orange = [230, 140, 40];
if (!(satOf(dv([40, 40, 210], { mbs: -100 })) < 0.05)) bad('Blue saturation -100 should make pure blue grey');
if (!(satOf(dv(blue, { mbs: -100 })) < satOf(blue) * 0.35)) bad('Blue saturation -100 should take most colour out of a sky blue');
if (Math.abs(satOf(dv(red, { mbs: -100 })) - satOf(red)) > 0.02) bad('Blue saturation must leave red alone');
const oh = dv(orange, { moh: 100 }), ob = dv(blue, { moh: 100 });
if (!(oh[1] > orange[1] + 15)) bad('Orange hue + should push orange towards yellow');
if (ob.some((q, i) => Math.abs(q - blue[i]) > 1)) bad('Orange hue must leave blue alone');
if (dv(grey, { mrh: 80, mrs: 80, mrl: 80 }).some((q) => Math.abs(q - 128) > 0.5)) bad('Colour mixer must leave greys alone');
if (!(dv(blue, { mbl: 80 })[2] > dv(blue, {})[2] + 5)) bad('Blue luminance + should brighten blue');
const gd = new Uint8ClampedArray(64 * 64 * 4).fill(128), gd2 = new Uint8ClampedArray(gd);
R.grainData(gd, 64, 64, R.prep({ grn: 60 })); R.grainData(gd2, 64, 64, R.prep({ grn: 60 }));
let gsum = 0, gvar = 0; for (let i = 0; i < gd.length; i += 4) { gsum += gd[i] - 128; gvar += (gd[i] - 128) ** 2; }
if (!(gvar / 4096 > 4 && Math.abs(gsum / 4096) < 1.5)) bad('Grain should add even noise around the original (' + (gvar / 4096).toFixed(1) + ', ' + (gsum / 4096).toFixed(2) + ')');
if (gd.some((v, i) => v !== gd2[i])) bad('Grain must give the same pattern every time (preview = print)');
if (!R.active({ cla: 5 }) || !R.active({ tex: 5 }) || !R.active({ mgs: -5 }) || !R.active({ grn: 5 }) || R.simple(R.prep({ vig: 10 })) || !R.simple(R.prep({ b: 10, wh: 5, grn: 10 }))) bad('active()/simple() pick the wrong keys');
for (const s of ['u_tex*0.95*df0/(1.0+abs(df0)*7.0)*min(1.0,4.0*Lt0*(1.0-Lt0))', 'u_cla*0.8*(Lin-B)*min(1.0,4.0*Lt*(1.0-Lt))', 'float k=min(0.75,u_dhz*0.55*D);c=max(vec3(0.0),(c-k)/(1.0-k))', '0.35*u_dhz*(1.0-min(1.0,st0*0.85))', 'vec3(0.72+0.25*B)', '(-u_dhz*0.35)', 'smoothstep(0.30,1.0,length(dd)/1.41421356)', 'u_vig*0.75*m',
  'e=e-360.0*floor((e+180.0)/360.0)', 'min(1.0,s*4.0)', 'h+=dh*30.0*sw', 'l+dl*0.3*sw*min(1.0,4.0*l*(1.0-l))', 'u_grn*0.18*(0.35+2.6*L*(1.0-L))', 'fract(vec3(p.x,p.y,p.x)*0.1031)', 'p3+=dot(p3,p3.yzx+33.33)', 'applySkin: applySkin', 'float kL=mk*u_ks*0.66*keep,kC=mk*u_ks*0.90*keep']) {
  if (!eng.includes(s)) bad('shader is missing ' + s);
}
for (const s of ['P.tex * 0.95 * df0 * ef0 * mid0', 'P.cla * 0.8 * (Lin - B) * mid', 'Math.min(0.75, P.dhz * 0.55 * D)', '1 + 0.35 * P.dhz * (1 - Math.min(1, st0 * 0.85))', '0.72 + 0.25 * B', '-P.dhz * 0.35', 'smooth(0.30, 1.0,', 'P.vig * 0.75 * m', 'e = e - 360 * Math.floor((e + 180) / 360)', 'Math.min(1, s * 4)', 'h += dh * 30 * sw', 'l + dl * 0.3 * sw * Math.min(1, 4 * l * (1 - l))', 'P.grn * 0.18 * 255', '(0.35 + 2.6 * L * (1 - L))']) {
  if (!eng.includes(s)) bad('JS maths is missing ' + s);
}
const kept2 = pm.cleanEditAdj({ tex: 25, cla: 20, dhz: -10, vig: -30, grn: 15, mrh: 5, mbs: -40, mml: 12, ske: 40, sksh: 30, skm: 1 });
for (const k of ['tex', 'cla', 'dhz', 'vig', 'grn', 'mrh', 'mbs', 'mml', 'ske', 'sksh', 'skm']) if (!kept2[k]) bad('My presets sync drops ' + k);
for (const k of ['tex', 'cla', 'dhz', 'vig', 'grn', 'ske', 'sksh']) if (!new RegExp("\\['" + k + "', '").test(src)) bad('no Desk slider for ' + k);
// 6. Lightroom-style tools (phase 2) and speed (phase 3).
for (const id of ['deskEdHist', 'deskEdAutoBtn', 'deskEdSplitBtn', 'deskEdSplitPos', 'deskEdUndo', 'deskEdRedo', 'deskEdCopy', 'deskEdPaste', 'deskEdAmtRow', 'deskEdAmt']) if (!src.includes('id="' + id + '"')) bad('Edit photo is missing #' + id);
// Friendlier layout: photo with its toolbar on the left; Looks / Adjust / Retouch tabs; look cards; slider reset arrows.
for (const id of ['deskEdTab_looks', 'deskEdTab_adjust', 'deskEdTab_retouch', 'deskEdHold', 'deskEdCropRow', 'deskEdSkin', 'deskEdMasks', 'deskEdAdvToggle']) if (!src.includes('id="' + id + '"')) bad('Edit photo is missing #' + id);
for (const s of ['function deskEdTab(', 'function deskEdLookThumbs(', 'function deskEdTrackFill(', 'function deskEdTrackColours(', 'class="de-rst"', "deskEdLookThumbs(); } catch"]) if (!src.includes(s)) bad('Edit photo UI is missing ' + s);
if (src.indexOf('id="deskEdAutoBtn"') > src.indexOf('id="deskEdCanvas"')) bad('Auto fix should sit in the toolbar above the photo');
// Phones (Snapseed style) and a quicker Desk flow.
for (const id of ['deskEdToolBar', 'deskEdMore', 'deskEdMoreMenu', 'deskEdResetTop', 'deskEdCancelTop']) if (!src.includes('id="' + id + '"')) bad('Edit photo (phone) is missing #' + id);
for (const t of ['looks', 'light', 'color', 'fx', 'detail', 'skin', 'masks', 'crop']) if (!src.includes('data-tool="' + t + '"')) bad('phone tool bar is missing ' + t);
for (const s of ['function deskEdTool(', 'function deskEdMoreOpen(', "className = 'desk-tile-edit'", "e.target.closest('.desk-tile-edit')", '.desktop-studio-controls'.slice(0, 0) + '.desk-studio-preview {\n        flex: none;']) if (!src.includes(s)) bad('Desk / phone editor is missing ' + s);
if (!/deskEdCv\.style\.cursor \|\| deskEd\.split\) return;/.test(src)) bad('hold-to-compare on the photo must not fire while a mask tool draws');
if ((src.match(/addEventListener\('click', function \(\) \{ deskEdUsePreset\(/g) || []).length !== 3) bad('built-in, dark-venue and My presets must all go through deskEdUsePreset (Amount slider)');
if (!/var DESK_PANELS = \[[\s\S]{0,900}id: 'light'[\s\S]{0,300}id: 'color'[\s\S]{0,300}id: 'fx'[\s\S]{0,300}id: 'detail'/.test(src)) bad('Light / Colour / Effects / Detail panels missing');
if (!/deskEdOv\.hidden = false;[^\n]*\n\s*deskEdHistReset\(\)/.test(src)) bad('opening a photo must start a fresh undo history');
if (!/function deskEdSchedule\(\) \{[^\n]*deskEdHistSoon\(\)/.test(src)) bad('every change must reach the undo history');
if (!/if \(deskEd\.dragging && adjC && \(!adjC\.mk \|\| !deskEd\.mShow\) && !deskEd\.mDrag && \(deskEd\.fullMs \|\| 0\) > 28/.test(src)) bad('drag preview must kick in for slow repaints (masks too, unless their red overlay shows)');
// Slow laptops (Surface Pro 5): hover rings reuse the last frame; histogram waits for release; masks keep their area while sliders move.
if (!/function deskEdHoverPaint\(/.test(src) || !/healHover = deskEdPt\(e\); deskEdHoverPaint\(\)/.test(readFileSync(new URL('protected/src/ui/desk-masks-ui.js', root), 'utf8'))) bad('heal / brush hover must not repaint the whole photo');
if (!/if \(!deskEd\.dragging\) \{ try \{ deskEdHistDraw\(\)/.test(src)) bad('histogram must wait for the end of a slider drag');
if (!/deskApplyMasks\(cv, adjC\.mk, deskEd\.mSrc, deskEd\.mCache/.test(src)) bad('editor must keep each mask area between slider moves');
if (!/deskMaskSrc\(c\);[\s\S]{0,160}if \(adj\.hl\) deskHealSpots/.test(src)) bad('masks and AI skin must be found before healing (one AI run per photo)');
if (!/function deskEdDragEnd\(\) \{[\s\S]{0,160}deskEd\.dragging = false; deskEdSchedule\(\);[\s\S]{0,1200}window\.addEventListener\(ev, deskEdDragEnd\)/.test(src)) bad('releasing a slider must repaint at full size');
if (!/function deskEdMapCached\(ctx, adj\)/.test(src) || !/deskApplyGlobal\(cv, rest, map/.test(src)) bad('texture / clarity / dehaze map must be cached per photo');
if (!/mod && k === 'z'\) deskEdHistGo/.test(src) || !src.includes("e.key === '\\\\'")) bad('Ctrl+Z / \\ shortcuts missing');
if (src.indexOf('/*@include camera/develop-engine.js*/') > src.indexOf('var DESK_MIX_KEYS')) bad('develop-engine.js must be included before DESK_MIX_KEYS uses pbDevRef');
// devData (the CPU whole-photo loop) gives what dev() gives per pixel.
{
  const W = 23, H = 17, data = new Uint8ClampedArray(W * H * 4); let sd = 11;
  for (let i = 0; i < data.length; i++) { sd = (sd * 1103515245 + 12345) & 0x7fffffff; data[i] = sd % 256; }
  const map = { w: 5, h: 4, data: new Uint8Array(20).map((_, i) => 40 + i * 9), dark: new Uint8Array(20).map((_, i) => 20 + i * 7), tex: new Uint8Array(20).map((_, i) => 50 + i * 6) };
  for (const a of [{ b: 10, tmp: 30, tnt: -20, tex: 45, cla: 50, dhz: 30, vig: -40, moh: 30, mbs: -60, mgl: 20, vib: 30, s: 10, w: 12 }, { tex: -45, dhz: -50, vig: 60, sh: 40, wh: -30 }, { _skLift: 1, sh: 100, bk: 30, tmp: 20 }]) {
    const P = R.prep(a), d2 = new Uint8ClampedArray(data);
    R.devData(d2, W, H, P, map);
    let worstD = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, o = R.dev(data[i], data[i + 1], data[i + 2], P, (x + 0.5) / W, (y + 0.5) / H, map, [0, 0, 0]);
      for (let k = 0; k < 3; k++) worstD = Math.max(worstD, Math.abs(Math.round(o[k]) - d2[i + k]));
    }
    if (worstD > 1) bad('devData differs from dev() by ' + worstD + ' for ' + JSON.stringify(a));
  }
  // Skin-mask luminance-preserving shadow & exposure lift keeps skin warm instead of chalky grey, and shader mirrors it.
  const darkSkin = [133, 97, 73];
  const chalky = R.dev(...darkSkin, R.prep({ sh: 100 }), 0.5, 0.5, null, [0, 0, 0]);
  const warmLift = R.dev(...darkSkin, R.prep({ _skLift: 1, sh: 100 }), 0.5, 0.5, null, [0, 0, 0]);
  if (!(satOf(warmLift) > satOf(chalky) + 0.15 && (warmLift[0] - warmLift[2]) > (chalky[0] - chalky[2]) + 30)) {
    bad('skin shadow lift did not preserve warm skin chroma: ' + chalky.map(Math.round) + ' vs ' + warmLift.map(Math.round));
  }
  const chalkyExp = R.dev(...darkSkin, R.prep({ b: 25 }), 0.5, 0.5, null, [0, 0, 0]);
  const warmExp = R.dev(...darkSkin, R.prep({ _skLift: 1, b: 25 }), 0.5, 0.5, null, [0, 0, 0]);
  if (!(satOf(warmExp) > satOf(chalkyExp) + 0.05)) {
    bad('skin exposure lift did not preserve warm skin chroma: ' + chalkyExp.map(Math.round) + ' vs ' + warmExp.map(Math.round));
  }
  if (!eng.includes('u_skLift>0.5') || !eng.includes('gl.uniform1f(L.u_skLift')) bad('GPU shader missing u_skLift uniform');
  if (!src.includes('Texture (smooth \\u2194 crisp)') || !src.includes('Clarity (soft \\u2194 punchy)') || !src.includes('Dehaze (misty \\u2194 clear)')) {
    bad('Texture / Clarity / Dehaze slider direction labels must match negative=left, positive=right');
  }
}
if (fail) process.exit(1);
console.log('OK: develop engine keeps old presets identical (worst ' + worst.toExponential(1) + '/255); Light, Colour, mixer and Effects sliders behave; shader mirrors JS; GPU only while the Desk editor is open; panels, history, Auto, copy/paste, preset amount and drag preview wired.');
