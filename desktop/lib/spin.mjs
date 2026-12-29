// 360 videos: editing with ffmpeg.
//
// ffmpeg is a separate program shipped with the app (see resources/ffmpeg-NOTICE.txt); we only run it.
// A clip from the 360 camera goes in; an MP4 for phones comes out: trimmed, re-timed (slow motion, speed
// ramp, boomerang), cropped to portrait or landscape, with the event's frame / logo / title drawn over it
// (a transparent PNG made by the booth page) and optional music. Jobs run one at a time.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, readdirSync, statSync, unlinkSync, rmSync, renameSync, readFileSync, openSync, readSync, closeSync, copyFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { join, basename } from 'node:path';
import { createRequire } from 'node:module';
import os from 'node:os';

const EXE = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const FFMPEG_RETRY_MS = 5000;
let candidates = [], resolved = undefined, resolvedAt = 0, lastFfmpegDiag = null, resolvedHw = undefined, tempDir = null, fxDirectory = null;

// buildDir: where prepare.mjs put build/ffmpeg (inside app.asar.unpacked when packaged).
export function configure({ buildDir, temp, fxDir, resume = false }) {
  tempDir = temp || null;
  if (fxDir) {
    fxDirectory = fxDir;
  } else if (buildDir) {
    const unpacked = join(buildDir.replace(/app\.asar(?![.\w])/, 'app.asar.unpacked'), 'spin-fx');
    fxDirectory = existsSync(unpacked) ? unpacked : join(buildDir, 'spin-fx');
  } else {
    fxDirectory = null;
  }
  candidates = [];
  if (process.env.PB4U_FFMPEG) candidates.push(process.env.PB4U_FFMPEG);
  if (buildDir) {
    candidates.push(join(buildDir.replace(/app\.asar(?![.\w])/, 'app.asar.unpacked'), 'ffmpeg', EXE));
    candidates.push(join(buildDir, 'ffmpeg', EXE));
  }
  try { const p = createRequire(import.meta.url)('ffmpeg-static'); if (p) candidates.push(p); } catch { /* not installed */ }
  // GUI apps on macOS launch with a minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin), so also check Homebrew / MacPorts paths.
  if (process.platform === 'darwin') {
    if (process.arch === 'arm64') {
      candidates.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/local/bin/ffmpeg');
    } else {
      candidates.push('/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg', '/opt/local/bin/ffmpeg');
    }
  }
  candidates.push('ffmpeg');           // one the laptop already has
  resolved = undefined;
  resolvedAt = 0;
  lastFfmpegDiag = null;
  resolvedHw = undefined;
  if (resume && tempDir) {
    try { resumePendingJobs(); } catch { /* ignore */ }
  }
}

export function setFxDir(dir) { fxDirectory = dir || null; }
export function getFxDir() { return fxDirectory; }

// Where the effect loops that ship with this app live (same lookup as configure()).
export function bundledFxDir(buildDir) {
  if (!buildDir) return null;
  const unpacked = join(buildDir.replace(/app\.asar(?![.\w])/, 'app.asar.unpacked'), 'spin-fx');
  return existsSync(unpacked) ? unpacked : join(buildDir, 'spin-fx');
}
function fxStamp(dir) { try { return readFileSync(join(dir, 'loops.version'), 'utf8').trim(); } catch { return ''; } }
// The app prefers a spin-fx folder in the data directory (operators can drop their own loops there). That copy used to be written once
// and never updated, so loops fixed in a new release never reached it. When this release carries a newer loops.version, the built-in
// loops, landscape variants and thumbnails are copied over it; the operator's own loops and catalog entries are kept.
export function refreshUserFx(userDir, bundledDir) {
  try {
    if (!userDir || !bundledDir || !existsSync(join(userDir, 'catalog.json')) || !existsSync(join(bundledDir, 'catalog.json'))) return false;
    const want = fxStamp(bundledDir);
    if (!want || want === fxStamp(userDir)) return false;
    const bundled = JSON.parse(readFileSync(join(bundledDir, 'catalog.json'), 'utf8'));
    if (!Array.isArray(bundled)) return false;
    const copy = (rel) => {
      const from = join(bundledDir, rel), to = join(userDir, rel);
      if (!existsSync(from)) return;
      mkdirSync(dirname(to), { recursive: true });
      try { copyFileSync(from, to); } catch { writeFileSync(to, readFileSync(from)); }
    };
    for (const item of bundled) {
      const file = item.file || item.filename;
      if (file) { copy(join('loops', file)); copy(join('loops', 'landscape', file)); }
      if (item.thumb) copy(join('thumbs', item.thumb));
    }
    let custom = [];
    try {
      const mine = JSON.parse(readFileSync(join(userDir, 'catalog.json'), 'utf8'));
      if (Array.isArray(mine)) custom = mine.filter((m) => m && !bundled.some((b) => b.id === m.id));
    } catch { /* keep none */ }
    writeFileSync(join(userDir, 'catalog.json'), JSON.stringify([...bundled, ...custom], null, 2));
    writeFileSync(join(userDir, 'loops.version'), want);
    return true;
  } catch { return false; }
}

function run(bin, args, { timeout = 0, watchdogMs = 0, onStdout, onProc } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false, timer = null, watchdogTimer = null, lastActivity = Date.now();
    let p;
    try { p = spawn(bin, args, { windowsHide: true }); } catch (e) { return resolve({ code: -1, out, err: String(e) }); }
    try {
      if (p && p.pid && os.constants && os.constants.priority) {
        os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      }
    } catch { /* ignore unsupported platform */ }
    if (onProc) onProc(p);
    const end = (code, signal = null) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (watchdogTimer) clearInterval(watchdogTimer);
      resolve({ code, signal, out, err });
    };
    p.stdout.on('data', (d) => {
      lastActivity = Date.now();
      const t = d.toString(); out += t;
      if (onStdout) onStdout(t);
      if (out.length > 200000) out = out.slice(-100000);
    });
    p.stderr.on('data', (d) => {
      const t = d.toString(); err += t;
      if (err.length > 200000) err = err.slice(-100000);
    });
    p.on('error', (e) => { err += String(e); end(-1); });
    p.on('close', (code, signal) => end(code == null ? -1 : code, signal || null));
    if (timeout) timer = setTimeout(() => { try { p.kill(); } catch { /* gone */ } end(-2); }, timeout);
    if (watchdogMs > 0) {
      watchdogTimer = setInterval(() => {
        if (Date.now() - lastActivity > watchdogMs) {
          try { p.kill(); } catch { /* gone */ }
          end(-3);
        }
      }, 1000);
    }
  });
}

// The first ffmpeg that actually starts. Positive results are cached; failures can retry after FFMPEG_RETRY_MS.
export async function findFfmpeg() {
  if (resolved) return resolved;
  if (resolved === null && Date.now() - resolvedAt < FFMPEG_RETRY_MS) return null;
  const tried = [];
  const seen = new Set();
  for (const c of candidates) {
    if (!c || seen.has(c)) continue;
    seen.add(c);
    if (c !== 'ffmpeg' && !existsSync(c)) continue;
    const r = await run(c, ['-version'], { timeout: 15000 });
    if (r.code === 0 && /ffmpeg version/i.test(r.out)) {
      resolved = c;
      resolvedAt = Date.now();
      lastFfmpegDiag = { ok: true, path: c, arch: process.arch, platform: process.platform, error: '', tried };
      return resolved;
    }
    const reason = r.code === -2 ? 'timed out'
      : (r.signal ? 'killed (' + r.signal + ')' : ((r.err || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-1)[0] || ('exit ' + r.code)));
    tried.push({ path: c, code: r.code, signal: r.signal || null, reason });
  }
  resolved = null;
  resolvedAt = Date.now();
  let summary = 'Video editor binary not found in this app.';
  if (tried.length) {
    const first = tried[0];
    if (/ENOEXEC|Bad CPU|EBADARCH|cannot execute binary/i.test(first.reason)) {
      summary = 'Bundled video editor is for the wrong Mac chip (' + process.arch + ' needed). Reinstall the latest app.';
    } else if (/SIGKILL|EACCES|EPERM|quarantine/i.test(first.reason)) {
      summary = 'macOS blocked the video editor (' + first.reason + '). Re-open the app from Applications.';
    } else if (first.reason === 'timed out') {
      summary = 'Video editor took too long to start. Try reopening 360 Desk.';
    } else {
      summary = 'Video editor failed to start (' + first.reason.slice(0, 120) + ').';
    }
  }
  lastFfmpegDiag = { ok: false, path: null, arch: process.arch, platform: process.platform, error: summary, tried };
  return null;
}
export const hasFfmpeg = async () => !!(await findFfmpeg());
export const ffmpegDiag = () => lastFfmpegDiag || { ok: !!resolved, path: resolved || null, arch: process.arch, platform: process.platform, error: '', tried: [] };

// ---------- reading a clip ----------
export function parseProbe(text) {
  const t = String(text || '');
  const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(t);
  const duration = dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : 0;
  const vline = (t.split('\n').find((l) => /Stream #.*Video:/.test(l) && !/attached pic/i.test(l))) || '';
  const size = /,\s*(\d{2,5})x(\d{2,5})[\s,\[]/.exec(vline);
  let width = size ? Number(size[1]) : 0, height = size ? Number(size[2]) : 0;
  const fps = /([\d.]+)\s*fps/.exec(vline);
  const rot = /rotat\w*(?: of|:)?\s*(-?\d+(?:\.\d+)?)/i.exec(t);
  const rotation = rot ? Math.round(Number(rot[1])) : 0;
  if (Math.abs(rotation) % 180 === 90) { const w = width; width = height; height = w; }   // ffmpeg turns it upright by itself
  return { duration, width, height, fps: fps ? Number(fps[1]) : 0, rotation, hasAudio: /Stream #.*Audio:/.test(t) };
}
// The last "time=00:00:07.52" ffmpeg printed while decoding.
export function durationFromProgress(text) {
  const all = [...String(text || '').matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  const m = all[all.length - 1];
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}
export async function probe(file) {
  const bin = await findFfmpeg(); if (!bin) throw new Error('Video editing is not available on this laptop.');
  const r = await run(bin, ['-hide_banner', '-i', file], { timeout: 20000 });
  const info = parseProbe(r.err);
  if (!info.duration) {
    // A clip recorded in a browser (WebM) has no length in its header: decode it once to find out.
    const d = await run(bin, ['-hide_banner', '-nostats', '-i', file, '-map', '0:v:0', '-f', 'null', '-'], { timeout: 120000 });
    info.duration = durationFromProgress(d.err);
    if (!info.width) Object.assign(info, { ...parseProbe(d.err), duration: info.duration });
    // A clip recorded in a browser (WebM) has no length in its header: remux packets (-c copy) first to find out fast.
    const fast = await run(bin, ['-hide_banner', '-nostats', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], { timeout: 20000 });
    info.duration = durationFromProgress(fast.err);
    if (!info.width) Object.assign(info, { ...parseProbe(fast.err), duration: info.duration });
    if (!info.duration) {
      const d = await run(bin, ['-hide_banner', '-nostats', '-i', file, '-map', '0:v:0', '-f', 'null', '-'], { timeout: 120000 });
      info.duration = durationFromProgress(d.err);
      if (!info.width) Object.assign(info, { ...parseProbe(d.err), duration: info.duration });
    }
  }
  if (!info.duration) throw new Error('Could not read that video.');
  return info;
}

// A small H.264 copy of a clip, for the 360 desk's preview only (the render always uses the original). iPhone clips are often HEVC
// (.mov) and some Windows laptops cannot play those in the preview. ffmpeg turns the picture upright by itself, so a sideways phone
// clip comes out the right way up too. Reused when it is already there and newer than the original.
export async function makeProxy(inputPath, outPath) {
  const bin = await findFfmpeg(); if (!bin) throw new Error('Video editing is not available on this laptop.');
  try { if (existsSync(outPath) && statSync(outPath).mtimeMs >= statSync(inputPath).mtimeMs && statSync(outPath).size > 1024) return outPath; } catch { /* make it */ }
  mkdirSync(dirname(outPath), { recursive: true });
  const tmp = outPath + '.part.mp4';
  const r = await run(bin, ['-hide_banner', '-y', '-i', inputPath, '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=-2:min(720\\,ih)',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', tmp], { timeout: 10 * 60 * 1000 });
  if (!existsSync(tmp) || statSync(tmp).size < 1024) { try { unlinkSync(tmp); } catch { /* ignore */ } throw new Error('Could not make a preview of that video.' + (r && r.err ? '' : '')); }
  renameSync(tmp, outPath);
  return outPath;
}

// A short loop made from a finished video: an animated GIF (at most about 5 s: a longer video is sped up to fit, so the whole spin is in it),
// or a square MP4 cropped from the middle, for posts. Written next to the finished video; the caller shares it.
export async function makeExtra(inputPath, outPath, kind) {
  const bin = await findFfmpeg(); if (!bin) throw new Error('Video editing is not available on this laptop.');
  const info = await probe(inputPath);
  mkdirSync(dirname(outPath), { recursive: true });
  const tmp = outPath.replace(/\.(gif|mp4)$/i, '.part.$1');
  let args;
  if (kind === 'square') {
    args = ['-hide_banner', '-y', '-i', inputPath, '-t', '10', '-vf', "crop='min(iw,ih)':'min(iw,ih)',scale=720:720:flags=lanczos,fps=30,format=yuv420p",
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-map', '0:v:0'];
    if (info.hasAudio) args.push('-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k'); else args.push('-an');
    args.push('-movflags', '+faststart', tmp);
  } else {
    const maxSec = 5, k = info.duration > maxSec ? maxSec / info.duration : 1;
    const w = info.width > info.height ? 480 : (info.width === info.height ? 400 : 320);
    const vf = '[0:v]setpts=' + k.toFixed(5) + '*PTS,fps=12,scale=' + w + ':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle';
    args = ['-hide_banner', '-y', '-i', inputPath, '-filter_complex', vf, '-an', '-loop', '0', '-t', String(maxSec + 0.2), tmp];
  }
  await run(bin, args, { timeout: 5 * 60 * 1000 });
  if (!existsSync(tmp) || statSync(tmp).size < 1024) { try { unlinkSync(tmp); } catch { /* ignore */ } throw new Error('Could not make that ' + (kind === 'square' ? 'clip' : 'GIF') + '.'); }
  renameSync(tmp, outPath);
  return outPath;
}

// Optional hardware H.264 encoder detection (1.5). Tested once with a 1-frame encode and cached.
export async function findHwEncoder() {
  if (resolvedHw !== undefined) return resolvedHw;
  const bin = await findFfmpeg();
  if (!bin) { resolvedHw = null; return null; }
  const order = process.platform === 'darwin'
    ? ['h264_videotoolbox']
    : ['h264_nvenc', 'h264_qsv', 'h264_amf'];
  for (const enc of order) {
    const r = await run(bin, [
      '-hide_banner', '-f', 'lavfi', '-i', 'color=c=black:s=128x128:r=30:d=0.1',
      '-frames:v', '1', '-c:v', enc, '-pix_fmt', 'yuv420p', '-f', 'null', '-'
    ], { timeout: 5000 });
    if (r.code === 0) { resolvedHw = enc; return resolvedHw; }
  }
  resolvedHw = null;
  return null;
}

// The camera's own microphone: rumble and steady noise out, quiet voices lifted, never louder than full scale.
export function guestbookAudioFilters({ noise = 'off', level = false, mic = 100 } = {}) {
  const f = [], gain = Math.max(50, Math.min(250, Number(mic) || 100)) / 100;
  if (noise === 'std') f.push('highpass=f=80', 'afftdn=nr=10:nf=-45:tn=1');
  else if (noise === 'strong') f.push('highpass=f=100', 'lowpass=f=12000', 'afftdn=nr=24:nf=-35:tn=1');
  if (level) f.push('dynaudnorm=f=300:g=15:p=0.85:m=5');
  if (gain !== 1) f.push(`volume=${gain.toFixed(2)}`);
  if (f.length) f.push('alimiter=limit=0.95');
  return f;
}

// Builds ffmpeg arguments for finalizing a DSLR Video Guestbook clip into a fast-starting, iPhone-safe 1080p H.264 MP4.
// lutPath: the guestbook's look and picture settings as a .cube file; sharp: 0..0.9; noise / level / mic: Setup > Video guestbook > Sound.
export function buildGuestbookFfmpegArgs({ inputPath, audioPath = '', outPath, mirror = false, maxWidth = 1920, bitrate = 5000000, encoder = 'libx264', hasInputAudio = true, lutPath = '', sharp = 0, noise = 'off', level = false, mic = 100, framePath = '', frameW = 0, frameH = 0 }) {
  const maxW = Math.max(480, Math.min(1920, Math.round(Number(maxWidth) || 1920)));
  const bps = Math.max(1200000, Math.min(12000000, Math.round(Number(bitrate) || 5000000)));
  const maxRate = Math.round(bps * 1.35);
  const bufSize = Math.round(bps * 2);
  // A frame (see-through PNG): the video is cropped to its shape and made exactly its size, then the frame goes on last, so mirroring
  // and looks never touch it.
  const framed = !!(framePath && frameW > 1 && frameH > 1);
  const fk = framed ? Math.min(1, maxW / Math.max(frameW, frameH)) : 1, fw = Math.round(frameW * fk / 2) * 2, fh = Math.round(frameH * fk / 2) * 2;
  const vfParts = framed
    ? [`crop='min(iw,ih*${fw}/${fh})':'min(ih,iw*${fh}/${fw})'`, `scale=${fw}:${fh}:flags=lanczos`, 'setsar=1']
    : [`scale='if(gt(iw,${maxW}),${maxW},trunc(iw/2)*2)':-2:flags=lanczos`];
  if (mirror) vfParts.push('hflip');
  const sharpAmt = Math.max(0, Math.min(0.9, Number(sharp) || 0));
  if (sharpAmt) vfParts.push(`unsharp=5:5:${(sharpAmt * 1.1).toFixed(2)}:5:5:0`);
  if (lutPath) vfParts.push(`lut3d=file='${ffFilterPath(lutPath)}':interp=tetrahedral`, 'scale=out_color_matrix=bt709:out_range=tv');
  vfParts.push('format=yuv420p');

  const args = ['-hide_banner', '-y', '-i', inputPath];
  if (audioPath) args.push('-i', audioPath);
  if (framed) args.push('-i', framePath);
  args.push('-map', framed ? '[vout]' : '0:v:0');
  if (audioPath) args.push('-map', '1:a:0');
  else if (hasInputAudio) args.push('-map', '0:a:0?');
  if (framed) {
    args.push('-filter_complex', `[0:v:0]${vfParts.join(',')}[vid];[${audioPath ? 2 : 1}:v:0]scale=${fw}:${fh}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuva420p[frm];` +
      '[vid][frm]overlay=0:0:format=yuv420:eof_action=repeat,format=yuv420p[vout]');
  } else args.push('-vf', vfParts.join(','));

  if (encoder === 'h264_nvenc') {
    args.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '21', '-b:v', String(bps), '-maxrate', String(maxRate), '-bufsize', String(bufSize), '-pix_fmt', 'yuv420p');
  } else if (encoder === 'h264_qsv') {
    args.push('-c:v', 'h264_qsv', '-preset', 'veryfast', '-b:v', String(bps), '-maxrate', String(maxRate), '-bufsize', String(bufSize), '-pix_fmt', 'yuv420p');
  } else if (encoder === 'h264_amf') {
    args.push('-c:v', 'h264_amf', '-quality', 'speed', '-b:v', String(bps), '-maxrate', String(maxRate), '-bufsize', String(bufSize), '-pix_fmt', 'yuv420p');
  } else if (encoder === 'h264_videotoolbox') {
    args.push('-c:v', 'h264_videotoolbox', '-b:v', String(bps), '-maxrate', String(maxRate), '-allow_sw', '1', '-pix_fmt', 'yuv420p');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-maxrate', String(maxRate), '-bufsize', String(bufSize), '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p');
  }

  if (lutPath) args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv');

  if (audioPath || hasInputAudio) {
    const af = audioPath ? [] : guestbookAudioFilters({ noise, level, mic });      // the laptop microphone was already cleaned up by the booth page
    if (af.length) args.push('-af', af.join(','));
    args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100');
    if (audioPath) args.push('-shortest');
  } else {
    args.push('-an');
  }
  args.push('-movflags', '+faststart', outPath);
  return args;
}

// Finalizes a native DSLR movie (.MOV / .MP4) captured for Video Guestbook into a crisp, web/iPhone-ready 1080p MP4.
export async function finalizeGuestbookVideo({ moviePath, audioBytes = null, audioExt = '.webm', mirror = false, maxWidth = 1920, bitrate = 5000000, lutCube = '', sharp = 0, noise = 'off', level = false, mic = 100, framePng = '' } = {}) {
  const src = String(moviePath || '').trim();
  if (!src || !existsSync(src)) return { ok: false, error: 'Recorded DSLR video file was not found.' };
  const bin = await findFfmpeg();
  if (!bin) return { ok: false, error: 'FFmpeg is not available on this laptop.' };

  const workDir = join(os.tmpdir(), 'pb4u-vg-work');
  mkdirSync(workDir, { recursive: true });
  const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const outPath = join(workDir, 'vg-' + stamp + '.mp4');
  let audioPath = '', lutPath = '', framePath = '', frameW = 0, frameH = 0;
  try {
    const info = await probe(src).catch(() => ({ width: 1920, height: 1080, duration: 0, hasAudio: true }));
    if (typeof lutCube === 'string' && lutCube.length < 4000000 && /^(TITLE[^\n]*\n)?LUT_3D_SIZE \d+\n/.test(lutCube)) {
      lutPath = join(workDir, 'vg-' + stamp + '.cube');
      writeFileSync(lutPath, lutCube);
    }
    if (typeof framePng === 'string' && framePng.length < 12000000 && framePng.startsWith('data:image/png;base64,')) {
      const png = Buffer.from(framePng.slice(22), 'base64');
      if (png.length > 33 && png.readUInt32BE(0) === 0x89504e47) {
        framePath = join(workDir, 'vg-frame-' + stamp + '.png');
        writeFileSync(framePath, png);
        frameW = png.readUInt32BE(16); frameH = png.readUInt32BE(20);
      }
    }
    if (audioBytes && (audioBytes.byteLength || audioBytes.length)) {
      const ext = /^\.[a-z0-9]{2,5}$/i.test(String(audioExt || '')) ? String(audioExt) : '.webm';
      audioPath = join(workDir, 'vg-mic-' + stamp + ext);
      writeFileSync(audioPath, Buffer.from(audioBytes));
    }
    const hw = await findHwEncoder();
    const encoders = hw ? [hw, 'libx264'] : ['libx264'];
    let usedEncoder = 'libx264';
    let lastErr = '';
    for (const enc of encoders) {
      const args = buildGuestbookFfmpegArgs({
        inputPath: src,
        audioPath,
        outPath,
        mirror: !!mirror,
        maxWidth,
        bitrate,
        encoder: enc,
        hasInputAudio: info.hasAudio !== false,
        lutPath, sharp, noise, level, mic, framePath, frameW, frameH
      });
      const r = await run(bin, args, { timeout: 180000 });
      if (r.code === 0 && existsSync(outPath) && statSync(outPath).size > 2048) {
        usedEncoder = enc;
        break;
      }
      lastErr = (r.err || '').slice(-240);
      try { if (existsSync(outPath)) unlinkSync(outPath); } catch { /* ignore */ }
    }
    if (!existsSync(outPath) || statSync(outPath).size <= 2048) {
      // A corrupt/empty laptop mic capture, or a picture / sound setting this ffmpeg cannot do: retry once with the camera's own
      // picture and audio as they are, so the guest never loses their clip.
      // The frame is kept if it can be, and left out only when that fails too.
      let rf = { code: 1, err: '' };
      for (const withFrame of framePath ? [true, false] : [false]) {
        rf = await run(bin, buildGuestbookFfmpegArgs({
          inputPath: src,
          audioPath: '',
          outPath,
          mirror: !!mirror,
          maxWidth,
          bitrate,
          encoder: 'libx264',
          hasInputAudio: info.hasAudio !== false,
          ...(withFrame ? { framePath, frameW, frameH } : {})
        }), { timeout: 180000 });
        if (rf.code === 0 && existsSync(outPath) && statSync(outPath).size > 2048) break;
      }
      if (rf.code === 0 && existsSync(outPath) && statSync(outPath).size > 2048) {
        usedEncoder = 'libx264';
      } else {
        lastErr = (rf.err || lastErr || '').slice(-240);
        try { if (existsSync(outPath)) unlinkSync(outPath); } catch { /* ignore */ }
      }
    }
    if (!existsSync(outPath) || statSync(outPath).size <= 2048) {
      return { ok: false, error: 'Could not prepare HD video' + (lastErr ? ': ' + lastErr : '.') };
    }
    const bytes = readFileSync(outPath);
    const outInfo = await probe(outPath).catch(() => info);
    return {
      ok: true,
      bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      size: bytes.length,
      width: outInfo.width || info.width || 1920,
      height: outInfo.height || info.height || 1080,
      duration: outInfo.duration || info.duration || 0,
      encoder: usedEncoder
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    try { if (existsSync(outPath)) unlinkSync(outPath); } catch { /* ignore */ }
    try { if (audioPath && existsSync(audioPath)) unlinkSync(audioPath); } catch { /* ignore */ }
    try { if (lutPath && existsSync(lutPath)) unlinkSync(lutPath); } catch { /* ignore */ }
    try { if (framePath && existsSync(framePath)) unlinkSync(framePath); } catch { /* ignore */ }
    try { if (existsSync(src) && src.includes('pb4u-vg-movie')) unlinkSync(src); } catch { /* ignore */ }
  }
}

// ---------- the ffmpeg command ----------
export const SPEEDS = ['normal', 'slow', 'ramp', 'boomerang', 'custom'];
const REVERSE_MAX = 8;                       // a sequence up to twice this many seconds can also play backwards (held in memory)
const BOOMERANG_MAX = 5;                     // seconds of the clip that go forward then back (it is held in memory)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const f2 = (n) => (Math.round(n * 1000) / 1000).toString();

// "Original video sound" on a re-timed clip (slow-mo, ramp, custom): the sound is never slowed or sped up, like other
// 360 apps. It plays at real speed and repeats until the video ends: the sound the camera heard (often the booth
// speaker's song) would otherwise turn into slow-motion music. Each repeat dips softly (0.15 s in, 0.3 s out) so the
// join does not click, and the whole track fades out over the last 1.2 s like the Music track.
function realSpeedSound(srcSec, outSec) {
  const loopSamples = Math.max(1, Math.ceil(srcSec * 44100));
  return '[0:a]aresample=44100,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS' +
    ',afade=t=in:st=0:d=0.15,afade=t=out:st=' + f2(Math.max(0, srcSec - 0.3)) + ':d=0.3' +
    ',aloop=loop=-1:size=' + loopSamples + ',atrim=0:' + f2(outSec) + ',asetpts=PTS-STARTPTS' +
    ',afade=t=out:st=' + f2(Math.max(0, outSec - 1.2)) + ':d=1.2';
}

export function listFx() {
  if (!fxDirectory || !existsSync(fxDirectory)) return [];
  const catPath = join(fxDirectory, 'catalog.json');
  if (existsSync(catPath)) {
    try {
      const data = JSON.parse(readFileSync(catPath, 'utf8'));
      if (Array.isArray(data)) return data;
    } catch { /* ignore parse error */ }
  }
  return [];
}

function isValidFxFile(p) {
  try {
    return Boolean(p && existsSync(p) && statSync(p).size > 1024);
  } catch {
    return false;
  }
}

function isVp9Webm(filePath) {
  if (!filePath || !/\.webm$/i.test(filePath)) return false;
  try {
    const fd = openSync(filePath, 'r');
    const buf = Buffer.alloc(4096);
    const read = readSync(fd, buf, 0, 4096, 0);
    closeSync(fd);
    return !buf.subarray(0, read).includes('V_VP8');
  } catch {
    return true;
  }
}

export function resolveFx(spec, orientation) {
  if (!spec) return null;
  const isLandscape = orientation === 'landscape' || (typeof orientation === 'object' && orientation && (orientation.orientation === 'landscape' || orientation.landscape));
  if (typeof spec === 'object' && spec.path && isValidFxFile(spec.path)) return spec;
  const id = typeof spec === 'string' ? spec.trim() : String(spec.id || spec.file || '').trim();
  if (!id || id === 'none') return null;
  if (isValidFxFile(id)) {
    return {
      id,
      path: id,
      blend: typeof spec === 'object' && spec.blend ? spec.blend : (/\.webm$/i.test(id) ? 'overlay' : 'screen'),
      opacity: typeof spec === 'object' && spec.opacity != null ? Number(spec.opacity) : 1.0,
      isLandscape: /landscape/i.test(id)
    };
  }
  if (fxDirectory && existsSync(fxDirectory)) {
    const catPath = join(fxDirectory, 'catalog.json');
    if (existsSync(catPath)) {
      try {
        const cat = JSON.parse(readFileSync(catPath, 'utf8'));
        if (Array.isArray(cat)) {
          const found = cat.find((item) => item.id === id || item.file === id);
          if (found) {
            const fname = found.file || found.filename || found.path || '';
            let actual = null;
            let isLand = false;
            if (isLandscape) {
              const pLand = join(fxDirectory, 'loops', 'landscape', fname);
              const pLand2 = join(fxDirectory, 'landscape', fname);
              if (isValidFxFile(pLand)) { actual = pLand; isLand = true; }
              else if (isValidFxFile(pLand2)) { actual = pLand2; isLand = true; }
            }
            if (!actual) {
              const p1 = join(fxDirectory, 'loops', fname);
              const p2 = join(fxDirectory, fname);
              actual = isValidFxFile(p1) ? p1 : (isValidFxFile(p2) ? p2 : null);
            }
            if (actual) {
              return {
                id: found.id,
                name: found.name || found.id,
                path: actual,
                blend: found.blend || (/\.webm$/i.test(actual) ? 'overlay' : 'screen'),
                opacity: found.opacity != null ? Number(found.opacity) : 1.0,
                isLandscape: isLand
              };
            }
          }
        }
      } catch { /* ignore json error */ }
    }
    const subDirs = isLandscape ? ['loops/landscape', 'landscape', 'loops', ''] : ['loops', ''];
    for (const sub of subDirs) {
      for (const ext of ['', '.mp4', '.webm']) {
        const p = join(fxDirectory, sub, id + ext);
        if (isValidFxFile(p)) {
          return {
            id,
            path: p,
            blend: /\.webm$/i.test(p) ? 'overlay' : 'screen',
            opacity: 1.0,
            isLandscape: /landscape/i.test(sub) || /landscape/i.test(p)
          };
        }
      }
    }
  }
  return null;
}

export function normOptions(o) {
  o = o || {};
  const speed = SPEEDS.includes(o.speed) ? o.speed : 'slow';
  const q = o.quality === 540 ? 540 : (o.quality === 720 || speed === 'boomerang' || (speed === 'custom' && o.reverse) ? 720 : 1080);      // 540 = "Light": small files for crowded Wi-Fi      // boomerang and backwards are kept at 720 to stay light
  const short = q, long = Math.round(q * 16 / 9 / 2) * 2;
  const orient = o.orientation === 'landscape' ? 'landscape' : (o.orientation === 'square' ? 'square' : 'portrait');
  const landscape = orient === 'landscape';
  const square = orient === 'square';
  const W = square ? q : (landscape ? long : short);
  const H = square ? q : (landscape ? short : long);
  return {
    speed, smooth: !!o.smooth, gpu: !!o.gpu, light: q === 540, landscape, square, orientation: orient,
    // custom: the clip is cut in equal parts and each part plays at its own rate (0.25x to 4x); reverse adds the whole thing backwards
    rates: speed === 'custom' ? (Array.isArray(o.rates) ? o.rates : []).map(Number).filter((r) => r >= 0.25 && r <= 4).slice(0, 6) : [],
    reverse: speed === 'custom' && !!o.reverse,
    W, H,
    zoom: o.zoom !== undefined ? !!o.zoom : true,
    flash: o.flash !== undefined ? !!o.flash : true,
    trimStart: clamp(Number(o.trimStart) || 0, 0, 3600),
    trimEnd: o.trimEnd == null || o.trimEnd === '' ? null : Math.max(0, Number(o.trimEnd) || 0),
    audio: ['music', 'original', 'none'].includes(o.audio) ? o.audio : 'music',
    volume: clamp(o.volume == null ? 0.8 : Number(o.volume), 0, 1),
    fx: o.fx || null,
    fxSpeed: o.fxSpeed != null ? clamp(Number(o.fxSpeed), 0.2, 3.0) : 1.0,
    fxOpacity: o.fxOpacity != null ? clamp(Number(o.fxOpacity), 0.05, 1.0) : null,
    fxLocation: ['full', 'center', 'edges', 'top', 'bottom'].includes(o.fxLocation) ? o.fxLocation : 'full',
    // Trajectory / Size / Wobble from the "Effect Motion & Behavior" panel (the live preview already shows them; the render now does too)
    fxMovement: ['vortex', 'fall', 'rise', 'burst', 'beat_pulse', 'drift'].includes(o.fxMovement) ? o.fxMovement : 'none',
    fxScale: o.fxScale != null && Number(o.fxScale) > 0 ? clamp(Number(o.fxScale) / 100, 0.5, 2.5) : 1,      // the panel sends percent (40..250)
    fxWobble: o.fxWobble != null ? clamp(Number(o.fxWobble) / 100, 0, 1) : 0,
    // Folder of f0001.png, f0002.png ... the booth page drew with the very same particle engine as the live preview (see saveFxBake).
    // When it is there the effect layer in the render IS the preview, frame for frame.
    fxBakeDir: typeof o.fxBakeDir === 'string' && o.fxBakeDir ? o.fxBakeDir : null,
    intro: o.intro || null,
    outro: o.outro || null,
    textTiming: o.textTiming === 'fade' ? 'fade' : 'always',
    textFadeIn: o.textFadeIn != null ? Number(o.textFadeIn) : 0.6,
    textFadeOut: o.textFadeOut != null ? Number(o.textFadeOut) : 0.6,
    dropTime: o.dropTime != null && Number(o.dropTime) > 0 ? clamp(Number(o.dropTime), 0.5, 12) : null,
    lut: ['glam_bw', 'teal_orange', 'golden_hour', 'vibrant', 'vintage', 'none'].includes(o.lut) ? o.lut : (o.lut || 'none'),
    lutFile: typeof o.lutFile === 'string' && LUT_RE.test(o.lutFile) ? o.lutFile : null
  };
}
// Particle-type effects take the Trajectory / Size / Wobble / Location settings. Frame-like effects (borders, grids, strobes, lasers, light leaks...)
// keep their own look, so the settings are not applied to them.
export const FX_MOTION = new Set(['confetti_multi', 'confetti_gold', 'streamers_party', 'champagne_bubbles', 'balloons_pastel', 'hearts_floating', 'rose_petals_red',
  'petals_white_drift', 'bokeh_golden', 'fairy_dust', 'sparkler_fountain', 'gold_dust', 'silver_shimmer', 'ribbon_swirls_gold', 'galaxy_stars', 'cash_rain',
  'snow_blizzard', 'halloween_bats', 'autumn_leaves', 'diamond_prism']);

// Does this effect + these options change the effect layer at all? (default options: no, so the old filter graph is unchanged)
export function fxNeedsShape(o, fxId) {
  if (!fxId || !FX_MOTION.has(fxId)) return false;
  return o.fxMovement !== 'none' || o.fxWobble > 0.001 || Math.abs(o.fxScale - 1) > 0.02 || o.fxLocation !== 'full';
}

// Moves / resizes / limits the effect layer. Pushes filter lines into f, reading label `inLabel`, writing label `outLabel`.
// kind: 'rgba' (alpha overlay, empty = transparent) or 'gbrp' (screen / addition blend, empty = black).
export function fxShapeFilters(f, inLabel, outLabel, o, kind) {
  const W = o.W, H = o.H, clear = kind === 'rgba' ? '0x00000000' : 'black';
  let cur = inLabel, n = 0;
  const add = (flt) => { const out = '[fxs' + (n++) + ']'; f.push(cur + flt + out); cur = out; };
  const centerCrop = () => 'crop=' + W + ':' + H;
  // Size: bigger = zoom in on the layer; smaller = four smaller copies side by side (so the whole frame is still covered)
  const s = o.fxScale;
  if (s > 1.02) { add('scale=iw*' + f2(s) + ':ih*' + f2(s) + ':flags=bilinear,' + centerCrop()); }
  else if (s < 0.98) {
    const k = n++;
    f.push(cur + 'scale=iw*' + f2(s) + ':ih*' + f2(s) + ':flags=bilinear,split=2[fxa' + k + '][fxb' + k + ']');
    f.push('[fxa' + k + '][fxb' + k + ']hstack[fxh' + k + ']');
    f.push('[fxh' + k + ']split=2[fxc' + k + '][fxd' + k + ']');
    const out = '[fxs' + k + ']'; f.push('[fxc' + k + '][fxd' + k + ']vstack,' + centerCrop() + out); cur = out;
  }
  // Trajectory
  switch (o.fxMovement) {
    case 'rise': add('vflip'); break;                                                     // falling things float upwards
    case 'drift': add('scroll=horizontal=' + f2(0.0035 * o.fxSpeed)); break;               // wind: the layer slides sideways and wraps round
    case 'vortex': add('scale=iw*1.5:ih*1.5:flags=bilinear,rotate=a=\'' + f2(0.45 * o.fxSpeed) + '*t\':ow=iw:oh=ih:c=' + clear + ',' + centerCrop()); break;
    case 'burst': add('scale=w=\'iw*(1+0.9*mod(t,2.4)/2.4)\':h=\'ih*(1+0.9*mod(t,2.4)/2.4)\':eval=frame:flags=bilinear,' + centerCrop()); break;
    case 'beat_pulse': add('scale=w=\'iw*(1+0.07*abs(sin(t*4.4)))\':h=\'ih*(1+0.07*abs(sin(t*4.4)))\':eval=frame:flags=bilinear,' + centerCrop()); break;
    default: break;                                                                        // 'fall' / none: the loop already falls
  }
  // Wobble: a gentle sideways sway
  if (o.fxWobble > 0.001) {
    const z = 1 + 0.12 * o.fxWobble;
    add('scale=iw*' + f2(z) + ':ih*' + f2(z) + ':flags=bilinear,crop=' + W + ':' + H + ':x=\'(iw-' + W + ')/2*(1+sin(2*PI*0.35*t*' + f2(o.fxSpeed) + '))\':y=\'(ih-' + H + ')/2\'');
  }
  // Location
  switch (o.fxLocation) {
    case 'top': add('crop=' + W + ':' + Math.round(H * 0.52) + ':0:0,pad=' + W + ':' + H + ':0:0:color=' + clear); break;
    case 'bottom': add('crop=' + W + ':' + Math.round(H * 0.52) + ':0:' + Math.round(H * 0.48) + ',pad=' + W + ':' + H + ':0:' + Math.round(H * 0.48) + ':color=' + clear); break;
    case 'center': add('scale=iw*0.6:ih*0.6:flags=bilinear,pad=' + W + ':' + H + ':(ow-iw)/2:(oh-ih)/2:color=' + clear); break;
    case 'edges': add('drawbox=x=' + Math.round(W * 0.18) + ':y=' + Math.round(H * 0.2) + ':w=' + Math.round(W * 0.64) + ':h=' + Math.round(H * 0.6) + ':color=' + clear + ':t=fill' + (kind === 'rgba' ? ':replace=1' : '')); break;
    default: break;
  }
  f.push(cur + 'null' + outLabel);      // hand the result to the caller under the label it expects
}
// Slow motion covers only a short highlight (45% lead-in, 10% slow, 45% tail), so that every normal or fast
// part of the finished video is longer than the slow part.
// dropTime (music beat drop, in seconds of the finished video) moves the start of the 2x-0.5x-2x ramp.
function highlightTimes(speed, d, o) {
  const drop = speed === 'ramp' && o && o.dropTime != null ? o.dropTime : null;
  if (drop == null) return [d * 0.45, d * 0.55];
  const t1 = clamp(drop * 2, 0.4, Math.max(0.5, d * 0.7));
  return [t1, Math.min(d - 0.2, t1 + Math.max(0.5, d * 0.1))];
}

// The built-in styles saved as speed lists: how much of the clip each speed gets, under the same rule.
// ('0.25' is how Super slow-mo was saved before.) Any other list is cut into equal parts.
const STYLE_PARTS = {
  '0.25': { rates: [1, 0.25, 1], shares: [0.45, 0.1, 0.45] },
  '1,0.25,1': { rates: [1, 0.25, 1], shares: [0.45, 0.1, 0.45] },
  '2,0.5,2': { rates: [2, 0.5, 2], shares: [0.45, 0.1, 0.45] },
  '2,0.5': { rates: [2, 0.5], shares: [0.9, 0.1] },
  '1,0.25,2,0.5': { rates: [1, 0.25, 2, 0.5], shares: [0.45, 0.05, 0.45, 0.05] }
};
function speedParts(rates) {
  const list = rates && rates.length ? rates : [1];
  return STYLE_PARTS[list.join(',')] || { rates: list, shares: list.map(() => 1 / list.length) };
}

// How long the finished video is.
export function outDuration(speed, d, o) {
  if (speed === 'custom') {
    const { rates, shares } = speedParts(o && o.rates);
    const once = rates.reduce((t, r, i) => t + (d * shares[i]) / r, 0);
    return o && o.reverse ? once * 2 : once;
  }
  if (speed === 'slow' || speed === 'ramp') {
    const [t1, t2] = highlightTimes(speed, d, o);
    return (d - (t2 - t1)) / (speed === 'ramp' ? 2 : 1) + (t2 - t1) * 2;
  }
  if (speed === 'boomerang') return Math.min(d, BOOMERANG_MAX) * 2;
  return d;
}
// { args, duration, W, H } for one clip. overlay / fx / music / intro / outro are file paths or null.
export function buildArgs({ input, output, overlay, textOverlay, fx, music, intro, outro, lutFile, options, hwEncoder }, info) {
  const o = normOptions(options);
  const introPath = (intro || o.intro) && existsSync(intro || o.intro) ? (intro || o.intro) : null;
  const outroPath = (outro || o.outro) && existsSync(outro || o.outro) ? (outro || o.outro) : null;
  const inFps = Number(info && info.fps) || 0;
  const inDur = Number(info && info.duration) || 1.0;
  const end = o.trimEnd != null && o.trimEnd > o.trimStart ? Math.min(o.trimEnd, inDur) : inDur;
  const D = Math.max(0.5, end - o.trimStart);
  if (o.speed === 'custom' && !o.rates.length) o.rates = [1];
  // Playing backwards holds the whole sequence in memory: only for a short one.
  if (o.speed === 'custom' && o.reverse && outDuration('custom', D, { ...o, reverse: false }) > REVERSE_MAX * 2) o.reverse = false;
  let dur = outDuration(o.speed, D, o);
  const a = ['-hide_banner', '-y', '-nostats', '-progress', 'pipe:1'];
  a.push('-ss', f2(o.trimStart), '-t', f2(D), '-i', input);

  const fxResolved = resolveFx(fx || o.fx, o.orientation);
  let fxPath = null, fxBlend = 'screen', fxOpacity = 1.0;
  if (fxResolved && fxResolved.path && existsSync(fxResolved.path)) {
    fxPath = fxResolved.path;
    fxBlend = ['overlay', 'screen', 'addition'].includes(fxResolved.blend) ? fxResolved.blend : (/\.webm$/i.test(fxPath) ? 'overlay' : 'screen');
    fxOpacity = clamp(Number(fxResolved.opacity != null ? fxResolved.opacity : 1.0), 0, 1);
  }
  if (o.fxOpacity != null) {
    fxOpacity = o.fxOpacity;
  }

  // The effect drawn by the live preview's own engine, baked frame by frame: used instead of the pre-made loop for particle effects.
  const bakeId = fxResolved && fxResolved.id ? fxResolved.id : (typeof (fx || o.fx) === 'string' ? String(fx || o.fx) : '');
  const bakeDir = o.fxBakeDir && FX_MOTION.has(bakeId) && existsSync(join(o.fxBakeDir, 'f0001.png')) ? o.fxBakeDir : null;
  let idx = 1, fxIdx = -1, bakeIdx = -1, ovIdx = -1, txtIdx = -1, muIdx = -1, introIdx = -1, outroIdx = -1;
  if (bakeDir) {
    // endless: the frames repeat if the finished video is longer than what was baked
    a.push('-framerate', '30', '-stream_loop', '-1', '-i', join(bakeDir, 'f%04d.png'));
    bakeIdx = idx++;
    fxPath = null;
  }
  if (fxPath) {
    a.push('-stream_loop', '-1');
    if (isVp9Webm(fxPath)) {
      a.push('-c:v', 'libvpx-vp9');
    }
    a.push('-i', fxPath);
    fxIdx = idx++;
  }
  if (overlay) { a.push('-i', overlay); ovIdx = idx++; }
  if (textOverlay) { a.push('-i', textOverlay); txtIdx = idx++; }
  const useMusic = o.audio === 'music' && !!music;
  if (useMusic) { a.push('-stream_loop', '-1', '-i', music); muIdx = idx++; }
  if (introPath) { a.push('-i', introPath); introIdx = idx++; }
  if (outroPath) { a.push('-i', outroPath); outroIdx = idx++; }

  // 1.1: Scale/crop to output dimensions first so minterpolate, split, concat, and fps operate on WxH instead of 4K.
  // 1.2: Skip minterpolate when the source clip already has enough real frames (>=50fps for 0.5x, >=25fps after slowest rate).
  const fit = 'scale=' + o.W + ':' + o.H + ':force_original_aspect_ratio=increase,crop=' + o.W + ':' + o.H + ',setsar=1';
  const f = [];
  let src = '[0:v]';
  if (o.speed === 'slow' || o.speed === 'ramp') {
    // Three parts: the edges at 1x (slow) or 2x (ramp), only the middle at 0.5x.
    const ramp = o.speed === 'ramp';
    const [t1Val, t2Val] = highlightTimes(o.speed, D, o);
    const t1 = f2(t1Val), t2 = f2(t2Val);
    const bDur = (t2Val - t1Val) * 2;
    const smoothSlow = !ramp && o.smooth && (inFps <= 0 || inFps < 50);
    const bZoom = o.zoom ? ',scale=w=\'trunc(iw*(1+0.14*sin(t/' + f2(bDur) + '*PI))/2)*2\':h=\'trunc(ih*(1+0.14*sin(t/' + f2(bDur) + '*PI))/2)*2\':eval=frame,crop=' + o.W + ':' + o.H : '';
    const edge = ramp ? '/2' : '';
    f.push(src + fit + ',split=3[a][b][c]');
    f.push('[a]trim=0:' + t1 + ',setpts=(PTS-STARTPTS)' + edge + ',fps=30[v1]');
    f.push('[b]trim=' + t1 + ':' + t2 + ',setpts=PTS-STARTPTS,' + (smoothSlow ? 'minterpolate=fps=60:mi_mode=blend,' : '') + 'setpts=2.0*PTS,fps=30' + bZoom + '[v2]');
    f.push('[c]trim=' + t2 + ',setpts=(PTS-STARTPTS)' + edge + ',fps=30[v3]');
    const tDrop = ramp ? t1Val / 2 : t1Val;
    const flashFilter = o.flash ? ',drawbox=x=0:y=0:w=in_w:h=in_h:color=white@0.65:t=fill:enable=\'between(t,' + f2(tDrop) + ',' + f2(tDrop + 0.10) + ')\'' : '';
    f.push('[v1][v2][v3]concat=n=3:v=1:a=0,fps=30' + flashFilter + '[v0]');
  } else if (o.speed === 'custom') {
    const { rates, shares } = speedParts(o.rates);
    const n = rates.length;
    const cuts = shares.reduce((list, share) => list.concat(list[list.length - 1] + D * share), [0]);
    const minRate = Math.min(...rates);
    const needSmooth = o.smooth && minRate < 1 && (inFps <= 0 || inFps * minRate < 25);
    const pre = needSmooth ? 'minterpolate=fps=60:mi_mode=blend,' : '';
    if (n === 1) {
      f.push(src + fit + ',' + pre + 'setpts=' + f2(1 / rates[0]) + '*PTS,fps=30' + (o.reverse ? ',split[a][b]' : '[v0]'));
    } else {
      f.push(src + fit + ',' + pre + 'split=' + n + rates.map((r, i) => '[s' + i + ']').join(''));
      rates.forEach((r, i) => f.push('[s' + i + ']trim=' + f2(cuts[i]) + ':' + f2(cuts[i + 1]) + ',setpts=(PTS-STARTPTS)/' + f2(r) + '[p' + i + ']'));
      f.push(rates.map((r, i) => '[p' + i + ']').join('') + 'concat=n=' + n + ':v=1:a=0,fps=30' + (o.reverse ? ',split[a][b]' : '[v0]'));
    }
    if (o.reverse) {
      const revFlash = o.flash ? ',drawbox=x=0:y=0:w=in_w:h=in_h:color=white@0.65:t=fill:enable=\'between(t,0,0.10)\'' : '';
      f.push('[b]reverse' + revFlash + '[r]');
      f.push('[a][r]concat=n=2:v=1:a=0[v0]');
    }
  } else if (o.speed === 'boomerang') {
    const Db = f2(Math.min(D, BOOMERANG_MAX));
    const bDur = Math.min(D, BOOMERANG_MAX) * 2;
    const bZoom = o.zoom ? ',scale=w=\'trunc(iw*(1+0.14*sin(t/' + f2(bDur) + '*PI))/2)*2\':h=\'trunc(ih*(1+0.14*sin(t/' + f2(bDur) + '*PI))/2)*2\':eval=frame,crop=' + o.W + ':' + o.H : '';
    const turnPoint = f2(Math.min(D, BOOMERANG_MAX));
    const bFlash = o.flash ? ',drawbox=x=0:y=0:w=in_w:h=in_h:color=white@0.65:t=fill:enable=\'between(t,' + f2(Number(turnPoint) - 0.05) + ',' + f2(Number(turnPoint) + 0.05) + ')\'' : '';
    f.push(src + 'trim=0:' + Db + ',setpts=PTS-STARTPTS,' + fit + ',fps=30,split[a][b]');
    f.push('[b]reverse[r]');
    f.push('[a][r]concat=n=2:v=1:a=0' + bZoom + bFlash + '[v0]');
  } else {
    f.push(src + fit + ',fps=30[v0]');
  }
  let last = '[v0]';
  const customLutPath = (lutFile && existsSync(lutFile)) ? lutFile : (o.lutFile ? lutCubePath(o.lutFile) : null);
  if (customLutPath) {
    f.push(last + "lut3d=file='" + ffFilterPath(customLutPath) + "':interp=tetrahedral[v_lut]");
    last = '[v_lut]';
  } else if (o.lut && o.lut !== 'none') {
    let lutFilter = '';
    if (o.lut === 'glam_bw') {
      lutFilter = ',colorchannelmixer=.3:.4:.3:0:.3:.4:.3:0:.3:.4:.3,curves=all=\'0/0 0.18/0.08 0.72/0.86 1/1\',eq=contrast=1.18:brightness=0.02';
    } else if (o.lut === 'teal_orange') {
      lutFilter = ',curves=r=\'0/0 0.5/0.46 1/1\':b=\'0/0 0.5/0.58 1/1\',eq=saturation=1.25:contrast=1.12';
    } else if (o.lut === 'golden_hour') {
      lutFilter = ',curves=r=\'0/0 0.5/0.55 1/1\':g=\'0/0 0.5/0.52 1/1\':b=\'0/0 0.5/0.45 1/1\',eq=saturation=1.16:gamma=1.04';
    } else if (o.lut === 'vibrant') {
      lutFilter = ',eq=saturation=1.38:contrast=1.14';
    } else if (o.lut === 'vintage') {
      lutFilter = ',curves=all=\'0/0.04 0.5/0.5 1/0.96\',eq=saturation=0.88:contrast=1.06';
    }
    if (lutFilter) {
      f.push(last + lutFilter.slice(1) + '[v_lut]');
      last = '[v_lut]';
    }
  }
  if (bakeIdx >= 0) {
    // Already has the speed, opacity, size, trajectory, wobble and location of the panel in it, so nothing else is applied: just lay it on the clip.
    f.push('[' + bakeIdx + ':v]scale=' + o.W + ':' + o.H + ':flags=bicubic,format=rgba,setsar=1,fps=30[fx_baked]');
    f.push(last + '[fx_baked]overlay=0:0:format=auto:shortest=1[v_fx]');
    last = '[v_fx]';
  } else if (fxIdx >= 0) {
    // 1.3: Decode, scale, and format the short FX clip once, then loop the pre-formatted frames in memory.
    const fxSpeed = f2(o.fxSpeed || 1.0);
    const fxLoop = (o.fxSpeed && o.fxSpeed !== 1.0)
      ? 'loop=loop=-1:size=300:start=0,setpts=N/(30*TB*' + fxSpeed + ')'
      : 'loop=loop=-1:size=300:start=0,setpts=N/(30*TB)';
    // 3.2: For landscape outputs, if loop is native landscape, scale directly; if portrait loop, scale to height and pad/center to prevent 3.56x zoom cropping out 70% of particles.
    if (o.landscape && !fxResolved?.isLandscape) {
      f.push('[' + fxIdx + ':v]scale=-1:' + o.H + ':force_original_aspect_ratio=decrease,pad=' + o.W + ':' + o.H + ':(ow-iw)/2:(oh-ih)/2:color=' + (fxBlend === 'overlay' ? '0x00000000' : 'black') + ',setsar=1,fps=30[fx_fit]');
    } else {
      f.push('[' + fxIdx + ':v]scale=' + o.W + ':' + o.H + ':force_original_aspect_ratio=increase,crop=' + o.W + ':' + o.H + ',setsar=1,fps=30[fx_fit]');
    }
    const shape = fxNeedsShape(o, fxResolved && fxResolved.id);     // Trajectory / Size / Wobble / Location from the panel
    if (fxBlend === 'overlay') {
      if (shape) {
        f.push('[fx_fit]format=rgba' + (fxOpacity < 0.999 ? ',colorchannelmixer=aa=' + f2(fxOpacity) : '') + ',' + fxLoop + '[fx_pre]');
        fxShapeFilters(f, '[fx_pre]', '[fx_shaped]', o, 'rgba');
        f.push('[fx_shaped]format=yuva420p[fx_alpha]');
      } else if (fxOpacity < 0.999) {
        f.push('[fx_fit]format=rgba[fx_rgba]');
        f.push('[fx_rgba]colorchannelmixer=aa=' + f2(fxOpacity) + ',format=yuva420p,' + fxLoop + '[fx_alpha]');
      } else {
        f.push('[fx_fit]format=yuva420p,' + fxLoop + '[fx_alpha]');
      }
      f.push(last + '[fx_alpha]overlay=0:0:format=auto:shortest=1[v_fx]');
      last = '[v_fx]';
    } else if (fxBlend === 'addition') {
      f.push(last + 'format=gbrp[v_base]');
      if (shape) { f.push('[fx_fit]format=gbrp,' + fxLoop + '[fx_pre]'); fxShapeFilters(f, '[fx_pre]', '[fx_rgb]', o, 'gbrp'); }
      else f.push('[fx_fit]format=gbrp,' + fxLoop + '[fx_rgb]');
      f.push('[v_base][fx_rgb]blend=all_mode=addition' + (fxOpacity < 0.999 ? ':all_opacity=' + f2(fxOpacity) : '') + ':shortest=1[v_fx]');
      last = '[v_fx]';
    } else {
      f.push(last + 'format=gbrp[v_base]');
      if (shape) { f.push('[fx_fit]format=gbrp,' + fxLoop + '[fx_pre]'); fxShapeFilters(f, '[fx_pre]', '[fx_rgb]', o, 'gbrp'); }
      else f.push('[fx_fit]format=gbrp,' + fxLoop + '[fx_rgb]');
      f.push('[v_base][fx_rgb]blend=all_mode=screen' + (fxOpacity < 0.999 ? ':all_opacity=' + f2(fxOpacity) : '') + ':shortest=1[v_fx]');
      last = '[v_fx]';
    }
  }
  if (ovIdx >= 0) {
    f.push('[' + ovIdx + ':v]scale=' + o.W + ':' + o.H + ',format=rgba[ov]');
    f.push(last + '[ov]overlay=0:0:format=auto[v1o]');
    last = '[v1o]';
  }
  if (txtIdx >= 0) {
    if (o.textTiming === 'fade') {
      const fadeIn = clamp(Number(o.textFadeIn) || 0.6, 0.1, 2.0);
      const fadeOut = clamp(Number(o.textFadeOut) || 0.6, 0.1, 2.0);
      const fadeOutStart = Math.max(0.1, dur - fadeOut - 0.2);
      f.push('[' + txtIdx + ':v]scale=' + o.W + ':' + o.H + ',format=rgba,fade=in:st=0.3:d=' + f2(fadeIn) + ':alpha=1,fade=out:st=' + f2(fadeOutStart) + ':d=' + f2(fadeOut) + ':alpha=1[txt_fade]');
      f.push(last + '[txt_fade]overlay=0:0:format=auto[v_txt]');
    } else {
      f.push('[' + txtIdx + ':v]scale=' + o.W + ':' + o.H + ',format=rgba[txt_raw]');
      f.push(last + '[txt_raw]overlay=0:0:format=auto[v_txt]');
    }
    last = '[v_txt]';
  }
  const hasStinger = introIdx >= 0 || outroIdx >= 0;
  const mainVLabel = hasStinger ? '[v_main]' : '[vout]';
  f.push(last + 'format=yuv420p' + mainVLabel);

  // 1.6: Audio "Original sound" supported across normal, slow, ramp, custom, and boomerang.
  // Slow, ramp and custom keep the sound at real speed (realSpeedSound): it is never stretched with the video.
  let audioMap = [];
  const mainALabel = hasStinger ? '[a_main]' : '[aout]';
  if (useMusic) {
    const fadeOut = Math.max(0, dur - 1.2);
    f.push('[' + muIdx + ':a]atrim=0:' + f2(dur) + ',asetpts=PTS-STARTPTS,volume=' + f2(o.volume) + ',afade=t=in:st=0:d=0.6,afade=t=out:st=' + f2(fadeOut) + ':d=1.2' + mainALabel);
    audioMap = ['-map', mainALabel];
  } else if (o.audio === 'original' && info.hasAudio) {
    if (o.speed === 'normal') {
      if (hasStinger) {
        f.push('[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS' + mainALabel);
        audioMap = ['-map', mainALabel];
      } else {
        audioMap = ['-map', '0:a'];
      }
    } else if (o.speed === 'slow' || o.speed === 'ramp' || o.speed === 'custom') {
      f.push(realSpeedSound(D, dur) + mainALabel);
      audioMap = ['-map', mainALabel];
    } else if (o.speed === 'boomerang') {
      const Db = f2(Math.min(D, BOOMERANG_MAX));
      f.push('[0:a]atrim=0:' + Db + ',asetpts=PTS-STARTPTS,asplit[aa][ab]');
      f.push('[ab]areverse[ar]');
      f.push('[aa][ar]concat=n=2:v=0:a=1' + mainALabel);
      audioMap = ['-map', mainALabel];
    }
  } else if (hasStinger) {
    f.push('anullsrc=r=44100:cl=stereo,atrim=0:' + f2(dur) + mainALabel);
    audioMap = ['-map', mainALabel];
  }

  // 4.3: Concat Intro and/or Outro Stingers
  if (hasStinger) {
    const vSegs = [], aSegs = [];
    let extraDur = 0;
    if (introIdx >= 0) {
      f.push('[' + introIdx + ':v]scale=' + o.W + ':' + o.H + ':force_original_aspect_ratio=increase,crop=' + o.W + ':' + o.H + ',setsar=1,fps=30,setpts=PTS-STARTPTS[v_intro]');
      if (info && info.intro && info.intro.hasAudio) {
        f.push('[' + introIdx + ':a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS[a_intro]');
      } else {
        const inDur = f2((info && info.intro && info.intro.duration) || 2);
        f.push('anullsrc=r=44100:cl=stereo,atrim=0:' + inDur + ',asetpts=PTS-STARTPTS[a_intro]');
      }
      vSegs.push('[v_intro]'); aSegs.push('[a_intro]');
      extraDur += (info && info.intro && info.intro.duration) || 2;
    }
    vSegs.push('[v_main]'); aSegs.push(mainALabel);
    if (outroIdx >= 0) {
      f.push('[' + outroIdx + ':v]scale=' + o.W + ':' + o.H + ':force_original_aspect_ratio=increase,crop=' + o.W + ':' + o.H + ',setsar=1,fps=30,setpts=PTS-STARTPTS[v_outro]');
      if (info && info.outro && info.outro.hasAudio) {
        f.push('[' + outroIdx + ':a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS[a_outro]');
      } else {
        const outDur = f2((info && info.outro && info.outro.duration) || 2);
        f.push('anullsrc=r=44100:cl=stereo,atrim=0:' + outDur + ',asetpts=PTS-STARTPTS[a_outro]');
      }
      vSegs.push('[v_outro]'); aSegs.push('[a_outro]');
      extraDur += (info && info.outro && info.outro.duration) || 2;
    }
    const concatInputs = [];
    for (let i = 0; i < vSegs.length; i++) {
      concatInputs.push(vSegs[i], aSegs[i]);
    }
    f.push(concatInputs.join('') + 'concat=n=' + vSegs.length + ':v=1:a=1[vout][aout]');
    audioMap = ['-map', '[aout]'];
    dur += extraDur;
  }
  a.push('-filter_complex', f.join(';'), '-map', '[vout]', ...audioMap);
  a.push('-t', f2(dur), '-r', '30');
  const hw = hwEncoder || (o.gpu && resolvedHw) || null;
  if (hw === 'h264_nvenc') {
    a.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', o.light ? '30' : '22', '-pix_fmt', 'yuv420p');
  } else if (hw === 'h264_videotoolbox') {
    a.push('-c:v', 'h264_videotoolbox', '-q:v', o.light ? '45' : '65', '-pix_fmt', 'yuv420p');
  } else if (hw === 'h264_qsv') {
    a.push('-c:v', 'h264_qsv', '-global_quality', o.light ? '30' : '22', '-pix_fmt', 'yuv420p');
  } else if (hw === 'h264_amf') {
    a.push('-c:v', 'h264_amf', '-rc', 'cqp', '-qp_i', o.light ? '30' : '22', '-qp_p', o.light ? '30' : '22', '-pix_fmt', 'yuv420p');
  } else {
    const cpuCount = (typeof os.cpus === 'function' ? os.cpus()?.length : 4) || 4;
    const safeThreads = Math.min(4, Math.max(2, cpuCount - 1));
    a.push('-c:v', 'libx264', '-threads', String(safeThreads), '-preset', 'veryfast', '-crf', o.light ? '27' : '20', '-pix_fmt', 'yuv420p');
  }
  if (audioMap.length) a.push('-c:a', 'aac', '-b:a', o.light ? '96k' : '160k', '-ar', '44100'); else a.push('-an');
  a.push('-movflags', '+faststart', output);
  return { args: a, duration: dur, W: o.W, H: o.H };
}

// ---------- jobs ----------
// ---------- jobs (1.7: persistent queue + pruning) ----------
const jobs = new Map();
const MAX_JOBS_HISTORY = 100;
let seq = 0, chain = Promise.resolve();

function queueFilePath() {
  return tempDir ? join(tempDir, 'spin-queue.json') : null;
}

function savePendingQueue() {
  const qf = queueFilePath();
  if (!qf) return;
  try {
    mkdirSync(tempDir, { recursive: true });
    const pending = [];
    for (const j of jobs.values()) {
      if ((j.state === 'queued' || j.state === 'running') && j.params) {
        pending.push({ id: j.id, params: j.params });
      }
    }
    writeFileSync(qf, JSON.stringify(pending));
  } catch { /* ignore */ }
}

function pruneJobs() {
  if (jobs.size <= MAX_JOBS_HISTORY) return;
  for (const [id, j] of jobs) {
    if (jobs.size <= MAX_JOBS_HISTORY) break;
    if (j.state === 'done' || j.state === 'error' || j.state === 'cancelled') {
      jobs.delete(id);
    }
  }
}

export function resumePendingJobs() {
  const qf = queueFilePath();
  if (!qf || !existsSync(qf)) return 0;
  let list = [];
  try { list = JSON.parse(readFileSync(qf, 'utf8')) || []; } catch { return 0; }
  if (!Array.isArray(list) || !list.length) return 0;
  let count = 0;
  for (const item of list) {
    const p = item && item.params;
    if (!p || !p.inputPath || !existsSync(p.inputPath)) continue;
    enqueue(p);
    count++;
  }
  return count;
}

export const jobInfo = (id) => { const j = jobs.get(Number(id)); return j ? { id: j.id, state: j.state, pct: j.pct, out: j.out, error: j.error } : null; };
export function cancelJob(id) {
  const j = jobs.get(Number(id)); if (!j) return false;
  if (j.state === 'queued') { j.state = 'cancelled'; savePendingQueue(); return true; }
  if (j.state === 'running' && j.proc) { j.state = 'cancelled'; try { j.proc.kill(); } catch { /* gone */ } savePendingQueue(); return true; }
  return false;
}
const safeBase = (n) => basename(String(n || 'video')).replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'video';

// inputPath: the clip; outDir: where the finished MP4 goes; the rest as in buildArgs.
export function enqueue({ inputPath, outDir, label, overlay, textOverlay, fx, music, intro, outro, options }) {
  pruneJobs();
  const params = { inputPath, outDir, label, overlay, textOverlay, fx, music, intro, outro, options };
  const job = { id: ++seq, state: 'queued', pct: 0, out: null, error: '', proc: null, params };
  jobs.set(job.id, job);
  savePendingQueue();
  chain = chain.then(() => runJob(job, params)).catch(() => {});
  return { id: job.id };
}
async function runJob(job, p) {
  if (job.state === 'cancelled') { savePendingQueue(); return; }
  job.state = 'running';
  savePendingQueue();
  try {
    const bin = await findFfmpeg(); if (!bin) throw new Error('Video editing is not available on this laptop.');
    if (!existsSync(p.inputPath)) throw new Error('That video is no longer in the inbox.');
    mkdirSync(p.outDir, { recursive: true });
    const info = await probe(p.inputPath);
    let name = safeBase(p.inputPath) + (p.label ? ' ' + safeBase(p.label) : ' edited') + '.mp4', i = 2;
    while (existsSync(join(p.outDir, name))) { name = name.replace(/( \(\d+\))?\.mp4$/, ' (' + i + ').mp4'); i++; }
    const outPath = join(p.outDir, '.' + name + '.part.mp4');         // not listed until finished
    const introPath = p.intro || (p.options && p.options.intro) || null;
    const outroPath = p.outro || (p.options && p.options.outro) || null;
    const introInfo = introPath && existsSync(introPath) ? await probe(introPath).catch(() => null) : null;
    const outroInfo = outroPath && existsSync(outroPath) ? await probe(outroPath).catch(() => null) : null;
    const combinedInfo = { ...info, intro: introInfo, outro: outroInfo };
    const useGpu = Boolean(p.options && p.options.gpu);
    const hwEncoder = useGpu ? await findHwEncoder() : null;
    let built = buildArgs({ input: p.inputPath, output: outPath, overlay: p.overlay, textOverlay: p.textOverlay, fx: p.fx, music: p.music, intro: introPath, outro: outroPath, options: p.options, hwEncoder }, combinedInfo);
    const total = built.duration;
    let r = await run(bin, built.args, {
      watchdogMs: hwEncoder ? 10000 : 0,
      onProc: (pr) => { job.proc = pr; },
      onStdout: (t) => { const m = [...t.matchAll(/out_time_(?:us|ms)=(\d+)/g)].pop(); if (m) job.pct = clamp(Math.round(Number(m[1]) / 1e6 / total * 100), 0, 99); }
    });
    // If GPU encoding failed at runtime or stalled (watchdog), transparently fall back to libx264.
    if (hwEncoder && job.state !== 'cancelled' && (r.code !== 0 || !existsSync(outPath))) {
      resolvedHw = null;
      try { unlinkSync(outPath); } catch { /* ignore */ }
      built = buildArgs({ input: p.inputPath, output: outPath, overlay: p.overlay, textOverlay: p.textOverlay, fx: p.fx, music: p.music, intro: introPath, outro: outroPath, options: { ...p.options, gpu: false }, hwEncoder: null }, combinedInfo);
      r = await run(bin, built.args, {
        onProc: (pr) => { job.proc = pr; },
        onStdout: (t) => { const m = [...t.matchAll(/out_time_(?:us|ms)=(\d+)/g)].pop(); if (m) job.pct = clamp(Math.round(Number(m[1]) / 1e6 / total * 100), 0, 99); }
      });
    }
    if (job.state === 'cancelled') { try { unlinkSync(outPath); } catch { /* none */ } return; }
    if (r.code !== 0 || !existsSync(outPath)) {
      const tail = r.err.split('\n').map((l) => l.trim()).filter(Boolean).slice(-4).join(' | ');
      throw new Error('The video could not be edited' + (tail ? ' (' + tail.slice(0, 300) + ')' : '.'));
    }
    renameSync(outPath, join(p.outDir, name));
    job.out = 'edited/' + name; job.pct = 100; job.state = 'done';
  } catch (e) {
    job.state = job.state === 'cancelled' ? 'cancelled' : 'error';
    job.error = String((e && e.message) || e);
  } finally {
    job.proc = null;
    savePendingQueue();
  }
}

// The transparent PNG (frame, logo, title) the booth page drew: saved to a temp file for ffmpeg.
const OV_RE = /^pb4u-overlay-\d+-\d+\.png$/;
const LUT_RE = /^pb4u-lut-\d+-\d+\.cube$/;
const ffFilterPath = (p) => String(p || '').replace(/\\/g, '/').replace(/'/g, "'\\''").replace(/:/g, '\\:');
export function saveLutCube(text) {
  if (!tempDir || typeof text !== 'string' || !text.length || text.length > 8 * 1024 * 1024) return null;
  if (!/LUT_(?:3D|1D)_SIZE\s+\d+/.test(text)) return null;
  mkdirSync(tempDir, { recursive: true });
  try {
    for (const n of readdirSync(tempDir)) if (LUT_RE.test(n) && Date.now() - statSync(join(tempDir, n)).mtimeMs > 86400000) unlinkSync(join(tempDir, n));
  } catch { /* ignore */ }
  const name = 'pb4u-lut-' + Date.now() + '-' + (++seq) + '.cube';
  writeFileSync(join(tempDir, name), text, 'utf8');
  return name;
}
export function lutCubePath(name) { return tempDir && LUT_RE.test(String(name || '')) && existsSync(join(tempDir, name)) ? join(tempDir, name) : null; }
export function saveOverlay(bytes) {
  if (!tempDir || !bytes || !bytes.length || bytes.length > 25 * 1024 * 1024) return null;
  mkdirSync(tempDir, { recursive: true });
  try {   // tidy up old ones
    for (const n of readdirSync(tempDir)) if (OV_RE.test(n) && Date.now() - statSync(join(tempDir, n)).mtimeMs > 86400000) unlinkSync(join(tempDir, n));
  } catch { /* ignore */ }
  const name = 'pb4u-overlay-' + Date.now() + '-' + (++seq) + '.png';
  writeFileSync(join(tempDir, name), Buffer.from(bytes));
  return name;
}
export function overlayPath(name) { return tempDir && OV_RE.test(String(name || '')) && existsSync(join(tempDir, name)) ? join(tempDir, name) : null; }

// The effect layer baked by the booth page: the live preview's own particle engine drawn once per frame, so the render moves exactly like the preview.
// bytes = for every frame a 4-byte little-endian length followed by that frame's transparent PNG. Saved as <tempDir>/pb4u-fxbake-<n>/f0001.png ...
const BAKE_RE = /^pb4u-fxbake-\d+-\d+$/;
const BAKE_MAX_BYTES = 400 * 1024 * 1024, BAKE_MAX_FRAMES = 900;
export function saveFxBake(bytes) {
  if (!tempDir || !bytes || !bytes.length || bytes.length > BAKE_MAX_BYTES) return null;
  const buf = ArrayBuffer.isView(bytes) ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.from(bytes);
  mkdirSync(tempDir, { recursive: true });
  try {   // tidy up old ones
    for (const n of readdirSync(tempDir)) if (BAKE_RE.test(n) && Date.now() - statSync(join(tempDir, n)).mtimeMs > 6 * 3600000) rmSync(join(tempDir, n), { recursive: true, force: true });
  } catch { /* ignore */ }
  const name = 'pb4u-fxbake-' + Date.now() + '-' + (++seq), dir = join(tempDir, name);
  let pos = 0, n = 0;
  try {
    mkdirSync(dir, { recursive: true });
    while (pos + 4 <= buf.length && n < BAKE_MAX_FRAMES) {
      const len = buf.readUInt32LE(pos); pos += 4;
      if (!len || pos + len > buf.length) break;
      n++;
      writeFileSync(join(dir, 'f' + String(n).padStart(4, '0') + '.png'), buf.subarray(pos, pos + len));
      pos += len;
    }
  } catch { n = 0; }
  if (n < 2) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } return null; }
  return { token: name, frames: n };
}
export function fxBakePath(token) {
  const t = String(token || '');
  return tempDir && BAKE_RE.test(t) && existsSync(join(tempDir, t, 'f0001.png')) ? join(tempDir, t) : null;
}

// Spin & Print: extract 1 or more still frames from a 360 video clip for instant photo strip / keychain printing.
export async function extractFrames({ inputPath, times = [1.0] }) {
  const bin = await findFfmpeg();
  if (!bin) throw new Error('FFmpeg not available');
  if (!existsSync(inputPath)) throw new Error('Input video not found: ' + inputPath);
  let dur = 5;
  try {
    const info = await probe(inputPath);
    if (info && info.duration) dur = info.duration;
  } catch { /* use fallback duration */ }
  const tArr = Array.isArray(times) && times.length ? times : [dur * 0.5];
  const results = [];
  const dir = tempDir || os.tmpdir();
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < tArr.length; i++) {
    const t = clamp(Number(tArr[i]) || (dur * 0.5), 0, Math.max(0, dur - 0.05));
    const out = join(dir, 'frame_' + Date.now() + '_' + i + '_' + Math.random().toString(36).slice(2, 7) + '.jpg');
    const r = await run(bin, [
      '-hide_banner', '-y', '-ss', f2(t), '-i', inputPath,
      '-vframes', '1', '-q:v', '2', out
    ], { timeout: 15000 });
    if (r.code === 0 && existsSync(out)) {
      try {
        const data = readFileSync(out);
        try { unlinkSync(out); } catch { /* ignore */ }
        results.push('data:image/jpeg;base64,' + data.toString('base64'));
      } catch { /* ignore read failure */ }
    }
  }
  return results;
}

// A small JPEG still of a video for gallery grids (Sharing Station). A grid of <video> tiles makes a phone or iPad download
// part of every big MP4 just to show one picture: Safari loads only a few at a time, so later tiles stay black and they hold up
// the video the guest taps. One frame near the 1 s mark (0 s for very short clips), shortest side `maxSide` like photo previews. Returns a Buffer or null.
export async function videoPoster(inputPath, maxSide = 360) {
  const bin = await findFfmpeg();
  if (!bin || !existsSync(inputPath)) return null;
  const dir = tempDir || os.tmpdir();
  mkdirSync(dir, { recursive: true });
  const side = Math.max(64, Math.min(1080, Math.round(Number(maxSide) || 360)));
  const scale = "scale='if(gt(iw,ih),-2," + side + ")':'if(gt(iw,ih)," + side + ",-2)'";
  for (const at of ['1', '0']) {
    const out = join(dir, 'poster_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7) + '.jpg');
    const r = await run(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', at, '-i', inputPath, '-frames:v', '1', '-vf', scale, '-q:v', '5', out], { timeout: 20000 });
    if (r.code === 0 && existsSync(out)) {
      try { const buf = readFileSync(out); if (buf.length) return buf; } catch { /* try next */ } finally { try { unlinkSync(out); } catch { /* ignore */ } }
    }
    try { unlinkSync(out); } catch { /* not made */ }
  }
  return null;
}

// Prepares a compact 45-second 128 kbps AAC (.m4a) clip (~700 KB) of a 360 music track
// so it stays comfortably under Netlify's 6 MB payload ceiling and plays natively on iOS & Android.
export async function prepareSyncAudio(inputPath, maxSec = 45) {
  const src = String(inputPath || '').trim();
  if (!src || !existsSync(src)) return { ok: false, error: 'Music file not found.' };
  const bin = await findFfmpeg();
  if (!bin) return { ok: false, error: 'FFmpeg is not available on this laptop.' };
  const dur = clamp(Number(maxSec) || 45, 5, 60);
  const dir = tempDir || os.tmpdir();
  mkdirSync(dir, { recursive: true });
  const out = join(dir, 'spin-sync-audio-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.m4a');
  try {
    const r = await run(bin, [
      '-hide_banner', '-y', '-i', src,
      '-vn', '-t', f2(dur),
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100',
      '-movflags', '+faststart',
      out
    ], { timeout: 60000 });
    if (r.code !== 0 || !existsSync(out)) {
      return { ok: false, error: 'Could not prepare music clip for phone sync.' };
    }
    const buf = readFileSync(out);
    if (!buf.length || buf.length > 2_800_000) {
      return { ok: false, error: 'Prepared music clip is too large to sync.' };
    }
    const baseName = basename(src).replace(/\.[^.]+$/, '') + '.m4a';
    return {
      ok: true,
      name: baseName.slice(0, 80),
      size: buf.length,
      dataUrl: 'data:audio/mp4;base64,' + buf.toString('base64')
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    try { if (existsSync(out)) unlinkSync(out); } catch { /* ignore */ }
  }
}

// Encodes a booth GIF / Boomerang / Slideshow / Flipbook clip into a social-media-ready H.264 MP4.
// Encodes 1 unique cycle from the deduplicated JPEG frames + concat schedule, then clones
// additional repeats via `-stream_loop <repeats - 1> -c copy` (no re-encoding) with `+faststart`.
export async function encodeGifMp4({ frames, schedule, width, height, repeats = 1 } = {}) {
  if (!Array.isArray(frames) || !frames.length || frames.length > 240) {
    return { ok: false, error: 'Invalid frames array.' };
  }
  if (!Array.isArray(schedule) || !schedule.length || schedule.length > 600) {
    return { ok: false, error: 'Invalid frame schedule.' };
  }
  const bin = await findFfmpeg();
  if (!bin) return { ok: false, error: 'FFmpeg is not available on this laptop.' };

  const rep = clamp(Math.round(Number(repeats) || 1), 1, 3);
  const wEven = width ? Math.max(2, Math.floor(Number(width) / 2) * 2) : 0;
  const hEven = height ? Math.max(2, Math.floor(Number(height) / 2) * 2) : 0;

  const baseDir = tempDir || os.tmpdir();
  mkdirSync(baseDir, { recursive: true });
  const workDir = join(baseDir, 'pb4u-gifmp4-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
  try {
    mkdirSync(workDir, { recursive: true });
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (!f) return { ok: false, error: 'Missing frame ' + i };
      const buf = Buffer.isBuffer(f)
        ? f
        : (ArrayBuffer.isView(f) ? Buffer.from(f.buffer, f.byteOffset, f.byteLength) : Buffer.from(f));
      if (!buf.length || buf.length > 20 * 1024 * 1024) {
        return { ok: false, error: 'Invalid frame size at index ' + i };
      }
      writeFileSync(join(workDir, 'f' + String(i).padStart(4, '0') + '.jpg'), buf);
    }

    const lines = [];
    let lastFile = null;
    let totalCycleMs = 0;
    for (let i = 0; i < schedule.length; i++) {
      const st = schedule[i] || {};
      const idx = Math.floor(Number(st.idx));
      if (!Number.isFinite(idx) || idx < 0 || idx >= frames.length) {
        return { ok: false, error: 'Schedule frame index out of range at step ' + i };
      }
      const dMs = clamp(Number(st.delayMs) || 120, 10, 10000);
      totalCycleMs += dMs;
      const durSec = dMs / 1000;
      const fname = 'f' + String(idx).padStart(4, '0') + '.jpg';
      lines.push("file '" + fname + "'");
      lines.push('duration ' + durSec.toFixed(4));
      lastFile = fname;
    }
    // FFmpeg concat demuxer requires repeating the final file entry so its duration is honored;
    // `-t` then trims the trailing duplicate at the exact end of the cycle.
    if (lastFile) lines.push("file '" + lastFile + "'");
    const listPath = join(workDir, 'list.txt');
    writeFileSync(listPath, lines.join('\n') + '\n', 'utf8');

    const cyclePath = join(workDir, 'cycle.mp4');
    const outPath = join(workDir, 'out.mp4');
    const vf = (wEven && hEven)
      ? 'scale=' + wEven + ':' + hEven + ':flags=lanczos:in_range=full:out_color_matrix=bt709:out_range=tv'
      : 'scale=trunc(iw/2)*2:trunc(ih/2)*2:in_range=full:out_color_matrix=bt709:out_range=tv';

    const macroblocks = (wEven && hEven) ? (Math.ceil(wEven / 16) * Math.ceil(hEven / 16)) : 3600;
    const h264Level = macroblocks > 3600 ? '4.0' : '3.1';
    const target1 = rep > 1 ? cyclePath : outPath;
    const encArgs = [
      '-hide_banner', '-y',
      '-f', 'concat', '-safe', '0', '-i', listPath,
      '-vf', vf,
      '-vsync', 'cfr',
      '-r', '30',
      '-t', (totalCycleMs / 1000).toFixed(4),
      '-c:v', 'libx264',
      '-profile:v', 'baseline',
      '-level', h264Level,
      '-pix_fmt', 'yuv420p',
      '-colorspace', 'bt709',
      '-color_primaries', 'bt709',
      '-color_trc', 'bt709',
      '-color_range', 'tv',
      '-bf', '0',
      '-preset', 'fast',
      '-crf', '18',
      '-an'
    ];
    if (rep <= 1) encArgs.push('-movflags', '+faststart');
    encArgs.push(target1);

    const r1 = await run(bin, encArgs, { timeout: 60000 });
    if (r1.code !== 0 || !existsSync(target1)) {
      const tail = (r1.err || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-4).join(' | ');
      return { ok: false, error: 'FFmpeg MP4 encode failed' + (tail ? ': ' + tail.slice(0, 260) : '.') };
    }

    if (rep > 1) {
      const r2 = await run(bin, [
        '-hide_banner', '-y',
        '-stream_loop', String(rep - 1),
        '-i', cyclePath,
        '-c', 'copy',
        '-movflags', '+faststart',
        outPath
      ], { timeout: 30000 });
      if (r2.code !== 0 || !existsSync(outPath)) {
        const tail = (r2.err || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-4).join(' | ');
        return { ok: false, error: 'FFmpeg MP4 loop clone failed' + (tail ? ': ' + tail.slice(0, 260) : '.') };
      }
    }

    const outBuf = readFileSync(outPath);
    if (!outBuf.length) return { ok: false, error: 'FFmpeg produced empty MP4.' };
    return { ok: true, bytes: new Uint8Array(outBuf) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    try { rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
