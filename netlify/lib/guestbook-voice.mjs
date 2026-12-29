import { createHash } from 'node:crypto';
import { guestbookVoiceStore } from './core.mjs';
import { getVoiceConfig, synthesizeElevenLabsSpeech } from './support.mjs';

// Ready-made voice lines for the video guestbook (Setup > Extras > Video guestbook > Voice prompts).
// Recorded once with ElevenLabs from Admin, kept in Blobs, then downloaded by booths. A booth never causes an ElevenLabs call, and words
// typed by a client never come here.
//   lines            the list, when it was changed in Admin (else DEFAULT_LINES)
//   clip/<key>       the MP3. <key> = <line>-<lang>-<f|m>-<hash of the words and the voice>, so new words need a new recording
export const VOICES = { f: { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica' }, m: { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam' } };
export const MODEL = 'eleven_multilingual_v2';
const LANGS = ['en', 'fil'], WHO = ['f', 'm'], MAX_LINES = 40, MAX_TEXT = 200;
const KEY_RE = /^[a-z0-9-]{1,30}-(en|fil)-(f|m)-[0-9a-f]{12}$/;

export const DEFAULT_LINES = [
  { id: 'hi-any', kind: 'hi', name: 'Any event', en: 'Welcome! Please leave us a message after the countdown.', fil: 'Welcome po! Mag-iwan po kayo ng mensahe pagkatapos ng countdown.' },
  { id: 'hi-wedding', kind: 'hi', name: 'Wedding', en: 'Welcome to our wedding! Please leave us a message after the countdown.', fil: 'Welcome po sa aming kasal! Mag-iwan po kayo ng mensahe para sa amin.' },
  { id: 'hi-birthday', kind: 'hi', name: 'Birthday', en: 'Welcome to the birthday party! Please leave a message for the celebrant.', fil: 'Welcome po sa birthday party! Mag-iwan po kayo ng mensahe para sa may kaarawan.' },
  { id: 'hi-debut', kind: 'hi', name: 'Debut', en: 'Welcome to my debut! Please leave me a message after the countdown.', fil: 'Welcome po sa aking debut! Mag-iwan po kayo ng mensahe para sa akin.' },
  { id: 'hi-christening', kind: 'hi', name: 'Christening', en: 'Welcome to the christening! Please leave a message for the baby and the family.', fil: 'Welcome po sa binyag! Mag-iwan po kayo ng mensahe para sa baby at sa pamilya.' },
  { id: 'hi-company', kind: 'hi', name: 'Company event', en: 'Welcome to our event! Please leave us a message after the countdown.', fil: 'Welcome po sa aming event! Mag-iwan po kayo ng mensahe para sa amin.' },
  { id: 'ty-phone', kind: 'ty', name: 'With a phone', en: 'Thank you for your message. Please hang up the phone.', fil: 'Salamat po sa inyong mensahe. Pakibaba na po ang telepono.' },
  { id: 'ty-party', kind: 'ty', name: 'Party', en: 'Thank you for your message! Enjoy the party.', fil: 'Salamat po sa inyong mensahe! Enjoy po sa party.' },
  { id: 'ty-any', kind: 'ty', name: 'Any event', en: 'Thank you! Your message means so much to us.', fil: 'Maraming salamat po! Mahalaga po sa amin ang inyong mensahe.' }
];

const words = (v, n) => String(v == null ? '' : v).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
export function cleanLines(list) {
  const seen = new Set(), out = [];
  for (const l of Array.isArray(list) ? list : []) {
    const id = String((l && l.id) || '');
    if (!/^(hi|ty)-[a-z0-9-]{1,24}$/.test(id) || seen.has(id)) continue;
    const line = { id, kind: id.slice(0, 2), name: words(l.name, 30) || 'Line', en: words(l.en, MAX_TEXT), fil: words(l.fil, MAX_TEXT) };
    if (!line.en && !line.fil) continue;
    seen.add(id); out.push(line);
    if (out.length >= MAX_LINES) break;
  }
  return out;
}
export function clipKey(line, lang, who) {
  return `${line.id}-${lang}-${who}-` + createHash('sha256').update(`${VOICES[who].id}|${MODEL}|${line[lang]}`).digest('hex').slice(0, 12);
}
export async function loadLines(store = guestbookVoiceStore()) {
  const saved = cleanLines((await store.get('lines', { type: 'json' }).catch(() => null))?.lines);
  return saved.length ? saved : DEFAULT_LINES;
}
async function recordedKeys(store) { return new Set((await store.list({ prefix: 'clip/' })).blobs.map((b) => b.key.slice(5))); }

// What booths and Admin see: the lines, and which recordings exist. missing = still to record.
export async function voiceList(store = guestbookVoiceStore()) {
  const [lines, have] = await Promise.all([loadLines(store), recordedKeys(store)]);
  const clips = {}, missing = [];
  for (const l of lines) for (const lang of LANGS) for (const who of WHO) {
    if (!l[lang]) continue;
    const key = clipKey(l, lang, who);
    if (have.has(key)) clips[`${l.id}-${lang}-${who}`] = key;
    else missing.push({ id: l.id, lang, who, chars: l[lang].length });
  }
  return { lines, clips, missing };
}
export async function saveLines(list, store = guestbookVoiceStore()) {
  const lines = cleanLines(list);
  if (!lines.length) throw new Error('Keep at least one line.');
  await store.setJSON('lines', { lines });
  const now = new Set(lines.flatMap((l) => LANGS.flatMap((g) => WHO.map((w) => clipKey(l, g, w)))));      // recordings of words that are gone
  for (const key of await recordedKeys(store)) if (!now.has(key)) await store.delete('clip/' + key).catch(() => {});
  return voiceList(store);
}
// Records ONE line (Admin asks for them one by one: a function has only a few seconds).
export async function recordLine({ id, lang, who }, { store = guestbookVoiceStore(), config, speak = synthesizeElevenLabsSpeech } = {}) {
  const line = (await loadLines(store)).find((l) => l.id === id);
  if (!line || !LANGS.includes(lang) || !WHO.includes(who) || !line[lang]) throw new Error('That line was not found. Reload the page.');
  const key = clipKey(line, lang, who);
  if (await store.get('clip/' + key, { type: 'arrayBuffer' })) return { key, chars: 0 };      // never pay twice for the same words
  const cfg = config || (await getVoiceConfig());
  if (!cfg.apiKey) throw new Error('No ElevenLabs API key saved yet. Add it under Phoebe Natural Voice first.');
  const r = await speak({ apiKey: cfg.apiKey, voiceId: VOICES[who].id, modelId: MODEL, text: line[lang] });
  await store.set('clip/' + key, r.audio);
  return { key, chars: r.chars };
}
export async function loadClip(key, store = guestbookVoiceStore()) {
  return KEY_RE.test(String(key || '')) ? store.get('clip/' + key, { type: 'arrayBuffer' }) : null;
}
