import { EventEmitter } from 'node:events';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { saveJson, say } from './util.mjs';

// Build → run → show the result for an included project, following the recipe saved on its card.
// A run records which source version it built and which artifact it produced, so an old build is
// never reported as success. Only the run's own process tree is ever stopped; open editors, devices
// and agent chats are left alone. Installing on a physical device needs the user's consent each run.

const execute = promisify(execFile);
const FINAL = ['succeeded', 'failed', 'cancelled'];
const KEEP = 40;
const fail = (english, turkish, status = 400) => Object.assign(new Error(say(english, turkish)), { status });
const clean = (value, limit) => typeof value === 'string' ? value.replace(/\r/g, '').trim().slice(0, limit) : '';

/** Validates a recipe from the UI; unknown fields are dropped. */
export function normalizeRecipe(value = {}) {
  const build = value.build || {}, run = value.run || {};
  const recipe = {
    build: { command: clean(build.command, 2000), output: clean(build.output, 500), timeoutMinutes: Math.min(180, Math.max(1, Number(build.timeoutMinutes) || 30)) },
    run: { target: ['none', 'android'].includes(run.target) ? run.target : 'none', serial: clean(run.serial, 80), capture: run.capture !== false, waitSeconds: Math.min(60, Math.max(0, Number(run.waitSeconds ?? 6))) },
  };
  if (recipe.build.output && (path.isAbsolute(recipe.build.output) || recipe.build.output.split(/[\\/]/).includes('..'))) throw fail('Give the output path relative to the project folder.', 'Çıktı yolunu proje klasörüne göre verin.');
  if (recipe.run.target === 'android' && !/\.apk$/i.test(recipe.build.output)) throw fail('Running on Android needs an .apk output path.', "Android'de çalıştırmak için .apk çıktı yolu gerekir.");
  if (recipe.run.serial && !/^[\w.:-]+$/.test(recipe.run.serial)) throw fail('Unknown device.', 'Bilinmeyen cihaz.');
  if (!recipe.build.command && recipe.run.target === 'none') throw fail('Add a build command or a run target.', 'Bir derleme komutu ya da çalıştırma hedefi ekleyin.');
  return recipe;
}

/** The project's source version: its own Git commit and how many files differ from it. */
export async function sourceVersion(folder) {
  const git = (...args) => execute('git', ['-C', folder, ...args], { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }).then(result => result.stdout.trim());
  const top = await git('rev-parse', '--show-toplevel').catch(() => '');
  if (!top || path.resolve(top).toLowerCase() !== path.resolve(folder).toLowerCase()) return { commit: null, changes: null, label: say('no version control', 'sürüm denetimi yok') };
  const [commit, status] = await Promise.all([git('rev-parse', '--short', 'HEAD').catch(() => null), git('status', '--porcelain').catch(() => '')]);
  const changes = status ? status.split(/\r?\n/).filter(Boolean).length : 0;
  return { commit, changes, label: commit ? `${commit}${changes ? say(` (+${changes} changes)`, ` (+${changes} değişiklik)`) : ''}` : say('no commits', 'commit yok') };
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** The few log lines that explain a failure; the full log stays in its file. */
export function errorSummary(text) {
  const lines = text.replace(/\r/g, '').split('\n').map(line => line.trimEnd()).filter(Boolean);
  const errors = lines.filter(line => /\berror\b|exception|failed|failure|hata|başarısız|cannot|not found/i.test(line) && !/^\s*at\s/.test(line));
  return [...new Set(errors.length ? errors.slice(-8) : lines.slice(-5))].map(line => line.length > 300 ? line.slice(0, 299) + '…' : line);
}

const unityBatch = command => /unity(?:\.exe)?["']?\s/i.test(command) && /-batchmode/i.test(command);
/** The file a Unity command logs to (-logFile <path>), or null (none, or '-' for its own output). */
export function unityLogFile(command) {
  const match = /-logFile\s+(?:"([^"]+)"|(\S+))/i.exec(command || '');
  const file = match?.[1] || match?.[2] || null;
  return file && file !== '-' ? file : null;
}

export class Builds extends EventEmitter {
  constructor({ workspace, projects, stateDir, device, platform = process.platform }) {
    super();
    Object.assign(this, { workspace, projects, device, platform });
    this.folder = path.join(stateDir, 'builds');
    this.file = path.join(this.folder, 'runs.json');
    this.runs = [];
    this.active = new Map();
    this.loaded = readFile(this.file, 'utf8').then(text => {
      // A run that was in progress when the service stopped did not finish.
      this.runs = JSON.parse(text).map(run => FINAL.includes(run.state) ? run : { ...run, state: 'failed', error: say('The Workshop closed during this run.', 'Bu çalıştırma sırasında Stüdyo kapandı.'), endedAt: run.endedAt || run.startedAt });
    }).catch(() => {});
  }
  save() { return mkdir(this.folder, { recursive: true }).then(() => saveJson(this.file, this.runs.slice(-KEEP))).catch(() => {}); }
  publish(run) { run.updatedAt = new Date().toISOString(); this.emit('run', run); void this.save(); }
  async list(projectId) { await this.loaded; return this.runs.filter(run => !projectId || run.projectId === projectId).slice(-10).reverse(); }
  async get(id) { await this.loaded; const run = this.runs.find(item => item.id === id); if (!run) throw fail('Build run was not found.', 'Derleme çalıştırması bulunamadı.', 404); return run; }

  async setRecipe(projectId, value) {
    const recipe = normalizeRecipe(value);
    return this.workspace.mutate(registry => {
      const entity = registry.entities.find(item => item.id === projectId && item.project?.path);
      if (!entity) throw fail('Project card was not found.', 'Proje kartı bulunamadı.');
      entity.project.recipe = recipe;
      return entity;
    });
  }

  async log(id, tail = 200) {
    const run = await this.get(id);
    const text = await readFile(run.logFile, 'utf8').catch(() => '');
    return text.split(/\r?\n/).slice(-Math.min(2000, Math.max(1, tail))).join('\n');
  }

  /** Starts a run. Physical devices need `allowDevice` from the user for this run. */
  async start(projectId, { allowDevice = false, serial } = {}) {
    await this.loaded;
    if (this.active.has(projectId)) throw fail('A build is already running for this project.', 'Bu proje için zaten bir derleme çalışıyor.', 409);
    const entity = await this.projects.card(projectId);
    const recipe = normalizeRecipe(entity.project.recipe || {});
    const root = entity.project.path;
    const run = { id: randomUUID().slice(0, 8), projectId, title: entity.title, recipe, state: 'running', stage: 'checking', startedAt: new Date().toISOString(), endedAt: null, error: null, summary: [], exitCode: null, source: null, artifact: null, device: null, screenshot: null };
    run.logFile = path.join(this.folder, `${run.id}.log`);
    const control = { cancelled: false, child: null };
    this.active.set(projectId, control);
    this.runs.push(run); this.publish(run);
    await mkdir(this.folder, { recursive: true });
    const log = createWriteStream(run.logFile, { flags: 'a' });
    const note = line => log.write(`[${new Date().toISOString().slice(11, 19)}] ${line}\n`);
    const stage = name => { run.stage = name; note(`— ${name}`); this.publish(run); if (control.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true }); };
    const finish = (state, error) => { run.state = state; run.error = error || null; run.endedAt = new Date().toISOString(); note(`= ${state}${error ? `: ${error}` : ''}`); this.publish(run); };
    void (async () => {
      try {
        stage('checking');
        run.source = await sourceVersion(root);
        note(`kaynak: ${run.source.label}`);
        let target = null;
        if (recipe.run.target === 'android') {
          const devices = (await this.device.devices()).filter(item => item.state === 'device');
          target = devices.find(item => item.serial === (serial || recipe.run.serial)) || (!(serial || recipe.run.serial) ? devices.find(item => item.emulator) || devices[0] : null);
          if (!target) throw fail('The Android device is not connected or not ready.', 'Android cihazı bağlı değil ya da hazır değil.');
          if (!target.emulator && allowDevice !== true) throw fail('Installing on a physical device needs your approval for this run.', 'Gerçek cihaza kurulum için bu çalıştırmada onayınız gerekir.');
          run.device = { serial: target.serial, model: target.model, emulator: !!target.emulator };
        }
        if (recipe.build.command && unityBatch(recipe.build.command) && await stat(path.join(root, 'Temp', 'UnityLockfile')).then(() => true, () => false))
          throw fail('Unity Editor has this project open. A batch build would need it closed; the Workshop does not close it. Build from the editor, or close it yourself and retry.', 'Unity Editor bu projeyi açık tutuyor. Toplu derleme için editörün kapanması gerekir; Stüdyo editörü kapatmaz. Editörden derleyin ya da editörü kendiniz kapatıp yeniden deneyin.');
        const output = recipe.build.output ? path.join(root, recipe.build.output) : null;
        const before = output ? await stat(output).catch(() => null) : null;
        if (recipe.build.command) {
          stage('building');
          note(`$ ${recipe.build.command}`);
          run.exitCode = await this.spawn(recipe.build.command, root, log, control, recipe.build.timeoutMinutes);
          if (control.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
          if (run.exitCode !== 0) {
            // Unity writes its own log with -logFile: the reason is there, not in the command's output.
            const unityLog = unityLogFile(recipe.build.command);
            const unityText = unityLog ? await readFile(path.resolve(root, unityLog), 'utf8').catch(() => '') : '';
            run.summary = errorSummary(unityText || await readFile(run.logFile, 'utf8').catch(() => ''));
            throw fail(`The build command failed (exit code ${run.exitCode}).`, `Derleme komutu başarısız oldu (çıkış kodu ${run.exitCode}).`);
          }
        }
        if (output) {
          const info = await stat(output).catch(() => null);
          if (!info) throw fail(`The build finished but ${recipe.build.output} was not found.`, `Derleme bitti ama ${recipe.build.output} bulunamadı.`);
          // Success means this run produced the file: an unchanged older artifact does not count.
          const fresh = !!recipe.build.command && info.mtimeMs >= Date.parse(run.startedAt) - 2000 && (!before || info.mtimeMs !== before.mtimeMs || info.size !== before.size);
          run.artifact = { path: output, size: info.size, modified: info.mtime.toISOString(), sha256: await sha256(output), fresh };
          note(`çıktı: ${output} (${info.size} bayt, ${fresh ? 'bu çalıştırmada üretildi' : 'eski'})`);
          if (recipe.build.command && !fresh) throw fail('The build finished but did not update the output; an older build is not counted as success.', 'Derleme bitti ama çıktıyı güncellemedi; eski derleme başarı sayılmaz.');
        }
        if (target) {
          stage('installing');
          const installed = await this.device.install(target.serial, output);
          run.package = installed.package || null;
          note(`kuruldu: ${installed.package || path.basename(output)}`);
          stage('launching');
          if (recipe.run.capture) {
            await new Promise(resolve => setTimeout(resolve, recipe.run.waitSeconds * 1000));
            stage('capturing');
            const shot = await this.device.snapshot({ kind: 'android', serial: target.serial, label: `${entity.title} derleme ${run.id}` });
            run.screenshot = shot.path;
          }
        }
        // Without a build command the run reuses an existing artifact; the UI says so.
        if (!recipe.build.command) run.unbuilt = true;
        finish('succeeded');
      } catch (error) {
        if (error.cancelled || control.cancelled) finish('cancelled');
        else { if (!run.summary.length) run.summary = errorSummary(error.message); finish('failed', error.message); }
      } finally {
        log.end();
        this.active.delete(projectId);
      }
    })();
    return run;
  }

  /** Stops only this run's own process tree; a device step finishes before the run stops. */
  async cancel(id) {
    const run = await this.get(id);
    const control = this.active.get(run.projectId);
    if (!control || FINAL.includes(run.state)) throw fail('This run is not running.', 'Bu çalıştırma şu anda çalışmıyor.', 409);
    control.cancelled = true;
    if (control.child?.pid) this.kill(control.child);
    return { cancelling: true };
  }

  kill(child) {
    if (this.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
  }

  spawn(command, cwd, log, control, minutes) {
    return new Promise(resolve => {
      const child = spawn(command, { cwd, shell: true, windowsHide: true, detached: this.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
      control.child = child;
      child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
      const timer = setTimeout(() => { log.write(`\n${say('Time limit reached; stopping the build.', 'Süre sınırı doldu; derleme durduruluyor.')}\n`); this.kill(child); }, minutes * 60000);
      child.on('error', error => { log.write(`${error.message}\n`); });
      child.on('close', code => { clearTimeout(timer); control.child = null; resolve(code ?? -1); });
    });
  }

  async close() {
    for (const control of this.active.values()) { control.cancelled = true; if (control.child?.pid) this.kill(control.child); }
    await this.save();
  }
}
