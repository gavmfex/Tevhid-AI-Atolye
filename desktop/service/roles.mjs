import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as toml } from 'smol-toml';
import { say } from './util.mjs';
import { RUN_MODES } from './issues.mjs';

// Agent roles: which AI does which kind of work. AI strengths change from month to month,
// so nothing here is fixed: the user edits the table in Settings and every new chat started
// "as a role" picks up the agent, model, effort and the MCP servers that role needs.
// Limiting MCP servers keeps unused tools out of the chat's context and their servers unstarted.

export const ROLE_AGENTS = ['claude', 'codex'];
// The permission modes a role chat can start with: the same values an issue run may choose.
const ROLE_MODES = RUN_MODES;
// User rule (2026-11-11): every chat the Workshop opens for a role starts with full access,
// so a Codex role chat can reach Blender and the other MCP servers without asking.
export const ROLE_FULL_ACCESS = { claude: 'bypassPermissions', codex: 'full-access' };
/** The permission mode of a role chat: an explicit choice (issue run, caller), else the role's own, else full access. */
export function rolePermissionMode(role, requested) {
  const modes = ROLE_MODES[role.agent] || [];
  if (modes.includes(requested)) return requested;
  return modes.includes(role.permissionMode) ? role.permissionMode : ROLE_FULL_ACCESS[role.agent];
}
const EFFORTS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const UNITY = ['unity', 'unitymcp', 'unity-mcp'];

export const DEFAULT_ROLES = [
  { id: 'modelleme', name: '3D modelleme', agent: 'codex', model: 'auto', effort: 'auto', mcp: ['blender'] },
  { id: 'rig', name: 'Rig ve animasyon', agent: 'codex', model: 'auto', effort: 'auto', mcp: ['blender'] },
  { id: 'kod', name: 'Kod ve Unity', agent: 'claude', model: 'auto', effort: 'auto', mcp: UNITY },
  { id: 'tasarim', name: 'Oyun tasarımı', agent: 'claude', model: 'auto', effort: 'auto', mcp: [] },
  { id: 'hata', name: 'Hata ayıklama', agent: 'claude', model: 'auto', effort: 'auto', mcp: UNITY },
];

const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Validates a role table sent by the settings screen; unknown fields are dropped. */
export function normalizeRoles(input) {
  if (!Array.isArray(input)) throw new Error(say('Roles must be a list.', 'Görevler bir liste olmalı.'));
  const seen = new Set();
  return input.slice(0, 30).map((item, index) => {
    const name = clean(item?.name, 40);
    if (!name) throw new Error(say(`Role ${index + 1} needs a name.`, `${index + 1}. görevin bir adı olmalı.`));
    let id = clean(item.id, 40).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || `rol-${index + 1}`;
    for (let n = 2; seen.has(id); n++) id = `${id.replace(/-\d+$/, '')}-${n}`;
    seen.add(id);
    return {
      id, name,
      agent: ROLE_AGENTS.includes(item.agent) ? item.agent : 'claude',
      model: clean(item.model, 80) || 'auto',
      effort: EFFORTS.includes(item.effort) ? item.effort : 'auto',
      // null = every configured server; a list = only these (matched by name, any case).
      mcp: item.mcp == null ? null : [...new Set((Array.isArray(item.mcp) ? item.mcp : []).map(name => clean(name, 80)).filter(Boolean))].slice(0, 40),
      // Optional: a role may ask for a narrower permission mode; without one its chats get full access.
      ...(ROLE_MODES[item.agent]?.includes(item.permissionMode) ? { permissionMode: item.permissionMode } : {}),
    };
  });
}

const folded = list => new Set(list.map(name => String(name).toLowerCase()));
const sameFolder = (a, b) => path.resolve(a).replaceAll('\\', '/').toLowerCase() === path.resolve(b).replaceAll('\\', '/').toLowerCase();
const readJson = async file => JSON.parse((await readFile(file, 'utf8').catch(() => '{}')).replace(/^\uFEFF/, '') || '{}');

/** The MCP servers a chat may use: the role's own list, else the Workshop-wide list. null = no limit. */
export function allowedServers(role, workshopAllow) {
  if (Array.isArray(role?.mcp)) return role.mcp;
  return Array.isArray(workshopAllow) ? workshopAllow : null;
}

/**
 * Claude: the allowed servers' definitions, read at launch from the same places Claude reads
 * (user servers, the folder's local servers in ~/.claude.json, the folder's .mcp.json). The chat
 * starts with --strict-mcp-config, so nothing else (claude.ai connectors, plugins) connects.
 */
export async function claudeServers(allow, { cwd, home }) {
  const user = await readJson(path.join(home, '.claude.json'));
  const key = Object.keys(user.projects || {}).find(item => sameFolder(item, cwd));
  const local = key ? user.projects[key] : {};
  const project = (await readJson(path.join(cwd, '.mcp.json'))).mcpServers || {};
  const allowed = folded(allow), off = folded([...(local.disabledMcpServers || []), ...(local.disabledMcpjsonServers || [])]);
  // Claude's precedence: local, then project, then user.
  const all = { ...(user.mcpServers || {}), ...project, ...(local.mcpServers || {}) };
  return Object.fromEntries(Object.entries(all).filter(([name]) => allowed.has(name.toLowerCase()) && !off.has(name.toLowerCase())));
}

/**
 * Codex: per-thread config overrides. App connectors off, and every server of the user's
 * config.toml that is not allowed switched off. Codex refuses an override for a server its
 * config does not define, so only names really in config.toml are listed.
 */
export async function codexOverrides(allow, { codexHome }) {
  let servers = {};
  try { servers = toml(await readFile(path.join(codexHome, 'config.toml'), 'utf8').catch(() => '')).mcp_servers || {}; } catch { /* An unreadable file adds nothing. */ }
  const allowed = folded(allow);
  return { 'features.apps': false, ...Object.fromEntries(Object.keys(servers).filter(name => !allowed.has(name.toLowerCase())).map(name => [`mcp_servers.${name}.enabled`, false])) };
}

/** Validates the Workshop-wide list sent by the settings screen. */
export const normalizeAllow = value => value == null ? null : [...new Set((Array.isArray(value) ? value : []).map(name => clean(name, 80)).filter(Boolean))].slice(0, 40);
