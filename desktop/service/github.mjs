import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';

// The user's own GitHub CLI (`gh`): the Workshop only asks who is signed in (Bağlantılar, review marks)
// and reads its own releases (Updates). Team work on GitHub was removed on 2026-10-24; no tokens here.

const GH_PATHS = ['C:\\Program Files\\GitHub CLI\\gh.exe', 'C:\\Program Files (x86)\\GitHub CLI\\gh.exe'];

const exec = (file, args, { timeout = 60000 } = {}) => new Promise((resolve, reject) => {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
  execFile(file, args, { env, windowsHide: true, timeout }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(new Error(String(stderr || error.message).trim()), { code: error.code })); else resolve(stdout);
  });
});

export class GitHub {
  /** `gh(args, options)` is swapped in tests. */
  constructor({ gh } = {}) {
    this.ghFile = () => GH_PATHS.find(file => existsSync(file)) || 'gh';
    this.gh = gh || ((args, options) => exec(this.ghFile(), args, options));
    this.user = null;
  }

  /** Whether `gh` is installed and signed in, and as whom. */
  async account() {
    try { await this.gh(['--version'], { timeout: 10000 }); } catch { return { installed: false, login: null }; }
    if (!this.user) this.user = await this.gh(['api', 'user', '--jq', '.login'], { timeout: 20000 }).then(value => value.trim() || null, () => null);
    return { installed: true, login: this.user };
  }
}
