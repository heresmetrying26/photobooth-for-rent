// A big "Own image" Result background (a 3 MB PNG data: URL) must reach the screen. Chromium drops a CSS custom property
// longer than about 2 MB, so the CSS has to carry a short blob: link instead of the whole picture.
// Run: node scripts/test-result-bg-big-image.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(join(ROOT, 'protected', 'src', 'booth.src.html'), 'utf8');
const BUILT = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

function grabFunction(text, name) {
  const at = text.indexOf('function ' + name + '(');
  assert(at >= 0, 'expected function ' + name);
  let i = text.indexOf('{', at), depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  throw new Error('unterminated ' + name);
}

let made = 0;
const ctx = {
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  Blob: class { constructor(parts, opts) { this.size = parts[0].length; this.type = opts.type; } },
  TextEncoder,
  URL: { createObjectURL: (b) => { made++; return 'blob:test/' + made + '-' + b.type + '-' + b.size; }, revokeObjectURL() { } },
  Map
};
vm.createContext(ctx);
vm.runInContext('var _resCssBlobUrls = new Map();\n' + grabFunction(SRC, 'resCssUrl'), ctx);

const big = 'data:image/png;base64,' + Buffer.alloc(2.6 * 1024 * 1024, 7).toString('base64');   // ~3.5 MB of text
const out = ctx.resCssUrl(big);
assert(out.startsWith('blob:test/'), 'big data URL becomes a short blob: link');
assert(out.includes('image/png'), 'blob keeps the picture type');
assert.equal(ctx.resCssUrl(big), out, 'same picture reuses its link');
assert.equal(made, 1, 'only one link made for one picture');
const small = 'data:image/png;base64,iVBORw0KGgo=';
assert.equal(ctx.resCssUrl(small), small, 'small picture stays as it is');
assert.equal(ctx.resCssUrl('https://x/y.png'), 'https://x/y.png', 'web link stays as it is');

const bgCss = grabFunction(SRC, 'resBrandBgCss');
assert(/resCssUrl\(bgUrl\)/.test(bgCss), 'Result background CSS uses the short link');
assert(/resCssUrl\(camOverlayUrl\)/.test(bgCss), 'Welcome-card background CSS uses the short link');
assert(/resCssUrl\(url\)/.test(grabFunction(SRC, 'resBrandFooterCss')), 'footer CSS uses the short link');
const pick = grabFunction(SRC, 'resBgIdFor');
assert(!/qrBgId|qrBgPortId/.test(pick), 'one Own image serves the Result and QR screens');
assert(/id="resBgSlots" hidden/.test(SRC), 'separate background slots are hidden in Setup');
assert(BUILT.includes('function resCssUrl('), 'built booth.html includes the fix');
console.log('OK: big Result backgrounds reach the screen through a short link; one Own image for Result and QR.');
