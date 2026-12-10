import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readJson, say } from './util.mjs';

// Güncelleme (2026-10-23): every release of the Workshop is a GitHub release (Installer workflow). The installed
// Workshop reads its own version (runtime/version.json, written by desktop/prepare.mjs), asks GitHub's public API
// for the latest release of the open repository (no sign-in needed) and offers "Update": the setup is downloaded
// and the desktop shell runs it in update mode, then starts the Workshop again. A source checkout has no
// version.json: no updates. When the public API cannot be reached, a signed-in GitHub CLI (`gh`) is tried instead.
// Yeniden başlat (2026-11-03): on a developer's computer, scripts/deploy-local.mjs leaves runtime/deployed.json;
// a stamp newer than the one this service started with offers a restart, which loads the new UI and service.

const run = (file, args, { timeout = 30000 } = {}) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } }, (error, stdout, stderr) => error ? reject(new Error(String(stderr || error.message).trim())) : resolve(String(stdout)));
});
const HEADERS = { Accept: 'application/vnd.github+json', 'User-Agent': 'Tevhid-AI-Atolye-updates', 'X-GitHub-Api-Version': '2022-11-28' };
/** The latest release of a public repository, from GitHub's REST API without a sign-in. */
async function latestRelease(repo) {
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`GitHub API: HTTP ${response.status}`);
  return response.json();
}
/** Downloads a release file (its browser_download_url) to `file`. */
async function downloadFile(url, file) {
  const response = await fetch(url, { headers: { 'User-Agent': HEADERS['User-Agent'] }, redirect: 'follow', signal: AbortSignal.timeout(10 * 60 * 1000) });
  if (!response.ok || !response.body) throw new Error(`GitHub download: HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
}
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
  /** `versionFile`: runtime/version.json; `gh()`: the GitHub CLI's path (only a fallback); `native`: messages to the
   *  desktop shell; `developerFile`: left by scripts/deploy-local.mjs on a developer's computer, which is never
   *  offered a release. `release(repo)` and `download(url, file)` reach GitHub without a sign-in (swapped in tests). */
  constructor({ versionFile, developerFile = null, gh, native, exec = run, release = latestRelease, download = downloadFile, now = () => Date.now(), temp = os.tmpdir(), quit = () => process.emit('SIGTERM') }) {
    Object.assign(this, { versionFile, developerFile, gh, native, exec, release, download, now, temp, quit });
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

  /** The latest release: the public API first, then a signed-in GitHub CLI when the API did not answer. */
  async latest(repo) {
    try { return await this.release(repo); } catch (publicError) {
      try { return JSON.parse(await this.exec(this.gh(), ['api', `repos/${repo}/releases/latest`])); } catch { throw publicError; }
    }
  }

  /** This Workshop's version and, when GitHub answers, the latest release. Asked again after half an hour. */
  async check({ fresh = false } = {}) {
    const own = await this.own();
    if (!own?.version || !own.repo) return { enabled: false, current: own?.version || null };
    if (this.developerFile && await readJson(this.developerFile, null)) return { enabled: false, current: own.version, developer: true, rebuilt: await this.rebuilt(), build: await this.deployed() };
    if (!fresh && this.last && this.now() - this.last.at < LOOK_AGAIN) return this.last.result;
    let result;
    try {
      const release = await this.latest(own.repo);
      const asset = (release.assets || []).find(item => SETUP.test(item.name));
      const latest = String(release.tag_name || '').replace(/^v/, '');
      result = { enabled: true, current: own.version, latest, available: !!asset && newer(latest, own.version), tag: release.tag_name, notes: String(release.body || '').slice(0, 500), error: null };
      if (asset) result.setup = { name: asset.name, url: asset.browser_download_url || null };
    } catch (error) {
      // No network, or GitHub limits the requests for a while: said quietly, asked again later.
      result = { enabled: true, current: own.version, latest: null, available: false, error: say('GitHub did not answer about updates. Check the internet connection; the Workshop asks again later.', 'GitHub güncellemeler hakkında cevap vermedi. İnternet bağlantısını denetle; Atölye daha sonra yeniden sorar.') };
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
    const viaCli = () => this.exec(this.gh(), ['release', 'download', state.tag, '-R', own.repo, '-p', '*-setup.exe', '-D', folder], { timeout: 10 * 60 * 1000 });
    if (state.setup?.url && SETUP.test(state.setup.name) && !/[\\/]/.test(state.setup.name)) {
      try { await this.download(state.setup.url, path.join(folder, state.setup.name)); } catch (error) { await viaCli().catch(() => { throw error; }); }
    } else await viaCli();
    const file = (await readdir(folder)).find(name => SETUP.test(name));
    if (!file) throw new Error(say('The setup was not downloaded.', 'Kurulum dosyası inmedi.'));
    this.native({ type: 'update-install', file: path.join(folder, file) });
    return { ok: true, version: state.latest };
  }
}
