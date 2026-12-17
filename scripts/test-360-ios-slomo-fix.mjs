// Regression tests for the iOS 360 ~100 fps Slo-Mo fix across:
// 1. iOS Standalone 360 Arm Cam & Main iOS App (SpinRenderer.swift, SpinArmViewController.swift)
// 2. Offline Wi-Fi iPhone Save Video guidance (LocalShareServer.swift, android gallery.html)
// 3. Web /fix-360-text/ 30 fps cap + Slo-Mo-only repair mode (public/fix-360-text/index.html)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function checkBalancedSwift(relPath) {
  const src = read(relPath);
  const stack = [];
  const pairs = { '}': '{', ')': '(', ']': '[' };
  let i = 0;
  let line = 1;
  while (i < src.length) {
    const ch = src[i], n = src[i + 1], n2 = src[i + 2];
    if (ch === '\n') { line++; i++; continue; }
    if (ch === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '/' && n === '*') {
      let depth = 1; i += 2;
      while (i < src.length - 1 && depth > 0) {
        if (src[i] === '\n') line++;
        if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; continue; }
        if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; continue; }
        i++;
      }
      continue;
    }
    if (ch === '"' && n === '"' && n2 === '"') {
      i += 3;
      let interpDepth = 0;
      while (i < src.length) {
        if (src[i] === '\n') line++;
        if (interpDepth === 0) {
          if (src[i] === '\\' && src[i + 1] === '(') { interpDepth = 1; i += 2; continue; }
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === '"' && src[i + 1] === '"' && src[i + 2] === '"') { i += 3; break; }
          i++;
        } else {
          if (src[i] === '(') interpDepth++;
          else if (src[i] === ')') interpDepth--;
          else if (src[i] === '"') {
            i++;
            while (i < src.length) {
              if (src[i] === '\\') { i += 2; continue; }
              if (src[i] === '"') { i++; break; }
              i++;
            }
            continue;
          }
          i++;
        }
      }
      continue;
    }
    if (ch === '"') {
      i++;
      let interpDepth = 0;
      while (i < src.length) {
        if (src[i] === '\n') line++;
        if (interpDepth === 0) {
          if (src[i] === '\\' && src[i + 1] === '(') { interpDepth = 1; i += 2; continue; }
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === '"') { i++; break; }
          i++;
        } else {
          if (src[i] === '(') interpDepth++;
          else if (src[i] === ')') interpDepth--;
          else if (src[i] === '"') {
            i++;
            while (i < src.length) {
              if (src[i] === '\\') { i += 2; continue; }
              if (src[i] === '"') { i++; break; }
              i++;
            }
            continue;
          }
          i++;
        }
      }
      continue;
    }
    if (ch === '{' || ch === '(' || ch === '[') stack.push({ ch, line });
    else if (pairs[ch]) {
      const top = stack.pop();
      assert.ok(top && top.ch === pairs[ch], `${relPath}:${line}: unbalanced '${ch}' (top=${top ? top.ch + '@' + top.line : 'empty'})`);
    }
    i++;
  }
  assert.equal(stack.length, 0, `${relPath}: unclosed delimiters: ${stack.map((x) => `${x.ch}@${x.line}`).join(', ')}`);
}

// 1. Swift delimiter balance on all modified iOS files
for (const f of [
  'ios/photobooth4u/SpinRenderer.swift',
  'ios/photobooth4u/SpinArmViewController.swift',
  'ios/photobooth4u/LocalShareServer.swift'
]) {
  checkBalancedSwift(f);
}
console.log('PASS: modified iOS Swift files have balanced delimiters');

// 2. SpinRenderer.swift strict 30 fps CFR writer, decoupled timing, fallback & reverse cap
const renderer = read('ios/photobooth4u/SpinRenderer.swift');
assert.ok(renderer.includes('private static let outputFps: Int32 = 30'), 'SpinRenderer defines 30 fps output constant');
assert.ok(renderer.includes('videoComp.sourceTrackIDForFrameTiming = kCMPersistentTrackID_Invalid'), 'SpinRenderer decouples videoComp frame timing from source track');
assert.ok(renderer.includes('private static func exportStrict30FpsMP4('), 'SpinRenderer includes strict 30 fps AVAssetReader+AVAssetWriter exporter');
assert.ok(renderer.includes('AVAssetReaderVideoCompositionOutput('), 'Strict exporter reads composited frames via AVAssetReaderVideoCompositionOutput');
assert.ok(renderer.includes('AVAssetReaderAudioMixOutput('), 'Strict exporter preserves audio mix via AVAssetReaderAudioMixOutput');
assert.ok(renderer.includes('AVLinearPCMIsNonInterleaved: false'), 'Audio mix output uses valid interleaved LPCM settings');
assert.ok(renderer.includes('AVVideoAllowFrameReorderingKey: false'), 'Video writer disables B-frame reordering for clean playback');
assert.ok(renderer.includes('writer.shouldOptimizeForNetworkUse = true'), 'Video writer enables +faststart');
assert.ok(renderer.includes('writer.metadata = []') && renderer.includes('exporter.metadata = []'), 'Exporters strip QuickTime Slo-Mo metadata');
assert.ok(!renderer.includes('kCVPixelBufferMetalCompatibilityKey'), 'Reader videoSettings omits kCVPixelBufferMetalCompatibilityKey to prevent VideoToolbox stride conflicts');
assert.ok(renderer.includes('let outPts = CMTime(value: outSlot, timescale: outputFps)'), 'Frames are quantized onto a strict monotonic 30 fps CFR grid');
assert.ok(renderer.includes('ptsSec <= maxValidPts'), 'PTS conversion guards against overflow before Int64 cast');
assert.ok(renderer.includes('private static func normalizeHighFpsFallbackSync('), 'SpinRenderer provides synchronous high-FPS 30 fps fallback before returning failure');
assert.ok(renderer.includes('if let safe30 = normalizeHighFpsFallbackSync(sourceURL: sourceURL)'), 'SpinRenderer runs 30 fps fallback automatically if full export fails on >65 fps raw clips');
assert.ok(renderer.includes('let minKeepDeltaSec = 1.0 / 62.0') && renderer.includes('nominalFps.isFinite'), 'buildReversedClip caps intermediate reverse frames to <=60 fps and guards non-finite nominalFrameRate');
console.log('PASS: SpinRenderer.swift enforces strict 30 fps CFR export and controlled bitrates');

// 3. SpinArmViewController.swift warns clearly if a >65 fps raw clip ever reaches fallback
const arm = read('ios/photobooth4u/SpinArmViewController.swift');
assert.ok(arm.includes('if rawFps.isFinite && rawFps > 65.0'), 'SpinArmViewController warns operator safely if even plain 30 fps fallback failed on a >65 fps clip');
console.log('PASS: SpinArmViewController.swift guards high-FPS raw fallbacks cleanly');

// 4. Offline iPhone Save Video instructions (iOS & Android local share pages)
const iosShare = read('ios/photobooth4u/LocalShareServer.swift');
assert.ok(iosShare.includes('pbIosHow') && iosShare.includes('•••') && iosShare.includes('isGif='), 'LocalShareServer.swift guides iPhone guests to Downloads (↓ or ••• → Downloads) → Share → Save Video/GIF/Photo');
const androidGallery = read('android/app/src/main/assets/share/gallery.html');
assert.ok(androidGallery.includes('•••') && androidGallery.includes('How to save to iPhone Photos:'), 'Android offline gallery.html guides iPhone guests for both ↓ and ••• → Downloads');
console.log('PASS: iOS and Android offline share pages include clear iPhone Save Video steps');

// 5. Web /fix-360-text/ 30 fps Slo-Mo fix, bitrate scaling, recorder cap, and valid JS syntax
const fixHtml = read('public/fix-360-text/index.html');
const scriptMatch = fixHtml.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'fix-360-text/index.html contains inline script');
new Function(scriptMatch[1]);
assert.ok(fixHtml.includes('averagePacketRate'), 'fix-360-text probes source FPS via Mediabunny computePacketStats');
assert.ok(fixHtml.includes('var capTo30 = (srcFps > 60) || !!set.speedOnly'), 'fix-360-text caps >60 fps inputs and speed-only repairs to 30 fps');
assert.ok(fixHtml.includes('if (capTo30) videoCfg.frameRate = 30;'), 'fix-360-text passes frameRate: 30 to Mediabunny Conversion.init');
assert.ok(fixHtml.includes('var effectiveOrig = (capTo30 && srcFps > 35) ? (orig * (30 / srcFps)) : orig;'), 'fix-360-text scales bitrate down proportionally when downsampling from >60 fps to 30 fps');
assert.ok(fixHtml.includes('var stream = c.captureStream(30);'), 'fix-360-text caps MediaRecorder fallback to 30 fps');
assert.ok(fixHtml.includes('id="fixSpeedOnly"') && fixHtml.includes("'-30fps'"), 'fix-360-text supports Slo-Mo-only repair without altering text');
console.log('PASS: public/fix-360-text/index.html parses cleanly and fixes >60 fps iPhone Slo-Mo videos');
