import path from 'node:path';
import os from 'node:os';
import { readFile, readdir } from 'node:fs/promises';
import { inventory } from './agents.mjs';

// The Features screen (Özellikler, #/ozellikler): what the Workshop has and what it uses, in plain
// Turkish. The written list lives in knowledge/atolye-ozellikleri.json; this file adds the live
// state of each entry (installed, connection on, helper running) and lists what was installed
// since but not written up yet, so a new plugin, connection or skill shows up on its own.

const LIST = path.join('knowledge', 'atolye-ozellikleri.json');
const HEADROOM = 'http://127.0.0.1:8787/readyz';
const readJson = async file => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; } };
const norm = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const day = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);

async function frontmatter(file) {
  try {
    const text = await readFile(file, 'utf8');
    const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] || '';
    const field = name => /^(['"]?)(.*)\1$/.exec((new RegExp(`^${name}:\\s*(.*)$`, 'm').exec(head)?.[1] || '').trim())?.[2] || '';
    return { name: field('name'), description: field('description') };
  } catch { return null; }
}

export class Features {
  constructor({ repo, mcp, home = os.homedir(), headroomUrl = HEADROOM }) {
    this.repo = repo; this.mcp = mcp; this.home = home; this.headroomUrl = headroomUrl;
  }

  async plugins() {
    const file = path.join(this.home, '.claude', 'plugins', 'installed_plugins.json');
    const settings = await readJson(path.join(this.home, '.claude', 'settings.json'));
    const enabled = settings?.enabledPlugins || {};
    const list = [];
    for (const [key, installs] of Object.entries((await readJson(file))?.plugins || {})) {
      const install = Array.isArray(installs) ? installs[0] : installs;
      const manifest = install?.installPath ? await readJson(path.join(install.installPath, '.claude-plugin', 'plugin.json')) : null;
      list.push({ key, name: key.split('@')[0], on: enabled[key] !== false, added: day(install?.installedAt), title: manifest?.displayName || manifest?.name || key.split('@')[0], description: manifest?.description || '' });
    }
    return list;
  }

  async skills() {
    const root = path.join(this.repo, '.agents', 'skills');
    const names = await readdir(root, { withFileTypes: true }).then(items => items.filter(item => item.isDirectory()).map(item => item.name), () => []);
    const list = [];
    for (const name of names) { const meta = await frontmatter(path.join(root, name, 'SKILL.md')); if (meta) list.push({ name, description: meta.description }); }
    return list;
  }

  async servers() {
    try { const result = await this.mcp.list(); return (result.servers || result || []).filter(item => !item.plugin); } catch { return []; }
  }

  async headroom() {
    try { return (await fetch(this.headroomUrl, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
  }

  async list() {
    const written = (await readJson(path.join(this.repo, LIST))) || { groups: [], items: [] };
    const [plugins, skills, servers, headroomUp] = await Promise.all([this.plugins(), this.skills(), this.servers(), this.headroom()]);
    const agents = inventory();
    const server = name => servers.filter(item => norm(item.name) === norm(name) || norm(item.name).startsWith(norm(name)));
    const state = check => {
      if (!check) return null;
      const [kind, name] = check.split(':');
      if (kind === 'plugin') { const found = plugins.find(item => item.name === name); return found ? (found.on ? 'on' : 'off') : 'missing'; }
      if (kind === 'skill') return skills.some(item => item.name === name) ? 'on' : 'missing';
      if (kind === 'agent') return agents.find(item => item.id === name)?.available ? 'on' : 'missing';
      if (kind === 'mcp') { const found = server(name); return !found.length ? 'missing' : found.some(item => item.enabled) ? 'on' : 'off'; }
      if (kind === 'headroom') return headroomUp ? 'on' : 'off';
      return null;
    };
    const items = (written.items || []).map(item => ({ ...item, state: state(item.check), auto: false }));
    const covered = new Set(items.map(item => item.check).filter(Boolean));
    const coveredServer = new Set(items.filter(item => item.check?.startsWith('mcp:')).flatMap(item => server(item.check.slice(4)).map(found => norm(found.name))));
    // Installed since but not written up: shown with their own (often English) description.
    for (const item of plugins) if (!covered.has(`plugin:${item.name}`)) items.push({ id: `plugin-${item.name}`, group: 'eklentiler', emoji: '🧩', title: item.title, line: item.description, what: item.description, added: item.added, check: `plugin:${item.name}`, state: item.on ? 'on' : 'off', auto: true });
    for (const item of skills) if (!covered.has(`skill:${item.name}`)) items.push({ id: `skill-${item.name}`, group: 'kaliplar', emoji: '📘', title: item.name, line: item.description, what: item.description, check: `skill:${item.name}`, state: 'on', auto: true });
    const seen = new Set();
    for (const item of servers) {
      const key = norm(item.name);
      if (coveredServer.has(key) || seen.has(key)) continue;
      seen.add(key);
      const same = servers.filter(other => norm(other.name) === key);
      items.push({ id: `mcp-${key}`, group: 'baglantilar', emoji: '🔌', title: item.name, line: [...new Set(same.map(other => other.client))].join(' · '), what: '', check: `mcp:${item.name}`, state: same.some(other => other.enabled) ? 'on' : 'off', auto: true });
    }
    const groups = (written.groups || []).map(group => ({ ...group, count: items.filter(item => item.group === group.id).length }));
    const recent = items.filter(item => item.added).sort((a, b) => b.added.localeCompare(a.added) || a.title.localeCompare(b.title, 'tr')).slice(0, 6).map(item => item.id);
    return { file: path.join(this.repo, LIST), groups, items, recent };
  }
}
