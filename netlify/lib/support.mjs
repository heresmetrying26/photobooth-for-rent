import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { supportStore, getSettings, sign, verifyToken, sendMail, throttle, recordFail } from './core.mjs';
import { buildSystemInstruction, DEFAULT_MESSENGER_URL } from './support-kb.mjs';

export const DEFAULT_SUPPORT_MODEL = 'gemini-3.5-flash-lite';
export const PHOEBE_GREETING = "I'm Phoebe, here 4 u! How can I help?";
export const DEFAULT_VOICE_ID = 'cgSgspJ2msm6clMCkdW9'; // Jessica — warm, bright, conversational female voice
export const DEFAULT_VOICE_MODEL = 'eleven_flash_v2_5'; // Ultra-fast (~75ms), English + Filipino/Tagalog, 50% fewer credits
export const ALLOWED_VOICE_MODELS = ['eleven_flash_v2_5', 'eleven_multilingual_v2', 'eleven_turbo_v2_5'];
export const MAX_TTS_CHARS = 1200;
const ELEVENLABS_BASE = 'https://api.elevenlabs.io/v1';
const VOICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const RECOMMENDED_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Recommended — fastest, vision & most reliable)' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Strongest vision; auto-falls back if busy)' },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon (Deep technical reasoning)' }
];
export const FALLBACK_MODELS = {
  'gemini-3.5-flash-lite': ['gemini-4-hydrogen'],
  'gemini-4-hydrogen': ['gemini-3.5-flash-lite', 'gemini-4-argon'],
  'gemini-4-argon': ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']
};

export const MAX_IMAGES_PER_MSG = 3;
export const MAX_IMAGE_BYTES = 1500000; // 1.5 MB per compressed photo
export const MAX_TEXT_CHARS = 2500;
export const MAX_MESSAGES_PER_SESSION = 40;
export const MAX_INDEX_ITEMS = 300;
export const IMG_TOKEN_MS = 2 * 3600000; // 2 hours

const INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const API_REVISION = '2026-05-20';
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SID_RE = /^sup_[a-f0-9]{16,32}$/;
const IMG_ID_RE = /^img_[a-f0-9]{12,24}$/;
const MODEL_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/i;

// Map any deprecated model string cleanly onto a current Interactions-API model.
export function normalizeSupportModel(raw) {
  const m = String(raw || '').trim();
  if (!m || !MODEL_RE.test(m)) return DEFAULT_SUPPORT_MODEL;
  const low = m.toLowerCase();
  if (/^gemini-(1\.5|2\.0|2\.5)-.*lite/i.test(low) || /^gemini-3\.1-flash-lite$/i.test(low)) {
    return 'gemini-3.5-flash-lite';
  }
  if (/^gemini-(1\.5|2\.0|2\.5|3\.5-flash$|3\.7-flash$|3\.8-flash$|3\.6-flash$|3-flash)/i.test(low)) {
    return DEFAULT_SUPPORT_MODEL;
  }
  return m;
}

export async function getSupportConfig(rawSettingsInput) {
  const s = rawSettingsInput || (await getSettings().catch(() => ({})));
  const adminKey = String(s.geminiApiKey || '').trim();
  const envKey = String(process.env.GEMINI_API_KEY || '').trim();
  const apiKey = adminKey || envKey;
  const source = adminKey ? 'admin' : (envKey ? 'netlify' : 'none');
  const model = normalizeSupportModel(s.supportModel || process.env.GEMINI_MODEL || DEFAULT_SUPPORT_MODEL);
  const enabled = s.supportEnabled !== false;
  const notifyEmail = String(s.supportNotifyEmail || process.env.ALERT_EMAIL || process.env.DIAG_MAIL_TO || 'photoboothforyou26@gmail.com').trim();
  const messengerUrl = cleanUrl(s.supportMessengerUrl) || DEFAULT_MESSENGER_URL;
  const customPrompt = String(s.supportCustomPrompt || '').trim().slice(0, 4000);
  return {
    apiKey,
    configured: !!apiKey,
    enabled,
    active: !!apiKey && enabled,
    source,
    keyLast4: apiKey.length > 4 ? apiKey.slice(-4) : '',
    model,
    notifyEmail,
    messengerUrl,
    customPrompt
  };
}

export function cleanUrl(u) {
  const s = String(u || '').trim();
  if (!s || s.length > 260) return '';
  if (/^https?:\/\/[^\s<>"']+$/i.test(s)) return s;
  return '';
}

export function cleanLine(v, max = 120) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function cleanText(v, max = MAX_TEXT_CHARS) {
  return String(v == null ? '' : v)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
}

export const hashToken = (token) => createHash('sha256').update(String(token || '')).digest('hex');

export function tokenMatches(session, token) {
  if (!session || !session.tokenHash || typeof token !== 'string' || !token) return false;
  const a = Buffer.from(hashToken(token), 'hex');
  const b = Buffer.from(String(session.tokenHash), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export const isValidSessionId = (id) => SID_RE.test(String(id || ''));
export const isValidImageId = (id) => IMG_ID_RE.test(String(id || ''));

// Verify magic bytes so only genuine JPEG / PNG / WebP images are stored or sent to Gemini.
function magicMatches(buf, mime) {
  if (!buf || buf.length < 12) return false;
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'image/webp') {
    return buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
      && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
  }
  return false;
}

export function parseUploadedImages(rawList) {
  if (!Array.isArray(rawList) || !rawList.length) return { ok: true, images: [] };
  if (rawList.length > MAX_IMAGES_PER_MSG) {
    return { ok: false, error: `Please attach up to ${MAX_IMAGES_PER_MSG} photos per message.` };
  }
  const out = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') return { ok: false, error: 'Invalid photo attachment.' };
    const dataUrl = String(item.dataUrl || '').trim();
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl);
    if (!m) return { ok: false, error: 'Photos must be JPG, PNG, or WebP.' };
    const mime = m[1];
    if (!ALLOWED_MIMES.has(mime)) return { ok: false, error: 'Unsupported photo format.' };
    const b64 = m[2].replace(/\s+/g, '');
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) {
      return { ok: false, error: 'One of the photos is too large (max 1.5 MB each).' };
    }
    if (!magicMatches(buf, mime)) {
      return { ok: false, error: 'One of the uploaded files does not appear to be a valid image.' };
    }
    out.push({
      id: 'img_' + randomBytes(8).toString('hex'),
      mime,
      base64: b64,
      buffer: buf,
      size: buf.length,
      name: cleanLine(item.name || 'photo.jpg', 60)
    });
  }
  return { ok: true, images: out };
}

export function signImageUrl(sid, imgId) {
  const token = sign({ t: 'supimg', sid, img: imgId, exp: Date.now() + IMG_TOKEN_MS });
  return '/api/support/image?t=' + encodeURIComponent(token);
}

export function verifyImageToken(token) {
  const p = verifyToken(token);
  if (!p || p.t !== 'supimg' || !isValidSessionId(p.sid) || !isValidImageId(p.img) || p.exp <= Date.now()) {
    return null;
  }
  return { sid: p.sid, img: p.img };
}

export function decorateMessages(sid, messages) {
  return (Array.isArray(messages) ? messages : []).map((m) => ({
    id: m.id,
    role: m.role,
    text: m.text || '',
    at: m.at || 0,
    images: (Array.isArray(m.images) ? m.images : []).map((im) => ({
      id: im.id,
      mime: im.mime,
      name: im.name || 'photo',
      size: im.size || 0,
      url: signImageUrl(sid, im.id)
    }))
  }));
}

// ---------- Gemini Interactions API ----------
export function extractInteractionText(data) {
  if (!data || typeof data !== 'object') return '';
  const chunks = [];
  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (!step || step.type !== 'model_output') continue;
      if (typeof step.text === 'string' && step.text.trim()) chunks.push(step.text);
      if (Array.isArray(step.content)) {
        for (const c of step.content) {
          if (c && c.type === 'text' && typeof c.text === 'string' && c.text) chunks.push(c.text);
        }
      }
    }
  }
  if (chunks.length) return chunks.join('').trim();
  if (typeof data.output_text === 'string' && data.output_text.trim()) return data.output_text.trim();
  if (Array.isArray(data.outputs)) {
    for (const o of data.outputs) {
      if (o && o.type === 'text' && typeof o.text === 'string') chunks.push(o.text);
      else if (o && Array.isArray(o.content)) {
        for (const c of o.content) {
          if (c && c.type === 'text' && typeof c.text === 'string') chunks.push(c.text);
        }
      }
    }
  }
  return chunks.join('').trim();
}

function buildFallbackHistoryPreamble(messages) {
  const prior = (Array.isArray(messages) ? messages : []).slice(-12);
  if (!prior.length) return '';
  const lines = prior.map((m) => {
    const who = m.role === 'user' ? 'Client' : (m.role === 'admin' ? 'PhotoBooth4U Human Support' : 'AI Support');
    const photoNote = m.images && m.images.length ? ` [attached ${m.images.length} photo${m.images.length > 1 ? 's' : ''}]` : '';
    return `${who}: ${(m.text || '').slice(0, 600)}${photoNote}`;
  });
  return `Earlier conversation summary:\n${lines.join('\n')}\n\nLatest client message:`;
}

export async function callGeminiSupport({
  apiKey,
  model = DEFAULT_SUPPORT_MODEL,
  systemInstruction,
  previousInteractionId = null,
  historyMessages = [],
  userText = '',
  images = [],
  fetchImpl = fetch,
  timeoutMs = 24000
}) {
  if (!apiKey) throw new Error('Gemini API key is not configured.');
  const safeModel = normalizeSupportModel(model);
  const candidates = [safeModel];
  for (const fb of (FALLBACK_MODELS[safeModel] || [DEFAULT_SUPPORT_MODEL])) {
    if (fb && !candidates.includes(fb)) candidates.push(fb);
  }

  const buildInput = (includePreamble) => {
    const blocks = [];
    let prompt = String(userText || '').trim();
    if (!prompt && images.length) {
      prompt = 'Please inspect the attached photo(s) of my concern and help me troubleshoot or answer what is shown.';
    }
    if (includePreamble) {
      const pre = buildFallbackHistoryPreamble(historyMessages);
      if (pre) prompt = `${pre}\n${prompt}`;
    }
    blocks.push({ type: 'text', text: prompt });
    for (const img of images) {
      blocks.push({
        type: 'image',
        mime_type: img.mime,
        data: img.base64
      });
    }
    return blocks;
  };

  const deadline = Date.now() + Math.max(4000, Number(timeoutMs) || 24000);

  const invoke = async (targetModel, prevId, includePreamble, attemptTimeoutMs) => {
    const payload = {
      model: targetModel,
      system_instruction: systemInstruction,
      input: buildInput(includePreamble),
      generation_config: { thinking_level: 'low' }
    };
    if (prevId) payload.previous_interaction_id = prevId;

    const r = await fetchImpl(INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
        'api-revision': API_REVISION
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(Math.max(3000, attemptTimeoutMs))
    });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = null; }
    return { ok: r.ok, status: r.status, data, rawText: text };
  };

  const isTransientStatus = (s) => s === 429 || s === 500 || s === 502 || s === 503 || s === 504;
  let lastErr = null;

  for (let i = 0; i < candidates.length; i++) {
    const targetModel = candidates[i];
    const hasMore = i < candidates.length - 1;
    const remaining = deadline - Date.now();
    if (remaining < 2500 && i > 0) break;

    // Reserve budget for a fallback model if the primary model hangs under high demand.
    const attemptBudget = hasMore
      ? Math.min(remaining, Math.max(9000, Math.floor((Number(timeoutMs) || 24000) * 0.45)))
      : Math.max(4000, remaining);

    const canReusePrev = i === 0 && !!previousInteractionId;
    try {
      let res = await invoke(targetModel, canReusePrev ? previousInteractionId : null, !canReusePrev && historyMessages.length > 0, attemptBudget);
      // If a stored previous_interaction_id expired (e.g. 24h free-tier retention) or was not found, retry statelessly with summary.
      if (!res.ok && canReusePrev && (res.status === 400 || res.status === 404)) {
        const left = deadline - Date.now();
        if (left >= 3000) {
          res = await invoke(targetModel, null, true, hasMore ? Math.min(left, attemptBudget) : left);
        }
      }

      if (!res.ok) {
        const msg = (res.data && res.data.error && res.data.error.message) || res.rawText.slice(0, 220) || `Gemini API HTTP ${res.status}`;
        const err = new Error(msg);
        err.status = res.status;
        lastErr = err;
        // Auth errors fail immediately; transient overload / 5xx / 429 fall back to the next healthy model.
        if (res.status === 401 || res.status === 403) throw err;
        if (hasMore && isTransientStatus(res.status)) continue;
        throw err;
      }

      const replyText = extractInteractionText(res.data);
      if (!replyText) {
        lastErr = new Error('AI returned an empty response. Please try again.');
        if (hasMore) continue;
        throw lastErr;
      }
      return {
        id: (res.data && res.data.id) || null,
        model: targetModel,
        text: replyText
      };
    } catch (err) {
      lastErr = err;
      if (err && (err.status === 401 || err.status === 403)) throw err;
      if (hasMore) continue;
      throw err;
    }
  }

  throw lastErr || new Error('AI support failed to respond.');
}

export async function testGeminiConnection({ apiKey, model = DEFAULT_SUPPORT_MODEL, fetchImpl = fetch }) {
  const t0 = Date.now();
  const res = await callGeminiSupport({
    apiKey,
    model,
    systemInstruction: 'Reply in 6 words or fewer confirming you are ready.',
    userText: 'Connection check.',
    fetchImpl,
    timeoutMs: 15000
  });
  return {
    ok: true,
    model: res.model,
    latencyMs: Date.now() - t0,
    reply: res.text.slice(0, 140)
  };
}

// Suggest highlighting "Talk to a Human" when the user or AI brings up account/payment/escalation needs.
const HUMAN_HINT_RE = /\b(talk to a human|human support|message us on messenger|facebook messenger|refund|lost device|stolen|change.*email|transfer.*code|payment confirmation|manual verification|send.*receipt|verify.*payment|free.*slot)\b/i;
export function shouldSuggestHuman(userText, replyText) {
  return HUMAN_HINT_RE.test(String(userText || '')) || HUMAN_HINT_RE.test(String(replyText || ''));
}

// ---------- Netlify Blobs persistence (support store) ----------
const INDEX_KEY = 'index';
const chatKey = (sid) => 'chat/' + sid;
const imgKey = (sid, imgId) => 'img/' + sid + '/' + imgId;

export async function listSupportIndex(store = supportStore()) {
  const ix = await store.get(INDEX_KEY, { type: 'json' });
  return (ix && Array.isArray(ix.items)) ? ix : { updatedAt: 0, items: [] };
}

export function formatAiErrorRecord(err, model = '') {
  const status = Number(err && err.status) || 0;
  const rawMsg = (err && err.message) ? String(err.message) : String(err || 'Unknown AI error');
  const redacted = rawMsg.replace(/AIza[A-Za-z0-9_-]{10,}/g, '[redacted-key]');
  return {
    at: Date.now(),
    status,
    model: cleanLine(model || '', 64),
    message: cleanLine(redacted, 240) || 'Unknown AI error'
  };
}

export function summaryOfSession(s) {
  const msgs = Array.isArray(s.messages) ? s.messages : [];
  const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
  const lastMsg = msgs[msgs.length - 1];
  const photoCount = msgs.reduce((n, m) => n + ((m.images && m.images.length) || 0), 0);
  const previewSrc = (lastUser && lastUser.text) || (lastMsg && lastMsg.text) || (photoCount ? '[Photo attached]' : '');
  return {
    id: s.id,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    status: s.status || 'open',
    humanTakeover: !!s.humanTakeover,
    clientName: s.clientName || '',
    clientContact: s.clientContact || '',
    clientCode: s.clientCode || '',
    pageUrl: s.pageUrl || '',
    preview: cleanLine(previewSrc, 130),
    msgCount: msgs.length,
    photoCount,
    escalatedAt: s.escalatedAt || null,
    unread: !!s.unread,
    lastAiError: s.lastAiError || null
  };
}

export async function saveSupportSession(session, store = supportStore()) {
  await store.setJSON(chatKey(session.id), session);
  const ix = await listSupportIndex(store);
  const summary = summaryOfSession(session);
  const next = [summary, ...ix.items.filter((x) => x && x.id !== session.id)]
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, MAX_INDEX_ITEMS);
  await store.setJSON(INDEX_KEY, { updatedAt: Date.now(), items: next });
  return summary;
}

export async function loadSupportSession(sid, store = supportStore()) {
  if (!isValidSessionId(sid)) return null;
  return await store.get(chatKey(sid), { type: 'json' });
}

export async function deleteSupportSession(sid, store = supportStore()) {
  if (!isValidSessionId(sid)) return false;
  const s = await loadSupportSession(sid, store);
  if (s && Array.isArray(s.messages)) {
    const deletions = [];
    for (const m of s.messages) {
      for (const im of (m.images || [])) {
        if (im && im.id) deletions.push(store.delete(imgKey(sid, im.id)).catch(() => {}));
      }
    }
    await Promise.all(deletions);
  }
  await store.delete(chatKey(sid)).catch(() => {});
  const ix = await listSupportIndex(store);
  const next = ix.items.filter((x) => x && x.id !== sid);
  await store.setJSON(INDEX_KEY, { updatedAt: Date.now(), items: next });
  return !!s;
}

export async function saveSupportImage(sid, img, store = supportStore()) {
  await store.set(imgKey(sid, img.id), img.buffer, {
    metadata: { mime: img.mime, name: img.name || 'photo', at: Date.now() }
  });
}

export async function loadSupportImage(sid, imgId, store = supportStore()) {
  if (!isValidSessionId(sid) || !isValidImageId(imgId)) return null;
  const entry = await store.getWithMetadata(imgKey(sid, imgId), { type: 'arrayBuffer' });
  if (!entry || !entry.data) return null;
  const mime = (entry.metadata && ALLOWED_MIMES.has(entry.metadata.mime)) ? entry.metadata.mime : 'image/jpeg';
  return { data: entry.data, mime };
}

export function newSessionRecord({ pageUrl = '', userAgent = '', clientName = '', clientContact = '', clientCode = '' } = {}) {
  const id = 'sup_' + randomBytes(10).toString('hex');
  const token = randomBytes(16).toString('hex');
  const now = Date.now();
  const session = {
    id,
    tokenHash: hashToken(token),
    createdAt: now,
    updatedAt: now,
    status: 'open',
    humanTakeover: false,
    clientName: cleanLine(clientName, 80),
    clientContact: cleanLine(clientContact, 120),
    clientCode: cleanLine(clientCode, 32).toUpperCase(),
    pageUrl: cleanLine(pageUrl, 200),
    userAgent: cleanLine(userAgent, 180),
    lastInteractionId: null,
    escalatedAt: null,
    escalateNote: '',
    adminNote: '',
    unread: true,
    lastAiError: null,
    messages: []
  };
  return { session, token };
}

export async function checkSupportRateLimit(ip) {
  const shortWin = await throttle('sup15', ip, 20, 15 * 60000);
  if (shortWin.blocked) return { blocked: true, error: 'You are sending messages very fast. Please wait a few minutes or message us on Messenger.' };
  const dayWin = await throttle('supday', ip, 60, 24 * 3600000);
  if (dayWin.blocked) return { blocked: true, error: 'Daily chat limit reached for this connection. Please use "Talk to a Human" or message us on Messenger.' };
  await Promise.all([recordFail(shortWin), recordFail(dayWin)]);
  return { blocked: false };
}

// ---------- Phoebe Voice (ElevenLabs TTS) ----------
export function normalizeVoiceId(raw) {
  const v = String(raw || '').trim();
  return VOICE_ID_RE.test(v) ? v : DEFAULT_VOICE_ID;
}

export function normalizeVoiceModel(raw) {
  const m = String(raw || '').trim();
  return ALLOWED_VOICE_MODELS.includes(m) ? m : DEFAULT_VOICE_MODEL;
}

export async function getVoiceConfig(rawSettingsInput) {
  const s = rawSettingsInput || (await getSettings().catch(() => ({})));
  const adminKey = String(s.elevenLabsApiKey || '').trim();
  const envKey = String(process.env.ELEVENLABS_API_KEY || '').trim();
  const apiKey = adminKey || envKey;
  const source = adminKey ? 'admin' : (envKey ? 'netlify' : 'none');
  const enabled = s.voiceEnabled !== false;
  const voiceId = normalizeVoiceId(s.elevenLabsVoiceId || process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE_ID);
  const modelId = normalizeVoiceModel(s.elevenLabsModel || process.env.ELEVENLABS_MODEL || DEFAULT_VOICE_MODEL);
  return {
    apiKey,
    configured: !!apiKey,
    enabled,
    active: !!apiKey && enabled,
    source,
    keyLast4: apiKey.length > 4 ? apiKey.slice(-4) : '',
    voiceId,
    modelId
  };
}

// Convert markdown / UI paths / currency into natural spoken text for ElevenLabs.
export function cleanTextForSpeech(raw, maxChars = MAX_TTS_CHARS) {
  let s = String(raw == null ? '' : raw);
  // Markdown links [label](url) -> label
  s = s.replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, '$1');
  // Strip raw https URLs and relative guide paths so TTS doesn't read slashes/dots
  s = s.replace(/https?:\/\/[^\s)]+/gi, '');
  s = s.replace(/(^|[\s(])\/(?:about-us|compare|faq|downloads|lifetime|printers|cameras|updates|agreement|keychain-guide|printer-test|camera-test|laptop-check|mac-check|ipad-debug|print-station|rush|support|features|how-to-[a-z0-9-]+)\/?/gi, '$1the guide link below');
  // Currency & dimensions
  s = s.replace(/₱\s*([\d,]+(?:\.\d+)?)/g, '$1 pesos');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)/gi, '$1 by $2');
  // UI arrows -> natural pause
  s = s.replace(/\s*(?:→|->|&rarr;)\s*/g, ', then ');
  // Plus/minus buttons -> spoken words
  s = s.replace(/(?:^|\s)\+(?=\s|$|\)|,|\.)/g, ' plus');
  s = s.replace(/(?:^|\s)[−](?=\s|$|\)|,|\.)/g, ' minus');
  // Remove markdown symbols & emojis
  s = s.replace(/[*_`~#]+/g, '');
  s = s.replace(/^\s*[-•]\s+/gm, '');
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '');
  // Normalize whitespace & newlines into pauses
  s = s.replace(/\n{2,}/g, '. ');
  s = s.replace(/\n/g, '. ');
  s = s.replace(/\s+/g, ' ').replace(/\.{2,}/g, '.').replace(/\s+([.,!?;:])/g, '$1').trim();
  if (s.length > maxChars) {
    const slice = s.slice(0, maxChars);
    const cut = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
    s = (cut > maxChars * 0.55 ? slice.slice(0, cut + 1) : slice.trim());
  }
  return s;
}

export function ttsCacheKey(voiceId, modelId, speechText) {
  return 'tts/' + createHash('sha256').update(`${voiceId}|${modelId}|${speechText}`).digest('hex').slice(0, 28);
}

export async function loadCachedTts(key, store = supportStore()) {
  const data = await store.get(key, { type: 'arrayBuffer' });
  return data || null;
}

export async function saveCachedTts(key, buffer, store = supportStore()) {
  await store.set(key, buffer, { metadata: { mime: 'audio/mpeg', at: Date.now() } });
}

export async function checkVoiceRateLimit(ip) {
  const shortWin = await throttle('supvox15', ip, 15, 15 * 60000);
  if (shortWin.blocked) return { blocked: true, error: 'Voice playback limit reached for now. Please wait a few minutes.' };
  const dayWin = await throttle('supvoxday', ip, 45, 24 * 3600000);
  if (dayWin.blocked) return { blocked: true, error: 'Daily voice limit reached for this connection.' };
  await Promise.all([recordFail(shortWin), recordFail(dayWin)]);
  return { blocked: false };
}

export async function synthesizeElevenLabsSpeech({
  apiKey,
  voiceId = DEFAULT_VOICE_ID,
  modelId = DEFAULT_VOICE_MODEL,
  text,
  fetchImpl = fetch,
  timeoutMs = 20000
}) {
  if (!apiKey) throw new Error('ElevenLabs API key is not configured.');
  const safeVoice = normalizeVoiceId(voiceId);
  const safeModel = normalizeVoiceModel(modelId);
  const speechText = cleanTextForSpeech(text);
  if (!speechText) throw new Error('Nothing to speak.');

  const url = `${ELEVENLABS_BASE}/text-to-speech/${encodeURIComponent(safeVoice)}?output_format=mp3_44100_128`;
  const r = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'content-type': 'application/json',
      'accept': 'audio/mpeg'
    },
    body: JSON.stringify({
      text: speechText,
      model_id: safeModel,
      voice_settings: {
        stability: 0.45,
        similarity_boost: 0.78,
        style: 0.15,
        use_speaker_boost: true
      }
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!r.ok) {
    const errTxt = await r.text().catch(() => '');
    let msg = `ElevenLabs HTTP ${r.status}`;
    try {
      const j = JSON.parse(errTxt);
      msg = (j && j.detail && (j.detail.message || j.detail)) || j.message || msg;
    } catch {}
    const err = new Error(String(msg).slice(0, 220));
    err.status = r.status;
    throw err;
  }

  const ab = await r.arrayBuffer();
  const audio = Buffer.from(ab);
  if (!audio.length) throw new Error('ElevenLabs returned empty audio.');
  return { audio, contentType: 'audio/mpeg', chars: speechText.length, voiceId: safeVoice, modelId: safeModel };
}

export async function listElevenLabsVoices({ apiKey, fetchImpl = fetch, timeoutMs = 15000 }) {
  if (!apiKey) throw new Error('ElevenLabs API key is not configured.');
  const r = await fetchImpl(`${ELEVENLABS_BASE}/voices`, {
    method: 'GET',
    headers: { 'xi-api-key': apiKey, 'accept': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await r.text().catch(() => '');
  let j = null;
  try { j = JSON.parse(text); } catch {}
  if (!r.ok) {
    const msg = (j && j.detail && (j.detail.message || j.detail)) || `ElevenLabs HTTP ${r.status}`;
    throw new Error(String(msg).slice(0, 200));
  }
  const voices = Array.isArray(j && j.voices) ? j.voices : [];
  return voices.map((v) => ({
    id: String(v.voice_id || ''),
    name: cleanLine(v.name || 'Unnamed voice', 60),
    category: cleanLine(v.category || '', 30),
    accent: cleanLine((v.labels && v.labels.accent) || '', 30),
    gender: cleanLine((v.labels && v.labels.gender) || '', 20),
    previewUrl: cleanUrl(v.preview_url || '')
  })).filter((v) => v.id);
}

export function countSupportIndex(items) {
  const list = Array.isArray(items) ? items : [];
  const counts = { all: list.length, escalated: 0, open: 0, resolved: 0, unread: 0 };
  for (const x of list) {
    if (!x) continue;
    if (x.status === 'escalated') counts.escalated++;
    else if (x.status === 'resolved') counts.resolved++;
    else counts.open++;
    if (x.unread) counts.unread++;
  }
  return counts;
}

// ---------- Escalation email ----------
const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function buildEscalationMail(session, origin) {
  const site = String(origin || 'https://photobooth4u.netlify.app').replace(/\/+$/, '');
  const adminLink = `${site}/admin.html#support=${encodeURIComponent(session.id)}`;
  const msgs = (Array.isArray(session.messages) ? session.messages : []).slice(-10);
  const photoCount = (Array.isArray(session.messages) ? session.messages : []).reduce((n, m) => n + ((m.images && m.images.length) || 0), 0);
  const who = session.clientName || session.clientContact || 'Website visitor';

  const subject = `[Support] ${who}${session.clientCode ? ' · ' + session.clientCode : ''}${photoCount ? ` (${photoCount} photo${photoCount > 1 ? 's' : ''})` : ''}`.slice(0, 150);

  const head = [
    'A PhotoBooth4U client asked to talk to a human from the AI Support Chat.',
    '',
    'Client: ' + (session.clientName || '(not given)'),
    'Contact (FB / Email / Phone): ' + (session.clientContact || '(not given)'),
    'Booking / License code: ' + (session.clientCode || '(not given)'),
    'Page: ' + (session.pageUrl || '/support/'),
    'Photos uploaded: ' + photoCount,
    session.escalateNote ? 'Client note: ' + session.escalateNote : '',
    '',
    'Open full chat & photos in Admin Inbox:',
    adminLink,
    '',
    '--- Recent messages ---'
  ].filter((x) => x !== undefined);

  const lines = msgs.map((m) => {
    const label = m.role === 'user' ? 'CLIENT' : (m.role === 'admin' ? 'ADMIN' : 'AI');
    const imgs = m.images && m.images.length ? ` [${m.images.length} photo(s)]` : '';
    return `${label}: ${(m.text || '').slice(0, 400)}${imgs}`;
  });

  const text = [...head, ...lines].join('\n').slice(0, 4900);

  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:640px;color:#1c1a1e;line-height:1.55;">
    <h2 style="margin:0 0 10px;color:#c93d27;">Client Support Request</h2>
    <p style="margin:0 0 12px;">A client tapped <b>Talk to a Human</b> in the AI Support Chat.</p>
    <table style="width:100%;border-collapse:collapse;background:#f6f1ea;border-radius:10px;margin:0 0 14px;font-size:14px;">
      <tr><td style="padding:8px 12px;font-weight:700;width:140px;">Client</td><td style="padding:8px 12px;">${escHtml(session.clientName || '(not given)')}</td></tr>
      <tr><td style="padding:8px 12px;font-weight:700;">Contact</td><td style="padding:8px 12px;">${escHtml(session.clientContact || '(not given)')}</td></tr>
      <tr><td style="padding:8px 12px;font-weight:700;">Code</td><td style="padding:8px 12px;">${escHtml(session.clientCode || '(not given)')}</td></tr>
      <tr><td style="padding:8px 12px;font-weight:700;">Page</td><td style="padding:8px 12px;">${escHtml(session.pageUrl || '/support/')}</td></tr>
      <tr><td style="padding:8px 12px;font-weight:700;">Photos</td><td style="padding:8px 12px;">${photoCount}</td></tr>
      ${session.escalateNote ? `<tr><td style="padding:8px 12px;font-weight:700;">Note</td><td style="padding:8px 12px;">${escHtml(session.escalateNote)}</td></tr>` : ''}
    </table>
    <p style="margin:0 0 16px;"><a href="${escHtml(adminLink)}" style="display:inline-block;background:#c93d27;color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:999px;">View chat &amp; photos in Admin Inbox &rarr;</a></p>
    <h3 style="margin:0 0 8px;font-size:15px;">Recent messages</h3>
    <div style="border:1px solid #e4dccf;border-radius:10px;padding:12px;background:#fff;font-size:13.5px;">
      ${msgs.map((m) => {
        const label = m.role === 'user' ? 'Client' : (m.role === 'admin' ? 'Admin' : 'AI Support');
        const color = m.role === 'user' ? '#c93d27' : (m.role === 'admin' ? '#1d6e60' : '#555');
        const imgs = m.images && m.images.length ? ` <em>[${m.images.length} photo(s) — view in Admin]</em>` : '';
        return `<p style="margin:0 0 8px;"><b style="color:${color};">${label}:</b> ${escHtml((m.text || '').slice(0, 500)).replace(/\n/g, '<br>')}${imgs}</p>`;
      }).join('')}
    </div>
  </div>`;

  return { subject, text, html };
}

export async function sendEscalationAlert(session, cfg, origin) {
  const to = String((cfg && cfg.notifyEmail) || '').trim();
  if (!to) return false;
  try {
    const mail = buildEscalationMail(session, origin);
    await Promise.race([
      sendMail({ to, ...mail }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('escalation mail timed out')), 8000))
    ]);
    return true;
  } catch (e) {
    console.error('support escalation mail', e.message);
    return false;
  }
}

export { buildSystemInstruction, DEFAULT_MESSENGER_URL };
