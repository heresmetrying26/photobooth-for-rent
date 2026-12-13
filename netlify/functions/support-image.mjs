import { safe } from '../lib/core.mjs';
import { verifyImageToken, loadSupportImage } from '../lib/support.mjs';

// Serves private client-uploaded concern photos using a short-lived HMAC token
// minted exclusively for the owning client session or a logged-in admin.
export default safe(async (req) => {
  if (req.method !== 'GET') {
    return new Response('Method not allowed', { status: 405 });
  }
  const url = new URL(req.url);
  const token = String(url.searchParams.get('t') || '').trim();
  const verified = verifyImageToken(token);
  if (!verified) {
    return new Response('Unauthorized or expired image link', { status: 403 });
  }
  const img = await loadSupportImage(verified.sid, verified.img);
  if (!img) {
    return new Response('Photo not found', { status: 404 });
  }
  return new Response(img.data, {
    status: 200,
    headers: {
      'content-type': img.mime,
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow'
    }
  });
});

export const config = { path: '/api/support/image' };
