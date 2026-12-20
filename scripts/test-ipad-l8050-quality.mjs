// iPad + Epson L8050: High 360 dpi is the default; the 720 dpi mode is only offered on the iPad in debug mode.
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../protected/src/booth.src.html', import.meta.url), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS: ' : 'FAIL: ') + m); if (!c) fails++; };
const fn = (name) => { const i = src.indexOf('function ' + name + '('); let d = 0, j = src.indexOf('{', i); for (let k = j; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1); } };
const mk = (ios, debug, hires) => new Function('IOS_APP', 'pbDebug', 'l8050HiResAvailable', fn('l8050Offer720') + '; return l8050Offer720;')(ios, () => debug, () => hires);
ok(mk(true, false, true)() === false, 'iPad (not debug): 720 dpi is not offered');
ok(mk(true, true, true)() === true, 'iPad in debug mode: 720 dpi can be offered');
ok(mk(false, false, true)() === true, 'Android / laptop: 720 dpi unchanged');
ok(mk(false, false, false)() === false, 'no hi-res support: not offered');
ok((src.match(/l8050Offer720\(\)/g) || []).length >= 5, '720 option, saved-quality fallback and wifiOpts all use l8050Offer720');
ok(/isEpsonL8050\(p\) \? \['rbest', 'high', 'high720'\]/.test(src), '"Matte + best" shortcut prefers 360 dpi on the L8050');
ok(/v === 'high720' && !l3210Native && isEpsonL8050\(p\) && !l8050Offer720\(\)\) v = 'high'/.test(src), 'an old saved 720 choice falls back to 360 on the iPad');
const swift = readFileSync(new URL('../ios/photobooth4u/EscprLpdPrint.swift', import.meta.url), 'utf8');
ok(/let effectiveBl = borderless && \(EscprJob\.epsonBorderlessPaper\(widthMm: widthMm, heightMm: heightMm\) != nil\) && mediaCode != EscprJob\.mediaPlain/.test(swift), 'iPad: no borderless job on the plain-paper setting (same as Android)');
ok(/Paper setting: /.test(src) && /Borderless: /.test(src), 'Test print page prints its own paper / quality / dpi / borderless settings');
process.exit(fails ? 1 : 0);
