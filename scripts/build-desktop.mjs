// Keep build-machine paths out of the released native executable.
import { spawnSync } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const cliRoot = path.join(root, 'node_modules/@tauri-apps/cli');
const metadata = JSON.parse(await readFile(path.join(cliRoot, 'package.json'), 'utf8'));
const cli = path.join(cliRoot, metadata.bin.tauri);
const separator = '\x1f';
const flags = process.env.CARGO_ENCODED_RUSTFLAGS?.split(separator).filter(Boolean)
  ?? (process.env.RUSTFLAGS || '').split(/\s+/).filter(Boolean);
const locations = [
  [os.homedir(), '/build/home'],
  [process.env.CARGO_HOME || path.join(os.homedir(), '.cargo'), '/build/cargo'],
  [process.env.RUSTUP_HOME || path.join(os.homedir(), '.rustup'), '/build/rustup'],
  [root, '/build/atolye'],
];
for (const [location, label] of locations) {
  const absolute = await realpath(location).catch(() => path.resolve(location));
  for (const spelling of new Set([location, absolute, absolute.replaceAll('\\', '/')])) {
    flags.push(`--remap-path-prefix=${spelling}=${label}`);
  }
}
const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join(separator) };
const result = spawnSync(process.execPath, [cli, 'build', ...process.argv.slice(2)], { cwd: root, env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
