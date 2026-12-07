import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { Features } from '../features.mjs';

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'features-'));
  const repo = path.join(root, 'repo'), home = path.join(root, 'home');
  await mkdir(path.join(repo, 'knowledge'), { recursive: true });
  await writeFile(path.join(repo, 'knowledge', 'atolye-ozellikleri.json'), JSON.stringify({
    groups: [{ id: 'eklentiler', emoji: '🧩', title: 'Eklentiler', line: '', color: '#a78bfa' }, { id: 'kaliplar', emoji: '📚', title: 'Kalıplar', line: '', color: '#22c55e' }, { id: 'baglantilar', emoji: '🔌', title: 'Bağlantılar', line: '', color: '#3b82f6' }, { id: 'yardimcilar', emoji: '🛠️', title: 'Yardımcılar', line: '', color: '#f43f5e' }],
    items: [
      { id: 'yazili', group: 'eklentiler', emoji: '👀', title: 'Yazılı', line: '', added: '2026-10-01', check: 'plugin:yazili' },
      { id: 'eksik', group: 'kaliplar', emoji: '🗺️', title: 'Eksik', line: '', check: 'skill:eksik' },
      { id: 'unity', group: 'baglantilar', emoji: '🎮', title: 'Unity', line: '', check: 'mcp:unity' },
      { id: 'headroom', group: 'yardimcilar', emoji: '🗜️', title: 'Headroom', line: '', check: 'headroom' },
    ],
  }));
  await mkdir(path.join(repo, '.agents', 'skills', 'yeni-kalip'), { recursive: true });
  await writeFile(path.join(repo, '.agents', 'skills', 'yeni-kalip', 'SKILL.md'), '---\nname: yeni-kalip\ndescription: "Does a new thing."\n---\n# x\n');
  const pluginDir = path.join(home, 'plugin-yeni');
  await mkdir(path.join(pluginDir, '.claude-plugin'), { recursive: true });
  await writeFile(path.join(pluginDir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'yeni', description: 'A new plugin.' }));
  await mkdir(path.join(home, '.claude', 'plugins'), { recursive: true });
  await writeFile(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'yazili@market': [{ installPath: path.join(home, 'none'), installedAt: '2026-10-01T10:00:00Z' }],
    'yeni@market': [{ installPath: pluginDir, installedAt: '2026-10-12T10:00:00Z' }],
  } }));
  await writeFile(path.join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'yazili@market': false } }));
  const mcp = { list: async () => ({ servers: [{ name: 'unityMCP', client: 'codex', enabled: true }, { name: 'gizli', client: 'codex', enabled: true, plugin: 'x@y' }, { name: 'aseprite', client: 'claude', enabled: false }] }) };
  return { root, features: new Features({ repo, mcp, home, headroomUrl: 'http://127.0.0.1:1/readyz' }) };
}

test('written entries get their live state and new installs appear on their own', async () => {
  const { root, features } = await fixture();
  try {
    const list = await features.list();
    const byId = Object.fromEntries(list.items.map(item => [item.id, item]));
    assert.equal(byId.yazili.state, 'off');
    assert.equal(byId.eksik.state, 'missing');
    assert.equal(byId.unity.state, 'on');
    assert.equal(byId.headroom.state, 'off');
    assert.equal(byId['plugin-yeni'].auto, true);
    assert.equal(byId['plugin-yeni'].what, 'A new plugin.');
    assert.equal(byId['skill-yeni-kalip'].line, 'Does a new thing.');
    assert.equal(byId['mcp-aseprite'].state, 'off');
    assert.equal(byId['mcp-gizli'], undefined, 'servers that come with a plugin are not listed');
    assert.equal(byId['mcp-unitymcp'], undefined, 'a server covered by a written entry is not listed twice');
    assert.deepEqual(list.recent, ['plugin-yeni', 'yazili']);
    assert.equal(list.groups.find(group => group.id === 'eklentiler').count, 2);
  } finally { await rm(root, { recursive: true, force: true }); }
});
