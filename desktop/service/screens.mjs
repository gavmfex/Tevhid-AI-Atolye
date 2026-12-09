// Canlı Ekranlar: pencere yakalama (Unity, Blender, diğer), Android ekran akışı
// (adb screenrecord H.264) ve emülatöre dokunma/yazı iletimi. Atölye'nin başlattığı
// emülatörler kendi penceresinde açılır ve Atölye kapanınca kapanır. Dışarıdan açılan
// emülatörlere dokunulmaz.
// Akış biçimi (HTTP gövdesi): [uint32 uzunluk][uint8 tür][yük]...
//   tür 1 = JPEG kare, 2 = JSON durum, 3 = H.264 anahtar kare, 4 = H.264 kare
import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { access, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
const adbPath = path.join(sdk, 'platform-tools', 'adb.exe');
const emulatorPath = path.join(sdk, 'emulator', 'emulator.exe');
const buildToolsPath = path.join(sdk, 'build-tools');
const MAX_APK_BYTES = 1024 ** 3;
const RECORD_LIMIT = 180;
const BOOT_LIMIT = 300_000;
// Software rendering, as the emulator is started outside Atölye on this PC (GT 730).
const EMULATOR_GPU = process.env.ATOLYE_EMULATOR_GPU || 'swiftshader_indirect';
const FRAME = { jpeg: 1, status: 2, key: 3, delta: 4 };
const exists = file => access(file).then(() => true, () => false);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function run(file, args, { encoding = 'utf8', timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => execFile(file, args, { encoding, timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stderr: String(stderr || '') })); else resolve(stdout);
  }));
}

function writeFrame(response, type, payload) {
  const header = Buffer.alloc(5);
  header.writeUInt32BE(payload.length, 0);
  header[4] = type;
  return response.write(Buffer.concat([header, payload]));
}
const writeStatus = (response, value) => writeFrame(response, FRAME.status, Buffer.from(JSON.stringify(value)));

/** screen-capture.ps1 sürecini yönetir; komutlar sırayla yanıtlanır. */
class CaptureHelper {
  constructor() { this.process = null; this.pending = new Map(); this.next = 0; this.ready = null; }
  start() {
    if (this.ready) return this.ready;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'screen-capture.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.process = child;
    this.ready = new Promise((resolve, reject) => {
      const lines = createInterface({ input: child.stdout });
      lines.on('line', line => {
        let message; try { message = JSON.parse(line); } catch { return; }
        if (message.ready) { resolve(); return; }
        const waiter = this.pending.get(message.id);
        if (!waiter) return;
        this.pending.delete(message.id);
        if (message.error) waiter.reject(fail(message.error)); else waiter.resolve(message);
      });
      let errors = '';
      child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-2000); });
      // Without PowerShell (spawn fails) 'error' arrives instead of 'exit'; unhandled, it stops the whole service.
      const ended = error => {
        if (this.process !== child) return;
        reject(error || new Error(`Ekran yakalama başlatılamadı. ${errors}`.trim()));
        for (const waiter of this.pending.values()) waiter.reject(new Error('Ekran yakalama süreci kapandı.'));
        this.pending.clear(); this.process = null; this.ready = null;
      };
      child.stdin.on('error', () => {});
      child.on('error', error => ended(new Error(`Ekran yakalama başlatılamadı. ${error.message}`)));
      child.on('exit', () => ended());
    });
    return this.ready;
  }
  async request(command) {
    // The capture helper is a Windows PowerShell script: elsewhere there are simply no windows to list.
    if (process.platform !== 'win32') {
      if (command.cmd === 'list') return { windows: [] };
      throw fail('Pencere yakalama yalnızca Windows\'ta kullanılabilir.', 501);
    }
    await this.start();
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.process.stdin.write(JSON.stringify({ id, ...command }) + '\n');
    });
  }
  stop() { this.process?.kill(); }
}

function kindOf(window) {
  const name = window.process.toLowerCase();
  if (name === 'unity' || name.startsWith('unity ')) return 'unity';
  if (name === 'blender') return 'blender';
  if (name.startsWith('qemu-system') || name === 'emulator') return 'emulator';
  if (name === 'studio64') return 'android-studio';
  return 'other';
}

/** H.264 Annex B akışını NAL birimlerine böler ve kare kare iletir. */
function h264Splitter(onAccessUnit) {
  let buffer = Buffer.alloc(0);
  let prefix = [];
  const startCode = (data, from) => {
    for (let i = from; i + 3 <= data.length; i++) {
      if (data[i] === 0 && data[i + 1] === 0 && (data[i + 2] === 1 || (data[i + 2] === 0 && data[i + 3] === 1))) return i;
    }
    return -1;
  };
  const emitNal = nal => {
    const offset = nal[2] === 1 ? 3 : 4;
    const type = nal[offset] & 0x1f;
    if (type === 1 || type === 5) {
      onAccessUnit(Buffer.concat([...prefix, nal]), type === 5, prefix.find(item => (item[item[2] === 1 ? 3 : 4] & 0x1f) === 7));
      prefix = [];
    } else prefix.push(nal);
  };
  // A NAL normally ends at the next start code, but a still screen sends one frame and then
  // nothing; once the pipe goes quiet the buffered NAL is complete, so pass it on.
  let quiet = null;
  const flush = () => {
    quiet = null;
    if (buffer.length > 4 && startCode(buffer, 0) === 0) emitNal(buffer);
    buffer = Buffer.alloc(0);
  };
  const split = chunk => {
    clearTimeout(quiet);
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    let start = startCode(buffer, 0);
    if (start < 0) return;
    for (;;) {
      const next = startCode(buffer, start + 3);
      if (next < 0) break;
      emitNal(buffer.subarray(start, next));
      start = next;
    }
    buffer = buffer.subarray(start);
    quiet = setTimeout(flush, 30);
  };
  split.stop = () => clearTimeout(quiet);
  return split;
}
const codecFromSps = sps => {
  const offset = sps[2] === 1 ? 4 : 5;
  return 'avc1.' + [sps[offset], sps[offset + 1], sps[offset + 2]].map(value => value.toString(16).padStart(2, '0')).join('');
};

export function createScreens({ attachments, repo, stateDir, projects }) {
  const capture = new CaptureHelper();
  const shells = new Map();
  const sizes = new Map();
  const lastPackage = new Map();
  const recordings = new Map();
  /** Emulators Atölye started that adb does not report as booted yet: serial → { avd, failed }. */
  const starting = new Map();
  /** Serials of emulators Atölye started; they are shut down with Atölye. */
  const owned = new Set();

  async function adb(serial, args, options) {
    if (!await exists(adbPath)) throw fail('Android SDK platform-tools (adb) bulunamadı.', 404);
    return run(adbPath, serial ? ['-s', serial, ...args] : args, options);
  }
  async function devices() {
    if (!await exists(adbPath)) return [];
    const output = await adb(null, ['devices', '-l']).catch(() => '');
    const list = output.split(/\r?\n/).slice(1).map(line => line.trim()).filter(Boolean).map(line => {
      const [serial, state, ...rest] = line.split(/\s+/);
      const model = rest.find(part => part.startsWith('model:'))?.slice(6).replaceAll('_', ' ') || serial;
      return { serial, state, model, emulator: serial.startsWith('emulator-') };
    });
    // Emülatörlerde model adı yerine sanal cihaz (AVD) adını göster: "Pixel 7".
    await Promise.all(list.filter(device => device.emulator && device.state === 'device').map(async device => {
      const name = (await adb(device.serial, ['emu', 'avd', 'name'], { timeout: 3000 }).catch(() => '')).split(/\r?\n/)[0].trim();
      if (name && name !== 'OK') { device.avd = name; device.model = name.replaceAll('_', ' '); }
      if (!await booted(device.serial)) device.state = 'booting';
    }));
    // Just launched: adb may not list it yet, or only as offline.
    for (const [serial, entry] of starting) {
      const device = list.find(item => item.serial === serial);
      if (device?.state === 'device' || (entry.failed && Date.now() - entry.failedAt > 120_000)) { starting.delete(serial); continue; }
      if (device) Object.assign(device, { state: 'booting', model: entry.avd.replaceAll('_', ' '), avd: entry.avd });
      else list.push({ serial, state: entry.failed ? 'failed' : 'booting', model: entry.avd.replaceAll('_', ' '), avd: entry.avd, emulator: true });
    }
    return list;
  }
  const booted = serial => adb(serial, ['shell', 'getprop', 'sys.boot_completed'], { timeout: 3000 }).then(value => value.trim() === '1', () => false);
  async function deviceSize(serial) {
    if (sizes.has(serial)) return sizes.get(serial);
    const output = await adb(serial, ['shell', 'wm', 'size']);
    const match = /Override size:\s*(\d+)x(\d+)/.exec(output) || /Physical size:\s*(\d+)x(\d+)/.exec(output);
    if (!match) throw fail('Cihaz ekran boyutu okunamadı.');
    const size = { width: Number(match[1]), height: Number(match[2]) };
    sizes.set(serial, size);
    return size;
  }
  async function tools() {
    const candidates = {
      unityHub: ['C:\\Program Files\\Unity Hub\\Unity Hub.exe'],
      androidStudio: ['C:\\Program Files\\Android\\Android Studio\\bin\\studio64.exe'],
      aseprite: ['C:\\Program Files (x86)\\Steam\\steamapps\\common\\Aseprite\\Aseprite.exe', 'C:\\Program Files\\Aseprite\\Aseprite.exe'],
      blender: [],
    };
    const association = await run('reg', ['query', 'HKCR\\.blend', '/ve']).catch(() => '');
    const progId = /REG_SZ\s+(\S+)/.exec(association)?.[1];
    if (progId) {
      const command = await run('reg', ['query', `HKCR\\${progId}\\shell\\open\\command`, '/ve']).catch(() => '');
      const exe = /REG_SZ\s+"([^"]+)"/.exec(command)?.[1];
      if (exe) candidates.blender.push(path.join(path.dirname(exe), 'blender.exe'), exe);
    }
    const found = {};
    for (const [name, list] of Object.entries(candidates)) found[name] = (await Promise.all(list.map(async file => (await exists(file)) ? file : null))).find(Boolean) || null;
    found.emulator = (await exists(emulatorPath)) ? emulatorPath : null;
    return found;
  }
  async function avds() {
    if (!await exists(emulatorPath)) return [];
    const output = await run(emulatorPath, ['-list-avds']).catch(() => '');
    return output.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('INFO'));
  }

  function shell(serial) {
    let entry = shells.get(serial);
    if (entry && entry.exitCode === null) return entry;
    entry = spawn(adbPath, ['-s', serial, 'shell'], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    entry.on('exit', () => { if (shells.get(serial) === entry) shells.delete(serial); });
    shells.set(serial, entry);
    return entry;
  }
  const keyCodes = { back: 4, home: 3, recents: 187, enter: 66, delete: 67, power: 26, volup: 24, voldown: 25, tab: 61, escape: 111 };
  async function input(serial, data) {
    const size = await deviceSize(serial);
    const px = value => Math.round(Math.min(1, Math.max(0, Number(value) || 0)) * size.width);
    const py = value => Math.round(Math.min(1, Math.max(0, Number(value) || 0)) * size.height);
    let command;
    if (data.type === 'tap') command = `input tap ${px(data.x)} ${py(data.y)}`;
    else if (data.type === 'swipe') command = `input swipe ${px(data.x1)} ${py(data.y1)} ${px(data.x2)} ${py(data.y2)} ${Math.min(5000, Math.max(30, Math.round(Number(data.ms) || 250)))}`;
    else if (data.type === 'key' && keyCodes[data.key]) command = `input keyevent ${keyCodes[data.key]}`;
    else if (data.type === 'text') {
      const text = String(data.text || '').slice(0, 500);
      if (/[^\x20-\x7e]/.test(text)) return unicodeText(serial, text);
      command = `input text '${text.replaceAll("'", "'\\''").replaceAll(' ', '%s')}'`;
    } else throw fail('Bilinmeyen giriş türü.');
    shell(serial).stdin.write(command + '\n');
    return { ok: true };
  }

  // `input text` only knows ASCII. Emulators share the Windows clipboard, so Turkish
  // text is placed there and pasted; the previous clipboard contents are put back afterwards.
  let clipboardQueue = Promise.resolve();
  async function unicodeText(serial, text) {
    if (!serial.startsWith('emulator-')) {
      const ime = await adb(serial, ['shell', 'pm', 'list', 'packages', 'com.android.adbkeyboard'], { timeout: 5000 }).catch(() => '');
      if (!ime.includes('com.android.adbkeyboard')) throw fail('Telefona Türkçe karakter göndermek için ADBKeyBoard klavyesi gerekir. Emülatörde doğrudan çalışır.');
      await adb(serial, ['shell', 'am', 'broadcast', '-a', 'ADB_INPUT_B64', '--es', 'msg', Buffer.from(text, 'utf8').toString('base64')]);
      return { ok: true, method: 'adbkeyboard' };
    }
    const job = clipboardQueue.catch(() => {}).then(async () => {
      await capture.request({ cmd: 'clipboard-swap', text });
      try {
        await sleep(450);
        await adb(serial, ['shell', 'input', 'keyevent', '279'], { timeout: 5000 });
        await sleep(350);
      } finally { await capture.request({ cmd: 'clipboard-restore' }).catch(() => {}); }
      return { ok: true, method: 'clipboard' };
    });
    clipboardQueue = job;
    return job;
  }

  // ── APK kurma, uygulamayı yeniden başlatma ──
  async function aapt2() {
    const versions = (await readdir(buildToolsPath).catch(() => [])).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of versions) { const file = path.join(buildToolsPath, version, 'aapt2.exe'); if (await exists(file)) return file; }
    return null;
  }
  async function apkPackage(file) {
    const tool = await aapt2();
    if (!tool) return null;
    return (await run(tool, ['dump', 'packagename', file], { timeout: 20000 }).catch(() => '')).trim().split(/\r?\n/)[0] || null;
  }
  const launchApp = (serial, pkg) => adb(serial, ['shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'], { timeout: 15000 });
  async function install(serial, file, name = path.basename(file)) {
    if (!/\.apk$/i.test(name)) throw fail('Bir .apk dosyası seçin.');
    if (!(await stat(file).then(item => item.isFile(), () => false))) throw fail('APK dosyası bulunamadı.', 404);
    const output = await adb(serial, ['install', '-r', '-t', file], { timeout: 300000 }).catch(error => `${error.stderr || ''}\n${error.message}`);
    if (!/\bSuccess\b/.test(output)) {
      const code = /\[?(INSTALL_[A-Z_]+)/.exec(output)?.[1];
      const hint = code === 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' ? ' Cihazdaki sürüm başka bir imzayla kurulmuş; önce onu kaldırın.' : code === 'INSTALL_FAILED_INSUFFICIENT_STORAGE' ? ' Cihazda yer yok.' : code === 'INSTALL_FAILED_NO_MATCHING_ABIS' ? ' APK bu cihazın işlemci mimarisini desteklemiyor.' : '';
      throw fail(`APK kurulamadı${code ? ` (${code})` : ''}.${hint}`);
    }
    const pkg = await apkPackage(file);
    if (pkg) { lastPackage.set(serial, pkg); await launchApp(serial, pkg).catch(() => {}); }
    return { installed: true, package: pkg, name };
  }
  async function installUpload(request, serial, name) {
    if (Number(request.headers['content-length']) > MAX_APK_BYTES) throw fail('APK 1 GB\'tan küçük olmalı.', 413);
    const folder = path.join(stateDir, 'apk-uploads');
    await mkdir(folder, { recursive: true });
    const file = path.join(folder, `${randomUUID()}.apk`);
    try {
      await pipeline(request, createWriteStream(file));
      return await install(serial, file, path.basename(String(name || 'uygulama.apk')));
    } finally { await rm(file, { force: true }); }
  }
  /** APKs from the included projects and the inbox, newest first. */
  async function apks() {
    const roots = [];
    for (const entity of await projects?.included().catch(() => []) || []) {
      roots.push({ folder: path.join(entity.project.path, 'Builds'), project: entity.title }, { folder: path.join(entity.project.path, 'android', 'app', 'build', 'outputs', 'apk'), project: entity.title });
    }
    roots.push({ folder: path.join(repo, 'inbox'), project: null });
    const found = [];
    for (const { folder, project } of roots) {
      const queue = [folder];
      for (let budget = 400; queue.length && budget > 0;) {
        const current = queue.shift();
        for (const entry of await readdir(current, { withFileTypes: true }).catch(() => [])) {
          if (--budget <= 0) break;
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) queue.push(full);
          else if (/\.apk$/i.test(entry.name)) { const info = await stat(full); found.push({ path: full, name: entry.name, project, size: info.size, modified: info.mtime.toISOString() }); }
        }
      }
    }
    return found.sort((a, b) => b.modified.localeCompare(a.modified)).slice(0, 20);
  }
  async function foreground(serial) {
    const output = await adb(serial, ['shell', 'dumpsys window | grep -E "mCurrentFocus|mFocusedApp"'], { timeout: 8000 }).catch(() => '');
    return /(?:mCurrentFocus|mFocusedApp)=\S*\{[^}]*?\s([\w.]+)\/[^\s}]+/.exec(output)?.[1] || null;
  }
  async function restartApp(serial) {
    let pkg = await foreground(serial);
    if (!pkg || /launcher|\.home$|systemui|^android$/i.test(pkg)) pkg = lastPackage.get(serial) || null;
    if (!pkg) throw fail('Yeniden başlatılacak uygulama bulunamadı. Önce uygulamayı açın.');
    await adb(serial, ['shell', 'am', 'force-stop', pkg]);
    await launchApp(serial, pkg);
    lastPackage.set(serial, pkg);
    return { restarted: true, package: pkg };
  }

  // ── Ekran kaydı: cihazda MP4, bitince inbox'a çekilir; ffmpeg varsa AI için kare sayfası ──
  async function startRecording(serial) {
    if (recordings.has(serial)) throw fail('Bu cihazda kayıt zaten sürüyor.');
    if (!await exists(adbPath)) throw fail('Android SDK platform-tools (adb) bulunamadı.', 404);
    const remote = `/sdcard/atolye-kayit-${Date.now()}.mp4`;
    const child = spawn(adbPath, ['-s', serial, 'shell', `screenrecord --bit-rate 4000000 --time-limit ${RECORD_LIMIT} ${remote} & echo PID:$!; wait`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const done = new Promise(resolve => child.on('exit', resolve));
    const pid = await new Promise((resolve, reject) => {
      let text = '';
      const timer = setTimeout(() => { child.kill(); reject(fail('Ekran kaydı başlatılamadı.')); }, 6000);
      child.stdout.on('data', chunk => { text += chunk; const match = /PID:(\d+)/.exec(text); if (match) { clearTimeout(timer); resolve(match[1]); } });
      child.on('exit', () => { clearTimeout(timer); reject(fail('Ekran kaydı başlatılamadı.')); });
    });
    recordings.set(serial, { child, pid, remote, done, started: Date.now() });
    return { recording: true, limit: RECORD_LIMIT };
  }
  async function contactSheet(video, seconds) {
    // Up to 8 frames spread over the clip; screenrecord skips unchanged frames, so count them first.
    const frames = path.join(stateDir, `frames-${randomUUID()}`);
    await mkdir(frames, { recursive: true });
    try {
      const rate = Math.max(0.05, 8 / Math.max(1, seconds));
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-vf', `fps=${rate.toFixed(3)},scale=320:-2`, '-frames:v', '8', path.join(frames, 'kare-%d.png')], { timeout: 60000 });
      const count = (await readdir(frames)).length;
      if (!count) return null;
      const columns = Math.min(4, count), rows = Math.ceil(count / columns);
      const sheet = video.replace(/\.mp4$/i, '-kareler.png');
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(frames, 'kare-%d.png'), '-vf', `tile=${columns}x${rows}:padding=6:color=0x101010`, '-frames:v', '1', sheet], { timeout: 60000 });
      return await exists(sheet) ? sheet : null;
    } finally { await rm(frames, { recursive: true, force: true }); }
  }
  async function stopRecording(serial, label) {
    const recording = recordings.get(serial);
    if (!recording) throw fail('Bu cihazda süren bir kayıt yok.');
    recordings.delete(serial);
    // SIGINT lets screenrecord finish the MP4; the live stream's own screenrecord keeps running.
    await adb(serial, ['shell', `kill -2 ${recording.pid}`], { timeout: 5000 }).catch(() => {});
    await Promise.race([recording.done, sleep(8000)]);
    await sleep(400);
    const seconds = Math.min(RECORD_LIMIT, Math.round((Date.now() - recording.started) / 1000));
    const date = new Date().toISOString();
    const folder = path.join(repo, 'inbox', 'attachments', date.slice(0, 10));
    await mkdir(folder, { recursive: true });
    const safe = String(label || 'android').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 30) || 'android';
    const video = path.join(folder, `kayit-${safe}-${date.slice(11, 19).replaceAll(':', '')}.mp4`);
    try { await adb(serial, ['pull', recording.remote, video], { timeout: 120000 }); }
    catch { throw fail('Kayıt cihazdan alınamadı.'); }
    finally { await adb(serial, ['shell', 'rm', '-f', recording.remote], { timeout: 5000 }).catch(() => {}); }
    const sheet = await contactSheet(video, seconds).catch(() => null);
    return { video, sheet, seconds };
  }

  async function streamWindow(request, response, hwnd, url) {
    const fps = Math.min(30, Math.max(1, Number(url.searchParams.get('fps')) || 12));
    const maxWidth = Math.min(3840, Math.max(320, Number(url.searchParams.get('maxWidth')) || 1280));
    const quality = Math.min(95, Math.max(30, Number(url.searchParams.get('quality')) || 72));
    let open = true;
    request.on('close', () => { open = false; });
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    let lastError = '';
    while (open) {
      const started = Date.now();
      try {
        const frame = await capture.request({ cmd: 'grab', hwnd, maxWidth, quality });
        if (lastError) { writeStatus(response, { state: 'live' }); lastError = ''; }
        if (!open) break;
        const ok = writeFrame(response, FRAME.jpeg, Buffer.from(frame.data, 'base64'));
        if (!ok) await new Promise(resolve => response.once('drain', resolve));
      } catch (error) {
        const message = error.message === 'minimized' ? 'Pencere simge durumunda. Görmek için geri açın.' : error.message === 'window-gone' ? 'Pencere kapandı.' : error.message;
        if (message !== lastError) { writeStatus(response, { state: 'error', message }); lastError = message; }
        if (error.message === 'window-gone') break;
        await sleep(1000);
        continue;
      }
      await sleep(Math.max(0, 1000 / fps - (Date.now() - started)));
    }
    response.end();
  }

  /** A freshly started emulator has no screen to record until Android finishes booting. */
  async function waitForBoot(request, response, serial) {
    if (await booted(serial)) return true;
    let open = true;
    request.on('close', () => { open = false; });
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    writeStatus(response, { state: 'booting' });
    for (const started = Date.now(); open && Date.now() - started < BOOT_LIMIT;) {
      await sleep(1500);
      const failed = starting.get(serial)?.failed;
      if (failed) { writeStatus(response, { state: 'error', message: failed }); response.end(); return false; }
      if (await booted(serial)) { writeStatus(response, { state: 'booted' }); response.end(); return false; }
    }
    if (open) writeStatus(response, { state: 'error', message: 'Emülatör açılmadı.' });
    response.end();
    return false;
  }

  async function streamAndroid(request, response, serial, url) {
    // While booting the response only carries status; the client reconnects once it ends.
    if (!await waitForBoot(request, response, serial)) return;
    const size = await deviceSize(serial);
    const maxHeight = Math.min(2400, Math.max(480, Number(url.searchParams.get('maxHeight')) || 1280));
    const scale = Math.min(1, maxHeight / Math.max(size.width, size.height));
    const even = value => Math.max(16, Math.round(value * scale / 16) * 16);
    const bitRate = Math.min(20_000_000, Math.max(1_000_000, Number(url.searchParams.get('bitRate')) || 6_000_000));
    const child = spawn(adbPath, ['-s', serial, 'exec-out', 'screenrecord', '--output-format=h264', '--time-limit', '0', '--bit-rate', String(bitRate), '--size', `${even(size.width)}x${even(size.height)}`, '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let open = true;
    const stop = () => { if (!open) return; open = false; child.kill(); };
    request.on('close', stop);
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    writeStatus(response, { state: 'starting', width: even(size.width), height: even(size.height), deviceWidth: size.width, deviceHeight: size.height });
    let announced = false;
    const split = h264Splitter((unit, key, sps) => {
      if (!open) return;
      if (sps && !announced) { writeStatus(response, { state: 'live', codec: codecFromSps(sps) }); announced = true; }
      if (!announced) return;
      writeFrame(response, key ? FRAME.key : FRAME.delta, unit);
    });
    child.stdout.on('data', split);
    let errors = '';
    child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-1000); });
    await new Promise(resolve => child.on('exit', resolve));
    split.stop();
    if (open) writeStatus(response, { state: 'error', message: errors.trim() || 'Android ekran akışı durdu.' });
    open = false;
    response.end();
  }

  async function snapshot(source) {
    let data, name;
    if (source?.kind === 'window') {
      const frame = await capture.request({ cmd: 'png', hwnd: Number(source.hwnd) });
      data = Buffer.from(frame.data, 'base64');
      name = `ekran ${source.label || 'pencere'}`;
    } else if (source?.kind === 'android') {
      data = await adb(String(source.serial), ['exec-out', 'screencap', '-p'], { encoding: 'buffer', timeout: 20000 });
      name = `ekran ${source.label || 'android'}`;
    } else throw fail('Kaynak seçin.');
    return attachments.save(data, name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i'));
  }

  /** Starts the AVD in its own window, or with none (`hidden`) to be seen only in Live Screens. Returns its serial. */
  async function startEmulator(file, avd, hidden = false) {
    const running = await devices();
    const same = running.find(device => device.emulator && device.avd === avd && device.state !== 'failed');
    if (same) return { serial: same.serial, avd, already: true };
    // A fixed console port makes the adb serial (emulator-<port>) known before it boots.
    const used = new Set(running.filter(device => device.emulator && device.state !== 'failed').map(device => Number(device.serial.slice('emulator-'.length))));
    let port = 5554;
    while (used.has(port) && port < 5682) port += 2;
    if (used.has(port)) throw fail('Boş emülatör portu kalmadı.');
    const serial = `emulator-${port}`;
    sizes.delete(serial); lastPackage.delete(serial);
    const entry = { avd, failed: null };
    starting.set(serial, entry);
    // Stays in the service's job object, so it also ends if Atölye crashes.
    const child = spawn(file, ['-avd', avd, '-port', String(port), '-no-boot-anim', '-gpu', EMULATOR_GPU, '-no-snapshot-save', ...(hidden ? ['-no-window'] : [])], { detached: true, stdio: 'ignore', windowsHide: false });
    owned.add(serial);
    const failed = message => Object.assign(entry, { failed: message, failedAt: Date.now() });
    child.on('error', error => failed(`Emülatör başlatılamadı: ${error.message}`));
    child.on('exit', code => { if (starting.get(serial) === entry) failed(`Emülatör kapandı (çıkış kodu ${code}).`); });
    child.unref();
    return { serial, avd };
  }
  async function shutdown(serial) {
    if (!serial.startsWith('emulator-')) throw fail('Yalnızca emülatörler kapatılabilir.');
    starting.delete(serial); owned.delete(serial);
    await adb(serial, ['emu', 'kill'], { timeout: 10000 }).catch(() => { throw fail('Emülatör kapatılamadı.'); });
    // Wait until it has really gone, so starting again does not meet the old instance on the same port.
    for (const started = Date.now(); Date.now() - started < 20000; await sleep(500)) {
      const list = await adb(null, ['devices']).catch(() => '');
      if (!list.split(/\r?\n/).some(line => line.startsWith(`${serial}\t`))) break;
    }
    shells.get(serial)?.kill(); shells.delete(serial); sizes.delete(serial); lastPackage.delete(serial);
    return { ok: true };
  }

  async function launch(data) {
    const found = await tools();
    // Explorer starts the app outside the service's job object, so it stays open after Atölye closes.
    const detached = file => { const child = spawn('explorer.exe', [file], { detached: true, stdio: 'ignore' }); child.on('error', () => {}); child.unref(); };
    if (data.app === 'emulator') {
      if (!found.emulator) throw fail('Android emülatörü bulunamadı.', 404);
      const list = await avds();
      if (!list.includes(data.avd)) throw fail('Bu adda bir sanal cihaz yok.');
      return startEmulator(found.emulator, data.avd, data.window === 'none');
    } else if (data.app === 'unity-hub' && found.unityHub) detached(found.unityHub);
    else if (data.app === 'blender' && found.blender) detached(found.blender);
    else if (data.app === 'android-studio' && found.androidStudio) detached(found.androidStudio);
    else if (data.app === 'aseprite' && found.aseprite) detached(found.aseprite);
    else throw fail('Bu uygulama bu bilgisayarda bulunamadı.', 404);
    return { ok: true };
  }

  return {
    /** İsteği karşıladıysa true döner. */
    async handle(method, url, request, response, data, json) {
      const route = url.pathname.slice('/api/screens'.length);
      if (method === 'GET' && route === '') {
        const [{ windows }, android, avdList, found] = await Promise.all([capture.request({ cmd: 'list' }), devices(), avds(), tools()]);
        const visible = windows.filter(item => item.process !== 'tevhid-atolyesi' && item.width > 1 && item.height > 1).map(item => ({ ...item, kind: kindOf(item) }));
        // An emulator window is titled "Android Emulator - Pixel_7:5554"; without one it runs only inside Atölye.
        for (const device of android) if (device.emulator) device.embedded = !visible.some(item => item.kind === 'emulator' && item.title.endsWith(`:${device.serial.slice('emulator-'.length)}`));
        json(response, 200, { windows: visible, android, avds: avdList, tools: Object.fromEntries(Object.entries(found).map(([key, value]) => [key, !!value])) });
        return true;
      }
      let match = /^\/window\/(\d+)\/stream$/.exec(route);
      if (method === 'GET' && match) { await streamWindow(request, response, Number(match[1]), url); return true; }
      match = /^\/android\/([\w.:-]+)\/stream$/.exec(route);
      if (method === 'GET' && match) { await streamAndroid(request, response, match[1], url); return true; }
      match = /^\/android\/([\w.:-]+)\/input$/.exec(route);
      if (method === 'POST' && match) { json(response, 200, await input(match[1], data)); return true; }
      if (method === 'POST' && route === '/focus') { await capture.request({ cmd: 'focus', hwnd: Number(data.hwnd) }); json(response, 200, { ok: true }); return true; }
      if (method === 'POST' && route === '/snapshot') { json(response, 201, await snapshot(data.source)); return true; }
      if (method === 'POST' && route === '/launch') { json(response, 200, await launch(data)); return true; }
      if (method === 'GET' && route === '/apks') { json(response, 200, await apks()); return true; }
      match = /^\/android\/([\w.:-]+)\/shutdown$/.exec(route);
      if (method === 'POST' && match) { json(response, 200, await shutdown(match[1])); return true; }
      match = /^\/android\/([\w.:-]+)\/(install|restart|record-start|record-stop)$/.exec(route);
      if (method === 'POST' && match) {
        const serial = match[1];
        const result = match[2] === 'install' ? await install(serial, String(data.path || ''))
          : match[2] === 'restart' ? await restartApp(serial)
          : match[2] === 'record-start' ? await startRecording(serial)
          : await stopRecording(serial, data.label);
        json(response, 200, result); return true;
      }
      return false;
    },
    installUpload,
    /** For build runs: the device list, APK install (and launch) and a screenshot. */
    devices, install, snapshot,
    /** For the read-only performance profile (perf.mjs): plain adb calls and the app in front. */
    adb, foreground,
    /** A picture of a tool for a finished task (results.mjs): its window, or the first Android device's
     * screen. null when it is not open. */
    async grab(kind) {
      if (kind === 'android') {
        const device = (await devices()).find(item => item.state === 'device');
        return device ? adb(device.serial, ['exec-out', 'screencap', '-p'], { encoding: 'buffer', timeout: 20000 }) : null;
      }
      const { windows } = await capture.request({ cmd: 'list' });
      const shown = windows.filter(item => kindOf(item) === kind && item.width > 1 && item.height > 1 && !item.minimized);
      // The Unity editor, not Unity Hub.
      const window = shown.find(item => item.process.toLowerCase() === kind) || shown[0];
      if (!window) return null;
      const frame = await capture.request({ cmd: 'png', hwnd: Number(window.hwnd) });
      return Buffer.from(frame.data, 'base64');
    },
    /** Which tools are open right now: the agents' Unity and Blender MCP need their editor running. */
    async apps() {
      const [{ windows }, android] = await Promise.all([capture.request({ cmd: 'list' }).catch(() => ({ windows: [] })), devices()]);
      const kinds = windows.map(kindOf);
      return { unity: kinds.includes('unity'), blender: kinds.includes('blender'), android: android.filter(device => device.state === 'device').map(device => device.model) };
    },
    /** Shuts down the emulators Atölye started; the job object kills any that do not answer in time. */
    close() {
      capture.stop(); for (const child of shells.values()) child.kill(); shells.clear();
      for (const [serial, recording] of recordings) { void adb(serial, ['shell', `kill -2 ${recording.pid}`], { timeout: 3000 }).catch(() => {}); recording.child.kill(); }
      recordings.clear();
      const emulators = [...owned]; owned.clear(); starting.clear();
      return Promise.all(emulators.map(serial => adb(serial, ['emu', 'kill'], { timeout: 3000 }).catch(() => {})));
    },
  };
}
