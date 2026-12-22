// iPhone / iPad 360: intro and outro clips (SpinRenderer, SpinArmViewController, SpinStudioSheetView).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../ios/photobooth4u/' + p, import.meta.url), 'utf8');
const r = read('SpinRenderer.swift'), arm = read('SpinArmViewController.swift'), sheet = read('SpinStudioSheetView.swift');

assert.match(r, /static let endClipMaxSec: Double = 5\.0/, 'clips are at most 5 s (27 MB cloud limit)');
assert.match(r, /if introClip != nil \|\| outroClip != nil \{[\s\S]{0,400}plain\.introURL = nil[\s\S]{0,60}plain\.outroURL = nil[\s\S]{0,40}renderSync\(/, 'a failed export is made again without the clips');
assert.match(r, /if look\.audio != "none" \{\s*introClip\?\.addSound/, 'a muted look mutes the clips too');
assert.match(r, /computeTextFadeAlpha\(t: tSec, total: mainTotalSec\)/, 'text fades with the spin, not with the clips');
assert.match(arm, /opts\.introURL = endClipURL\(\.intro\)\s*opts\.outroURL = endClipURL\(\.outro\)/, 'every render gets the clips');
assert.match(sheet, /makeEndClipCard\(\.intro\)[\s\S]*makeEndClipCard\(\.outro\)/, 'both cards are on the Music tab');
for (const f of ['LocalShareServer.swift', 'SpinQuickShareViewController.swift']) {
  assert.match(read(f), /copyCGImage\(at: CMTimeMultiplyByFloat64\(asset\.duration, multiplier: 0\.5\)/, f + ': the still comes from the middle, not from the intro');
}
console.log('PASS: iPhone / iPad 360 intro and outro');
