(function () {
  if (window.__PB4U_SUPPORT_WIDGET__) return;
  if (/^\/(support|admin|gallery|ar|station|rush)(\/|$)/i.test(location.pathname)) return;
  window.__PB4U_SUPPORT_WIDGET__ = true;

  var STORE_KEY = 'pb4u_support_session_v1';
  var MAX_PHOTOS = 3;
  var MAX_DIM = 1600;

  var state = {
    open: false,
    sessionId: '',
    sessionToken: '',
    messages: [],
    pendingPhotos: [],
    busy: false,
    sendingPhotos: false,
    status: 'open',
    humanTakeover: false,
    messengerUrl: 'https://web.facebook.com/roktetnachi/',
    active: true,
    loadedHistory: false
  };

  function loadSession() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var p = JSON.parse(raw);
      if (p && p.sessionId && p.sessionToken) {
        state.sessionId = p.sessionId;
        state.sessionToken = p.sessionToken;
      }
    } catch (e) {}
  }

  function saveSession() {
    try {
      if (state.sessionId && state.sessionToken) {
        localStorage.setItem(STORE_KEY, JSON.stringify({
          sessionId: state.sessionId,
          sessionToken: state.sessionToken
        }));
      } else {
        localStorage.removeItem(STORE_KEY);
      }
    } catch (e) {}
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function fmtTime(ms) {
    if (!ms) return '';
    try { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return ''; }
  }

  function formatMd(raw) {
    var text = esc(raw || '');
    var lines = text.split('\n');
    var out = [];
    var listType = null;
    function closeList() { if (listType) { out.push('</' + listType + '>'); listType = null; } }
    function inline(s) {
      s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]+)\)/g, function (_, lbl, url) {
        return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + lbl + '</a>';
      });
      s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, function (_, pre, url) {
        var clean = url.replace(/[.,!?;:]+$/, '');
        var trail = url.slice(clean.length);
        return pre + '<a href="' + clean + '" target="_blank" rel="noopener noreferrer">' + clean + '</a>' + trail;
      });
      s = s.replace(/(^|[\s(])(\/(?:about-us|compare|faq|downloads|lifetime|printers|cameras|updates|agreement|keychain-guide|printer-test|camera-test|laptop-check|mac-check|ipad-debug|print-station|rush|how-to-[a-z0-9-]+)\/?)/gi, function (_, pre, path) {
        return pre + '<a href="' + path + '" target="_blank" rel="noopener noreferrer">' + path + '</a>';
      });
      return s;
    }
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var ol = /^\s*\d+\.\s+(.+)$/.exec(ln);
      var ul = /^\s*[-*•]\s+(.+)$/.exec(ln);
      if (ol) {
        if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol'; }
        out.push('<li>' + inline(ol[1]) + '</li>');
      } else if (ul) {
        if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul'; }
        out.push('<li>' + inline(ul[1]) + '</li>');
      } else if (!ln.trim()) {
        closeList();
      } else {
        closeList();
        out.push('<p>' + inline(ln) + '</p>');
      }
    }
    closeList();
    return out.join('');
  }

  function compressFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//i.test(file.type || '')) {
        return reject(new Error('Please attach JPG, PNG, or WebP images only.'));
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('Could not read photo.')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('Could not decode photo.')); };
        img.onload = function () {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var scale = Math.min(1, MAX_DIM / Math.max(w, h));
          var tw = Math.max(1, Math.round(w * scale));
          var th = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, tw, th);
          ctx.drawImage(img, 0, 0, tw, th);
          var dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          if (dataUrl.length > 1800000) dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          resolve({ dataUrl: dataUrl, name: file.name || 'photo.jpg' });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function mount() {
    var host = document.createElement('div');
    host.id = 'pb4u-support-widget-host';
    var root = host.attachShadow({ mode: 'open' });

    root.innerHTML = [
      '<style>',
      ':host { all: initial; font-family: "Manrope", system-ui, -apple-system, "Segoe UI", sans-serif; }',
      '@media print { :host { display: none !important; } }',
      '* { box-sizing: border-box; }',
      '.fab {',
      '  position: fixed; right: 18px; bottom: max(18px, env(safe-area-inset-bottom, 18px)); z-index: 2147483000;',
      '  display: inline-flex; align-items: center; gap: 9px;',
      '  padding: 12px 17px; border-radius: 999px; border: 0;',
      '  background: #1C1A1E; color: #F5F1EA; cursor: pointer;',
      '  font: 800 14px/1 "Manrope", system-ui, sans-serif;',
      '  box-shadow: 0 12px 32px rgba(28, 26, 30, .28), 0 0 0 1px rgba(255,255,255,.12) inset;',
      '  transition: transform .16s ease, background .16s ease;',
      '}',
      '.fab:hover { transform: translateY(-2px); background: #2A262D; }',
      '.fab .ic { width: 26px; height: 26px; border-radius: 50%; background: #C93D27; color: #fff; display: inline-flex; align-items: center; justify-content: center; flex: none; }',
      '.fab.hidden { display: none; }',

      '.panel {',
      '  position: fixed; right: 18px; bottom: max(18px, env(safe-area-inset-bottom, 18px)); z-index: 2147483001;',
      '  width: min(392px, calc(100vw - 24px)); height: min(590px, calc(100dvh - 36px));',
      '  background: #FFFEFC; border: 1px solid #E4DCCF; border-radius: 20px;',
      '  box-shadow: 0 24px 64px rgba(20, 16, 18, .28);',
      '  display: none; flex-direction: column; overflow: hidden; color: #1C1A1E;',
      '}',
      '.panel.open { display: flex; }',
      '.panel.dragover::after {',
      '  content: "Drop photo(s) here to attach"; position: absolute; inset: 8px; z-index: 30;',
      '  border: 2.5px dashed #C93D27; border-radius: 14px; background: rgba(251,237,234,.95);',
      '  color: #A9301D; font-weight: 800; font-size: 15px; display: flex; align-items: center; justify-content: center;',
      '}',

      '.head { background: #1C1A1E; color: #F5F1EA; padding: 12px 14px; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex: none; }',
      '.head-l { display: flex; align-items: center; gap: 9px; min-width: 0; }',
      '.av { width: 32px; height: 32px; border-radius: 10px; background: linear-gradient(135deg, #C93D27, #E4674E); color: #fff; display: flex; align-items: center; justify-content: center; flex: none; }',
      '.htitle { font-weight: 800; font-size: 14.5px; line-height: 1.15; }',
      '.hsub { font-size: 11.5px; color: #D7CEC6; display: flex; align-items: center; gap: 5px; margin-top: 2px; }',
      '.dot { width: 7px; height: 7px; border-radius: 50%; background: #34D399; display: inline-block; }',
      '.head-r { display: flex; align-items: center; gap: 5px; }',
      '.hb { background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.2); color: #F5F1EA; border-radius: 8px; padding: 5px 8px; font: 700 11.5px/1 inherit; cursor: pointer; text-decoration: none; }',
      '.hb:hover { background: rgba(255,255,255,.18); }',
      '.hb.red { background: #C93D27; border-color: #C93D27; color: #fff; }',
      '.hb.close { font-size: 17px; padding: 3px 8px; }',

      '.msgs { flex: 1 1 auto; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; background: #FFFEFC; }',
      '.welcome { background: #FAF6F0; border: 1px solid #E4DCCF; border-radius: 14px; padding: 13px; font-size: 13px; line-height: 1.5; color: #4A444B; }',
      '.welcome b { color: #1C1A1E; }',
      '.chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 9px; }',
      '.chip { background: #fff; border: 1px solid #E4DCCF; border-radius: 999px; padding: 6px 10px; font: 700 12px inherit; color: #1C1A1E; cursor: pointer; }',
      '.chip:hover { border-color: #C93D27; background: #FBEDEA; }',

      '.row { display: flex; flex-direction: column; max-width: 88%; gap: 3px; }',
      '.row.user { align-self: flex-end; align-items: flex-end; }',
      '.row.assistant, .row.admin { align-self: flex-start; align-items: flex-start; }',
      '.meta { font-size: 10.5px; font-weight: 700; color: #655F66; padding: 0 3px; }',
      '.bub { padding: 9px 12px; border-radius: 14px; font-size: 13.5px; line-height: 1.5; word-break: break-word; }',
      '.row.user .bub { background: #1C1A1E; color: #FBF8F4; border-bottom-right-radius: 4px; }',
      '.row.assistant .bub { background: #F6F1EA; color: #1C1A1E; border: 1px solid #E4DCCF; border-bottom-left-radius: 4px; }',
      '.row.admin .bub { background: #E6F4F0; color: #123D34; border: 1px solid #BCE0D4; border-bottom-left-radius: 4px; }',
      '.bub p { margin: 0 0 6px; } .bub p:last-child { margin: 0; }',
      '.bub ul, .bub ol { margin: 4px 0 6px; padding-left: 18px; } .bub li { margin: 2px 0; }',
      '.bub code { font-family: ui-monospace, Consolas, monospace; font-size: 12px; padding: 1px 4px; border-radius: 4px; background: rgba(0,0,0,.07); }',
      '.bub a { color: #C93D27; font-weight: 700; }',
      '.row.user .bub a { color: #FFA28E; }',
      '.photos { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }',
      '.photos img { width: 82px; height: 82px; object-fit: cover; border-radius: 8px; cursor: zoom-in; border: 1px solid rgba(255,255,255,.2); }',
      '.typing { display: inline-flex; align-items: center; gap: 7px; padding: 8px 11px; border-radius: 12px; background: #F6F1EA; border: 1px solid #E4DCCF; font-size: 12.5px; font-weight: 600; color: #655F66; }',

      '.human-drawer { display: none; padding: 12px; background: #FAF6F0; border-top: 1px solid #E4DCCF; flex: none; font-size: 12.5px; }',
      '.human-drawer.open { display: block; }',
      '.human-drawer input, .human-drawer textarea { width: 100%; margin: 4px 0 6px; padding: 8px 10px; border-radius: 9px; border: 1px solid #DDD3C4; font: 13px inherit; background: #fff; }',
      '.h-acts { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }',
      '.btn-sm { padding: 7px 12px; border-radius: 999px; border: 1px solid #DDD3C4; background: #fff; color: #1C1A1E; font: 700 12px inherit; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; }',
      '.btn-sm.pri { background: #C93D27; border-color: #C93D27; color: #fff; }',
      '.btn-sm.fb { background: #0866FF; border-color: #0866FF; color: #fff; }',

      '.foot { border-top: 1px solid #E4DCCF; background: #FAF7F2; padding: 9px 10px; flex: none; }',
      '.err { display: none; margin-bottom: 6px; padding: 7px 9px; border-radius: 9px; background: #FDECEA; color: #9A2614; font-size: 12px; font-weight: 600; }',
      '.err.show { display: block; }',
      '.prevs { display: none; flex-wrap: wrap; gap: 6px; margin-bottom: 7px; }',
      '.prevs.show { display: flex; }',
      '.pi { position: relative; width: 54px; height: 54px; border-radius: 8px; overflow: hidden; border: 1px solid #DDD3C4; }',
      '.pi img { width: 100%; height: 100%; object-fit: cover; display: block; }',
      '.pi button { position: absolute; top: 2px; right: 2px; width: 18px; height: 18px; border-radius: 50%; border: 0; background: rgba(0,0,0,.78); color: #fff; font-size: 12px; line-height: 1; cursor: pointer; }',
      '.comp { display: flex; align-items: flex-end; gap: 6px; background: #fff; border: 1.5px solid #E4DCCF; border-radius: 13px; padding: 6px; }',
      '.comp:focus-within { border-color: #C93D27; }',
      '.ibtn { width: 34px; height: 34px; border-radius: 9px; border: 1px solid #E4DCCF; background: #FAF7F2; color: #1C1A1E; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex: none; }',
      '.ibtn:hover { border-color: #C93D27; color: #C93D27; background: #FBEDEA; }',
      '.comp textarea { flex: 1 1 auto; border: 0; outline: 0; background: transparent; font: 13.5px/1.4 inherit; color: #1C1A1E; resize: none; max-height: 92px; min-height: 22px; padding: 6px 2px; }',
      '.sbtn { height: 34px; padding: 0 13px; border-radius: 9px; border: 0; background: #C93D27; color: #fff; font: 800 13px inherit; cursor: pointer; flex: none; }',
      '.sbtn:disabled { opacity: .5; cursor: not-allowed; }',

      '.lb { position: fixed; inset: 0; z-index: 2147483005; background: rgba(15,13,18,.9); display: none; align-items: center; justify-content: center; padding: 16px; cursor: zoom-out; }',
      '.lb.open { display: flex; }',
      '.lb img { max-width: 94vw; max-height: 90vh; border-radius: 10px; }',
      '@media (max-width: 520px) {',
      '  .panel { right: 0; bottom: 0; width: 100vw; height: 88dvh; border-radius: 18px 18px 0 0; }',
      '  .fab { right: 12px; bottom: max(12px, env(safe-area-inset-bottom, 12px)); padding: 10px 14px; font-size: 13px; }',
      '}',
      '</style>',

      '<button type="button" class="fab" id="fab" aria-label="Open AI Support Chat">',
      '  <span class="ic"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span>',
      '  <span>AI Support · Send Photo</span>',
      '</button>',

      '<section class="panel" id="panel" aria-label="photobooth4u AI Support Chat">',
      '  <div class="head">',
      '    <div class="head-l">',
      '      <div class="av"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.9 4.2L18 9l-4.1 1.8L12 15l-1.9-4.2L6 9l4.1-1.8L12 3z"/></svg></div>',
      '      <div><div class="htitle">AI Support</div><div class="hsub"><span class="dot"></span><span id="wSub">Ask or send photos</span></div></div>',
      '    </div>',
      '    <div class="head-r">',
      '      <button type="button" class="hb red" id="wHumanBtn">Human</button>',
      '      <a class="hb" href="/support/" title="Open full-page chat">&nearr;</a>',
      '      <button type="button" class="hb close" id="wCloseBtn" aria-label="Close">&times;</button>',
      '    </div>',
      '  </div>',
      '  <div class="msgs" id="wMsgs"></div>',
      '  <div class="human-drawer" id="wHumanBox">',
      '    <div style="font-weight:800;margin-bottom:4px;">Notify our Human Team</div>',
      '    <input id="wHName" type="text" maxlength="80" placeholder="Your name (optional)">',
      '    <input id="wHContact" type="text" maxlength="120" placeholder="FB name, email, or phone">',
      '    <input id="wHCode" type="text" maxlength="32" placeholder="Booking / License code (optional)">',
      '    <div class="h-acts">',
      '      <button type="button" class="btn-sm pri" id="wHSend">Notify Team</button>',
      '      <a class="btn-sm fb" id="wHMessenger" href="https://web.facebook.com/roktetnachi/" target="_blank" rel="noopener noreferrer">Messenger &nearr;</a>',
      '      <button type="button" class="btn-sm" id="wHCancel">Close</button>',
      '    </div>',
      '    <div id="wHMsg" style="margin-top:5px;color:#1D6E60;font-weight:700;"></div>',
      '  </div>',
      '  <div class="foot">',
      '    <div class="err" id="wErr"></div>',
      '    <div class="prevs" id="wPrevs"></div>',
      '    <form class="comp" id="wForm" autocomplete="off">',
      '      <input type="file" id="wFile" accept="image/jpeg,image/png,image/webp,image/*" multiple hidden>',
      '      <button type="button" class="ibtn" id="wPickBtn" title="Attach photo/screenshot (up to 3)">',
      '        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
      '      </button>',
      '      <textarea id="wInput" rows="1" maxlength="2500" placeholder="Ask a question or paste/attach a photo…"></textarea>',
      '      <button type="submit" class="sbtn" id="wSend">Send</button>',
      '    </form>',
      '  </div>',
      '</section>',
      '<div class="lb" id="wLb"><img id="wLbImg" alt="Concern photo"></div>'
    ].join('\n');

    document.body.appendChild(host);

    var q = function (id) { return root.getElementById(id); };
    var fab = q('fab');
    var panel = q('panel');
    var msgsEl = q('wMsgs');
    var prevsEl = q('wPrevs');
    var errEl = q('wErr');
    var inp = q('wInput');

    function showErr(m) {
      errEl.textContent = m || '';
      errEl.classList.toggle('show', !!m);
    }

    function renderPrevs() {
      prevsEl.innerHTML = '';
      prevsEl.classList.toggle('show', state.pendingPhotos.length > 0);
      state.pendingPhotos.forEach(function (p, idx) {
        var d = document.createElement('div');
        d.className = 'pi';
        d.innerHTML = '<img src="' + p.dataUrl + '" alt="preview"><button type="button" title="Remove">&times;</button>';
        d.querySelector('button').addEventListener('click', function () {
          state.pendingPhotos.splice(idx, 1);
          renderPrevs();
        });
        prevsEl.appendChild(d);
      });
    }

    function renderMsgs() {
      msgsEl.innerHTML = '';
      if (!state.messages.length) {
        var w = document.createElement('div');
        w.className = 'welcome';
        w.innerHTML =
          '<b>Hi! Need help with photobooth4u?</b><br>Ask in English or Tagalog/Taglish, or attach a <b>photo/screenshot</b> of your printer, camera, or error screen.' +
          '<div class="chips">' +
            '<button type="button" class="chip" data-act="photo">&#128247; Send a photo</button>' +
            '<button type="button" class="chip" data-q="My printer is not printing or the print size looks wrong.">Printer help</button>' +
            '<button type="button" class="chip" data-q="My camera will not connect over USB.">Camera help</button>' +
            '<button type="button" class="chip" data-q="What are the Discount Season plans and Free Trial details?">Plans &amp; trial</button>' +
          '</div>';
        w.querySelectorAll('.chip').forEach(function (btn) {
          btn.addEventListener('click', function () {
            if (btn.getAttribute('data-act') === 'photo') q('wFile').click();
            else send(btn.getAttribute('data-q'));
          });
        });
        msgsEl.appendChild(w);
      }

      state.messages.forEach(function (m) {
        var row = document.createElement('div');
        row.className = 'row ' + (m.role || 'assistant');
        var who = m.role === 'user' ? 'You' : (m.role === 'admin' ? 'photobooth4u Team' : 'AI Support');
        row.innerHTML = '<div class="meta">' + who + (m.at ? ' · ' + esc(fmtTime(m.at)) : '') + '</div>';
        var bub = document.createElement('div');
        bub.className = 'bub';
        bub.innerHTML = m.text
          ? (m.role === 'user' ? '<p>' + esc(m.text).replace(/\n/g, '<br>') + '</p>' : formatMd(m.text))
          : '<p><em>Attached photo(s)</em></p>';
        if (m.images && m.images.length) {
          var g = document.createElement('div');
          g.className = 'photos';
          m.images.forEach(function (im) {
            var img = document.createElement('img');
            img.src = im.url || im.dataUrl;
            img.alt = im.name || 'Photo';
            img.addEventListener('click', function () {
              q('wLbImg').src = img.src;
              q('wLb').classList.add('open');
            });
            g.appendChild(img);
          });
          bub.appendChild(g);
        }
        row.appendChild(bub);
        msgsEl.appendChild(row);
      });

      if (state.busy) {
        var t = document.createElement('div');
        t.className = 'typing';
        t.textContent = state.sendingPhotos ? 'Inspecting your photo(s)…' : 'Typing reply…';
        msgsEl.appendChild(t);
      }
      msgsEl.scrollTop = msgsEl.scrollHeight;
    }

    async function addFiles(list) {
      showErr('');
      var arr = Array.prototype.slice.call(list || []);
      for (var i = 0; i < arr.length; i++) {
        if (state.pendingPhotos.length >= MAX_PHOTOS) {
          showErr('Max ' + MAX_PHOTOS + ' photos per message.');
          break;
        }
        try {
          state.pendingPhotos.push(await compressFile(arr[i]));
        } catch (e) {
          showErr(e.message || 'Invalid photo.');
        }
      }
      renderPrevs();
    }

    async function fetchHistory(silent) {
      if (!state.sessionId || !state.sessionToken) return;
      try {
        var r = await fetch('/api/support', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'history', sessionId: state.sessionId, sessionToken: state.sessionToken })
        });
        if (r.status === 404) {
          state.sessionId = ''; state.sessionToken = ''; saveSession(); return;
        }
        var j = await r.json().catch(function () { return {}; });
        if (r.ok && j.ok) {
          state.loadedHistory = true;
          state.status = j.status || 'open';
          state.humanTakeover = !!j.humanTakeover;
          if (j.messengerUrl) { state.messengerUrl = j.messengerUrl; q('wHMessenger').href = j.messengerUrl; }
          if ((j.messages || []).length !== state.messages.length || !silent) {
            state.messages = j.messages || [];
            renderMsgs();
          }
        }
      } catch (e) {}
    }

    async function send(override) {
      if (state.busy) return;
      showErr('');
      var text = (override !== undefined ? override : inp.value).trim();
      var photos = state.pendingPhotos.slice();
      if (!text && !photos.length) return;

      state.messages.push({
        id: 'tmp_' + Date.now(),
        role: 'user',
        text: text,
        at: Date.now(),
        images: photos.map(function (p) { return { dataUrl: p.dataUrl, name: p.name }; })
      });
      if (override === undefined) { inp.value = ''; inp.style.height = 'auto'; }
      state.pendingPhotos = [];
      renderPrevs();

      state.busy = true;
      state.sendingPhotos = photos.length > 0;
      q('wSend').disabled = true;
      renderMsgs();

      try {
        var r = await fetch('/api/support', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'send',
            sessionId: state.sessionId || undefined,
            sessionToken: state.sessionToken || undefined,
            message: text,
            images: photos,
            pageUrl: location.pathname
          })
        });
        var j = await r.json().catch(function () { return {}; });
        if (j.sessionId && j.sessionToken) {
          state.sessionId = j.sessionId; state.sessionToken = j.sessionToken; saveSession();
        }
        if (j.messengerUrl) { state.messengerUrl = j.messengerUrl; q('wHMessenger').href = j.messengerUrl; }
        if (!r.ok) {
          if (Array.isArray(j.messages)) state.messages = j.messages;
          showErr(j.error || 'Could not reach AI Support.');
        } else {
          state.status = j.status || state.status;
          state.humanTakeover = !!j.humanTakeover;
          if (Array.isArray(j.messages)) state.messages = j.messages;
        }
      } catch (e) {
        showErr('Network error — please try again or tap Human.');
      }

      state.busy = false;
      state.sendingPhotos = false;
      q('wSend').disabled = false;
      renderMsgs();
    }

    function setOpen(on) {
      state.open = !!on;
      panel.classList.toggle('open', state.open);
      fab.classList.toggle('hidden', state.open);
      if (state.open) {
        loadSession();
        if (state.sessionId && state.sessionToken && !state.loadedHistory) fetchHistory(false);
        else renderMsgs();
        setTimeout(function () { inp.focus(); }, 60);
      }
    }

    fab.addEventListener('click', function () { setOpen(true); });
    q('wCloseBtn').addEventListener('click', function () { setOpen(false); });
    q('wPickBtn').addEventListener('click', function () { q('wFile').click(); });
    q('wFile').addEventListener('change', function () { addFiles(this.files); this.value = ''; });
    q('wForm').addEventListener('submit', function (e) { e.preventDefault(); send(); });
    inp.addEventListener('input', function () {
      inp.style.height = 'auto';
      inp.style.height = Math.min(92, Math.max(22, inp.scrollHeight)) + 'px';
    });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
    inp.addEventListener('paste', function (e) {
      var items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      var imgs = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === 'file' && /^image\//i.test(items[i].type)) {
          var f = items[i].getAsFile();
          if (f) imgs.push(f);
        }
      }
      if (imgs.length) { e.preventDefault(); addFiles(imgs); }
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      panel.addEventListener(ev, function (e) { e.preventDefault(); panel.classList.add('dragover'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      panel.addEventListener(ev, function (e) { e.preventDefault(); panel.classList.remove('dragover'); });
    });
    panel.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
    });

    q('wHumanBtn').addEventListener('click', function () {
      q('wHumanBox').classList.toggle('open');
      q('wHMsg').textContent = '';
    });
    q('wHCancel').addEventListener('click', function () { q('wHumanBox').classList.remove('open'); });
    q('wHSend').addEventListener('click', async function () {
      var btn = this;
      btn.disabled = true;
      q('wHMsg').textContent = 'Notifying team…';
      try {
        var r = await fetch('/api/support', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'escalate',
            sessionId: state.sessionId || undefined,
            sessionToken: state.sessionToken || undefined,
            name: q('wHName').value.trim(),
            contact: q('wHContact').value.trim(),
            code: q('wHCode').value.trim(),
            pageUrl: location.pathname
          })
        });
        var j = await r.json().catch(function () { return {}; });
        if (j.sessionId && j.sessionToken) {
          state.sessionId = j.sessionId; state.sessionToken = j.sessionToken; saveSession();
        }
        state.status = 'escalated';
        q('wHMsg').textContent = 'Team notified! You can wait here or message us on Messenger.';
      } catch (e) {
        q('wHMsg').textContent = 'Could not notify — please tap Messenger.';
      }
      btn.disabled = false;
    });

    q('wLb').addEventListener('click', function () {
      this.classList.remove('open');
      q('wLbImg').src = '';
    });

    // Poll gently for admin replies while open & escalated/humanTakeover
    setInterval(function () {
      if (state.open && !document.hidden && !state.busy && state.sessionId && (state.status === 'escalated' || state.humanTakeover)) {
        fetchHistory(true);
      }
    }, 15000);

    // Check public config; hide launcher cleanly if admin disabled chatbot
    fetch('/api/support').then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.messengerUrl) {
        state.messengerUrl = j.messengerUrl;
        q('wHMessenger').href = j.messengerUrl;
      }
      if (j && j.enabled === false) {
        fab.classList.add('hidden');
      }
    }).catch(function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
