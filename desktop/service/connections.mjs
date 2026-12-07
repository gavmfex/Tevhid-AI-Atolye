import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { parse as dotenv } from 'dotenv';
import { parse as toml } from 'smol-toml';
import { addCodexServer, removeCodexServer } from './mcp-toggle.mjs';
import { readJson, saveJson, say } from './util.mjs';

// Yapay zeka bağlantıları (2026-10-26): the person pastes a service's key on the Connections screen and the
// Workshop does the rest, so nobody edits .env, .mcp.json or config.toml by hand.
// - The key goes to the repository .env (never committed). The agents only get ATOLYE_MCP_* names (agents.mjs).
// - A service with an MCP server is written to .mcp.json (Claude) and .codex/config.toml (Codex), always as
//   a reference to the .env name, never as the key itself.
// - Nothing leaves this module with a key in it: a list says only whether one is set.

/** Services the Workshop knows. `env` are plain .env names; `mcp.header` is the .env name behind the Authorization header. */
export const CATALOG = [
  { id: 'fal', name: 'fal.ai', line: () => say('Images, video, audio and 3D', 'Görsel, video, ses ve 3D üretimi'), keyUrl: 'https://fal.ai/dashboard/keys', env: ['FAL_KEY'], mcp: { name: 'fal', url: 'https://mcp.fal.ai/mcp', header: 'ATOLYE_MCP_FAL_AUTHORIZATION' } },
  { id: 'openai', name: 'OpenAI', line: () => say('Voice assistant', 'Sesli asistan'), keyUrl: 'https://platform.openai.com/api-keys', env: ['OPENAI_API_KEY'], mcp: null },
];

const TURKISH = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
const slugOf = value => String(value || '').trim().toLowerCase().replace(/[çğıöşüâîû]/g, letter => TURKISH[letter]).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
/** A key is one printable token: no spaces, quotes or backslashes that .env would read differently. */
export function cleanKey(value) {
  const key = String(value ?? '').trim().replace(/^Bearer\s+/i, '');
  if (!/^[\x21\x23-\x5B\x5D-\x7E]{8,512}$/.test(key)) throw new Error(say('That does not look like a key. Copy it again from the service’s page, without spaces or quotes.', 'Bu bir anahtara benzemiyor. Hizmetin sayfasından boşluk ve tırnak olmadan yeniden kopyalayın.'));
  return key;
}
function cleanUrl(value) {
  let url;
  try { url = new URL(String(value ?? '').trim()); } catch { throw new Error(say('The address is not valid.', 'Adres geçerli değil.')); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error(say('Use an https:// address.', 'https:// ile başlayan bir adres kullanın.'));
  if (url.username || url.password) throw new Error(say('Leave the key out of the address; it goes in the key box.', 'Anahtarı adrese yazmayın; anahtar kutusuna girin.'));
  return url.href;
}

async function writeAtomic(file, text) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.atolye-${process.pid}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, file);
}
const readText = file => readFile(file, 'utf8').then(text => text.replace(/^﻿/, ''), error => { if (error.code === 'ENOENT') return ''; throw error; });

/** Sets (string) or removes (null) names in the repository .env, leaving every other line as it is. */
export async function updateEnv(repo, changes) {
  const text = await readText(path.join(repo, '.env'));
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text ? text.split(/\r?\n/) : [];
  if (lines.at(-1) === '') lines.pop();
  const done = new Set(), out = [];
  for (const line of lines) {
    const name = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
    if (name && Object.hasOwn(changes, name)) {
      if (done.has(name)) continue;
      done.add(name);
      if (changes[name] !== null) out.push(`${name}="${changes[name]}"`);
    } else out.push(line);
  }
  for (const [name, value] of Object.entries(changes)) if (value !== null && !done.has(name)) out.push(`${name}="${value}"`);
  await writeAtomic(path.join(repo, '.env'), out.length ? out.join(eol) + eol : '');
}

async function editJson(file, change) {
  const text = await readText(file);
  const data = text.trim() ? JSON.parse(text) : {};
  change(data);
  await writeAtomic(file, JSON.stringify(data, null, /\n( +|\t)"/.exec(text)?.[1] || 2) + '\n');
}

export class Connections {
  constructor({ repo, stateDir }) { Object.assign(this, { repo, file: path.join(stateDir, 'baglantilar.json') }); }
  async items() {
    const saved = await readJson(this.file, {});
    const custom = (Array.isArray(saved.custom) ? saved.custom : []).filter(item => item && /^[a-z0-9-]{1,30}$/.test(item.slug) && typeof item.name === 'string' && typeof item.url === 'string')
      .map(item => ({ id: `ozel-${item.slug}`, custom: true, name: item.name, line: () => new URL(item.url).host, keyUrl: null, env: [], mcp: { name: item.slug, url: item.url, header: `ATOLYE_MCP_${item.slug.replace(/-/g, '_').toUpperCase()}_AUTHORIZATION` } }));
    return [...CATALOG, ...custom];
  }
  async #json(name) {
    try { return JSON.parse((await readText(path.join(this.repo, name))) || '{}'); } catch { return {}; }
  }
  async list() {
    const env = dotenv(await readText(path.join(this.repo, '.env')));
    const claude = (await this.#json('.mcp.json')).mcpServers || {};
    const codexText = await readText(path.join(this.repo, '.codex/config.toml')).catch(() => '');
    const codex = (() => { try { return toml(codexText).mcp_servers || {}; } catch { return {}; } })();
    const set = name => !!(env[name] || (name.startsWith('ATOLYE_MCP_') && env[`MRMAK_MCP_${name.slice(11)}`]));
    return { connections: (await this.items()).map(item => {
      const placed = item.mcp ? { claude: !!claude[item.mcp.name], codex: !!codex[item.mcp.name] } : null;
      // A custom server may have no key at all; then the server entry is what makes it connected.
      const connected = item.custom ? placed.claude : [...item.env, ...(item.mcp ? [item.mcp.header] : [])].every(set);
      return { id: item.id, name: item.name, line: item.line(), keyUrl: item.keyUrl, custom: !!item.custom, connected, mcpName: item.mcp?.name ?? null,
        // A key without its server (or the reverse) can be put right by pressing Save again.
        repair: connected && !!placed && !(placed.claude && placed.codex) };
    }) };
  }
  /** Saves the key and, for a service with an MCP server, sets the server up for both agents. */
  async connect(id, { key, name, url } = {}) {
    let item = (await this.items()).find(entry => entry.id === id);
    if (!item && id === 'ozel') {
      const label = String(name ?? '').trim().slice(0, 40), slug = slugOf(label);
      if (!slug) throw new Error(say('Give it a name.', 'Bir ad verin.'));
      if (CATALOG.some(entry => entry.mcp?.name === slug)) throw new Error(say('That name is already used by a ready-made service.', 'Bu ad hazır bir hizmette kullanılıyor.'));
      const address = cleanUrl(url);
      const secret = String(key ?? '').trim() ? cleanKey(key) : null;
      const saved = await readJson(this.file, {});
      saved.custom = [...(Array.isArray(saved.custom) ? saved.custom.filter(entry => entry?.slug !== slug) : []), { slug, name: label, url: address }];
      await saveJson(this.file, saved);
      item = (await this.items()).find(entry => entry.id === `ozel-${slug}`);
      return this.#save(item, secret);
    }
    if (!item) throw new Error(say('Unknown service.', 'Bilinmeyen hizmet.'));
    // Editing a custom service keeps its address; an empty key means it needs none.
    return this.#save(item, item.custom && !String(key ?? '').trim() ? null : cleanKey(key));
  }
  async #save(item, secret) {
    const changes = Object.fromEntries(item.env.map(variable => [variable, secret]));
    if (item.mcp) changes[item.mcp.header] = secret ? `Bearer ${secret}` : null;
    await updateEnv(this.repo, changes);
    if (item.mcp) await this.#placeServer(item, !!secret);
    return { id: item.id, connected: true, check: item.mcp ? `claude:${item.mcp.name}` : null };
  }
  async #placeServer(item, withKey) {
    const { name, url, header } = item.mcp;
    await editJson(path.join(this.repo, '.mcp.json'), data => {
      data.mcpServers ||= {};
      data.mcpServers[name] = { type: 'http', url, ...(withKey ? { headers: { Authorization: `\${${header}}` } } : {}) };
    });
    // Claude asks before it uses a project server; the person pressing Save is that approval.
    await editJson(path.join(this.repo, '.claude/settings.local.json'), data => {
      const without = list => (Array.isArray(list) ? list : []).filter(entry => entry !== name);
      data.enabledMcpjsonServers = [...without(data.enabledMcpjsonServers), name];
      if (data.disabledMcpjsonServers) data.disabledMcpjsonServers = without(data.disabledMcpjsonServers);
    });
    const codexFile = path.join(this.repo, '.codex/config.toml');
    await removeCodexServer(codexFile, name);
    await addCodexServer(codexFile, name, { url, ...(withKey ? { env_http_headers: { Authorization: header } } : {}) });
  }
  async disconnect(id) {
    const item = (await this.items()).find(entry => entry.id === id);
    if (!item) throw new Error(say('Unknown service.', 'Bilinmeyen hizmet.'));
    const names = [...item.env, ...(item.mcp ? [item.mcp.header, item.mcp.header.replace('ATOLYE_MCP_', 'MRMAK_MCP_')] : [])];
    await updateEnv(this.repo, Object.fromEntries(names.map(variable => [variable, null])));
    if (item.mcp) {
      const { name } = item.mcp;
      await editJson(path.join(this.repo, '.mcp.json'), data => { if (data.mcpServers) delete data.mcpServers[name]; });
      await editJson(path.join(this.repo, '.claude/settings.local.json'), data => { if (data.enabledMcpjsonServers) data.enabledMcpjsonServers = data.enabledMcpjsonServers.filter(entry => entry !== name); });
      await removeCodexServer(path.join(this.repo, '.codex/config.toml'), name);
    }
    if (item.custom) {
      const saved = await readJson(this.file, {});
      saved.custom = (saved.custom || []).filter(entry => `ozel-${entry?.slug}` !== id);
      await saveJson(this.file, saved);
    }
    return { id, connected: false };
  }
}
