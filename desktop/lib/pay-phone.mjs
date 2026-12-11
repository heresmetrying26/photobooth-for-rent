// The attendant's phone confirms "own GCash QR" payments, so the cashier PIN is never typed where guests can see it
// (the laptop's guest monitor or the iPad guest screen).
//
// Setup shows a QR to <laptop>/pay/<token>. The phone opens it on the booth Wi-Fi, the attendant types the cashier PIN ONCE,
// and from then on a guest waiting to pay shows up on the phone with one "Payment received" button.
//
// The booth page stays the judge: it checks the PIN with its own salted hash and lockout (gcashCheckPin) and only it lets a
// guest through, and only the payment that is waiting right now (by id). This file only carries messages:
//   booth -> payPhoneStateSet({ waiting, count, total })      what the phone shows
//   phone -> POST /pay/<token>/act { do:'unlock', pin }        asked of the booth (handler), a phone key comes back on success
//   phone -> POST /pay/<token>/act { do:'confirm', id }        with the key; asked of the booth
// Phone keys last 12 hours and are kept on disk, so a laptop restart does not ask for the PIN again. A new PIN signs every phone out.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const KEY_LIFE_MS = 12 * 60 * 60 * 1000;
const SEEN_MS = 20000;               // a phone that asked for news within this time counts as "on"
let file = null;
let token = randomBytes(12).toString('base64url').replace(/[-_]/g, 'x');
let keys = {};                       // key -> expiresAt
let seenAt = 0;
let handler = null;                  // (payload) => Promise<result>, answered by the booth page
let state = { waiting: null, count: 0, total: 0, ready: false, updatedAt: Date.now() };

function save() { if (!file) return; try { writeFileSync(file, JSON.stringify({ token, keys })); } catch { /* read-only: keep in memory */ } }
function prune() { const now = Date.now(); let changed = false; for (const k of Object.keys(keys)) if (!(keys[k] > now)) { delete keys[k]; changed = true; } if (changed) save(); }

export function initPayPhone(dataDir) {
  file = join(dataDir, 'pay-phone.json');
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    if (j && /^[A-Za-z0-9]{12,40}$/.test(String(j.token || ''))) token = j.token;
    if (j && j.keys && typeof j.keys === 'object') for (const [k, v] of Object.entries(j.keys)) if (/^[A-Za-z0-9]{20,60}$/.test(k) && Number(v) > Date.now()) keys[k] = Number(v);
  } catch { /* first start */ }
  save();
}
export function setPayPhoneHandler(fn) { handler = typeof fn === 'function' ? fn : null; }
export function payPhoneToken() { return token; }

const txt = (s, n) => String(s == null ? '' : s).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, n);
const int = (v, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo; };

export function payPhoneStateSet(st) {
  if (!st || typeof st !== 'object') return false;
  const w = st.waiting && typeof st.waiting === 'object' ? st.waiting : null;
  const next = {
    waiting: w && txt(w.id, 40) ? { id: txt(w.id, 40), amount: int(w.amount, 0, 1000000), label: txt(w.label, 60), at: int(w.at, 0, Number.MAX_SAFE_INTEGER) } : null,
    count: int(st.count, 0, 1000000), total: int(st.total, 0, 1000000000), ready: !!st.ready,
    pinEach: !!st.pinEach              // Setup: "Ask for the PIN on every payment"
  };
  const { updatedAt: _u, ...prev } = state;
  if (JSON.stringify(prev) !== JSON.stringify(next)) state = { ...next, updatedAt: Date.now() };
  return true;
}
// For Setup: is a phone on right now, and how many are signed in.
export function payPhoneInfo(base) {
  prune();
  return { url: base ? base + '/pay/' + token : null, on: Date.now() - seenAt < SEEN_MS, seenAt, phones: Object.keys(keys).length };
}
// New cashier PIN, or "Sign out phones" in Setup.
export function payPhoneForget() { keys = {}; save(); return true; }

function keyOk(req) {
  prune();
  const k = String(req.headers['x-pay-key'] || '');
  return !!(k && keys[k] > Date.now());
}
function readJson(req, max) {
  return new Promise((resolve) => {
    let got = 0; const parts = [];
    req.on('data', (c) => { got += c.length; if (got > max) { req.destroy(); resolve(null); } else parts.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}
function ask(payload) {
  if (!handler) return Promise.resolve({ ok: false, error: 'The booth is still starting. Try again in a moment.' });
  return Promise.race([
    Promise.resolve(handler(payload)).catch(() => ({ ok: false, error: 'The booth did not answer. Try again.' })),
    new Promise((r) => setTimeout(() => r({ ok: false, error: 'The booth did not answer. Try again.' }), 8000))
  ]);
}

// /pay/<token>[/state|/act]
export async function handlePayPhoneHttp(req, res, url, send) {
  const m = /^\/pay\/([A-Za-z0-9]+)(?:\/(state|act))?\/?$/.exec(url.pathname);
  if (!m) return false;
  if (m[1] !== token) { send(res, 404, 'text/plain', 'Not found'); return true; }
  const json = (code, o) => send(res, code, 'application/json', JSON.stringify(o));
  if (!m[2]) { send(res, 200, 'text/html; charset=utf-8', PAGE); return true; }
  if (m[2] === 'state') {
    if (req.method !== 'GET') { send(res, 405, 'text/plain', 'Method not allowed'); return true; }
    if (!keyOk(req)) { json(401, { ok: false, locked: true }); return true; }
    seenAt = Date.now();
    if (url.searchParams.get('since') === String(state.updatedAt)) { json(200, { ok: true, same: true, updatedAt: state.updatedAt }); return true; }
    json(200, { ok: true, ...state });
    return true;
  }
  if (req.method !== 'POST') { send(res, 405, 'text/plain', 'Method not allowed'); return true; }
  const body = await readJson(req, 4096);
  if (!body) { json(400, { ok: false, error: 'Bad request' }); return true; }
  if (body.do === 'unlock') {
    const pin = String(body.pin || '');
    if (!/^\d{4}$/.test(pin)) { json(400, { ok: false, error: 'Type the 4-digit cashier PIN.' }); return true; }
    const r = await ask({ do: 'unlock', pin });
    if (!r || r.ok !== true) { json(200, { ok: false, error: (r && r.error) || 'Wrong PIN. Try again.' }); return true; }
    const k = randomBytes(24).toString('base64url').replace(/[-_]/g, 'x');
    keys[k] = Date.now() + KEY_LIFE_MS; save(); seenAt = Date.now();
    json(200, { ok: true, key: k });
    return true;
  }
  if (!keyOk(req)) { json(401, { ok: false, locked: true }); return true; }
  seenAt = Date.now();
  if (body.do === 'confirm') {
    const id = txt(body.id, 40);
    if (!id) { json(400, { ok: false, error: 'Bad request' }); return true; }
    const pin = String(body.pin || '');
    if (pin && !/^\d{4}$/.test(pin)) { json(400, { ok: false, error: 'Type the 4-digit cashier PIN.' }); return true; }
    const r = await ask(pin ? { do: 'confirm', id, pin } : { do: 'confirm', id });
    json(200, r && r.ok === true ? { ok: true } : { ok: false, error: (r && r.error) || 'That payment is no longer waiting.', needPin: !!(r && r.needPin) });
    return true;
  }
  if (body.do === 'lock') {
    delete keys[String(req.headers['x-pay-key'] || '')]; save();
    json(200, { ok: true });
    return true;
  }
  json(400, { ok: false, error: 'Bad request' });
  return true;
}

// The phone page. Plain http on the booth Wi-Fi, no outside files. Big buttons, one job.
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1C1A1E"><title>Attendant · Payments</title>
<style>*{box-sizing:border-box}html,body{margin:0;height:100%}body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,system-ui,sans-serif;background:#F5F1EA;color:#1C1A1E;-webkit-tap-highlight-color:transparent}
.wrap{max-width:440px;margin:0 auto;padding:22px 18px 40px;min-height:100%;display:flex;flex-direction:column}
.top{display:flex;align-items:center;justify-content:space-between;font-weight:800;font-size:15px}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#2E9E5B;margin-right:7px;vertical-align:1px}.dot.off{background:#C93D27}
.lockb{border:0;background:transparent;color:#6B666C;font-family:inherit;font-size:14px;font-weight:600;padding:8px 4px;cursor:pointer}
h1{font-size:24px;margin:26px 0 6px;letter-spacing:-.02em}.sub{color:#6B666C;font-size:15px;line-height:1.45;margin:0 0 18px}
.dots{display:flex;gap:14px;justify-content:center;margin:20px 0 8px}.dots i{width:16px;height:16px;border-radius:50%;border:2px solid #1C1A1E}.dots i.on{background:#1C1A1E}
.dots.bad{animation:sh .3s}@keyframes sh{25%{transform:translateX(-8px)}75%{transform:translateX(8px)}}
.msg{text-align:center;min-height:22px;color:#C93D27;font-weight:700;font-size:14px}
.pad{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:10px}.pad button{height:64px;border-radius:16px;border:0;background:#fff;font-family:inherit;font-size:26px;font-weight:700;color:#1C1A1E;box-shadow:0 2px 6px rgba(60,40,20,.08);cursor:pointer}.pad button:active{background:#EAE4D9}.pad .ghost{background:transparent;box-shadow:none;font-size:16px;color:#6B666C}
.card{background:#fff;border-radius:22px;padding:22px 20px;box-shadow:0 10px 30px rgba(60,40,20,.12);margin-top:22px;text-align:center}
.amt{font-size:46px;font-weight:800;letter-spacing:-.03em;margin:4px 0}.lbl{color:#6B666C;font-size:15px}.ago{color:#6B666C;font-size:13px;margin-top:6px}
.go{display:block;width:100%;margin-top:18px;padding:20px;border:0;border-radius:16px;background:#2E9E5B;color:#fff;font-family:inherit;font-size:19px;font-weight:800;cursor:pointer}.go:disabled{opacity:.55}
.idle{text-align:center;color:#6B666C;margin-top:40px;font-size:16px;line-height:1.5}.big{font-size:44px;margin-bottom:6px}
.done{background:#E3F4EA;color:#1F7A45;border-radius:14px;padding:12px;margin-top:14px;font-weight:700;text-align:center}
.err{background:#FDEEEB;color:#B32D1B;border-radius:14px;padding:12px;margin-top:14px;font-weight:700;text-align:center}
.foot{margin-top:auto;padding-top:24px;color:#6B666C;font-size:13px;text-align:center}</style></head><body><div class="wrap" id="app"></div>
<script>(function(){
var T=location.pathname.replace(/\\/(state|act)?\\/?$/,""),K="pb_pay_key_"+T.split("/").pop(),key="";try{key=localStorage.getItem(K)||""}catch(e){}
var app=document.getElementById("app"),buf="",st=null,since="",okLast=0,timer=0,busy=false,flash="",flashErr=false,flashT=0,lastW="",pinFor="",pmsg="";
function peso(n){return "\\u20B1"+Number(n||0).toLocaleString("en-PH")}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function showFlash(m,isErr){clearTimeout(flashT);flash=m||"";flashErr=!!isErr;if(flash)flashT=setTimeout(function(){flash="";flashErr=false;render()},5000)}
function act(o){return fetch(T+"/act",{method:"POST",headers:{"content-type":"application/json","x-pay-key":key},body:JSON.stringify(o)}).then(function(r){if(r.status===401){lockOut();throw 0}return r.json()})}
function lockOut(){key="";try{localStorage.removeItem(K)}catch(e){}st=null;since="";pinFor="";buf="";pmsg="";clearTimeout(flashT);flash="";flashErr=false;render()}
function head(on){return '<div class="top"><span><span class="dot'+(on?"":" off")+'"></span>'+(on?"Connected to the booth":"Can\\u2019t reach the booth")+'</span>'+(key?'<button class="lockb" id="lk">Lock</button>':"")+"</div>"}
function padHtml(){return '<div class="dots" id="dots"><i></i><i></i><i></i><i></i></div><div class="msg" id="msg">'+esc(pmsg)+'</div><div class="pad" id="pad">'+[1,2,3,4,5,6,7,8,9].map(function(n){return"<button data-k="+n+">"+n+"</button>"}).join("")+'<span></span><button data-k=0>0</button><button class="ghost" data-k=b>Delete</button></div>'}
function render(){
 if(!key){
  app.innerHTML='<div class="top"><span>Attendant</span></div><h1>Confirm GCash payments</h1><p class="sub">Type the <b>cashier PIN</b> to connect this phone. After that, each guest who pays shows up here and you tap <b>Payment received</b>.</p>'+padHtml();
  drawDots();return}
 var on=Date.now()-okLast<9000,w=st&&st.waiting,h=head(on);
 if(pinFor&&!(w&&w.id===pinFor)){pinFor="";buf="";pmsg=""}
 if(w&&pinFor){
  h+='<div class="card" style="padding-bottom:14px"><div class="lbl">Type the cashier PIN to confirm</div><div class="amt">'+peso(w.amount)+'</div><div class="lbl">'+esc(w.label&&w.label!=="1 photo session"?w.label:"Photo session")+'</div>'+padHtml()+'<button class="lockb" id="cx" style="margin-top:8px">Cancel</button></div>';
  app.innerHTML=h;drawDots();
  document.getElementById("cx").onclick=function(){pinFor="";buf="";pmsg="";render()};
  var l0=document.getElementById("lk");if(l0)l0.onclick=function(){act({do:"lock"}).catch(function(){});lockOut()};
  return}
 if(w){var mins=Math.max(0,Math.round((Date.now()-w.at)/60000));
  h+='<div class="card"><div class="lbl">A guest is waiting to pay</div><div class="amt">'+peso(w.amount)+'</div><div class="lbl">'+esc(w.label&&w.label!=="1 photo session"?w.label:"Photo session")+'</div><div class="ago">'+(mins<1?"Just now":mins+" min ago")+'</div><button class="go" id="ok">Payment received</button></div><p class="sub" style="margin-top:14px;text-align:center">Check your GCash first. If it didn\\u2019t arrive, just talk to the guest. Nothing happens until you tap.</p>'}
 else if(st&&st.ready===false){h+='<div class="idle"><div class="big">\\u23F8\\uFE0F</div>Own GCash QR is turned off on the booth.<br>Turn it on in Setup \\u2192 Payment when ready.</div>'}
 else h+='<div class="idle"><div class="big">\\u2615</div>No guest is waiting to pay.<br>Keep this page open. It updates by itself.</div>';
 if(flash)h+='<div class="'+(flashErr?"err":"done")+'">'+esc(flash)+"</div>";
 if(st&&st.count)h+='<div class="foot">Confirmed so far: '+st.count+" \\u00B7 "+peso(st.total)+"</div>";
 app.innerHTML=h;
 var b=document.getElementById("ok");if(b)b.onclick=function(){if(busy)return;if(st&&st.pinEach){pinFor=w.id;buf="";pmsg="";render();return}busy=true;b.disabled=true;b.textContent="Confirming\\u2026";
  act({do:"confirm",id:w.id}).then(function(j){busy=false;okLast=Date.now();
   if(j.needPin){pinFor=w.id;buf="";pmsg=j.error||"Type the cashier PIN.";render();return}
   if(j.ok){showFlash("\\u2713 "+peso(w.amount)+" confirmed. The guest can start.",false);if(st)st.waiting=null;since="";poll();render();return}
   showFlash(j.error||"Try again.",true);since="";poll();render()})
  .catch(function(){busy=false;showFlash("Can\\u2019t reach the booth. Try again.",true);render()})};
 var l=document.getElementById("lk");if(l)l.onclick=function(){act({do:"lock"}).catch(function(){});lockOut()};
}
function drawDots(){var d=document.getElementById("dots");if(d)[].forEach.call(d.children,function(x,i){x.classList.toggle("on",i<buf.length)})}
function confirmWithPin(){var id=pinFor,amt=(st&&st.waiting&&st.waiting.amount)||0,pin=buf;busy=true;
 act({do:"confirm",id:id,pin:pin}).then(function(j){busy=false;buf="";okLast=Date.now();
  if(j.ok){pinFor="";pmsg="";showFlash("\\u2713 "+peso(amt)+" confirmed. The guest can start.",false);if(st)st.waiting=null;since="";poll();render();return}
  if(j.needPin){pmsg=j.error||"Wrong PIN. Try again.";render();var d=document.getElementById("dots");if(d){d.classList.remove("bad");void d.offsetWidth;d.classList.add("bad")}return}
  pinFor="";pmsg="";showFlash(j.error||"Try again.",true);since="";poll();render()})
 .catch(function(){busy=false;buf="";pmsg="Can\\u2019t reach the booth. Try again.";render()})}
app.addEventListener("click",function(e){var b=e.target.closest("[data-k]");if(!b||busy||(key&&!pinFor))return;var k=b.getAttribute("data-k");
 if(k==="b"){buf=buf.slice(0,-1);drawDots();return}if(buf.length>=4)return;buf+=k;drawDots();if(buf.length<4)return;
 if(key){confirmWithPin();return}busy=true;
 act({do:"unlock",pin:buf}).then(function(j){busy=false;buf="";if(j.ok&&j.key){key=j.key;okLast=Date.now();try{localStorage.setItem(K,key)}catch(e){}since="";poll();render();return}
  var m=document.getElementById("msg");if(m)m.textContent=j.error||"Wrong PIN. Try again.";var d=document.getElementById("dots");if(d){d.classList.remove("bad");void d.offsetWidth;d.classList.add("bad")}drawDots()})
 .catch(function(){busy=false;buf="";var m=document.getElementById("msg");if(m)m.textContent="Can\\u2019t reach the booth. Is this phone on the booth\\u2019s Wi-Fi?";drawDots()})});
function poll(){clearTimeout(timer);if(!key){return}
 fetch(T+"/state"+(since?"?since="+encodeURIComponent(since):""),{cache:"no-store",headers:{"x-pay-key":key}}).then(function(r){if(r.status===401){lockOut();throw 0}return r.json()}).then(function(j){okLast=Date.now();if(!j.same){var nw=j.waiting&&j.waiting.id;if(nw&&nw!==lastW){try{navigator.vibrate&&navigator.vibrate([180,80,180])}catch(e){}}lastW=nw||"";st=j;since=String(j.updatedAt||"");if(!busy)render()}else if(!busy&&document.querySelector(".dot.off"))render()}).catch(function(){if(key&&!busy)render()}).then(function(){timer=setTimeout(poll,1500)})}
document.addEventListener("visibilitychange",function(){if(!document.hidden&&key)poll()});
render();poll();setInterval(function(){if(key&&!busy&&!flash)render()},15000);
})();</script></body></html>`;
