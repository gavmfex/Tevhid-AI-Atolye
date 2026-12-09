import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { claudeBinary, codexBinary, commandPath } from './agents.mjs';
import { unityChecks } from './gitinfo.mjs';
import { detectProject } from './projects.mjs';
import { readJson, saveJson, say } from './util.mjs';

// Hazırlık (2026-10-20): "is this computer ready to work on the game?" in one list. Each check reads the
// machine or the game folder (no AI, nothing paid, nothing changed); the few that can be put right here
// (Git LFS, the name on commits) have a fix. The rest say in plain words what to do. Team work on GitHub
// was removed on 2026-10-24: GitHub is now only the person's own, optional account.
// Bağlantılar (2026-10-23): after the installer, each person connects their own accounts here. A missing
// tool has an Install button and an account a Sign in button; both open a PowerShell window where the
// person watches winget or signs in themselves. The Workshop never sees a password or a token.

// Where Blender's installer, a per-user install and Steam put it.
const BLENDER = ['C:\\Program Files\\Blender Foundation', path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Blender Foundation'), 'C:\\Program Files (x86)\\Steam\\steamapps\\common'];
const UNITY_HUB = ['C:\\Program Files\\Unity Hub\\Unity Hub.exe', path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Unity Hub', 'Unity Hub.exe'), '/Applications/Unity Hub.app'];
const run = (file, args, { cwd, timeout = 20000 } = {}) => new Promise((resolve, reject) => {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
  execFile(file, args, { cwd, env, windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => error ? reject(new Error(String(stderr || error.message).trim())) : resolve(String(stdout)));
});
const check = (group, id, title, state, detail = '', extra = {}) => ({ group, id, title, state, detail, ...extra });

// What the Install buttons install (winget package ids) and what the Sign in buttons run.
export const PACKAGES = { git: 'Git.Git', gh: 'GitHub.cli', claude: 'Anthropic.ClaudeCode', codex: 'OpenAI.Codex', 'unity-hub': 'Unity.UnityHub', blender: 'BlenderFoundation.Blender' };
const NAMES = { git: 'Git', gh: 'GitHub CLI', claude: 'Claude Code', codex: 'Codex (ChatGPT)', 'unity-hub': 'Unity Hub', blender: 'Blender' };
const SIGN_IN = {
  gh: "gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key; if ($LASTEXITCODE -eq 0) { gh auth setup-git }",
  claude: 'claude auth login',
  codex: 'codex login',
};
// On a Mac the same buttons open Terminal. Claude Code and Codex come from their makers' own installers,
// which put them in ~/.local/bin (where commandPath looks); Install then goes straight on to the sign-in in
// the browser, so one click connects the account. The rest use Homebrew when it is there, else their page.
const shell = text => `'${String(text).replaceAll("'", "'\\''")}'`;
const brewOr = (formula, page) => `if command -v brew >/dev/null 2>&1; then brew install ${formula}; else echo ${shell(say('Homebrew was not found: the download page opens.', 'Homebrew bulunamadı: indirme sayfası açılıyor.'))}; open ${page}; fi`;
const MAC_INSTALL = {
  claude: () => 'curl -fsSL https://claude.ai/install.sh | bash',
  codex: () => 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  git: () => 'xcode-select --install',
  gh: () => brewOr('gh', 'https://cli.github.com'),
  'unity-hub': () => brewOr('--cask unity-hub', 'https://unity.com/download'),
  blender: () => brewOr('--cask blender', 'https://www.blender.org/download/'),
};
const MAC_SIGN_IN = { ...SIGN_IN, gh: 'gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key && gh auth setup-git' };
const macSignIn = tool => [`echo; echo ${shell(`${NAMES[tool]}: ${say('sign in with your own account in the browser that opens.', 'açılan tarayıcıda kendi hesabınla giriş yap.')}`)}`, MAC_SIGN_IN[tool]];
function macScript(verb, tool) {
  if (verb === 'install' && Object.hasOwn(MAC_INSTALL, tool)) {
    const lines = [`echo ${shell(`${NAMES[tool]} ${say('is being installed.', 'kuruluyor.')}`)}`, MAC_INSTALL[tool]()];
    // Signed in only once the install has put the command in place.
    if (tool === 'claude' || tool === 'codex') lines.push(`if command -v ${tool} >/dev/null 2>&1; then`, ...macSignIn(tool), 'fi');
    return lines;
  }
  if (verb === 'login' && Object.hasOwn(MAC_SIGN_IN, tool)) return macSignIn(tool);
  return null;
}

/** The lines behind an Install or Sign in button (PowerShell on Windows, a shell on a Mac); null for anything else. */
export function consoleScript(action, platform = process.platform) {
  const [verb, tool] = [action.slice(0, action.indexOf('-')), action.slice(action.indexOf('-') + 1)];
  if (platform === 'darwin') return macScript(verb, tool);
  if (verb === 'install' && PACKAGES[tool]) {
    const lines = [
      `Write-Host '${NAMES[tool]} ${say('is being installed. Windows may ask for permission.', 'kuruluyor. Windows izin isteyebilir.')}' -ForegroundColor Cyan`,
      `if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Write-Host '${say('winget was not found: update "App Installer" from the Microsoft Store.', 'winget bulunamadı: Microsoft Store\'dan "Uygulama Yükleyicisi"ni güncelleyin.')}' -ForegroundColor Red; return }`,
      `winget install --id ${PACKAGES[tool]} --exact --accept-source-agreements --accept-package-agreements`,
    ];
    if (tool === 'git') lines.push('$env:Path = [Environment]::GetEnvironmentVariable(\'Path\',\'Machine\') + \';\' + [Environment]::GetEnvironmentVariable(\'Path\',\'User\')', 'git lfs install');
    return lines;
  }
  if (verb === 'login' && SIGN_IN[tool]) return [`Write-Host '${NAMES[tool]}: ${say('sign in with your own account in the browser that opens.', 'açılan tarayıcıda kendi hesabınla giriş yap.')}' -ForegroundColor Cyan`, SIGN_IN[tool]];
  return null;
}
/**
 * Opens a PowerShell window (Terminal on a Mac) the person can watch and answer. `start` gives it a console
 * of its own: the service runs without one, and a detached child would get none.
 */
function openConsole(title, lines) {
  if (process.platform === 'darwin') return openTerminal(title, lines);
  const script = [
    "[Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()",
    `$Host.UI.RawUI.WindowTitle = '${title.replaceAll("'", "''")}'`,
    // The Workshop may have started before the tool was installed: read PATH afresh.
    "$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')",
    ...lines,
    `Write-Host ''; Write-Host '${say('Done. Close this window and press Check again in the Workshop.', 'Bitti. Bu pencereyi kapatıp Stüdyo\'da Yeniden denetle\'ye bas.')}' -ForegroundColor Green`,
  ].join('\n');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const child = spawn('cmd.exe', ['/d', '/s', '/c', `"start "Tevhid AI Atölye" powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -NoExit -EncodedCommand ${encoded}"`], { windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore' });
  child.on('error', () => {});
}
/**
 * A Mac's Terminal window: the lines go in a .command file, which Terminal runs and then removes. Opened
 * from Finder the Workshop has a short PATH, so the script names where the installers and Homebrew put things.
 */
export function terminalScript(title, lines) {
  return [
    '#!/bin/zsh',
    'rm -f "$0"',
    `printf '\\033]0;%s\\007' ${shell(title)}`,
    'export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"',
    ...lines,
    `echo; echo ${shell(say('Done. Close this window and press Check again in the Workshop.', 'Bitti. Bu pencereyi kapatıp Stüdyo\'da Yeniden denetle\'ye bas.'))}`,
  ].join('\n') + '\n';
}
function openTerminal(title, lines) {
  const file = path.join(os.tmpdir(), `tevhid-atolye-${randomUUID()}.command`);
  writeFileSync(file, terminalScript(title, lines), { mode: 0o700 });
  const child = spawn('/usr/bin/open', ['-a', 'Terminal', file], { stdio: 'ignore' });
  child.on('error', () => {});
}
/** A tool installed after the Workshop started is on the registry's PATH, not yet on this process's. */
async function freshPath(exec = run) {
  if (process.platform !== 'win32') return;
  const saved = await exec('powershell.exe', ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"], { timeout: 10000 }).catch(() => '');
  const current = String(process.env.Path || process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const known = new Set(current.map(item => item.toLowerCase()));
  const added = saved.trim().split(path.delimiter).filter(item => item && !known.has(item.toLowerCase()));
  if (added.length) process.env.Path = [...current, ...added].join(path.delimiter);
}
const agentBinary = name => { try { return name === 'claude' ? claudeBinary() : codexBinary(); } catch { return null; } };
/** The newest Blender under Program Files, or the one on PATH. */
export async function findBlender(roots = BLENDER) {
  const onPath = commandPath('blender');
  if (onPath) return onPath;
  for (const root of roots) {
    const versions = (await readdir(root).catch(() => [])).filter(name => /^Blender/i.test(name)).sort().reverse();
    for (const name of versions) { const file = path.join(root, name, 'blender.exe'); if (existsSync(file)) return file; }
  }
  return null;
}

export class Readiness {
  /**
   * github: GitHub (the person's own `gh` sign-in); projects: Projects; mcp: McpInventory. `exec`, `find`,
   * `binary` (an agent's executable), `unityHub`, `open` (a console window), `refreshPath` and `platform` are swapped in tests.
   * `stateDir` keeps whether the screen was seen: until then the Workshop opens on it.
   */
  constructor({ github, projects, mcp, stateDir = null, exec = run, find = commandPath, blender = findBlender, binary = agentBinary, unityHub = async () => UNITY_HUB.find(file => existsSync(file)) || null, open = openConsole, refreshPath = () => freshPath(exec), platform = process.platform }) {
    Object.assign(this, { github, projects, mcp, exec, find, blender, binary, unityHub, open, refreshPath, platform });
    this.seenFile = stateDir ? path.join(stateDir, 'connections-seen.json') : null;
  }

  async seen() { return { seen: !this.seenFile || !!(await readJson(this.seenFile, null)) }; }
  async markSeen() { if (this.seenFile) await saveJson(this.seenFile, { at: new Date().toISOString() }); return { ok: true }; }

  /** Every check for this computer and, with a project, for that game. */
  async check(projectId = null) {
    await this.refreshPath();
    const list = [...await this.tools(), ...await this.accounts()];
    const entity = projectId ? (await this.projects.included()).find(item => item.id === projectId) : null;
    if (entity?.project?.path) list.push(...await this.game(entity));
    list.push(...await this.connections(entity));
    return { checks: list, at: new Date().toISOString(), project: entity ? { id: entity.id, title: entity.title } : null };
  }

  async version(file, args) { return this.exec(file, args, { timeout: 15000 }).then(out => out.trim().split('\n')[0], () => null); }

  async tools() {
    const list = [];
    const git = await this.version('git', ['--version']);
    list.push(check('tools', 'git', say('Git', 'Git'), git ? 'ok' : 'missing', git || say('Not installed: checkpoints, undo and the game\'s versions use Git.', 'Kurulu değil: kontrol noktaları, geri alma ve oyunun sürümleri Git kullanır.'), git ? {} : { fix: 'install-git' }));
    const lfs = git && await this.version('git', ['lfs', 'version']);
    const lfsOn = lfs && await this.exec('git', ['config', '--global', '--get', 'filter.lfs.process']).then(out => !!out.trim(), () => false);
    list.push(check('tools', 'lfs', say('Large files (Git LFS)', 'Büyük dosyalar (Git LFS)'), lfs && lfsOn ? 'ok' : 'missing',
      lfs && lfsOn ? lfs.replace(/^git-lfs\//, 'Git LFS ').split(' (')[0] : lfs ? say('Installed but not switched on for this user.', 'Kurulu ama bu kullanıcı için açılmamış.') : say('Not installed: models, pictures and sounds would arrive as small stand-in files.', 'Kurulu değil: modeller, resimler ve sesler küçük yer tutucu dosyalar olarak gelir.'),
      lfs && !lfsOn ? { fix: 'lfs' } : {}));
    if (git) {
      const login = (await this.github.account().catch(() => ({ login: null }))).login;
      const [name, email] = await Promise.all(['user.name', 'user.email'].map(key => this.exec('git', ['config', '--global', '--get', key]).then(out => out.trim(), () => '')));
      list.push(check('tools', 'git-name', say('Your name on commits', 'Kayıtlarda (commit) görünen adın'), name && email ? 'ok' : 'missing',
        name && email ? name : login ? say('Not set: Git would refuse to save a commit.', 'Ayarlanmamış: Git kaydı (commit) reddeder.') : say('Not set. Sign in to GitHub first; the name is then taken from there.', 'Ayarlanmamış. Önce GitHub\'a giriş yap; ad oradan alınır.'), !(name && email) && login ? { fix: 'git-name' } : {}));
    }
    return list;
  }

  /** The person's own accounts: Claude Code and/or Codex (signed in with a ChatGPT account), and optionally GitHub. */
  async accounts() {
    const list = [];
    const account = await this.github.account().catch(() => ({ installed: false, login: null }));
    list.push(check('accounts', 'gh', say('GitHub (optional)', 'GitHub (isteğe bağlı)'), account.login ? 'ok' : 'info',
      account.login ? say(`Signed in as ${account.login}.`, `${account.login} olarak giriş yapıldı.`) : account.installed ? say('Not signed in. Only needed to keep your own games on GitHub.', 'Giriş yapılmamış. Yalnızca oyunlarını kendi GitHub hesabında tutmak için gerekir.') : say('Not installed. Only needed to keep your own games on GitHub.', 'Kurulu değil. Yalnızca oyunlarını kendi GitHub hesabında tutmak için gerekir.'),
      account.login ? {} : { fix: account.installed ? 'login-gh' : 'install-gh', optional: true }));
    const agents = await Promise.all(['claude', 'codex'].map(async name => {
      const binary = this.find(name) ? this.binary(name) : null;
      // `claude auth status` answers JSON; `codex login status` answers with its exit code.
      const signedIn = !binary ? false : name === 'claude'
        ? await this.exec(binary.file, [...binary.args, 'auth', 'status']).then(out => JSON.parse(out).loggedIn === true, () => false)
        : await this.exec(binary.file, [...binary.args, 'login', 'status']).then(() => true, () => false);
      return { name, installed: !!binary, signedIn };
    }));
    const anyReady = agents.some(agent => agent.signedIn);
    const TITLE = { claude: say('Claude Code (Claude account)', 'Claude Code (Claude hesabı)'), codex: say('Codex (ChatGPT account)', 'Codex (ChatGPT hesabı)') };
    for (const agent of agents) {
      const state = agent.signedIn ? 'ok' : anyReady ? 'info' : 'missing';
      const detail = agent.signedIn ? say('Installed and signed in.', 'Kurulu ve giriş yapılmış.')
        : agent.installed ? say('Installed, not signed in. Sign in with your own account.', 'Kurulu, giriş yapılmamış. Kendi hesabınla giriş yap.')
          : anyReady ? say('Not installed. One agent is enough; add this one if you want it too.', 'Kurulu değil. Bir ajan yeter; bunu da istersen ekle.')
            : say('Not installed. The chats need Claude Code or Codex: install one and sign in.', 'Kurulu değil. Sohbetler için Claude Code ya da Codex gerekir: birini kur ve giriş yap.');
      list.push(check('accounts', agent.name, TITLE[agent.name], state, detail, { ...(agent.signedIn ? {} : { fix: `${agent.installed ? 'login' : 'install'}-${agent.name}` }), ...(anyReady && !agent.signedIn ? { optional: true } : {}) }));
    }
    return list;
  }

  async game(entity) {
    const list = [], folder = entity.project.path;
    const info = await detectProject(folder).catch(() => null);
    if (info?.kind === 'unity') {
      const editor = info.version && await this.projects.unityEditor(info.version).catch(() => null);
      list.push(check('game', 'unity', say(`Unity ${info.version || ''}`.trim(), `Unity ${info.version || ''}`.trim()), editor ? 'ok' : 'missing',
        editor ? say('The game\'s Unity version is installed.', 'Oyunun Unity sürümü kurulu.') : say(`Install exactly Unity ${info.version} from Unity Hub: another version changes every scene.`, `Unity Hub'dan tam olarak Unity ${info.version} sürümünü kur: başka bir sürüm bütün sahneleri değiştirir.`)));
      const warnings = await unityChecks(folder).catch(() => []);
      list.push(check('game', 'unity-settings', say('Unity settings', 'Unity ayarları'), warnings.length ? 'missing' : 'ok',
        warnings.length ? warnings.join(' ') : say('Scenes are saved as text and .meta files are visible.', 'Sahneler metin olarak kaydediliyor, .meta dosyaları görünür.')));
    }
    return list;
  }

  /** The agents' Unity and Blender connections (MCP), for any agent on this computer. */
  async connections(entity) {
    const servers = (await this.mcp.list().catch(() => null))?.servers || [];
    const ready = pattern => servers.filter(item => pattern.test(item.name) && item.enabled && ['configured', 'managed', 'approval'].includes(item.readiness));
    const list = [];
    const unity = ready(/unity/i);
    const kind = entity?.project?.kind || null;
    if (!kind || kind === 'unity') {
      const hub = await this.unityHub().catch(() => null);
      list.push(check('connections', 'unity-hub', say('Unity Hub', 'Unity Hub'), hub ? 'ok' : kind === 'unity' ? 'missing' : 'info',
        hub ? say('Installed. Unity versions are added from the Hub.', 'Kurulu. Unity sürümleri Hub\'dan eklenir.') : say('Not installed. Unity games open with the Unity version they ask for, installed from the Hub.', 'Kurulu değil. Unity oyunları istedikleri Unity sürümüyle açılır; sürüm Hub\'dan kurulur.'),
        hub ? {} : { fix: 'install-unity-hub', ...(kind === 'unity' ? {} : { optional: true }) }));
    }
    if (!kind || kind === 'unity') list.push(check('connections', 'unity-mcp', say('Agents can use Unity', 'Ajanlar Unity\'yi kullanabiliyor'), unity.length ? 'ok' : kind === 'unity' ? 'missing' : 'info',
      unity.length ? unity.map(item => `${item.name} (${item.client === 'codex' ? 'Codex' : 'Claude'})`).join(' · ') : say('No Unity connection (MCP). Add it on the MCP panel, or ask a chat to set Unity MCP up.', 'Unity bağlantısı (MCP) yok. MCP panelinden ekle ya da bir sohbetten Unity MCP kurmasını iste.'), unity.length ? {} : { fix: 'mcp' }));
    const blender = ready(/blender/i);
    const app = await this.blender().catch(() => null);
    list.push(check('connections', 'blender', say('Blender (for 3D work)', 'Blender (3B işler için)'), blender.length && app ? 'ok' : 'info',
      [app ? say('Blender is installed.', 'Blender kurulu.') : say('Blender was not found in the usual folders.', 'Blender olağan klasörlerde bulunamadı.'), blender.length ? say('Agents can use it.', 'Ajanlar kullanabiliyor.') : say('No Blender connection (MCP) for agents.', 'Ajanlar için Blender bağlantısı (MCP) yok.')].join(' '),
      { optional: true, ...(!app ? { fix: 'install-blender' } : !blender.length ? { fix: 'mcp' } : {}) }));
    return list;
  }

  /**
   * Puts right what can be put right here: Git LFS for this user, the name on commits from GitHub. Install
   * and Sign in buttons open a window instead (`opened: true`); the person finishes there and checks again.
   */
  async fix(id) {
    const lines = consoleScript(id, this.platform);
    if (lines) { this.open(`Tevhid AI Atölye · ${NAMES[id.slice(id.indexOf('-') + 1)]}`, lines); return { ok: true, opened: true }; }
    if (id === 'lfs') { await this.exec('git', ['lfs', 'install'], { timeout: 60000 }); return { ok: true }; }
    if (id === 'git-name') {
      const ghFile = this.github.ghFile();
      const user = JSON.parse(await this.exec(ghFile, ['api', 'user']));
      const name = String(user.name || user.login || '').trim();
      if (!name || !user.login) throw Object.assign(new Error(say('GitHub did not give a name. Sign in first.', 'GitHub bir ad vermedi. Önce giriş yap.')), { status: 409 });
      const current = await this.exec('git', ['config', '--global', '--get', 'user.name']).then(out => out.trim(), () => '');
      const mail = await this.exec('git', ['config', '--global', '--get', 'user.email']).then(out => out.trim(), () => '');
      if (!current) await this.exec('git', ['config', '--global', 'user.name', name]);
      if (!mail) await this.exec('git', ['config', '--global', 'user.email', `${user.id}+${user.login}@users.noreply.github.com`]);
      return { ok: true };
    }
    throw Object.assign(new Error(say('This cannot be fixed from here.', 'Bu buradan düzeltilemez.')), { status: 400 });
  }
}
