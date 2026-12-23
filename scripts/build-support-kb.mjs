// Builds netlify/lib/support-guides.mjs from:
//   1) Every client guide in public/ (public/how-to-*/index.html, keychain-guide, faq, features, printers, cameras, cash-acceptor)
//   2) The live booth UI DOM in protected/src/booth.src.html (exact Setup tabs, drawers, switches, More menu & Desks)
//
// Wired into npm run build and netlify.toml so EVERY guide edit or booth UI button change is automatically
// searchable by the AI Support Chatbot on the very next build / Netlify deploy.
//
// Run: node scripts/build-support-kb.mjs
// Check: node scripts/build-support-kb.mjs --check

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = join(ROOT, 'public');
const BOOTH_SRC = join(ROOT, 'protected', 'src', 'booth.src.html');
const OUT_FILE = join(ROOT, 'netlify', 'lib', 'support-guides.mjs');

const ENTITY_MAP = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'",
  '&nbsp;': ' ', '&rarr;': '→', '&larr;': '←', '&uarr;': '↑', '&darr;': '↓',
  '&times;': '×', '&minus;': '−', '&mdash;': '—', '&ndash;': '–', '&middot;': '·',
  '&bull;': '•', '&hellip;': '…', '&ctdot;': '⋯', '&rsaquo;': '›', '&lsaquo;': '‹',
  '&ldquo;': '"', '&rdquo;': '"', '&lsquo;': "'", '&rsquo;': "'", '&copy;': '©',
  '&le;': '≤', '&ge;': '≥', '&ne;': '≠'
};

function decodeEntities(s) {
  return String(s || '')
    .replace(/&[a-z0-9#]+;/gi, (m) => {
      const low = m.toLowerCase();
      if (ENTITY_MAP[low] !== undefined) return ENTITY_MAP[low];
      if (low.startsWith('&#x')) {
        const cp = parseInt(low.slice(3, -1), 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : ' ';
      }
      if (low.startsWith('&#')) {
        const cp = parseInt(low.slice(2, -1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : ' ';
      }
      return ' ';
    });
}

function htmlToPlain(fragment) {
  let s = String(fragment || '');
  s = s.replace(/<!--sample-->[\s\S]*?<!--\/sample-->/gi, ' ');   // drawings of app screens in a guide
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|svg|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|li|tr|h[1-6]|dt|dd|summary|section|article|blockquote)>/gi, '\n');
  s = s.replace(/<(td|th)\b[^>]*>/gi, ' | ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  s = s
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').replace(/^\|\s*/, '').replace(/\s*\|$/, '').trim())
    .filter((line) => line && line !== 'Copy' && line !== 'Print / Save PDF')
    .join('\n');
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  return s;
}

function cleanInline(s) {
  return decodeEntities(String(s || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function listGuidePages() {
  const pages = [];
  const fixedDirs = [
    'how-to-setup',
    'keychain-guide',
    'faq',
    'features',
    'printers',
    'cameras',
    'cash-acceptor'
  ];
  const seen = new Set();
  const addDir = (dirName) => {
    if (seen.has(dirName)) return;
    const file = join(PUBLIC_DIR, dirName, 'index.html');
    if (!existsSync(file)) return;
    seen.add(dirName);
    pages.push({ slug: dirName, url: '/' + dirName + '/', file });
  };
  for (const d of fixedDirs) addDir(d);
  for (const ent of readdirSync(PUBLIC_DIR, { withFileTypes: true })) {
    if (ent.isDirectory() && ent.name.startsWith('how-to')) addDir(ent.name);
  }
  return pages.sort((a, b) => a.slug.localeCompare(b.slug));
}

function extractGuideSections(page) {
  const raw = readFileSync(page.file, 'utf8');
  const titleM = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
  const guideTitle = cleanInline(titleM ? titleM[1] : page.slug)
    .replace(/\s*[·|—–-]\s*photobooth4u.*$/i, '')
    .trim();

  // Strip nav, footer, scripts, styles before splitting sections
  let main = raw;
  const mainM = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(raw);
  if (mainM) main = mainM[1];
  else {
    const bodyM = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(raw);
    if (bodyM) main = bodyM[1];
  }
  main = main
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, ' ');

  const sections = [];
  const secRe = /<section\b([^>]*)>([\s\S]*?)<\/section>/gi;
  let m;
  while ((m = secRe.exec(main))) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const idM = /\bid="([^"]+)"/i.exec(attrs);
    const anchor = idM ? idM[1].trim() : '';
    const hM = /<h[123]\b[^>]*>([\s\S]*?)<\/h[123]>/i.exec(inner);
    const heading = cleanInline(hM ? hM[1] : '');
    let text = htmlToPlain(inner);
    if (text.length < 40) continue;
    // Cap very large sections while keeping all key instructions and tables intact
    const MAX_SEC = 2800;
    if (text.length > MAX_SEC) text = text.slice(0, MAX_SEC).trimEnd() + '…';
    sections.push({
      url: anchor ? `${page.url}#${anchor}` : page.url,
      pageUrl: page.url,
      guide: guideTitle || page.slug,
      heading: heading || guideTitle || page.slug,
      text
    });
  }

  // Fallback for pages without <section> blocks (e.g. FAQ / directories using <details> or <div> cards),
  // or pages where only a small hero sits inside <section> while the real guide body uses <div>/<h2> (e.g. keychain-guide).
  const totalSecChars = sections.reduce((n, s) => n + s.text.length, 0);
  const fullMainText = htmlToPlain(main);
  if (!sections.length || (totalSecChars < 800 && fullMainText.length > totalSecChars * 2)) {
    sections.length = 0;
    const text = fullMainText;
    if (text.length >= 40) {
      const CHUNK = 2200;
      for (let i = 0; i < text.length && sections.length < 6; i += CHUNK) {
        const slice = text.slice(i, i + CHUNK).trim();
        if (slice.length < 40) break;
        sections.push({
          url: page.url,
          pageUrl: page.url,
          guide: guideTitle || page.slug,
          heading: guideTitle || page.slug,
          text: slice
        });
      }
    }
  }
  return sections;
}

function sliceBalancedById(dom, id) {
  const m = new RegExp('<([a-z0-9]+)[^>]*\\bid="' + id + '"[^>]*>', 'i').exec(dom);
  if (!m) return '';
  const tag = m[1].toLowerCase();
  const re = new RegExp('<(\\/?)' + tag + '(?=\\s|>)', 'gi');
  re.lastIndex = m.index;
  let depth = 0;
  let match;
  while ((match = re.exec(dom))) {
    if (match[1]) depth--;
    else depth++;
    if (depth === 0) return dom.slice(m.index, dom.indexOf('>', match.index) + 1);
  }
  return '';
}

function uniq(arr) {
  const seen = new Set();
  const out = [];
  for (const x of arr) {
    const k = x.toLowerCase();
    if (!x || seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

function extractLiveUiSections() {
  if (!existsSync(BOOTH_SRC)) return [];
  const raw = readFileSync(BOOTH_SRC, 'utf8');
  const bodyStart = raw.indexOf('<body>');
  const scriptStart = raw.indexOf('<script>', bodyStart);
  if (bodyStart < 0 || scriptStart < 0) return [];
  const dom = raw.slice(bodyStart, scriptStart);

  const specs = [
    { id: 'setupMenu', ids: ['setupMenu'], path: 'Top Bar → ⋯ (More Menu)', guideUrl: '/how-to-setup/#more-menu' },
    { id: 'step1', ids: ['step1'], path: 'Setup → 1 Design', guideUrl: '/how-to-setup/#step1-design' },
    { id: 'step3', ids: ['step3'], path: 'Setup → 2 Layout', guideUrl: '/how-to-setup/#step2-layout' },
    { id: 'step4', ids: ['step4'], path: 'Setup → 3 Camera', guideUrl: '/how-to-setup/#step3-camera' },
    { id: 'step8', ids: ['step8'], path: 'Setup → 4 Printer (Options & Auto-Print)', guideUrl: '/how-to-setup/#step4-printer' },
    { id: 'printSection', ids: ['printSection'], path: 'Setup → 4 Printer / Photo Session → Printer (Cards & Fine-tune print)', guideUrl: '/how-to-setup/#step4-printer' },
    { id: 'step5', ids: ['step5'], path: 'Setup → 5 Extras', guideUrl: '/how-to-setup/#step5-extras' },
    { id: 'step6', ids: ['step6'], path: 'Setup → 6 Share', guideUrl: '/how-to-setup/#step6-share' },
    { id: 'step7_welcome', ids: ['brandSection'], path: 'Setup → 7 Session → Welcome', guideUrl: '/how-to-setup/#step7-session' },
    { id: 'step7_result', ids: ['afterSection'], path: 'Setup → 7 Session → Result & QR', guideUrl: '/how-to-setup/#step7-session' },
    { id: 'step7_countdown', ids: ['sessionSection'], path: 'Setup → 7 Session → Countdown', guideUrl: '/how-to-setup/#step7-session' },
    { id: 'step7_payments', ids: ['paySection'], path: 'Setup → 7 Session → Payments', guideUrl: '/how-to-setup/#step7-session' },
    { id: 'step7_sound', ids: ['fxSection'], path: 'Setup → 7 Session → Sound & FX', guideUrl: '/how-to-setup/#step7-session' },
    { id: 'step7_display', ids: ['displayScaleSection', 'orientationSection', 'guestSection', 'ipadBridgeBox', 'lockSection'], path: 'Setup → 7 Session → Display & lock', guideUrl: '/how-to-setup/#step7-session' },
    { id: 'deskOverlay', ids: ['deskOverlay'], path: '⋯ → Photographer Desk (Roving / Photoman)', guideUrl: '/how-to-setup/#desks' },
    { id: 'spinOverlay', ids: ['spinOverlay'], path: '⋯ → 360 Desk (360 Video Studio)', guideUrl: '/how-to-setup/#desks' }
  ];

  const out = [];
  for (const sp of specs) {
    const chunk = sp.ids.map((id) => sliceBalancedById(dom, id)).filter(Boolean).join('\n');
    if (!chunk) continue;
    const tabs = uniq([...chunk.matchAll(/role="tab"[^>]*>([\s\S]*?)<\/button>/gi)].map((m) => cleanInline(m[1])).filter((t) => t.length >= 2 && t.length <= 60));
    const labels = uniq([...chunk.matchAll(/<p[^>]*class="[^"]*(?:panel-label|sub-label)[^"]*"[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => cleanInline(m[1])).filter((t) => t.length >= 2 && t.length <= 80));
    const drawers = uniq([...chunk.matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/gi)].map((m) => cleanInline(m[1])).filter((t) => t.length >= 2 && t.length <= 100));
    const switches = uniq([...chunk.matchAll(/<label[^>]*class="[^"]*switch-row[^"]*"[^>]*>([\s\S]*?)<\/label>/gi)].map((m) => cleanInline(m[1])).filter((t) => t.length >= 2 && t.length <= 100));
    const buttons = uniq([...chunk.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)]
      .map((m) => cleanInline(m[1]))
      .filter((t) => t.length >= 3 && t.length <= 75 && !/^([+\-−×✕✓‹›←→0-9.%]+|← Back|Back|Close|✕ Close|Next:.*)$/.test(t)));

    // Remove tabs from generic buttons to avoid duplication
    const tabLow = new Set(tabs.map((t) => t.toLowerCase()));
    const cleanBtns = buttons.filter((b) => !tabLow.has(b.toLowerCase())).slice(0, 50);

    out.push({
      id: sp.id,
      path: sp.path,
      guideUrl: sp.guideUrl,
      tabs,
      labels: labels.slice(0, 35),
      drawers: drawers.slice(0, 30),
      switches: switches.slice(0, 40),
      buttons: cleanBtns
    });
  }
  return out;
}

export function buildSupportGuidesModule() {
  const pages = listGuidePages();
  const guideSections = [];
  for (const p of pages) {
    guideSections.push(...extractGuideSections(p));
  }
  const liveUiSections = extractLiveUiSections();
  if (!guideSections.length) throw new Error('No guide sections extracted from public/');
  if (liveUiSections.length < 8) throw new Error('Expected at least 8 live UI sections from booth.src.html, got ' + liveUiSections.length);

  const code = [
    '// AUTO-GENERATED by scripts/build-support-kb.mjs — do not hand-edit.',
    '// Source: public/how-to-*/index.html (+ keychain-guide, faq, features, printers, cameras, cash-acceptor) and protected/src/booth.src.html.',
    'export const GUIDE_SECTIONS = ' + JSON.stringify(guideSections, null, 2) + ';',
    '',
    'export const LIVE_UI_SECTIONS = ' + JSON.stringify(liveUiSections, null, 2) + ';',
    ''
  ].join('\n');

  return { code, pageCount: pages.length, sectionCount: guideSections.length, uiCount: liveUiSections.length };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();
if (isMain) {
  const checkMode = process.argv.includes('--check');
  const built = buildSupportGuidesModule();
  if (checkMode) {
    const existing = existsSync(OUT_FILE) ? readFileSync(OUT_FILE, 'utf8') : '';
    if (existing !== built.code) {
      console.error('FAIL: netlify/lib/support-guides.mjs is out of date. Run: node scripts/build-support-kb.mjs');
      process.exit(1);
    }
    console.log(`OK: netlify/lib/support-guides.mjs is up to date (${built.pageCount} guides, ${built.sectionCount} sections, ${built.uiCount} live UI areas).`);
  } else {
    writeFileSync(OUT_FILE, built.code, 'utf8');
    console.log(`Built netlify/lib/support-guides.mjs (${built.pageCount} guides, ${built.sectionCount} sections, ${built.uiCount} live UI areas, ${Math.round(built.code.length / 1024)} KB).`);
  }
}
