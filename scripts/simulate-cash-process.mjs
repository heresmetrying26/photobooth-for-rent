// Cash acceptor, start to finish, on a virtual clock:
//
//   coin / bill acceptor (pulse trains)  ->  ESP32 firmware  ->  Bluetooth / keyboard link
//        ->  the REAL booth code (protected/src/cash/cash-acceptor.js + the payment block of protected/booth.html)
//        ->  a paid session
//
// The firmware is a line-for-line port of public/cash-acceptor/esp32-cash-acceptor.ino. "current" is the sketch as it
// shipped; "hardened" adds what the simulation showed was missing (credit held while the link is down, a grace window
// after cash closes, one-way keyboard mode always listening). Run from the repo root (after `npm run build`):
//
//   node scripts/simulate-cash-process.mjs                    both firmwares, summary table
//   node scripts/simulate-cash-process.mjs --verbose          also print every event of every run
//   node scripts/simulate-cash-process.mjs --firmware=current only the sketch as it shipped
//
// Exit code 1 only when something the booth or the hardened firmware must get right fails.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

const repo = process.cwd();
const args = process.argv.slice(2);
const VERBOSE = args.includes('--verbose');
const FW_ARG = (args.find((a) => a.startsWith('--firmware=')) || '--firmware=both').split('=')[1];
const FIRMWARES = FW_ARG === 'both' ? ['current', 'hardened'] : [FW_ARG];

const cashSrc = readFileSync(join(repo, 'protected', 'src', 'cash', 'cash-acceptor.js'), 'utf8');
const boothHtml = readFileSync(join(repo, 'protected', 'booth.html'), 'utf8');
const sIdx = boothHtml.indexOf("var ESP32_LIGHT_KEY = 'pb_esp32_light';");
const eIdx = boothHtml.indexOf('\n      // ---- Voucher ticket helpers', sIdx);
if (!(sIdx > 0 && eIdx > sIdx)) { console.error('Cannot find the payment block in protected/booth.html. Run: npm run build'); process.exit(2); }
const boothSlice = boothHtml.slice(sIdx, eIdx);

// ---------------------------------------------------------------------------------------------------------------
// ESP32 firmware model (virtual millis). Mirrors the .ino: ISR debounce, 10 ms loop, pulse-train gaps, command handler.
// ---------------------------------------------------------------------------------------------------------------
const COIN_PESOS_PER_PULSE = 1, BILL_PESOS_PER_PULSE = 10;
const PULSE_DEBOUNCE_MS = 22, COIN_TRAIN_GAP_MS = 320, BILL_TRAIN_GAP_MS = 420;
const CASH_GRACE_MS = 12000, BUSY_AFTER_MS = 700;

function makeFirmware(variant, opts) {
  const hardened = variant === 'hardened';
  const fw = {
    variant, oneWay: !!opts.oneWay,                    // BT_MODE 1: keyboard, cannot receive commands
    bootAt: 0, now: 0,
    coinPulses: 0, coinLast: 0, billPulses: 0, billLast: 0,
    cashAccepting: false, graceUntil: -1, heldPesos: 0, appSpoke: false,
    link: { up: false },                               // Bluetooth client connected (keyboard: paired and typing)
    nvs: { held: 0 },                                  // flash (Preferences): survives a reboot
    busySent: false, billFirst: 0,
    log: [], deliver: () => { }, deliverLine: () => { }
  };
  const requireCashOpen = hardened && fw.oneWay ? false : true;      // #if BT_MODE == 1 -> REQUIRE_CASH_OPEN 0
  const ms = () => fw.now - fw.bootAt;
  const note = (m) => fw.log.push(m);

  fw.reboot = (at) => {
    fw.bootAt = at; fw.coinPulses = fw.billPulses = 0; fw.coinLast = fw.billLast = 0;
    fw.cashAccepting = false; fw.graceUntil = -1; fw.appSpoke = false;
    fw.heldPesos = hardened ? fw.nvs.held : 0;
    note('firmware booted' + (fw.heldPesos ? ' (₱' + fw.heldPesos + ' held credit restored from flash)' : ''));
  };
  fw.edge = (pin, at) => {                             // falling edge on the pulse wire
    fw.now = at; const t = ms();
    if (pin === 'coin') { if (t - fw.coinLast >= PULSE_DEBOUNCE_MS) { fw.coinPulses++; fw.coinLast = t; } }
    else if (t - fw.billLast >= PULSE_DEBOUNCE_MS) { if (fw.billPulses === 0) fw.billFirst = t; fw.billPulses++; fw.billLast = t; }
  };
  const linkReady = () => {
    if (!hardened) return fw.link.up;
    if (fw.oneWay) return fw.link.up;                  // keyboard: paired is all we can know
    return fw.link.up && fw.appSpoke;                  // BLE / SPP: the app has subscribed (it has sent a command)
  };
  const transmit = (pesos) => { fw.deliver(pesos); note('sent c' + pesos); };
  fw.sendCredit = (pesos, bypass) => {
    if (pesos === 0 || pesos > 5000) return;
    const accepting = fw.cashAccepting || (hardened && (fw.now - fw.graceUntil) < 0 && fw.graceUntil >= 0) || !requireCashOpen;
    if (requireCashOpen && !bypass && !accepting) { note('DROPPED ₱' + pesos + ' (cash was not open)'); fw.dropped = (fw.dropped || 0) + pesos; return; }
    if (hardened && !linkReady()) { fw.heldPesos += pesos; fw.nvs.held = fw.heldPesos; note('holding ₱' + pesos + ' until the app is back (held ₱' + fw.heldPesos + ')'); return; }
    if (!hardened && !fw.link.up) { note('LOST ₱' + pesos + ' (no Bluetooth client to send to)'); fw.lost = (fw.lost || 0) + pesos; return; }
    transmit(pesos);
  };
  fw.loop = (at) => {                                  // one pass of loop(), called every 10 ms
    fw.now = at; const t = ms();
    let c = 0, b = 0;
    if (fw.coinPulses > 0 && (t - fw.coinLast) >= COIN_TRAIN_GAP_MS) { c = fw.coinPulses; fw.coinPulses = 0; }
    if (fw.billPulses > 0 && (t - fw.billLast) >= BILL_TRAIN_GAP_MS) { b = fw.billPulses; fw.billPulses = 0; }
    // A long bill train is still going: tell the booth (serial / Bluetooth only, never typed as a keyboard).
    if (hardened && !fw.oneWay && !fw.busySent && fw.billPulses > 0 && (t - fw.billFirst) >= BUSY_AFTER_MS && linkReady()) { fw.busySent = true; fw.deliverLine('busy'); note('sent busy'); }
    if (c > 0) fw.sendCredit(c * COIN_PESOS_PER_PULSE, false);
    if (b > 0) { fw.busySent = false; fw.sendCredit(b * BILL_PESOS_PER_PULSE, false); }
    if (hardened && fw.heldPesos > 0 && linkReady()) {
      const p = fw.heldPesos; fw.heldPesos = 0; fw.nvs.held = 0; note('releasing held ₱' + p); transmit(p);
    }
  };
  fw.receive = (cmd) => {                              // handleAppCommand()
    fw.appSpoke = true;
    const closing = () => { if (hardened && fw.cashAccepting) fw.graceUntil = fw.now + CASH_GRACE_MS; fw.cashAccepting = false; };
    if (cmd === 'cash_open') fw.cashAccepting = true;
    else if (cmd === 'cash_close' || cmd === 'payment_success' || cmd === 'session_idle' || cmd === 'session_end' || cmd === 'session_cancel' || cmd === 'all_off') closing();
    note('RX: ' + cmd);
  };
  fw.reboot(0);
  return fw;
}

// ---------------------------------------------------------------------------------------------------------------
// Booth model: the real code, with a virtual clock and timers.
// ---------------------------------------------------------------------------------------------------------------
function makeBooth(fw, { chosenLink }) {
  const clock = { now: Date.UTC(2026, 11, 3, 10, 0, 0) };
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.now); } static now() { return clock.now; } }
  const timers = []; let tid = 1;
  const addTimer = (fn, msDelay, every) => { const id = tid++; timers.push({ id, at: clock.now + Math.max(0, msDelay || 0), fn, every: every || 0 }); return id; };
  const dropTimer = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
  const store = {}, els = new Map(), winListeners = {}, toasts = [], sent = [], events = [];
  const classList = () => { const s = new Set(); return { toggle: (c, f) => { if (f === undefined) { s.has(c) ? s.delete(c) : s.add(c); } else if (f) s.add(c); else s.delete(c); return s.has(c); }, add: (...cs) => cs.forEach((c) => s.add(c)), remove: (...cs) => cs.forEach((c) => s.delete(c)), contains: (c) => s.has(c) }; };
  const getEl = (id) => {
    if (!els.has(id)) {
      const L = {};
      const el = { id, hidden: false, disabled: false, value: '', checked: false, options: [], textContent: '', innerHTML: '', src: '', style: {}, dataset: {}, classList: classList(),
        addEventListener: (ev, fn) => { (L[ev] = L[ev] || []).push(fn); },
        click: () => (L.click || []).forEach((fn) => fn.call(el, { target: el })),
        closest: () => null, isConnected: true, setAttribute() { }, getAttribute: () => null,
        _fire: (ev, evt) => (L[ev] || []).forEach((fn) => fn.call(el, evt || { target: el })) };
      els.set(id, el);
    }
    return els.get(id);
  };
  const ctx = {
    window: { __PB: { payOpt: true, offline: true }, addEventListener: (t, f) => { (winListeners[t] = winListeners[t] || []).push(f); } },
    document: { body: { classList: classList() }, documentElement: { classList: classList() }, hidden: false, getElementById: getEl, querySelectorAll: () => [], addEventListener: () => { } },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; }, key: (i) => Object.keys(store)[i] ?? null, get length() { return Object.keys(store).length; } },
    navigator: { onLine: false }, crypto: globalThis.crypto || webcrypto, AbortController: globalThis.AbortController,
    fetch: async () => ({ status: 500, json: async () => ({}) }), TextEncoder, TextDecoder,
    Date: FakeDate, Math, parseInt, Number, String, Array, Object, JSON, Promise, Set, URL, console,
    setTimeout: (fn, m) => addTimer(fn, m, 0), clearTimeout: dropTimer, setInterval: (fn, m) => addTimer(fn, m, m), clearInterval: dropTimer,
    DESKTOP: false, DESKTOP_ONLINE: true, state: 'idle', pickOpen: false, printing: false, flowBusy: false,
    printPrefs: { voucherPrinter: false }, payBatches: [], renderPayBatches: () => { }, setupScopeEvent: () => 'ev_sim',
    showToast: (m) => { toasts.push(m); events.push('toast: ' + m); }, postApi: async () => ({ status: 500, j: {} }),
    refreshPrintUI: () => { }, payChanged: () => { }, cashApply: () => { }, buildLayoutPicker: () => { }, refreshD7Tabs: () => { }
  };
  vm.createContext(ctx);
  vm.runInContext(cashSrc, ctx);
  ctx._sent = sent; ctx._fw = fw; ctx._clock = clock;
  // The booth's command writer, wired to the simulated ESP32. Keyboard mode has no way back to the ESP32.
  ctx._twoWay = chosenLink !== 'keyboard';
  vm.runInContext(`cashSend = function (cmd) {
    var c = String(cmd || '').trim(); if (!c) return false;
    _sent.push(c);
    if (!_twoWay || !_fw.link.up) return false;
    _fw.receive(c); return true;
  };`, ctx);
  vm.runInContext(boothSlice, ctx);
  const run = (code) => vm.runInContext(code, ctx);

  fw.deliver = (pesos) => {                            // ESP32 -> booth over the chosen link
    if (chosenLink === 'keyboard') {
      const h = (winListeners.keydown || [])[0];
      if (h) for (const k of ('c' + pesos).split('').concat('Enter')) h({ key: k, target: { tagName: 'BODY' }, preventDefault() { }, stopPropagation() { }, stopImmediatePropagation() { } });
    } else run('cashFeedText(' + JSON.stringify('c' + pesos + '\n') + ', "ble")');
    events.push('booth heard c' + pesos);
  };
  fw.deliverLine = (line) => { if (chosenLink !== 'keyboard') { run('cashFeedText(' + JSON.stringify(line + '\n') + ', "ble")'); events.push('booth heard "' + line + '"'); } };

  const sim = {
    ctx, run, getEl, toasts, sent, events, clock, fw, store,
    t0: clock.now,
    at: () => ((clock.now - sim.t0) / 1000).toFixed(1) + 's',
    scheduled: [],
    after(msDelay, fn) { sim.scheduled.push({ at: clock.now + msDelay, fn }); sim.scheduled.sort((a, b) => a.at - b.at); },
    advance(msTotal) {
      const end = clock.now + msTotal;
      while (clock.now < end) {
        clock.now += 10;
        while (sim.scheduled.length && sim.scheduled[0].at <= clock.now) sim.scheduled.shift().fn();
        fw.loop(clock.now);
        for (let guard = 0; guard < 50; guard++) {
          const due = timers.filter((t) => t.at <= clock.now).sort((a, b) => a.at - b.at)[0];
          if (!due) break;
          if (due.every) due.at += due.every; else dropTimer(due.id);
          try { due.fn(); } catch (e) { events.push('timer error: ' + e.message); }
        }
      }
    },
    // A coin / bill acceptor sends one low pulse per unit; the sketch counts falling edges.
    pulses(pin, count, { startMs = 0, periodMs = 100 } = {}) {
      for (let i = 0; i < count; i++) sim.after(startMs + i * periodMs, () => fw.edge(pin, clock.now));
    },
    bill(peso, startMs = 1500) { const n = peso / BILL_PESOS_PER_PULSE; sim.after(Math.max(0, startMs - 1), () => events.push('guest inserts ₱' + peso + ' bill (' + n + ' pulses)')); sim.pulses('bill', n, { startMs, periodMs: 100 }); return n * 100 + startMs; },
    coin(peso, startMs = 600) { const n = peso / COIN_PESOS_PER_PULSE; sim.after(Math.max(0, startMs - 1), () => events.push('guest inserts ₱' + peso + ' coin (' + n + ' pulses)')); sim.pulses('coin', n, { startMs, periodMs: 90 }); return n * 90 + startMs; },
    balance: () => run('cashBalance()'),
    stats: () => run('cashStats()'),
    session: () => run('payCredit()')
  };
  // Virtual-clock logger for firmware notes
  return sim;
}

function newRun(variant, { chosenLink = 'ble', price = 50, dual = false, expireMin = 10 } = {}) {
  const fw = makeFirmware(variant, { oneWay: chosenLink === 'keyboard' });
  const sim = makeBooth(fw, { chosenLink });
  sim.run(`cashSetChosenLink(${JSON.stringify(chosenLink)});`);
  sim.run(`payCfg = cleanPay({ mode: 'off', cash: true, dual: ${dual}, price: ${price}, prints: 2, cashExpire: true, cashExpireMin: ${expireMin} }); setPayCredit(null); cashSetBalance(0); cashStatsReset();`);
  if (chosenLink === 'keyboard') { sim.run('cashStart(false)'); fw.link.up = true; }
  else { sim.run('cashLink.state = "ready"; cashLink.mode = "ble";'); fw.link.up = true; }
  return sim;
}
// What the booth does when the Bluetooth link comes back: it re-sends the current state.
function reconnect(sim) {
  sim.fw.link.up = true; sim.fw.appSpoke = false;
  sim.events.push('link back: booth re-sends its state');
  const cmds = sim.run('(function(){ var c = cashStateHook(); return Array.isArray(c) ? c : [c]; })()');
  for (const c of cmds) if (c) sim.run('cashSend(' + JSON.stringify(c) + ')');
}
const opened = (sim, gateFn) => { sim.ctx._gate = null; sim.run('var __gate = payGate();'); return sim.run('__gate'); };

// ---------------------------------------------------------------------------------------------------------------
// Scenarios. Each returns { ok, detail } so the table can show what happened.
// ---------------------------------------------------------------------------------------------------------------
const results = [];   // { id, title, kind: 'firmware' | 'booth', byFw: { current: {ok, detail}, hardened: {...} } }
function scenario(id, title, kind, fn) { results.push({ id, title, kind, fn, byFw: {} }); }

scenario('F1', 'Guest pays ₱50 price with ₱20 bill + ₱20 bill + ₱10 coin', 'firmware', async (v) => {
  const sim = newRun(v); opened(sim);
  sim.run('payState.view') === 'payCash' || null;
  sim.advance(300);
  const t1 = sim.bill(20); sim.advance(t1 + 1500);
  const t2 = sim.bill(20); sim.advance(t2 + 1500);
  const t3 = sim.coin(10); sim.advance(t3 + 1000);
  sim.advance(3500);
  const granted = !!sim.session();
  const cmds = sim.sent.filter((c) => /^(price|cash_|payment_)/.test(c)).join('|');
  return { ok: granted && sim.balance() === 0 && /payment_success/.test(cmds), detail: 'session granted=' + granted + ', credit left ₱' + sim.balance() + ', commands: ' + cmds, sim };
});

scenario('F2', 'Guest overpays: ₱100 bill on a ₱50 session', 'firmware', async (v) => {
  const sim = newRun(v); opened(sim); sim.advance(300);
  const t = sim.bill(100); sim.advance(t + 3500);
  const left = sim.balance();
  return { ok: !!sim.session() && left === 50, detail: 'session granted=' + !!sim.session() + ', ₱' + left + ' stays as credit for the next guest', sim };
});

scenario('F3', 'Guest inserts a ₱1000 bill (100 pulses): does the screen show it was taken while it counts?', 'firmware', async (v) => {
  const sim = newRun(v); opened(sim); sim.advance(300);
  sim.bill(1000, 1500);
  sim.advance(1500 + 2500);                              // 2.5 s after the first pulse: the train is far from over
  const midScreen = sim.getEl('payCashAsk').textContent;
  let heardAt = null;
  for (let i = 0; i < 400 && heardAt === null; i++) { sim.advance(100); if (sim.stats().inTotal >= 1000) heardAt = sim.clock.now - sim.t0 - 1500; }
  const secs = heardAt === null ? null : (heardAt / 1000);
  const counting = /Counting/.test(midScreen);
  return { ok: secs !== null && secs <= 15 && counting, detail: 'after 2.5 s the screen says "' + midScreen + '"; credit arrives ' + (secs === null ? 'never' : secs.toFixed(1) + ' s after the bill went in'), sim };
});

scenario('F4', 'Bluetooth drops, guest inserts ₱50, link returns 20 s later', 'firmware', async (v) => {
  const sim = newRun(v, { price: 100 }); opened(sim); sim.advance(300);
  sim.fw.link.up = false; sim.events.push('Bluetooth link drops');
  const t = sim.bill(50); sim.advance(t + 1500);
  sim.advance(20000); reconnect(sim); sim.advance(3000);
  const bal = sim.balance();
  return { ok: bal === 50, detail: 'booth credit after reconnect ₱' + bal + (sim.fw.lost ? ' (ESP32 lost ₱' + sim.fw.lost + ')' : ''), sim };
});

scenario('F5', 'Second bill still going in when payment completes (cash closes under it)', 'firmware', async (v) => {
  const sim = newRun(v, { price: 50 }); opened(sim); sim.advance(300);
  const t1 = sim.bill(50, 1000);              // pays exactly
  sim.bill(20, 3200);                         // a second bill the guest pushed in just before cash closed: counted after cash_close
  sim.advance(t1 + 800);
  sim.advance(8000);
  const bal = sim.balance(), dropped = sim.fw.dropped || 0;
  return { ok: dropped === 0 && bal === 20, detail: 'extra bill credited as ₱' + bal + (dropped ? ' (ESP32 dropped ₱' + dropped + ': money taken, no credit)' : ''), sim };
});

scenario('F6', 'Keyboard-only link (one-way) with the full ESP32 sketch', 'firmware', async (v) => {
  const sim = newRun(v, { chosenLink: 'keyboard' }); opened(sim); sim.advance(300);
  const t = sim.bill(50); sim.advance(t + 3000);
  const dropped = sim.fw.dropped || 0;
  return { ok: !!sim.session(), detail: 'session granted=' + !!sim.session() + (dropped ? ' (ESP32 dropped ₱' + dropped + ': cash_open can never arrive over a keyboard)' : ''), sim };
});

scenario('F7', 'ESP32 resets (brown-out) right after taking a bill, before Bluetooth is back', 'firmware', async (v) => {
  const sim = newRun(v, { price: 100 }); opened(sim); sim.advance(300);
  const t = sim.bill(50, 800);
  sim.fw.link.up = false;                                // link drops with the reset
  sim.advance(800 + 5 * 100 + 600);                     // the bill is counted (train gap passed) while the link is down
  sim.fw.reboot(sim.clock.now); sim.events.push('ESP32 resets');
  sim.advance(4000); reconnect(sim); sim.advance(3000);
  const bal = sim.balance();
  return { ok: bal === 50, detail: 'booth credit after the ESP32 came back ₱' + bal, sim };
});

scenario('F8', 'Keyboard link: the ESP32 is not paired when a ₱50 bill goes in, pairs 30 s later', 'firmware', async (v) => {
  const sim = newRun(v, { chosenLink: 'keyboard', price: 100 }); opened(sim); sim.advance(300);
  sim.fw.link.up = false; sim.events.push('keyboard not paired');
  const t = sim.bill(50); sim.advance(t + 1500);
  sim.advance(30000); sim.fw.link.up = true; sim.events.push('keyboard pairs'); sim.advance(3000);
  const bal = sim.balance();
  return { ok: bal === 50, detail: 'booth credit once paired ₱' + bal + (sim.fw.lost ? ' (ESP32 lost ₱' + sim.fw.lost + ')' : ''), sim };
});

scenario('B1', 'Guest puts in ₱20 for a ₱50 session and walks away: do the numbers reconcile?', 'booth', async (v) => {
  const sim = newRun(v, { price: 50 }); opened(sim); sim.advance(300);
  const t = sim.bill(20); sim.advance(t + 1500);
  sim.run('payFinish(false)');
  sim.advance(11 * 60000);
  const s = sim.stats(), bal = sim.balance();
  const accounted = s.sold + (s.expired || 0) + (s.cleared || 0) + bal;
  return { ok: bal === 0 && accounted === s.inTotal, detail: 'cash in ₱' + s.inTotal + ' = used ₱' + s.sold + ' + expired ₱' + (s.expired || 0) + ' + cleared ₱' + (s.cleared || 0) + ' + waiting ₱' + bal + ' → ' + (accounted === s.inTotal ? 'adds up' : 'does NOT add up (₱' + (s.inTotal - accounted) + ' unaccounted)'), sim };
});

scenario('B2', 'Operator taps "Test: add ₱10": is it counted as real cash in?', 'booth', async (v) => {
  const sim = newRun(v); opened(sim); sim.advance(300);
  sim.getEl('payCashTestBtn')._fire('click');
  const s = sim.stats();
  return { ok: (s.testIn || 0) === 10, detail: 'cash in ₱' + s.inTotal + ', of which test ₱' + (s.testIn || 0) + (s.testIn ? '' : ' (test credit is mixed into the real cash count)'), sim };
});

scenario('B3', 'Operator taps "Clear credit" once with ₱70 waiting', 'booth', async (v) => {
  const sim = newRun(v); sim.run('cashCredit(50); cashCredit(20);');
  const btn = sim.getEl('payCashClearBtn');
  btn._fire('click');
  const afterOne = sim.balance();
  btn._fire('click');
  const afterTwo = sim.balance(), s = sim.stats();
  return { ok: afterOne === 70 && afterTwo === 0 && (s.cleared || 0) === 70, detail: 'after 1 tap ₱' + afterOne + ' waiting, after 2 taps ₱' + afterTwo + (s.cleared ? ', recorded as cleared ₱' + s.cleared : ', not recorded anywhere'), sim };
});

scenario('B4', 'Guest sees each bill acknowledged on the pay screen', 'booth', async (v) => {
  const sim = newRun(v, { price: 100 }); opened(sim); sim.advance(300);
  const t = sim.bill(50); sim.advance(t + 1500);
  const ask = sim.getEl('payCashAsk').textContent;
  return { ok: /₱50 received/.test(ask), detail: 'screen says: "' + ask + '"', sim };
});

scenario('B5', 'After overpaying, the "done" screen says how much credit is left', 'booth', async (v) => {
  const sim = newRun(v, { price: 50 }); opened(sim); sim.advance(300);
  const t = sim.bill(100); sim.advance(t + 1200);
  const done = sim.getEl('payDoneT').textContent;
  return { ok: /₱50 credit/.test(done), detail: 'screen says: "' + done + '"', sim };
});

scenario('B6', 'Operator taps "Start the cash count again" once', 'booth', async (v) => {
  const sim = newRun(v); sim.run('cashCredit(50); cashCredit(20);');
  const btn = sim.getEl('payCashStatsReset');
  btn._fire('click');
  const afterOne = sim.stats().inTotal;
  btn._fire('click');
  const afterTwo = sim.stats().inTotal;
  return { ok: afterOne === 70 && afterTwo === 0, detail: 'after 1 tap the count is ₱' + afterOne + ', after 2 taps ₱' + afterTwo, sim };
});

// ---------------------------------------------------------------------------------------------------------------
const mark = (r) => (r.ok ? 'PASS' : 'FAIL');
let boothFail = 0, hardenedFail = 0;
for (const sc of results) {
  const fwList = sc.kind === 'booth' ? [FIRMWARES.includes('hardened') ? 'hardened' : FIRMWARES[0]] : FIRMWARES;
  for (const v of fwList) {
    let r;
    try { r = await sc.fn(v); } catch (e) { r = { ok: false, detail: 'crashed: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e) }; }
    sc.byFw[v] = r;
    if (VERBOSE && r.sim) {
      console.log('\n--- ' + sc.id + ' [' + v + '] ' + sc.title);
      const lines = [...r.sim.events.map((e) => '  booth  ' + e), ...r.sim.fw.log.map((e) => '  esp32  ' + e)];
      lines.forEach((l) => console.log(l));
    }
    if (!r.ok && (v === 'hardened' || sc.kind === 'booth')) { if (sc.kind === 'booth') boothFail++; else hardenedFail++; }
  }
}

console.log('\nCash process simulation (virtual clock, real booth code)\n');
for (const sc of results) {
  console.log(sc.id + '  ' + sc.title);
  for (const v of Object.keys(sc.byFw)) {
    const r = sc.byFw[v];
    console.log('    ' + (sc.kind === 'booth' ? 'booth    ' : v.padEnd(9)) + mark(r) + '  ' + r.detail);
  }
}
const total = results.reduce((n, sc) => n + Object.keys(sc.byFw).length, 0);
const failed = results.reduce((n, sc) => n + Object.values(sc.byFw).filter((r) => !r.ok).length, 0);
console.log('\n' + (total - failed) + ' of ' + total + ' runs pass.');
if (boothFail || hardenedFail) { console.error('FAIL: ' + boothFail + ' booth and ' + hardenedFail + ' hardened-firmware scenario(s) fail.'); process.exit(1); }
console.log('OK: cash process simulation');
