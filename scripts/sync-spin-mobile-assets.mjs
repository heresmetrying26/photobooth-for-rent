// Synchronizes canonical 360 Studio presets, 20 compact optical H.264 FX loops (2.28 MB),
// and 8 SIL OFL display fonts into shared/, ios/, and android/ so Laptop, iOS, and Android
// stay 100% aligned.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BOOTH_SRC = join(ROOT, 'protected', 'src', 'booth.src.html');
const FX_DIR = join(ROOT, 'desktop', 'resources', 'spin-fx');

const PARTICLE_FX_IDS = new Set([
  'confetti_multi', 'confetti_gold', 'streamers_party', 'champagne_bubbles',
  'balloons_pastel', 'hearts_floating', 'rose_petals_red', 'petals_white_drift',
  'bokeh_golden', 'fairy_dust', 'sparkler_fountain', 'gold_dust',
  'silver_shimmer', 'ribbon_swirls_gold', 'galaxy_stars', 'cash_rain',
  'snow_blizzard', 'halloween_bats', 'autumn_leaves', 'diamond_prism'
]);

const FONT_SPECS = [
  { key: 'cursive',    label: 'Script',    cssFamily: 'Great+Vibes',          weight: 400, iosFile: 'SpinGreatVibes.ttf',      androidFile: 'spin_cursive.ttf',    psFallback: 'GreatVibes-Regular' },
  { key: 'dancing',    label: 'Playful',   cssFamily: 'Dancing+Script:wght@700', weight: 700, iosFile: 'SpinDancingScript.ttf', androidFile: 'spin_dancing.ttf',    psFallback: 'DancingScript-Bold' },
  { key: 'serif',      label: 'Editorial', cssFamily: 'Cinzel:wght@700',      weight: 700, iosFile: 'SpinCinzelBold.ttf',      androidFile: 'spin_serif.ttf',      psFallback: 'Cinzel-Bold' },
  { key: 'playfair',   label: 'Classic',   cssFamily: 'Playfair+Display:wght@700', weight: 700, iosFile: 'SpinPlayfairBold.ttf', androidFile: 'spin_playfair.ttf', psFallback: 'PlayfairDisplay-Bold' },
  { key: 'sans',       label: 'Modern',    cssFamily: 'Montserrat:wght@700',  weight: 700, iosFile: 'SpinMontserratBold.ttf',  androidFile: 'spin_sans.ttf',       psFallback: 'Montserrat-Bold' },
  { key: 'impact',     label: 'Poster',    cssFamily: 'Bebas+Neue',           weight: 400, iosFile: 'SpinBebasNeue.ttf',       androidFile: 'spin_impact.ttf',     psFallback: 'BebasNeue-Regular' },
  { key: 'oswald',     label: 'Narrow',    cssFamily: 'Oswald:wght@700',      weight: 700, iosFile: 'SpinOswaldBold.ttf',      androidFile: 'spin_oswald.ttf',     psFallback: 'Oswald-Bold' },
  { key: 'typewriter', label: 'Mono',      cssFamily: 'Courier+Prime:wght@700', weight: 700, iosFile: 'SpinCourierPrimeBold.ttf', androidFile: 'spin_typewriter.ttf', psFallback: 'CourierPrime-Bold' }
];

// Extract SPIN_PRESETS and SPIN_BUILTIN_PRESETS safely from booth.src.html
function extractJsObject(src, varName) {
  const idx = src.indexOf('var ' + varName + ' = {');
  if (idx < 0) throw new Error('Could not locate var ' + varName + ' in booth.src.html');
  const start = src.indexOf('{', idx);
  let depth = 0, inStr = null, esc = false, end = -1;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (end < 0) throw new Error('Unclosed object for ' + varName);
  return vm.runInNewContext('(' + src.slice(start, end) + ')');
}

// Read PostScript name (nameID 6) from a TTF binary's 'name' table
function readTtfPostScriptName(buf) {
  try {
    const numTables = buf.readUInt16BE(4);
    let nameOffset = 0;
    for (let i = 0; i < numTables; i++) {
      const rec = 12 + i * 16;
      const tag = buf.toString('ascii', rec, rec + 4);
      if (tag === 'name') { nameOffset = buf.readUInt32BE(rec + 8); break; }
    }
    if (!nameOffset) return null;
    const count = buf.readUInt16BE(nameOffset + 2);
    const strBase = nameOffset + buf.readUInt16BE(nameOffset + 4);
    let fallback = null;
    for (let i = 0; i < count; i++) {
      const r = nameOffset + 6 + i * 12;
      const plat = buf.readUInt16BE(r);
      const nameId = buf.readUInt16BE(r + 6);
      const len = buf.readUInt16BE(r + 8);
      const off = buf.readUInt16BE(r + 10);
      if (nameId !== 6) continue;
      if (plat === 3 || plat === 0) {
        // UTF-16BE
        const raw = buf.subarray(strBase + off, strBase + off + len);
        let s = '';
        for (let j = 0; j + 1 < raw.length; j += 2) s += String.fromCharCode(raw.readUInt16BE(j));
        if (s.trim()) return s.trim();
      } else if (plat === 1) {
        fallback = buf.toString('latin1', strBase + off, strBase + off + len).trim();
      }
    }
    return fallback;
  } catch {
    return null;
  }
}

async function fetchFontTtf(spec, cachePath) {
  if (existsSync(cachePath) && statSync(cachePath).size > 8000) {
    return readFileSync(cachePath);
  }
  // Using a minimal non-woff2 User-Agent causes Google Fonts CSS2 API to serve direct .ttf URLs.
  const cssUrl = 'https://fonts.googleapis.com/css2?family=' + spec.cssFamily + '&display=swap';
  const r = await fetch(cssUrl, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; PB4UFontFetcher/1.0)' } });
  if (!r.ok) throw new Error('Font CSS HTTP ' + r.status + ' for ' + spec.key);
  const css = await r.text();
  const m = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.ttf)\)/.exec(css);
  if (!m) throw new Error('No .ttf URL in Google Fonts CSS for ' + spec.key);
  const fr = await fetch(m[1]);
  if (!fr.ok) throw new Error('Font TTF HTTP ' + fr.status + ' for ' + spec.key);
  const buf = Buffer.from(await fr.arrayBuffer());
  mkdirSync(dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, buf);
  return buf;
}

async function main() {
  const boothHtml = readFileSync(BOOTH_SRC, 'utf8');
  const motionPresets = extractJsObject(boothHtml, 'SPIN_PRESETS');
  const builtinPresetsObj = extractJsObject(boothHtml, 'SPIN_BUILTIN_PRESETS');
  const fxCatalogRaw = JSON.parse(readFileSync(join(FX_DIR, 'catalog.json'), 'utf8'));

  const sharedDir = join(ROOT, 'shared');
  const sharedFontsDir = join(sharedDir, 'fonts');
  const iosFontsDir = join(ROOT, 'ios', 'photobooth4u', 'Fonts');
  const iosLoopsDir = join(ROOT, 'ios', 'photobooth4u', 'SpinFxLoops');
  const androidFontsDir = join(ROOT, 'android', 'app', 'src', 'main', 'res', 'font');
  const androidLoopsDir = join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'spin-fx');
  [sharedDir, sharedFontsDir, iosFontsDir, iosLoopsDir, androidFontsDir, androidLoopsDir].forEach((d) => mkdirSync(d, { recursive: true }));

  // 1. Download & copy 8 OFL .ttf fonts
  const fontsOut = [];
  for (const spec of FONT_SPECS) {
    const cachePath = join(sharedFontsDir, spec.iosFile);
    let psName = spec.psFallback;
    try {
      const buf = await fetchFontTtf(spec, cachePath);
      const parsedPs = readTtfPostScriptName(buf);
      if (parsedPs) psName = parsedPs;
      writeFileSync(join(iosFontsDir, spec.iosFile), buf);
      writeFileSync(join(androidFontsDir, spec.androidFile), buf);
      console.log('[font]', spec.key, '->', psName, `(${Math.round(buf.length / 1024)} KB)`);
    } catch (e) {
      console.warn('[font] WARNING could not fetch', spec.key, e.message);
    }
    fontsOut.push({
      key: spec.key,
      label: spec.label,
      iosFile: spec.iosFile,
      iosPostScriptName: psName,
      androidRes: spec.androidFile.replace(/\.ttf$/, '')
    });
  }

  // 2. Copy 20 compact optical H.264 .mp4 screen-blend loops (~2.28 MB total)
  let loopBytes = 0;
  let loopCount = 0;
  const fxOut = fxCatalogRaw.map((item) => {
    const isParticle = PARTICLE_FX_IDS.has(item.id);
    if (!isParticle && item.file) {
      const src = join(FX_DIR, 'loops', item.file);
      if (existsSync(src)) {
        copyFileSync(src, join(iosLoopsDir, item.file));
        copyFileSync(src, join(androidLoopsDir, item.file));
        loopBytes += statSync(src).size;
        loopCount++;
      }
    }
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      engine: isParticle ? 'particle' : 'loop',
      file: isParticle ? '' : (item.file || ''),
      blend: item.blend || 'screen',
      opacity: item.opacity != null ? Number(item.opacity) : 0.9
    };
  });
  console.log(`[fx] Copied ${loopCount} optical MP4 loops (${(loopBytes / 1048576).toFixed(2)} MB total) + ${fxOut.length - loopCount} procedural particle FX.`);

  // 3. Build canonical ordered spin-presets.json
  const presetsList = Object.keys(builtinPresetsObj).map((key) => {
    const p = builtinPresetsObj[key];
    return {
      id: key,
      name: p.name,
      cat: p.cat || 'wedding',
      sw: p.sw || ['#2a2630', '#c9a24a'],
      style: p.style || 'classic',
      lut: p.lut || 'none',
      flash: p.flash !== false,
      zoom: p.zoom !== false,
      frameStyle: p.frameStyle || 'none',
      classicBorderColor: p.classicBorderColor || '#D4AF37',
      classicBandOn: p.classicBandOn !== false,
      classicBandColor: p.classicBandColor || '#1C1A1E',
      classicBandAlpha: p.classicBandAlpha != null ? p.classicBandAlpha : 85,
      fx: p.fx || 'none',
      fxMovement: p.fxMovement || 'vortex',
      fxLocation: p.fxLocation || 'full',
      fxSpeed: p.fxSpeed != null ? p.fxSpeed : 100,
      fxOpacity: p.fxOpacity != null ? p.fxOpacity : 85,
      fxScale: p.fxScale != null ? p.fxScale : 100,
      fxWobble: p.fxWobble != null ? p.fxWobble : 50,
      text1Font: p.text1Font || 'cursive',
      text1Color: p.text1Color || '#FFF2A8',
      text1Size: p.text1Size != null ? p.text1Size : 52,
      text1X: p.text1X != null ? p.text1X : 50,
      text1Y: p.text1Y != null ? p.text1Y : 18,
      text2Font: p.text2Font || 'serif',
      text2Color: p.text2Color || '#FFFFFF',
      text2Size: p.text2Size != null ? p.text2Size : 34,
      text2X: p.text2X != null ? p.text2X : 50,
      text2Y: p.text2Y != null ? p.text2Y : 26,
      textAlign: p.textAlign || 'center',
      textTiming: p.textTiming || 'always'
    };
  });

  const manifest = {
    version: 1,
    categories: [
      { id: 'all', label: 'All' },
      { id: 'mine', label: '⭐ My Presets' },
      { id: 'wedding', label: 'Wedding & Debut' },
      { id: 'party', label: 'Birthday & Family' },
      { id: 'corporate', label: 'Corporate & School' },
      { id: 'season', label: 'Holidays' },
      { id: 'night', label: 'Nightlife' }
    ],
    motions: [
      { id: 'classic',   label: 'Slow-Mo (0.5×)',             shortLabel: 'Slow-Mo',        icon: '🐢', speed: 'slow',      rates: [],                  reverse: false },
      { id: 'super',     label: 'Super Slow (0.25×)',         shortLabel: 'Super Slow',     icon: '🧊', speed: 'custom',    rates: [0.25],              reverse: false },
      { id: 'ramp',      label: 'Speed Ramp',                 shortLabel: 'Speed Ramp',     icon: '⚡', speed: 'ramp',      rates: [],                  reverse: false },
      { id: 'fsf',       label: 'Fast-Slow-Fast (2×/0.5×/2×)', shortLabel: 'Fast-Slow-Fast', icon: '🎢', speed: 'custom',    rates: [2, 0.5, 2],         reverse: false },
      { id: 'fastslow',  label: 'Fast, Then Slow (2×/0.5×)',  shortLabel: 'Fast→Slow',      icon: '🚀', speed: 'custom',    rates: [2, 0.5],            reverse: false },
      { id: 'roller',    label: 'Slow-Mo Roller (+Reverse)',  shortLabel: 'Roller',         icon: '🎡', speed: 'custom',    rates: [1, 0.25, 2, 0.5],   reverse: true },
      { id: 'boomerang', label: 'Boomerang',                  shortLabel: 'Boomerang',      icon: '🔁', speed: 'boomerang', rates: [],                  reverse: true },
      { id: 'plain',     label: 'Original (1×)',              shortLabel: 'Original',       icon: '▶',  speed: 'normal',    rates: [],                  reverse: false }
    ],
    colorGrades: [
      { id: 'none',        label: 'Natural' },
      { id: 'glam_bw',     label: 'Glam B&W' },
      { id: 'teal_orange', label: 'Teal & Orange' },
      { id: 'golden_hour', label: 'Golden Hour' },
      { id: 'vibrant',     label: 'Vibrant Pop' },
      { id: 'vintage',     label: 'Vintage Film' }
    ],
    frames: [
      { id: 'floral_gold',     label: 'Wedding Floral & Gold' },
      { id: 'gilded_art_deco', label: 'Gilded Art Deco' },
      { id: 'neon_cyberpunk',  label: 'Neon Cyberpunk' },
      { id: 'classic_box',     label: 'Classic Label Band' },
      { id: 'custom',          label: 'Custom PNG Frame' },
      { id: 'none',            label: 'No Frame' }
    ],
    accentSwatches: ['#FFF2A8', '#D4AF37', '#FFFFFF', '#FFB3C7', '#FF4D8D', '#00F0FF', '#7CFF6B', '#FF7A00'],
    fonts: fontsOut,
    fx: fxOut,
    presets: presetsList,
    desktopMotionPresets: motionPresets
  };

  const jsonText = JSON.stringify(manifest, null, 2);
  writeFileSync(join(sharedDir, 'spin-presets.json'), jsonText, 'utf8');
  writeFileSync(join(ROOT, 'ios', 'photobooth4u', 'spin-presets.json'), jsonText, 'utf8');
  writeFileSync(join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'spin-presets.json'), jsonText, 'utf8');
  console.log(`[presets] Wrote ${presetsList.length} presets + ${fxOut.length} FX + ${fontsOut.length} fonts to shared/, ios/, android/ (${Math.round(jsonText.length / 1024)} KB)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
