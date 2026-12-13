// End-to-end unit & integration tests for the AI Support Chatbot (Gemini Interactions API,
// photo validation/storage, signed image tokens, escalation email, and static HTML/JS syntax).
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
  buildSystemInstruction
} = await import('../netlify/lib/support.mjs');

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
  assert.equal(normalizeSupportModel('gemini-2.5-flash'), 'gemini-4-hydrogen');
  assert.equal(normalizeSupportModel('gemini-2.0-flash'), 'gemini-4-hydrogen');
  assert.equal(normalizeSupportModel('gemini-1.5-pro'), 'gemini-4-hydrogen');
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
    // Simulate expired previous_interaction_id on first call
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

await test('client HTML inline scripts and floating widget JS parse with zero syntax errors', () => {
  // Check floating widget JS syntax
  const widgetJs = fs.readFileSync('public/assets/support-widget.js', 'utf8');
  new vm.Script(widgetJs, { filename: 'public/assets/support-widget.js' });

  // Check inline <script> blocks in public/support/index.html and public/admin.html
  for (const htmlFile of ['public/support/index.html', 'public/admin.html']) {
    const html = fs.readFileSync(htmlFile, 'utf8');
    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length > 0, `${htmlFile} should have inline script`);
    scripts.forEach((m, idx) => {
      if (m[1].trim()) {
        new vm.Script(m[1], { filename: `${htmlFile}#script${idx}` });
      }
    });
  }
});

if (!process.exitCode) {
  console.log(`\nOK: All ${passed} AI Support Chatbot tests passed.`);
}
