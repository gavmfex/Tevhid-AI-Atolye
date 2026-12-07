import { execFile } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { say } from './util.mjs';

// Version control at a glance: the branch, uncommitted changes and last commit of a game
// project, and a one-click start for a project that has no Git yet. Local git only; no tokens.

const run = (folder, args, { timeout = 20000 } = {}) => new Promise((resolve, reject) => {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  execFile('git', ['-c', 'core.quotepath=false', '-C', folder, ...args], { env, windowsHide: true, timeout, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(new Error(String(stderr || error.message).trim()), { code: error.code })); else resolve(stdout);
  });
});
const exists = file => stat(file).then(() => true, () => false);
const same = (a, b) => path.resolve(a).replaceAll('\\', '/').toLowerCase() === path.resolve(b).replaceAll('\\', '/').toLowerCase();

/** Files Unity, Expo and the Workshop create on every machine; none of them belongs in history. */
export const IGNORE = {
  unity: ['# Unity', '/[Ll]ibrary/', '/[Tt]emp/', '/[Oo]bj/', '/[Bb]uild/', '/[Bb]uilds/', '/[Ll]ogs/', '/[Uu]ser[Ss]ettings/', '/[Mm]emoryCaptures/', '/[Rr]ecordings/',
    '*.csproj', '*.unityproj', '*.sln', '*.slnx', '*.suo', '*.user', '*.userprefs', '*.pidb', '*.booproj', '*.svd', '*.pdb', '*.mdb', '*.opendb', '*.VC.db',
    '*.pidb.meta', '*.pdb.meta', '*.mdb.meta', 'sysinfo.txt', 'crashlytics-build.properties', '/[Aa]ssets/[Ss]treamingAssets/aa.meta', '/[Aa]ssets/[Ss]treamingAssets/aa/*',
    '*.apk', '*.aab', '*.unitypackage', '*.app', '.vs/', '.utmp/'],
  expo: ['# Expo / React Native', 'node_modules/', '.expo/', 'dist/', 'web-build/', 'android/app/build/', 'android/.gradle/', 'ios/Pods/', 'ios/build/', '*.apk', '*.aab', '*.jks', '*.keystore', '.env', '.env.local'],
  // The Workshop's files for one computer only: generated, personal or paid-job notes.
  common: ['', '# Atölye (yalnızca bu bilgisayarın dosyaları) ve işletim sistemi', '.atolye/yedek/', '.atolye/agaclar/', '.atolye/perf/', '.atolye/baglam/', '.atolye/devir/', '.atolye/oneriler/', '.atolye/uretim/', '.atolye/Defter.md', '.DS_Store', 'Thumbs.db', '*.tmp'],
};
IGNORE['react-native'] = IGNORE.expo;

/**
 * The project's own Git state, or `{ repo: false }`. A parent folder's repository does not
 * count: its history would describe some other work.
 */
export async function gitStatus(folder) {
  const top = await run(folder, ['rev-parse', '--show-toplevel'], { timeout: 8000 }).then(value => value.trim(), () => null);
  if (!top || !same(top, folder)) return { repo: false, parent: top || null };
  const [branch, porcelain, last, upstream, remotes] = await Promise.all([
    run(folder, ['rev-parse', '--abbrev-ref', 'HEAD']).then(value => value.trim(), () => null),
    run(folder, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']).catch(() => ''),
    run(folder, ['log', '-1', '--format=%h%x00%cI%x00%s']).then(value => value.trim(), () => ''),
    run(folder, ['rev-list', '--left-right', '--count', '@{u}...HEAD']).then(value => value.trim().split(/\s+/).map(Number), () => null),
    run(folder, ['remote']).then(value => value.split('\n').filter(Boolean), () => []),
  ]);
  const entries = porcelain.split('\0').filter(Boolean).filter(entry => /^[ MADRCU?!]{2} /.test(entry));
  const changes = { staged: 0, modified: 0, untracked: 0, total: entries.length };
  for (const entry of entries) {
    if (entry.startsWith('??')) changes.untracked++;
    else { if (entry[0] !== ' ') changes.staged++; if (entry[1] !== ' ') changes.modified++; }
  }
  const [hash, date, subject] = last.split('\0');
  return {
    repo: true, branch: branch === 'HEAD' ? null : branch, changes,
    files: entries.slice(0, 40).map(entry => ({ status: entry.slice(0, 2).trim() || 'M', path: entry.slice(3) })),
    last: hash ? { hash, date, subject } : null,
    upstream: upstream ? { behind: upstream[0], ahead: upstream[1] } : null, remotes,
  };
}

/** Warnings a Unity project needs before Git: text scenes and visible .meta files. */
export async function unityChecks(folder) {
  const editor = await readFile(path.join(folder, 'ProjectSettings', 'EditorSettings.asset'), 'utf8').catch(() => '');
  const warnings = [];
  const mode = /m_SerializationMode:\s*(\d)/.exec(editor)?.[1];
  if (mode && mode !== '2') warnings.push(say('Asset serialization is not "Force Text": scenes are binary and their changes cannot be read. Set it in Project Settings → Editor.', 'Varlık serileştirme "Force Text" değil: sahneler ikili olur ve değişiklikleri okunamaz. Project Settings → Editor içinden değiştirin.'));
  if (/m_ExternalVersionControlSupport:\s*Hidden/i.test(editor)) warnings.push(say('.meta files are hidden. Choose "Visible Meta Files" in Project Settings → Version Control.', '.meta dosyaları gizli. Project Settings → Version Control içinden "Visible Meta Files" seçin.'));
  return warnings;
}

/**
 * Starts Git in a project that has none: a fitting .gitignore (kept if one exists), branch
 * `main` and a first commit of everything else. Nothing is pushed anywhere.
 */
export async function gitInit(folder, kind) {
  const state = await gitStatus(folder);
  if (state.repo) throw new Error(say('This project already uses Git.', 'Bu proje zaten Git kullanıyor.'));
  if (state.parent) throw new Error(say(`This folder is inside another Git repository (${state.parent}). Start Git there or move the project.`, `Bu klasör başka bir Git deposunun içinde (${state.parent}). Git'i orada kullanın ya da projeyi taşıyın.`));
  const ignore = path.join(folder, '.gitignore');
  const wroteIgnore = !(await exists(ignore));
  if (wroteIgnore) await writeFile(ignore, [...(IGNORE[kind] || []), ...IGNORE.common, ''].join('\n'));
  await run(folder, ['init', '-b', 'main']);
  await run(folder, ['add', '-A'], { timeout: 10 * 60000 });
  const staged = (await run(folder, ['diff', '--cached', '--name-only', '-z'])).split('\0').filter(Boolean).length;
  try { await run(folder, ['commit', '-q', '-m', 'İlk sürüm (Stüdyo ile başlatıldı)'], { timeout: 10 * 60000 }); }
  catch (error) {
    // Without a Git name and e-mail the commit cannot be made; the repository stays ready for it.
    if (/user\.(name|email)|identity/i.test(error.message)) throw new Error(say('Git does not know your name yet. Run: git config --global user.name "Name" and git config --global user.email "e-mail", then commit.', 'Git henüz adınızı bilmiyor. Şunları çalıştırın: git config --global user.name "Ad" ve git config --global user.email "e-posta", sonra commit edin.'));
    throw error;
  }
  return { ...await gitStatus(folder), initialized: { files: staged, wroteIgnore } };
}
