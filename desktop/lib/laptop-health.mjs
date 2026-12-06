// Laptop check: is this laptop strong enough for a busy event? (Asus Vivobook S14 + Canon G570 client, 2026-12-06: the laptop
// slowed down during an event and she asked what specs the app needs and whether disk space matters.)
//
// Read once at start-up: processor, memory, free space on the drive that holds the photos, and whether the processor is an ARM
// one (Snapdragon). The Windows app is built for Intel / AMD only, so on a Snapdragon laptop Windows runs it through its translator,
// which is much slower. The result goes into camera.log and Setup > licence & diagnostics. Nothing is ever blocked.
import { cpus, totalmem, arch as osArch } from 'node:os';
import { statfsSync } from 'node:fs';

/** What the app asks for (also on the downloads page). */
export const RECOMMENDED = { memGb: 8, freeDiskGb: 10, cores: 4 };

const ARM_CPU = /snapdragon|qualcomm|oryon|microsoft sq\d|\barm(?:v\d|64)?\b|\bcortex\b/i;
const LOW_POWER_CPU = /celeron|pentium (?:silver|gold n|n\d)|\batom\b|athlon silver|\bintel\(r\) n\d{2,3}\b|\bn\d{4}\b|\bn\d{3}\b/i;

/**
 * Pure: turns what the laptop reports into a short list of warnings. level 'bad' = likely to slow the booth or stop it saving
 * photos; 'warn' = may slow it at a busy event.
 */
export function assessLaptop({ cpuModel = '', cores = 0, totalMemBytes = 0, freeDiskBytes = -1, appArch = '', procArch = '', platform = '' } = {}) {
  const GB = 1024 ** 3;
  const memGb = totalMemBytes > 0 ? Math.round((totalMemBytes / GB) * 10) / 10 : 0;
  const freeDiskGb = freeDiskBytes >= 0 ? Math.round((freeDiskBytes / GB) * 10) / 10 : -1;
  const model = String(cpuModel || '').replace(/\s+/g, ' ').trim();
  const armCpu = ARM_CPU.test(model) || /^arm/i.test(String(procArch || ''));
  // The app itself is x64 (or ia32): on an ARM processor Windows is translating it.
  const emulated = platform === 'win32' && armCpu && !/^arm/i.test(String(appArch || ''));
  const warnings = [];
  if (emulated) warnings.push({ level: 'bad', key: 'arm', text: 'This laptop has a Snapdragon (ARM) processor. The app is made for Intel and AMD laptops, so Windows has to translate it and it runs much slower here. For events, use a laptop with an Intel or AMD processor.' });
  if (memGb > 0 && memGb < 6) warnings.push({ level: 'bad', key: 'mem', text: 'This laptop has ' + Math.round(memGb) + ' GB of memory. The app needs 8 GB to stay smooth while it prints and shares photos.' });
  else if (memGb > 0 && memGb < 7.2) warnings.push({ level: 'warn', key: 'mem', text: 'This laptop has less than 8 GB of memory. Close other programs (browsers, video calls) during an event.' });
  if (freeDiskGb >= 0 && freeDiskGb < 3) warnings.push({ level: 'bad', key: 'disk', text: 'Only ' + freeDiskGb + ' GB free on the drive that keeps the photos. Windows and the app slow down badly when the drive is nearly full, and photos may not save. Free up at least 10 GB.' });
  else if (freeDiskGb >= 0 && freeDiskGb < RECOMMENDED.freeDiskGb) warnings.push({ level: 'warn', key: 'disk', text: 'Only ' + freeDiskGb + ' GB free on the drive that keeps the photos. Free up space (at least 10 GB) before a big event.' });
  if (cores > 0 && cores < RECOMMENDED.cores) warnings.push({ level: 'warn', key: 'cores', text: 'This laptop’s processor has only ' + cores + ' threads. The live camera, printing and sharing may lag at the same time.' });
  if (!emulated && LOW_POWER_CPU.test(model)) warnings.push({ level: 'warn', key: 'cpu', text: 'This laptop has a low-power processor (' + model + '). Expect slower previews and prints at busy events.' });
  return { cpuModel: model, cores, memGb, freeDiskGb, armCpu, emulated, warnings, recommended: RECOMMENDED };
}

/** Reads this laptop. `dataPath` is the folder the photos are saved under (its drive is the one that matters). */
export function readLaptopHealth(dataPath = '') {
  let list = [];
  try { list = cpus() || []; } catch { list = []; }
  let freeDiskBytes = -1;
  try { if (dataPath) { const st = statfsSync(dataPath); freeDiskBytes = Number(st.bavail) * Number(st.bsize); } } catch { freeDiskBytes = -1; }
  let mem = 0;
  try { mem = totalmem(); } catch { mem = 0; }
  return assessLaptop({
    cpuModel: (list[0] && list[0].model) || '',
    cores: list.length,
    totalMemBytes: mem,
    freeDiskBytes,
    appArch: process.arch,
    procArch: process.env.PROCESSOR_ARCHITEW6432 || process.env.PROCESSOR_ARCHITECTURE || osArch(),
    platform: process.platform
  });
}

/** One camera.log line. */
export function describeLaptopHealth(h) {
  if (!h) return '';
  const base = '[laptop] ' + (h.cpuModel || 'processor unknown') + ', ' + h.cores + ' threads, ' + h.memGb + ' GB memory, '
    + (h.freeDiskGb >= 0 ? h.freeDiskGb + ' GB free' : 'free space unknown') + (h.emulated ? ', ARM processor running the Intel/AMD app translated' : '');
  return base + (h.warnings.length ? ' | ' + h.warnings.map((w) => w.level + ': ' + w.key).join(', ') : ' | ok');
}
