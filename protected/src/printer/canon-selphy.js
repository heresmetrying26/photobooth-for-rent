/*
 * printer/canon-selphy.js: Canon SELPHY CP-series (CP820 / CP910 / CP1000 / CP1200 / CP1300 / CP1500) borderless
 * overscan compensation over IPP (Android & iPad Wi-Fi / USB-IPP).
 *
 * One paste-in part of booth.src.html (see scripts/assemble-booth.mjs). It exposes window._canonSelphy.
 *
 * The problem (measured on client Canon SELPHY CP1500 HTTP prints of 2-up strips on 4R):
 * In borderless zero-margin mode, Canon SELPHY maps the incoming image onto its full-bleed 300 dpi hardware raster,
 * which is larger than the physical card (after tearing off the perforated tabs):
 *   Postcard 100 x 148 mm (1181 x 1748 dots): full-bleed raster 1248 x 1872 (105.66 x 158.50 mm)
 *     -> trims ~2.83 mm (33.5 dots) off left & right, ~5.25 mm (62 dots) off top & bottom.
 *   L size   89 x 119 mm  (1051 x 1406 dots): full-bleed raster 1152 x 1472 (97.54 x 124.63 mm)
 *     -> trims ~4.27 mm (50 dots) off left & right, ~2.81 mm (33 dots) off top & bottom.
 *   Card     54 x 86 mm   (638 x 1016 dots):  full-bleed raster 668 x 1088  (56.56 x 92.12 mm)
 *     -> trims ~1.28 mm (15 dots) off left & right, ~3.06 mm (36 dots) off top & bottom.
 *
 * On a single 4R photo, trimming left and right equally keeps the photo centered. On two 2x6 strips side by side,
 * the outer edge of each strip loses ~2.83 mm while the center cut seam loses 0 mm, leaving both cut strips visibly
 * off-center toward their outer edges (outer border nearly half the width of the inner border) and trimming ~5 mm
 * off the top and bottom.
 *
 * What this does: places the sheet artwork centered inside the exact physical paper box (e.g. 1180 x 1748 inside
 * 1248 x 1872) and extends the outermost edge pixels across the bleed rim. The SELPHY prints the 1248 x 1872 JPEG
 * 1:1 with zero resampling, the cut seam lands at exact center (x = 624), both strips print centered inside their
 * 50 mm halves, and the edge-clamped rim prevents white borders even with +/-1-2 mm mechanical paper-feed shift.
 */
(function (G) {
  'use strict';

  var SELPHY_RE = /selphy|\bcp[\s_-]?(?:820|910|1000|1200|1300|1500)\b|canon.*\bcp\s?\d{3,4}\b/i;

  // Portrait orientation (short side first), 300 dpi hardware full-bleed rasters matching CanonSelphyJob.kt & selphyusb.mjs.
  var SPECS = {
    postcard: { key: 'postcard', pageW: 1248, pageH: 1872, paperW: 1180, paperH: 1748, left: 34, right: 34, top: 62, bottom: 62 },
    l:        { key: 'l',        pageW: 1152, pageH: 1472, paperW: 1052, paperH: 1406, left: 50, right: 50, top: 33, bottom: 33 },
    card:     { key: 'card',     pageW: 668,  pageH: 1088, paperW: 638,  paperH: 1016, left: 15, right: 15, top: 36, bottom: 36 }
  };

  function isSelphy(p) {
    if (!p) return false;
    if (typeof p === 'string') return SELPHY_RE.test(p);
    return !!(p.selphy || SELPHY_RE.test(String(p.name || p.model || '')));
  }

  function specFor(paper) {
    if (!paper) return null;
    var w = Number(paper.w) || 0, h = Number(paper.h) || 0;
    if (!(w > 0 && h > 0)) return null;
    var a = Math.min(w, h), b = Math.max(w, h);
    if (Math.abs(a - 54) <= 6 && Math.abs(b - 86) <= 6) return SPECS.card;
    if (Math.abs(a - 89) <= 6 && Math.abs(b - 119) <= 8) return SPECS.l;
    if (a >= 95 && a <= 106 && b >= 142 && b <= 158) return SPECS.postcard;
    return null;
  }

  // Computes the full-bleed page size and inner physical paper rectangle for a canvas of w x h pixels.
  function layout(w, h, paper) {
    if (!(w > 0 && h > 0)) return null;
    var spec = specFor(paper);
    if (!spec) return null;
    var land = w > h;
    return {
      key: spec.key,
      pageW: land ? spec.pageH : spec.pageW,
      pageH: land ? spec.pageW : spec.pageH,
      paperW: land ? spec.paperH : spec.paperW,
      paperH: land ? spec.paperW : spec.paperH,
      left: land ? spec.top : spec.left,
      right: land ? spec.bottom : spec.right,
      top: land ? spec.left : spec.top,
      bottom: land ? spec.right : spec.bottom
    };
  }

  // Applies to direct IPP jobs (Wi-Fi or IPP-over-USB) sent to a Canon SELPHY from the Android or iPad app.
  // Direct USB Neo (p.selphy) pads natively inside CanonSelphyJob.kt, so it is excluded here to prevent double-padding.
  function applies(p, paper, wo, cv) {
    if (!p || p.dialog || p.selphy || !isSelphy(p)) return false;
    if (!paper || paper.receipt || !cv || cv._pbSelphyBleedDone) return false;
    return !!layout(cv.width, cv.height, paper);
  }

  // iPad AirPrint to a saved SELPHY (UIPrintInteractionController): the printer enlarges the page the same way, but the page goes out as
  // a PDF sheet the size of the paper (the iPad app stretches the picture onto it), so it is padded with the same full-bleed picture.
  // Takes the printer's name because an AirPrint printer is a name in the iPad app, not a Wi-Fi printer record.
  function appliesAirPrint(name, paper, cv) {
    if (!name || !isSelphy(String(name))) return false;
    if (!paper || paper.receipt || !cv || cv._pbSelphyBleedDone) return false;
    return !!layout(cv.width, cv.height, paper);
  }

  // Builds the full-bleed canvas: artwork scaled into the centered physical paper box, outer rim edge-clamped.
  function bleedPage(cv, paper, mk) {
    if (!cv || cv._pbSelphyBleedDone) return cv;
    var w = cv.width, h = cv.height, g = layout(w, h, paper);
    if (!g) return cv;
    if (w === g.pageW && h === g.pageH) return cv;
    var page = mk ? mk() : document.createElement('canvas');
    page.width = g.pageW; page.height = g.pageH;
    page._pbDpi = 300;
    page._pbSelphyBleedDone = true;
    var x = page.getContext('2d');
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, g.pageW, g.pageH);
    var L = g.left, T = g.top, R = g.right, B = g.bottom, pw = g.paperW, ph = g.paperH;
    // Edge-clamped rim (nearest pixel so solid/dark borders extend cleanly with no white seam).
    x.imageSmoothingEnabled = false;
    if (T > 0) x.drawImage(cv, 0, 0, w, 1, L, 0, pw, T);
    if (B > 0) x.drawImage(cv, 0, h - 1, w, 1, L, T + ph, pw, B);
    if (L > 0) x.drawImage(cv, 0, 0, 1, h, 0, T, L, ph);
    if (R > 0) x.drawImage(cv, w - 1, 0, 1, h, L + pw, T, R, ph);
    if (L > 0 && T > 0) x.drawImage(cv, 0, 0, 1, 1, 0, 0, L, T);
    if (R > 0 && T > 0) x.drawImage(cv, w - 1, 0, 1, 1, L + pw, 0, R, T);
    if (L > 0 && B > 0) x.drawImage(cv, 0, h - 1, 1, 1, 0, T + ph, L, B);
    if (R > 0 && B > 0) x.drawImage(cv, w - 1, h - 1, 1, 1, L + pw, T + ph, R, B);
    // Main artwork smoothly scaled into the exact physical sheet box.
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(cv, 0, 0, w, h, L, T, pw, ph);
    return page;
  }

  G._canonSelphy = { SPECS: SPECS, isSelphy: isSelphy, specFor: specFor, layout: layout, applies: applies, appliesAirPrint: appliesAirPrint, bleedPage: bleedPage };
})(typeof window !== 'undefined' ? window : globalThis);
