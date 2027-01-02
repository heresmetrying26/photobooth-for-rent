// Lightroom presets (.dng / .xmp) as booth filters: protected/src/camera/lr-preset.js
//   node scripts/test-lr-preset.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { File } from 'node:buffer';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { cleanEditAdj } from '../netlify/lib/profiles-merge.mjs';
const require = createRequire(import.meta.url);
const lr = require('../protected/src/camera/lr-preset.js');
const lut = require('../protected/src/camera/lut-engine.js');

let passed = 0;
const ok = (m) => { console.log('PASS:', m); passed++; };
const near = (a, b, tol, m) => assert(Math.abs(a - b) <= tol, `${m}: ${a} is not within ${tol} of ${b}`);

const packet = (attrs, kids = '') => `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" ${attrs}>${kids}</rdf:Description>
</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
const seq = (name, items) => `<crs:${name}><rdf:Seq>${items.map((i) => `<rdf:li>${i}</rdf:li>`).join('')}</rdf:Seq></crs:${name}>`;
// A DNG as Lightroom writes it: TIFF header, first IFD with the XMP in tag 700 (le = Intel byte order, be = Motorola).
function dng(xmp, { le = true, ifdAt = 8, pad = 0, tag = 700 } = {}) {
  const x = Buffer.from(xmp, 'utf8'), dir = Buffer.alloc(2 + 3 * 12 + 4), h = Buffer.alloc(ifdAt);
  const w16 = (b, v, o) => (le ? b.writeUInt16LE(v, o) : b.writeUInt16BE(v, o)), w32 = (b, v, o) => (le ? b.writeUInt32LE(v, o) : b.writeUInt32BE(v, o));
  h.write(le ? 'II' : 'MM', 0, 'latin1'); w16(h, 42, 2); w32(h, ifdAt, 4);
  const at = ifdAt + dir.length + pad;
  w16(dir, 3, 0);
  [[254, 4, 1, 0], [tag, 1, x.length, at], [50706, 1, 4, 0x01040000]].forEach(([t, ty, n, v], i) => { const o = 2 + i * 12; w16(dir, t, o); w16(dir, ty, o + 2); w32(dir, n, o + 4); w32(dir, v, o + 8); });
  return Buffer.concat([h, dir, Buffer.alloc(pad, 7), x]);
}
const file = (data, name) => new File([data], name);
const at = (l, r, g, b) => {                                   // colour 0..255 through the LUT as the booth applies it
  const p = lut.lutPackRgba(l), u = lut.lutUnpackRgba(p.rgba, p.width, p.height), o = [0, 0, 0];
  return lut.lutSampleCpu(u.bytes, u.size, r, g, b, 1, o).slice();
};
const build = (attrs, kids) => lr.lrBuildLut(lr.lrParseXmp(packet(attrs, kids)).settings);
const code = async (p) => { try { await p; } catch (e) { return e.code; } return 'no error'; };

// 1. The settings are found in a DNG, whatever its byte order or layout
{
  const x = packet('crs:Exposure2012="+0.50" crs:Saturation="-20"');
  for (const [name, o] of [['Intel', {}], ['Motorola', { le: false }], ['IFD at the end, big picture before it', { ifdAt: 5_000_002, pad: 3_000_000 }], ['packet only in another tag', { tag: 701, pad: 4_194_280 }]]) {
    const p = await lr.lrReadPreset(file(dng(x, o), 'Look.dng'));
    assert.equal(p.settings.ev, 0.5, name); assert.equal(p.settings.Saturation, -20, name); assert.equal(p.lut.size, 33);
  }
  const p = await lr.lrReadPreset(file(x, 'content-1234'));
  assert.equal(p.settings.ev, 0.5);
  ok('settings found in DNG (both byte orders, far IFD, other tag) and in .xmp without a file ending');
}

// 2. Only the photo's own settings count, not those of masks or of the profile; both ways of writing XMP
{
  const kids = `<crs:Contrast2012>+25</crs:Contrast2012>
    <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Café &amp; Co</rdf:li></rdf:Alt></crs:Name>
    ${seq('ToneCurvePV2012', ['0, 20', '128, 128', '255, 240'])}
    <crs:Look><rdf:Description crs:Name="Adobe Color"><crs:Parameters><rdf:Description crs:Exposure2012="3" crs:Vibrance="99">${seq('ToneCurvePV2012', ['0, 200', '255, 0'])}</rdf:Description></crs:Parameters></rdf:Description></crs:Look>
    <crs:MaskGroupBasedCorrections><rdf:Seq><rdf:li><rdf:Description crs:What="Correction" crs:Saturation="88"/></rdf:li></rdf:Seq></crs:MaskGroupBasedCorrections>`;
  const p = lr.lrParseXmp(packet('crs:Temperature="5200" crs:WhiteBalance="Custom" crs:GrainAmount="20" crs:Clarity2012="+10"', kids));
  assert.equal(p.name, 'Café & Co');
  assert.equal(p.settings.Contrast2012, 25); assert.equal(p.settings.ev, 0); assert.equal(p.settings.Vibrance, undefined); assert.equal(p.settings.Saturation, undefined);
  assert.deepEqual(p.settings.curve, [[0, 20], [128, 128], [255, 240]]);
  assert.deepEqual(p.leftOut, ['white balance', 'clarity', 'grain', 'masks']);
  assert.deepEqual(lr.lrParseXmp(packet('crs:Exposure2012="1"', `<crs:Look><rdf:Description crs:Name="Vintage 03"/></crs:Look>`)).leftOut, ['the "Vintage 03" profile']);
  ok('mask and profile settings are not mixed up with the preset; left-out parts are named');
}

// 3. Each slider does what it says
{
  const grey = (l, v) => at(l, v, v, v)[0];
  const none = lr.lrBuildLut({});
  assert(lr.lrLutChange(none) < 1e-6, 'no settings = no change');
  const up = build('crs:Exposure2012="+1.00"');
  near(grey(up, 118), 161, 5, '+1 stop on mid grey'); near(grey(up, 255), 255, 1, 'white stays white'); near(grey(up, 0), 0, 1, 'black stays black');
  near(grey(build('crs:Exposure2012="-1.00"'), 118), 84, 4, '-1 stop on mid grey');
  const c = build('crs:Contrast2012="+50"'); assert(grey(c, 64) < 62 && grey(c, 190) > 192); near(grey(c, 128), 128, 2, 'contrast keeps mid grey');
  const sh = build('crs:Shadows2012="+60"'); assert(grey(sh, 50) > 62); near(grey(sh, 230), 230, 2, 'shadows leave highlights');
  const hi = build('crs:Highlights2012="-60"'); assert(grey(hi, 200) < 192); near(grey(hi, 25), 25, 2, 'highlights leave shadows');
  const warm = at(build('crs:IncrementalTemperature="+40"'), 128, 128, 128); assert(warm[0] > warm[1] && warm[1] > warm[2], 'temperature + is warmer');
  const teal = at(build('crs:HueAdjustmentBlue="-60"'), 40, 80, 220); assert(teal[1] > 95, 'blue hue - goes to aqua');
  const gone = at(build('crs:SaturationAdjustmentGreen="-100"'), 60, 190, 60); assert(Math.max(...gone) - Math.min(...gone) < 4, 'green saturation -100 is grey');
  const red = at(build('crs:SaturationAdjustmentGreen="-100"'), 200, 60, 60); near(red[0], 200, 2, 'red untouched'); near(red[1], 60, 2, 'red untouched');
  const lift = build('', seq('ToneCurvePV2012', ['0, 30', '128, 140', '255, 255'])); near(grey(lift, 0), 30, 1, 'curve start'); near(grey(lift, 128), 140, 2, 'curve middle');
  const blueCurve = at(build('', seq('ToneCurvePV2012Blue', ['0, 40', '255, 220'])), 0, 0, 0); near(blueCurve[2], 40, 1, 'blue curve'); near(blueCurve[0], 0, 1, 'blue curve only');
  const st = build('crs:SplitToningShadowHue="200" crs:SplitToningShadowSaturation="40" crs:SplitToningHighlightHue="40" crs:SplitToningHighlightSaturation="40"');
  const d = at(st, 60, 60, 60), l = at(st, 200, 200, 200); assert(d[2] > d[0] + 4, 'cool shadows'); assert(l[0] > l[2] + 4, 'warm highlights');
  ok('exposure, contrast, shadows, highlights, temperature, colour mixer, curves and colour grading move the right colours');
}

// 4. Greys stay grey where they must, black and white is pure, light never turns back
{
  const cal = build('crs:BlueSaturation="+80" crs:BlueHue="-60" crs:RedHue="+30" crs:GreenSaturation="-40" crs:Saturation="+30" crs:Vibrance="+40"');
  for (const v of [0, 40, 128, 210, 255]) { const o = at(cal, v, v, v); assert(Math.max(...o) - Math.min(...o) <= 1.01, 'grey stays grey: ' + o); near(o[1], v, 2, 'grey keeps its light'); }
  const bw = build('crs:ConvertToGrayscale="True" crs:GrayMixerRed="+40" crs:GrayMixerBlue="-60"');
  for (let i = 0; i < bw.data.length; i += 3) assert(bw.data[i] === bw.data[i + 1] && bw.data[i] === bw.data[i + 2]);
  assert(at(bw, 220, 60, 60)[0] > at(build('crs:ConvertToGrayscale="True"'), 220, 60, 60)[0], 'B&W mixer red +');
  const all = build('crs:Exposure2012="+2" crs:Contrast2012="-100" crs:Highlights2012="-100" crs:Shadows2012="+100" crs:Whites2012="-100" crs:Blacks2012="+100" crs:Dehaze="+60" crs:ParametricDarks="-80" crs:ParametricLights="+80"');
  // Half a level: a LUT stored in 8 bits rounds between its points.
  let last = -1; for (let v = 0; v < 256; v++) { const g = at(all, v, v, v)[0]; assert(g >= last - 0.5, 'light turns back at ' + v); last = g; }
  for (const x of all.data) assert(x >= 0 && x <= 1);
  ok('greys, black and white and extreme sliders behave');
}

// 5. Files that are not a usable preset say why
{
  const none = packet('xmp:Rating="3"');
  assert.equal(await code(lr.lrReadPreset(file(dng(none), 'a.dng'))), 'no-edits');
  assert.equal(await code(lr.lrReadPreset(file(dng('', { tag: 701 }), 'a.dng'))), 'no-edits');
  assert.equal(await code(lr.lrReadPreset(file(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5000, 9)]), 'a.dng'))), 'photo');
  assert.equal(await code(lr.lrReadPreset(file(Buffer.from('PK\x03\x04\0\0\0\0zip'), 'a.dng'))), 'unreadable');
  assert.equal(await code(lr.lrReadPreset(file('<html>404</html>', 'a.xmp'))), 'unreadable');
  assert.equal(await code(lr.lrReadPreset(file(packet('crs:PresetType="Look" crs:Saturation="5"'), 'a.xmp'))), 'profile');
  assert.equal(await code(lr.lrReadPreset(file(dng(packet('crs:Sharpness="40"')), 'a.dng'))), 'neutral');
  assert.match(lr.lrErrorText({ code: 'neutral', leftOut: ['grain'] }), /only changes grain/);
  assert.equal(await lr.lrSniff(file('TITLE "x"\nLUT_3D_SIZE 2\n', 'x')), 'cube');
  ok('photos, zip files, profiles and presets without colour are turned away with a reason');
}
// 6. The same look as Photographer Desk sliders (My presets, also on the roving phones)
{
  const eng = readFileSync(new URL('../protected/src/camera/develop-engine.js', import.meta.url), 'utf8');
  const ctx = { Math, Float32Array, performance: { now: () => 0 } };
  vm.runInNewContext(eng + '\nthis.R = pbDevRef;', ctx);
  const R = ctx.R, desk = (attrs, kids) => lr.lrToDesk(lr.lrParseXmp(packet(attrs, kids)).settings, R);
  const px = (adj, c) => R.dev(c[0], c[1], c[2], R.prep(adj), 0.5, 0.5, null, [0, 0, 0]);
  const attrs = 'crs:Exposure2012="+0.30" crs:Contrast2012="+20" crs:Highlights2012="-40" crs:Shadows2012="+30" crs:Vibrance="+15" crs:SaturationAdjustmentGreen="-50" crs:HueAdjustmentBlue="-20"';
  const curve = seq('ToneCurvePV2012', ['0, 18', '64, 60', '190, 200', '255, 246']);
  const d = desk(attrs, curve), l = build(attrs, curve);
  assert(d.error < 3 && !d.rough, 'sliders come close to the filter: ' + d.error);
  for (const c of [[200, 150, 125], [120, 120, 120], [60, 90, 160], [235, 230, 225]]) { const a = px(d.adj, c), b = at(l, ...c); a.forEach((v, i) => near(v, b[i], 9, 'Desk and filter agree on ' + c)); }
  assert.deepEqual(cleanEditAdj(d.adj), d.adj, 'the server keeps every slider as it is (names and limits)');
  for (const k of Object.keys(d.adj)) assert.match(k, /^[a-z]{1,4}$/, 'a name /rove-state passes on to the phone');
  const fx = desk('crs:Clarity2012="+20" crs:Texture="-10" crs:PostCropVignetteAmount="-25" crs:GrainAmount="30" crs:Dehaze="+12" crs:Saturation="-5"').adj;
  assert.deepEqual([fx.cla, fx.tex, fx.vig, fx.grn, fx.dhz], [20, -10, -25, 30, 12], 'clarity, texture, vignette, grain and dehaze go to their own sliders');
  const bw = desk('crs:ConvertToGrayscale="True" crs:GrayMixerRed="+30" crs:Contrast2012="+20"').adj; assert.equal(bw.s, -100);
  const g = px(bw, [200, 120, 90]); assert(Math.max(...g) - Math.min(...g) < 0.6, 'black and white at the Desk');
  const wild = desk('crs:Exposure2012="+5" crs:Contrast2012="+100" crs:Shadows2012="+100" crs:Saturation="+100"').adj; assert.deepEqual(cleanEditAdj(wild), wild, 'extreme presets stay inside the limits');
  const grain = packet('crs:GrainAmount="25"'); assert.equal(await code(lr.lrReadPreset(file(grain, 'g.xmp'))), 'neutral', 'grain only: nothing for a filter');
  const gd = lr.lrToDesk((await lr.lrReadPreset(file(grain, 'g.xmp'), 'xmp', true)).settings, R); assert.deepEqual(gd.adj, { grn: 25 }, 'grain only: the Desk can');
  const page = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
  assert(/id="deskEdLrFile" accept="\.dng,\.xmp"/.test(page) && page.includes('importLrPresetsToDesk(lrFile.files)'), 'the Desk button is wired');
  ok('a preset becomes Desk sliders close to the filter, inside the limits the server and the phones accept');
}
console.log(`\nAll ${passed} Lightroom preset checks passed.`);
