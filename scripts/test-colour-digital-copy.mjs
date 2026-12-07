// "Colour digital copy" (Setup > Design > Text, B&W receipt layouts): the print stays B&W, the QR / saved copy keeps the photo colours.
// Static wiring checks on protected/src/booth.src.html.
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log('FAIL: ' + msg); } };

check(/colourDigital: false/.test(src), 'printPrefs default has colourDigital: false');
check(/colourDigital: !!p\.colourDigital/.test(src), 'cleanPrintPrefs keeps colourDigital');
check(/id="colourDigitalToggle"/.test(src), 'Setup tick exists');
check(/const photoColor = color \|\| \(receiptDigitalColour && !receiptPrintGrey\);/.test(src), 'receipt photos colour only for the digital copy, never on a thermal print');
check(/if \(!photoColor \|\| receiptPrintGrey\) ditherRegion\(/.test(src), 'receipt photos use photoColor');
check(/const rMono = receiptPrintGrey \? 'grey' : \(photoColor \? '' : 'f:bw'\);/.test(src), 'receipt stickers use photoColor');

const up = src.slice(src.indexOf('async function uploadLayoutForQR('), src.indexOf('async function uploadLayoutForQR(') + 1500);
check(/const canReusePreview = !colourCopy && canReusePreviewCanvas\(layoutKey\);/.test(up), 'QR copy never reuses the B&W preview when the tick is on');
check(/receiptDigitalColour = colourCopy;\s*try \{ renderCompositeToCanvas\(layoutKey, srcCanvas\); \} finally \{ receiptDigitalColour = false; \}/.test(up), 'flag is reset after the QR render');

const bp = src.slice(src.indexOf('function buildPrintCanvas('), src.indexOf('function buildPrintCanvas(') + 1500);
check(!/receiptDigitalColour/.test(bp), 'print path never turns on the colour flag');

const wf = src.slice(src.indexOf('function wantsColourDigitalCopy('), src.indexOf('function wantsColourDigitalCopy(') + 400);
check(/d\.kind === 'receipt' && !d\.color/.test(wf), 'only B&W receipt layouts are affected');

if (fails) { console.log(fails + ' check(s) failed'); process.exit(1); }
console.log('OK: colour digital copy wiring');
