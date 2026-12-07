import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as toml, stringify as tomlText } from 'smol-toml';
import { say } from './util.mjs';

// Turns one MCP server off or on without deleting its configuration:
// - Claude user/local servers: `disabledMcpServers` in the project entries of ~/.claude.json
//   (what Claude Code's own /mcp toggle writes), under Claude's lock directory.
// - Claude project servers (.mcp.json): `disabledMcpjsonServers` in .claude/settings.local.json.
// - Codex servers: `enabled = false` in that server's [mcp_servers.<name>] table, edited in place.

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sameFolder = (a, b) => path.resolve(a).replaceAll('\\', '/').toLowerCase() === path.resolve(b).replaceAll('\\', '/').toLowerCase();
const toggle = (list, name, disabled) => { const rest = (Array.isArray(list) ? list : []).filter(item => item !== name); return disabled ? [...rest, name] : rest; };
// Claude Code's defaults for a project it has not opened yet.
const projectDefaults = { allowedTools: [], mcpContextUris: [], mcpServers: {}, enabledMcpjsonServers: [], disabledMcpjsonServers: [], hasTrustDialogAccepted: false, projectOnboardingSeenCount: 0, hasClaudeMdExternalIncludesApproved: false, hasClaudeMdExternalIncludesWarningShown: false };

async function writeAtomic(file, text) {
  const temporary = `${file}.atolye-${process.pid}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, file);
}
const indentOf = text => /\n( +|\t)"/.exec(text)?.[1] || 2;

/** Claude Code guards ~/.claude.json with a `<file>.lock` directory (proper-lockfile, 10 s stale). */
async function withClaudeLock(file, action) {
  const lock = `${file}.lock`;
  for (let attempt = 0; ; attempt++) {
    try { await mkdir(lock); break; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const age = Date.now() - await stat(lock).then(info => info.mtimeMs, () => Date.now());
      if (age > 10000) { await rm(lock, { recursive: true, force: true }); continue; }
      if (attempt > 50) throw new Error(say('Claude is updating its settings. Try again in a moment.', 'Claude ayarlarını güncelliyor. Biraz sonra tekrar deneyin.'));
      await sleep(100);
    }
  }
  try { return await action(); } finally { await rm(lock, { recursive: true, force: true }); }
}

export async function setClaudeUserServer(file, folders, name, enabled) {
  return withClaudeLock(file, async () => {
    const text = await readFile(file, 'utf8');
    const config = JSON.parse(text.replace(/^﻿/, ''));
    config.projects ||= {};
    for (const folder of folders) {
      // Older Claude versions keyed projects with backslashes; update every spelling of the folder.
      const keys = Object.keys(config.projects).filter(key => sameFolder(key, folder));
      if (!keys.length) { const key = path.resolve(folder).replaceAll('\\', '/'); config.projects[key] = { ...projectDefaults }; keys.push(key); }
      for (const key of keys) config.projects[key].disabledMcpServers = toggle(config.projects[key].disabledMcpServers, name, !enabled);
    }
    await writeAtomic(file, JSON.stringify(config, null, indentOf(text)));
    return { folders: folders.length };
  });
}

export async function setClaudeProjectServer(repo, name, enabled) {
  const file = path.join(repo, '.claude', 'settings.local.json');
  const text = await readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return '{}'; throw error; });
  const settings = JSON.parse(text.replace(/^﻿/, '') || '{}');
  settings.disabledMcpjsonServers = toggle(settings.disabledMcpjsonServers, name, !enabled);
  if (!enabled) settings.enabledMcpjsonServers = toggle(settings.enabledMcpjsonServers, name, false);
  await mkdir(path.dirname(file), { recursive: true });
  await writeAtomic(file, JSON.stringify(settings, null, indentOf(text)) + '\n');
}

export function setTomlEnabled(text, name, enabled) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const quoted = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const header = new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*(?:${quoted}|"${quoted}"|'${quoted}')\\s*\\]\\s*(?:#.*)?$`);
  const start = lines.findIndex(line => header.test(line));
  if (start < 0) throw new Error(say('This server is not defined as its own table in config.toml.', 'Bu sunucu config.toml içinde kendi tablosuyla tanımlı değil.'));
  let end = start + 1;
  while (end < lines.length && !/^\s*\[/.test(lines[end])) end++;
  const offset = lines.slice(start + 1, end).findIndex(line => /^\s*enabled\s*=/.test(line));
  if (offset >= 0) lines[start + 1 + offset] = `enabled = ${enabled}`;
  else lines.splice(start + 1, 0, `enabled = ${enabled}`);
  const result = lines.join(eol);
  const check = toml(result).mcp_servers?.[name];
  if (!check || check.enabled !== enabled) throw new Error(say('config.toml could not be updated safely.', 'config.toml güvenli biçimde güncellenemedi.'));
  return result;
}

export async function setCodexServer(file, name, enabled) {
  const text = await readFile(file, 'utf8');
  await writeAtomic(file, setTomlEnabled(text, name, enabled));
}

// ── Copying a server definition to the other agent ──
// Claude keeps user servers in ~/.claude.json `mcpServers`; Codex in [mcp_servers.<name>] of
// ~/.codex/config.toml. Only plain stdio and HTTP servers translate; values that read
// environment variables are refused rather than copied with a different meaning.

const literal = value => typeof value !== 'string' || !/\$\{|\$env:|%\w+%/i.test(value);
export function translateServer(config, target) {
  const plain = Object.fromEntries(Object.entries(config.env || {}).map(([key, value]) => [key, String(value)]));
  const values = [config.command, ...(config.args || []), config.url, ...Object.values(plain), ...Object.values(config.headers || config.http_headers || {})];
  if (!values.every(literal)) throw new Error(say('This server reads environment variables; add it to the other agent by hand.', 'Bu sunucu ortam değişkenleri kullanıyor; diğer ajana elle ekleyin.'));
  if (config.type === 'sse') throw new Error(say('Codex does not support SSE servers.', 'Codex SSE sunucularını desteklemiyor.'));
  if (config.command) {
    const args = (config.args || []).map(String);
    return target === 'codex' ? { command: String(config.command), ...(args.length ? { args } : {}), ...(Object.keys(plain).length ? { env: plain } : {}) } : { type: 'stdio', command: String(config.command), args, env: plain };
  }
  if (config.url) {
    const headers = config.headers || config.http_headers;
    return target === 'codex' ? { url: String(config.url), ...(headers && Object.keys(headers).length ? { http_headers: headers } : {}) } : { type: 'http', url: String(config.url), ...(headers && Object.keys(headers).length ? { headers } : {}) };
  }
  throw new Error(say('This server has neither a command nor an address.', 'Bu sunucunun ne komutu ne adresi var.'));
}

export async function addClaudeUserServer(file, name, config) {
  return withClaudeLock(file, async () => {
    const text = await readFile(file, 'utf8');
    const settings = JSON.parse(text.replace(/^﻿/, ''));
    settings.mcpServers ||= {};
    if (settings.mcpServers[name]) throw new Error(say(`Claude already has a server called ${name}.`, `Claude'da zaten ${name} adlı bir sunucu var.`));
    settings.mcpServers[name] = config;
    await writeAtomic(file, JSON.stringify(settings, null, indentOf(text)));
  });
}

export async function addCodexServer(file, name, config) {
  const text = await readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
  if (toml(text).mcp_servers?.[name]) throw new Error(say(`Codex already has a server called ${name}.`, `Codex'te zaten ${name} adlı bir sunucu var.`));
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const block = tomlText({ mcp_servers: { [name]: config } }).trim().replace(/\n/g, eol);
  const result = `${text.replace(/\s*$/, '')}${text.trim() ? eol + eol : ''}${block}${eol}`;
  const check = toml(result).mcp_servers?.[name];
  if (!check || (config.command && check.command !== config.command) || (config.url && check.url !== config.url)) throw new Error(say('config.toml could not be updated safely.', 'config.toml güvenli biçimde güncellenemedi.'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeAtomic(file, result);
}

/** Drops one server's table, and any sub-tables such as `.env_http_headers`, from config.toml text. */
export function removeTomlServer(text, name) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const quoted = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const own = new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*(?:${quoted}|"${quoted}"|'${quoted}')\\s*(?:\\.[^\\]]*)?\\]\\s*(?:#.*)?$`);
  const kept = []; let skipping = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) skipping = own.test(line);
    if (!skipping) kept.push(line);
  }
  const result = kept.join(eol).replace(/(\r?\n){3,}/g, eol + eol);
  if (toml(result).mcp_servers?.[name]) throw new Error(say('config.toml could not be updated safely.', 'config.toml güvenli biçimde güncellenemedi.'));
  return result;
}

export async function removeCodexServer(file, name) {
  const text = await readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (text == null || !toml(text).mcp_servers?.[name]) return;
  await writeAtomic(file, removeTomlServer(text, name));
}
