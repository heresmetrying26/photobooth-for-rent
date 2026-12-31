// Layout screen heading for guests who only see the renter's own (customised) frames.
//
//   node scripts/test-layout-title-custom-frames.mjs      exit 1 on a problem
//
// Report: a renter picked the ready template "Burgundy Line Florals", then added only their own frames.  The design pill kept the
// template's name (customNamed is false), and the guest's "Layout" screen was headed "Burgundy Line Florals" above two custom frames.
// Rule now: a name the renter typed (Setup > Design > Rename) always shows; a name the design only took from a template does not
// head a screen that lists nothing but custom frames, which get the frames label ("Customised frames" or the renter's own) instead.
//
// Runs the REAL functions from protected/booth.html (the built page) in a bare vm.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'protected', 'booth.html'), 'utf8');

function extractRange(startMarker, endMarker) {
  const i0 = html.indexOf(startMarker);
  assert(i0 >= 0, 'Missing marker in protected/booth.html: ' + startMarker);
  const i1 = html.indexOf(endMarker, i0);
  assert(i1 > i0, 'Missing end marker in protected/booth.html: ' + endMarker);
  return html.slice(i0, i1);
}

// effectiveCustomFramesLabel + isCustomFrameKey + hasAnyCustomFrameTarget + isCustomNamedDesign + pickTitleForDesign
const designFns = extractRange('function effectiveCustomFramesLabel()', 'function framesStandAlongsideDesigns()');
const titleFns = extractRange('function pickTitleText()', 'function pickSubText()');

function makePage(label) {
  const ctx = vm.createContext({ typeof: undefined });
  vm.runInContext(`
    var customFramesLabel = ${JSON.stringify(label === undefined ? 'Customised frames' : label)};
    var pickCustomTitle = '', pickTierMode = false, pickTierFilter = null, pickDesignMode = false, pickKeys = [];
    var myFrames = [], sheetPresets = [];
    ${designFns}
    ${titleFns}
    this.__fn = { pickTitleForDesign: pickTitleForDesign, pickTitleText: pickTitleText, isCustomNamedDesign: isCustomNamedDesign };
    this.__set = function (o) { for (var k in o) { if (k === 'pickCustomTitle') pickCustomTitle = o[k]; else if (k === 'pickKeys') pickKeys = o[k]; } };
  `, ctx);
  return ctx;
}

// What the guest's layout screen shows: the title the booth passes to pickLayout(), then pickTitleText() turns it into the heading.
function heading(page, slot, keys) {
  const title = page.__fn.pickTitleForDesign(slot, keys);
  page.__set({ pickCustomTitle: title || '', pickKeys: keys });
  return page.__fn.pickTitleText();
}

const FRAMES = ['frame:a1', 'frame:b2'];
const LAYOUTS = ['grid4', 'strip4'];
const fromTemplate = { id: 'g1', name: 'Burgundy Line Florals', customNamed: false };
const typedByRenter = { id: 'g1', name: 'Rhea & Mark', customNamed: true };
const untouched = { id: 'g1', name: 'Design 1', customNamed: false };

let n = 0;
function check(name, got, want) { assert.equal(got, want, name); n++; }

const page = makePage();

// 1. The reported case: template name + only custom frames -> the frames label, not the template name
check('template name + custom frames only', heading(page, fromTemplate, FRAMES), 'Customised frames');
check('template name + custom frames only (title passed on)', page.__fn.pickTitleForDesign(fromTemplate, FRAMES), '');

// 2. A name the renter typed always shows, even over custom frames
check('typed name + custom frames', heading(page, typedByRenter, FRAMES), 'Rhea & Mark');

// 3. Ready layouts (or a mix with ready layouts) keep the design name, as before
check('template name + ready layouts', heading(page, fromTemplate, LAYOUTS), 'Burgundy Line Florals');
check('template name + frames AND ready layouts', heading(page, fromTemplate, FRAMES.concat(LAYOUTS)), 'Burgundy Line Florals');
check('typed name + ready layouts', heading(page, typedByRenter, LAYOUTS), 'Rhea & Mark');

// 4. A design that still has its plain default name never sets a title
check('default name + ready layouts', heading(page, untouched, LAYOUTS), 'Choose your layout');
check('default name + custom frames', heading(page, untouched, FRAMES), 'Customised frames');

// 5. Other custom-frame keys count as custom frames (collage sheets, the single uploaded frame)
check('template name + sheet presets', heading(page, fromTemplate, ['sheet:p1', 'sheet:p2']), 'Customised frames');
check('template name + framesheet', heading(page, fromTemplate, ['framesheet']), 'Customised frames');

// 6. The renter's own label is used when they renamed the category
const page2 = makePage('My frames');
check("own category label 'My frames'", heading(page2, fromTemplate, FRAMES), 'My frames');
const pageBlank = makePage('   ');
check('blank category label falls back', heading(pageBlank, fromTemplate, FRAMES), 'Customised frames');

// 7. No keys / odd input never throws and never shows the template name by accident
check('no slot', page.__fn.pickTitleForDesign(null, FRAMES), '');
check('empty keys keep the design name', page.__fn.pickTitleForDesign(fromTemplate, []), 'Burgundy Line Florals');
check('keys not an array keep the design name', page.__fn.pickTitleForDesign(fromTemplate, undefined), 'Burgundy Line Florals');

// 8. Built page wiring: every place that headed a layout screen with a design name goes through the helper
{
  assert(/function pickTitleForDesign\(slot, keys\)/.test(html), 'pickTitleForDesign is missing from the built page');
  const helperUses = (html.match(/title: pickTitleForDesign\(/g) || []).length;
  assert.equal(helperUses, 4, 'four pickLayout() calls must take their title from pickTitleForDesign (three in the guest flow, one inside a layout folder)');
  assert(/activeSlotTitle = guestDesigns\[activeDesignIdx\] \? pickTitleForDesign\(/.test(html), 'the single-design path must use pickTitleForDesign');
  assert(!/title: isCustomNamedDesign\(/.test(html), 'a pickLayout() call still heads the screen with the raw design name');
  n += 4;
}

console.log('PASS: layout screen heading for custom-frame guests (' + n + ' checks)');
