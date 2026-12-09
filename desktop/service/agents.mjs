import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { parse as parseEnv } from 'dotenv';
import { say } from './util.mjs';
import { chatInstructions } from './reply-style.mjs';

export const AGENTS = [
  { id: 'codex', label: 'Codex', color: '#88d8bf', command: 'codex', subscription: true },
  { id: 'claude', label: 'Claude Code', color: '#dba68c', command: 'claude', subscription: true },
  { id: 'kimi', label: 'Kimi', color: '#b3a3f7', command: 'kimi', subscription: true },
  { id: 'shell', label: 'PowerShell', color: '#89b7ed', command: 'powershell.exe', subscription: false },
];

export function commandPath(name, env = process.env) {
  if (path.isAbsolute(name) && existsSync(name)) return name;
  const extra = [path.join(env.APPDATA || '', 'npm'), path.join(os.homedir(), '.kimi-code', 'bin'), path.join(os.homedir(), '.local', 'bin')];
  // Opened from Finder a Mac app gets a short PATH without Homebrew's folders.
  if (process.platform === 'darwin') extra.push('/opt/homebrew/bin', '/usr/local/bin');
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.ps1', ''] : [''];
  for (const folder of [...String(env.PATH || env.Path || '').split(path.delimiter), ...extra]) {
    for (const ext of extensions) {
      const candidate = path.join(folder, name.toLowerCase().endsWith(ext) && ext ? name : name + ext);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// Codex and Claude may be installed only by their desktop apps, outside PATH; look where
// terminalCommand() looks, or the agent's button stays disabled although it would start.
const installed = (agent, env) => {
  if (commandPath(agent.command, env)) return true;
  const binary = agent.id === 'codex' ? codexBinary : agent.id === 'claude' ? claudeBinary : null;
  try { return !!binary?.(env); } catch { return false; }
};

export function inventory(env = process.env) {
  return AGENTS.map(agent => ({ ...agent, available: installed(agent, env) }));
}

// The npm CLI and the Codex desktop app each ship a codex.exe; the desktop app updates itself,
// so use whichever is newer (its default model may need the newer one).
const versionOf = file => { try { return /(\d+)\.(\d+)\.(\d+)/.exec(execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 8000, windowsHide: true }))?.slice(1).map(Number) || null; } catch { return null; } };
const newer = (a, b) => { for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index]; return false; };
let codexCache = null, claudeCache = null;
const newest = files => { let best = null; for (const file of files.filter(existsSync)) { const version = versionOf(file); if (version && (!best || newer(version, best.version))) best = { file, version }; } return best; };
const subfolders = folder => { try { return readdirSync(folder, { withFileTypes: true }).filter(item => item.isDirectory()).map(item => path.join(folder, item.name)); } catch { return []; } };

// Claude Code: the npm CLI, the native installer, the copy the Claude desktop app keeps up to
// date (%APPDATA%\Claude\claude-code\<version>\<build>\claude.exe) and WinGet
// (Anthropic.ClaudeCode, per-user or machine-wide, plus its Links shim). The newest one knows the
// newest models (an old CLI maps "opus" to an older Opus). Only files named claude.exe count, so a
// renamed old copy (claude-2.1.302-eski.exe) left beside a locked update is never picked.
export function claudeCandidates(env = process.env, home = os.homedir()) {
  const winget = root => subfolders(path.join(root, 'WinGet', 'Packages')).filter(folder => /^Anthropic\.ClaudeCode_/i.test(path.basename(folder))).map(folder => path.join(folder, 'claude.exe'));
  return [
    path.join(env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
    path.join(home, '.local', 'bin', 'claude.exe'),
    ...subfolders(path.join(env.APPDATA || '', 'Claude', 'claude-code')).flatMap(version => subfolders(version).map(build => path.join(build, 'claude.exe'))),
    ...(env.LOCALAPPDATA ? [...winget(path.join(env.LOCALAPPDATA, 'Microsoft')), path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'claude.exe')] : []),
    ...(env.ProgramFiles ? winget(env.ProgramFiles) : []),
  ];
}
const announced = new Set();
const announce = binary => {
  const line = `${binary.file}|${binary.version || ''}`;
  if (!announced.has(line)) { announced.add(line); process.stderr.write(`Claude Code: ${binary.file} (${binary.version || 'version unknown'})
`); }
  return binary;
};
/** Forget the found Claude Code (after an update or in tests). */
export function resetClaudeBinary() { claudeCache = null; }
export function claudeBinary(env = process.env, { home = os.homedir() } = {}) {
  if (claudeCache && existsSync(claudeCache.file)) return claudeCache;
  const best = newest(claudeCandidates(env, home));
  if (best) return (claudeCache = announce({ file: best.file, args: [], version: best.version.join('.') }));
  const found = commandPath('claude', env);
  if (found && !/\.(cmd|bat|ps1)$/i.test(found)) {
    const version = versionOf(found);
    const binary = announce({ file: found, args: [], ...(version ? { version: version.join('.') } : {}) });
    if (version) claudeCache = binary;
    return binary;
  }
  throw new Error(say('Claude Code is not installed on this computer.', 'Claude Code bu bilgisayarda kurulu değil.'));
}
export function codexBinary(env = process.env) {
  if (codexCache && existsSync(codexCache.file)) return codexCache;
  const candidates = [];
  const npmRoot = path.join(env.APPDATA || '', 'npm', 'node_modules', '@openai');
  const triple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const platformPackage = `codex-win32-${process.arch}`;
  for (const root of [path.join(npmRoot, 'codex', 'node_modules', '@openai', platformPackage), path.join(npmRoot, platformPackage), path.join(npmRoot, 'codex')]) {
    for (const directory of ['bin', 'codex']) candidates.push(path.join(root, 'vendor', triple, directory, 'codex.exe'));
  }
  const desktop = path.join(env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
  for (const folder of existsSync(desktop) ? readdirSync(desktop) : []) candidates.push(path.join(desktop, folder, 'codex.exe'));
  let best = null;
  for (const file of candidates.filter(existsSync)) {
    const version = versionOf(file);
    if (version && (!best || newer(version, best.version))) best = { file, version };
  }
  if (best) return (codexCache = { file: best.file, args: [], version: best.version.join('.') });
  const js = path.join(npmRoot, 'codex', 'bin', 'codex.js');
  if (existsSync(js)) return { file: process.execPath, args: [js] };
  const executable = commandPath('codex', env);
  if (executable && !/\.(cmd|bat|ps1)$/i.test(executable)) return { file: executable, args: [] };
  throw new Error(say('Codex CLI is not installed. Install it and sign in once to use the assistant.', "Codex CLI kurulu değil. Asistanı kullanmak için kurun ve bir kez oturum açın."));
}

export function terminalCommand(agent, { bypass = false, resumeId, nativeId, effort, repo, records = false } = {}) {
  if (!AGENTS.some(item => item.id === agent)) throw new Error(say('Unknown agent', 'Bilinmeyen ajan'));
  let command = commandPath(AGENTS.find(item => item.id === agent).command);
  if (agent === 'codex' || agent === 'claude') { try { const binary = agent === 'codex' ? codexBinary() : claudeBinary(); if (!binary.args.length) command = binary.file; } catch { /* Fall back to the PATH shim. */ } }
  if (!command) throw new Error(say(`${agent} is not installed on this computer`, `${agent} bu bilgisayarda kurulu değil`));
  const args = [];
  if (agent === 'codex') {
    if (resumeId) args.push('resume', resumeId);
    // Inline mode retains xterm scrollback for new and resumed conversations.
    args.push('--no-alt-screen');
    if (bypass) args.push('--dangerously-bypass-approvals-and-sandbox');
    if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
    // One line in a TOML literal string: Windows PowerShell 5.1 drops double quotes passed to programs.
    args.push('-c', `developer_instructions='${chatInstructions(repo, records).replaceAll('\n', ' ')}'`);
  } else if (agent === 'claude') {
    if (resumeId) args.push('--resume', resumeId);
    else if (nativeId) args.push('--session-id', nativeId);
    if (bypass) args.push('--dangerously-skip-permissions');
    if (effort) args.push('--effort', effort);
    args.push('--append-system-prompt', chatInstructions(repo, records));
    // Claude in Chrome connects as it does in the Claude desktop app.
    args.push('--chrome');
  } else if (agent === 'kimi') {
    if (resumeId) args.push('--session', resumeId);
    if (bypass) args.push('--yolo');
  } else {
    args.push('-NoLogo');
  }
  if (process.platform !== 'win32' || agent === 'shell') return { file: command, args };
  // An encoded PowerShell script preserves spaces, Unicode and quotes. No -NoExit:
  // after the agent exits, stale coordinator input cannot become shell commands.
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const script = `[Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); & ${[command, ...args].map(quote).join(' ')}; exit $LASTEXITCODE`;
  return { file: 'powershell.exe', args: ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')] };
}

// Headroom, a local token-compressing proxy, runs as a scheduled task on this port.
// Claude is routed through it only while its health check answers, so a stopped
// proxy never breaks a new chat. ATOLYE_HEADROOM=off turns the routing off.
const HEADROOM_URL = 'http://127.0.0.1:8787';
let headroomUp = false;
async function probeHeadroom() {
  try { headroomUp = (await fetch(`${HEADROOM_URL}/readyz`, { signal: AbortSignal.timeout(1500) })).ok; } catch { headroomUp = false; }
}
if (process.env.ATOLYE_HEADROOM !== 'off' && !process.env.NODE_TEST_CONTEXT) {
  probeHeadroom();
  setInterval(probeHeadroom, 15000).unref();
}

export function childEnvironment(repo) {
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  if (headroomUp && !env.ANTHROPIC_BASE_URL) env.ANTHROPIC_BASE_URL = HEADROOM_URL;
  // Forward only explicitly named MCP credentials. Voice and unrelated API keys
  // stay private to the service; CLI subscription authentication is unchanged.
  if (repo) {
    const values = parseEnv(readDotEnv(path.join(repo, '.env')));
    // MRMAK_MCP_* is the name from before 2026-10-23: either name reaches the agents under both.
    for (const [name, value] of Object.entries(values)) {
      const key = /^(?:ATOLYE|MRMAK)_MCP_([A-Z0-9_]+)$/.exec(name)?.[1];
      if (key) for (const alias of [`ATOLYE_MCP_${key}`, `MRMAK_MCP_${key}`]) if (!env[alias]) env[alias] = value;
    }
  }
  // Drop host-agent identity from the parent so every terminal is an independent CLI.
  for (const key of Object.keys(env)) {
    if (/^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CODEX_THREAD_ID|CODEX_TURN_ID|CODEX_SHELL|ATOLYE_TOKEN|ATOLYE_PARENT_PID)$/.test(key)) delete env[key];
  }
  return env;
}

export function readDotEnv(file) {
  try { return readFileSync(file, 'utf8'); } catch { return ''; }
}
