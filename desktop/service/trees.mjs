import { mkdir, open, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Application trees: a Unity scene's hierarchy read straight from its .unity file (no editor,
// no MCP call) and a code map of the project's folders. Written as Markdown under
// .atolye/agaclar/ so any agent can read the structure instead of asking Unity for it.
// Plain file reading: no tokens. Unsaved changes in an open editor are not visible.

const MAX_NODES = 4000;
const SKIP = /^(?:Library|Temp|Logs|obj|Obj|Build|Builds|build|UserSettings|MemoryCaptures|node_modules|\.git|\.expo|\.gradle|\.utmp|\.atolye|\.vs|\.idea|\.vscode|Pods|dist)$/;
const slugify = text => String(text).toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'sahne';
const fileId = value => /fileID:\s*(-?\d+)/.exec(value || '')?.[1] || '0';
const guidOf = value => /guid:\s*([0-9a-f]{32})/.exec(value || '')?.[1] || null;

/**
 * Parses Unity's YAML scene or prefab text into a tree of GameObjects:
 * `{ name, active, components, prefab, children }`.
 */
export function parseUnityScene(text, names = new Map()) {
  const docs = new Map(), order = [];
  let doc = null, key = null;
  for (const line of String(text).split(/\r?\n/)) {
    const header = /^--- !u!(\d+) &(-?\d+)( stripped)?/.exec(line);
    if (header) { doc = { classId: header[1], id: header[2], stripped: !!header[3], type: null, fields: {}, lists: {}, mods: [] }; docs.set(doc.id, doc); order.push(doc); key = null; continue; }
    if (!doc) continue;
    if (!doc.type) { doc.type = line.replace(/:\s*$/, '').trim(); continue; }
    const item = /^(\s*)- (.*)$/.exec(line);
    if (item && key) { (doc.lists[key] ||= []).push(item[2]); continue; }
    const pair = /^(\s+)(\w+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    key = pair[2];
    if (key === 'propertyPath') doc.mods.push({ path: pair[3] });
    else if (key === 'value' && doc.mods.length && doc.mods.at(-1).value === undefined) doc.mods.at(-1).value = pair[3];
    // Keep the first value of a field: nested blocks repeat names like m_Name less often than top-level ones.
    if (!(key in doc.fields)) doc.fields[key] = pair[3];
  }
  const objects = new Map(), transforms = new Map(), components = new Map(), prefabs = new Map();
  for (const item of order) {
    if (item.type === 'GameObject') objects.set(item.id, { name: item.fields.m_Name || '?', active: item.fields.m_IsActive !== '0', components: (item.lists.m_Component || []).map(fileId) });
    else if (item.type === 'PrefabInstance') {
      const named = item.mods.find(mod => mod.path === 'm_Name')?.value;
      prefabs.set(item.id, { parent: fileId(item.fields.m_TransformParent), guid: guidOf(item.fields.m_SourcePrefab), name: named || null });
    } else if (item.type === 'Transform' || item.type === 'RectTransform') {
      transforms.set(item.id, { go: fileId(item.fields.m_GameObject), father: fileId(item.fields.m_Father), children: (item.lists.m_Children || []).map(fileId), prefab: item.stripped ? fileId(item.fields.m_PrefabInstance) : null });
    } else if (item.fields.m_GameObject) components.set(item.id, { type: item.type, script: item.type === 'MonoBehaviour' ? guidOf(item.fields.m_Script) : null });
  }
  // Objects added under a prefab instance point at its stripped transform as their father.
  const extra = new Map();
  for (const [id, transform] of transforms) if (transform.father !== '0' && transforms.get(transform.father)?.prefab) extra.set(transform.father, [...(extra.get(transform.father) || []), id]);
  let count = 0;
  const seen = new Set();
  const prefabNode = (instanceId, childIds = []) => {
    const instance = prefabs.get(instanceId);
    const file = instance?.guid && names.get(instance.guid);
    return { name: instance?.name || (file ? path.basename(file, path.extname(file)) : 'Prefab'), active: true, components: [], prefab: file || true, children: childIds.map(node).filter(Boolean) };
  };
  function node(id) {
    if (seen.has(id) || ++count > MAX_NODES) return null;
    seen.add(id);
    const transform = transforms.get(id);
    if (!transform) return null;
    if (transform.prefab) return prefabNode(transform.prefab, extra.get(id) || []);
    const object = objects.get(transform.go);
    if (!object) return null;
    const types = object.components.map(cid => components.get(cid)).filter(Boolean).map(component => component.script ? names.get(component.script) ? path.basename(names.get(component.script), '.cs') : 'MonoBehaviour' : component.type);
    return { name: object.name, active: object.active, components: types, prefab: null, children: transform.children.map(node).filter(Boolean) };
  }
  const sceneRoots = order.find(item => item.type === 'SceneRoots')?.lists.m_Roots?.map(fileId);
  const rootIds = sceneRoots?.length ? sceneRoots : [...transforms].filter(([, transform]) => transform.father === '0' && !transform.prefab).map(([id]) => id);
  const roots = rootIds.map(id => transforms.has(id) ? node(id) : prefabs.has(id) ? prefabNode(id) : null).filter(Boolean);
  // Prefab instances at the root that SceneRoots did not list (older scenes have no SceneRoots).
  if (!sceneRoots?.length) for (const [id, instance] of prefabs) if (instance.parent === '0') roots.push(prefabNode(id));
  return { roots, truncated: count > MAX_NODES, count: Math.min(count, MAX_NODES) };
}

/** Script and prefab names by GUID, from the project's .meta files (and cached packages for scripts). */
export async function guidNames(root, { budget = 60000 } = {}) {
  const names = new Map();
  const head = async file => { const handle = await open(file, 'r').catch(() => null); if (!handle) return ''; try { const buffer = Buffer.alloc(256); const { bytesRead } = await handle.read(buffer, 0, 256, 0); return buffer.subarray(0, bytesRead).toString('utf8'); } finally { await handle.close(); } };
  const queue = ['Assets', 'Packages', path.join('Library', 'PackageCache')].map(name => path.join(root, name));
  while (queue.length && budget > 0) {
    const folder = queue.shift();
    const inCache = folder.includes(`${path.sep}PackageCache`);
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const metas = [];
    for (const entry of entries) {
      if (--budget <= 0) break;
      if (entry.isDirectory()) { if (!/^(?:\.|~|Tests?$|Samples~|Documentation~)/.test(entry.name)) queue.push(path.join(folder, entry.name)); }
      else if (entry.name.endsWith('.cs.meta') || (!inCache && entry.name.endsWith('.prefab.meta'))) metas.push(path.join(folder, entry.name));
    }
    await Promise.all(metas.map(async meta => { const guid = /guid:\s*([0-9a-f]{32})/.exec(await head(meta))?.[1]; if (guid) names.set(guid, path.relative(root, meta.slice(0, -5)).replaceAll('\\', '/')); }));
  }
  return names;
}

/** Scenes in Build Settings order (with their on/off state), then the other scenes under Assets. */
export async function unityScenes(root) {
  const build = await readFile(path.join(root, 'ProjectSettings', 'EditorBuildSettings.asset'), 'utf8').catch(() => '');
  const list = [...build.replace(/\r\n/g, '\n').matchAll(/enabled:\s*(\d)\s*\n\s*path:\s*(.+?\.unity)[ \t]*$/gm)].map(match => ({ path: match[2], inBuild: true, enabled: match[1] === '1' }));
  const known = new Set(list.map(item => item.path.toLowerCase()));
  const queue = [path.join(root, 'Assets')];
  let budget = 30000;
  while (queue.length && budget > 0) {
    const folder = queue.shift();
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      if (--budget <= 0) break;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) { if (!/^(?:_Recovery|\.)/.test(entry.name)) queue.push(full); }
      else if (entry.name.endsWith('.unity')) { const relative = path.relative(root, full).replaceAll('\\', '/'); if (!known.has(relative.toLowerCase())) list.push({ path: relative, inBuild: false, enabled: false }); }
    }
  }
  return list;
}

/**
 * A folder map: each folder with its file counts by type, and the code files by name, so an
 * agent sees where things live without listing directories itself.
 */
export async function codeMap(root, { kind, depth = 5, perFolder = 25 } = {}) {
  const starts = kind === 'unity' ? ['Assets', 'Packages'] : ['app', 'src', 'components', 'assets', 'plugin', 'scripts'];
  const code = /\.(cs|js|jsx|ts|tsx|mjs|py|shader|hlsl|uss|uxml|gd)$/i;
  const lines = [];
  let budget = 20000;
  async function walk(folder, level) {
    const entries = (await readdir(folder, { withFileTypes: true }).catch(() => [])).filter(entry => !entry.name.startsWith('.') && !entry.name.endsWith('.meta')).sort((a, b) => a.name.localeCompare(b.name));
    budget -= entries.length;
    const files = entries.filter(entry => entry.isFile()), folders = entries.filter(entry => entry.isDirectory() && !SKIP.test(entry.name));
    const counts = {};
    for (const file of files) { const ext = path.extname(file.name).slice(1).toLowerCase() || 'diğer'; counts[ext] = (counts[ext] || 0) + 1; }
    const summary = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([ext, n]) => `${ext} ${n}`).join(', ');
    const indent = '  '.repeat(level);
    lines.push(`${indent}- **${path.basename(folder)}/**${summary ? ` (${summary})` : ''}`);
    const codeFiles = files.filter(file => code.test(file.name));
    for (const file of codeFiles.slice(0, perFolder)) lines.push(`${indent}  - ${file.name}`);
    if (codeFiles.length > perFolder) lines.push(`${indent}  - … ${codeFiles.length - perFolder} kod dosyası daha`);
    if (level >= depth || budget <= 0) { if (folders.length) lines.push(`${indent}  - … ${folders.length} alt klasör`); return; }
    for (const child of folders) await walk(path.join(folder, child.name), level + 1);
  }
  for (const start of starts) if (await stat(path.join(root, start)).then(item => item.isDirectory(), () => false)) await walk(path.join(root, start), 0);
  return lines;
}

const treeLines = (nodes, level = 0) => nodes.flatMap(node => [
  `${'  '.repeat(level)}- ${node.prefab ? '▣ ' : ''}${node.name}${node.active ? '' : ' (pasif)'}${node.components.length ? ` — ${node.components.join(', ')}` : ''}${typeof node.prefab === 'string' ? ` · \`${node.prefab}\`` : ''}`,
  ...treeLines(node.children, level + 1),
]);

/** Keeps one project's .atolye/agaclar/ up to date; scenes are re-read only when their file changed. */
export class Trees {
  constructor(root, kind) { Object.assign(this, { root, kind, cache: new Map(), names: null, namesAt: 0 }); }
  /** Script and prefab names; the scan takes seconds on a big project, so it is kept for 30 minutes. */
  async scriptNames() {
    if (!this.names || Date.now() - this.namesAt > 30 * 60000) {
      // Requests that arrive during the scan wait for the same scan.
      this.scanning ||= guidNames(this.root).then(names => { this.names = names; this.namesAt = Date.now(); this.cache.clear(); }).finally(() => { this.scanning = null; });
      await this.scanning;
    }
    return this.names;
  }
  get folder() { return path.join(this.root, '.atolye', 'agaclar'); }

  async scene(relative) {
    const file = path.resolve(this.root, relative);
    if (!file.toLowerCase().startsWith(path.resolve(this.root, 'Assets').toLowerCase() + path.sep) || !/\.(unity|prefab)$/i.test(file)) throw Object.assign(new Error('Unknown scene'), { status: 400 });
    const info = await stat(file);
    const cached = this.cache.get(file);
    if (cached?.mtimeMs === info.mtimeMs) return cached.tree;
    const tree = { path: relative.replaceAll('\\', '/'), ...parseUnityScene(await readFile(file, 'utf8'), await this.scriptNames()), modified: info.mtime.toISOString() };
    this.cache.set(file, { mtimeMs: info.mtimeMs, tree });
    return tree;
  }

  async overview() {
    const scenes = this.kind === 'unity' ? await unityScenes(this.root) : [];
    const written = await readdir(this.folder).catch(() => null);
    return { kind: this.kind, scenes, written: written ? written.filter(name => name.endsWith('.md')) : null, folder: this.folder };
  }

  /** Writes the trees; a file is rewritten only when its content changed, so Git stays quiet. */
  async write() {
    await mkdir(this.folder, { recursive: true });
    const files = [];
    const put = async (name, text) => {
      const target = path.join(this.folder, name);
      if (await readFile(target, 'utf8').catch(() => null) !== text) await writeFile(target, text);
      files.push(name);
    };
    const note = 'Atölye bu dosyayı projeden otomatik üretir; elle düzenleme, bir sonraki güncellemede silinir.';
    if (this.kind === 'unity') {
      for (const scene of (await unityScenes(this.root)).filter(item => item.inBuild)) {
        const tree = await this.scene(scene.path).catch(() => null);
        if (!tree) continue;
        await put(`sahne-${slugify(path.basename(scene.path, '.unity'))}.md`, [`# Sahne: ${path.basename(scene.path, '.unity')}`, '', `\`${scene.path}\`${scene.enabled ? '' : ' (derlemede kapalı)'} · ${tree.count} nesne. ${note} Kaydedilmemiş sahne değişiklikleri burada görünmez. Biçim: \`- Ad — Bileşenler\`, ▣ prefab.`, '', ...treeLines(tree.roots), ...(tree.truncated ? ['', `İlk ${MAX_NODES} nesne gösterildi.`] : []), ''].join('\n'));
      }
    }
    await put('kod-haritasi.md', ['# Kod haritası', '', `Klasörler, dosya türü sayıları ve kod dosyaları. ${note}`, '', ...await codeMap(this.root, { kind: this.kind }), ''].join('\n'));
    const scenes = files.filter(name => name.startsWith('sahne-'));
    await put('README.md', ['# Proje ağaçları', '', 'Ajanlar için: sahne yapısını veya dosya yerlerini Unity\'ye/MCP\'ye sormadan önce bu dosyalara bak. Unity açıkken kaydedilmemiş değişiklikler burada yoktur.', '',
      '- [Kod haritası](kod-haritasi.md)', ...scenes.map(name => `- [Sahne: ${name.slice(6, -3)}](${name})`), ''].join('\n'));
    return { files, folder: this.folder };
  }
}
