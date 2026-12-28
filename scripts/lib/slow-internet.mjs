// Slow venue internet, for tests: the REAL upload functions of the booth page and the laptop app, the REAL relay script on a pretend
// Google Drive, and one shared slow line. Runs on its own clock, so a two-hour event takes seconds. Google's own speed is a guess
// (about 2 s per relay call, 0.3 s per piece).
import { readFileSync } from 'node:fs'; import vm from 'node:vm';
import { createHmac } from 'node:crypto';
const R = new URL('../../', import.meta.url);
import { fakeDrive } from './fake-drive.mjs';
const cur = (p) => readFileSync(new URL(p, R), 'utf8').replace(/\r\n/g, '\n');
const SRC = { page: cur('protected/src/booth.src.html'), main: cur('desktop/main.mjs') };
const SECRET='s'.repeat(40), b64u=(s)=>Buffer.from(s).toString('base64url');
export const M=1048576;
export class FBlob{ constructor(size,type,id){this.size=size;this.type=type||'image/jpeg';this.id=id||''} slice(a,b){return new FBlob(Math.max(0,Math.min(b??this.size,this.size)-(a||0)),this.type,this.id+':'+a)} async arrayBuffer(){return new TextEncoder().encode(this.id+'|'+this.size).buffer} }
const drain=async()=>{for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r))};

export function makeWorld({ pieces=false, mbps, appScriptMs=2000, driveMs=300, tickRtt=100, cap }) {
  const src=SRC;
  // ---- clock ----
  const T0=Date.now(); let now=0, seq=0; const heap=new Map();
  const setT=(f,ms)=>{const id=++seq;heap.set(id,{at:now+Math.max(0,ms||0),f,id});return id}, clr=(id)=>{heap.delete(id)};
  const sleep=(ms)=>new Promise(r=>setT(r,ms));
  // ---- the shared uplink (equal share for every upload going on) ----
  const capAt=cap||(()=>mbps); const flows=new Set(); const stat={sent:0,wasted:0};
  const EDGE=250;                                                              // the link is looked at every 250 ms
  const step=(dt)=>{ if(!flows.size) return; let bytes=capAt(now/1000)*1e6/8*dt/1000; while(bytes>1&&flows.size){ const each=bytes/flows.size; let used=0; for(const f of [...flows]){const u=Math.min(each,f.left);f.left-=u;f.sent+=u;stat.sent+=u;used+=u;if(u>0)f.last=now; if(f.left<=0){flows.delete(f);f.ok()}} bytes-=used; if(used<1)break } for(const f of [...flows]) if(now-f.last>30000){flows.delete(f);f.no(new Error('net::ERR_CONNECTION_TIMED_OUT'))} };
  const send=(bytes,signal)=>new Promise((ok,no)=>{const f={left:bytes,sent:0,last:now,ok:()=>ok(f),no:(e)=>{stat.wasted+=f.sent;no(e)}};flows.add(f);if(signal)signal.addEventListener('abort',()=>{if(flows.delete(f))f.no(new Error('aborted'))})});
  // ---- the internet side ----
  const drive=fakeDrive(SECRET,{decode:(s)=>({length:Math.floor(s.length*3/4)})});
  // pieces: a relay that knows "start" (not the live one yet): it opens Google's resumable upload in the event's Prints / Solo / GIF folder.
  const relay=(body)=>{ const j=JSON.parse(body); if(!pieces||!j.start) return drive.relay(body); const e=drive.relay(JSON.stringify({ticket:j.ticket,resolveOnly:true})), id=e.folderUrl.split('/').pop();
    return {ok:true,session:drive.open('',{payload:JSON.stringify({name:j.filename,mimeType:j.mimeType,parents:[id]})}).getHeaders().Location,folderUrl:e.folderUrl} };
  const arrived=new Map();     // file name -> when the whole file is on Google Drive
  const note=()=>{for(const n of drive.nodes.values()) if(n.kind==='file'&&!arrived.has(n.name)) arrived.set(n.name,now)};
  const online=()=>capAt(now/1000)>0;
  const resp=(status,json,headers={})=>({status,ok:status>=200&&status<300,headers:{get:(k)=>headers[k.toLowerCase()]??null},text:async()=>JSON.stringify(json),json:async()=>json,arrayBuffer:async()=>Buffer.from(JSON.stringify(json))});
  const netFetch=async(url,init={})=>{
    const body=init.body, size=(body?body.length:0)+700; await sleep(tickRtt);
    const f=await send(size,init.signal);
    const back=async()=>{ for(let i=0;i<120&&!online();i++)await sleep(500); if(init.signal&&init.signal.aborted){stat.wasted+=f.sent;throw new Error('aborted')} await sleep(tickRtt) };
    if(/script\.google/.test(url)){ const js=JSON.parse(body); await sleep(appScriptMs+(js.imageBase64?js.imageBase64.length/M*150:0)); const out=relay(body); note(); await back(); return resp(200,out) }
    if(/googleapis/.test(url)){ await sleep(driveMs); const r=drive.put(url,init.headers['content-range'],body?{length:body.length}:null); note(); await back(); return resp(r.status,r.json||{},{range:r.range}) }
    await sleep(300); await back(); return resp(200,{ok:true});
  };
  // ---- laptop app (real functions out of main.mjs) ----
  const cutM=(a,b)=>{const i=src.main.indexOf(a),j=src.main.indexOf(b,i);if(i<0||j<0)throw Error('main '+a);return src.main.slice(i,j)};
  const mode={online:true};
  class AC{constructor(){const l=[];this.signal={aborted:false,addEventListener:(_,f)=>l.push(f)};this.abort=()=>{if(this.signal.aborted)return;this.signal.aborted=true;l.forEach(f=>f())}}}
  const app={console,Buffer,JSON,Number,String,Math,L:{status:()=>({ok:true})},isOnlineMode:()=>mode.online,jsonRes:(o,s)=>resp(s||200,o),DRIVE_SCRIPT_URL:'https://script.google.com/x',AbortController:AC,setTimeout:setT,clearTimeout:clr,net:{fetch:netFetch},Response:function(t,i){return {status:i.status,ok:i.status<300,json:async()=>JSON.parse(t),text:async()=>t}}};
  vm.createContext(app); vm.runInContext(cutM('async function cloudDriveForward(','async function handle(req) {'),app);
  const zero=new Map(), ab=(n)=>{if(!zero.has(n))zero.set(n,new ArrayBuffer(n));return zero.get(n)};
  // ---- the laptop's waiting list and folder survive a restart ----
  const store=new Map(), laptop=new Map(), ls=new Map(); if(pieces)ls.set('pb_up_pieces','1');   // the folder set-up told the booth so
  let page=null, runs=0;
  const cutP=(a,b)=>{const i=src.page.indexOf(a),j=src.page.indexOf(b,i);if(i<0||j<0)throw Error('page '+a);return src.page.slice(i,j)};
  const code=[ cutP("const DRIVE_SCRIPT_URL = 'https://script","function isOutputTarget(cv)"), cutP('function offlineJpegQuality(','// contentH = area'), cutP('var queueCount = 0, queueBusy','async function saveQueuedToComputer('), 'let sessionNumber = null;', cutP('async function uploadLayoutForQR(','// ---- Lossless master copy'), 'var _pbDeferredSoloJobs = [];', cutP('async function saveSoloPhotosAsync(','var GV_CODE_RE') ].join('\n');
  function boot(){                                                              // start (or restart) the booth page
    const me=++runs, alive=()=>me===runs;
    const pageFetch=async(url,init={})=>{
      if(!alive())return new Promise(()=>{});
      const guard=async(p)=>{const r=await p; if(!alive())return new Promise(()=>{}); return r};
      if(url==='/cloud/drive')return guard(app.cloudDriveForward({text:async()=>init.body}));
      if(url.startsWith('/cloud/piece'))return guard(app.cloudPieceForward({headers:{get:(k)=>init.headers[k]},arrayBuffer:async()=>ab(init.body?init.body.size:0)},new URLSearchParams(url.split('?')[1])));
      if(url.startsWith('/local/drive')){const n=new URLSearchParams(url.split('?')[1]).get('filename');laptop.set(n,now);return resp(200,{ok:true,fileId:'loc/'+n,folderUrl:'pb4u-local:abc'})}
      if(url==='/api/ticket'){const r=await guard(netFetch('https://photobooth4u.netlify.app/api/ticket',{body:'{}'}));const p=b64u(JSON.stringify({f:'Event',exp:T0+9e8}));return resp(200,{ok:true,ticket:p+'.'+createHmac('sha256',SECRET).update(p).digest('base64url'),exp:T0+9e8})}
      return resp(200,{ok:true});
    };
    const canvas=()=>({width:0,height:0,id:'',getContext(){const c=this;return{fillRect(){},drawImage(o){c.src=o}}},toBlob(cb,t,q){const s=this.src||this;setT(()=>{if(alive())cb(s.make?s.make(q):new FBlob(1000))},90)}});
    const win={};
    const sb={console:{...console,warn(){},error(){}},JSON,Math,Number,String,Array,Object,Promise,Error,RegExp,URLSearchParams,Uint8Array,Uint32Array,Set,Map,parseInt,isFinite,encodeURIComponent,
      window:win,document:{createElement:canvas,getElementById:()=>null,body:{}},localStorage:{getItem:(k)=>ls.get(k)??null,setItem:(k,v)=>ls.set(k,String(v)),removeItem:(k)=>ls.delete(k)},performance:{now:()=>now},
      Date:Object.assign(function(){return new Date(T0+now)},{now:()=>T0+now}),setTimeout:(f,ms)=>setT(()=>{if(alive())f()},ms),clearTimeout:clr,requestAnimationFrame:(f)=>setT(()=>alive()&&f(),16),
      navigator:{get onLine(){return online()}},fetch:pageFetch,Response:app.Response,FileReader:class{readAsDataURL(b){setT(()=>{this.result='data:x;base64,'+'A'.repeat(Math.ceil(b.size/3)*4);if(alive())this.onloadend()},5)}},
      AbortController:AC,DESKTOP:true,DESKTOP_ONLINE:mode.online,APP_ONLINE:mode.online,TABLET_LOCAL:false,TABLET_ONLINE:false,LOCALSHARE:!mode.online,LANREMOTE:false,IS_IOS_APP:false,PB_SAVE_RETRIES:4,
      driveFolderKeyInput:{value:'Event'},shareEmail:'',lastTicketShareEmail:'',gdv:{},outputMode:'photo',gvActive:()=>false,gvFileNum:()=>0,gvCodeFor:()=>'',gvAfterUpload(){},wait:(ms)=>new Promise(r=>setT(()=>alive()&&r(),ms)),
      state:'result',showToast(){},rememberFolderUrl(){},getCachedFolderUrl:()=>'https://drive.google.com/drive/folders/x',registerEvent(){},driveErrorText:String,backupDir:null,backupOk:false,plainResult:false,
      currentFolderKey:()=>'Event',sessionNumStorageKey:()=>'n',wantsColourDigitalCopy:()=>false,pbEnsurePhotos:()=>'',canReusePreviewCanvas:()=>true,layoutUsesSessionNumber:()=>false,layoutDef:()=>({name:'Strip'}),pbReleaseCanvas(){},pbReleaseShotCanvas(){},masterPngOn:()=>false,saveMasterPng(){},_pbFlatBusyPromise:null,receiptDigitalColour:false,currentLayout:'strip',
      saveSoloPhotos:true,pbLowMemDevice:()=>true,_pbAutoPrintPendingUntil:0,_pbLastPrintSentAt:0,pbGuestFilesPending:()=>false,printing:false,cloneShotForSolo:(c)=>({...c}),pbReadExif:async()=>null,
      boothDb:null,dbDo:async(_s,m,fn)=>{ if(!alive())return new Promise(()=>{}); await new Promise(r=>setT(r,4)); return fn({put:(i)=>{store.set(i.id,{...i})},delete:(i)=>{store.delete(i)},get:(i)=>store.has(i)?{...store.get(i)}:undefined,getAll:()=>[...store.values()].map(i=>({...i}))}) } };
    sb.previewCanvas=canvas(); vm.createContext(sb); vm.runInContext(code,sb);
    sb.pbStampDpi=async(b)=>b; sb.soloOriginal=async(sc)=>sc._orig||null;      // (checked: a DSLR shot with no filter carries the camera's own file)
    sb.isPhotomanSave=()=>false;
    page=sb; vm.runInContext('refreshQueueUI().then(function(i){ if(i.length) scheduleQueue(4000); })',sb);
    return sb;
  }
  boot();
  async function run(until,stop){ await drain(); while(now<until*1000){ let next=null; for(const e of heap.values()) if(!next||e.at<next.at||(e.at===next.at&&e.id<next.id))next=e;
      const lim=Math.min(until*1000,next?next.at:Infinity,flows.size?now+EDGE:Infinity); const dt=lim-now; now=lim; if(flows.size&&dt>0)step(dt); let fired=false;
      while(next&&next.at<=now){heap.delete(next.id);next.f();fired=true;next=null;for(const e of heap.values())if(e.at<=now&&(!next||e.at<next.at||(e.at===next.at&&e.id<next.id)))next=e}
      if(fired||flows.size===0||dt>0)await drain(); if(stop&&stop())return } }
  // one guest: the last countdown (-11 s), final preview (-6 s), result and QR (0), GIF ready (+8 s)
  function guest(n,at,files){ const pv=files.print, W=2400,H=3600; const mk=(sz,id)=>(q)=>new FBlob(Math.round(sz(q)*M),'image/jpeg',id+'@'+q);
    const pick=(o)=>(q)=>q>=.94?o.q95:q>=.89?o.q90:o.q85;
    const my={res:null,err:null}; const shots=files.solo.map((s,i)=>({width:3000,height:2000,_isShot:true,make:mk(pick(s),'s'+n+i),_orig:s.orig?new FBlob(Math.round(s.orig*M),'image/jpeg','o'+n+i):null}));
    { setT(()=>{ls.set('n',String(n-1));page.upPrepareNextPrint&&mode.online&&page.upPrepareNextPrint()},Math.max(0,(at-9)*1000-now)); setT(()=>{page.previewCanvas=Object.assign(page.document.createElement('canvas'),{width:W,height:H,make:mk(pick(pv),'p'+n)});ls.set('n',String(n-1));if(mode.online&&page.upHeadStart)page.upHeadStart('strip').catch(()=>{})},Math.max(0,(at-3.7)*1000-now)) }
    setT(async()=>{ const p=page; ls.set('n',String(n)); vm.runInContext('sessionNumber='+n,p); p.previewCanvas=Object.assign(p.document.createElement('canvas'),{width:W,height:H,make:mk(pick(pv),'p'+n)});
      let kept;const keptP=new Promise(r=>kept=r);const save=p.uploadLayoutForQR('strip',null,{onKept:kept}); my.save=save; save.then(r=>{my.res=now},e=>{my.err=String(e.message)});
      if(files.solo.length)p.saveSoloPhotosAsync(n,shots,{lazySource:true,waitFor:!mode.online?save:Promise.race([save.catch(()=>{}),keptP])});
      if(files.gif)setT(()=>{if(p!==page)return;const b=new FBlob(Math.round(files.gif*M),'image/gif','g'+n),d={folderKey:'Event',subfolder:''},nm=n+'_gif.gif';p.saveDesktopLocalCopy(b,nm,d);(mode.online?p.uploadViaOutbox(b,nm,d,3):p.saveLocalOrKeep(b,nm,d,4)).catch(()=>{})},8000);
    },Math.max(0,at*1000-now)); return my }
  const kill=()=>{runs++;for(const f of [...flows]){flows.delete(f);stat.wasted+=f.sent}}; return { run, guest, boot, kill, mode, store, laptop, arrived, drive, stat, flows, get now(){return now/1000}, get page(){return page}, setT };
}
// MB, measured on real DSLR photos with Chrome's own JPEG encoder: at 95 %, 90 % and 85 %
export const PRINT={q95:1.87,q90:1.29,q85:1.02}, SOLO={orig:6.7,q95:1.7,q90:1.23,q85:.96};
