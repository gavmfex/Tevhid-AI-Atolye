import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { say } from './util.mjs';

// A new chat can work in a separate copy of a Git repository, as Claude Code's worktree option does: its own
// folder and branch from a chosen base, so trials leave the main folder alone. Copies live in the repository's
// `.claude/worktrees` (ignored locally, not in the shared ignore file).

const run = (folder, args) => new Promise((resolve, reject) => {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  execFile('git', ['-c', 'core.quotepath=false', '-C', folder, ...args], { env, windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) reject(new Error(String(stderr || error.message).trim())); else resolve(stdout);
  });
});

/** The repository the folder belongs to, its branch and its other local branches; `{ repo: false }` outside Git. */
export async function branchesOf(folder) {
  const top = await run(folder, ['rev-parse', '--show-toplevel']).then(value => path.resolve(value.trim()), () => null);
  if (!top) return { repo: false };
  const [branch, list] = await Promise.all([
    run(folder, ['rev-parse', '--abbrev-ref', 'HEAD']).then(value => value.trim(), () => null),
    run(folder, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads']).then(value => value.split('\n').map(line => line.trim()).filter(Boolean), () => []),
  ]);
  return { repo: true, top, branch: branch === 'HEAD' ? null : branch, branches: list.slice(0, 40) };
}

const slug = text => String(text || '').toLocaleLowerCase('tr').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** A separate copy of the folder's repository on a new branch from `base`; returns its folder and branch. */
export async function addWorktree(folder, { base, name } = {}) {
  const info = await branchesOf(folder);
  if (!info.repo) throw new Error(say('This folder is not in a Git repository.', 'Bu klasör bir Git deposunda değil.'));
  const from = base && info.branches.includes(base) ? base : info.branch || 'HEAD';
  const stem = slug(name) || 'deneme';
  const root = path.join(info.top, '.claude', 'worktrees');
  let label = stem;
  for (let index = 2; await stat(path.join(root, label)).then(() => true, () => false) || info.branches.includes(`atolye/${label}`); index++) label = `${stem}-${index}`;
  await mkdir(root, { recursive: true });
  // Ignored for this repository only: the copies never show as changes in the main folder.
  const exclude = path.join((await run(info.top, ['rev-parse', '--git-common-dir']).then(value => path.resolve(info.top, value.trim()))), 'info', 'exclude');
  const ignored = await readFile(exclude, 'utf8').catch(() => '');
  if (!ignored.split(/\r?\n/).includes('/.claude/worktrees/')) { await mkdir(path.dirname(exclude), { recursive: true }); await appendFile(exclude, `${ignored && !ignored.endsWith('\n') ? '\n' : ''}/.claude/worktrees/\n`); }
  const target = path.join(root, label), branch = `atolye/${label}`;
  await run(info.top, ['worktree', 'add', '-b', branch, target, from]);
  // The chat opens in the same place inside the copy as the folder it was started from.
  const inner = path.relative(info.top, path.resolve(folder));
  const cwd = inner && !inner.startsWith('..') ? path.join(target, inner) : target;
  return { path: await stat(cwd).then(() => cwd, () => target), branch, base: from };
}
