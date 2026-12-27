// What happened on the booth Wi-Fi and on guests' photo pages, in plain words, for camera.log ("Copy log" / "Send diagnostics log").
// Client 2026-12-27 (Windows laptop, Offline Mode): "some phones connect, often the others can't". The log had the booth Wi-Fi's own
// faults, but not how many phones were on it, when it was full, or whether guests' pages opened.
//
//  - hotspot.mjs reports the phone count it already asks Windows for, when the Wi-Fi goes off by itself, and cleared phones.
//  - photos.mjs reports guests' page and photo requests that fail, are cut off, or keep waiting, and pages whose photo never appears.
//
// Few lines on purpose: this log also carries the camera, printer and crash messages. Everything is counted in summary().
// Never in a line: a guest's code or file name (the link opens their photos) or a full address, only the last number of it.
// A phone that Windows turns away is never reported to the app, so "full" at that moment is the closest there is.

const MIN = 60_000;
export const COUNT_LINE_MS = 5 * MIN;      // an ordinary change in the phone count: one line per 5 minutes at most
export const FULL_LINE_MS = 2 * MIN;       // full / not full can flip every 15 s: one pair of lines per 2 minutes at most
export const GUEST_LINES_MAX = 6;          // failed guest pages: lines written per 10 minutes, the rest is only counted
export const GUEST_LINES_MS = 10 * MIN;
export const SUMMARY_MS = 30 * MIN;
export const CUT_MIN_MS = 2000;            // closed sooner than this: the guest tapped on or closed the page, not a Wi-Fi drop
export const SLOW_MS = 15_000;
export const SHOW_MS = MIN;               // a photo page is open and its photo has not appeared after this long
export const WAIT_MS = 30_000;             // a "your photo is on its way" page still waiting after this long
const STATION_MS = 10 * MIN;

// Why the idle phones are not being cleared while it is full (evaluateAutoRecycle in hotspot.mjs gives the reason).
const WHY = {
  'station-connected': 'idle phones are not cleared by themselves while a booth tablet or station is on this Wi-Fi',
  paused: 'auto-clear stopped after a Wi-Fi driver error',
  'crash-guard': 'auto-clear is off after a crash while starting the booth Wi-Fi',
  'disabled-or-empty': 'Auto-clear idle phones is switched off',
  'hourly-limit': 'idle phones were already cleared the most times allowed this hour',
  'active-transfer': 'a guest is opening or saving a photo',
  'recent-activity': 'a guest just opened a photo',
  'recent-join': 'a phone just joined',
  cooldown: 'idle phones were cleared less than 3 minutes ago'
};
// These stay as they are until somebody does something, so they get their own line when they show up later.
const LASTING = new Set(['station-connected', 'paused', 'crash-guard', 'disabled-or-empty', 'hourly-limit']);

export function howLong(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (s < 90) return s + ' s';
  const m = Math.round(s / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
}
export function phoneName(ua, ip) {
  const u = String(ua || '');
  const kind = /iPhone/i.test(u) ? 'iPhone' : /iPad/i.test(u) ? 'iPad' : /Android/i.test(u) ? 'Android' : 'phone';
  const last = /\.(\d{1,3})$/.exec(String(ip || ''));
  return kind + (last ? ' (.' + last[1] + ')' : '');
}
const times = (n) => n + (n === 1 ? ' time' : ' times');

// What a guest asked for, from the address alone. null = not a guest's page or photo (stations, scripts, thumbnails).
export function guestRequest(pathname) {
  const m = /^\/(o|e)\/[A-Za-z0-9_-]+(?:\/(p|s|f|v)\/([^/]+))?\/?$/.exec(String(pathname || ''));
  if (!m) return null;
  if (!m[2]) return { page: true, media: false, name: m[1] === 'o' ? 'photo page' : 'gallery page' };
  if (m[2] === 'p' || m[2] === 's') return { page: true, media: false, name: 'photo page' };
  const f = m[3];
  if (/\.(mp4|m4v|mov|webm)$/i.test(f)) return { page: false, media: true, name: 'video' };
  return { page: false, media: false, name: /\.gif$/i.test(f) ? 'GIF' : 'photo' };
}

export function createWifiLog({ log = () => { }, now = Date.now } = {}) {
  let write = log;
  const say = (m) => { try { write(m); } catch { /* the log is a convenience */ } };
  const w = {
    seen: false, clients: 0, most: 0, mostOf: 0, logged: -1, lo: 0, hi: 0, countAt: 0,
    fullAt: 0, fullLineAt: 0, fullSaid: false, fullWhySaid: new Set(), fullTimes: 0, fullMs: 0,
    venue: null, offTimes: 0, cleared: 0, badReads: 0
  };
  const g = {
    phones: new Set(), pages: 0, unshown: 0, opened: new Map(), cut: 0, missing: 0, failed: 0, waited: 0, slow: 0, slowest: 0, refused: 0,
    stations: new Map(), waits: new Map(), lineTimes: [], unsaid: 0, refusedAt: 0
  };
  let summaryAt = now(), dirty = false;

  // ---------- the booth Wi-Fi ----------
  function endFull(t) {
    if (!w.fullAt) return 0;
    const ms = t - w.fullAt;
    w.fullMs += ms;
    w.fullAt = 0;
    return ms;
  }
  // Each time Windows answers with the phone count (every 15 to 60 s while the booth Wi-Fi is on).
  function phones({ clients = 0, cap = 8, windowsMax = 0, chipMax = 0, why = '', venueWifi = '' } = {}) {
    const t = now(), n = Math.max(0, Number(clients) || 0);
    if (w.badReads >= 3) say('the phone count can be read again');
    w.badReads = 0;
    w.seen = true;
    if (n !== w.clients) dirty = true;
    w.clients = n;
    if (n > w.most) { w.most = n; w.mostOf = cap; }
    if (w.venue !== null && venueWifi !== w.venue) {
      say(venueWifi ? 'the laptop also joined the venue Wi-Fi "' + venueWifi + '" (this can make phones drop off the booth Wi-Fi)' : 'the laptop left the venue Wi-Fi "' + w.venue + '"');
    }
    w.venue = venueWifi;

    if (cap > 0 && n >= cap) {
      if (!w.fullAt) {
        w.fullAt = t; w.fullTimes++; dirty = true;
        w.fullSaid = false; w.fullWhySaid = new Set();
      }
      if (!w.fullSaid) {
        if (!w.fullLineAt || t - w.fullLineAt >= FULL_LINE_MS) {
          w.fullSaid = true; w.fullLineAt = t;
          w.logged = n; w.lo = w.hi = n; w.countAt = t;
          const limits = [windowsMax ? 'Windows allows ' + windowsMax : '', chipMax ? 'the Wi-Fi chip ' + chipMax : ''].filter(Boolean).join(', ');
          say('FULL: ' + n + ' of ' + cap + ' phones connected' + (limits ? ' (' + limits + ')' : '') + '. More phones may not be able to join.' + (WHY[why] ? ' Not cleared yet: ' + WHY[why] + '.' : ''));
          w.fullWhySaid.add(why);
        }
      } else if (LASTING.has(why) && !w.fullWhySaid.has(why)) {
        w.fullWhySaid.add(why);
        say('still full (' + howLong(t - w.fullAt) + '): ' + WHY[why]);
      }
      return;
    }
    if (w.fullAt) {
      const ms = endFull(t);
      if (w.fullSaid) {
        w.logged = n; w.lo = w.hi = n; w.countAt = t;
        say('not full any more: ' + n + ' of ' + cap + ' phones, it was full for about ' + howLong(ms));
      }
    }
    if (w.logged < 0) { w.logged = 0; w.lo = w.hi = n; }
    w.lo = Math.min(w.lo, n); w.hi = Math.max(w.hi, n);
    if ((w.lo !== w.logged || w.hi !== w.logged) && (!w.countAt || t - w.countAt >= COUNT_LINE_MS)) {
      say('phones connected: ' + n + ' of ' + cap + (w.countAt && w.lo !== w.hi ? ' (between ' + w.lo + ' and ' + w.hi + ' since the last count)' : ''));
      w.logged = n; w.lo = w.hi = n; w.countAt = t;
    }
  }
  // Windows did not answer: without this line, no counts in the log would look like no phones.
  function countFailed(error) {
    w.badReads++;
    if (w.badReads === 3) say('the phone count could not be read 3 times in a row (' + String(error || 'no answer').replace(/\s+/g, ' ').slice(0, 100) + ')');
  }
  function closeWifi() {
    endFull(now());
    w.clients = 0; w.logged = -1; w.lo = w.hi = 0; w.countAt = 0; w.venue = null; w.badReads = 0;
  }
  function wentOff() {
    const n = w.clients;
    w.offTimes++; dirty = true;
    say('the booth Wi-Fi went off by itself (' + (w.seen ? n + (n === 1 ? ' phone was' : ' phones were') + ' connected at the last count' : 'no phone count yet') + ')');
    closeWifi();
  }
  function clearedPhones() {
    w.cleared++; dirty = true;
    closeWifi();
    w.countAt = now();   // clearing has its own line already: the next count waits its normal 5 minutes
  }

  // ---------- guests' pages ----------
  function guestLine(text) {
    const t = now();
    g.lineTimes = g.lineTimes.filter((x) => t - x < GUEST_LINES_MS);
    if (g.lineTimes.length >= GUEST_LINES_MAX) { g.unsaid++; return; }
    g.lineTimes.push(t);
    say('guest ' + text + (g.unsaid ? ' (and ' + g.unsaid + ' more like this, not listed)' : ''));
    g.unsaid = 0;
  }
  // A booth tablet or station opens the same photos: it is not a guest.
  function station(ip) {
    if (g.stations.size > 200) g.stations.clear();
    g.stations.set(ip, now());
  }
  const isStation = (ip) => g.stations.has(ip) && now() - g.stations.get(ip) < STATION_MS;
  // One answer to a guest's phone is over. done = all of it was handed over, false = the connection closed first.
  function guest({ ip = '', ua = '', path = '', status = 200, done = true, ms = 0, sent = 0, size = 0, ranged = false, saving = false, waiting = false, picture = false } = {}) {
    const what = guestRequest(path);
    if (!what || isStation(ip)) return;
    dirty = true;
    if (g.phones.size < 1000) g.phones.add(ip);
    const who = phoneName(ua, ip);
    if (status >= 400) {
      if (status === 404) g.missing++; else g.failed++;
      guestLine(who + ': ' + what.name + ' not opened, ' + (status === 404 ? 'it is not on this laptop' : status === 403 ? 'this event shows guests only their own photos' : 'error ' + status));
      return;
    }
    if (!done) {
      // Phones stop and restart videos and part downloads all the time: that says nothing about the Wi-Fi.
      if (ms < CUT_MIN_MS || ranged || (what.media && !saving)) return;
      g.cut++;
      const pct = size > 0 ? Math.min(99, Math.max(0, Math.round(sent / size * 100))) : -1;
      guestLine(who + ': ' + what.name + ' cut off after ' + howLong(ms) + (pct >= 0 ? ', about ' + pct + '% sent' : '') + ' (the phone left, lost the Wi-Fi or closed the page)');
      return;
    }
    if (what.page && !waiting) g.pages++;
    if (picture && !waiting && !g.opened.has(ip) && g.opened.size < 500) g.opened.set(ip, { t: now(), who });   // until shown()
    if (!what.media && ms >= SLOW_MS) { g.slow++; g.slowest = Math.max(g.slowest, ms); }
    // The waiting page reloads itself every few seconds until the photo is there.
    const key = ip + ' ' + path;
    if (!waiting) { g.waits.delete(key); return; }
    const t = now();
    let x = g.waits.get(key);
    if (!x || t - x.last > WAIT_MS) {
      if (g.waits.size > 200) g.waits.clear();
      x = { first: t, last: t, said: false };
      g.waits.set(key, x);
    }
    x.last = t;
    if (!x.said && t - x.first >= WAIT_MS) {
      x.said = true; g.waited++;
      guestLine(who + ': still waiting for its photo after ' + howLong(t - x.first) + ' (the page opened, the photo is not on this laptop yet)');
    }
  }
  // The page says its photo is on the screen (photos.mjs, SEEN_ATTR). The surest sign there is: Windows takes a small photo from the
  // app at once, so a phone that lost the Wi-Fi while loading it does not show up as cut off.
  function shown(ip) { g.opened.delete(ip); }
  function checkShown() {
    const t = now();
    for (const [ip, o] of g.opened) {
      if (t - o.t < SHOW_MS) continue;
      g.opened.delete(ip);
      if (isStation(ip)) continue;
      g.unshown++; dirty = true;
      guestLine(o.who + ': the photo page opened, but its photo did not appear within a minute (weak signal, the phone left the Wi-Fi or closed the page)');
    }
  }
  function refused() {
    const t = now();
    g.refused++; dirty = true;
    if (!g.refusedAt || t - g.refusedAt >= GUEST_LINES_MS) { g.refusedAt = t; say('too many connections at once: a phone was turned away'); }
  }

  // ---------- the totals ----------
  // At most two lines, each short enough for the emailed report (it cuts a line at 240 characters).
  function summary() {
    const out = [], t = now();
    if (w.seen || w.offTimes) {
      const full = w.fullMs + (w.fullAt ? t - w.fullAt : 0);
      out.push('since the app opened: ' + w.clients + (w.clients === 1 ? ' phone' : ' phones') + ' now, most ' + w.most + (w.mostOf ? ' of ' + w.mostOf : '') +
        ', full ' + times(w.fullTimes) + (w.fullTimes ? ' (about ' + howLong(full) + ')' : '') +
        ', went off by itself ' + times(w.offTimes) + ', idle phones cleared ' + times(w.cleared));
    }
    if (g.phones.size || g.refused) {
      const bad = [
        g.unshown ? g.unshown + ' without its photo' : '', g.cut ? g.cut + ' cut off' : '', g.missing ? g.missing + ' not on this laptop' : '', g.failed ? g.failed + ' failed' : '',
        g.waited ? g.waited + ' kept waiting' : '', g.slow ? g.slow + ' slow (longest ' + howLong(g.slowest) + ')' : '', g.refused ? g.refused + ' turned away' : ''
      ].filter(Boolean).join(', ');
      out.push('guests since the app opened: about ' + g.phones.size + (g.phones.size === 1 ? ' phone' : ' phones') + ', ' + g.pages + (g.pages === 1 ? ' page' : ' pages') + ' opened, ' + (bad || 'none failed'));
    }
    return out;
  }
  // The totals go into the log too, so they are still there after the app is closed.
  function writeSummary() {
    summaryAt = now();
    if (!dirty) return;
    dirty = false;
    summary().forEach(say);
  }
  function tick() { checkShown(); if (now() - summaryAt >= SUMMARY_MS) writeSummary(); }

  return { setLogger: (fn) => { write = fn; }, phones, countFailed, wentOff, turnedOff: closeWifi, clearedPhones, station, guest, shown, refused, summary, writeSummary, tick };
}

// The one the app uses. initHotspot() (hotspot.mjs) gives it the logger, so its lines start with [hotspot] like the others.
export const wifiLog = createWifiLog();

// The camera report goes out by itself and the Agreement says it has no guest details, so main.mjs leaves these lines out of it.
export const GUEST_LOG_LINE = /^\S+ \[hotspot\] guests? /;

// The totals as they are now, as log lines, for the end of a copied or sent log.
export const wifiNowLines = () => wifiLog.summary().map((l) => new Date().toISOString() + ' [hotspot] ' + l);
