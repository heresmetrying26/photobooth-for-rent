// /api/updates: a sideloaded 360 Arm Cam for iPhone must be offered its own version, everyone else the main iPad / iPhone app.
import assert from 'node:assert/strict';
const REL = 'https://github.com/heresmetrying26/photobooth-for-rent/releases/download/';
const rel = (tag, name) => ({ tag_name: tag, draft: false, assets: [{ name, browser_download_url: REL + tag + '/' + name }] });
globalThis.fetch = async () => new Response(JSON.stringify([
  rel('ios-v1.1.124', 'photobooth4u-kiosk-ipad.ipa'), rel('spinarm-ios-v1.0.14', 'photobooth4u-360-arm-cam-ios.ipa')
]), { status: 200 });
const { default: handler } = await import('../netlify/functions/updates.mjs');
const get = async (ua) => (await handler(new Request('https://x/api/updates', { headers: { 'user-agent': ua } }), { ip: '1.1.1.1' })).json();

for (const ua of ['360%20Arm%20Cam/12 CFNetwork/3826.500.131 Darwin/25.1.0', 'SpinArm360/12 CFNetwork/1410 Darwin/22.6.0']) {
  const j = await get(ua);
  assert.equal(j.ios.version, '1.0.14', ua);
  assert.match(j.ios.url, /photobooth4u-360-arm-cam-ios\.ipa$/);
  assert.equal(j.spinarmIos.version, '1.0.14');
}
for (const ua of ['photobooth4u/133 CFNetwork/3826.500.131 Darwin/25.1.0', 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1', '']) {
  const j = await get(ua);
  assert.equal(j.ios.version, '1.1.124', ua || '(none)');
  assert.match(j.ios.url, /photobooth4u-kiosk-ipad\.ipa$/);
}
console.log('OK: 360 Arm Cam for iPhone is offered its own version');
