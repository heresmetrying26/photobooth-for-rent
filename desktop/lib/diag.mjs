// Forwards user-triggered diagnostics POSTs (/api/diagmail, /api/ipaddiag) from the sandboxed
// app://booth page to photobooth4u.netlify.app through Electron's main process whenever internet
// is available, without requiring Online Mode or relaxing lib/netguard.mjs.
export const DIAG_API_PATHS = new Set(['/api/diagmail', '/api/ipaddiag']);
const MAX_DIAG_BODY = 180000;
const JSON_HDR = { 'content-type': 'application/json', 'cache-control': 'no-store' };

export async function forwardDiag(fetchFn, server, req, path, timeoutMs = 20000) {
  if (!DIAG_API_PATHS.has(path)) {
    return new Response(JSON.stringify({ ok: false, error: 'Not found' }), { status: 404, headers: JSON_HDR });
  }
  let raw = '';
  try { raw = await req.text(); } catch { raw = ''; }
  if (!raw || raw.length > MAX_DIAG_BODY) {
    return new Response(JSON.stringify({ ok: false, error: 'Log is empty or too large' }), { status: 400, headers: JSON_HDR });
  }
  const base = String(server || '').replace(/\/+$/, '');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchFn(base + path, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: raw,
      signal: ctl.signal
    });
    const ct = r.headers.get('content-type') || 'application/json';
    const buf = Buffer.from(await r.arrayBuffer());
    return new Response(buf, { status: r.status, headers: { 'content-type': ct, 'cache-control': 'no-store' } });
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'No internet connection right now' }), { status: 503, headers: JSON_HDR });
  } finally {
    clearTimeout(timer);
  }
}
