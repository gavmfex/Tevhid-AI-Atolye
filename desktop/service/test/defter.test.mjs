import test from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitInit, gitStatus, unityChecks } from '../gitinfo.mjs';
import { Trees, codeMap, parseUnityScene } from '../trees.mjs';
import { linkObsidian, obsidianVaults, writeIndex } from '../defter.mjs';
import { searchFiles, snippet } from '../search.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// Git tests need a folder outside the Workshop's own repository.
const outside = () => mkdtemp(path.join(os.tmpdir(), 'atolye-defter-'));

async function unityProject(dir) {
  await mkdir(path.join(dir, 'Assets', 'Scenes'), { recursive: true });
  await mkdir(path.join(dir, 'Assets', 'Scripts'), { recursive: true });
  await mkdir(path.join(dir, 'ProjectSettings'), { recursive: true });
  await mkdir(path.join(dir, 'Library'), { recursive: true });
  await writeFile(path.join(dir, 'Library', 'cache.bin'), 'x');
  await writeFile(path.join(dir, 'ProjectSettings', 'EditorSettings.asset'), 'EditorSettings:\n  m_SerializationMode: 2\n');
  await writeFile(path.join(dir, 'ProjectSettings', 'EditorBuildSettings.asset'), 'EditorBuildSettings:\n  m_Scenes:\n  - enabled: 1\n    path: Assets/Scenes/Ana Sahne.unity\n    guid: 1\n');
  await writeFile(path.join(dir, 'Assets', 'Scripts', 'Oyuncu.cs'), 'public class Oyuncu {}\n// Zıplama kuvveti burada\n');
  await writeFile(path.join(dir, 'Assets', 'Scripts', 'Oyuncu.cs.meta'), 'fileFormatVersion: 2\nguid: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n');
  await writeFile(path.join(dir, 'Assets', 'Dusman.prefab.meta'), 'fileFormatVersion: 2\nguid: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n');
  await writeFile(path.join(dir, 'Assets', 'Scenes', 'Ana Sahne.unity'), SCENE);
  return dir;
}

const SCENE = `%YAML 1.1
--- !u!1 &10
GameObject:
  m_Component:
  - component: {fileID: 11}
  - component: {fileID: 12}
  - component: {fileID: 13}
  m_Name: Oyuncu
  m_IsActive: 1
--- !u!4 &11
Transform:
  m_GameObject: {fileID: 10}
  m_Children:
  - {fileID: 21}
  m_Father: {fileID: 0}
--- !u!212 &12
SpriteRenderer:
  m_GameObject: {fileID: 10}
--- !u!114 &13
MonoBehaviour:
  m_GameObject: {fileID: 10}
  m_Script: {fileID: 11500000, guid: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa, type: 3}
--- !u!1 &20
GameObject:
  m_Component:
  - component: {fileID: 21}
  m_Name: Gölge
  m_IsActive: 0
--- !u!4 &21
Transform:
  m_GameObject: {fileID: 20}
  m_Children: []
  m_Father: {fileID: 11}
--- !u!1001 &30
PrefabInstance:
  m_Modification:
    m_TransformParent: {fileID: 0}
    m_Modifications:
    - target: {fileID: 1, guid: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb, type: 3}
      propertyPath: m_Name
      value: Düşman 1
  m_SourcePrefab: {fileID: 100100000, guid: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb, type: 3}
--- !u!4 &31 stripped
Transform:
  m_PrefabInstance: {fileID: 30}
--- !u!1660057539 &9223372036854775807
SceneRoots:
  m_Roots:
  - {fileID: 30}
  - {fileID: 11}
`;

test('a Unity scene file becomes a hierarchy with components, prefabs and inactive objects', () => {
  const names = new Map([['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'Assets/Scripts/Oyuncu.cs'], ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'Assets/Dusman.prefab']]);
  const { roots, count } = parseUnityScene(SCENE, names);
  assert.equal(count, 2);
  assert.deepEqual(roots.map(node => [node.name, node.prefab]), [['Düşman 1', 'Assets/Dusman.prefab'], ['Oyuncu', null]], 'SceneRoots keeps the Hierarchy order');
  assert.deepEqual(roots[1].components, ['SpriteRenderer', 'Oyuncu'], 'scripts are named by their file');
  assert.deepEqual(roots[1].children.map(node => [node.name, node.active]), [['Gölge', false]]);
});

test('trees are written once, then left alone while nothing changes', async () => {
  const dir = await unityProject(await mkdtemp(path.join(root, '.cache', 'trees-test-')));
  const trees = new Trees(dir, 'unity');
  const overview = await trees.overview();
  assert.deepEqual(overview.scenes, [{ path: 'Assets/Scenes/Ana Sahne.unity', inBuild: true, enabled: true }]);
  assert.equal(overview.written, null);
  const { files } = await trees.write();
  assert.deepEqual(files.sort(), ['README.md', 'kod-haritasi.md', 'sahne-ana-sahne.md']);
  const scene = await readFile(path.join(dir, '.atolye/agaclar/sahne-ana-sahne.md'), 'utf8');
  assert.match(scene, /- ▣ Düşman 1 · `Assets\/Dusman\.prefab`\n- Oyuncu — SpriteRenderer, Oyuncu\n {2}- Gölge \(pasif\)\n/);
  assert.match(await readFile(path.join(dir, '.atolye/agaclar/README.md'), 'utf8'), /\[Sahne: ana-sahne\]\(sahne-ana-sahne\.md\)/);
  const before = (await stat(path.join(dir, '.atolye/agaclar/kod-haritasi.md'))).mtimeMs;
  await new Promise(resolve => setTimeout(resolve, 30));
  await trees.write();
  assert.equal((await stat(path.join(dir, '.atolye/agaclar/kod-haritasi.md'))).mtimeMs, before);
  const map = (await codeMap(dir, { kind: 'unity' })).join('\n');
  assert.match(map, /- \*\*Scripts\/\*\* \(cs 1\)\n {4}- Oyuncu\.cs/);
  assert.doesNotMatch(map, /Library/);
});

test('Git: status of a project, a first commit with a fitting .gitignore, and no nested repositories', async t => {
  const identity = {
    GIT_AUTHOR_NAME: 'Studio Test', GIT_AUTHOR_EMAIL: 'studio-test@example.test',
    GIT_COMMITTER_NAME: 'Studio Test', GIT_COMMITTER_EMAIL: 'studio-test@example.test',
  };
  for (const [key, value] of Object.entries(identity)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  // Git reports the canonical path even if the runner uses a short TEMP path.
  const dir = await unityProject(await realpath(await outside()));
  assert.deepEqual(await gitStatus(dir), { repo: false, parent: null });
  assert.deepEqual(await unityChecks(dir), []);
  const started = await gitInit(dir, 'unity');
  assert.equal(started.repo, true);
  assert.equal(started.branch, 'main');
  assert.equal(started.changes.total, 0);
  assert.match(started.last.subject, /İlk sürüm/);
  assert.equal(started.initialized.wroteIgnore, true);
  const ignore = await readFile(path.join(dir, '.gitignore'), 'utf8');
  assert.match(ignore, /\/\[Ll\]ibrary\//);
  await writeFile(path.join(dir, 'Assets', 'Scripts', 'Oyuncu.cs'), 'değişti\n');
  await writeFile(path.join(dir, 'Assets', 'Yeni.cs'), 'yeni\n');
  const changed = await gitStatus(dir);
  assert.deepEqual(changed.changes, { staged: 0, modified: 1, untracked: 1, total: 2 });
  await assert.rejects(() => gitInit(dir, 'unity'), /zaten Git|already uses Git/);
  const nested = path.join(dir, 'Assets', 'Scenes');
  assert.equal((await gitStatus(nested)).repo, false, 'a folder inside a repository is not its own project');
  await assert.rejects(() => gitInit(nested, 'unity'), /başka bir Git deposunun|inside another Git/);
});

test('the notebook page links everything, and Obsidian reaches it through a link folder', async () => {
  const dir = await mkdtemp(path.join(root, '.cache', 'notebook-test-'));
  const game = path.join(dir, 'Oyun');
  await mkdir(path.join(game, '.atolye', 'bilgi'), { recursive: true });
  await mkdir(path.join(game, '.atolye', 'devir'), { recursive: true });
  await mkdir(path.join(game, 'docs'), { recursive: true });
  await writeFile(path.join(game, '.atolye/bilgi/proje-durumu.md'), '# Proje Durumu\n\n- x\n');
  await writeFile(path.join(game, '.atolye/devir/2026-10-05-1200-zipla.md'), '---\ntarih: x\n---\n\n# Devir notu: Zıplama\n');
  await writeFile(path.join(game, 'docs/GDD.md'), '# GDD\n');
  const project = { id: 'proje-oyun', title: 'Örnek Oyun', path: game };
  const index = await readFile(await writeIndex(project), 'utf8');
  assert.match(index, /^---\nproje: "Örnek Oyun"/);
  assert.match(index, /- \[Proje Durumu\]\(bilgi\/proje-durumu\.md\)/);
  assert.match(index, /- \[Devir notu: Zıplama\]\(devir\/2026-10-05-1200-zipla\.md\)/);
  assert.match(index, /`docs\/GDD\.md`/);

  const appData = path.join(dir, 'AppData');
  const vaultPath = path.join(dir, 'Kasam');
  await mkdir(path.join(appData, 'obsidian'), { recursive: true }); await mkdir(vaultPath);
  await writeFile(path.join(appData, 'obsidian', 'obsidian.json'), JSON.stringify({ vaults: { abc123: { path: vaultPath, ts: 1, open: true }, gone: { path: path.join(dir, 'yok'), ts: 2 } } }));
  const vaults = await obsidianVaults(appData);
  assert.deepEqual(vaults.map(vault => [vault.id, vault.name]), [['abc123', 'Kasam']], 'vaults whose folder is gone are skipped');
  const linked = await linkObsidian(project, vaults[0]);
  assert.equal(linked.uri, `obsidian://open?vault=abc123&file=${encodeURIComponent('Atölye/Örnek Oyun/Defter')}`);
  assert.ok((await lstat(linked.link)).isSymbolicLink(), 'a junction, nothing copied');
  assert.equal(path.resolve(await readlink(linked.link)).toLowerCase(), path.resolve(game, '.atolye').toLowerCase());
  assert.match(await readFile(path.join(linked.link, 'bilgi', 'proje-durumu.md'), 'utf8'), /Proje Durumu/);
  assert.equal((await linkObsidian(project, vaults[0])).link, linked.link, 'linking again is harmless');
  await rmLinkFolderConflict(dir, project, vaults[0]);
});

async function rmLinkFolderConflict(dir, project, vault) {
  const other = { ...project, path: path.join(dir, 'Başka') };
  await mkdir(other.path);
  await assert.rejects(() => linkObsidian(other, vault), /zaten var|already exists/, 'another project with the same name does not take over the link');
}

test('project search: Turkish case-insensitive, skips generated folders, includes the notebook', async () => {
  const dir = await unityProject(await mkdtemp(path.join(root, '.cache', 'search-test-')));
  await writeFile(path.join(dir, 'Library', 'zıplama.cs'), 'ZIPLAMA');
  await mkdir(path.join(dir, '.atolye', 'bilgi'), { recursive: true });
  await writeFile(path.join(dir, '.atolye', 'bilgi', 'karar.md'), 'Zıplama yüksekliği 2 birim.\n');
  const { hits } = await searchFiles(dir, 'ZIPLAMA');
  assert.deepEqual(hits.map(hit => [hit.path, hit.line]).sort(), [['.atolye/bilgi/karar.md', 1], ['Assets/Scripts/Oyuncu.cs', 2]]);
  assert.equal((await searchFiles(dir, 'z')).hits.length, 0, 'one letter is not a search');
  assert.equal(snippet(`${'a'.repeat(200)} hedef ${'b'.repeat(200)}`, 'hedef').length < 200, true);
});
