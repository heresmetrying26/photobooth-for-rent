// Regression tests for:
//   1. Voucher / paid session Cancel confirmation warning, Retake rescue, and timer pausing.
//   2. Photographer Desk Clear list & Made Prints Clear confirmation warnings.
// Executes real slices from protected/booth.html (assembled output) in Node vm.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(repo, 'protected', 'booth.html'), 'utf8');
const src = readFileSync(join(repo, 'protected', 'src', 'booth.src.html'), 'utf8');

let fails = 0;
function ok(cond, msg) {
  if (!cond) { fails++; console.error('FAIL: ' + msg); }
  else console.log('ok   ' + msg);
}

function slice(text, from, to) {
  const a = text.indexOf(from);
  const b = a < 0 ? -1 : text.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('cannot find slice ' + from + ' .. ' + to);
  return text.slice(a, b + to.length);
}

// ------------------------------------------------------------ 1. Voucher & paid cancel confirmation
{
  const cancelCode = slice(
    html,
    'function sessPause(ms) {',
    "cancelSessionBtn.addEventListener('click', function (e) { e.stopPropagation(); requestCancelSession(); });"
  );

  let nextPick = null;
  let lastChoose = null;
  let chooseCount = 0;
  let retakeClicks = 0;
  let dismissCalls = 0;
  let cancelListener = null;

  const cancelSessionBtn = {
    hidden: false,
    addEventListener(ev, fn) { if (ev === 'click') cancelListener = fn; }
  };
  const retakeBtn = {
    hidden: false,
    textContent: '\u21BA Retake photo 2',
    click() { retakeClicks++; }
  };

  let holdPauseCalls = 0, resumePauseCalls = 0;
  let holdReviewCalls = 0, resumeReviewCalls = 0;
  let voucherOnly = true;

  const ctx = {
    sess: null,
    cancelSessionBtn,
    retakeBtn,
    document: { body: { classList: { remove() {} } } },
    voiceStop() {},
    pbHideLookUpCue() {},
    pbClearReadySplash() {},
    pbChoiceDismiss() { dismissCalls++; },
    retakesAllowed: () => true,
    payVoucherOn: () => voucherOnly,
    payQrOn: () => !voucherOnly,
    payCashOn: () => false,
    payGcashOn: () => false,
    pbChoose: async (opts) => {
      chooseCount++;
      lastChoose = opts;
      return typeof nextPick === 'function' ? nextPick(opts) : nextPick;
    },
    setTimeout, clearTimeout, Date, Math, Promise, console
  };
  vm.createContext(ctx);
  vm.runInContext(cancelCode, ctx);

  // 1a. Free session cancels immediately without warning
  ctx.sess = { cancelled: false, paidCredit: null, pauseEnd() {}, reviewEnd() {} };
  chooseCount = 0;
  await ctx.requestCancelSession();
  ok(chooseCount === 0 && ctx.sess.cancelled === true, 'free session cancels immediately with no warning dialog');

  // 1b. Voucher session with Retake visible -> Keep going preserves session and pauses/resumes timers
  ctx.sess = {
    cancelled: false,
    paidCredit: { source: 'voucher', prints: 1 },
    pauseHold() { holdPauseCalls++; },
    pauseResume() { resumePauseCalls++; },
    reviewHold() { holdReviewCalls++; },
    reviewResume() { resumeReviewCalls++; }
  };
  retakeBtn.hidden = false;
  chooseCount = 0;
  nextPick = null;
  await ctx.requestCancelSession();
  ok(chooseCount === 1, 'voucher session opens warning dialog on Cancel');
  ok(/voucher has already been used/i.test(lastChoose.body), 'voucher warning explains voucher is already used and cannot be reused');
  ok(lastChoose.buttons.length === 3, 'dialog offers Keep going, Retake instead, and Cancel when Retake is visible');
  ok(lastChoose.buttons[0].value === null && lastChoose.buttons[0].kind === 'go', 'Keep going is primary safe default (value: null)');
  ok(lastChoose.buttons[1].value === 'retake' && /Retake photo 2 instead/.test(lastChoose.buttons[1].label), 'Retake rescue button matches current retake label');
  ok(lastChoose.buttons[2].value === 'cancel' && lastChoose.buttons[2].kind === 'danger' && /lose voucher/i.test(lastChoose.buttons[2].label), 'destructive button clearly warns voucher will be lost');
  ok(lastChoose.timeoutMs === 15000, 'voucher cancel dialog sets 15s walk-away auto-dismiss timeout so unattended kiosks never hang');
  ok(ctx.sess.cancelled === false && ctx.sess.cancelAskOpen === false && ctx.sess.cancelAskPromise === null, 'Keep going keeps session running and resets cancelAskOpen + cancelAskPromise');
  ok(holdPauseCalls === 1 && resumePauseCalls === 1 && holdReviewCalls === 1 && resumeReviewCalls === 1, 'timers are paused while warning is open and resumed on Keep going');

  // 1b2. Rapid double-tap while warning is open opens only ONE dialog, and cancelAskPromise settles AFTER cancelSession sets sess.cancelled
  let releaseChoice = null;
  ctx.pbChoose = (opts) => new Promise((res) => { chooseCount++; lastChoose = opts; releaseChoice = res; });
  ctx.sess = { cancelled: false, paidCredit: { source: 'voucher' } };
  chooseCount = 0;
  const pFirst = ctx.requestCancelSession();
  const pSecond = ctx.requestCancelSession();
  await pSecond;
  ok(chooseCount === 1 && ctx.sess.cancelAskOpen === true && !!ctx.sess.cancelAskPromise, 'rapid double-tap while dialog is open does not stack duplicate dialogs');
  const waitPromise = ctx.sess.cancelAskPromise.then(() => ({ cancelled: ctx.sess.cancelled, askOpen: ctx.sess.cancelAskOpen }));
  releaseChoice('cancel');
  const afterWait = await waitPromise;
  await pFirst;
  ok(afterWait.cancelled === true && afterWait.askOpen === false, 'cancelAskPromise resolves only AFTER cancelSession marks sess.cancelled=true (no race to Result)');
  ctx.pbChoose = async (opts) => {
    chooseCount++;
    lastChoose = opts;
    return typeof nextPick === 'function' ? nextPick(opts) : nextPick;
  };

  // 1c. Voucher session -> Retake rescue button triggers retakeBtn.click() without cancelling
  ctx.sess = { cancelled: false, paidCredit: { source: 'voucher', prints: 1 } };
  retakeClicks = 0;
  nextPick = 'retake';
  await ctx.requestCancelSession();
  ok(ctx.sess.cancelled === false && retakeClicks === 1, 'Retake photo instead triggers retake without cancelling voucher session');

  // 1d. Voucher session -> Confirmed cancel cancels session
  let reviewResult = null;
  ctx.sess.reviewEnd = (v) => { reviewResult = v; };
  nextPick = 'cancel';
  await ctx.requestCancelSession();
  ok(ctx.sess.cancelled === true && reviewResult === 'cancel', 'confirming cancel ends the session');

  // 1e. Voucher session during countdown (retakeBtn hidden) -> 2 buttons only (no Retake button)
  ctx.sess = { cancelled: false, paidCredit: { source: 'voucher' } };
  retakeBtn.hidden = true;
  nextPick = null;
  await ctx.requestCancelSession();
  ok(lastChoose.buttons.length === 2 && !lastChoose.buttons.some((b) => b.value === 'retake'), 'countdown phase omits Retake button when retakeBtn is hidden');

  // 1f. Non-voucher paid session (QR) -> payment-specific warning wording
  ctx.sess = { cancelled: false, paidCredit: { source: 'qr' } };
  nextPick = null;
  await ctx.requestCancelSession();
  ok(/payment has already been used/i.test(lastChoose.body) && lastChoose.buttons[1].label === 'Yes, cancel session', 'QR/cash/GCash paid session shows payment-specific warning');

  // 1g. Legacy paidCredit without source on voucher-only booth -> treated as voucher
  voucherOnly = true;
  ctx.sess = { cancelled: false, paidCredit: { prints: 1 } };
  nextPick = null;
  await ctx.requestCancelSession();
  ok(/voucher has already been used/i.test(lastChoose.body), 'legacy stored credit without source still shows voucher wording on voucher-only booth');

  // 1g2. "Guests can start over" on: one Cancel button, its card also offers Start over (the old second button, Cancel photos)
  ok(!src.includes('id="restartSessionBtn"') && !html.includes('id="restartSessionBtn"'), 'the separate Cancel photos button is gone from the session controls');
  let restarts = 0;
  ctx.restartAllowed = () => true;
  ctx.restartSession = () => { restarts++; ctx.sess.restart = true; ctx.cancelSession(); };
  retakeBtn.hidden = false;
  resumePauseCalls = 0;
  ctx.sess = { cancelled: false, paidCredit: null, pauseHold() {}, pauseResume() { resumePauseCalls++; } };
  chooseCount = 0; nextPick = null;
  await ctx.requestCancelSession();
  ok(chooseCount === 1 && ctx.sess.cancelled === false && resumePauseCalls === 1, 'start over on, free session: Cancel asks first, and Keep going carries on');
  ok(JSON.stringify(lastChoose.buttons.map((b) => b.value)) === '[null,"restart","cancel"]' && lastChoose.buttons[0].kind === 'go' && lastChoose.buttons[2].kind === 'danger',
    'the card has three choices: Keep going, Start over, End session');
  ok(!/payment|voucher/i.test(lastChoose.body + lastChoose.buttons.map((b) => b.label).join()), 'free session: the card says nothing about a payment');
  nextPick = 'restart';
  await ctx.requestCancelSession();
  ok(restarts === 1 && ctx.sess.restart === true && ctx.sess.cancelled === true, 'Start over goes through restartSession (payment kept, back to the layouts)');
  ctx.sess = { cancelled: false, paidCredit: null };
  nextPick = 'cancel';
  await ctx.requestCancelSession();
  ok(restarts === 1 && !ctx.sess.restart && ctx.sess.cancelled === true, 'End session cancels without starting over');
  ctx.sess = { cancelled: false, paidCredit: { source: 'voucher' } };
  nextPick = null;
  await ctx.requestCancelSession();
  ok(/voucher is kept/.test(lastChoose.body) && /voucher cannot be used again/.test(lastChoose.body) && /voucher kept/.test(lastChoose.buttons[1].label) && /lose voucher/.test(lastChoose.buttons[2].label),
    'voucher: the card says Start over keeps it and End session loses it');
  ctx.sess = { cancelled: false, paidCredit: { source: 'qr' } };
  await ctx.requestCancelSession();
  ok(/payment is kept/.test(lastChoose.body) && /lose payment/.test(lastChoose.buttons[2].label), 'paid by QR or cash: the card says payment, not voucher');
  ctx.restartAllowed = () => false;
  ctx.sess = { cancelled: false, paidCredit: null };
  chooseCount = 0;
  await ctx.requestCancelSession();
  ok(chooseCount === 0 && ctx.sess.cancelled === true, 'start over off: a free session still cancels at once, as before');
  delete ctx.restartAllowed; delete ctx.restartSession;

  // 1h. Programmatic cancelSession while dialog is open dismisses pbChoice
  dismissCalls = 0;
  ctx.sess = { cancelled: false, cancelAskOpen: true, paidCredit: { source: 'voucher' } };
  ctx.cancelSession();
  ok(dismissCalls === 1 && ctx.sess.cancelled === true, 'programmatic cancelSession dismisses open confirmation modal');

  // 1i. sessPause holds and resumes timeout without resolving early while held, and auto-resumes cleanly
  ctx.sess = { cancelled: false, cancelAskOpen: false };
  let pauseDone = false;
  const p = ctx.sessPause(80).then(() => { pauseDone = true; });
  ctx.sess.pauseHold();
  await new Promise((r) => setTimeout(r, 120));
  ok(pauseDone === false, 'sessPause stays paused while cancel warning is open');
  ctx.sess.pauseEnd();
  await p;
  ok(pauseDone === true, 'sessPause finishes cleanly when ended');

  // 1i2. sessPause started while cancelAskOpen is already true waits until pauseResume() then resolves
  ctx.sess = { cancelled: false, cancelAskOpen: true };
  let delayedDone = false;
  const pDelayed = ctx.sessPause(50).then(() => { delayedDone = true; });
  await new Promise((r) => setTimeout(r, 90));
  ok(delayedDone === false, 'sessPause entered while cancelAskOpen=true does not auto-advance behind modal');
  ctx.sess.cancelAskOpen = false;
  ctx.sess.pauseEnd();
  await pDelayed;
  ok(delayedDone === true, 'sessPause resolves cleanly after modal exits');

  // 1i3. runCountdown freezes during cancelAskOpen and resumes cleanly without hanging
  const cdCode = slice(
    html,
    'function runCountdown(totalSec, index, earlyMs, onEarly, onHold, voicePlan) {',
    'const timer = setInterval(step, 40);\n          step();\n        });\n      }'
  );
  const cdCtx = {
    sess: { cancelled: false, cancelAskOpen: false },
    cdShot: { textContent: '' },
    cdBar: { style: { strokeDashoffset: '0' } },
    VOICE_LEAD: 0,
    performance: { now: () => Date.now() },
    popNum() {}, fxTick() {}, voiceStop() {}, voiceSay() {}, voiceNumber() {}, guestCall() {},
    window: {},
    setInterval, clearInterval, Math, Promise, console
  };
  vm.createContext(cdCtx);
  vm.runInContext(cdCode, cdCtx);
  let cdDone = false;
  const pCd = cdCtx.runCountdown(0.16, 0, 0, null, null, null).then(() => { cdDone = true; });
  await new Promise((r) => setTimeout(r, 60));
  cdCtx.sess.cancelAskOpen = true;
  await new Promise((r) => setTimeout(r, 220));
  ok(cdDone === false, 'runCountdown stays paused while cancelAskOpen=true (does not fire behind warning)');
  cdCtx.sess.cancelAskOpen = false;
  await pCd;
  ok(cdDone === true, 'runCountdown resumes and finishes cleanly when cancelAskOpen clears');

  // 1i4. runCountdown exits immediately when cancelled while paused
  cdCtx.sess = { cancelled: false, cancelAskOpen: true };
  let cdCancelledDone = false;
  const pCd2 = cdCtx.runCountdown(2, 0, 0, null, null, null).then(() => { cdCancelledDone = true; });
  await new Promise((r) => setTimeout(r, 60));
  cdCtx.sess.cancelled = true;
  await pCd2;
  ok(cdCancelledDone === true, 'runCountdown exits cleanly if cancelled while paused (no interval leak)');

  // 1i5. Real pbChoose lifecycle: auto-timeout, Escape stopPropagation, backdrop click, dismiss, and zero listener leak
  const pbChooseCode = slice(
    html,
    'var _pbChoiceCancel = null;',
    'focusTimer = setTimeout(function () { if (settled) return; try { (firstSafe || box.firstChild).focus(); } catch (e) { } }, 30);\n        });\n      }'
  );
  let docKeyListeners = [], shClickListeners = [];
  const makeEl = () => {
    const handlers = {};
    return {
      hidden: true, textContent: '', className: '', type: '',
      children: [],
      get firstChild() { return this.children[0] || null; },
      set innerHTML(v) { if (v === '') this.children = []; },
      appendChild(c) { this.children.push(c); },
      focus() {},
      addEventListener(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); if (this === sh && ev === 'click') shClickListeners.push(fn); },
      removeEventListener(ev, fn) { if (handlers[ev]) handlers[ev] = handlers[ev].filter((x) => x !== fn); if (this === sh && ev === 'click') shClickListeners = shClickListeners.filter((x) => x !== fn); },
      trigger(ev, e) { (handlers[ev] || []).slice().forEach((fn) => fn(e)); }
    };
  };
  const sh = makeEl(), box = makeEl(), titleEl = makeEl(), bodyEl = makeEl();
  const pbCtx = {
    document: {
      getElementById(id) {
        if (id === 'pbChoice') return sh;
        if (id === 'pbChoiceBtns') return box;
        if (id === 'pbChoiceTitle') return titleEl;
        if (id === 'pbChoiceBody') return bodyEl;
        return null;
      },
      createElement() { return makeEl(); },
      addEventListener(ev, fn, cap) { if (ev === 'keydown' && cap === true) docKeyListeners.push(fn); },
      removeEventListener(ev, fn, cap) { if (ev === 'keydown' && cap === true) docKeyListeners = docKeyListeners.filter((x) => x !== fn); }
    },
    setTimeout, clearTimeout, Promise, console
  };
  vm.createContext(pbCtx);
  vm.runInContext(pbChooseCode, pbCtx);

  // Auto-dismiss timeout test
  const tRes = await pbCtx.pbChoose({ title: 'T', body: 'B', timeoutMs: 40, buttons: [{ label: 'Keep', value: null }, { label: 'Cancel', value: 'cancel' }] });
  ok(tRes === null && pbCtx.pbChoiceOpen() === false && docKeyListeners.length === 0 && shClickListeners.length === 0, 'pbChoose auto-dismisses on timeoutMs and cleans up all listeners');

  // Escape key test
  const pEsc = pbCtx.pbChoose({ title: 'T', body: 'B', buttons: [{ label: 'Keep', value: null }, { label: 'Cancel', value: 'cancel' }] });
  ok(pbCtx.pbChoiceOpen() === true, 'pbChoiceOpen() returns true while modal is visible');
  let prevented = false, stopped = false;
  docKeyListeners[0]({ key: 'Escape', preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  const escRes = await pEsc;
  ok(escRes === null && prevented && stopped && docKeyListeners.length === 0, 'Escape dismisses pbChoose in capture phase, stops propagation, and cleans up listeners');

  // Rapid overlap test (opening a second pbChoose cleanly cancels the first)
  const pA = pbCtx.pbChoose({ title: 'A', body: 'A', buttons: [{ label: 'Ok', value: 'a' }] });
  const pB = pbCtx.pbChoose({ title: 'B', body: 'B', buttons: [{ label: 'Ok', value: 'b' }] });
  const resA = await pA;
  pbCtx.pbChoiceDismiss();
  const resB = await pB;
  ok(resA === null && resB === null && pbCtx.pbChoiceOpen() === false && docKeyListeners.length === 0, 'overlapping pbChoose + pbChoiceDismiss settle cleanly with zero stuck promises or leaked listeners');

  // 1j. Static wiring checks on assembled booth.html
  ok(html.includes("payPaid(r.prints, r.tier, r.label, 'voucher')"), 'payCheckVoucher tags credit with source: voucher');
  ok(html.includes("payPaid(r.j.prints != null ? r.j.prints : payCfg.prints, r.j.tier || payState.tier, payState.label, 'qr')"), 'QR payment tags credit with source: qr');
  ok(html.includes("payPaid(payCfg.prints, c.tier, c.label, 'cash')"), 'cash payment tags credit with source: cash');
  ok(html.includes("payPaid(payCfg.prints, g2.tier, g2.label, 'gcash')"), 'GCash manual payment tags credit with source: gcash');
  ok(html.includes("if (e.key === 'Escape' && sess && state === 'capturing') { e.preventDefault(); requestCancelSession(); return; }"), 'Escape key during capture routes through requestCancelSession');
  ok(html.includes('if (typeof pbChoiceOpen === \'function\' && pbChoiceOpen()) return;'), 'trigger keys and boothTrigger are blocked while pbChoice modal is open');
  ok(html.includes('your voucher is still active. Tap to start when ready.'), 'pre-countdown cancel reassures guest that voucher is still active');
  ok(html.includes('#cancelSessionBtn:not([hidden]) ~ #retakeBtn:not([hidden])'), 'CSS adds visual separation between Cancel and Retake when both are shown');
}

// ------------------------------------------------------------ 2. Photographer Desk clear warnings
{
  const deskClearCode = slice(
    html,
    "document.getElementById('deskClear').addEventListener('click', async function () {",
    "showToast('Cleared ' + clearedNow + ' photo' + (clearedNow === 1 ? '' : 's') + ' from Photographer Desk list.', 2500);\n      });"
  );

  let clickHandler = null;
  let lastChoose = null;
  let chooseCount = 0;
  let nextPick = null;
  let released = 0, renders = 0, idbSaves = 0, toasts = [];

  const ctx = {
    document: {
      getElementById(id) {
        if (id === 'deskClear') return { addEventListener(ev, fn) { if (ev === 'click') clickHandler = fn; } };
        return null;
      }
    },
    deskQueue: [
      { id: '1', used: false, adj: { exp: 10 }, canvas: {} },
      { id: '2', used: false, crop: { zoom: 1.2 }, canvas: {} },
      { id: '3', used: true, canvas: {} }
    ],
    deskSel: ['1'],
    deskBulkIds: ['1', '2'],
    deskLast: { id: '3' },
    deskLastCtx: null,
    deskExecBusy: false,
    deskBulkBusy: false,
    pbReleaseShotCanvas() { released++; },
    pbReleaseCanvas() {},
    deskRenderResultCard() {},
    deskRender() { renders++; },
    deskScheduleIdbSave() { idbSaves++; },
    showToast(msg) { toasts.push(msg); },
    pbChoose: async (opts) => { chooseCount++; lastChoose = opts; return nextPick; },
    pbChoiceOpen: () => false,
    console
  };
  vm.createContext(ctx);
  vm.runInContext(deskClearCode, ctx);

  // 2a. Cancel keeps list untouched
  nextPick = null;
  await clickHandler();
  ok(chooseCount === 1, 'Photographer Desk Clear list opens warning modal');
  ok(/Clear 3 photos from list\?/.test(lastChoose.title), 'warning title states exact photo count');
  ok(/2 not yet printed or queued/.test(lastChoose.body) && /2 with edits/.test(lastChoose.body), 'warning body reports unprinted and edited counts');
  ok(lastChoose.buttons.some((b) => b.value === null) && lastChoose.buttons.some((b) => b.value === 'clear' && b.kind === 'danger'), 'warning offers safe Cancel and danger Clear list');
  ok(ctx.deskQueue.length === 3 && idbSaves === 0, 'Cancel leaves Photographer Desk queue and IDB untouched');

  // 2b. Confirm clears list
  nextPick = 'clear';
  await clickHandler();
  ok(ctx.deskQueue.length === 0 && ctx.deskSel.length === 0 && ctx.deskBulkIds.length === 0 && released === 3 && renders === 1 && idbSaves === 1, 'confirming Clear list releases canvases, empties queue, re-renders, and saves IDB');
  ok(toasts.length === 1 && /Cleared 3 photos/.test(toasts[0]), 'shows confirmation toast after clearing');

  // 2c. Empty queue does not open modal
  chooseCount = 0;
  await clickHandler();
  ok(chooseCount === 0, 'empty Photographer Desk queue does not open warning modal');

  // 2d. Double-click while pbChoiceOpen is true is ignored
  ctx.deskQueue = [{ id: '9', used: false, canvas: {} }];
  ctx.pbChoiceOpen = () => true;
  chooseCount = 0;
  await clickHandler();
  ok(chooseCount === 0 && ctx.deskQueue.length === 1, 'rapid double-click on Clear list while modal is open is ignored');
  ctx.pbChoiceOpen = () => false;

  // 2e. closeDesk dismisses any open pbChoice dialog
  ok(html.includes("function closeDesk() {\n        if (typeof pbChoiceOpen === 'function' && pbChoiceOpen() && typeof pbChoiceDismiss === 'function')"), 'closeDesk dismisses any open confirmation modal');
}

{
  const deskPrClearCode = slice(
    html,
    "if (clr) clr.addEventListener('click', async function () {",
    "showToast('Cleared Photoman prints list (saved files remain in your event folder).', 3000);\n        });"
  );

  let clickHandler = null;
  let lastChoose = null;
  let chooseCount = 0;
  let nextPick = null;
  let renders = 0, idbSaves = 0;

  const ctx = {
    clr: { addEventListener(ev, fn) { if (ev === 'click') clickHandler = fn; } },
    deskPrints: [
      { id: 'p1', queued: true, printedCopies: 0 },
      { id: 'p2', queued: false, printedCopies: 2 }
    ],
    deskPrSelId: 'p1',
    deskPrBulkSel: { p1: true },
    deskPrBulkRunning: false,
    deskPrintsRender() { renders++; },
    deskPrintsIdbSaveNow() { idbSaves++; },
    showToast() {},
    pbChoose: async (opts) => { chooseCount++; lastChoose = opts; return nextPick; },
    pbChoiceOpen: () => false,
    Object, console
  };
  vm.createContext(ctx);
  vm.runInContext(deskPrClearCode, ctx);

  nextPick = null;
  await clickHandler();
  ok(chooseCount === 1 && /Clear 2 prints from list\?/.test(lastChoose.title), 'Photoman prints Clear opens warning modal with print count');
  ok(/1 unprinted item still waiting in the Print Queue/.test(lastChoose.body), 'Photoman prints warning highlights unprinted items still queued');
  ok(ctx.deskPrints.length === 2 && idbSaves === 0, 'Cancel leaves Photoman prints list untouched');

  nextPick = 'clear';
  await clickHandler();
  ok(ctx.deskPrints.length === 0 && ctx.deskPrSelId === '' && renders === 1 && idbSaves === 1, 'confirming Clear prints list empties list and persists to IDB');
}

ok(src.includes('async function requestCancelSession()'), 'protected/src/booth.src.html contains requestCancelSession source');

if (fails) {
  console.error(fails + ' check(s) failed.');
  process.exit(1);
}
console.log('OK: voucher/paid cancel warning & Photographer Desk clear warnings');
