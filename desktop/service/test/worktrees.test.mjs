import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addWorktree, branchesOf } from '../worktrees.mjs';

// A new chat in a separate copy of a Git repository: a new branch from the chosen one, in the repository's
// .claude/worktrees, ignored locally; the main folder stays as it is.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, windowsHide: true }).toString().trim();

test('a worktree chat gets its own folder and branch from the chosen base', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'worktrees-'));
  git(repo, 'init', '-b', 'main');
  await mkdir(path.join(repo, 'Assets')); await writeFile(path.join(repo, 'Assets', 'Hero.cs'), 'class Hero {}\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-m', 'ilk');
  git(repo, 'branch', 'deneme-dali');

  const info = await branchesOf(path.join(repo, 'Assets'));
  assert.equal(info.repo, true); assert.equal(info.branch, 'main'); assert.deepEqual([...info.branches].sort(), ['deneme-dali', 'main']);
  assert.equal((await branchesOf(path.dirname(root))).repo, false);

  // Started from a folder inside the repository: the chat opens in the same folder inside the copy.
  const made = await addWorktree(path.join(repo, 'Assets'), { base: 'deneme-dali', name: 'Zıplama düzeltmesi' });
  assert.equal(made.branch, 'atolye/ziplama-duzeltmesi'); assert.equal(made.base, 'deneme-dali');
  assert.equal(made.path, path.join(repo, '.claude', 'worktrees', 'ziplama-duzeltmesi', 'Assets'));
  assert.ok((await stat(path.join(made.path, 'Hero.cs'))).isFile());
  assert.equal(git(made.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'atolye/ziplama-duzeltmesi');
  assert.match(await readFile(path.join(repo, '.git', 'info', 'exclude'), 'utf8'), /^\/\.claude\/worktrees\/$/m);
  assert.equal(git(repo, 'status', '--porcelain'), '', 'the main folder shows no change');
  // The same name again gets a number.
  assert.equal((await addWorktree(repo, { name: 'Zıplama düzeltmesi' })).branch, 'atolye/ziplama-duzeltmesi-2');
});
