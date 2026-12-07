import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { saveJson, say } from './util.mjs';

// Performance profile of an Android app on the emulator or a phone, over a short window the user
// starts. Read-only: only dumpsys, cat /proc, getprop, pidof, pm list and wm size run on the device;
// nothing is tapped, typed, reset, started or stopped there. One adb call per second keeps it light
// on a weak PC. Each profile is saved as JSON in the project's .atolye/perf/ so an agent can read it;
// nothing reaches a chat unless the user adds the summary. No AI calls.
//
// Frame times come from SurfaceFlinger's per-layer present timestamps (Unity draws into a
// SurfaceView, which `dumpsys gfxinfo` does not see); `gfxinfo` histograms are read at the start
// and end and differenced (no `reset`), which covers UI-thread apps such as Expo.
// The sample checks and the before/after rule are adapted from Genex Desktop (MIT,
// src/substrate/preview-profiler.ts and src/harness-seed/loop/performance.ts).

export const SCHEMA_VERSION = 1;
/** Frame intervals a window must count before its fps is believed (Genex: minIntervals). */
export const MIN_FRAMES = 30;
const MIN_SECONDS = 5, MAX_SECONDS = 60;
const TICK_MS = 1000;
const KEEP_FILES = 100;
const LONG_FRAME_MS = 50;
const FROZEN_FRAME_MS = 700;
const SERIES_POINTS = 240;
const PENDING = 9223372036854775807n;
const PACKAGE = /^[a-zA-Z][\w]*(?:\.[\w]+)+$/;
const SERIAL = /^[\w.:-]+$/;
const HOST_PROCESSES = /^(?:unity|blender|qemu-system.*|emulator.*|studio64|tevhid-atolyesi)$/i;
const fail = (english, turkish, status = 400) => Object.assign(new Error(say(english, turkish)), { status });
const round = (value, digits = 1) => value == null || !Number.isFinite(value) ? null : Math.round(value * 10 ** digits) / 10 ** digits;
const mb = kb => kb == null ? null : round(kb / 1024, 1);

// ── Parsers (pure; tested with captured outputs) ──

/** Splits the output of one combined shell command at its `@@name@@` marker lines. */
export function sections(text) {
  const result = {};
  let current = null;
  for (const line of String(text).replace(/\r/g, '').split('\n')) {
    const marker = /^@@(\w+)@@$/.exec(line.trim());
    if (marker) { current = marker[1]; result[current] = []; continue; }
    if (current) result[current].push(line);
  }
  return Object.fromEntries(Object.entries(result).map(([key, lines]) => [key, lines.join('\n').trim()]));
}

/** `dumpsys SurfaceFlinger --latency <layer>`: refresh period, then desired/actual present and ready times (ns). */
export function parseLatency(text) {
  const lines = String(text).replace(/\r/g, '').split('\n').map(line => line.trim()).filter(Boolean);
  const refreshNs = /^\d+$/.test(lines[0] || '') ? Number(lines[0]) : null;
  const timestamps = [];
  for (const line of lines.slice(1)) {
    const parts = line.split(/\s+/);
    if (parts.length < 3 || !parts.every(part => /^\d+$/.test(part))) continue;
    const actual = BigInt(parts[1]);
    if (actual === 0n || actual >= PENDING) continue;
    timestamps.push(actual);
  }
  timestamps.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { refreshNs: refreshNs && refreshNs > 0 ? refreshNs : null, timestamps: [...new Set(timestamps)] };
}

/**
 * Joins the overlapping 127-frame windows SurfaceFlinger keeps. A poll that returns a full window
 * which starts after the last known frame missed some frames; that one interval is not counted.
 */
export class FrameCollector {
  constructor() { this.last = null; this.intervals = []; this.times = []; this.gaps = 0; this.start = null; }
  add(timestamps, capacity = 127) {
    const fresh = this.last === null ? timestamps : timestamps.filter(value => value > this.last);
    if (!fresh.length) return 0;
    if (this.start === null) this.start = fresh[0];
    const gap = this.last !== null && timestamps.length >= capacity - 2 && timestamps[0] > this.last;
    let previous = gap ? null : this.last;
    if (gap) this.gaps++;
    for (const value of fresh) {
      if (previous !== null) {
        this.intervals.push(Number(value - previous) / 1e6);
        this.times.push(Number(value - this.start) / 1e9);
      }
      previous = value;
    }
    this.last = fresh[fresh.length - 1];
    return fresh.length;
  }
}

/** Layers of this package from `dumpsys SurfaceFlinger --list`, the most likely game surface first. */
export function layerCandidates(text, pkg) {
  const names = [...new Set(String(text).replace(/\r/g, '').split('\n').map(line => line.trim()).filter(line => line.includes(pkg) && !/^Background for /i.test(line) && !line.includes("'")))];
  const score = name => (name.startsWith('SurfaceView[') || name.startsWith('SurfaceView -') ? 4 : 0) + (/\(BLAST\)/.test(name) ? 2 : 0) + (name.includes(`${pkg}/`) ? 1 : 0);
  return names.sort((a, b) => score(b) - score(a));
}

/** `dumpsys gfxinfo <pkg>`: HWUI totals and the frame-time histogram since the process started. */
export function parseGfxinfo(text) {
  const source = String(text).replace(/\r/g, '');
  const number = pattern => { const match = pattern.exec(source); return match ? Number(match[1]) : null; };
  const histogram = {};
  const line = /^HISTOGRAM:(.*)$/m.exec(source)?.[1] || '';
  for (const match of line.matchAll(/(\d+)ms=(\d+)/g)) histogram[match[1]] = Number(match[2]);
  const total = number(/Total frames rendered:\s*(\d+)/);
  if (total === null) return null;
  return {
    pid: number(/Graphics info for pid (\d+)/),
    totalFrames: total,
    jankyFrames: number(/^Janky frames:\s*(\d+)/m),
    p50: number(/^50th percentile:\s*(\d+)ms/m), p90: number(/^90th percentile:\s*(\d+)ms/m), p95: number(/^95th percentile:\s*(\d+)ms/m), p99: number(/^99th percentile:\s*(\d+)ms/m),
    missedVsync: number(/Number Missed Vsync:\s*(\d+)/), slowUiThread: number(/Number Slow UI thread:\s*(\d+)/), deadlineMissed: number(/Number Frame deadline missed:\s*(\d+)/),
    histogram,
  };
}

const percentileOfHistogram = (histogram, total, fraction) => {
  let seen = 0;
  const buckets = Object.keys(histogram).map(Number).sort((a, b) => a - b);
  for (const bucket of buckets) { seen += histogram[bucket]; if (seen >= total * fraction) return bucket; }
  return buckets.at(-1) ?? null;
};

/** The frames rendered between two gfxinfo reads, from the difference of their histograms (no reset). */
export function gfxinfoWindow(before, after) {
  if (!after) return null;
  const restarted = !before || after.totalFrames < before.totalFrames || (before.pid && after.pid && before.pid !== after.pid);
  const histogram = {};
  for (const [bucket, count] of Object.entries(after.histogram)) histogram[bucket] = Math.max(0, count - (restarted ? 0 : before.histogram[bucket] || 0));
  const frames = Object.values(histogram).reduce((sum, count) => sum + count, 0);
  const janky = after.jankyFrames === null ? null : after.jankyFrames - (restarted ? 0 : before.jankyFrames || 0);
  const delta = key => after[key] === null ? null : after[key] - (restarted ? 0 : before[key] || 0);
  return {
    frames,
    jankyPct: frames && janky !== null ? round(janky / frames * 100) : null,
    p50: frames ? percentileOfHistogram(histogram, frames, 0.5) : null,
    p90: frames ? percentileOfHistogram(histogram, frames, 0.9) : null,
    p95: frames ? percentileOfHistogram(histogram, frames, 0.95) : null,
    p99: frames ? percentileOfHistogram(histogram, frames, 0.99) : null,
    missedVsync: delta('missedVsync'), slowUiThread: delta('slowUiThread'), deadlineMissed: delta('deadlineMissed'),
    sinceProcessStart: !!restarted,
  };
}

/** utime + stime (clock ticks) from `/proc/<pid>/stat`; the name in brackets may contain spaces. */
export function parseProcStat(text) {
  const source = String(text);
  const close = source.lastIndexOf(')');
  if (close < 0) return null;
  const fields = source.slice(close + 1).trim().split(/\s+/);
  const utime = Number(fields[11]), stime = Number(fields[12]);
  return Number.isFinite(utime) && Number.isFinite(stime) ? utime + stime : null;
}

/** The `cpu` lines of `/proc/stat`: total and idle ticks of all cores, and the core count. */
export function parseCpuTotals(text) {
  let total = null, idle = null, cores = 0;
  for (const line of String(text).replace(/\r/g, '').split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] === 'cpu') { const values = parts.slice(1).map(Number).filter(Number.isFinite); total = values.reduce((sum, value) => sum + value, 0); idle = (values[3] || 0) + (values[4] || 0); }
    else if (/^cpu\d+$/.test(parts[0])) cores++;
  }
  return total === null ? null : { total, idle, cores: Math.max(1, cores) };
}

export const parseRss = text => { const match = /VmRSS:\s*(\d+)\s*kB/.exec(String(text)); return match ? Number(match[1]) : null; };

/** `dumpsys meminfo <pkg>`: PSS total and the App Summary rows (kB). */
export function parseMeminfo(text) {
  const source = String(text).replace(/\r/g, '');
  const row = name => { const match = new RegExp(`^\\s*${name}:\\s+(\\d+)`, 'm').exec(source); return match ? Number(match[1]) : null; };
  const pss = Number(/TOTAL PSS:\s*(\d+)/.exec(source)?.[1] || /^\s*TOTAL:\s+(\d+)/m.exec(source)?.[1] || /^\s*TOTAL\s+(\d+)/m.exec(source)?.[1] || NaN);
  if (!Number.isFinite(pss)) return null;
  return { pssKb: pss, rssKb: Number(/TOTAL RSS:\s*(\d+)/.exec(source)?.[1]) || null, javaHeapKb: row('Java Heap'), nativeHeapKb: row('Native Heap'), graphicsKb: row('Graphics'), codeKb: row('Code') };
}

/** `dumpsys thermalservice`: throttling status and the hottest CPU/GPU sensor, plus the battery. */
export function parseThermal(text) {
  const source = String(text).replace(/\r/g, '');
  const status = /Thermal Status:\s*(\d+)/.exec(source);
  const current = source.split(/Current temperatures from HAL:/)[1] ?? source;
  const readings = [...current.matchAll(/Temperature\{mValue=([-\d.]+), mType=(-?\d+), mName=([^,]+),/g)].map(match => ({ value: Number(match[1]), type: Number(match[2]), name: match[3].trim() })).filter(item => Number.isFinite(item.value) && item.value > -100);
  const hottest = readings.filter(item => item.type === 0 || item.type === 1 || item.type === 3).sort((a, b) => b.value - a.value)[0];
  const battery = readings.find(item => item.type === 2);
  if (!status && !readings.length) return null;
  return { status: status ? Number(status[1]) : null, maxC: hottest ? round(hottest.value) : null, sensor: hottest?.name || null, batteryC: battery ? round(battery.value) : null };
}

/** `Get-Process` lines `name|pid|cpuSeconds|workingSetBytes`. */
export function parseHostProcesses(text) {
  return String(text).replace(/\r/g, '').split('\n').map(line => line.trim().split('|')).filter(parts => parts.length === 4 && /^\d+$/.test(parts[1]))
    .map(([name, pid, cpu, memory]) => ({ name, pid: Number(pid), cpuSeconds: Number(cpu) || 0, memoryBytes: Number(memory) || 0 }));
}

/** The Android package a project builds: Unity player settings, Expo config or Gradle. */
export async function projectPackage(folder) {
  const read = file => readFile(path.join(folder, file), 'utf8').catch(() => '');
  const unity = /applicationIdentifier:\s*\n(?:\s+\w+:.*\n)*?\s+Android:\s*([\w.]+)/.exec((await read('ProjectSettings/ProjectSettings.asset')).replace(/\r/g, ''))?.[1];
  if (unity) return unity;
  try { const app = JSON.parse(await read('app.json')); if (app?.expo?.android?.package) return app.expo.android.package; } catch { /* not JSON */ }
  const config = /android\s*:\s*\{[^}]*?package\s*:\s*['"]([\w.]+)['"]/s.exec(await read('app.config.js') || await read('app.config.ts'))?.[1];
  if (config) return config;
  return /applicationId\s*[=(]?\s*['"]([\w.]+)['"]/.exec(await read('android/app/build.gradle'))?.[1] || null;
}

// ── Statistics ──

const percentile = (sorted, fraction) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))] : null;

/** Frame-time statistics of one window; fps is reported only from at least MIN_FRAMES intervals. */
export function frameStats(intervals, times = [], refreshMs = null) {
  const good = intervals.filter(value => Number.isFinite(value) && value > 0);
  if (good.length < MIN_FRAMES) return { count: good.length, measured: false, reason: say(`only ${good.length} new frames (at least ${MIN_FRAMES} are needed); the app may be paused or the screen still`, `yalnızca ${good.length} yeni kare (en az ${MIN_FRAMES} gerekir); uygulama duraklamış ya da ekran hareketsiz olabilir`) };
  const sorted = [...good].sort((a, b) => a - b);
  const elapsed = good.reduce((sum, value) => sum + value, 0);
  const p50 = percentile(sorted, 0.5);
  // A frame that took half again as long as the usual one (or missed a refresh) is felt as a stutter.
  const jankThresholdMs = Math.max(p50 * 1.5, (refreshMs || 0) * 1.5);
  const worst = good.map((ms, index) => ({ ms: round(ms), atSeconds: round(times[index] ?? null) })).sort((a, b) => b.ms - a.ms).slice(0, 5);
  return {
    count: good.length, measured: true,
    avgFps: round(good.length / (elapsed / 1000)), avgMs: round(elapsed / good.length, 2),
    p50Ms: round(p50, 2), p95Ms: round(percentile(sorted, 0.95), 2), p99Ms: round(percentile(sorted, 0.99), 2), maxMs: round(sorted.at(-1), 2),
    jankThresholdMs: round(jankThresholdMs), jankyPct: round(good.filter(value => value > jankThresholdMs).length / good.length * 100),
    longFrames: good.filter(value => value > LONG_FRAME_MS).length, frozenFrames: good.filter(value => value > FROZEN_FRAME_MS).length,
    worst,
  };
}

/** Keeps the shape of a long series in at most `points` values; each keeps its bucket's maximum so spikes survive. */
export function downsample(values, points = SERIES_POINTS) {
  if (values.length <= points) return values.map(value => round(value));
  const size = values.length / points;
  return Array.from({ length: points }, (_, index) => round(Math.max(...values.slice(Math.floor(index * size), Math.max(Math.floor(index * size) + 1, Math.floor((index + 1) * size))))));
}

const LEVELS = ['green', 'amber', 'red'];
const worse = (...levels) => levels.filter(level => LEVELS.includes(level)).reduce((a, b) => LEVELS.indexOf(b) > LEVELS.indexOf(a) ? b : a, 'green');

/** Green/amber/red against the 60 and 30 fps targets and the memory budget. */
export function verdict(profile, memoryBudgetMb) {
  const frames = profile.frames;
  let fps = 'unknown', fpsTarget = null;
  if (frames?.measured && frames.fromHistogram) {
    // A UI-thread app draws only when something changes, so its render times are judged, not its frame count.
    fps = frames.p95Ms <= 17 ? 'green' : frames.p95Ms <= 34 ? 'amber' : 'red';
    fpsTarget = frames.p95Ms <= 17 ? 60 : frames.p95Ms <= 34 ? 30 : null;
  } else if (frames?.measured) {
    fps = frames.avgFps >= 55 ? 'green' : frames.avgFps >= 28 ? 'amber' : 'red';
    fpsTarget = frames.avgFps >= 55 ? 60 : frames.avgFps >= 28 ? 30 : null;
    // Many stutters spoil a good average.
    if (frames.jankyPct > 10) fps = LEVELS[Math.min(2, LEVELS.indexOf(fps) + 1)];
  }
  const peak = profile.memory?.pssPeakMb ?? profile.memory?.rssPeakMb ?? null;
  const memory = peak === null || !memoryBudgetMb ? 'unknown' : peak <= memoryBudgetMb * 0.8 ? 'green' : peak <= memoryBudgetMb ? 'amber' : 'red';
  const thermal = profile.thermal?.status == null ? 'unknown' : profile.thermal.status >= 3 ? 'red' : profile.thermal.status >= 2 ? 'amber' : 'green';
  const known = [fps, memory, thermal].filter(level => level !== 'unknown');
  return { overall: known.length ? worse(...known) : 'unknown', fps, fpsTarget, memory, thermal };
}

/**
 * Before/after against the previous profile of the same app (Genex's rule: a change inside a tenth
 * of the earlier value, at least 1 fps or 1 ms, is noise). Another device or screen is not comparable.
 */
export function compareProfiles(previous, current) {
  if (!previous) return null;
  const reasons = [];
  if (previous.app?.package !== current.app?.package) reasons.push(say('another app', 'başka uygulama'));
  if (previous.device?.model !== current.device?.model) reasons.push(say('another device', 'başka cihaz'));
  if (previous.device?.resolution !== current.device?.resolution) reasons.push(say('another screen size', 'başka ekran boyutu'));
  if (previous.source !== current.source) reasons.push(say('another frame source', 'başka kare kaynağı'));
  const delta = (a, b, digits = 1) => a == null || b == null ? null : round(b - a, digits);
  const fpsBefore = previous.frames?.avgFps, fpsAfter = current.frames?.avgFps;
  const memoryBefore = previous.memory?.pssPeakMb ?? previous.memory?.rssPeakMb, memoryAfter = current.memory?.pssPeakMb ?? current.memory?.rssPeakMb;
  const deltas = {
    avgFps: delta(fpsBefore, fpsAfter), p95Ms: delta(previous.frames?.p95Ms, current.frames?.p95Ms), jankyPct: delta(previous.frames?.jankyPct, current.frames?.jankyPct),
    memoryPeakMb: delta(memoryBefore, memoryAfter), cpuAvgPct: delta(previous.cpu?.avgPct, current.cpu?.avgPct),
  };
  const significant = {
    avgFps: deltas.avgFps !== null && Math.abs(deltas.avgFps) >= Math.max(1, 0.1 * fpsBefore),
    p95Ms: deltas.p95Ms !== null && Math.abs(deltas.p95Ms) >= Math.max(1, 0.1 * previous.frames.p95Ms),
    memoryPeakMb: deltas.memoryPeakMb !== null && Math.abs(deltas.memoryPeakMb) >= Math.max(5, 0.05 * memoryBefore),
  };
  return { file: previous.file || null, id: previous.id, createdAt: previous.createdAt, comparable: !reasons.length, reason: reasons.join(', ') || null, deltas, significant, appVersionChanged: previous.app?.versionName !== current.app?.versionName || previous.app?.versionCode !== current.app?.versionCode };
}

const signed = (value, unit = '') => value == null ? '—' : `${value > 0 ? '+' : ''}${String(value).replace('.', ',')}${unit}`;
const decimal = value => value == null ? '—' : String(value).replace('.', ',');
const LEVEL_WORDS = { green: ['green', 'yeşil'], amber: ['amber', 'sarı'], red: ['red', 'kırmızı'], unknown: ['unknown', 'bilinmiyor'] };

/** A short summary for a chat, ending with the JSON path the agent can read. */
export function summaryText(profile) {
  const { frames, memory, cpu, device, app, verdict: level, comparison } = profile;
  const where = `${app.package}, ${device.model}${device.emulator ? say(' emulator', ' emülatör') : ''}, ${profile.window.seconds} ${say('s', 'sn')}`;
  const parts = [frames?.measured
    ? say(`avg ${frames.avgFps} fps, p95 ${frames.p95Ms} ms, janky ${frames.jankyPct}%`, `ort. ${decimal(frames.avgFps)} fps, p95 ${decimal(frames.p95Ms)} ms, takılan kare %${decimal(frames.jankyPct)}`)
    : say(`fps not measured (${frames?.reason || 'no frames'})`, `fps ölçülemedi (${frames?.reason || 'kare yok'})`)];
  const peak = memory?.pssPeakMb ?? memory?.rssPeakMb;
  if (peak != null) parts.push(say(`memory peak ${peak} MB (budget ${profile.budget.memoryMb})`, `bellek tepe ${decimal(peak)} MB (bütçe ${profile.budget.memoryMb})`));
  if (cpu?.avgPct != null) parts.push(say(`CPU ${cpu.avgPct}%`, `CPU %${decimal(cpu.avgPct)}`));
  const target = level.fpsTarget ? say(` (${level.fpsTarget} fps target)`, ` (${level.fpsTarget} fps hedefinde)`) : '';
  const lines = [say(`Performance profile (${where}): ${parts.join(', ')}. Verdict: ${LEVEL_WORDS[level.overall][0]}${target}.`, `Performans profili (${where}): ${parts.join(', ')}. Karar: ${LEVEL_WORDS[level.overall][1]}${target}.`)];
  if (comparison) {
    const changes = say(`fps ${signed(comparison.deltas.avgFps)}, memory ${signed(comparison.deltas.memoryPeakMb, ' MB')}`, `fps ${signed(comparison.deltas.avgFps)}, bellek ${signed(comparison.deltas.memoryPeakMb, ' MB')}`);
    const noise = !Object.values(comparison.significant).some(Boolean) ? say(' (within noise)', ' (anlamlı fark yok)') : '';
    lines.push(comparison.comparable ? say(`Against the previous profile: ${changes}${noise}.`, `Önceki ölçüme göre: ${changes}${noise}.`) : say(`Previous profile not comparable (${comparison.reason}): ${changes}.`, `Önceki ölçümle karşılaştırılamaz (${comparison.reason}): ${changes}.`));
  }
  if (profile.file) lines.push(say(`Details (JSON): ${profile.file}`, `Ayrıntı (JSON): ${profile.file}`));
  return lines.join('\n');
}

// ── Runner ──

function runFile(file, args, timeout = 15000) {
  return new Promise((resolve, reject) => execFile(file, args, { encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => error ? reject(error) : resolve(stdout)));
}

/** Unity, Blender and emulator processes on this PC with one PowerShell call, plus the machine's CPU and memory. */
export async function hostSample(platform = process.platform) {
  const cpus = os.cpus();
  const machine = { at: Date.now(), cpu: cpus.reduce((sum, cpu) => ({ idle: sum.idle + cpu.times.idle, total: sum.total + Object.values(cpu.times).reduce((a, b) => a + b, 0) }), { idle: 0, total: 0 }), cores: cpus.length, memoryUsedPct: round((1 - os.freemem() / os.totalmem()) * 100), memoryTotalMb: Math.round(os.totalmem() / 1048576) };
  if (platform !== 'win32') return { ...machine, processes: [] };
  const script = "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^(Unity|Blender|qemu-system.*|emulator.*|studio64|tevhid-atolyesi)$' } | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessName, $_.Id, ([double]$_.CPU).ToString([Globalization.CultureInfo]::InvariantCulture), $_.WorkingSet64 }";
  const output = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 15000).catch(() => '');
  return { ...machine, processes: parseHostProcesses(output).filter(item => HOST_PROCESSES.test(item.name)) };
}

/** Host load over the window: machine CPU %, memory and each tool's CPU % (of the whole machine) and memory. */
export function hostWindow(first, last) {
  if (!first || !last) return null;
  const seconds = Math.max(0.001, (last.at - first.at) / 1000);
  const busy = 1 - (last.cpu.idle - first.cpu.idle) / Math.max(1, last.cpu.total - first.cpu.total);
  const processes = last.processes.map(item => {
    const before = first.processes.find(other => other.pid === item.pid);
    return { name: item.name, pid: item.pid, cpuPct: before ? round(Math.max(0, item.cpuSeconds - before.cpuSeconds) / seconds / last.cores * 100) : null, memoryMb: round(item.memoryBytes / 1048576, 0) };
  }).sort((a, b) => (b.cpuPct ?? -1) - (a.cpuPct ?? -1));
  return { cpuPct: round(Math.max(0, busy) * 100), cores: last.cores, memoryUsedPct: last.memoryUsedPct, memoryTotalMb: last.memoryTotalMb, processes };
}

const shellQuote = value => `'${String(value).replace(/'/g, "'\\''")}'`;

export class Perf extends EventEmitter {
  /**
   * device: { devices(), adb(serial, args, options), foreground(serial) } (screens.mjs).
   * projects: { included() }. Profiles of a project's package go to its .atolye/perf/, others to the inbox.
   */
  constructor({ device, projects, repo, host = hostSample, tickMs = TICK_MS, now = Date.now }) {
    super();
    Object.assign(this, { device, projects, repo, host, tickMs, now });
    this.current = null;
  }

  shell(serial, command, timeout = 15000) { return this.device.adb(serial, ['shell', command], { timeout }); }

  async packageFolders() {
    const list = [];
    for (const entity of await this.projects?.included().catch(() => []) || []) {
      const pkg = await projectPackage(entity.project.path).catch(() => null);
      if (pkg) list.push({ package: pkg, projectId: entity.id, title: entity.title, folder: path.join(entity.project.path, '.atolye', 'perf') });
    }
    return list;
  }
  async folderFor(pkg) {
    const match = (await this.packageFolders()).find(item => item.package === pkg);
    return match ? { folder: match.folder, project: { id: match.projectId, title: match.title } } : { folder: path.join(this.repo, 'inbox', 'perf'), project: null };
  }

  /** What the panel offers: ready devices, the app in front, the projects' packages and installed apps. */
  async targets(serial) {
    const devices = (await this.device.devices()).filter(item => item.state === 'device').map(({ serial: id, model, emulator }) => ({ serial: id, model, emulator }));
    const chosen = devices.find(item => item.serial === serial) || devices.find(item => item.emulator) || devices[0];
    const projects = await this.packageFolders();
    if (!chosen) return { devices, serial: null, foreground: null, packages: [], projects: projects.map(({ package: pkg, title }) => ({ package: pkg, title })), running: this.status() };
    const [front, installed] = await Promise.all([
      this.device.foreground(chosen.serial).catch(() => null),
      this.shell(chosen.serial, 'pm list packages -3', 10000).then(text => text.replace(/\r/g, '').split('\n').map(line => line.trim().replace(/^package:/, '')).filter(name => PACKAGE.test(name)).sort(), () => []),
    ]);
    const foreground = front && !/launcher|\.home$|systemui|^android$|nexuslauncher/i.test(front) ? front : null;
    return { devices, serial: chosen.serial, foreground, packages: installed, projects: projects.map(({ package: pkg, title }) => ({ package: pkg, title, installed: installed.includes(pkg) })), running: this.status() };
  }

  status() { return this.current ? { id: this.current.id, serial: this.current.serial, package: this.current.package, seconds: this.current.seconds, startedAt: this.current.startedAt } : null; }

  /** Saved profiles of an app, newest first (summaries only). */
  async list(pkg, limit = 10) {
    if (!PACKAGE.test(pkg || '')) throw fail('Unknown app.', 'Bilinmeyen uygulama.');
    const { folder } = await this.folderFor(pkg);
    const names = (await readdir(folder).catch(() => [])).filter(name => name.endsWith('.json')).sort().reverse();
    const result = [];
    for (const name of names) {
      if (result.length >= limit) break;
      const profile = await readFile(path.join(folder, name), 'utf8').then(JSON.parse, () => null);
      if (profile?.app?.package === pkg && profile.schemaVersion === SCHEMA_VERSION) result.push({ ...profile, file: path.join(folder, name) });
    }
    return result;
  }

  async previous(pkg) { return (await this.list(pkg, 1))[0] || null; }

  update(value) { this.emit('update', value); }

  /** Starts a profile; the result arrives as `update` events (state: sampling → done | failed | cancelled). */
  async start({ serial, package: pkg, seconds = 15, memoryBudgetMb = 512, host = true, streaming = false } = {}) {
    if (this.current) throw fail('A profile is already running.', 'Zaten bir ölçüm sürüyor.', 409);
    if (!SERIAL.test(serial || '')) throw fail('Choose a device.', 'Bir cihaz seçin.');
    if (!PACKAGE.test(pkg || '')) throw fail('Enter the app package, for example com.tevhid.cocuk.', 'Uygulama paket adını girin, örneğin com.tevhid.cocuk.');
    seconds = Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(Number(seconds) || 15)));
    memoryBudgetMb = Math.min(16384, Math.max(32, Math.round(Number(memoryBudgetMb) || 512)));
    const device = (await this.device.devices()).find(item => item.serial === serial && item.state === 'device');
    if (!device) throw fail('The device is not connected or not ready.', 'Cihaz bağlı değil ya da hazır değil.');
    const run = { id: randomUUID().slice(0, 8), serial, package: pkg, seconds, startedAt: new Date().toISOString(), cancelled: false };
    this.current = run;
    this.update({ id: run.id, state: 'starting', serial, package: pkg, seconds, elapsed: 0 });
    // The slot is free before the final update goes out, so the panel can start the next one at once.
    void this.measure(run, device, { memoryBudgetMb, host, streaming }).then(profile => ({ state: 'done', profile }), error => ({ state: run.cancelled ? 'cancelled' : 'failed', error: run.cancelled ? null : error.message })).then(result => {
      if (this.current === run) this.current = null;
      this.update({ id: run.id, serial, package: pkg, ...result });
      if (result.profile) this.emit('finished', result.profile);
    });
    return { id: run.id, seconds };
  }

  cancel(id) {
    if (!this.current || (id && this.current.id !== id)) throw fail('No profile is running.', 'Süren bir ölçüm yok.', 409);
    this.current.cancelled = true;
    return { cancelling: true };
  }

  async measure(run, device, { memoryBudgetMb, host, streaming }) {
    const { serial, package: pkg } = run;
    const commands = new Set();
    // adb returns the exit code of the last command; a missing optional file must not fail the call.
    const shell = (command, timeout) => {
      for (const part of command.split(/;\s*/)) if (part && !part.startsWith('echo @@')) commands.add(part.replace(/'[^']*'/g, "'…'").replace(/\/proc\/\d+\//g, '/proc/<pid>/'));
      return this.shell(serial, `${command}; true`, timeout);
    };
    const stop = () => { if (run.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true }); };
    const gpuPaths = '/sys/class/kgsl/kgsl-3d0/gpu_busy_percentage /sys/kernel/gpu/gpu_busy';
    const info = sections(await shell([
      'echo @@model@@; getprop ro.product.model', 'echo @@release@@; getprop ro.build.version.release', 'echo @@sdk@@; getprop ro.build.version.sdk',
      `echo @@pid@@; pidof ${pkg}`, 'echo @@size@@; wm size', `echo @@layers@@; dumpsys SurfaceFlinger --list | grep -F ${shellQuote(pkg)}`,
      `echo @@version@@; dumpsys package ${pkg} | grep -m 2 -E 'versionCode=|versionName='`, `echo @@gpu@@; cat ${gpuPaths} 2>/dev/null`,
    ].join('; '), 20000));
    const pid = Number((info.pid || '').split(/\s+/)[0]);
    if (!pid) throw fail(`${pkg} is not running on this device. Open the app first; the Workshop does not start it.`, `${pkg} bu cihazda çalışmıyor. Önce uygulamayı açın; Stüdyo onu kendisi başlatmaz.`);
    const size = /Override size:\s*(\d+x\d+)/.exec(info.size || '')?.[1] || /Physical size:\s*(\d+x\d+)/.exec(info.size || '')?.[1] || null;
    const gpuReadable = /^\s*\d+/.test(info.gpu || '');
    stop();

    // The layer that receives the app's frames: try the likeliest few once and keep the busiest.
    const candidates = layerCandidates(info.layers || '', pkg).slice(0, 3);
    let layer = null, refreshNs = null;
    const collector = new FrameCollector();
    if (candidates.length) {
      const probe = sections(await shell(candidates.map((name, index) => `echo @@l${index}@@; dumpsys SurfaceFlinger --latency ${shellQuote(name)}`).join('; ')));
      let best = -1, bestStamps = [];
      candidates.forEach((name, index) => {
        const parsed = parseLatency(probe[`l${index}`] || '');
        refreshNs ??= parsed.refreshNs;
        if (parsed.timestamps.length > best) { best = parsed.timestamps.length; layer = name; bestStamps = parsed.timestamps; refreshNs = parsed.refreshNs || refreshNs; }
      });
      // Frames from before the window only set the starting point.
      if (bestStamps.length) collector.last = bestStamps.at(-1);
    }

    const snapshot = async () => sections(await shell(`echo @@gfx@@; dumpsys gfxinfo ${pkg}; echo @@mem@@; dumpsys meminfo ${pkg}; echo @@thermal@@; dumpsys thermalservice 2>/dev/null | head -n 300`, 30000));
    const hostFirst = host ? this.host().catch(() => null) : null;
    const first = await snapshot();
    stop();
    const gfxBefore = parseGfxinfo(first.gfx || '');
    const memories = [parseMeminfo(first.mem || '')].filter(Boolean);
    const thermalStart = parseThermal(first.thermal || '');

    const cpuSeries = [], rssSeries = [], gpuSeries = [];
    let previousCpu = null, cores = null, middleDone = false, ended = null;
    const tick = [
      layer ? `echo @@lat@@; dumpsys SurfaceFlinger --latency ${shellQuote(layer)}` : null,
      `echo @@pstat@@; cat /proc/${pid}/stat 2>/dev/null`, 'echo @@stat@@; grep ^cpu /proc/stat', `echo @@status@@; grep VmRSS /proc/${pid}/status 2>/dev/null`,
      gpuReadable ? `echo @@gpu@@; cat ${gpuPaths} 2>/dev/null` : null,
    ].filter(Boolean).join('; ');
    const started = this.now();
    for (;;) {
      stop();
      const at = this.now();
      const parts = sections(await shell(tick, 10000));
      if (layer) collector.add(parseLatency(parts.lat || '').timestamps);
      const processTicks = parseProcStat(parts.pstat || ''), totals = parseCpuTotals(parts.stat || '');
      if (processTicks === null) { ended = say('The app closed during the profile.', 'Uygulama ölçüm sırasında kapandı.'); break; }
      if (totals) {
        cores = totals.cores;
        if (previousCpu) cpuSeries.push(round(Math.max(0, processTicks - previousCpu.process) / Math.max(1, totals.total - previousCpu.total) * totals.cores * 100));
        previousCpu = { process: processTicks, total: totals.total };
      }
      const rss = parseRss(parts.status || '');
      if (rss !== null) rssSeries.push(rss);
      const gpu = Number(/\d+/.exec(parts.gpu || '')?.[0]);
      if (gpuReadable && Number.isFinite(gpu)) gpuSeries.push(gpu);
      const elapsed = (this.now() - started) / 1000;
      const recent = collector.intervals.slice(-60);
      this.update({ id: run.id, state: 'sampling', serial, package: pkg, seconds: run.seconds, elapsed: round(Math.min(elapsed, run.seconds)), frames: collector.intervals.length, fps: recent.length >= 5 ? round(recent.length / (recent.reduce((a, b) => a + b, 0) / 1000)) : null });
      if (elapsed >= run.seconds) break;
      if (!middleDone && elapsed >= run.seconds / 2) { middleDone = true; const middle = parseMeminfo(await shell(`dumpsys meminfo ${pkg}`, 20000).catch(() => '')); if (middle) memories.push(middle); continue; }
      await new Promise(resolve => setTimeout(resolve, Math.max(0, this.tickMs - (this.now() - at))));
    }
    stop();
    const windowMs = this.now() - started;
    const [last, hostLast] = await Promise.all([ended ? Promise.resolve({}) : snapshot(), host ? this.host().catch(() => null) : null]);
    const gfxAfter = parseGfxinfo(last.gfx || '');
    const endMemory = parseMeminfo(last.mem || '');
    if (endMemory) memories.push(endMemory);
    const thermalEnd = parseThermal(last.thermal || '');

    const refreshMs = refreshNs ? refreshNs / 1e6 : null;
    const surface = frameStats(collector.intervals, collector.times, refreshMs);
    const ui = gfxinfoWindow(gfxBefore, gfxAfter);
    // SurfaceFlinger sees what reaches the screen (Unity's SurfaceView included); HWUI only the UI thread.
    const source = surface.measured || !(ui?.frames >= MIN_FRAMES) ? (layer ? 'surfaceflinger' : null) : 'gfxinfo';
    const frames = source === 'gfxinfo'
      ? { count: ui.frames, measured: true, fromHistogram: true, avgFps: round(ui.frames / (windowMs / 1000)), p50Ms: ui.p50, p95Ms: ui.p95, p99Ms: ui.p99, maxMs: null, jankyPct: ui.jankyPct, longFrames: null, frozenFrames: null, worst: [] }
      : layer ? surface : { count: 0, measured: false, reason: say('no screen layer of this app was found', 'bu uygulamanın ekran katmanı bulunamadı') };
    const pssPeak = memories.length ? Math.max(...memories.map(item => item.pssKb)) : null;
    const notes = [];
    if (source === 'surfaceflinger') notes.push(say(`Frame times from SurfaceFlinger present timestamps of layer ${layer}.`, `Kare süreleri SurfaceFlinger'ın ${layer} katmanı zaman damgalarından.`));
    if (source === 'gfxinfo') notes.push(say('Frame times from the gfxinfo histogram (UI thread render time, not on-screen intervals).', 'Kare süreleri gfxinfo histogramından (UI iş parçacığı çizim süresi; ekrandaki aralık değil).'));
    if (collector.gaps) notes.push(say(`${collector.gaps} polls missed frames; those gaps are not counted.`, `${collector.gaps} okumada kare kaçtı; bu aralıklar sayılmadı.`));
    if (streaming) notes.push(say('A live screen stream of this device was open; it costs the device CPU and may lower the result.', 'Bu cihazın canlı ekran akışı açıktı; cihaz CPU\'su harcar ve sonucu düşürebilir.'));
    if (ended) notes.push(ended);
    notes.push(say('Read-only: dumpsys gfxinfo was read twice and differenced, never reset.', 'Salt okunur: dumpsys gfxinfo iki kez okunup farkı alındı, sıfırlanmadı.'));

    const { folder, project } = await this.folderFor(pkg);
    const stamp = run.startedAt.replace(/[:.]/g, '-').replace('T', '_').slice(0, 23);
    const file = path.join(folder, `${stamp}-${pkg}-${run.id}.json`);
    const versionCode = /versionCode=(\d+)/.exec(info.version || '')?.[1] || null, versionName = /versionName=(\S+)/.exec(info.version || '')?.[1] || null;
    const profile = {
      schemaVersion: SCHEMA_VERSION, id: run.id, tool: 'atolye-perf', createdAt: run.startedAt, project,
      device: { serial, model: device.model || info.model, hardware: info.model || null, emulator: !!device.emulator, android: info.release || null, sdk: Number(info.sdk) || null, resolution: size, refreshHz: refreshMs ? round(1000 / refreshMs) : null },
      app: { package: pkg, pid, versionName, versionCode },
      window: { seconds: run.seconds, measuredMs: windowMs, endedEarly: !!ended },
      source, layer,
      frames,
      gfxinfo: ui,
      cpu: cpuSeries.length ? { avgPct: round(cpuSeries.reduce((a, b) => a + b, 0) / cpuSeries.length), maxPct: round(Math.max(...cpuSeries)), cores, note: say('100% = one core busy', '%100 = bir çekirdek dolu') } : null,
      memory: { pssStartMb: mb(memories[0]?.pssKb), pssEndMb: mb(endMemory?.pssKb), pssPeakMb: mb(pssPeak), rssPeakMb: rssSeries.length ? mb(Math.max(...rssSeries)) : null, javaHeapMb: mb((endMemory || memories.at(-1))?.javaHeapKb), nativeHeapMb: mb((endMemory || memories.at(-1))?.nativeHeapKb), graphicsMb: mb((endMemory || memories.at(-1))?.graphicsKb) },
      gpu: gpuSeries.length ? { busyAvgPct: round(gpuSeries.reduce((a, b) => a + b, 0) / gpuSeries.length), busyMaxPct: Math.max(...gpuSeries) } : null,
      thermal: thermalEnd || thermalStart ? { status: thermalEnd?.status ?? thermalStart?.status ?? null, statusStart: thermalStart?.status ?? null, maxC: thermalEnd?.maxC ?? thermalStart?.maxC ?? null, sensor: thermalEnd?.sensor ?? thermalStart?.sensor ?? null, batteryC: thermalEnd?.batteryC ?? null } : null,
      host: host ? hostWindow(await hostFirst, hostLast) : null,
      budget: { memoryMb: memoryBudgetMb, fpsTargets: [60, 30] },
      series: { frameMs: downsample(collector.intervals), cpuPct: cpuSeries, rssMb: rssSeries.map(kb => mb(kb)) },
      notes, commands: [...commands],
    };
    profile.verdict = verdict(profile, memoryBudgetMb);
    profile.comparison = compareProfiles(await this.previous(pkg).catch(() => null), profile);
    profile.file = file;
    profile.summary = summaryText(profile);
    stop();
    await saveJson(file, profile);
    await this.prune(folder).catch(() => {});
    return profile;
  }

  async prune(folder) {
    const names = (await readdir(folder)).filter(name => name.endsWith('.json')).sort();
    await Promise.all(names.slice(0, Math.max(0, names.length - KEEP_FILES)).map(name => rm(path.join(folder, name), { force: true })));
  }

  /** Routes under /api/perf; returns true when it answered. */
  async handle(method, url, data, response, json) {
    const route = url.pathname.slice('/api/perf'.length);
    if (method === 'GET' && route === '/targets') { json(response, 200, await this.targets(url.searchParams.get('serial') || '')); return true; }
    if (method === 'GET' && route === '/profiles') { json(response, 200, await this.list(url.searchParams.get('package') || '', Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 6)))); return true; }
    if (method === 'POST' && route === '/start') { json(response, 202, await this.start({ serial: data.serial, package: data.package, seconds: data.seconds, memoryBudgetMb: data.memoryBudgetMb, host: data.host !== false, streaming: data.streaming === true })); return true; }
    if (method === 'POST' && route === '/cancel') { json(response, 200, this.cancel(data.id)); return true; }
    return false;
  }

  close() { if (this.current) this.current.cancelled = true; }
}
