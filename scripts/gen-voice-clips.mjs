#!/usr/bin/env node
// Voice countdown clips: turns the booth host's lines into natural ElevenLabs recordings (MP3) + a manifest.
//
// Why clips and not live speech: the countdown has to land on the beat (the word starts only 150 ms before the
// tick), must keep working on venue Wi-Fi that drops, and must not cost credits per guest or put the API key on
// booth devices. The lines are a fixed list, so they are recorded once, here, on a developer laptop.
//
// The lines come straight from protected/src/sound/voice-host.js (VOICE_HOST_LINES / VOICE_HOST_NUMS), so this
// script never goes out of date when a line is added there: run it again, only the new lines are recorded.
//
// The key is read ONLY from the ELEVENLABS_API_KEY environment variable. Never put it in a file or commit it.
//
//   node scripts/gen-voice-clips.mjs --list                      what would be recorded + the credit cost (no key needed)
//   node scripts/gen-voice-clips.mjs --sample                    a few clips + voice-clips/samples/compare.html to listen
//   node scripts/gen-voice-clips.mjs --yes --lang en --style lively      the full set for one language + style
//
// Options
//   --lang en|fil|both        default en
//   --style classic|lively|hype|all   default lively
//   --voice <voice id>        default Jessica (the same voice Phoebe uses)
//   --voice-label <name>      folder name for the voice, default Jessica
//   --model <id>              eleven_multilingual_v2 (default, best quality) | eleven_flash_v2_5 | eleven_turbo_v2_5
//   --format <id>             default mp3_44100_96
//   --out <dir>               default voice-clips (voice-clips/samples with --sample)
//   --secs 10,15,30,60        the "{sec} seconds" values to record for the long intro lines
//   --max-shots 6             the biggest shot count to record "photo 3 of 5" style lines for
//   --max-num 15              the biggest countdown number to record
//   --limit N                 stop after N new clips
//   --yes                     really spend credits (needed for anything but --sample)
//   --verbose                 with --list: print every line
//   --gender male|female      recorded with the voice, shown in Setup: "Natural voice (Liam, male)"
//   --publish                 copy the finished clips into public/voice/natural/ (what the booth downloads). No key needed.
//                             Only language + style sets that were recorded COMPLETE are switched on in the booth;
//                             a run with --limit, or a --sample run, never marks a set complete.
//   --voices a,b              with --publish: the voice folders to publish (names inside --out, e.g.
//                             jessica-eleven_flash_v2_5,liam-eleven_flash_v2_5). The first is the main voice (booths from before
//                             the second voice only know that one); the others are extra voices in the Setup list.
//   --default <name>          with --publish: the voice "Automatic" uses (e.g. liam). Default: the main voice.
//   --page                    rebuild voice-clips/samples/compare.html from the sample clips already recorded
//
// Timers: the long intro lines that say "{sec} seconds" are recorded for the --secs values only. A custom timer length
// that was not recorded simply gets a different line (the booth never mixes in the device voice for it).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST_SRC = path.join(ROOT, 'protected', 'src', 'sound', 'voice-host.js');
const API = 'https://api.elevenlabs.io/v1';
const JESSICA = 'cgSgspJ2msm6clMCkdW9';                 // same default voice as Phoebe (netlify/lib/support.mjs)
// Credits per character. The Flash and Turbo models cost half.
const MODELS = { eleven_multilingual_v2: 1, eleven_flash_v2_5: 0.5, eleven_turbo_v2_5: 0.5 };
const ROLES = ['solo', 'first', 'middle', 'halfway', 'penultimate', 'last', 'retake'];

// First guesses for how each style should sound. Lively/hype are looser (lower stability) and more expressive.
// `speed` is the ElevenLabs speed setting (0.7 - 1.2); numbers are kept a touch slower so they stay crisp on the beat.
const STYLE_SETTINGS = {
  classic: { stability: 0.6, similarity_boost: 0.8, style: 0.0, speed: 1.0, numSpeed: 1.0 },
  lively: { stability: 0.4, similarity_boost: 0.78, style: 0.3, speed: 1.05, numSpeed: 1.0 },
  hype: { stability: 0.3, similarity_boost: 0.75, style: 0.5, speed: 1.1, numSpeed: 1.05 }
};

function die(msg) { console.error('\n' + msg + '\n'); process.exit(1); }
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

function parseArgs(argv) {
  const o = {
    lang: 'en', style: 'lively', voice: JESSICA, voiceLabel: 'Jessica', model: 'eleven_multilingual_v2',
    format: 'mp3_44100_96', out: '', secs: [10, 15, 30, 60], maxShots: 6, maxNum: 15, limit: 0,
    list: false, sample: false, yes: false, verbose: false, voices: [], defaultVoice: '', gender: ''
  };
  const need = (i, name) => { if (i + 1 >= argv.length) die('Missing value for ' + name); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list' || a === '--dry-run') o.list = true;
    else if (a === '--sample') o.sample = true;
    else if (a === '--page') o.page = true;
    else if (a === '--publish') o.publish = true;
    else if (a === '--voices') o.voices = need(i++, a).split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--default') o.defaultVoice = need(i++, a);
    else if (a === '--gender') { o.gender = need(i++, a).toLowerCase(); if (!['male', 'female'].includes(o.gender)) die('--gender must be male or female'); }
    else if (a === '--publish-to') o.publishTo = need(i++, a);       // testing: publish somewhere other than public/voice/natural
    else if (a === '--yes') o.yes = true;
    else if (a === '--verbose') o.verbose = true;
    else if (a === '--lang') o.lang = need(i++, a);
    else if (a === '--style') o.style = need(i++, a);
    else if (a === '--voice') o.voice = need(i++, a);
    else if (a === '--voice-label') o.voiceLabel = need(i++, a);
    else if (a === '--model') o.model = need(i++, a);
    else if (a === '--format') o.format = need(i++, a);
    else if (a === '--out') o.out = need(i++, a);
    else if (a === '--secs') o.secs = need(i++, a).split(',').map(Number).filter((n) => n > 0);
    else if (a === '--max-shots') o.maxShots = Math.max(1, Number(need(i++, a)) || 6);
    else if (a === '--max-num') o.maxNum = Math.max(3, Math.min(15, Number(need(i++, a)) || 15));
    else if (a === '--limit') o.limit = Math.max(0, Number(need(i++, a)) || 0);
    else die('Unknown option ' + a + '\nSee the list of options at the top of scripts/gen-voice-clips.mjs');
  }
  if (!['en', 'fil', 'both'].includes(o.lang)) die('--lang must be en, fil or both');
  if (!['classic', 'lively', 'hype', 'all'].includes(o.style)) die('--style must be classic, lively, hype or all');
  if (!(o.model in MODELS)) die('--model must be one of: ' + Object.keys(MODELS).join(', '));
  if (!/^mp3_\d+_\d+$/.test(o.format)) die('--format must look like mp3_44100_96');
  o.langs = o.lang === 'both' ? ['en', 'fil'] : [o.lang];
  o.styles = o.style === 'all' ? ['classic', 'lively', 'hype'] : [o.style];
  o.kbps = Number(o.format.split('_')[2]);
  if (!o.out) o.out = path.join(ROOT, 'voice-clips', o.sample || o.page ? 'samples' : '');
  return o;
}

// The host's own word lists, loaded from the booth source so there is a single source of truth.
function loadHost() {
  const src = fs.readFileSync(HOST_SRC, 'utf8');
  return new Function(src + '\nreturn { LINES: VOICE_HOST_LINES, NUMS: VOICE_HOST_NUMS };')();
}

// ---- which shot / total / left numbers a line can be spoken with (mirrors voiceHostShotRole in voice-host.js) ----
function roleCombos(role, maxShots) {
  const out = [];
  const add = (shot, total) => out.push({ shot, total, left: Math.max(1, total - shot + 1) });
  if (role === 'solo') add(1, 1);
  else if (role === 'first') for (let t = 2; t <= maxShots; t++) add(1, t);
  else if (role === 'last') for (let t = 2; t <= maxShots; t++) add(t, t);
  else if (role === 'middle') for (let t = 3; t <= maxShots; t++) for (let s = 2; s < t; s++) add(s, t);
  else if (role === 'penultimate') for (let t = 4; t <= maxShots; t++) add(t - 1, t);
  else if (role === 'halfway') for (let t = 5; t <= maxShots; t++) add(Math.floor(t / 2) + 1, t);
  else for (let t = 1; t <= maxShots; t++) for (let s = 1; s <= t; s++) add(s, t);   // retake + anything else
  return out;
}

function expandTemplate(tpl, combos, secs) {
  const vars = new Set((String(tpl).match(/\{(\w+)\}/g) || []).map((x) => x.slice(1, -1)));
  if (!vars.size) return [tpl];
  const secList = vars.has('sec') ? secs : [null];
  const out = new Set();
  for (const c of combos) for (const s of secList) {
    out.add(tpl.replace(/\{(\w+)\}/g, (_, k) => (k === 'sec' ? s : (c[k] !== undefined ? c[k] : ''))));
  }
  return [...out];
}

// Every line the booth can say for the chosen language(s) + style(s). A "key" is lang|style|text: this is how the
// booth will look a clip up (it already knows the language, the style and the exact text it is about to say).
function buildSet(host, o) {
  const items = new Map();
  const add = (lang, style, text, kind, group) => {
    const key = `${lang}|${style}|${text}`;
    if (!items.has(key)) items.set(key, { key, lang, style, text, kind, group });
  };
  for (const lang of o.langs) for (const style of o.styles) {
    const nums = host.NUMS[lang];
    for (let n = 1; n <= o.maxNum; n++) if (nums[n]) add(lang, style, nums[n], 'num', 'num');
    const bank = host.LINES[lang] && host.LINES[lang][style];
    if (!bank) continue;
    for (const group of Object.keys(bank)) {
      const v = bank[group];
      if (Array.isArray(v)) {
        for (const t of v) for (const x of expandTemplate(t, roleCombos('retake', o.maxShots), o.secs)) add(lang, style, x, 'line', group);
        continue;
      }
      // A group split by shot role. voiceHostBucket() falls back halfway/penultimate -> middle, then -> first or solo.
      const byKey = {};
      for (const role of ROLES) {
        let key = null;
        if (v[role] && v[role].length) key = role;
        else if ((role === 'halfway' || role === 'penultimate') && v.middle && v.middle.length) key = 'middle';
        else key = v.first && v.first.length ? 'first' : (v.solo && v.solo.length ? 'solo' : null);
        if (key) (byKey[key] = byKey[key] || []).push(...roleCombos(role, o.maxShots));
      }
      for (const key of Object.keys(v)) {
        for (const t of v[key]) for (const x of expandTemplate(t, byKey[key] || [], o.secs)) add(lang, style, x, 'line', group + '/' + key);
      }
    }
  }
  return [...items.values()];
}

// A handful of lines to listen to before spending more: the countdown numbers, a lead-in that flows into the
// number ("... in" -> "Three"), the smile cue, a reaction and the wrap-up.
function buildSample(host, o) {
  const lang = o.langs[0], style = o.styles[0] === 'classic' ? 'lively' : o.styles[0];
  const bank = host.LINES[lang][style];
  const nums = host.NUMS[lang];
  const pick = (list, i) => (Array.isArray(list) && list.length ? list[Math.min(i, list.length - 1)] : null);
  const rows = [
    ['num', nums[3], 'num'], ['num', nums[2], 'num'], ['num', nums[1], 'num'],
    ['line', pick(bank.med && bank.med.first, 1), 'med/first'],
    ['line', pick(bank.med && bank.med.last, 0), 'med/last'],
    ['line', pick(bank.smile, 0), 'smile'],
    ['line', pick(bank.react, 0), 'react'],
    ['line', pick(bank.doneReview, 0), 'doneReview']
  ].filter((r) => r[1]);
  const items = rows.map(([kind, text, group]) => ({ key: `${lang}|${style}|${text}`, lang, style, text, kind, group, sample: true }));
  // The same lead-in with an ellipsis, to hear whether the voice then hangs on the word instead of finishing the sentence.
  const lead = pick(bank.med && bank.med.first, 1);
  if (lead && /\bin$/.test(lead)) {
    items.push({ key: `${lang}|${style}|${lead}#ellipsis`, lang, style, text: lead, say: lead + '...', kind: 'line', group: 'med/first', sample: true, variant: 'ellipsis' });
  }
  return items;
}

function sayText(it) {
  if (it.say) return it.say;
  return it.kind === 'num' && it.style !== 'classic' ? it.text + '!' : it.text;     // "Three!" lands with more energy than "Three"
}
function settingsFor(it) {
  const s = STYLE_SETTINGS[it.style] || STYLE_SETTINGS.lively;
  return { stability: s.stability, similarity_boost: s.similarity_boost, style: s.style, use_speaker_boost: true, speed: it.kind === 'num' ? s.numSpeed : s.speed };
}
function fileFor(it, o) {
  const h = crypto.createHash('sha1').update(JSON.stringify([sayText(it), o.voice, o.model, o.format, settingsFor(it)])).digest('hex').slice(0, 12);
  return `${it.lang}/${it.style}/${h}.mp3`;
}

// ---- ElevenLabs ----
async function elJson(apiKey, p) {
  const r = await fetch(API + p, { headers: { 'xi-api-key': apiKey, accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  let b = null; try { b = await r.json(); } catch { /* not json */ }
  return { status: r.status, body: b };
}
async function quotaLeft(apiKey) {
  try {
    const r = await elJson(apiKey, '/user/subscription');
    if (r.status !== 200) return null;
    return { tier: r.body.tier, left: Number(r.body.character_limit) - Number(r.body.character_count), limit: Number(r.body.character_limit) };
  } catch { return null; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class Fatal extends Error { }

async function speak(apiKey, it, o) {
  const url = `${API}/text-to-speech/${encodeURIComponent(o.voice)}?output_format=${o.format}`;
  const body = JSON.stringify({ text: sayText(it), model_id: o.model, voice_settings: settingsFor(it) });
  let last = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    let r;
    try {
      r = await fetch(url, { method: 'POST', headers: { 'xi-api-key': apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' }, body, signal: AbortSignal.timeout(45000) });
    } catch (e) { last = String(e && e.message || e); await sleep(1500 * attempt); continue; }
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length) throw new Error('empty audio');
      return buf;
    }
    let msg = 'HTTP ' + r.status;
    try { const j = await r.json(); const d = j && j.detail; msg = (d && (d.message || d.status)) || (typeof d === 'string' ? d : '') || msg; } catch { /* keep */ }
    last = msg;
    if (r.status === 429 || r.status >= 500) { await sleep(2000 * attempt); continue; }
    if ([401, 402, 403].includes(r.status) || /quota|credit|paid|plan/i.test(msg)) throw new Fatal(`ElevenLabs refused (${r.status}): ${msg}`);
    throw new Error(`${r.status}: ${msg}`);
  }
  throw new Error('gave up after 4 tries: ' + last);
}

// ---- manifest ----
function loadManifest(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { return null; }
}
function saveManifest(dir, m) {
  const clips = {};
  for (const k of Object.keys(m.clips).sort()) clips[k] = m.clips[k];
  m.clips = clips;
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 1) + '\n');
}

// Which language + style sets are complete: every line of the set has its clip on disk. Only a full run decides this.
function updateSets(man, items, dir, o) {
  man.sets = man.sets || {};
  for (const lang of o.langs) for (const style of o.styles) {
    const want = items.filter((it) => it.lang === lang && it.style === style);
    const key = `${lang}|${style}`;
    const all = want.length > 0 && want.every((it) => man.clips[it.key] && fs.existsSync(path.join(dir, man.clips[it.key].file)));
    if (all) man.sets[key] = { lines: want.length, secs: o.secs, maxShots: o.maxShots }; else delete man.sets[key];
  }
}

// Writes what the booth downloads: public/voice/natural/manifest.json (slim: key -> [file, ms]) + the MP3s of the complete sets.
function publish(o) {
  const names = o.voices.length ? o.voices : [`${slug(o.voiceLabel)}-${o.model}`];
  const voices = names.map((n) => {
    const dir = path.join(o.out, n);
    const man = loadManifest(dir);
    if (!man) die('No recordings in ' + path.relative(ROOT, dir) + ' (check the folder name, or --voice-label and --model).');
    const sets = Object.keys(man.sets || {});
    if (!sets.length) die('No complete set in ' + path.relative(ROOT, dir) + ' yet. Record one first (a full run, without --limit and without --sample).');
    return { n, dir, man, sets, id: slug(man.voice.label) };
  });
  if (new Set(voices.map((v) => v.id)).size !== voices.length) die('Two of the voices have the same name; give each its own --voice-label when recording.');
  const dest = o.publishTo ? path.resolve(o.publishTo) : path.join(ROOT, 'public', 'voice', 'natural');
  if (path.basename(dest) !== 'natural') die('The publish folder must be called "natural" (it is emptied first): ' + dest);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  let files = 0, bytes = 0;
  const build = (v) => {
    const out = { sets: {}, clips: {} };
    for (const s of v.sets) out.sets[s] = true;
    for (const [k, c] of Object.entries(v.man.clips)) {
      const [lang, style] = k.split('|');
      if (c.variant || !out.sets[`${lang}|${style}`]) continue;      // listening-test variants are never published
      out.clips[k] = [c.file, c.ms];
      const to = path.join(dest, c.file);
      if (!fs.existsSync(to)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(v.dir, c.file), to); files++; bytes += c.bytes; }
    }
    return out;
  };
  const main = voices[0];
  // The first voice stays at the top level exactly as before, so booths released before the second voice keep working.
  const slim = { v: 2, voice: main.man.voice.label, gender: main.man.voice.gender || '', model: main.man.model, built: new Date().toISOString().slice(0, 10), ...build(main) };
  if (voices.length > 1) slim.extra = voices.slice(1).map((v) => ({ id: v.id, label: v.man.voice.label, gender: v.man.voice.gender || '', model: v.man.model, ...build(v) }));
  if (o.defaultVoice) {
    const id = slug(o.defaultVoice);
    if (voices.slice(1).some((v) => v.id === id)) slim.default = id;
    else if (id !== main.id) die('--default ' + o.defaultVoice + ' is not one of the published voices (' + voices.map((v) => v.id).join(', ') + ').');
  }
  fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(slim));
  for (const v of voices) console.log(`  ${v.id}${v === main ? ' (main)' : ''}${slim.default === v.id ? ' (Automatic uses this)' : ''}: ${v.sets.join(', ')}  [${v.man.voice.gender || 'no gender set'}]`);
  console.log(`\nPublished ${voices.length} voice${voices.length > 1 ? 's' : ''}: ${files} clip files (${(bytes / 1048576).toFixed(1)} MB) + manifest.json in ${path.relative(ROOT, dest)}`);
  console.log('Deploy the website to switch the natural voice on in the booths (they pick it up on their next start).\n');
}

function summary(items, o) {
  const per = {};
  let chars = 0;
  for (const it of items) {
    const g = `${it.lang}/${it.style}`;
    per[g] = per[g] || { n: 0, chars: 0 };
    per[g].n++; per[g].chars += sayText(it).length; chars += sayText(it).length;
  }
  const mult = MODELS[o.model];
  return { per, chars, credits: Math.ceil(chars * mult), mult };
}

// ---- the listening page (sample runs): one self-contained file with the audio inside, device voice beside each clip ----
function buildComparePage(o) {
  const runs = [];
  for (const d of fs.readdirSync(o.out, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const m = loadManifest(path.join(o.out, d.name));
    if (!m) continue;
    const clips = {};
    for (const [k, c] of Object.entries(m.clips)) {
      if (!c.sample) continue;
      try { clips[k] = { text: c.text, say: c.say, group: c.group, variant: c.variant || '', ms: c.ms, src: 'data:audio/mpeg;base64,' + fs.readFileSync(path.join(o.out, d.name, c.file)).toString('base64') }; } catch { /* file missing */ }
    }
    if (Object.keys(clips).length) runs.push({ id: d.name, label: `${m.voice.label} · ${m.model}`, clips });
  }
  if (!runs.length) return null;
  const esc = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Voice countdown: natural voice vs device voice</title>
<style>
 body{font:15px/1.45 system-ui,Segoe UI,sans-serif;margin:0;padding:24px;background:#faf9f7;color:#1c1c1c;max-width:980px}
 h1{font-size:20px;margin:0 0 4px} p.sub{margin:0 0 18px;color:#555}
 table{border-collapse:collapse;width:100%;background:#fff;border:1px solid #e4e0d8;border-radius:8px}
 th,td{padding:8px 10px;border-bottom:1px solid #eee;text-align:left;vertical-align:middle}
 th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#666;background:#f4f1ea}
 td.t{font-weight:600} td.t small{display:block;font-weight:400;color:#777}
 button{font:inherit;padding:6px 12px;border-radius:6px;border:1px solid #b9b2a3;background:#fff;cursor:pointer}
 button:hover{background:#f1ede4} button.go{background:#1c1c1c;color:#fff;border-color:#1c1c1c}
 .demo{margin:18px 0;padding:14px;background:#fff;border:1px solid #e4e0d8;border-radius:8px}
 .demo h2{font-size:15px;margin:0 0 8px} .demo button{margin:0 8px 6px 0}
 #now{color:#777;margin-left:6px}
</style></head><body>
<h1>Voice countdown: natural voice vs device voice</h1>
<p class="sub">Press play on each line. The last column is the voice your own device would use today. <span id="devname"></span></p>
<div class="demo"><h2>Whole countdown, the way a guest hears it</h2>
 <div id="demos"></div><span id="now"></span></div>
<table><thead><tr><th>Line</th><th>Device voice</th><th id="heads"></th></tr></thead><tbody id="rows"></tbody></table>
<script>
const RUNS=${esc(runs)};
let audio=null,timers=[];
function stopAll(){timers.forEach(clearTimeout);timers=[];try{speechSynthesis.cancel()}catch(e){} if(audio){try{audio.pause()}catch(e){} audio=null}}
function playClip(run,key,onend){const c=run.clips[key];if(!c)return false;stopAll();audio=new Audio(c.src);if(onend)audio.onended=onend;audio.play();return true}
function bestVoice(){const v=speechSynthesis.getVoices().filter(x=>/^en([-_]|$)/i.test(x.lang));
 const score=x=>(x.localService?60:0)+(/natural|neural|premium|enhanced|siri/i.test(x.name)?36:0)+(/google/i.test(x.name)?24:0)+(/aria|jenny|ava|emma|samantha|zoe|nicky|allison|karen|tessa|eva|zira|hazel|susan|serena|victoria|maya|cora/i.test(x.name)?32:0)+(/^en[-_]US$/i.test(x.lang)?8:0);
 return v.sort((a,b)=>score(b)-score(a))[0]||null}
function say(text,rate,pitch,onend){const u=new SpeechSynthesisUtterance(text);const v=bestVoice();if(v){u.voice=v;u.lang=v.lang}u.rate=rate||1;u.pitch=pitch||1;if(onend)u.onend=onend;speechSynthesis.speak(u)}
function keyBy(run,pred){return Object.keys(run.clips).find(k=>pred(run.clips[k],k))}
const rows=document.getElementById('rows'),heads=document.getElementById('heads');
const allKeys=[];RUNS.forEach(r=>Object.keys(r.clips).forEach(k=>{if(!allKeys.includes(k))allKeys.push(k)}));
heads.textContent=RUNS.map(r=>r.label).join('   |   ');
const ORDER=['med/first','med/last','num','smile','react','doneReview'],NUM={three:0,two:1,one:2};
const rank=k=>{const c=RUNS.map(r=>r.clips[k]).find(Boolean);return ORDER.indexOf(c.group)*10+(c.variant?1:0)+(c.group==='num'?(NUM[c.text.toLowerCase()]||0):0)};
allKeys.sort((a,b)=>rank(a)-rank(b));
const short=id=>/flash/.test(id)?'Flash v2.5':/multilingual/.test(id)?'Multilingual v2':id;
allKeys.forEach(k=>{const first=RUNS.map(r=>r.clips[k]).find(Boolean);const tr=document.createElement('tr');
 const label=first.say&&first.say!==first.text?first.say:first.text;
 tr.innerHTML='<td class="t"></td><td></td><td></td>';tr.children[0].textContent=label;
 const b=document.createElement('button');b.textContent='Device';b.onclick=()=>{stopAll();say(first.text,1.1,1.08)};tr.children[1].appendChild(b);
 RUNS.forEach(r=>{const bb=document.createElement('button');bb.className='go';bb.textContent=r.clips[k]?short(r.id):'–';bb.disabled=!r.clips[k];bb.style.marginRight='8px';bb.onclick=()=>playClip(r,k);tr.children[2].appendChild(bb)});
 rows.appendChild(tr)});
function demoNatural(run){stopAll();const intro=keyBy(run,c=>c.group==='med/first'&&!c.variant),nums=Object.keys(run.clips).filter(k=>run.clips[k].group==='num'),smile=keyBy(run,c=>c.group==='smile');
 const find=n=>nums.find(k=>run.clips[k].text.toLowerCase()===n),three=find('three'),two=find('two'),one=find('one');if(!three||!two||!one){document.getElementById('now').textContent='needs the Three / Two / One clips';return}
 const lead=intro&&run.clips[intro].ms||0;let t=intro?lead+100:0;
 document.getElementById('now').textContent='playing...';
 if(intro)playClip(run,intro);
 [[three,0],[two,1000],[one,2000],[smile,3000]].forEach(([k,d])=>{if(k)timers.push(setTimeout(()=>{if(audio)audio.pause();audio=new Audio(run.clips[k].src);audio.play()},t+d))});
 timers.push(setTimeout(()=>document.getElementById('now').textContent='',t+4200))}
function demoDevice(){stopAll();document.getElementById('now').textContent='playing...';
 say('Get ready to smile in',1.12,1.1,()=>{timers.push(setTimeout(()=>{say('Three',1.06,1.08);timers.push(setTimeout(()=>{speechSynthesis.cancel();say('Two',1.08,1.13)},1000));timers.push(setTimeout(()=>{speechSynthesis.cancel();say('One',1.1,1.18)},2000));timers.push(setTimeout(()=>{speechSynthesis.cancel();say('Smile!',1.08,1.19);document.getElementById('now').textContent=''},3000))},100))})}
const demos=document.getElementById('demos');
const bd=document.createElement('button');bd.textContent='Play with device voice';bd.onclick=demoDevice;demos.appendChild(bd);
RUNS.forEach(r=>{const b=document.createElement('button');b.className='go';b.textContent='Play with '+r.label;b.onclick=()=>demoNatural(r);demos.appendChild(b)});
const stop=document.createElement('button');stop.textContent='Stop';stop.onclick=()=>{stopAll();document.getElementById('now').textContent=''};demos.appendChild(stop);
function showDev(){const v=bestVoice();document.getElementById('devname').textContent=v?'(Device voice here: '+v.name+')':'(This browser has no device voice.)'}
if(window.speechSynthesis){speechSynthesis.onvoiceschanged=showDev;showDev()}
</script></body></html>`;
  const file = path.join(o.out, 'compare.html');
  fs.writeFileSync(file, html);
  return file;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.page) {      // rebuild the listening page from the sample clips already recorded (no key, no credits)
    const page = buildComparePage(o);
    if (!page) die('No sample clips found in ' + o.out + '. Run with --sample first.');
    console.log('Listening page: ' + path.relative(ROOT, page));
    return;
  }
  if (o.publish || o.publishTo) { publish(o); return; }
  const host = loadHost();
  const items = o.sample ? buildSample(host, o) : buildSet(host, o);
  if (!items.length) die('Nothing to record for those options.');
  const s = summary(items, o);

  console.log(`\n${items.length} lines, ${s.chars} characters  ->  about ${s.credits} credits on ${o.model}` + (s.mult < 1 ? ' (half price model)' : ''));
  for (const [g, v] of Object.entries(s.per)) console.log(`  ${g.padEnd(12)} ${String(v.n).padStart(5)} lines  ${String(v.chars).padStart(6)} chars`);
  if (o.verbose) for (const it of items) console.log('  ' + it.key.replace(/^[^|]*\|[^|]*\|/, '') + (it.say ? '   [says: ' + it.say + ']' : ''));
  if (o.list) { console.log('\n(--list: nothing recorded)\n'); return; }

  const apiKey = String(process.env.ELEVENLABS_API_KEY || '').trim();
  if (!apiKey) die('ELEVENLABS_API_KEY is not set in this terminal.\n  PowerShell:  $env:ELEVENLABS_API_KEY = "your-key"   (this window only; never save it in a file)');
  if (!o.sample && !o.yes) die('This would spend about ' + s.credits + ' credits. Run again with --yes to go ahead (or --list to just look).');

  const dir = path.join(o.out, `${o.voiceLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${o.model}`);
  fs.mkdirSync(dir, { recursive: true });
  const man = loadManifest(dir) || { voice: { id: o.voice, label: o.voiceLabel }, model: o.model, format: o.format, kbps: o.kbps, clips: {} };
  man.voice = { id: o.voice, label: o.voiceLabel, gender: o.gender || (man.voice && man.voice.gender) || '' }; man.model = o.model; man.format = o.format; man.kbps = o.kbps;

  const todo = items.filter((it) => {
    const c = man.clips[it.key];
    return !(c && c.file === fileFor(it, o) && fs.existsSync(path.join(dir, c.file)));
  });
  console.log(`\n${items.length - todo.length} already recorded, ${todo.length} to record into ${path.relative(ROOT, dir)}`);

  const queue = o.limit ? todo.slice(0, o.limit) : todo;
  const need = Math.ceil(queue.reduce((a, it) => a + sayText(it).length, 0) * s.mult);
  const q = await quotaLeft(apiKey);
  if (q) {
    console.log(`Account: ${q.tier} plan, ${q.left} of ${q.limit} credits left this month. This run needs about ${need}.`);
    if (need > q.left) die(`Not enough credits left (${q.left}) for ${need}. Nothing was recorded. Try --limit, a half-price model (eleven_flash_v2_5), or a bigger plan.`);
  } else console.log('(Could not read the credit balance, carrying on.)');

  let done = 0, failed = 0;
  try {
    for (const it of queue) {
      let buf;
      try { buf = await speak(apiKey, it, o); }
      catch (e) { if (e instanceof Fatal) throw e; failed++; console.log(`  FAILED  ${it.key}  ${e.message}`); continue; }
      const file = fileFor(it, o);
      fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), buf);
      man.clips[it.key] = { text: it.text, say: sayText(it), kind: it.kind, group: it.group, file, bytes: buf.length, ms: Math.round(buf.length * 8 / (o.kbps * 1000) * 1000) };
      if (it.sample) man.clips[it.key].sample = true;
      if (it.variant) man.clips[it.key].variant = it.variant;
      saveManifest(dir, man);      // saved after every clip so a stopped run loses nothing
      done++;
      if (done % 10 === 0 || done === queue.length) console.log(`  ${done}/${queue.length}`);
    }
  } catch (e) {
    saveManifest(dir, man);
    die((e instanceof Fatal ? e.message : 'Stopped: ' + e.message) + `\n${done} clips were saved before it stopped; run again to carry on.`);
  }
  if (!o.sample && !o.limit) updateSets(man, items, dir, o);
  saveManifest(dir, man);
  console.log(`\nDone: ${done} recorded, ${failed} failed, ${items.length - todo.length} were already there.`);
  if (!o.sample) console.log('Complete sets in this voice folder: ' + (Object.keys(man.sets || {}).join(', ') || 'none yet') + '\nWhen you are happy: node scripts/gen-voice-clips.mjs --publish');
  if (o.sample) {
    const page = buildComparePage(o);
    if (page) console.log('Listening page: ' + path.relative(ROOT, page));
  }
  console.log('');
}

main().catch((e) => die(e && e.message ? e.message : String(e)));
