/* photobooth4u: "Delete photos" on the booth's own gallery page (/e/<event>/ and /e/<event>/p/<file>).
   The laptop app, the Android app and the iPad app all serve this same file as /owner.js, and only to the booth itself: a guest's phone
   gets an empty file, and the delete address refuses anyone who is not on the booth. Keep the 3 copies the same
   (desktop/lib/owner.js, android share/owner.js, ios/photobooth4u/owner.js): scripts/test-delete-photos.mjs checks it. */
(function () {
  var m = /^\/e\/([A-Za-z0-9_-]+)(?:\/p\/([^\/]+))?\/?$/.exec(location.pathname);
  if (!m || window.__pbOwner) return;
  window.__pbOwner = true;
  var slug = m[1], one = '', NOTE = String(window.PB_OWNER_NOTE || 'This cannot be undone.');
  if (m[2]) { try { one = decodeURIComponent(m[2]); } catch (e) { return; } }
  var sel = {}, on = false, busy = false, BATCH = 20;

  var st = document.createElement('style');
  st.textContent = '.pbo-bar,.pbo-ov,.pbo-bar *,.pbo-ov *{box-sizing:border-box;font-family:inherit}' +
    '.pbo-bar{position:fixed;left:50%;bottom:max(14px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:80;display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:8px;width:max-content;max-width:calc(100vw - 20px);padding:8px;border-radius:18px;background:#1C1A1E;color:#fff;box-shadow:0 12px 34px rgba(0,0,0,.35)}' +
    '.pbo-bar.pbo-one{position:static;transform:none;margin:6px auto 20px;padding:0;background:none;box-shadow:none}.pbo-one .pbo-b{background:#fff;color:#C93D27;border:1.5px solid #EADFD3}' +
    '.pbo-bar span{font-weight:700;font-size:14px;padding:0 8px;white-space:nowrap}' +
    '.pbo-b{min-height:44px;padding:0 16px;border:0;border-radius:12px;background:rgba(255,255,255,.14);color:#fff;font-weight:800;font-size:14px;cursor:pointer;white-space:nowrap}' +
    '.pbo-b.red{background:#C93D27}.pbo-b:disabled{opacity:.45;cursor:default}' +
    '.pbo-t{position:relative!important}.pbo-tick{position:absolute;right:8px;top:8px;z-index:2;pointer-events:none;width:28px;height:28px;border-radius:50%;border:2.5px solid #fff;background:rgba(28,26,30,.45);box-shadow:0 1px 6px rgba(0,0,0,.4);font:800 16px/23px sans-serif;text-align:center;color:#fff}' +
    '.pbo-t.pbo-on{outline:4px solid #C93D27;outline-offset:-4px}.pbo-on .pbo-tick{background:#C93D27}' +
    '.pbo-ov{position:fixed;inset:0;z-index:90;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(28,26,30,.62)}' +
    '.pbo-card{width:min(420px,100%);padding:22px;border-radius:20px;background:#fff;color:#1C1A1E;text-align:left;box-shadow:0 24px 60px rgba(0,0,0,.35)}' +
    '.pbo-card h2{margin:0 0 8px;font-size:20px;font-weight:800}.pbo-card p{margin:0 0 14px;font-size:14.5px;line-height:1.5;color:#4b464c}' +
    '.pbo-card label{display:flex;gap:10px;align-items:flex-start;margin:0 0 16px;font-size:14.5px;line-height:1.45;font-weight:600;cursor:pointer}.pbo-card input{width:22px;height:22px;flex:none;margin:0}' +
    '.pbo-row{display:flex;gap:8px;flex-wrap:wrap}.pbo-row .pbo-b{flex:1;color:#1C1A1E;background:#EFE9DF}.pbo-row .pbo-b.red{color:#fff;background:#C93D27}';
  document.head.appendChild(st);

  function mk(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(cls, text, fn) { var b = mk('button', 'pbo-b' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); fn(); }); return b; }
  function nameOf(a) {
    var h = String(a.getAttribute('href') || ''), pre = '/e/' + slug + '/p/';
    if (h.indexOf(pre) !== 0) return '';
    try { return decodeURIComponent(h.slice(pre.length).replace(/[?#].*$/, '')); } catch (e) { return ''; }
  }
  function tiles() { return one ? [] : [].filter.call(document.querySelectorAll('a[href]'), nameOf); }
  function shown(a) { return a.getClientRects().length > 0; }      // the Prints / GIFs tabs hide the others
  function session(n) { var x = /^((?:BONUS_)?\d+)_/.exec(n); return x ? x[1] : ''; }
  function words(list) {
    var pics = list.every(function (n) { return /\.(jpe?g|png|webp)$/i.test(n); });
    return list.length + (pics ? ' photo' : ' file') + (list.length === 1 ? '' : 's');
  }
  function picked() { return Object.keys(sel).filter(function (k) { return sel[k]; }); }

  var bar = mk('div', 'pbo-bar' + (one ? ' pbo-one' : ''));       // on one photo's page it sits under the page's own buttons, not over them
  document.body.appendChild(bar);
  if (!one) document.body.style.paddingBottom = '96px';
  function draw() {
    bar.innerHTML = '';
    if (one) { bar.appendChild(btn('', '\uD83D\uDDD1\uFE0F Delete this ' + (/\.(jpe?g|png|webp)$/i.test(one) ? 'photo' : 'file'), function () { ask([one]); })); return; }
    if (!on) { bar.appendChild(btn('', '\uD83D\uDDD1\uFE0F Delete photos', function () { on = true; sel = {}; draw(); mark(); })); return; }
    var n = picked().length, vis = tiles().filter(shown), all = vis.length > 0 && vis.every(function (a) { return sel[nameOf(a)]; });
    bar.appendChild(mk('span', '', n ? n + ' selected' : 'Tap the photos to delete'));
    bar.appendChild(btn('', all ? 'Select none' : 'Select all (' + vis.length + ')', function () { vis.forEach(function (a) { sel[nameOf(a)] = !all; }); draw(); mark(); }));
    bar.appendChild(btn('', 'Cancel', function () { on = false; sel = {}; draw(); mark(); }));
    var del = btn('red', '\uD83D\uDDD1\uFE0F Delete' + (n ? ' (' + n + ')' : ''), function () { ask(picked()); });
    del.disabled = !n;
    bar.appendChild(del);
  }
  function mark() {
    tiles().forEach(function (a) {
      var tick = a.querySelector('.pbo-tick'), yes = on && !!sel[nameOf(a)];
      a.classList.toggle('pbo-t', on); a.classList.toggle('pbo-on', yes);
      if (!on) { if (tick) tick.remove(); return; }
      if (!tick) { tick = mk('span', 'pbo-tick'); a.appendChild(tick); }      // an element of its own: the page's GIF and SOLO badges are the tile's ::after
      tick.textContent = yes ? '\u2713' : '';
    });
  }
  document.addEventListener('click', function (e) {
    if (!on || busy) return;
    var a = e.target.closest ? e.target.closest('a[href]') : null, n = a && nameOf(a);
    if (n) { e.preventDefault(); e.stopPropagation(); sel[n] = !sel[n]; draw(); mark(); return; }
    if (e.target.closest && e.target.closest('.tab')) setTimeout(draw, 0);       // another tab: "Select all" counts what it shows
  }, true);

  function ask(list) {
    if (!list.length || busy) return;
    var have = {}, ses = {};
    list.forEach(function (n) { have[n] = 1; if (session(n)) ses[session(n)] = 1; });
    var more = tiles().map(nameOf).filter(function (n) { return !have[n] && ses[session(n)]; });
    var ov = mk('div', 'pbo-ov'), card = mk('div', 'pbo-card'), chk = null, row = mk('div', 'pbo-row');
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true');
    card.appendChild(mk('h2', '', 'Delete ' + words(list) + '?'));
    card.appendChild(mk('p', '', NOTE));
    var go = btn('red', '', function () { run(chk && chk.checked ? list.concat(more) : list, ov, card); });
    function label() { go.textContent = 'Delete ' + words(chk && chk.checked ? list.concat(more) : list); }
    if (more.length) {
      var lb = mk('label'); chk = mk('input'); chk.type = 'checkbox'; chk.addEventListener('change', label);
      lb.appendChild(chk); lb.appendChild(mk('span', '', 'Also delete the ' + more.length + ' other file' + (more.length === 1 ? '' : 's') + ' from the same session' + (Object.keys(ses).length === 1 ? '' : 's') + ' (single shots, GIFs, videos)'));
      card.appendChild(lb);
    }
    label();
    row.appendChild(btn('', 'Keep', function () { ov.remove(); })); row.appendChild(go);
    card.appendChild(row); ov.appendChild(card);
    ov.addEventListener('click', function (e) { if (e.target === ov && !busy) ov.remove(); });
    document.body.appendChild(ov);
  }

  async function run(list, ov, card) {
    busy = true;
    var done = 0, bad = 0, why = '';
    card.innerHTML = '';
    var h = mk('h2', '', 'Deleting\u2026'), p = mk('p', '', '0 of ' + list.length);
    card.appendChild(h); card.appendChild(p);
    for (var i = 0; i < list.length; i += BATCH) {
      var part = list.slice(i, i + BATCH);
      try {
        var r = await fetch('/e/' + slug + '/delete', { method: 'POST', headers: { 'content-type': 'application/json', 'x-pb4u-owner': '1' }, body: JSON.stringify({ files: part }) });
        var j = await r.json().catch(function () { return {}; });
        if (!r.ok || !j.ok) throw new Error(j.error || 'The booth did not answer.');
        done += (j.deleted || []).length; bad += (j.failed || []).length; if (j.error) why = j.error;
      } catch (e) { bad += part.length; why = String((e && e.message) || e); if (!done) break; }
      p.textContent = done + ' of ' + list.length;
    }
    busy = false;
    h.textContent = bad || done < list.length ? 'Not everything was deleted' : 'Deleted';
    p.textContent = done + ' of ' + list.length + ' deleted.' + (why ? ' ' + why : '');
    var row = mk('div', 'pbo-row');
    row.appendChild(btn('red', 'OK', function () { if (one && done) location.replace('/e/' + slug + '/'); else location.reload(); }));
    card.appendChild(row);
    if (!bad && !why && done === list.length) setTimeout(function () { if (one) location.replace('/e/' + slug + '/'); else location.reload(); }, 1200);
  }
  draw();
})();
