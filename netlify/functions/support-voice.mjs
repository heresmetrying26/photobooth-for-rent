import { safe, json, clientIp } from '../lib/core.mjs';
import {
  PHOEBE_GREETING,
  getVoiceConfig,
  cleanTextForSpeech,
  ttsCacheKey,
  loadCachedTts,
  saveCachedTts,
  checkVoiceRateLimit,
  synthesizeElevenLabsSpeech,
  loadSupportSession,
  tokenMatches
} from '../lib/support.mjs';

// Generates or serves cached natural ElevenLabs MP3 speech for Phoebe.
// Security: only speaks Phoebe's fixed greeting OR a verified assistant/team message
// belonging to the caller's session — never arbitrary user-supplied text.
export default safe(async (req, context) => {
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const vcfg = await getVoiceConfig();
  if (!vcfg.active) {
    return json({ error: 'Phoebe voice is not enabled right now.' }, 503);
  }

  const b = await req.json().catch(() => null);
  if (!b || typeof b !== 'object') {
    return json({ error: 'Invalid request body.' }, 400);
  }

  let rawText = '';
  const kind = String(b.kind || '').toLowerCase();

  if (kind === 'greeting') {
    rawText = PHOEBE_GREETING;
  } else {
    const sid = String(b.sessionId || '').trim();
    const stoken = String(b.sessionToken || '').trim();
    const mid = String(b.messageId || '').trim();
    const session = await loadSupportSession(sid);
    if (!session || !tokenMatches(session, stoken)) {
      return json({ error: 'Chat session not found.' }, 404);
    }
    const msg = (Array.isArray(session.messages) ? session.messages : []).find((m) => m && m.id === mid);
    if (!msg || (msg.role !== 'assistant' && msg.role !== 'admin')) {
      return json({ error: 'Message not found.' }, 404);
    }
    rawText = msg.text || '';
  }

  const speechText = cleanTextForSpeech(rawText);
  if (!speechText) {
    return json({ error: 'No spoken text in this message.' }, 400);
  }

  const cacheKey = ttsCacheKey(vcfg.voiceId, vcfg.modelId, speechText);
  const cached = await loadCachedTts(cacheKey).catch(() => null);
  if (cached) {
    return new Response(cached, {
      status: 200,
      headers: {
        'content-type': 'audio/mpeg',
        'cache-control': 'private, max-age=86400',
        'x-phoebe-cache': 'hit',
        'x-robots-tag': 'noindex, nofollow'
      }
    });
  }

  const ip = clientIp(req) || context.ip || 'unknown';
  const rate = await checkVoiceRateLimit(ip);
  if (rate.blocked) {
    return json({ error: rate.error }, 429);
  }

  try {
    const res = await synthesizeElevenLabsSpeech({
      apiKey: vcfg.apiKey,
      voiceId: vcfg.voiceId,
      modelId: vcfg.modelId,
      text: speechText
    });
    // Cache in Blobs so replays & repeated answers use 0 extra ElevenLabs credits.
    await saveCachedTts(cacheKey, res.audio).catch(() => {});
    return new Response(res.audio, {
      status: 200,
      headers: {
        'content-type': res.contentType,
        'cache-control': 'private, max-age=86400',
        'x-phoebe-cache': 'miss',
        'x-robots-tag': 'noindex, nofollow'
      }
    });
  } catch (err) {
    console.error('phoebe voice error:', err && err.message ? err.message : err);
    const isQuota = err && (err.status === 429 || /quota|limit|credit/i.test(String(err.message || '')));
    return json({
      error: isQuota
        ? 'Phoebe voice is resting right now (voice quota reached). You can still read all replies!'
        : 'Could not play voice right now.'
    }, isQuota ? 429 : 502);
  }
});

export const config = { path: '/api/support/voice' };
