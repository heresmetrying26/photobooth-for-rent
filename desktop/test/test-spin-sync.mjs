// Integration & unit tests for 360 Studio Mobile Parity + Two-Way Cloud Template Sync.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  cleanSpinLook,
  cleanSpinTombs,
  cleanSpinPresets,
  mergeSpinPresets,
  mergeSpinActiveLook,
  MAX_SPIN_PRESETS
} from '../../netlify/lib/profiles-merge.mjs';
import { configure, findFfmpeg, probe, prepareSyncAudio } from '../lib/spin.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL: ' + msg);
    failed++;
  } else {
    console.log('PASS: ' + msg);
    passed++;
  }
}

// 1. Merge & Sanitization tests (`netlify/lib/profiles-merge.mjs`)
{
  const dirtyLook = {
    activeDesignPreset: 'wedding_floral',
    templateName: '  Anna & Mark Wedding  ',
    preset: 'fsf',
    speed: 'custom',
    rates: [2.0, 0.5, 99, 0.01, 2.0],
    reverse: false,
    zoom: true,
    flash: true,
    orient: 'portrait',
    quality: 720,
    lut: 'teal_orange',
    overlay: true,
    frameStyle: 'floral_gold',
    classicBorderColor: '#d4af37',
    classicBandAlpha: 180,
    fx: 'gold_dust',
    fxMovement: 'vortex',
    fxOpacity: 85,
    text1: 'Anna & Mark',
    text1Color: 'not-a-hex',
    text1Size: 999,
    text2Color: '#ffffff',
    audio: 'music',
    volume: 120,
    customFrameAssetId: 'a1730000000000abcd',
    musicAssetId: 'a1730000000000efgh',
    musicName: 'Uptown Funk.m4a',
    updatedAt: 1730000005000,
    source: 'desktop'
  };
  const clean = cleanSpinLook(dirtyLook);
  assert(clean.preset === 'fsf', 'cleanSpinLook preserves Fast-Slow-Fast preset');
  assert(clean.rates.length === 3 && clean.rates[0] === 2 && clean.rates[1] === 0.5, 'cleanSpinLook strips out-of-range rates');
  assert(clean.quality === 720, 'cleanSpinLook preserves valid quality tier');
  assert(cleanSpinLook({ targetDuration: 20 }).targetDuration === 20, 'cleanSpinLook preserves 20s Reels targetDuration');
  assert(cleanSpinLook({ targetDuration: 45 }).targetDuration === 45, 'cleanSpinLook preserves 45s extended targetDuration');
  assert(cleanSpinLook({ targetDuration: 0 }).targetDuration === 0, 'cleanSpinLook preserves 0 (Auto) targetDuration');
  assert(cleanSpinLook({ targetDuration: 99 }).targetDuration === 45, 'cleanSpinLook clamps targetDuration to 45');
  assert(clean.classicBandAlpha === 100, 'cleanSpinLook clamps classicBandAlpha to 100');
  assert(clean.text1Color === undefined, 'cleanSpinLook strips invalid hex color instead of letting garbage through');
  assert(clean.text1Size === 140, 'cleanSpinLook clamps text1Size to 140');
  assert(clean.volume === 100, 'cleanSpinLook clamps volume to 100');
  assert(clean.customFrameAssetId === 'a1730000000000abcd', 'cleanSpinLook preserves valid customFrameAssetId');
  assert(clean.musicAssetId === 'a1730000000000efgh', 'cleanSpinLook preserves valid musicAssetId');

  // Empty device never wipes server presets (signature: mergeSpinPresets(a, ta, b, tb))
  const serverPresets = cleanSpinPresets([
    { id: 'anna_wedding', name: 'Anna Wedding', savedAt: 1000, look: clean }
  ]);
  const mergedEmpty = mergeSpinPresets(serverPresets, {}, [], {});
  assert(mergedEmpty.presets.length === 1 && mergedEmpty.presets[0].id === 'anna_wedding', 'Empty device never wipes existing server presets');

  // Two-way union merge across laptop + phone
  const phonePresets = cleanSpinPresets([
    { id: 'debut_gold', name: 'Debut Gold', savedAt: 2000, look: { ...clean, templateName: 'Debut Gold', preset: 'ramp' } }
  ]);
  const mergedUnion = mergeSpinPresets(serverPresets, {}, phonePresets, {});
  assert(mergedUnion.presets.length === 2, 'Two-way merge keeps presets from both laptop and phone');
  assert(mergedUnion.presets[0].id === 'debut_gold', 'Merged presets sort newest first');

  // Tombstone wins over older preset
  const mergedDel = mergeSpinPresets(mergedUnion.presets, {}, [], { anna_wedding: 1500 });
  assert(mergedDel.presets.length === 1 && mergedDel.presets[0].id === 'debut_gold', 'Tombstone deletes older preset across devices');
  assert(mergedDel.deleted.anna_wedding === 1500, 'Tombstone timestamp retained');

  // Newer re-save resurrects over older tombstone
  const resurrected = cleanSpinPresets([
    { id: 'anna_wedding', name: 'Anna Wedding', savedAt: 3000, look: clean }
  ]);
  const mergedRes = mergeSpinPresets(mergedDel.presets, mergedDel.deleted, resurrected, {});
  assert(mergedRes.presets.some((p) => p.id === 'anna_wedding'), 'Newer save resurrects preset over older tombstone');

  // Active look merge respects updatedAt and forceActiveLook
  const olderLook = cleanSpinLook({ ...clean, templateName: 'Old Look', updatedAt: 1000 });
  const newerLook = cleanSpinLook({ ...clean, templateName: 'New Look', updatedAt: 5000 });
  assert(mergeSpinActiveLook(newerLook, olderLook, false).templateName === 'New Look', 'mergeSpinActiveLook keeps newer look');
  assert(mergeSpinActiveLook(newerLook, olderLook, true).templateName === 'Old Look', 'mergeSpinActiveLook respects forceActiveLook=true');
  assert(MAX_SPIN_PRESETS === 30, 'MAX_SPIN_PRESETS is 30');
}

// 2. Backend `/api/setup` contract verification (`netlify/functions/setup.mjs`)
{
  const setupSrc = readFileSync(join(ROOT, 'netlify', 'functions', 'setup.mjs'), 'utf8');
  assert(setupSrc.includes('SPIN360_ACTIONS') && setupSrc.includes("'spin-get'") && setupSrc.includes("'spin-save'"), 'setup.mjs declares spin-get & spin-save actions');
  assert(setupSrc.includes('spin360Only') && setupSrc.includes('extrasOf(rec).spin360'), 'setup.mjs authenticates slot-free -360 licences');
  assert(setupSrc.includes('MUSIC_RE') && setupSrc.includes('MAX_MUSIC'), 'setup.mjs accepts compact audio music assets in asset-put');
  assert(setupSrc.includes("'_spin360'"), 'setup.mjs persists synced 360 state under ownerId_spin360');
}

// 3. Shared preset catalog + iOS & Android bundled assets parity
{
  const sharedPath = join(ROOT, 'shared', 'spin-presets.json');
  const iosPath = join(ROOT, 'ios', 'photobooth4u', 'spin-presets.json');
  const andPath = join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'spin-presets.json');
  assert(existsSync(sharedPath) && existsSync(iosPath) && existsSync(andPath), 'spin-presets.json exists in shared, iOS, and Android');
  const sharedRaw = readFileSync(sharedPath, 'utf8');
  assert(readFileSync(iosPath, 'utf8') === sharedRaw, 'iOS spin-presets.json matches shared canonical file');
  assert(readFileSync(andPath, 'utf8') === sharedRaw, 'Android spin-presets.json matches shared canonical file');

  const catalog = JSON.parse(sharedRaw);
  assert(catalog.presets.length === 30, `Catalog contains all 30 built-in presets (got ${catalog.presets.length})`);
  assert(catalog.motions.length === 8 && catalog.motions.some((m) => m.id === 'fsf'), 'Catalog contains all 8 motions including Fast-Slow-Fast');
  assert(catalog.fx.length === 40, `Catalog contains all 40 animated FX (got ${catalog.fx.length})`);
  assert(catalog.colorGrades.length === 6, `Catalog contains all 6 color grades (got ${catalog.colorGrades.length})`);
  assert(catalog.fonts.length === 8, `Catalog contains all 8 bundled fonts (got ${catalog.fonts.length})`);

  // Verify every font exists in iOS & Android and is registered in both iOS Info.plist files
  const mainPlist = readFileSync(join(ROOT, 'ios', 'photobooth4u', 'Info.plist'), 'utf8');
  const spinPlist = readFileSync(join(ROOT, 'ios', 'spinarm', 'Info.plist'), 'utf8');
  for (const f of catalog.fonts) {
    const iosFont = join(ROOT, 'ios', 'photobooth4u', 'Fonts', f.iosFile);
    const andFont = join(ROOT, 'android', 'app', 'src', 'main', 'res', 'font', f.androidRes + '.ttf');
    assert(existsSync(iosFont) && statSync(iosFont).size > 5000, `iOS font bundled: ${f.iosFile}`);
    assert(existsSync(andFont) && statSync(andFont).size > 5000, `Android font bundled: ${f.androidRes}.ttf`);
    assert(mainPlist.includes(f.iosFile) && spinPlist.includes(f.iosFile), `UIAppFonts registers ${f.iosFile} in both iOS targets`);
  }

  // Verify all 20 optical H.264 loops exist on both iOS & Android and stay under 3 MB total
  const opticalFx = catalog.fx.filter((x) => x.engine === 'loop');
  assert(opticalFx.length === 20, `Exactly 20 optical H.264 loops in catalog (got ${opticalFx.length})`);
  let iosTotal = 0;
  let andTotal = 0;
  for (const fx of opticalFx) {
    const iF = join(ROOT, 'ios', 'photobooth4u', 'SpinFxLoops', fx.file);
    const aF = join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'spin-fx', fx.file);
    assert(existsSync(iF), `iOS optical loop exists: ${fx.file}`);
    assert(existsSync(aF), `Android optical loop exists: ${fx.file}`);
    if (existsSync(iF)) iosTotal += statSync(iF).size;
    if (existsSync(aF)) andTotal += statSync(aF).size;
  }
  assert(iosTotal > 0 && iosTotal < 3_000_000, `iOS optical FX pack stays compact (${(iosTotal / 1048576).toFixed(2)} MB < 3 MB)`);
  assert(andTotal === iosTotal, 'Android & iOS optical FX loop sets match identically');

  // Verify all 5 new Swift files & resource bundles are registered in project.pbxproj for BOTH targets
  const pbx = readFileSync(join(ROOT, 'ios', 'photobooth4u.xcodeproj', 'project.pbxproj'), 'utf8');
  for (const sym of ['SpinPresetCatalog.swift', 'SpinFrameRenderer.swift', 'SpinFxEngine.swift', 'SpinCloudSync.swift', 'SpinStudioSheetView.swift', 'spin-presets.json', 'Fonts', 'SpinFxLoops']) {
    const count = pbx.split(sym).length - 1;
    assert(count >= 4, `project.pbxproj registers ${sym} across both targets (refs=${count})`);
  }
}

// 4. Desktop FFmpeg `prepareSyncAudio` trim & compression test
{
  const tmp = join(tmpdir(), 'pb4u-sync-audio-test-' + Date.now());
  mkdirSync(tmp, { recursive: true });
  configure({ buildDir: join(ROOT, 'desktop', 'build'), temp: tmp });
  const ffmpeg = await findFfmpeg();
  if (ffmpeg) {
    try {
      const wavPath = join(tmp, 'tone_60s.wav');
      const gen = spawnSync(ffmpeg, [
        '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=60',
        '-ar', '44100', '-ac', '2', wavPath
      ], { encoding: 'utf8' });
      assert(gen.status === 0 && existsSync(wavPath), 'Generated 60s synthetic WAV test track');
      const res = await prepareSyncAudio(wavPath, 45);
      assert(res && res.ok && typeof res.dataUrl === 'string' && res.dataUrl.startsWith('data:audio/mp4;base64,'), 'prepareSyncAudio returns audio/mp4 data URL');
      assert(res.size > 10000 && res.size < 2_800_000, `prepareSyncAudio output is compact (${(res.size / 1024).toFixed(1)} KB < 2.8 MB)`);
      // Verify output duration is trimmed to <= 45.5s
      const m4aPath = join(tmp, 'trimmed.m4a');
      const rawBuf = Buffer.from(res.dataUrl.split(',')[1], 'base64');
      const { writeFileSync } = await import('node:fs');
      writeFileSync(m4aPath, rawBuf);
      const info = await probe(m4aPath);
      assert(info && info.duration > 40 && info.duration <= 45.8, `prepareSyncAudio trimmed 60s input to ~45s (got ${info ? info.duration.toFixed(2) : 'null'}s)`);
    } finally {
      try { rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  } else {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
    console.log('SKIP: ffmpeg not found locally for prepareSyncAudio test');
  }
}

console.log(`\nSpin Sync Test Summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
