// Bridge between the booth page and the app (no Node access for the page).
const { contextBridge, ipcRenderer } = require('electron');
const IS_WIN_STORE = process.platform === 'win32' && !!process.windowsStore;

contextBridge.exposeInMainWorld('pb4u', {
  desktop: true,
  windowsStore: IS_WIN_STORE,
  // This laptop's address for guests' phones (http://<ip>:<port>) or null when it isn't on a network.
  lanBase: () => ipcRenderer.sendSync('pb4u:lan'),
  localBase: () => ipcRenderer.sendSync('pb4u:localBase'),
  graphicsInfo: () => ipcRenderer.invoke('pb4u:graphicsInfo'),
  laptopHealth: () => ipcRenderer.invoke('pb4u:laptopHealth'),
  screenRotation: () => ipcRenderer.invoke('pb4u:screenRotation'),
  setScreenRotation: (deg) => ipcRenderer.invoke('pb4u:setScreenRotation', Number(deg) || 0),
  // The end of the app's own log (camera.log): why the app closed, camera and printer messages. A string, '' when there is none.
  appLogTail: (maxChars) => ipcRenderer.invoke('pb4u:appLogTail', Number(maxChars) || 0),
  setSafeGraphics: (mode, restart) => ipcRenderer.invoke('pb4u:setSafeGraphics', String(mode || 'auto'), !!restart),
  // The Wi-Fi this laptop is on: { ssid, pass, open, passKnown } (ssid is '' when it isn't on Wi-Fi).
  wifi: (force) => ipcRenderer.invoke('pb4u:wifi', !!force),
  // The booth's own Wi-Fi (Windows): { supported, on, wanted, busy, ssid, pass, auto, error, needsSetup }
  hotspot: () => ipcRenderer.invoke('pb4u:hotspot'),
  hotspotSet: (on) => ipcRenderer.invoke('pb4u:hotspotSet', !!on),
  hotspotAuto: (on) => ipcRenderer.invoke('pb4u:hotspotAuto', !!on),
  hotspotAutoRecycle: (on) => ipcRenderer.invoke('pb4u:hotspotAutoRecycle', !!on),
  hotspotRecycle: () => ipcRenderer.invoke('pb4u:hotspotRecycle'),
  hotspotRaiseLimit: (target) => ipcRenderer.invoke('pb4u:hotspotRaiseLimit', target),
  // Option 1: notify the app that a photo session has begun (wakes hotspot from idle if needed).
  hotspotWake: () => ipcRenderer.invoke('pb4u:hotspotWake'),
  // The app calls fn(info) whenever the hotspot changes (on, off, locked), so the page doesn't have to poll.
  onHotspot: (fn) => { ipcRenderer.on('pb4u:hotspotChanged', (e, info) => { try { fn(info); } catch (err) { /* ignore */ } }); },
  // Saves the operator's own booth Wi-Fi name and password (Windows): { ok, error, info }
  hotspotCreds: (ssid, pass) => ipcRenderer.invoke('pb4u:hotspotCreds', String(ssid || ''), String(pass || '')),
  hotspotSetup: () => ipcRenderer.invoke('pb4u:hotspotSetup'),
  hotspotFixFirewall: () => ipcRenderer.invoke('pb4u:hotspotFixFirewall'),
  info: () => ipcRenderer.invoke('pb4u:info'),
  activate: (code, label, trialName) => ipcRenderer.invoke('pb4u:activate', String(code || ''), String(label || ''), String(trialName || '')),
  activateOffline: (text) => ipcRenderer.invoke('pb4u:activateOffline', String(text || '')),
  renameDevice: (label) => ipcRenderer.invoke('pb4u:renameDevice', String(label || '')),
  setMode: (mode) => ipcRenderer.invoke('pb4u:setMode', String(mode || '')),
  checkin: () => ipcRenderer.invoke('pb4u:checkin'),
  syncNow: () => ipcRenderer.invoke('pb4u:syncNow'),
  onSetupSynced: (fn) => { ipcRenderer.on('pb4u:setupSynced', (e, info) => { try { fn(info); } catch (err) { /* ignore */ } }); },
  deactivate: () => ipcRenderer.invoke('pb4u:deactivate'),
  openPhotos: (folderUrl) => ipcRenderer.invoke('pb4u:openPhotos', folderUrl ? String(folderUrl) : ''),
  choosePhotos: () => ipcRenderer.invoke('pb4u:choosePhotos'),
  // Save a file the booth made (e.g. the Wi-Fi sign) with a Save As box: null when cancelled, else { ok, path, dir } / { ok:false, error }
  saveFile: (name, bytes) => ipcRenderer.invoke('pb4u:saveFile', String(name || ''), bytes),
  // Video Guestbook DSLR 1080p FFmpeg finalizer
  vgFinalize: (req) => ipcRenderer.invoke('pb4u:vgFinalize', req || {}),
  // GIF / Flipbook -> looping MP4 FFmpeg encoder fallback
  encodeGifMp4: (req) => ipcRenderer.invoke('pb4u:encodeGifMp4', req || {}),
  // 360 videos
  spinInfo: () => ipcRenderer.invoke('pb4u:spinInfo'),
  spinChoose: () => ipcRenderer.invoke('pb4u:spinChoose'),
  spinScan: () => ipcRenderer.invoke('pb4u:spinScan'),
  spinEnv: () => ipcRenderer.invoke('pb4u:spinEnv'),
  spinFxList: () => ipcRenderer.invoke('pb4u:spinFxList'),
  spinMusic: (clear) => ipcRenderer.invoke('pb4u:spinMusic', !!clear),
  spinMusicAdd: () => ipcRenderer.invoke('pb4u:spinMusicAdd'),
  spinConnect: (test) => ipcRenderer.invoke('pb4u:spinConnect', !!test),
  spinExtra: (req) => ipcRenderer.invoke('pb4u:spinExtra', { name: String((req && req.name) || ''), kind: (req && req.kind) === 'square' ? 'square' : 'gif' }),
  spinStingerAdd: () => ipcRenderer.invoke('pb4u:spinStingerAdd'),
  spinStingerRemove: (name) => ipcRenderer.invoke('pb4u:spinStingerRemove', String(name || '')),
  spinLookOffer: (offer) => ipcRenderer.invoke('pb4u:spinLookOffer', offer || {}),
  spinPicks: () => ipcRenderer.invoke('pb4u:spinPicks'),
  spinSendSet: (cfg) => ipcRenderer.invoke('pb4u:spinSendSet', cfg || {}),
  spinClipsSet: (list) => ipcRenderer.invoke('pb4u:spinClipsSet', Array.isArray(list) ? list : []),
  spinSendTake: () => ipcRenderer.invoke('pb4u:spinSendTake'),
  spinArmState: () => ipcRenderer.invoke('pb4u:spinArmState'),
  spinArmCmd: (cmd) => ipcRenderer.invoke('pb4u:spinArmCmd', String(cmd || '')),
  spinStats: (folderKey, subfolder) => ipcRenderer.invoke('pb4u:spinStats', String(folderKey || ''), String(subfolder || '')),
  spinMusicRemove: (name) => ipcRenderer.invoke('pb4u:spinMusicRemove', String(name || '')),
  spinIntro: (clear) => ipcRenderer.invoke('pb4u:spinIntro', !!clear),
  spinOutro: (clear) => ipcRenderer.invoke('pb4u:spinOutro', !!clear),
  spinOverlay: (bytes) => ipcRenderer.invoke('pb4u:spinOverlay', bytes),
  spinFxBake: (bytes) => ipcRenderer.invoke('pb4u:spinFxBake', bytes),
  spinProxy: (name) => ipcRenderer.invoke('pb4u:spinProxy', name),
  spinProcess: (req) => ipcRenderer.invoke('pb4u:spinProcess', req),
  spinJob: (id) => ipcRenderer.invoke('pb4u:spinJob', id),
  spinCancel: (id) => ipcRenderer.invoke('pb4u:spinCancel', id),
  spinPrepareSyncAudio: (name) => ipcRenderer.invoke('pb4u:spinPrepareSyncAudio', String(name || '')),
  spinExtractFrames: (req) => ipcRenderer.invoke('pb4u:spinExtractFrames', req),
  spinDelete: (name) => ipcRenderer.invoke('pb4u:spinDelete', name),
  setWallCue: (action, text, durationMs) => ipcRenderer.invoke('pb4u:setWallCue', action, text, durationMs),
  spinShare: (name, folderKey, subfolder, outName, look) => ipcRenderer.invoke('pb4u:spinShare', String(name || ''), String(folderKey || ''), String(subfolder || ''), String(outName || ''), String(look || '')),
  spinStationUrl: (slug) => ipcRenderer.invoke('pb4u:spinStationUrl', slug ? String(slug) : ''),
  spinWallUrl: (slug) => ipcRenderer.invoke('pb4u:spinWallUrl', slug ? String(slug) : ''),
  spinStats: (slug) => ipcRenderer.invoke('pb4u:spinStats', slug ? String(slug) : ''),
  // Roving photos sent from a phone
  roveInfo: () => ipcRenderer.invoke('pb4u:roveInfo'),
  roveScan: () => ipcRenderer.invoke('pb4u:roveScan'),
  roveTake: (name) => ipcRenderer.invoke('pb4u:roveTake', String(name || '')),
  roveStateSet: (st) => ipcRenderer.invoke('pb4u:roveStateSet', st || {}),
  roveCmdTake: () => ipcRenderer.invoke('pb4u:roveCmdTake'),
  onRovePreviewReq: (fn) => { ipcRenderer.on('pb4u:rovePreviewReq', (e, req) => { try { fn(req); } catch (err) { /* ignore */ } }); },
  rovePreviewRes: (reqId, result) => ipcRenderer.send('pb4u:rovePreviewRes', String(reqId || ''), result || { ok: false }),
  payPhoneSet: (st) => ipcRenderer.invoke('pb4u:payPhoneSet', st || {}),
  payPhoneInfo: () => ipcRenderer.invoke('pb4u:payPhoneInfo'),
  payPhoneForget: () => ipcRenderer.invoke('pb4u:payPhoneForget'),
  onPayPhoneReq: (fn) => { ipcRenderer.on('pb4u:payPhoneReq', (e, req) => { try { fn(req); } catch (err) { /* ignore */ } }); },
  payPhoneRes: (reqId, result) => ipcRenderer.send('pb4u:payPhoneRes', String(reqId || ''), result || { ok: false }),
  // Guests asking for a print
  news: () => ipcRenderer.invoke('pb4u:news'),
  // The operator tapped "Print photo" on an earlier photo in All photos: the booth prints it now.
  printNowTake: () => ipcRenderer.invoke('pb4u:printNowTake'),
  printNowDone: (id, ok, msg) => ipcRenderer.invoke('pb4u:printNowDone', String(id || ''), !!ok, String(msg || '')),
  printConfigSet: (cfg) => ipcRenderer.invoke('pb4u:printConfigSet', cfg || null),
  guestPrintSet: (on) => ipcRenderer.invoke('pb4u:guestPrintSet', !!on),
  guestViewSet: (mode) => ipcRenderer.invoke('pb4u:guestViewSet', String(mode || '')),
  printReqList: () => ipcRenderer.invoke('pb4u:printReqList'),
  printReqDone: (id) => ipcRenderer.invoke('pb4u:printReqDone', String(id || '')),
  printReqRead: (id) => ipcRenderer.invoke('pb4u:printReqRead', String(id || '')),
  studioFolders: (key, sub) => ipcRenderer.invoke('pb4u:studioFolders', String(key || ''), String(sub || '')),
  studioList: (slug) => ipcRenderer.invoke('pb4u:studioList', String(slug || '')),
  studioRead: (slug, name) => ipcRenderer.invoke('pb4u:studioRead', String(slug || ''), String(name || '')),
  studioFiles: (slug) => ipcRenderer.invoke('pb4u:studioFiles', String(slug || '')),
  studioDelete: (slug, names) => ipcRenderer.invoke('pb4u:studioDelete', String(slug || ''), (Array.isArray(names) ? names : []).map(String)),
  // Photographer desk folder watching & standalone window
  deskFolder: () => ipcRenderer.invoke('pb4u:deskFolder'),
  deskChoose: () => ipcRenderer.invoke('pb4u:deskChoose'),
  deskScan: () => ipcRenderer.invoke('pb4u:deskScan'),
  deskRead: (name) => ipcRenderer.invoke('pb4u:deskRead', String(name || '')),
  openPhotomanWindow: () => ipcRenderer.invoke('pb4u:openPhotomanWindow'),
  focusBoothWindow: () => ipcRenderer.invoke('pb4u:focusBoothWindow'),
  onPhotomanState: (fn) => { ipcRenderer.on('pb4u:photomanState', (e, info) => { try { fn(info); } catch (err) { /* ignore */ } }); },
  ipadInfo: () => ipcRenderer.invoke('pb4u:ipadInfo'),
  ipadSet: (on, renewPin) => ipcRenderer.invoke('pb4u:ipadSet', !!on, !!renewPin),
  copy: (t) => ipcRenderer.invoke('pb4u:copy', String(t || '')),
  openUrl: (u) => ipcRenderer.invoke('pb4u:openUrl', String(u || '')),
  quit: () => ipcRenderer.invoke('pb4u:quit'),
  freeCamera: () => ipcRenderer.invoke('pb4u:freeCamera'),
  usbScan: () => ipcRenderer.invoke('pb4u:usbScan'),
  // Reconnects an Instax printer set up before (Bluetooth), by its name: { ok, name } / { ok:false, error }
  bluetoothReconnect: (name) => ipcRenderer.invoke('pb4u:bluetoothReconnect', String(name || '')),
  bridge: {
    info: () => ipcRenderer.invoke('pb4u:bridgeInfo'),
    renew: () => ipcRenderer.invoke('pb4u:bridgeRenew'),
    pushState: (state) => ipcRenderer.invoke('pb4u:bridgeState', state || {}),
    sendEvent: (ev) => ipcRenderer.invoke('pb4u:bridgeEvent', ev || {}),
    camCmd: (cmd) => ipcRenderer.invoke('pb4u:bridgeCamCmd', cmd || {}),
    onStatus: (fn) => { ipcRenderer.on('pb4u:bridgeStatus', (e, info) => { try { fn(info); } catch (err) { /* ignore */ } }); },
    onAction: (fn) => { ipcRenderer.on('pb4u:bridgeAction', (e, act) => { try { fn(act); } catch (err) { /* ignore */ } }); }
  },
  update: IS_WIN_STORE ? null : {
    info: () => ipcRenderer.invoke('pb4u:update'),
    check: () => ipcRenderer.invoke('pb4u:updateCheck'),
    download: () => ipcRenderer.invoke('pb4u:updateDownload'),
    open: () => ipcRenderer.invoke('pb4u:updateOpen'),
    install: () => ipcRenderer.invoke('pb4u:updateInstall'),
    on: (fn) => { ipcRenderer.on('pb4u:update', (e, info) => { try { fn(info); } catch (err) { /* ignore */ } }); },
    // The renter closed the app with an update waiting and chose "Open App updates": show Setup → App & device → App updates.
    onOpenAppUpdates: (fn) => { ipcRenderer.on('pb4u:openAppUpdates', () => { try { fn(); } catch (err) { /* ignore */ } }); }
  },
  sensor: {
    probe: () => ipcRenderer.invoke('pb4u:sensorProbe'),
    start: () => ipcRenderer.invoke('pb4u:sensorStart'),
    stop: () => ipcRenderer.invoke('pb4u:sensorStop'),
    read: () => ipcRenderer.invoke('pb4u:sensorRead'),
    onData: (fn) => {
      const h = (e, sample) => { try { fn(sample); } catch (err) { /* ignore */ } };
      ipcRenderer.on('pb4u:sensorData', h);
      return () => ipcRenderer.removeListener('pb4u:sensorData', h);
    }
  },
  lanStation: {
    info: (refresh) => ipcRenderer.invoke('pb4u:lanStationInfo', !!refresh),
    newPin: () => ipcRenderer.invoke('pb4u:lanStationNewPin'),
    setPrinters: (opts) => ipcRenderer.invoke('pb4u:lanStationSetPrinters', opts || {}),
    setTestSizes: (sizes) => ipcRenderer.invoke('pb4u:lanStationSetTestSizes', sizes),
    setMode: (mode) => ipcRenderer.invoke('pb4u:lanStationSetMode', String(mode || '')),
    jobPages: (id) => ipcRenderer.invoke('pb4u:lanStationJobPages', String(id || '')),
    approveJob: (id, opts) => ipcRenderer.invoke('pb4u:lanStationApproveJob', String(id || ''), opts || {}),
    dismissJob: (id) => ipcRenderer.invoke('pb4u:lanStationDismissJob', String(id || '')),
    printAll: () => ipcRenderer.invoke('pb4u:lanStationPrintAll'),
    dismissAll: () => ipcRenderer.invoke('pb4u:lanStationDismissAll'),
    testPrint: (printer, specOrTwoUp) => ipcRenderer.invoke('pb4u:lanStationTestPrint', String(printer || ''), specOrTwoUp),
    onJob: (fn) => { ipcRenderer.on('pb4u:lanStationJob', (e, info) => { try { fn(info); } catch (err) { /* ignore */ } }); }
  },
  onLicence: (fn) => { ipcRenderer.on('pb4u:licence', (e, info) => { try { fn(info); } catch (err) { /* ignore */ } }); }
});
