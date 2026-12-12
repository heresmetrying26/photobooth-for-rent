import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ✓ ' + name);
}

// ---------------------------------------------------------------------------
// 1. UDP LAN Auto-Discovery Beacon (desktop/lib/lan-discovery.mjs)
// ---------------------------------------------------------------------------
console.log('\n[1/6] Testing LAN Discovery UDP beacon & security...');
const lanMod = await import('../desktop/lib/lan-discovery.mjs');

await test('buildDiscoveryPayload never leaks secret PIN or token', () => {
  const p = lanMod.buildDiscoveryPayload({
    port: 47777,
    kind: 'desktop',
    version: '1.2.0',
    host: 'EVENT-LAPTOP',
    pin: '998877',
    spinToken: 'SUPERSECRETTOKEN',
    station: { enabled: true, mode: 'auto', printers: ['DNP DS-RX1', 'EPSON L8050 Series'], pin: '998877' },
    desk: { enabled: true, printer: 'DNP DS-RX1', autoPrint: true, paperSize: '4x6', token: 'SUPERSECRETTOKEN' }
  });
  const s = JSON.stringify(p);
  assert.equal(p.app, 'photobooth4u-lan');
  assert.equal(p.port, 47777);
  assert.equal(p.station.enabled, true);
  assert.deepEqual(p.station.printers, ['DNP DS-RX1', 'EPSON L8050 Series']);
  assert.equal(p.desk.enabled, true);
  assert.equal(p.desk.printer, 'DNP DS-RX1');
  assert.equal(p.desk.autoPrint, true);
  assert.ok(!s.includes('998877'), 'PIN must NEVER appear in UDP beacon');
  assert.ok(!s.includes('SUPERSECRETTOKEN'), 'Desk token must NEVER appear in UDP beacon');
});

await test('startLanDiscovery answers PB4U_DISCOVER_V1 over real UDP socket', async () => {
  const testPort = 47891;
  lanMod.stopLanDiscovery();
  const started = lanMod.startLanDiscovery({
    port: testPort,
    getInfo: () => ({
      port: 47777,
      kind: 'desktop',
      version: '1.2.0',
      host: 'TEST-BOOTH-PC',
      station: { enabled: true, mode: 'auto', printers: ['DNP DS620', 'Canon SELPHY CP1500'] },
      desk: { enabled: true, printer: 'DNP DS620', autoPrint: true, paperSize: '4x6' }
    })
  });
  assert.equal(started, true);
  try {
    await new Promise((r) => setTimeout(r, 80));
    const reply = await new Promise((resolveReply, rejectReply) => {
      const client = dgram.createSocket('udp4');
      const timer = setTimeout(() => {
        try { client.close(); } catch { }
        rejectReply(new Error('UDP discovery timed out'));
      }, 2500);
      client.on('message', (msg) => {
        clearTimeout(timer);
        try { client.close(); } catch { }
        resolveReply(JSON.parse(msg.toString('utf8')));
      });
      const probe = Buffer.from('PB4U_DISCOVER_V1', 'utf8');
      client.send(probe, 0, probe.length, testPort, '127.0.0.1');
    });
    assert.equal(reply.app, 'photobooth4u-lan');
    assert.equal(reply.host, 'TEST-BOOTH-PC');
    assert.equal(reply.port, 47777);
    assert.deepEqual(reply.station.printers, ['DNP DS620', 'Canon SELPHY CP1500']);
    assert.equal(reply.desk.printer, 'DNP DS620');
    assert.equal(reply.desk.autoPrint, true);
  } finally {
    lanMod.stopLanDiscovery();
  }
});

// ---------------------------------------------------------------------------
// 2. Node Syntax & Photos Desk State Check
// ---------------------------------------------------------------------------
console.log('\n[2/6] Checking Node modules & Desk remote state...');
await test('node --check passes on all modified JS/MJS files', () => {
  const files = [
    'desktop/lib/lan-discovery.mjs',
    'desktop/lib/photos.mjs',
    'desktop/lib/hotspot.mjs',
    'tools/print-helper/bridge-ctrl.mjs',
    'tools/print-helper/print-helper.js'
  ];
  for (const rel of files) {
    execFileSync(process.execPath, ['--check', join(ROOT, rel)], { stdio: 'pipe' });
  }
});

await test('desktop/lib/photos.mjs roveStateSet accepts printerName, printers, autoPrint, paperSize, copies', async () => {
  const photosMod = await import('../desktop/lib/photos.mjs');
  assert.equal(typeof photosMod.roveStateSet, 'function');
  assert.equal(typeof photosMod.roveCmdTake, 'function');
  const ok = photosMod.roveStateSet({
    printerName: 'EPSON L8050 Series',
    printers: ['EPSON L8050 Series', 'DNP DS-RX1'],
    autoPrint: true,
    paperSize: '4x6',
    copies: 2
  });
  assert.equal(ok, true);
  const src = readFileSync(join(ROOT, 'desktop/lib/photos.mjs'), 'utf8');
  for (const field of ['printerName', 'printers', 'autoPrint', 'paperSize', 'copies', 'printNow', 'cmd.name = name']) {
    assert.ok(src.includes(field), 'photos.mjs missing Desk field/handler: ' + field);
  }
});

// ---------------------------------------------------------------------------
// 3. Android Roving Variant Patcher & Manifest/Paths Integrity
// ---------------------------------------------------------------------------
console.log('\n[3/6] Verifying Android Roving variant patcher & resources...');
await test('make-roving-variant.mjs patches a clean copy of android/ with exit 0', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pb4u-roving-test-'));
  try {
    cpSync(join(ROOT, 'android/app/build.gradle'), join(tmp, 'app/build.gradle'), { recursive: true });
    cpSync(join(ROOT, 'android/app/src/main/res/values/strings.xml'), join(tmp, 'app/src/main/res/values/strings.xml'), { recursive: true });
    cpSync(join(ROOT, 'android/app/src/main/AndroidManifest.xml'), join(tmp, 'app/src/main/AndroidManifest.xml'), { recursive: true });
    execFileSync(process.execPath, [join(ROOT, 'android/scripts/make-roving-variant.mjs'), tmp], {
      env: { ...process.env, ROVING_VERSION_CODE: '99', ROVING_VERSION_NAME: '2.0.0' },
      stdio: 'pipe'
    });
    const gradle = readFileSync(join(tmp, 'app/build.gradle'), 'utf8');
    const manifest = readFileSync(join(tmp, 'app/src/main/AndroidManifest.xml'), 'utf8');
    assert.ok(gradle.includes('com.photobooth4u.rovingbridge'));
    assert.ok(manifest.includes('RovingBridgeActivity'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

await test('Android update_paths.xml exposes studio_cam/ for FileProvider phone camera capture', () => {
  const xml = readFileSync(join(ROOT, 'android/app/src/main/res/xml/update_paths.xml'), 'utf8');
  assert.ok(xml.includes('path="studio_cam/"'));
});

// ---------------------------------------------------------------------------
// 4. iOS Xcode project.pbxproj & Info.plist Integrity
// ---------------------------------------------------------------------------
console.log('\n[4/6] Auditing iOS project.pbxproj & Info.plist...');
await test('project.pbxproj has unique UUIDs and all BuildFiles/FileRefs resolve to real files on disk', () => {
  const pbxPath = join(ROOT, 'ios/photobooth4u.xcodeproj/project.pbxproj');
  const txt = readFileSync(pbxPath, 'utf8');

  // Parse PBXFileReference
  const fileRefs = new Map();
  const refSection = txt.slice(txt.indexOf('/* Begin PBXFileReference section */'), txt.indexOf('/* End PBXFileReference section */'));
  for (const m of refSection.matchAll(/^\s*([0-9A-F]{24})\s+\/\*.*?\*\/\s*=\s*\{([^}]+)\};/gm)) {
    const id = m[1];
    assert.ok(!fileRefs.has(id), 'Duplicate PBXFileReference UUID: ' + id);
    const pm = /path\s*=\s*"?([^";]+)"?;/.exec(m[2]);
    fileRefs.set(id, pm ? pm[1].trim() : '');
  }

  // Parse PBXBuildFile
  const buildFiles = new Map();
  const bfSection = txt.slice(txt.indexOf('/* Begin PBXBuildFile section */'), txt.indexOf('/* End PBXBuildFile section */'));
  for (const m of bfSection.matchAll(/^\s*([0-9A-F]{24})\s+\/\*.*?\*\/\s*=\s*\{isa = PBXBuildFile;\s*fileRef = ([0-9A-F]{24})/gm)) {
    const id = m[1];
    const refId = m[2];
    assert.ok(!buildFiles.has(id), 'Duplicate PBXBuildFile UUID: ' + id);
    assert.ok(fileRefs.has(refId), 'PBXBuildFile ' + id + ' references unknown fileRef ' + refId);
    buildFiles.set(id, refId);
  }

  // Map fileRef -> group folder path
  const groupDirOfRef = new Map();
  const grpSection = txt.slice(txt.indexOf('/* Begin PBXGroup section */'), txt.indexOf('/* End PBXGroup section */'));
  for (const m of grpSection.matchAll(/([0-9A-F]{24})\s+\/\*[^*]+\*\/\s*=\s*\{\s*isa = PBXGroup;\s*children = \(([\s\S]*?)\);\s*(?:name = [^;]+;\s*)?path = ([^;]+);/g)) {
    const dir = m[3].trim();
    for (const cm of m[2].matchAll(/([0-9A-F]{24})/g)) {
      groupDirOfRef.set(cm[1], dir);
    }
  }

  // Check every PBXSourcesBuildPhase entry resolves to an existing Swift file
  const srcSection = txt.slice(txt.indexOf('/* Begin PBXSourcesBuildPhase section */'), txt.indexOf('/* End PBXSourcesBuildPhase section */'));
  const rovingTargetSources = [];
  for (const phase of srcSection.matchAll(/([0-9A-F]{24})\s+\/\* Sources \*\/\s*=\s*\{[\s\S]*?files = \(([\s\S]*?)\);/g)) {
    const phaseId = phase[1];
    for (const fm of phase[2].matchAll(/([0-9A-F]{24})/g)) {
      const bfId = fm[1];
      assert.ok(buildFiles.has(bfId), 'Sources phase ' + phaseId + ' references unknown PBXBuildFile ' + bfId);
      const refId = buildFiles.get(bfId);
      const fileName = fileRefs.get(refId);
      const dir = groupDirOfRef.get(refId);
      assert.ok(dir && fileName, 'Could not resolve path for fileRef ' + refId);
      const fullPath = join(ROOT, 'ios', dir, fileName);
      assert.ok(existsSync(fullPath), 'Missing Swift source file on disk: ' + fullPath);
      if (phaseId === '700200012CE8000100000001') rovingTargetSources.push(fileName);
    }
  }

  // Confirm RovingDSLRBridge compiles all required shared + new files
  for (const reqFile of [
    'RovingBridgeViewController.swift',
    'IccCameraHelper.swift',
    'IppNetPrint.swift',
    'EscprLpdPrint.swift',
    'BtPrinterBridge.swift',
    'WirelessCameraHelper.swift',
    'SnapseedCropCanvasView.swift',
    'RovingPrinterManager.swift',
    'RovingStudioOverlay.swift'
  ]) {
    assert.ok(rovingTargetSources.includes(reqFile), 'RovingDSLRBridge missing source: ' + reqFile);
  }
});

await test('IppNet is declared once in IppNetPrint.swift and not duplicated in ViewController.swift', () => {
  const ipp = readFileSync(join(ROOT, 'ios/photobooth4u/IppNetPrint.swift'), 'utf8');
  const vc = readFileSync(join(ROOT, 'ios/photobooth4u/ViewController.swift'), 'utf8');
  assert.ok(ipp.includes('enum IppNet {'));
  assert.ok(!vc.includes('enum IppNet {'), 'Duplicate enum IppNet still in ViewController.swift');
});

await test('ios/roving/Info.plist declares Bonjour, Bluetooth, and Photo Library keys', () => {
  const plist = readFileSync(join(ROOT, 'ios/roving/Info.plist'), 'utf8');
  for (const key of [
    'NSBonjourServices', '_ipp._tcp', '_printer._tcp', '_pdl-datastream._tcp', '_ptp._tcp', '_canon-chmp._tcp',
    'NSBluetoothAlwaysUsageDescription', 'NSPhotoLibraryUsageDescription'
  ]) {
    assert.ok(plist.includes(key), 'Info.plist missing: ' + key);
  }
});

// ---------------------------------------------------------------------------
// 5. Cross-Platform Protocol Alignment & Balanced Delimiter Audit (Kotlin & Swift)
// ---------------------------------------------------------------------------
console.log('\n[5/6] Auditing Kotlin & Swift syntax balance and protocol alignment...');

function checkBalancedDelimiters(relPath) {
  const src = readFileSync(join(ROOT, relPath), 'utf8');
  let i = 0;
  const n = src.length;
  const stack = [];
  let line = 1;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '\n') { line++; i++; continue; }
    // Line comment
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    // Block comment (supports Swift nested /* /* */ */)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (src[i] === '\n') line++;
        if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; continue; }
        if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; continue; }
        i++;
      }
      continue;
    }
    // Swift raw string #"..."#
    if (ch === '#' && next === '"') {
      i += 2;
      while (i < n) {
        if (src[i] === '\n') line++;
        if (src[i] === '"' && src[i + 1] === '#') { i += 2; break; }
        i++;
      }
      continue;
    }
    // Triple-quoted string """..."""
    if (ch === '"' && next === '"' && src[i + 2] === '"') {
      i += 3;
      while (i < n) {
        if (src[i] === '\n') line++;
        if (src[i] === '"' && src[i + 1] === '"' && src[i + 2] === '"') { i += 3; break; }
        i++;
      }
      continue;
    }
    // Regular string literal "..." (skipping escapes; note Kotlin/Swift string interpolation \(...) or ${...} stays balanced)
    if (ch === '"') {
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '\n') line++;
        i++;
      }
      i++;
      continue;
    }
    // Kotlin char literal '.'
    if (relPath.endsWith('.kt') && ch === "'") {
      i++;
      while (i < n && src[i] !== "'") {
        if (src[i] === '\\') { i += 2; continue; }
        i++;
      }
      i++;
      continue;
    }
    if (ch === '{' || ch === '(' || ch === '[') {
      stack.push({ ch, line });
    } else if (ch === '}' || ch === ')' || ch === ']') {
      const want = ch === '}' ? '{' : (ch === ')' ? '(' : '[');
      const top = stack.pop();
      if (!top || top.ch !== want) {
        throw new Error(`${relPath}:${line} unmatched '${ch}' (top=${top ? top.ch + '@' + top.line : 'empty'})`);
      }
    }
    i++;
  }
  if (stack.length > 0) {
    const top = stack[stack.length - 1];
    throw new Error(`${relPath} unclosed '${top.ch}' opened at line ${top.line}`);
  }
}

await test('All created & modified Kotlin and Swift files have strictly balanced delimiters', () => {
  const nativeFiles = [
    'android/app/src/main/java/com/photobooth4u/booth/UsbCameraHelper.kt',
    'android/app/src/main/java/com/photobooth4u/booth/WirelessCameraHelper.kt',
    'android/app/src/main/java/com/photobooth4u/booth/NetPrintBridge.kt',
    'android/app/src/main/java/com/photobooth4u/booth/BTBridge.kt',
    'android/app/src/main/java/com/photobooth4u/booth/SnapseedCropCanvasView.kt',
    'android/app/src/main/java/com/photobooth4u/booth/RovingPrinterManager.kt',
    'android/app/src/main/java/com/photobooth4u/booth/RovingStudioController.kt',
    'android/app/src/main/java/com/photobooth4u/booth/RovingBridgeActivity.kt',
    'ios/photobooth4u/IppNetPrint.swift',
    'ios/photobooth4u/ViewController.swift',
    'ios/photobooth4u/IccCameraHelper.swift',
    'ios/photobooth4u/BtPrinterBridge.swift',
    'ios/roving/WirelessCameraHelper.swift',
    'ios/roving/SnapseedCropCanvasView.swift',
    'ios/roving/RovingPrinterManager.swift',
    'ios/roving/RovingStudioOverlay.swift',
    'ios/roving/RovingBridgeViewController.swift'
  ];
  for (const f of nativeFiles) {
    checkBalancedDelimiters(f);
  }
});

await test('Android & iOS RovingPrinterManager match server headers, discovery magic, Wi-Fi Direct IPs & Desk cmd', () => {
  for (const f of [
    'android/app/src/main/java/com/photobooth4u/booth/RovingPrinterManager.kt',
    'ios/roving/RovingPrinterManager.swift'
  ]) {
    const s = readFileSync(join(ROOT, f), 'utf8');
    assert.ok(s.includes('X-PB-Pin'), f + ' must send X-PB-Pin header');
    assert.ok(!s.includes('X-PB-Station-Pin'), f + ' must not use old X-PB-Station-Pin header');
    assert.ok(s.includes('photobooth4u-lan'), f + ' must match photobooth4u-lan discovery app id');
    assert.ok(s.includes('PB4U_DISCOVER_V1'), f + ' must send PB4U_DISCOVER_V1 probe');
    assert.ok(s.includes('47776'), f + ' must use UDP port 47776');
    assert.ok(s.includes('192.168.223.1'), f + ' must probe Epson/HP Wi-Fi Direct 192.168.223.1');
    assert.ok(s.includes('192.168.18.1'), f + ' must probe Canon SELPHY Direct 192.168.18.1');
    assert.ok(s.includes('192.168.118.1'), f + ' must probe Brother Wi-Fi Direct 192.168.118.1');
    assert.ok(s.includes('/lan-station/print'), f + ' must post to /lan-station/print');
    assert.ok(s.includes('/rove-cmd?do=make&'), f + ' must trigger Desk /rove-cmd?do=make');
  }
});

await test('Android & iOS WirelessCameraHelper both cover PTP/IP, CCAPI, Sony HTTP, GoPro & FTP', () => {
  for (const f of [
    'android/app/src/main/java/com/photobooth4u/booth/WirelessCameraHelper.kt',
    'ios/roving/WirelessCameraHelper.swift'
  ]) {
    const s = readFileSync(join(ROOT, f), 'utf8');
    for (const token of ['15740', 'ccapi', '10.5.5.9', '2121', 'PASV', 'STOR', '0x9114', '0x9201']) {
      assert.ok(s.includes(token), `${f} missing protocol token ${token}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 6. Anti-Freeze / Anti-Lag / Anti-OOM, Snapseed Editor & 4-Tab Print Hub Audit
// ---------------------------------------------------------------------------
console.log('\n[6/6] Auditing Anti-Freeze/Lag/OOM guards, Snapseed Editor & 4-Tab Printing Modes...');

await test('Anti-deadlock, anti-crash, anti-lag & anti-OOM guards hold across Android & iOS', () => {
  const iosFiles = [
    'ios/roving/WirelessCameraHelper.swift',
    'ios/roving/SnapseedCropCanvasView.swift',
    'ios/roving/RovingPrinterManager.swift',
    'ios/roving/RovingStudioOverlay.swift',
    'ios/roving/RovingBridgeViewController.swift'
  ];
  for (const f of iosFiles) {
    const s = readFileSync(join(ROOT, f), 'utf8');
    assert.ok(!/DispatchQueue\.main\.sync\s*[\({]/.test(s), `${f} must NEVER call DispatchQueue.main.sync (deadlock risk)`);
  }

  const ktStudio = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/RovingStudioController.kt'), 'utf8');
  const ktAct = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/RovingBridgeActivity.kt'), 'utf8');
  const ktPr = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/RovingPrinterManager.kt'), 'utf8');
  const swStudio = readFileSync(join(ROOT, 'ios/roving/RovingStudioOverlay.swift'), 'utf8');
  const swVc = readFileSync(join(ROOT, 'ios/roving/RovingBridgeViewController.swift'), 'utf8');
  const swPr = readFileSync(join(ROOT, 'ios/roving/RovingPrinterManager.swift'), 'utf8');

  // Zero manual .recycle() on view-bound bitmaps
  assert.ok(!ktStudio.includes('.recycle()'), 'RovingStudioController.kt must not manually .recycle() ImageView bitmaps');
  assert.ok(!ktAct.includes('lastPhotoBitmap?.recycle()'), 'RovingBridgeActivity.kt must not recycle lastPhotoBitmap before setImageBitmap');

  // Non-blocking manual pairing/IP executors (never stalled behind 3.5-5s discovery sleep)
  assert.ok(ktPr.includes('manualExec.execute'), 'Android RovingPrinterManager must use manualExec for manual pair/IP');
  assert.ok(swPr.includes('manualQueue.async'), 'iOS RovingPrinterManager must use manualQueue for manual pair/IP');

  // Generation-counter render coalescing on both platforms
  for (const [name, src] of [['Android Studio', ktStudio], ['iOS Studio', swStudio]]) {
    assert.ok(src.includes('stageRenderGen'), `${name} missing stageRenderGen render coalescing`);
    assert.ok(src.includes('sheetRenderGen'), `${name} missing sheetRenderGen render coalescing`);
  }

  // Live View pauses background photo & battery polling on both platforms
  assert.ok(ktAct.includes('studioController.isLiveViewActive()'), 'Android worker must check isLiveViewActive()');
  assert.ok(swVc.includes('studioOverlay?.isLiveViewActive()'), 'iOS worker must check isLiveViewActive()');
  assert.ok(swVc.includes('lastAppliedSaveCard'), 'iOS worker must avoid redundant setRovingSaveToCard every loop');
  assert.ok(swVc.includes('uiKey != lastUiKey'), 'iOS worker must dirty-check UI state instead of refreshing 5x/sec');

  // Memory-safe downscaled preview caches & 300 DPI / 3600px print quality
  assert.ok(ktPr.includes('basePreviewCache') && ktPr.includes('loadOverlayPreviewBitmap'), 'Android missing preview caches');
  assert.ok(swPr.includes('basePreviewCache') && swPr.includes('loadOverlayPreviewImage'), 'iOS missing preview caches');
  assert.ok(ktPr.includes('3600') && ktPr.includes('CompressFormat.JPEG, 96'), 'Android missing 3600px / Q96 print quality');
  assert.ok(swPr.includes('3600') && swPr.includes('compressionQuality: 0.96'), 'iOS missing 3600px / 0.96 print quality');
});

await test('Android & iOS have full parity on Lightroom Editor & 4-Tab Printing Processes Hub', () => {
  const ktDev = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/RovingDevelopEngine.kt'), 'utf8');
  const ktSnap = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/SnapseedCropCanvasView.kt'), 'utf8');
  const swSnap = readFileSync(join(ROOT, 'ios/roving/SnapseedCropCanvasView.swift'), 'utf8');
  const ktStudio = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/RovingStudioController.kt'), 'utf8');
  const swStudio = readFileSync(join(ROOT, 'ios/roving/RovingStudioOverlay.swift'), 'utf8');

  for (const [name, src] of [['Android Develop+Canvas', ktDev + '\n' + ktSnap], ['iOS Develop+Canvas', swSnap]]) {
    for (const tok of [
      'PhotoEdit', 'PhotoEditRenderer', 'SnapseedCropCanvasView',
      'RovingDevelopEngine', 'RgbHistogramView', 'StudioSliderRow',
      'straightenDeg', 'rotate90', 'flipH', 'shadows', 'warmth', 'saturation', 'contrast',
      'whites', 'blacks', 'tint', 'vibrance', 'clarity', 'dehaze', 'vignette', 'grain',
      'hsl', 'mrh', 'mml', 'presetAmount', 'autoFix', 'splitCompare',
      'comparingOriginal', 'onEditCommit', 'paperIsTwoUp', 'needW', 'needH'
    ]) {
      assert.ok(src.includes(tok), `${name} missing ${tok}`);
    }
  }
  for (const [name, src] of [['Android Studio', ktStudio], ['iOS Studio', swStudio]]) {
    for (const tok of [
      'tabPrintPane', 'tabAutoPane', 'tabQueuePane', 'tabPrintersPane',
      'retryAllFailed', 'failedQueueCount', 'Printing Center',
      'copiedLook', 'pushHistory', 'openEditorForFile', 'RgbHistogramView',
      'StudioSliderRow', 'splitCompare', 'onEditCommit'
    ]) {
      assert.ok(src.includes(tok), `${name} missing ${tok}`);
    }
  }
  assert.ok(swStudio.includes('editorShotUrl'), 'iOS Studio must track edited shot by URL (index-shift safe)');
});

await test('Every Swift #selector(...) in ios/roving/*.swift resolves to a real @objc func', () => {
  const files = [
    'ios/roving/SnapseedCropCanvasView.swift',
    'ios/roving/RovingStudioOverlay.swift',
    'ios/roving/RovingBridgeViewController.swift'
  ];
  for (const f of files) {
    const s = readFileSync(join(ROOT, f), 'utf8');
    const selectors = [...s.matchAll(/#selector\(([A-Za-z0-9_]+)(?:\([^)]*\))?\)/g)].map((m) => m[1]);
    assert.ok(selectors.length > 0, `Expected selectors in ${f}`);
    for (const fnName of new Set(selectors)) {
      const re = new RegExp(`@objc\\s+(?:private\\s+|internal\\s+|fileprivate\\s+)?func\\s+${fnName}\\s*\\(`);
      assert.ok(re.test(s), `${f} references #selector(${fnName}) with no matching @objc func ${fnName}(`);
    }
  }
});

await test('Android Kotlin cross-file API wiring & imports match across Activity, Studio, Printer & Snapseed', () => {
  const ktSnap = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/SnapseedCropCanvasView.kt'), 'utf8');
  const ktPr = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/RovingPrinterManager.kt'), 'utf8');
  const ktStudio = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/RovingStudioController.kt'), 'utf8');
  const ktAct = readFileSync(join(ROOT, 'android/app/src/main/java/com/photobooth4u/booth/RovingBridgeActivity.kt'), 'utf8');

  // Verify Kotlin abs import exists wherever abs(...) is used
  assert.ok(ktPr.includes('import kotlin.math.abs'), 'RovingPrinterManager.kt must import kotlin.math.abs');
  assert.ok(ktSnap.includes('import kotlin.math.abs'), 'SnapseedCropCanvasView.kt must import kotlin.math.abs');
  assert.ok(ktStudio.includes('import kotlin.math.abs'), 'RovingStudioController.kt must import kotlin.math.abs');

  // Verify all RovingBridgeActivity -> RovingStudioController calls exist
  for (const fn of [
    'fun showStudio(', 'fun showCameraSheet(', 'fun showPrinterSheet(', 'fun onOverlayPngPicked(',
    'fun onNewPhotoCaptured(', 'fun refreshAllUi(', 'fun restoreExistingShots(',
    'fun handleBackPressed(', 'fun stopLiveView(', 'fun isLiveViewActive(', 'fun isVisible(', 'fun shutdown('
  ]) {
    assert.ok(ktStudio.includes(fn), `RovingStudioController.kt missing method ${fn}`);
  }
  assert.ok(ktAct.includes('onSendPhotoToLaptopDesk(file: File, edit: PhotoEdit)'), 'RovingBridgeActivity missing PhotoEdit callback');
  assert.ok(ktPr.includes('fun renderBakedEditJpeg('), 'RovingPrinterManager missing renderBakedEditJpeg');
});

console.log(`\nAll ${passed} roving wireless, performance & Snapseed editor checks passed!\n`);
