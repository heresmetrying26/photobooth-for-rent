import { randomBytes } from 'node:crypto';
import { safe, json, clientIp, throttle, recordFail } from '../lib/core.mjs';
import {
  PHOEBE_GREETING,
  getSupportConfig,
  getVoiceConfig,
  cleanLine,
  cleanText,
  parseUploadedImages,
  decorateMessages,
  callGeminiSupport,
  shouldSuggestHuman,
  buildSystemInstruction,
  newSessionRecord,
  loadSupportSession,
  saveSupportSession,
  saveSupportImage,
  tokenMatches,
  checkSupportRateLimit,
  sendEscalationAlert,
  formatAiErrorRecord,
  MAX_IMAGES_PER_MSG,
  MAX_IMAGE_BYTES,
  MAX_MESSAGES_PER_SESSION
} from '../lib/support.mjs';

const ESC_RATE_LIMIT = 4;
const ESC_RATE_WINDOW = 30 * 60000;

export default safe(async (req, context) => {
  const cfg = await getSupportConfig();

  if (req.method === 'GET') {
    const vcfg = await getVoiceConfig();
    return json({
      ok: true,
      enabled: cfg.enabled,
      configured: cfg.configured,
      active: cfg.active,
      voiceActive: vcfg.active,
      greeting: PHOEBE_GREETING,
      avatar: '/assets/phoebe-avatar.jpg',
      messengerUrl: cfg.messengerUrl,
      maxImages: MAX_IMAGES_PER_MSG,
      maxImageBytes: MAX_IMAGE_BYTES
    });
  }

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const b = await req.json().catch(() => null);
  if (!b || typeof b !== 'object') {
    return json({ error: 'Invalid request body.' }, 400);
  }

  const action = String(b.action || 'send').toLowerCase();
  const ip = clientIp(req) || context.ip || 'unknown';
  const origin = process.env.URL || new URL(req.url).origin;

  if (action === 'history') {
    const sid = String(b.sessionId || '').trim();
    const stoken = String(b.sessionToken || '').trim();
    const session = await loadSupportSession(sid);
    if (!session || !tokenMatches(session, stoken)) {
      return json({ error: 'Chat session not found.' }, 404);
    }
    return json({
      ok: true,
      sessionId: session.id,
      status: session.status || 'open',
      humanTakeover: !!session.humanTakeover,
      escalatedAt: session.escalatedAt || null,
      clientName: session.clientName || '',
      clientContact: session.clientContact || '',
      clientCode: session.clientCode || '',
      messengerUrl: cfg.messengerUrl,
      messages: decorateMessages(session.id, session.messages)
    });
  }

  if (action === 'resume_ai') {
    const sid = String(b.sessionId || '').trim();
    const stoken = String(b.sessionToken || '').trim();
    const session = await loadSupportSession(sid);
    if (!session || !tokenMatches(session, stoken)) {
      return json({ error: 'Chat session not found.' }, 404);
    }
    session.humanTakeover = false;
    session.updatedAt = Date.now();
    await saveSupportSession(session);
    return json({ ok: true, humanTakeover: false });
  }

  if (action === 'escalate') {
    const escRate = await throttle('supesc', ip, ESC_RATE_LIMIT, ESC_RATE_WINDOW);
    if (escRate.blocked) {
      return json({ error: 'You already notified our team recently. You can also reach us directly on Messenger.', messengerUrl: cfg.messengerUrl }, 429);
    }

    let session = null;
    let sessionToken = String(b.sessionToken || '').trim();
    const sid = String(b.sessionId || '').trim();
    if (sid && sessionToken) {
      const existing = await loadSupportSession(sid);
      if (existing && tokenMatches(existing, sessionToken)) {
        session = existing;
      }
    }
    if (!session) {
      const created = newSessionRecord({
        pageUrl: b.pageUrl || '',
        userAgent: req.headers.get('user-agent') || '',
        clientName: b.name || b.clientName || '',
        clientContact: b.contact || b.clientContact || '',
        clientCode: b.code || b.clientCode || ''
      });
      session = created.session;
      sessionToken = created.token;
    }

    const name = cleanLine(b.name || b.clientName || '', 80);
    const contact = cleanLine(b.contact || b.clientContact || '', 120);
    const code = cleanLine(b.code || b.clientCode || '', 32).toUpperCase();
    const note = cleanText(b.note || '', 1200);

    if (name) session.clientName = name;
    if (contact) session.clientContact = contact;
    if (code) session.clientCode = code;
    if (note) {
      session.escalateNote = note;
      const last = session.messages[session.messages.length - 1];
      if (!last || last.text !== note) {
        session.messages.push({
          id: 'm_' + randomBytes(6).toString('hex'),
          role: 'user',
          text: note,
          at: Date.now(),
          images: []
        });
      }
    }

    session.status = 'escalated';
    session.escalatedAt = Date.now();
    session.updatedAt = Date.now();
    session.unread = true;

    await saveSupportSession(session);
    await recordFail(escRate);
    const emailed = await sendEscalationAlert(session, cfg, origin);

    return json({
      ok: true,
      sessionId: session.id,
      sessionToken,
      status: session.status,
      escalatedAt: session.escalatedAt,
      emailed,
      messengerUrl: cfg.messengerUrl,
      messages: decorateMessages(session.id, session.messages)
    });
  }

  if (action !== 'send') {
    return json({ error: 'Unknown action.' }, 400);
  }

  if (!cfg.enabled) {
    return json({
      error: 'AI Support is temporarily paused. Please message us on Messenger for help.',
      messengerUrl: cfg.messengerUrl
    }, 503);
  }
  if (!cfg.configured) {
    return json({
      error: 'AI Support is not configured yet. Please ask the site owner to add a Gemini API key in Admin → Settings, or message us on Messenger.',
      messengerUrl: cfg.messengerUrl
    }, 503);
  }

  const rate = await checkSupportRateLimit(ip);
  if (rate.blocked) {
    return json({ error: rate.error, messengerUrl: cfg.messengerUrl }, 429);
  }

  const userText = cleanText(b.message || '');
  const parsedImages = parseUploadedImages(b.images);
  if (!parsedImages.ok) {
    return json({ error: parsedImages.error }, 400);
  }
  const uploadedImages = parsedImages.images;

  if (!userText && !uploadedImages.length) {
    return json({ error: 'Please type your concern or attach a photo.' }, 400);
  }

  let session = null;
  let sessionToken = String(b.sessionToken || '').trim();
  const sid = String(b.sessionId || '').trim();
  if (sid && sessionToken) {
    const existing = await loadSupportSession(sid);
    if (existing && tokenMatches(existing, sessionToken)) {
      session = existing;
    }
  }
  if (!session) {
    const created = newSessionRecord({
      pageUrl: b.pageUrl || '',
      userAgent: req.headers.get('user-agent') || '',
      clientName: b.clientName || '',
      clientContact: b.clientContact || '',
      clientCode: b.clientCode || ''
    });
    session = created.session;
    sessionToken = created.token;
  } else {
    if (b.clientName) session.clientName = cleanLine(b.clientName, 80);
    if (b.clientContact) session.clientContact = cleanLine(b.clientContact, 120);
    if (b.clientCode) session.clientCode = cleanLine(b.clientCode, 32).toUpperCase();
    if (b.pageUrl && !session.pageUrl) session.pageUrl = cleanLine(b.pageUrl, 200);
  }

  if (session.messages.length >= MAX_MESSAGES_PER_SESSION) {
    return json({
      error: 'This conversation reached the maximum length. Tap "New chat" to continue or tap "Talk to a Human" for direct help.',
      sessionId: session.id,
      sessionToken,
      messengerUrl: cfg.messengerUrl
    }, 400);
  }

  const priorMessages = session.messages.slice();

  // Save uploaded photos to Netlify Blobs first.
  for (const img of uploadedImages) {
    await saveSupportImage(session.id, img);
  }

  const now = Date.now();
  const userMsg = {
    id: 'm_' + randomBytes(6).toString('hex'),
    role: 'user',
    text: userText,
    at: now,
    images: uploadedImages.map((im) => ({
      id: im.id,
      mime: im.mime,
      size: im.size,
      name: im.name
    }))
  };
  session.messages.push(userMsg);
  session.updatedAt = now;
  session.unread = true;
  if (session.status === 'resolved') session.status = 'open';

  // If a human admin explicitly took over this chat, record the client's reply without AI interrupting.
  if (session.humanTakeover) {
    await saveSupportSession(session);
    const decorated = decorateMessages(session.id, session.messages);
    return json({
      ok: true,
      sessionId: session.id,
      sessionToken,
      status: session.status,
      humanTakeover: true,
      suggestHuman: false,
      notice: 'Sent to our support team — a team member is currently handling this chat and will reply here.',
      userMessage: decorated[decorated.length - 1],
      replyMessage: null,
      messages: decorated,
      messengerUrl: cfg.messengerUrl
    });
  }

  const recentUserQuery = [
    ...priorMessages.filter((m) => m && m.role === 'user').slice(-2).map((m) => m.text || ''),
    userText
  ].filter(Boolean).join(' ');

  const systemInstruction = buildSystemInstruction({
    customPrompt: cfg.customPrompt,
    messengerUrl: cfg.messengerUrl,
    pageUrl: session.pageUrl,
    clientName: session.clientName,
    clientCode: session.clientCode,
    queryText: recentUserQuery
  });

  try {
    const canReuseInteraction = !session.lastInteractionModel || session.lastInteractionModel === cfg.model;
    const ai = await callGeminiSupport({
      apiKey: cfg.apiKey,
      model: cfg.model,
      systemInstruction,
      previousInteractionId: canReuseInteraction ? session.lastInteractionId : null,
      historyMessages: priorMessages,
      userText,
      images: uploadedImages
    });

    const replyMsg = {
      id: 'm_' + randomBytes(6).toString('hex'),
      role: 'assistant',
      text: ai.text,
      at: Date.now(),
      images: []
    };
    session.messages.push(replyMsg);
    session.lastAiError = null;
    if (ai.id) {
      session.lastInteractionId = ai.id;
      session.lastInteractionModel = ai.model || cfg.model;
    }
    session.updatedAt = replyMsg.at;
    await saveSupportSession(session);

    const decorated = decorateMessages(session.id, session.messages);
    return json({
      ok: true,
      sessionId: session.id,
      sessionToken,
      status: session.status,
      humanTakeover: false,
      suggestHuman: shouldSuggestHuman(userText, ai.text),
      userMessage: decorated[decorated.length - 2],
      replyMessage: decorated[decorated.length - 1],
      messages: decorated,
      messengerUrl: cfg.messengerUrl
    });
  } catch (err) {
    // Keep the client's message & photos saved (plus an admin-only error record) even if Gemini fails.
    session.lastAiError = formatAiErrorRecord(err, cfg.model);
    await saveSupportSession(session).catch(() => {});
    console.error('support ai error:', err && err.message ? err.message : err);
    const isQuota = err && (err.status === 429 || /quota|rate limit|resource_exhausted/i.test(String(err.message || '')));
    const isAuth = err && (err.status === 401 || err.status === 403 || /api key/i.test(String(err.message || '')));
    const friendly = isQuota
      ? 'AI Support is busy right now. Please try again in a minute, or tap "Talk to a Human" so our team can assist you.'
      : isAuth
        ? 'AI Support needs an updated API key from the site admin. Please tap "Talk to a Human" or message us on Messenger.'
        : 'Sorry, I had trouble answering right now. Your message and photos were saved — please try sending again or tap "Talk to a Human".';
    return json({
      error: friendly,
      sessionId: session.id,
      sessionToken,
      canEscalate: true,
      messengerUrl: cfg.messengerUrl,
      messages: decorateMessages(session.id, session.messages)
    }, isQuota ? 429 : 502);
  }
});

export const config = { path: '/api/support' };
