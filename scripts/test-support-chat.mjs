// End-to-end unit & integration tests for the AI Support Chatbot (Gemini Interactions API,
// photo validation/storage, signed image tokens, escalation email, rolling 30-day releases,
// auto-indexed live guides + live booth UI button map, and static HTML/JS syntax).
//
//   node scripts/test-support-chat.mjs      exit 1 on any failure
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

process.env.TOKEN_SECRET = process.env.TOKEN_SECRET || 'test-secret-key-for-support-chatbot-unit-tests-123456';

const {
  DEFAULT_SUPPORT_MODEL,
  normalizeSupportModel,
  parseUploadedImages,
  signImageUrl,
  verifyImageToken,
  extractInteractionText,
  callGeminiSupport,
  shouldSuggestHuman,
  newSessionRecord,
  tokenMatches,
  saveSupportSession,
  loadSupportSession,
  listSupportIndex,
  saveSupportImage,
  loadSupportImage,
  deleteSupportSession,
  countSupportIndex,
  buildEscalationMail,
  buildSystemInstruction,
  formatAiErrorRecord,
  summaryOfSession,
  PHOEBE_GREETING,
  cleanTextForSpeech,
  synthesizeElevenLabsSpeech,
  listElevenLabsVoices,
  ttsCacheKey,
  loadCachedTts,
  saveCachedTts
} = await import('../netlify/lib/support.mjs');

const {
  getRecentReleaseNotes,
  searchRelevantReleaseNotes,
  searchRelevantGuideSections,
  searchLiveUiControls,
  getLatestVersions
} = await import('../netlify/lib/support-kb.mjs');

const {
  GUIDE_SECTIONS,
  LIVE_UI_SECTIONS
} = await import('../netlify/lib/support-guides.mjs');

const { buildSupportGuidesModule } = await import('./build-support-kb.mjs');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  PASS:', name);
  } catch (err) {
    console.error('  FAIL:', name);
    console.error('   ', err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

// Minimal valid image headers (JPEG, PNG, WebP) for magic-byte validation tests
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const WEBP_BYTES = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);

function makeMockStore() {
  const map = new Map();
  return {
    async get(k, opts = {}) {
      if (!map.has(k)) return null;
      const v = map.get(k);
      if (opts.type === 'json') return JSON.parse(JSON.stringify(v.value));
      if (opts.type === 'arrayBuffer') return v.value;
      return v.value;
    },
    async getWithMetadata(k, opts = {}) {
      if (!map.has(k)) return null;
      const v = map.get(k);
      return { data: v.value, metadata: v.metadata || {} };
    },
    async set(k, val, opts = {}) {
      map.set(k, { value: val, metadata: opts.metadata || {} });
    },
    async setJSON(k, val) {
      map.set(k, { value: JSON.parse(JSON.stringify(val)), metadata: {} });
    },
    async delete(k) {
      map.delete(k);
    },
    _keys() { return [...map.keys()]; }
  };
}

console.log('Running AI Support Chatbot tests...');

await test('normalizeSupportModel preserves current models & upgrades deprecated models', () => {
  assert.equal(normalizeSupportModel(''), DEFAULT_SUPPORT_MODEL);
  assert.equal(normalizeSupportModel('gemini-4-hydrogen'), 'gemini-4-hydrogen');
  assert.equal(normalizeSupportModel('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(normalizeSupportModel('gemini-4-argon'), 'gemini-4-argon');
  assert.equal(normalizeSupportModel('gemini-2.5-flash'), DEFAULT_SUPPORT_MODEL);
  assert.equal(normalizeSupportModel('gemini-2.0-flash'), DEFAULT_SUPPORT_MODEL);
  assert.equal(normalizeSupportModel('gemini-1.5-pro'), DEFAULT_SUPPORT_MODEL);
  assert.equal(normalizeSupportModel('gemini-2.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(normalizeSupportModel('bad model with spaces!'), DEFAULT_SUPPORT_MODEL);
});

await test('parseUploadedImages accepts valid JPEG/PNG/WebP and blocks spoofing, SVG, and >3 photos', () => {
  const good = parseUploadedImages([
    { dataUrl: 'data:image/jpeg;base64,' + JPEG_BYTES.toString('base64'), name: 'printer.jpg' },
    { dataUrl: 'data:image/png;base64,' + PNG_BYTES.toString('base64'), name: 'error.png' },
    { dataUrl: 'data:image/webp;base64,' + WEBP_BYTES.toString('base64'), name: 'screen.webp' }
  ]);
  assert.equal(good.ok, true);
  assert.equal(good.images.length, 3);
  assert.equal(good.images[0].mime, 'image/jpeg');
  assert.equal(good.images[1].mime, 'image/png');
  assert.equal(good.images[2].mime, 'image/webp');

  const tooMany = parseUploadedImages([1, 2, 3, 4].map(() => ({
    dataUrl: 'data:image/jpeg;base64,' + JPEG_BYTES.toString('base64')
  })));
  assert.equal(tooMany.ok, false);

  const spoofed = parseUploadedImages([
    { dataUrl: 'data:image/jpeg;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64') }
  ]);
  assert.equal(spoofed.ok, false);

  const svg = parseUploadedImages([
    { dataUrl: 'data:image/svg+xml;base64,' + Buffer.from('<svg/>').toString('base64') }
  ]);
  assert.equal(svg.ok, false);
});

await test('signImageUrl & verifyImageToken enforce HMAC integrity and session/image format', () => {
  const { session } = newSessionRecord();
  const imgId = 'img_0123456789abcdef';
  const url = signImageUrl(session.id, imgId);
  const tok = new URL('https://example.com' + url).searchParams.get('t');
  const verified = verifyImageToken(tok);
  assert.deepEqual(verified, { sid: session.id, img: imgId });
  assert.equal(verifyImageToken(tok + 'tamper'), null);
  assert.equal(verifyImageToken('not-a-token'), null);
});

await test('extractInteractionText parses steps (thought + model_output) and output_text fallback', () => {
  const r1 = extractInteractionText({
    id: 'int_1',
    steps: [
      { type: 'thought', summary: 'internal reasoning' },
      { type: 'model_output', content: [{ type: 'text', text: 'Check your paper size.' }] }
    ]
  });
  assert.equal(r1, 'Check your paper size.');

  const r2 = extractInteractionText({ output_text: 'Fallback text answer' });
  assert.equal(r2, 'Fallback text answer');
});

await test('callGeminiSupport sends Interactions API multimodal payload & retries cleanly if previous_interaction_id expired', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, headers: init.headers, body });
    if (calls.length === 1 && body.previous_interaction_id === 'int_expired') {
      return new Response(JSON.stringify({ error: { message: 'Interaction not found' } }), { status: 404 });
    }
    return new Response(JSON.stringify({
      id: 'int_fresh_123',
      steps: [
        { type: 'model_output', content: [{ type: 'text', text: 'I see the Epson L8050 USB error in your screenshot. Try plain RGB mode.' }] }
      ]
    }), { status: 200 });
  };

  const res = await callGeminiSupport({
    apiKey: 'AIzaTestKey1234567890',
    model: 'gemini-4-hydrogen',
    systemInstruction: buildSystemInstruction({ pageUrl: '/printers/' }),
    previousInteractionId: 'int_expired',
    historyMessages: [{ role: 'user', text: 'Hi, using Android tablet' }],
    userText: 'Here is a photo of my screen',
    images: [{ mime: 'image/jpeg', base64: JPEG_BYTES.toString('base64') }],
    fetchImpl: mockFetch
  });

  assert.equal(calls.length, 2, 'should retry once without expired previous_interaction_id');
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1/interactions');
  assert.equal(calls[0].headers['x-goog-api-key'], 'AIzaTestKey1234567890');
  assert.equal(calls[0].headers['api-revision'], '2026-05-20');
  assert.equal(calls[0].body.model, 'gemini-4-hydrogen');
  assert.equal(calls[0].body.generation_config.thinking_level, 'low');
  assert.equal('temperature' in calls[0].body.generation_config, false);
  assert.equal(calls[0].body.input[1].type, 'image');
  assert.equal(calls[0].body.input[1].mime_type, 'image/jpeg');

  assert.equal(calls[1].body.previous_interaction_id, undefined);
  assert.match(calls[1].body.input[0].text, /Earlier conversation summary:/);
  assert.equal(res.id, 'int_fresh_123');
  assert.match(res.text, /Epson L8050/);
});

await test('callGeminiSupport falls back automatically on 503/timeout and fails fast on 401', async () => {
  const modelsTried = [];
  const bodies = [];
  const res = await callGeminiSupport({
    apiKey: 'AIzaTestKey1234567890',
    model: 'gemini-4-hydrogen',
    systemInstruction: 'Be concise.',
    previousInteractionId: 'int_old_hydrogen',
    historyMessages: [{ role: 'user', text: 'Earlier message' }],
    userText: 'How to use offline QR?',
    fetchImpl: async (_url, init) => {
      const b = JSON.parse(init.body);
      modelsTried.push(b.model);
      bodies.push(b);
      if (b.model === 'gemini-4-hydrogen') {
        return new Response(JSON.stringify({ error: { message: 'currently experiencing high demand' } }), { status: 503 });
      }
      return new Response(JSON.stringify({
        id: 'int_fb_1',
        steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Turn on Booth Wi-Fi in Setup -> 6 Share.' }] }]
      }), { status: 200 });
    }
  });
  assert.deepEqual(modelsTried, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.equal(bodies[1].previous_interaction_id, undefined, 'fallback model must not inherit previous_interaction_id');
  assert.match(bodies[1].input[0].text, /Earlier conversation summary:/);
  assert.equal(res.model, 'gemini-3.5-flash-lite');
  assert.match(res.text, /Booth Wi-Fi/);

  // 401 auth errors must NOT loop through fallback models
  let authAttempts = 0;
  await assert.rejects(() => callGeminiSupport({
    apiKey: 'AIzaBadKey',
    model: 'gemini-4-hydrogen',
    systemInstruction: 'Be concise.',
    userText: 'Hi',
    fetchImpl: async () => {
      authAttempts++;
      return new Response(JSON.stringify({ error: { message: 'API key invalid' } }), { status: 401 });
    }
  }), /API key invalid/);
  assert.equal(authAttempts, 1, '401 auth errors should fail fast without fallback');
});

await test('session + image store lifecycle and full deletion (no orphan images)', async () => {
  const store = makeMockStore();
  const { session, token } = newSessionRecord({ clientName: 'Maria', pageUrl: '/faq/' });
  assert.equal(tokenMatches(session, token), true);
  assert.equal(tokenMatches(session, 'wrong-token'), false);

  const parsed = parseUploadedImages([
    { dataUrl: 'data:image/png;base64,' + PNG_BYTES.toString('base64'), name: 'screen.png' }
  ]);
  const img = parsed.images[0];
  await saveSupportImage(session.id, img, store);

  session.messages.push({
    id: 'm_1',
    role: 'user',
    text: 'Printer error screenshot attached',
    at: Date.now(),
    images: [{ id: img.id, mime: img.mime, size: img.size, name: img.name }]
  });
  session.status = 'escalated';
  await saveSupportSession(session, store);

  const loaded = await loadSupportSession(session.id, store);
  assert.equal(loaded.clientName, 'Maria');
  const loadedImg = await loadSupportImage(session.id, img.id, store);
  assert.equal(loadedImg.mime, 'image/png');

  const ix = await listSupportIndex(store);
  assert.equal(ix.items.length, 1);
  assert.equal(ix.items[0].photoCount, 1);
  const counts = countSupportIndex(ix.items);
  assert.equal(counts.escalated, 1);
  assert.equal(counts.unread, 1);

  await deleteSupportSession(session.id, store);
  assert.equal(await loadSupportSession(session.id, store), null);
  assert.equal(await loadSupportImage(session.id, img.id, store), null);
  assert.equal((await listSupportIndex(store)).items.length, 0);
});

await test('buildEscalationMail escapes XSS and builds Admin deep link', () => {
  const { session } = newSessionRecord({
    clientName: '<b>Bad</b>',
    clientContact: 'test@example.com',
    clientCode: 'PB-1234-5678-9012'
  });
  session.messages.push({
    id: 'm_1',
    role: 'user',
    text: '<img src=x onerror=alert(1)> Need code reset',
    at: Date.now(),
    images: [{ id: 'img_abcdef123456', mime: 'image/jpeg', size: 100 }]
  });
  const mail = buildEscalationMail(session, 'https://photobooth4u.netlify.app');
  assert.match(mail.text, new RegExp(`/admin\\.html#support=${session.id}`));
  assert.equal(mail.html.includes('<img src=x'), false);
  assert.equal(mail.html.includes('&lt;b&gt;Bad&lt;/b&gt;'), true);
});

await test('shouldSuggestHuman flags account/payment escalation topics only', () => {
  assert.equal(shouldSuggestHuman('Can I get a refund or reset my lost device slot?', 'Sure'), true);
  assert.equal(shouldSuggestHuman('Hi', 'Please tap Talk to a Human so our team can confirm your payment.'), true);
  assert.equal(shouldSuggestHuman('How do I set 2x6 cut on HiTi?', 'Set 2-inch cut in printer preferences.'), false);
});

await test('auto-generated support-guides.mjs is fresh and indexes guides + live UI areas', () => {
  assert.ok(GUIDE_SECTIONS.length >= 100, `expected >=100 guide sections, got ${GUIDE_SECTIONS.length}`);
  assert.ok(LIVE_UI_SECTIONS.length >= 14, `expected >=14 live UI areas, got ${LIVE_UI_SECTIONS.length}`);
  assert.ok(GUIDE_SECTIONS.some((s) => s.pageUrl === '/how-to-setup/'), 'should index /how-to-setup/');
  assert.ok(GUIDE_SECTIONS.some((s) => s.url === '/how-to-print-dnp/#align'), 'should index /how-to-print-dnp/#align');
  assert.ok(LIVE_UI_SECTIONS.some((u) => u.id === 'step7_display'), 'should split Step 7 Display & lock');
  const existing = fs.readFileSync('netlify/lib/support-guides.mjs', 'utf8');
  const rebuilt = buildSupportGuidesModule().code;
  assert.equal(existing, rebuilt, 'netlify/lib/support-guides.mjs must match scripts/build-support-kb.mjs output');
});

await test('dynamic guide retrieval surfaces DNP #align + 2inch cut rules for English & Taglish queries', () => {
  const taglish = searchRelevantGuideSections('dnp 2x6 strip hindi pantay sa gitna at hindi nagcucut walang auto cut');
  assert.ok(taglish.some((s) => s.pageUrl === '/how-to-print-dnp/'), 'Taglish DNP query should pull /how-to-print-dnp/');
  assert.ok(taglish.some((s) => s.url === '/how-to-print-dnp/#align' || /2inch cut/i.test(s.text)), 'should include DNP #align or 2inch cut section');

  const prompt = buildSystemInstruction({
    queryText: 'my DNP DS-RX1 2x6 strips are off-center and not auto cutting',
    pageUrl: '/how-to-print-dnp/',
    now: Date.parse('2026-12-14T00:00:00Z')
  });
  assert.match(prompt, /RELEVANT OFFICIAL GUIDE SECTIONS/);
  assert.match(prompt, /https:\/\/photobooth4u\.netlify\.app\/how-to-print-dnp\/#align/);
  assert.match(prompt, /2inch cut/);
  assert.match(prompt, /PR \(4x6\) x 2/);
  assert.ok(prompt.length < 65000, `DNP system prompt should stay under 65 KB (got ${prompt.length} chars)`);
});

await test('Phoebe knows Offline Mode vs Online Mode: guide indexed per mode, gallery account, guest steps, link from the Offline QR guide', () => {
  const mine = GUIDE_SECTIONS.filter((s) => s.pageUrl === '/how-to-offline-online/');
  for (const id of ['setup', 'setup-share', 'guests-offline', 'guests-online', 'gallery-offline', 'gallery-online', 'checklist-offline', 'checklist-online']) {
    assert.ok(mine.some((s) => s.url === `/how-to-offline-online/#${id}`), `should index /how-to-offline-online/#${id}`);
  }
  // Every section names its mode in text (the page hides the other mode with CSS, so the index must not rely on that).
  for (const s of mine) assert.match(s.heading + ' ' + s.text, /Offline Mode|Online Mode/, `${s.url} must say which mode it is for`);
  assert.ok(mine.every((s) => !s.text.endsWith('…')), 'no section of the guide may be cut by the 2800-character index cap');

  const onlineGallery = searchRelevantGuideSections('saan makikita ng guests ang gallery sa online mode, where is my gallery account?');
  assert.ok(onlineGallery.some((s) => s.url === '/how-to-offline-online/#gallery-online'), 'gallery question should pull the Online Mode gallery section');
  const offlineGuests = searchRelevantGuideSections('offline mode guests join booth wifi then stay connected and scan photo qr');
  assert.ok(offlineGuests.some((s) => s.pageUrl === '/how-to-offline-online/'), 'offline guest-flow question should pull the new guide');

  const prompt = buildSystemInstruction({
    queryText: 'what is the difference between offline mode and online mode and where do my guests open the gallery?',
    now: Date.parse('2026-12-14T00:00:00Z')
  });
  assert.match(prompt, /https:\/\/photobooth4u\.netlify\.app\/how-to-offline-online\//);
  assert.match(prompt, /Offline Mode vs Online Mode/);
  assert.match(prompt, /Stay Connected/);
  assert.match(prompt, /one Photo QR/);
  assert.match(prompt, /photobooth4u\.netlify\.app\/myaccount\//);
  assert.match(prompt, /Your events/);
  assert.match(prompt, /Web dashboard/);
  assert.match(prompt, /7 days/);
  assert.match(prompt, /PayMongo QR/);
  assert.ok(prompt.length < 65000, `Offline/Online system prompt should stay under 65 KB (got ${prompt.length} chars)`);

  const qr = fs.readFileSync('public/how-to-offline-qr/index.html', 'utf8');
  assert.match(qr, /href="\/how-to-offline-online\/"/, 'Offline QR guide should link to the Offline vs Online guide');
  const page = fs.readFileSync('public/how-to-offline-online/index.html', 'utf8');
  assert.match(page, /data-tab="offline"/);
  assert.match(page, /data-tab="online"/);
  assert.match(page, /data-tab="both"/);
});

await test('dynamic live UI retrieval pinpoints exact controls from booth.src.html for button queries', () => {
  const mirrorHits = searchLiveUiControls('where is the mirror camera button? baliktad live view');
  assert.ok(mirrorHits.some((u) => u.id === 'step4'), 'mirror query should hit Setup → 3 Camera (step4)');

  const lockHits = searchLiveUiControls('where is lock booth 4-digit pin and rotate 90?');
  assert.ok(lockHits.some((u) => u.id === 'step7_display'), 'lock/pin query should hit Setup → 7 Session → Display & lock');

  const syncHits = searchLiveUiControls('where is share settings with my other devices or app updates?');
  assert.ok(syncHits.some((u) => u.id === 'step6'), 'sync/updates query should hit Setup → 6 Share (step6)');

  const qrPrintHits = searchLiveUiControls('where is scan laptop qr and print edge test?');
  assert.ok(qrPrintHits.some((u) => u.id === 'printSection'), 'Scan Laptop QR / edge test should hit printSection');

  const prompt = buildSystemInstruction({
    queryText: 'where is Mirror the live view, Scan Laptop QR, and Print alignment & edges?',
    now: Date.parse('2026-12-14T00:00:00Z')
  });
  assert.match(prompt, /LIVE APP BUTTONS & CONTROLS MATCHING THIS QUESTION/);
  assert.match(prompt, /Mirror the live view/);
  assert.match(prompt, /Scan Laptop QR/);
  assert.ok(prompt.length < 65000, `Button query prompt should stay under 65 KB (got ${prompt.length} chars)`);
});

await test('rolling 30-day release knowledge, button map, and print edges/scaling retrieval', () => {
  const refNow = Date.parse('2026-12-14T00:00:00Z');
  const recent = getRecentReleaseNotes(30, refNow);
  assert.ok(recent.length > 0, 'should include notes from the last 30 days');
  const cutoff = refNow - 30 * 86400000;
  for (const n of recent) {
    const t = Date.parse(n.date + 'T00:00:00Z');
    assert.ok(t >= cutoff, `note ${n.date} should be within 30 days`);
  }

  const vers = getLatestVersions();
  assert.ok(vers.desktop, 'should report latest desktop version');
  // Same as the shared version, or ahead of it after a Windows-only release (1.1.204), never behind it.
  const newer = (x, y) => x.split('.').map(Number).reduce((d, n, i) => d || n - (Number(y.split('.')[i]) || 0), 0);
  assert.ok(newer(vers.windows, vers.desktop) >= 0, `Windows latest version must not be stuck on an older Windows-only release (${vers.windows} < ${vers.desktop})`);
  assert.ok(vers.android, 'should report latest android version');

  const kbPrompt = buildSystemInstruction({
    queryText: 'how do I add auto text print number to my Canva frame, use whole event 360 QR, and do updates install automatically?',
    now: Date.parse('2026-12-16T08:00:00Z')
  });
  assert.match(kbPrompt, /Edit design → Auto text/);
  assert.match(kbPrompt, /Copy to all frames/);
  assert.match(kbPrompt, /In front of frame/);
  assert.match(kbPrompt, /manual-only/);
  assert.match(kbPrompt, /Open installer/);
  assert.match(kbPrompt, /Whole event/);
  assert.match(kbPrompt, /Two GIFs/);
  assert.match(kbPrompt, /Panasonic Lumix/);
  assert.match(kbPrompt, /Find Wi-Fi printers/);
  assert.match(kbPrompt, /Check Printer & QR Ready/);
  assert.ok(kbPrompt.length < 65000, `1.1.192 KB prompt should stay under 65 KB (got ${kbPrompt.length} chars)`);

  const edgeMatches = searchRelevantReleaseNotes('my 2x6 strip print has white lines on the edge and middle cut is uneven, where is scale?', { days: 30, now: refNow });
  assert.ok(edgeMatches.some((n) => /middle cut|print alignment|edge/i.test(n.title)), 'should retrieve edge/alignment/middle cut release notes');

  const prompt = buildSystemInstruction({
    queryText: 'where is the button for scaling, white lines on edges, and middle cut?',
    customPrompt: 'Extra store announcement '.repeat(120),
    now: refNow
  });
  assert.match(prompt, /Print alignment & edges/);
  assert.match(prompt, /Middle cut/);
  assert.match(prompt, /Print edge test/);
  assert.match(prompt, /ROLLING LAST 30 DAYS OF RELEASES/);
  assert.ok(prompt.length < 65000, `worst-case system prompt should stay under 65 KB (got ${prompt.length} chars)`);
});

await test('Phoebe avatar asset and ElevenLabs TTS speech cleaning, synthesis, caching & voice list', async () => {
  const av = fs.readFileSync('public/assets/phoebe-avatar.jpg');
  assert.ok(av.length > 5000 && av.length < 100000, `avatar should be optimized (got ${av.length} bytes)`);
  assert.equal(av[0], 0xff);
  assert.equal(av[1], 0xd8);

  const spoken = cleanTextForSpeech('🎉 Go to **Setup → 4 Printer** for 2×6 strips! Price is ₱4,999. See /how-to-print-hiti/ or [FAQ](https://photobooth4u.netlify.app/faq/).');
  assert.match(spoken, /Setup, then 4 Printer/);
  assert.match(spoken, /2 by 6/);
  assert.match(spoken, /4,999 pesos/);
  assert.match(spoken, /the guide link below/);
  assert.equal(spoken.includes('**'), false);
  assert.equal(spoken.includes('https://'), false);

  let ttsReq = null;
  const fakeMp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]);
  const ttsRes = await synthesizeElevenLabsSpeech({
    apiKey: 'sk_test_eleven_1234567890',
    voiceId: 'cgSgspJ2msm6clMCkdW9',
    modelId: 'eleven_flash_v2_5',
    text: PHOEBE_GREETING,
    fetchImpl: async (url, init) => {
      ttsReq = { url, headers: init.headers, body: JSON.parse(init.body) };
      return new Response(fakeMp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    }
  });
  assert.match(ttsReq.url, /\/v1\/text-to-speech\/cgSgspJ2msm6clMCkdW9\?output_format=mp3_44100_128$/);
  assert.equal(ttsReq.headers['xi-api-key'], 'sk_test_eleven_1234567890');
  assert.equal(ttsReq.body.model_id, 'eleven_flash_v2_5');
  assert.equal(ttsRes.audio.length, fakeMp3.length);

  const store = makeMockStore();
  const cKey = ttsCacheKey(ttsRes.voiceId, ttsRes.modelId, PHOEBE_GREETING);
  await saveCachedTts(cKey, ttsRes.audio, store);
  const hit = await loadCachedTts(cKey, store);
  assert.ok(hit && hit.length === fakeMp3.length);

  const voices = await listElevenLabsVoices({
    apiKey: 'sk_test_eleven_1234567890',
    fetchImpl: async () => new Response(JSON.stringify({
      voices: [{ voice_id: 'v_abc12345', name: 'Phoebe Custom', category: 'cloned', labels: { accent: 'filipino', gender: 'female' } }]
    }), { status: 200 })
  });
  assert.equal(voices.length, 1);
  assert.equal(voices[0].name, 'Phoebe Custom');
  assert.equal(voices[0].accent, 'filipino');
});

await test('client HTML inline scripts, floating widget JS, and /how-to-setup/ guide are valid', () => {
  const widgetJs = fs.readFileSync('public/assets/support-widget.js', 'utf8');
  new vm.Script(widgetJs, { filename: 'public/assets/support-widget.js' });

  for (const htmlFile of ['public/support/index.html', 'public/admin.html', 'public/how-to-setup/index.html']) {
    const html = fs.readFileSync(htmlFile, 'utf8');
    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length > 0, `${htmlFile} should have script tags`);
    scripts.forEach((m, idx) => {
      if (m[1].trim()) {
        new vm.Script(m[1], { filename: `${htmlFile}#script${idx}` });
      }
    });
  }

  // Validate internal #anchors and balanced section/details tags in public/how-to-setup/index.html
  const setupHtml = fs.readFileSync('public/how-to-setup/index.html', 'utf8');
  const ids = new Set([...setupHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const hrefs = [...setupHtml.matchAll(/\bhref="#([^"]+)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 10, '/how-to-setup/ should have TOC anchors');
  for (const h of hrefs) {
    assert.ok(ids.has(h), `/how-to-setup/ broken internal anchor #${h}`);
  }
  for (const tag of ['section', 'details', 'table', 'main']) {
    const open = (setupHtml.match(new RegExp(`<${tag}\\b`, 'gi')) || []).length;
    const close = (setupHtml.match(new RegExp(`</${tag}>`, 'gi')) || []).length;
    assert.equal(open, close, `/how-to-setup/ unbalanced <${tag}> (${open} vs ${close})`);
  }
  assert.match(setupHtml, /support-widget\.js/, '/how-to-setup/ should include the floating AI support widget');

  // Validate internal #anchors, balanced tags & widget include in public/how-to-onsite-studio/index.html
  const studioHtml = fs.readFileSync('public/how-to-onsite-studio/index.html', 'utf8');
  const sIds = new Set([...studioHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const sHrefs = [...studioHtml.matchAll(/\bhref="#([^"]+)"/g)].map((m) => m[1]);
  assert.ok(sHrefs.length >= 4, '/how-to-onsite-studio/ should have TOC/hero anchors');
  for (const h of sHrefs) {
    assert.ok(sIds.has(h), `/how-to-onsite-studio/ broken internal anchor #${h}`);
  }
  for (const tag of ['section', 'table', 'main', 'ol']) {
    const open = (studioHtml.match(new RegExp(`<${tag}\\b`, 'gi')) || []).length;
    const close = (studioHtml.match(new RegExp(`</${tag}>`, 'gi')) || []).length;
    assert.equal(open, close, `/how-to-onsite-studio/ unbalanced <${tag}> (${open} vs ${close})`);
  }
  assert.match(studioHtml, /support-widget\.js/, '/how-to-onsite-studio/ should include the floating AI support widget');
});

await test('Phoebe retrieval handles on-site studio & specialty tutorials without unrelated brand/360 pollution', () => {
  const studioSecs = GUIDE_SECTIONS.filter((s) => s.pageUrl === '/how-to-onsite-studio/');
  for (const id of ['which', 'photographer', 'self-shoot-camera', 'self-shoot-flow', 'event-booth', 'studio-fixes', 'checklist']) {
    assert.ok(studioSecs.some((s) => s.url === `/how-to-onsite-studio/#${id}`), `should index /how-to-onsite-studio/#${id}`);
  }
  assert.ok(studioSecs.every((s) => !s.text.endsWith('…')), 'no /how-to-onsite-studio/ section should be truncated');
  assert.ok(GUIDE_SECTIONS.filter((s) => s.pageUrl === '/keychain-guide/').length >= 2, 'keychain guide body should be fully indexed');

  const onsite = searchRelevantGuideSections('teach mi how to use this for onsite studio booth', { pageUrl: '/support/' });
  assert.equal(onsite[0].pageUrl, '/how-to-onsite-studio/', 'onsite studio query should rank /how-to-onsite-studio/ first');
  assert.ok(!onsite.some((s) => /citizen|sinfonia|ipad-dji/.test(s.pageUrl)), 'generic booth query must not pull unrelated brand guides');
  assert.ok(!searchLiveUiControls('teach mi how to use this for onsite studio booth').some((u) => u.id === 'spinOverlay'), 'generic booth query must not pull 360 Desk UI');

  assert.ok(searchRelevantGuideSections('how to setup self shoot studio with clicker').some((s) => s.url === '/how-to-onsite-studio/#self-shoot-flow'));
  assert.ok(searchRelevantGuideSections('how to use this for portrait studio with photographer').some((s) => s.url === '/how-to-onsite-studio/#photographer'));
  assert.equal(searchLiveUiControls('how to use this for portrait studio with photographer')[0].id, 'deskOverlay');
  assert.ok(searchRelevantGuideSections('how to use tether folder or lightroom').some((s) => s.url === '/how-to-onsite-studio/#photographer'));
  assert.ok(searchRelevantGuideSections('how to use flipbook booth').some((s) => s.url === '/how-to-extras/#flip'));
  assert.equal(searchRelevantGuideSections('how to make keychain photo strips')[0].pageUrl, '/keychain-guide/');
  assert.ok(searchRelevantGuideSections('how to make trading cards photo booth').some((s) => s.url === '/how-to-setup/#step1-design'));
  assert.ok(searchRelevantGuideSections('how to setup 360 photo booth with iphone').some((s) => s.pageUrl === '/how-to-360-arm/'));
  assert.ok(!searchRelevantGuideSections('how to setup 360 photo booth with iphone').some((s) => /citizen|sinfonia/.test(s.pageUrl)));
  assert.ok(searchRelevantGuideSections('how to use ipad with epson l8050').some((s) => s.pageUrl === '/how-to-ipad-epson-l8050/'));
  assert.equal(searchLiveUiControls('how to connect guest monitor TV screen for mirror booth')[0].id, 'step7_display');

  const prompt = buildSystemInstruction({
    queryText: 'teach mi how to use this for onsite studio booth',
    pageUrl: '/support/',
    customPrompt: 'Promo note '.repeat(300)
  });
  assert.match(prompt, /https:\/\/photobooth4u\.netlify\.app\/how-to-onsite-studio\//);
  assert.match(prompt, /Brighter live view from the camera/);
  assert.match(prompt, /Wait for a tap/);
  assert.match(prompt, /1\.1\.194\+/);
  assert.ok(prompt.length < 65000, `onsite studio prompt should stay under 65 KB (got ${prompt.length} chars)`);
});

await test('formatAiErrorRecord redacts API keys and summaryOfSession exposes lastAiError for Admin Inbox', () => {
  const err = new Error('Quota exceeded for key AIzaSySecretExampleKey1234567890');
  err.status = 429;
  const rec = formatAiErrorRecord(err, 'gemini-3.5-flash-lite');
  assert.equal(rec.status, 429);
  assert.equal(rec.model, 'gemini-3.5-flash-lite');
  assert.equal(rec.message.includes('AIzaSy'), false);
  assert.match(rec.message, /\[redacted-key\]/);

  const { session } = newSessionRecord();
  assert.equal(summaryOfSession(session).lastAiError, null);
  session.lastAiError = rec;
  assert.equal(summaryOfSession(session).lastAiError.status, 429);
});

await test('Phoebe gives Canon R100-specific connection steps (no Choose USB connection app, no USB to tablets)', async () => {
  const { buildSystemInstruction } = await import('../netlify/lib/support-kb.mjs');
  const prompt = buildSystemInstruction({ queryText: 'canon r100 connect to tablet or ipad as camera' });
  assert.match(prompt, /Canon EOS R100/);
  assert.match(prompt, /no "Choose USB connection app" menu item/);
  assert.match(prompt, /does \*\*not\*\* support connecting to a mobile device with a USB cable/);
  assert.match(prompt, /Camera Connect/);
  assert.match(prompt, /Remote control \(EOS Utility\)/);
  const roving = fs.readFileSync('public/how-to-install-roving-bridge/index.html', 'utf8');
  assert.doesNotMatch(roving, /\(R50, R10, R100/, 'R100 must not share the R50 "Choose USB connection app" row');
});

if (!process.exitCode) {
  console.log(`\nOK: All ${passed} AI Support Chatbot tests passed.`);
}
