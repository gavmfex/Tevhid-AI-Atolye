import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Perf, FrameCollector, sections, parseLatency, layerCandidates, parseGfxinfo, gfxinfoWindow, parseProcStat, parseCpuTotals, parseRss,
  parseMeminfo, parseThermal, parseHostProcesses, hostWindow, frameStats, downsample, verdict, compareProfiles, summaryText, projectPackage, MIN_FRAMES,
} from '../perf.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const fixture = name => readFile(path.join(here, 'fixtures', 'perf', name), 'utf8');
const PKG = 'com.tevhid.cocuk';

test('SurfaceFlinger latency, layers and the frame collector', async () => {
  const latency = parseLatency(await fixture('latency.txt'));
  assert.equal(latency.refreshNs, 16666666);
  // Empty rows and a frame whose present fence is still pending are skipped.
  assert.equal(latency.timestamps.length, 27);
  assert.equal(typeof latency.timestamps[0], 'bigint');
  assert.deepEqual(parseLatency('16666666\n'), { refreshNs: 16666666, timestamps: [] });

  assert.deepEqual(layerCandidates(await fixture('sf-list.txt'), PKG), [
    `SurfaceView[${PKG}/com.unity3d.player.UnityPlayerActivity](BLAST)#1236`,
    `SurfaceView[${PKG}/com.unity3d.player.UnityPlayerActivity]#1235`,
    `${PKG}/com.unity3d.player.UnityPlayerActivity(BLAST)#1231`,
    `${PKG}/com.unity3d.player.UnityPlayerActivity#1230`,
  ]);

  const collector = new FrameCollector();
  const ns = ms => BigInt(Math.round(ms * 1e6));
  const frames = Array.from({ length: 10 }, (_, index) => 1_000_000_000n + ns(index * 20));
  collector.add(frames.slice(0, 6));
  collector.add(frames.slice(3)); // overlapping window: only the new frames count
  assert.equal(collector.intervals.length, 9);
  assert.ok(collector.intervals.every(value => Math.abs(value - 20) < 1e-6));
  // A full window that starts after the last known frame missed some: that gap is not an interval.
  const later = Array.from({ length: 127 }, (_, index) => frames.at(-1) + ns(5000 + index * 16));
  collector.add(later);
  assert.equal(collector.gaps, 1);
  assert.equal(collector.intervals.length, 9 + 126);
  assert.ok(Math.max(...collector.intervals) < 21);
});

test('gfxinfo histograms are differenced instead of reset', async () => {
  const before = parseGfxinfo(await fixture('gfxinfo-before.txt'));
  const after = parseGfxinfo(await fixture('gfxinfo-after.txt'));
  assert.equal(before.pid, 4321);
  assert.equal(before.totalFrames, 400);
  assert.equal(before.p95, 18);
  assert.equal(before.histogram['5'], 50);
  assert.equal(parseGfxinfo('nothing here'), null);
  const window = gfxinfoWindow(before, after);
  assert.equal(window.frames, 300);
  assert.equal(window.jankyPct, 10);
  assert.equal(window.p50, 16);
  assert.equal(window.p95, 57);
  assert.equal(window.missedVsync, 6);
  assert.equal(window.slowUiThread, 12);
  assert.equal(window.sinceProcessStart, false);
  // The app restarted in between: the later read stands alone.
  assert.equal(gfxinfoWindow({ ...after, totalFrames: 9000 }, after).frames, 700);
});

test('CPU, memory, thermal and host process parsers', async () => {
  const parts = sections(await fixture('proc.txt'));
  assert.equal(parseProcStat(parts.pstat), 1950);
  assert.equal(parseProcStat('garbage'), null);
  assert.deepEqual(parseCpuTotals(parts.stat), { total: 1082900, idle: 902300, cores: 4 });
  assert.equal(parseRss(parts.status), 407248);
  assert.equal(parts.gpu, '23 %');

  assert.deepEqual(parseMeminfo(await fixture('meminfo.txt')), { pssKb: 298900, rssKb: 407248, javaHeapKb: 9656, nativeHeapKb: 84400, graphicsKb: 96832, codeKb: 61844 });
  const old = parseMeminfo(await fixture('meminfo-old.txt'));
  assert.equal(old.pssKb, 180000);
  assert.equal(old.graphicsKb, 40000);
  assert.equal(parseMeminfo('No process found for: com.x'), null);

  assert.deepEqual(parseThermal(await fixture('thermal.txt')), { status: 1, maxC: 41.5, sensor: 'cpu-1-2-usr', batteryC: 34 });
  assert.equal(parseThermal(''), null);

  const processes = parseHostProcesses(await fixture('host.txt'));
  assert.deepEqual(processes.map(item => item.name), ['Unity', 'qemu-system-x86_64', 'tevhid-atolyesi', 'Blender']);
  assert.equal(processes[1].cpuSeconds, 1803.25);
  const first = { at: 0, cpu: { idle: 1000, total: 2000 }, cores: 4, memoryUsedPct: 70, memoryTotalMb: 8192, processes };
  const last = { at: 10000, cpu: { idle: 1600, total: 4000 }, cores: 4, memoryUsedPct: 72, memoryTotalMb: 8192, processes: processes.map(item => ({ ...item, cpuSeconds: item.cpuSeconds + (item.name === 'qemu-system-x86_64' ? 20 : 1) })) };
  const window = hostWindow(first, last);
  assert.equal(window.cpuPct, 70);
  assert.equal(window.processes[0].name, 'qemu-system-x86_64');
  assert.equal(window.processes[0].cpuPct, 50);
  assert.equal(window.processes[0].memoryMb, 3072);
});

test('frame statistics, verdicts and comparison with the previous profile', () => {
  assert.equal(frameStats(Array(MIN_FRAMES - 1).fill(16.7)).measured, false);
  const intervals = [...Array(95).fill(16.6), 40, 40, 60, 120, 800];
  const stats = frameStats(intervals, intervals.map((_, index) => index / 60), 16.6);
  assert.equal(stats.measured, true);
  assert.equal(stats.count, 100);
  assert.equal(stats.p50Ms, 16.6);
  assert.equal(stats.p99Ms, 120);
  assert.equal(stats.maxMs, 800);
  assert.equal(stats.jankThresholdMs, 24.9);
  assert.equal(stats.jankyPct, 5);
  assert.equal(stats.longFrames, 3);
  assert.equal(stats.frozenFrames, 1);
  assert.deepEqual(stats.worst.map(item => item.ms), [800, 120, 60, 40, 40]);
  assert.equal(stats.avgFps, round(100 / (2637 / 1000)));

  const series = downsample(Array.from({ length: 1000 }, (_, index) => index === 500 ? 99 : 16));
  assert.equal(series.length, 240);
  assert.ok(series.includes(99));

  const profile = fps => ({ frames: { measured: true, avgFps: fps, jankyPct: 2, p95Ms: 20 }, memory: { pssPeakMb: 300 }, thermal: { status: 0 } });
  assert.deepEqual(verdict(profile(59), 512), { overall: 'green', fps: 'green', fpsTarget: 60, memory: 'green', thermal: 'green' });
  assert.equal(verdict(profile(31), 512).overall, 'amber');
  assert.equal(verdict(profile(31), 512).fpsTarget, 30);
  assert.equal(verdict(profile(20), 512).fps, 'red');
  assert.equal(verdict({ ...profile(59), frames: { measured: true, avgFps: 59, jankyPct: 15 } }, 512).fps, 'amber');
  assert.equal(verdict(profile(59), 350).memory, 'amber');
  assert.equal(verdict(profile(59), 256).overall, 'red');
  assert.equal(verdict({ frames: { measured: true, fromHistogram: true, avgFps: 3, p95Ms: 12, jankyPct: 1 } }, 512).fps, 'green');
  assert.equal(verdict({ frames: { measured: false } }, 512).overall, 'unknown');

  const base = { id: 'a', app: { package: PKG, versionName: '1.0', versionCode: '1' }, device: { model: 'Pixel 7', resolution: '1080x2400' }, source: 'surfaceflinger', frames: { avgFps: 40, p95Ms: 30, jankyPct: 4 }, memory: { pssPeakMb: 300 }, cpu: { avgPct: 50 } };
  const better = { ...base, id: 'b', app: { ...base.app, versionCode: '2' }, frames: { avgFps: 50.5, p95Ms: 21, jankyPct: 1 }, memory: { pssPeakMb: 302 } };
  const comparison = compareProfiles(base, better);
  assert.equal(comparison.comparable, true);
  assert.deepEqual(comparison.deltas, { avgFps: 10.5, p95Ms: -9, jankyPct: -3, memoryPeakMb: 2, cpuAvgPct: 0 });
  assert.deepEqual(comparison.significant, { avgFps: true, p95Ms: true, memoryPeakMb: false });
  assert.equal(comparison.appVersionChanged, true);
  const elsewhere = compareProfiles(base, { ...better, device: { model: 'Redmi Note 12', resolution: '1080x2400' } });
  assert.equal(elsewhere.comparable, false);
  assert.match(elsewhere.reason, /cihaz|device/);
  assert.equal(compareProfiles(null, better), null);
});

const round = value => Math.round(value * 10) / 10;

/** A device that answers the read-only commands like an emulator running a Unity game at ~30 fps. */
function fakeDevice({ running = true } = {}) {
  const clock = { now: 0 };
  const received = [];
  const frames = [];
  let deviceNs = 5_000_000_000n;
  let ticks = 0, gfxReads = 0;
  const addFrames = (count, spikeAt = -1) => { for (let index = 0; index < count; index++) { deviceNs += index === spikeAt ? 120_000_000n : 33_333_333n; frames.push(deviceNs); } };
  addFrames(40);
  const latency = () => ['16666666', ...frames.slice(-127).map(value => `${value - 4_000_000n}\t${value}\t${value - 2_000_000n}`)].join('\n');
  const answer = async part => {
    if (part.startsWith('echo @@')) return part.slice(5);
    if (part === 'getprop ro.product.model') return 'sdk_gphone64_x86_64';
    if (part === 'getprop ro.build.version.release') return '14';
    if (part === 'getprop ro.build.version.sdk') return '34';
    if (part === `pidof ${PKG}`) return running ? '4321' : '';
    if (part === 'wm size') return 'Physical size: 1080x2400';
    if (part.startsWith('dumpsys SurfaceFlinger --list')) return (await fixture('sf-list.txt')).split('\n').filter(line => line.includes(PKG)).join('\n');
    if (part.startsWith('dumpsys SurfaceFlinger --latency')) return part.includes('SurfaceView[') && part.includes('(BLAST)') ? latency() : '16666666';
    if (part.startsWith(`dumpsys package ${PKG}`)) return '    versionCode=12 minSdk=24 targetSdk=34\n    versionName=0.3.1';
    if (part.startsWith(`dumpsys gfxinfo ${PKG}`)) return fixture(gfxReads++ ? 'gfxinfo-after.txt' : 'gfxinfo-before.txt');
    if (part.startsWith(`dumpsys meminfo ${PKG}`)) return fixture('meminfo.txt');
    if (part.startsWith('dumpsys thermalservice')) return fixture('thermal.txt');
    if (part === 'cat /proc/4321/stat 2>/dev/null') return `4321 (UnityMain) S 600 600 0 0 -1 1 2 0 3 0 ${1000 + ticks * 30} ${200 + ticks * 20} 0 0`;
    if (part === 'grep ^cpu /proc/stat') return `cpu  ${ticks * 400} 0 0 0 0 0 0\ncpu0 1\ncpu1 1\ncpu2 1\ncpu3 1`;
    if (part === 'grep VmRSS /proc/4321/status 2>/dev/null') return `VmRSS:\t ${400000 + ticks * 1024} kB`;
    if (part.startsWith('cat /sys/')) return '';
    if (part === 'pm list packages -3') return `package:${PKG}\npackage:com.other.app\n`;
    if (part === 'true') return '';
    throw new Error(`unexpected command: ${part}`);
  };
  return {
    clock, received,
    devices: async () => [{ serial: 'emulator-5554', state: 'device', model: 'Pixel 7', emulator: true }],
    foreground: async () => PKG,
    async adb(serial, args) {
      assert.equal(args[0], 'shell');
      received.push(args[1]);
      if (args[1].includes('grep ^cpu /proc/stat')) { ticks++; addFrames(30, ticks === 3 ? 7 : -1); clock.now += 1000; }
      const output = [];
      for (const part of args[1].split(/;\s*/)) output.push(await answer(part.trim()));
      return output.join('\n') + '\n';
    },
  };
}

const finished = perf => new Promise(resolve => { const listener = value => { if (['done', 'failed', 'cancelled'].includes(value.state)) { perf.off('update', listener); resolve(value); } }; perf.on('update', listener); });

test('a profile runs read-only, saves JSON in the project and compares with the previous one', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const base = await mkdtemp(path.join(root, '.cache', 'perf-test-'));
  const game = path.join(base, 'Oyun'), repo = path.join(base, 'repo');
  await mkdir(path.join(game, 'ProjectSettings'), { recursive: true });
  await writeFile(path.join(game, 'ProjectSettings', 'ProjectSettings.asset'), `PlayerSettings:\n  productName: Oyun\n  applicationIdentifier:\n    Android: ${PKG}\n    Standalone: com.DefaultCompany.Oyun\n`);
  assert.equal(await projectPackage(game), PKG);
  const device = fakeDevice();
  const host = async () => ({ at: device.clock.now, cpu: { idle: device.clock.now, total: device.clock.now * 2 }, cores: 4, memoryUsedPct: 71, memoryTotalMb: 8192, processes: [{ name: 'qemu-system-x86_64', pid: 9, cpuSeconds: device.clock.now / 1000, memoryBytes: 2 ** 31 }] });
  const perf = new Perf({ device, repo, host, tickMs: 0, now: () => device.clock.now, projects: { included: async () => [{ id: 'oyun', title: 'Oyun', project: { path: game } }] } });

  const targets = await perf.targets('');
  assert.equal(targets.serial, 'emulator-5554');
  assert.equal(targets.foreground, PKG);
  assert.deepEqual(targets.projects, [{ package: PKG, title: 'Oyun', installed: true }]);

  const updates = [];
  perf.on('update', value => updates.push(value));
  const done = finished(perf);
  const started = await perf.start({ serial: 'emulator-5554', package: PKG, seconds: 5, memoryBudgetMb: 512, streaming: true });
  await assert.rejects(perf.start({ serial: 'emulator-5554', package: PKG }), /sürüyor|already/);
  const result = await done;
  assert.equal(result.state, 'done', result.error);
  assert.equal(result.id, started.id);
  assert.ok(updates.some(item => item.state === 'sampling' && item.frames > 0));
  const profile = result.profile;
  assert.equal(profile.source, 'surfaceflinger');
  assert.match(profile.layer, /^SurfaceView\[.*\(BLAST\)/);
  assert.equal(profile.device.model, 'Pixel 7');
  assert.equal(profile.device.resolution, '1080x2400');
  assert.equal(profile.device.refreshHz, 60);
  assert.deepEqual(profile.app, { package: PKG, pid: 4321, versionName: '0.3.1', versionCode: '12' });
  assert.equal(profile.frames.measured, true);
  assert.equal(profile.frames.count, 150);
  assert.ok(profile.frames.avgFps > 28 && profile.frames.avgFps < 30.1, String(profile.frames.avgFps));
  assert.equal(profile.frames.worst[0].ms, 120);
  assert.equal(profile.frames.longFrames, 1);
  assert.equal(profile.gfxinfo.frames, 300);
  assert.equal(profile.cpu.avgPct, 50);
  assert.equal(profile.memory.pssPeakMb, 291.9);
  assert.equal(profile.memory.graphicsMb, 94.6);
  assert.equal(profile.thermal.status, 1);
  assert.equal(profile.host.processes[0].name, 'qemu-system-x86_64');
  assert.equal(profile.host.processes[0].cpuPct, 25);
  assert.deepEqual(profile.verdict, { overall: 'amber', fps: 'amber', fpsTarget: 30, memory: 'green', thermal: 'green' });
  assert.equal(profile.comparison, null);
  assert.ok(profile.notes.some(note => /akışı|stream/.test(note)));
  assert.equal(path.dirname(profile.file), path.join(game, '.atolye', 'perf'));
  assert.match(profile.summary, /Performans profili|Performance profile/);
  assert.ok(profile.summary.includes(profile.file));
  const saved = JSON.parse(await readFile(profile.file, 'utf8'));
  assert.equal(saved.id, profile.id);
  assert.equal(saved.schemaVersion, 1);

  // Only read-only commands ever reach the device.
  const writes = /\b(?:input|am|monkey|kill|reset|force-stop|setprop|settings\s+put|rm|install|uninstall|clear|--latency-clear|reboot|svc)\b/;
  for (const command of device.received) for (const part of command.split(/;\s*/)) {
    assert.doesNotMatch(part.replace(/'[^']*'/g, ''), writes, part);
    assert.match(part.trim(), /^(?:echo @@\w+@@|getprop |pidof |wm size|dumpsys (?:SurfaceFlinger --list|SurfaceFlinger --latency|package|gfxinfo|meminfo|thermalservice)|cat \/(?:proc|sys)\/|grep |pm list packages -3|true$)/, part);
  }
  assert.ok(profile.commands.every(command => !command.includes('4321')));

  // A second profile is compared with the first.
  device.clock.now += 60_000;
  const again = finished(perf);
  await perf.start({ serial: 'emulator-5554', package: PKG, seconds: 5, host: false });
  const second = (await again).profile;
  assert.equal(second.comparison.comparable, true);
  assert.equal(second.comparison.id, profile.id);
  assert.equal(second.host, null);
  assert.equal((await perf.list(PKG)).length, 2);
  assert.equal((await perf.list(PKG))[0].id, second.id);
  assert.equal(summaryText(second).split('\n').length, 3);

  // Cancelling discards the run; an app that is not running fails clearly.
  const cancelled = finished(perf);
  await perf.start({ serial: 'emulator-5554', package: PKG, seconds: 5 });
  perf.cancel();
  assert.equal((await cancelled).state, 'cancelled');
  assert.equal((await readdir(path.join(game, '.atolye', 'perf'))).length, 2);
  const idle = new Perf({ device: fakeDevice({ running: false }), repo, host, tickMs: 0, projects: { included: async () => [] } });
  const failed = finished(idle);
  await idle.start({ serial: 'emulator-5554', package: PKG, seconds: 5 });
  const failure = await failed;
  assert.equal(failure.state, 'failed');
  assert.match(failure.error, /çalışmıyor|not running/);
  await assert.rejects(idle.start({ serial: 'emulator-5554', package: 'not a package; rm -rf /' }), /paket|package/);
  await assert.rejects(idle.start({ serial: 'x; reboot', package: PKG }), /cihaz|device/);
});
