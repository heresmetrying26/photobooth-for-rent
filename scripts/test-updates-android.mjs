// /api/updates: a tablet is only offered an Android version whose APK is really on GitHub.
import assert from 'node:assert/strict';
const REL = 'https://github.com/heresmetrying26/photobooth-for-rent/releases/download/', APK = 'photobooth4u-kiosk-android.apk';
const rel = (tag, name, extra) => ({ tag_name: tag, draft: false, assets: name ? [{ name, browser_download_url: REL + tag + '/' + name }] : [], ...extra });
let list = [], listOk = true, files = new Set();
globalThis.fetch = async (u, o) => (o && o.method === 'HEAD') ? new Response(null, { status: files.has(String(u)) ? 302 : 404 }) : listOk ? new Response(JSON.stringify(list), { status: 200 }) : new Response('{}', { status: 403 });
const realNow = Date.now; let skip = 0; Date.now = () => realNow() + skip;
const { ANDROID, ANDROID_FALLBACK } = await import('../netlify/lib/updates.mjs');
const { default: handler } = await import('../netlify/functions/updates.mjs');
const get = async () => { skip += 11 * 60000; return (await (await handler(new Request('https://x/api/updates'), { ip: '1.1.1.1' })).json()).android; };

listOk = false;
assert.equal((await get()).version, ANDROID_FALLBACK.version, 'GitHub does not answer: the last version known to exist');
listOk = true;
list = [rel('android-v99.0.0'), rel('spinarm-android-v98.0.0', APK), rel('android-v97.0.0', APK, { draft: true }), rel('android-v1.2.124', APK), rel('android-v1.2.99', APK)];
let a = await get(); assert.equal(a.version, '1.2.124', 'a release without its APK, a draft and another app are not offered'); assert.equal(a.url, REL + 'android-v1.2.124/' + APK);
list = [rel('android-v99.0.0', APK), ...list.slice(1)];
a = await get(); assert.equal(a.version, '99.0.0', 'offered as soon as the APK is there'); assert.equal(a.url, REL + 'android-v99.0.0/' + APK);
listOk = false;
assert.equal((await get()).version, '99.0.0', 'and kept when GitHub does not answer');
assert.match(ANDROID.url, /android-v[\d.]+\/photobooth4u-kiosk-android\.apk$/);
console.log('OK: tablets are only offered an Android version that can be downloaded');
