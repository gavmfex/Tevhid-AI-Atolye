import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { claudeBinary, claudeCandidates, resetClaudeBinary } from '../agents.mjs';

const wingetFolder = local => path.join(local, 'Microsoft', 'WinGet', 'Packages', 'Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe');

test('the WinGet copy of Claude Code is a candidate, a renamed old copy is not', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'claude-binary-'));
  const local = path.join(root, 'local');
  await mkdir(wingetFolder(local), { recursive: true });
  await mkdir(path.join(local, 'Microsoft', 'WinGet', 'Packages', 'Other.Tool_x'), { recursive: true });
  await writeFile(path.join(wingetFolder(local), 'claude.exe'), '');
  await writeFile(path.join(wingetFolder(local), 'claude-2.1.302-eski.exe'), '');
  const candidates = claudeCandidates({ APPDATA: path.join(root, 'roaming'), LOCALAPPDATA: local, ProgramFiles: path.join(root, 'pf') }, path.join(root, 'home'));
  assert.ok(candidates.includes(path.join(wingetFolder(local), 'claude.exe')));
  assert.ok(candidates.includes(path.join(local, 'Microsoft', 'WinGet', 'Links', 'claude.exe')));
  assert.ok(candidates.includes(path.join(root, 'roaming', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')), 'npm path kept');
  assert.ok(candidates.includes(path.join(root, 'home', '.local', 'bin', 'claude.exe')), 'native installer path kept');
  assert.ok(candidates.every(file => path.basename(file) === 'claude.exe'));
  assert.ok(!candidates.some(file => file.includes('Other.Tool')));
});

test('claudeBinary finds the WinGet copy with its version and logs it once', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'claude-binary-'));
  const local = path.join(root, 'local');
  await mkdir(wingetFolder(local), { recursive: true });
  // Node answers --version with a version number, as claude.exe does.
  const file = path.join(wingetFolder(local), 'claude.exe');
  await copyFile(process.execPath, file);
  const lines = [];
  const write = process.stderr.write;
  process.stderr.write = text => { lines.push(String(text)); return true; };
  t.after(() => { process.stderr.write = write; resetClaudeBinary(); });
  resetClaudeBinary();
  const env = { APPDATA: path.join(root, 'roaming'), LOCALAPPDATA: local, PATH: '' };
  const found = claudeBinary(env, { home: path.join(root, 'home') });
  claudeBinary(env, { home: path.join(root, 'home') });
  process.stderr.write = write;
  assert.equal(found.file, file);
  assert.equal(found.version, process.versions.node);
  assert.deepEqual(found.args, []);
  assert.equal(lines.filter(line => line.startsWith('Claude Code: ')).length, 1);
  assert.match(lines.find(line => line.startsWith('Claude Code: ')), new RegExp(process.versions.node.replaceAll('.', '\\.')));
});
