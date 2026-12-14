#!/usr/bin/env node
// Listen to whole photo sessions with the recorded natural voice, next to the device voice.
// Uses the booth's own host planner (protected/src/sound/voice-host.js) and your recorded clips, so what you hear is
// what the planner would pick and roughly when (the same cue times the booth uses: Three / Two / One at 3.15 s, 2.15 s
// and 1.15 s before the photo, the smile cue at the photo). Needs no key and no credits.
//
//   node scripts/voice-session-preview.mjs                          # Jessica, eleven_multilingual_v2
//   node scripts/voice-session-preview.mjs --model eleven_flash_v2_5
//   options: --voice-label Jessica  --lang en  --style lively  --out voice-clips
// Writes voice-clips/session-preview-<model>.html (one file, the audio is inside it).

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };
const model = opt('--model', 'eleven_multilingual_v2');
const label = opt('--voice-label', 'Jessica');
const lang = opt('--lang', 'en');
const style = opt('--style', 'lively');
const outDir = path.resolve(opt('--out', path.join(ROOT, 'voice-clips')));
const dir = path.join(outDir, `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${model}`);
const die = (m) => { console.error('\n' + m + '\n'); process.exit(1); };

let man;
try { man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { die('No recordings in ' + dir + '\nCheck --model / --voice-label, or record a set first (scripts/gen-voice-clips.mjs).'); }
if (!(man.sets && man.sets[`${lang}|${style}`])) die(`The ${lang}|${style} set in ${dir} is not complete yet.`);

// The booth's planner, exactly as it is pasted into the booth page.
const sb = { Math, Array, Number, String, RegExp, Object };
vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'protected', 'src', 'sound', 'voice-host.js'), 'utf8'), sb);
const clipOf = (t) => man.clips[`${lang}|${style}|${t}`];
sb.VOICE_HOST_MEASURE = (t) => (clipOf(t) ? Math.max(1, clipOf(t).ms) : -1);      // like the booth: a line without a recording is never picked

const NUMS = vm.runInContext('VOICE_HOST_NUMS', sb)[lang];
const SCENARIOS = [
  { id: 'a', title: '4 photos, 5 s countdown (the usual strip)', shots: 4, firstSec: 5, sec: 5, between: 3000 },
  { id: 'b', title: '3 photos, 10 s countdown (longer host talk)', shots: 3, firstSec: 10, sec: 10, between: 3000 },
  { id: 'c', title: '2 photos, 15 s countdown (props and poses)', shots: 2, firstSec: 15, sec: 10, between: 4000 },
  { id: 'd', title: '1 photo, 7 s countdown', shots: 1, firstSec: 7, sec: 7, between: 0 }
];

function timeline(sc) {
  const ev = [];
  const add = (t, text, prosody, kind) => { if (text) ev.push({ t: Math.round(t), text, kind, rate: prosody && prosody.rate || 1, pitch: prosody && prosody.pitch || 1 }); };
  let t0 = 0, prevEnd = 0, lastSmileEnd = 0;
  for (let i = 0; i < sc.shots; i++) {
    const sec = i === 0 ? sc.firstSec : sc.sec, total = sec * 1000;
    const plan = sb.voiceHostPlanShot({ index: i, totalShots: sc.shots, totalSec: sec, retake: false, lang, style, countMode: '3', minStartDelayMs: Math.max(0, prevEnd - t0), tightAfter: i < sc.shots - 1 && sc.between <= 0 });
    if (plan.intro && total - (plan.intro.delayMs || 0) > 3200) add(t0 + (plan.intro.delayMs || 0), plan.intro.text, plan.intro.prosody, 'host');
    if (plan.mid && plan.mid.atLeftMs > 3400) add(t0 + total - plan.mid.atLeftMs, plan.mid.text, plan.mid.prosody, 'host');
    if (plan.preThree && plan.preThree.atLeftMs > 3200) add(t0 + total - plan.preThree.atLeftMs, plan.preThree.text, plan.preThree.prosody, 'host');
    [3, 2, 1].forEach((n) => add(t0 + total - (n * 1000 + 150), NUMS[n], sb.voiceHostProsody(style, 'num', n), 'number'));
    add(t0 + total, plan.smile.text, plan.smile.prosody, 'smile');
    const smileEnd = t0 + total + (clipOf(plan.smile.text) ? clipOf(plan.smile.text).ms : 800);
    lastSmileEnd = smileEnd; prevEnd = smileEnd;
    const next = t0 + total + 600 + sc.between;        // the photo is taken 0.6 s after "Pose", then the pause
    if (i < sc.shots - 1 && sc.between > 0) {
      const b = sb.voiceHostPlanBetween({ index: i, totalShots: sc.shots, nextTimerSec: sc.sec, pauseMs: Math.max(0, next - smileEnd - 150), tapMode: false, lang, style, countMode: '3' });
      if (b) { add(smileEnd + 150, b.text, b.prosody, 'reaction'); prevEnd = smileEnd + 150 + (clipOf(b.text) ? clipOf(b.text).ms : 900); }
    }
    t0 = next;
  }
  const done = sb.voiceHostPlanDone({ totalShots: sc.shots, skippedReview: false, lang, style });
  if (done) add(lastSmileEnd + 1500, done.text, done.prosody, 'wrap-up');
  return ev;
}

const clips = [], clipIdx = {};
const scenarios = SCENARIOS.map((sc) => {
  const events = timeline(sc);
  events.forEach((e) => {
    const c = clipOf(e.text);
    if (!c) die('Internal: no clip for "' + e.text + '"');
    if (!(c.file in clipIdx)) { clipIdx[c.file] = clips.length; clips.push('data:audio/mpeg;base64,' + fs.readFileSync(path.join(dir, c.file)).toString('base64')); }
    e.clip = clipIdx[c.file];
  });
  return { id: sc.id, title: sc.title, events };
});

const esc = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Natural voice: whole sessions</title>
<style>
 body{font:15px/1.45 system-ui,Segoe UI,sans-serif;margin:0;padding:24px;background:#faf9f7;color:#1c1c1c;max-width:900px}
 h1{font-size:20px;margin:0 0 4px} p.sub{margin:0 0 18px;color:#555}
 .card{background:#fff;border:1px solid #e4e0d8;border-radius:8px;padding:14px 16px;margin:0 0 16px}
 .card h2{font-size:15px;margin:0 0 8px}
 button{font:inherit;padding:6px 12px;border-radius:6px;border:1px solid #b9b2a3;background:#fff;cursor:pointer;margin:0 8px 8px 0}
 button.go{background:#1c1c1c;color:#fff;border-color:#1c1c1c} button:hover{opacity:.85}
 table{border-collapse:collapse;width:100%;font-size:13px} td{padding:3px 8px;border-top:1px solid #f0ece4} td.t{color:#777;width:56px;font-variant-numeric:tabular-nums}
 td.k{color:#999;width:80px} tr.now td{background:#fff3c4;font-weight:600}
</style></head><body>
<h1>Natural voice: whole sessions</h1>
<p class="sub">${esc(label).slice(1, -1)} · ${esc(model).slice(1, -1)} · ${lang} ${style}. The lines and their timing come from the booth's own planner. Play each session with the natural voice, then with your device voice. <span id="dev"></span></p>
<div id="cards"></div>
<script>
const CLIPS=${esc(clips)}, SCEN=${esc(scenarios)};
let ctx=null,buffers=null,sources=[],timers=[];
function stopAll(){timers.forEach(clearTimeout);timers=[];sources.forEach(s=>{try{s.stop()}catch(e){}});sources=[];try{speechSynthesis.cancel()}catch(e){};document.querySelectorAll('tr.now').forEach(r=>r.classList.remove('now'))}
async function load(){ if(buffers)return buffers; ctx=ctx||new (window.AudioContext||window.webkitAudioContext)();
 buffers=await Promise.all(CLIPS.map(async s=>{const ab=await (await fetch(s)).arrayBuffer();const b=await ctx.decodeAudioData(ab);const d=b.getChannelData(0);let i=0;while(i<d.length&&Math.abs(d[i])<0.02)i++;return{b:b,lead:i>=d.length?0:Math.max(0,(i-Math.round(b.sampleRate*0.006))/b.sampleRate)}}));return buffers}
function mark(id,i,t){timers.push(setTimeout(()=>{document.querySelectorAll('#'+id+' tr.now').forEach(r=>r.classList.remove('now'));const r=document.querySelector('#'+id+' tr[data-i="'+i+'"]');if(r)r.classList.add('now')},t))}
async function playNatural(sc){stopAll();const B=await load();await ctx.resume();const t0=ctx.currentTime+0.25;
 sc.events.forEach((e,i)=>{const s=ctx.createBufferSource(),g=ctx.createGain();s.buffer=B[e.clip].b;g.gain.value=0.9;s.connect(g);g.connect(ctx.destination);s.start(t0+e.t/1000,B[e.clip].lead);
  // a new line cuts the one before it, like the booth does
  sources.push(s);mark('s_'+sc.id,i,250+e.t)});
 // cut each line when the next begins
 sc.events.forEach((e,i)=>{const n=sc.events[i+1];if(n){try{sources[i].stop(t0+n.t/1000)}catch(x){}}})}
function bestVoice(){const v=speechSynthesis.getVoices().filter(x=>/^en([-_]|$)/i.test(x.lang));const sc=x=>(x.localService?60:0)+(/natural|neural|premium|enhanced|siri/i.test(x.name)?36:0)+(/google/i.test(x.name)?24:0)+(/aria|jenny|ava|emma|samantha|zoe|nicky|allison|karen|tessa|eva|zira|hazel|susan|serena|victoria|maya|cora/i.test(x.name)?32:0)+(/^en[-_]US$/i.test(x.lang)?8:0);return v.sort((a,b)=>sc(b)-sc(a))[0]||null}
function playDevice(sc){stopAll();const v=bestVoice();sc.events.forEach((e,i)=>{timers.push(setTimeout(()=>{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(e.text);if(v){u.voice=v;u.lang=v.lang}u.rate=e.rate;u.pitch=e.pitch;speechSynthesis.speak(u)},250+e.t));mark('s_'+sc.id,i,250+e.t)})}
const box=document.getElementById('cards');
SCEN.forEach(sc=>{const d=document.createElement('div');d.className='card';d.id='s_'+sc.id;
 d.innerHTML='<h2></h2><div class="b"></div><table></table>';d.querySelector('h2').textContent=sc.title;
 const b=d.querySelector('.b');
 [['Play natural voice',()=>playNatural(sc),'go'],['Play device voice',()=>playDevice(sc),''],['Stop',stopAll,'']].forEach(([t,f,c])=>{const x=document.createElement('button');x.textContent=t;if(c)x.className=c;x.onclick=f;b.appendChild(x)});
 const tb=d.querySelector('table');sc.events.forEach((e,i)=>{const r=document.createElement('tr');r.dataset.i=i;r.innerHTML='<td class="t"></td><td class="k"></td><td></td>';r.children[0].textContent=(e.t/1000).toFixed(1)+' s';r.children[1].textContent=e.kind;r.children[2].textContent=e.text;tb.appendChild(r)});
 box.appendChild(d)});
function dev(){const v=bestVoice();document.getElementById('dev').textContent=v?'(Device voice here: '+v.name+')':'(This browser has no device voice.)'}
if(window.speechSynthesis){speechSynthesis.onvoiceschanged=dev;dev()}
</script></body></html>`;

const file = path.join(outDir, `session-preview-${model}.html`);
fs.writeFileSync(file, html);
console.log(`\n${scenarios.length} sessions, ${scenarios.reduce((a, s) => a + s.events.length, 0)} cues, ${clips.length} different clips (${(html.length / 1048576).toFixed(1)} MB)`);
console.log('Listening page: ' + path.relative(ROOT, file) + '\n');
