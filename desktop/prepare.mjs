import { cp, mkdir, readFile, writeFile, access, lstat, chmod, realpath, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtime = path.join(repo, '.cache', 'desktop-runtime');
const workshop = path.join(repo, '.cache', 'desktop-workshop');
const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
if (!(windows && process.arch === 'x64') && !(mac && ['arm64', 'x64'].includes(process.arch))) {
  throw new Error('Build natively on Windows x64 or macOS arm64/x64.');
}
// Clear only these generated staging directories, after verifying their resolved paths.
for (const [staging, name] of [[runtime, 'desktop-runtime'], [workshop, 'desktop-workshop']]) {
  const actual = await realpath(staging).catch(() => null);
  if (!actual) continue;
  const expected = path.join(await realpath(repo), '.cache', name);
  if (actual.toLowerCase() !== expected.toLowerCase()) throw new Error('Refusing to clear a staging directory outside this repository');
  await rm(actual, { recursive: true });
}
await mkdir(runtime, { recursive: true });
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run this step through npm run desktop:prepare.');
const run = (args, cwd) => {
  const result = spawnSync(process.execPath, [npm, ...args], { cwd, stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw new Error(`npm ${args.join(' ')} failed`);
};
const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8', windowsHide: true });
if (tracked.status !== 0) throw new Error('Build from a Git checkout of the app.');
const files = tracked.stdout.split('\0').filter(Boolean);
async function copyFile(relative, target) {
  if (!files.includes(relative)) throw new Error(`Package input must be tracked: ${relative}`);
  const source = path.join(repo, relative);
  if (!(await lstat(source)).isFile() || await realpath(source) !== path.join(await realpath(repo), relative)) {
    throw new Error(`Package input must be a regular file inside the checkout: ${relative}`);
  }
  await mkdir(path.dirname(target), { recursive: true });
  await cp(source, target);
}
run(['run', 'build'], repo);
const nodeTarget = path.join(runtime, windows ? 'node.exe' : 'node');
await cp(process.execPath, nodeTarget);
if (mac) await chmod(nodeTarget, 0o755);
const service = path.join(runtime, 'service');
for (const file of files) {
  if (!/^desktop\/service\/(?:[^/]+\.(?:mjs|json|ps1)|mobile-page\/[^/]+|tools\/[^/]+\.mjs)$/.test(file)) continue;
  await copyFile(file, path.join(service, file.slice('desktop/service/'.length)));
}
await access(path.join(service, 'main.mjs'));
await copyFile('desktop/service/assets/workshop.png', path.join(service, 'assets/workshop.png'));
run(['ci', '--omit=dev', '--no-audit', '--no-fund'], service);
await cp(path.join(repo, 'dist'), path.join(runtime, 'ui'), { recursive: true });
// Vite deliberately does not copy the enormous workspace junction. Bundle only UI assets.
await copyFile('public/assets/brand.svg', path.join(runtime, 'ui/assets/brand.svg'));
const nodeLicense = path.join(path.dirname(process.execPath), 'LICENSE');
let license;
try { license = await readFile(nodeLicense); } catch {
  const response = await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`);
  if (!response.ok) throw new Error('Could not retrieve the license for the bundled Node runtime');
  license = await response.text();
}
await writeFile(path.join(runtime, 'NODE-LICENSE.txt'), license);
await copyFile('LICENSE', path.join(runtime, 'LICENSE'));
await copyFile('THIRD_PARTY_NOTICES.md', path.join(runtime, 'THIRD_PARTY_NOTICES.md'));
if (windows) await copyFile('src-tauri/TAURI-LICENSE.txt', path.join(runtime, 'TAURI-LICENSE.txt'));
// What the installed Workshop compares with the GitHub releases to offer an update (desktop/service/updates.mjs).
// Only the release build (GitHub Actions) names the repository: a build made on a developer's own computer
// is updated by building again, so it is never offered a release.
const { productName, version } = JSON.parse(await readFile(path.join(repo, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const releases = process.env.GITHUB_ACTIONS === 'true' ? process.env.GITHUB_REPOSITORY || null : null;
await writeFile(path.join(runtime, 'version.json'), JSON.stringify({ version, repo: releases }, null, 2) + '\n');
// Start with empty user data. Bundle only the app's shared report styling and feature help.
await mkdir(path.join(workshop, 'workspace'), { recursive: true });
await writeFile(path.join(workshop, 'workspace/workspace.json'), '{"entities":[]}\n');
for (const file of [
  'workspace/_shared/report.css', 'workspace/_shared/report.js', 'workspace/_shared/examples.css',
  'desktop/coordinator.md', 'knowledge/atolye-ozellikleri.json',
]) await copyFile(file, path.join(workshop, file));
for (const folder of ['context', 'inbox', 'projects', 'processes']) await mkdir(path.join(workshop, folder), { recursive: true });
await writeFile(path.join(runtime, 'README.txt'), `${productName} runtime. Node.js and native terminal support are bundled.\n`);
console.log('Desktop runtime and empty Workshop prepared.');
