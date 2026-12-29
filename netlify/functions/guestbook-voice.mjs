import { safe } from '../lib/core.mjs';
import { voiceList, loadClip } from '../lib/guestbook-voice.mjs';

// Public and read-only (no ElevenLabs call can start here):
//   GET /api/guestbook-voice          the ready-made lines and which are recorded
//   GET /api/guestbook-voice?c=<key>  one MP3 (its key changes when the words change, so it can be kept for good)
// Booths in the laptop, Android and iPad apps read it from another address: CORS.
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET', 'cross-origin-resource-policy': 'cross-origin', 'x-robots-tag': 'noindex' };
const reply = (body, status, headers) => new Response(body, { status, headers: { ...CORS, ...headers } });

export default safe(async (req) => {
  if (req.method === 'OPTIONS') return reply(null, 204, {});
  if (req.method !== 'GET') return reply('{"error":"Method not allowed"}', 405, { 'content-type': 'application/json' });
  const key = new URL(req.url).searchParams.get('c');
  if (key) {
    const mp3 = await loadClip(key);
    return mp3 ? reply(mp3, 200, { 'content-type': 'audio/mpeg', 'cache-control': 'public, max-age=31536000, immutable' })
      : reply('{"error":"Not found"}', 404, { 'content-type': 'application/json' });
  }
  const { lines, clips } = await voiceList();
  return reply(JSON.stringify({ lines, clips }), 200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' });
});

export const config = { path: '/api/guestbook-voice' };
