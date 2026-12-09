import { execFile } from 'node:child_process';
import { mkdtemp, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readJson, say } from './util.mjs';

// Güncelleme (2026-10-23): every push to the Workshop's atolye branch is a GitHub release (Installer
// workflow). The installed Workshop reads its own version (runtime/version.json, written by
// desktop/prepare.mjs), asks GitHub for the latest release with the person's own sign-in (the repository is
// private; teammates have read access) and offers "Update": the setup is downloaded and the desktop shell
// runs it in update mode, then starts the Workshop again. A source checkout has no version.json: no updates.
// Yeniden başlat (2026-11-03): on a developer's computer, scripts/deploy-local.mjs leaves runtime/deployed.json;
// a stamp newer than the one this service started with offers a restart, which loads the new UI and service.

const run = (file, args, { timeout = 30000 } = {}) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } }, (error, stdout, stderr) => error ? reject(new Error(String(stderr || error.message).trim())) : resolve(String(stdout)));
});
const parts = version => String(version || '').replace(/^v/, '').split('.').map(value => Number.parseInt(value, 10) || 0);
/** Whether version `a` is newer than `b` (major.minor.patch). */
export function newer(a, b) {
  const [x, y] = [parts(a), parts(b)];
  for (let index = 0; index < 3; index++) if ((x[index] || 0) !== (y[index] || 0)) return (x[index] || 0) > (y[index] || 0);
  return false;
}
const SETUP = /-setup\.exe$/i;
const LOOK_AGAIN = 30 * 60 * 1000;

export class Updates {
  /** `versionFile`: runtime/version.json; `gh()`: the GitHub CLI's path; `native`: messages to the desktop shell;
   *  `developerFile`: left by scripts/deploy-local.mjs on a developer's computer, which is never offered a release. */
  constructor({ versionFile, developerFile = null, gh, native, exec = run, now = () => Date.now(), temp = os.tmpdir(), quit = () => process.emit('SIGTERM') }) {
    Object.assign(this, { versionFile, developerFile, gh, native, exec, now, temp, quit });
    this.last = null;
    this.deployFile = path.join(path.dirname(versionFile), 'deployed.json');
    this.started = this.now();
    this.startDeploy = this.deployed();
  }

  async deployed() { return (await readJson(this.deployFile, null))?.at ?? null; }

  /** On a developer's computer: whether deploy-local copied a newer build since this service started. */
  async rebuilt() { return (await this.deployed()) !== (await this.startDeploy); }

  /** Ends the service; the desktop shell sees it stop and starts the whole Workshop again (src-tauri/src/main.rs). */
  async restart() {
    if (!this.developerFile || !await readJson(this.developerFile, null)) throw Object.assign(new Error(say('Only a developer\'s Workshop restarts this way.', 'Yalnızca geliştirici Atölyesi bu yolla yeniden başlar.')), { status: 409 });
    // The shell treats a service that stops within its first minute as broken and does not start it again.
    if (this.now() - this.started < 65000) throw Object.assign(new Error(say('The Workshop has just opened; try again in a minute.', 'Atölye yeni açıldı; bir dakika sonra tekrar dene.')), { status: 409 });
    setTimeout(() => this.quit(), 300);
    return { ok: true };
  }

  async own() { return readJson(this.versionFile, null); }

  /** This Workshop's version and, when GitHub answers, the latest release. Asked again after half an hour. */
  async check({ fresh = false } = {}) {
    const own = await this.own();
    if (!own?.version || !own.repo) return { enabled: false, current: own?.version || null };
    if (this.developerFile && await readJson(this.developerFile, null)) return { enabled: false, current: own.version, developer: true, rebuilt: await this.rebuilt(), build: await this.deployed() };
    if (!fresh && this.last && this.now() - this.last.at < LOOK_AGAIN) return this.last.result;
    let result;
    try {
      const release = JSON.parse(await this.exec(this.gh(), ['api', `repos/${own.repo}/releases/latest`]));
      const asset = (release.assets || []).find(item => SETUP.test(item.name));
      const latest = String(release.tag_name || '').replace(/^v/, '');
      result = { enabled: true, current: own.version, latest, available: !!asset && newer(latest, own.version), tag: release.tag_name, notes: String(release.body || '').slice(0, 500), error: null };
    } catch (error) {
      // No sign-in, no access to the repository or no network: said quietly, asked again later.
      result = { enabled: true, current: own.version, latest: null, available: false, error: say('GitHub did not answer about updates: sign in to GitHub on Connections, and ask for access to the Workshop repository.', 'GitHub güncellemeler hakkında cevap vermedi: Bağlantılar\'dan GitHub\'a giriş yap ve Atölye deposuna erişim iste.') };
      result.detail = String(error.message || '').slice(0, 200);
    }
    this.last = { at: this.now(), result };
    return result;
  }

  /** Downloads the newer setup and hands it to the desktop shell, which closes the Workshop and runs it. */
  async install() {
    const state = await this.check({ fresh: true });
    if (!state.available) throw Object.assign(new Error(state.error || say('There is no newer version.', 'Daha yeni bir sürüm yok.')), { status: 409 });
    const own = await this.own();
    const folder = await mkdtemp(path.join(this.temp, 'atolye-guncelleme-'));
    await this.exec(this.gh(), ['release', 'download', state.tag, '-R', own.repo, '-p', '*-setup.exe', '-D', folder], { timeout: 10 * 60 * 1000 });
    const file = (await readdir(folder)).find(name => SETUP.test(name));
    if (!file) throw new Error(say('The setup was not downloaded.', 'Kurulum dosyası inmedi.'));
    this.native({ type: 'update-install', file: path.join(folder, file) });
    return { ok: true, version: state.latest };
  }
}
