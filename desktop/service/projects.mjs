import { readFile, readdir, stat, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { say } from './util.mjs';
import { localDay } from './workspace.mjs';
import { Brain, brainFolder } from './brain.mjs';
import { collect as collectErrors } from './tools/hatalar.mjs';
import { copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const errorTool = fileURLToPath(new URL('./tools/hatalar.mjs', import.meta.url));

// Game projects live outside the Workshop repository. The user chooses which ones to
// include; each included project becomes a Workspace card whose `project` field points
// at the real folder. The card's summary step is generated here and never edits the project.

const execute = promisify(execFile);
const exists = file => stat(file).then(() => true, () => false);
const readJsonFile = file => readFile(file, 'utf8').then(JSON.parse).catch(() => null);
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const kinds = { unity: 'Unity', godot: 'Godot', expo: 'Expo', 'react-native': 'React Native', node: 'Node', folder: 'Klasör', workshop: 'Stüdyo' };
const skipFolders = /^(?:\.|appdata$|application data$|node_modules$|local settings$|start menu$|templates$|searches$|links$|contacts$|favorites$|saved games$|music$|videos$|pictures$|cookies$|recent$|sendto$|nethood$|printhood$)/i;

export async function detectProject(folder) {
  const unity = await readFile(path.join(folder, 'ProjectSettings', 'ProjectVersion.txt'), 'utf8').catch(() => null);
  if (unity) return { kind: 'unity', version: /m_EditorVersion:\s*(\S+)/.exec(unity)?.[1] || null };
  const godot = await readFile(path.join(folder, 'project.godot'), 'utf8').catch(() => null);
  if (godot) return { kind: 'godot', version: /config\/features=PackedStringArray\("([\d.]+)"/.exec(godot)?.[1] || null };
  const pkg = await readJsonFile(path.join(folder, 'package.json'));
  if (pkg) {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.expo) return { kind: 'expo', version: String(deps.expo).replace(/^[~^]/, '') };
    if (deps['react-native']) return { kind: 'react-native', version: String(deps['react-native']).replace(/^[~^]/, '') };
    return { kind: 'node', version: pkg.version || null };
  }
  return null;
}

const slugify = text => text.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'proje';
const size = bytes => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const fence = text => '```\n' + text.replace(/```/g, "'''") + '\n```';

/** Files matching `test` under `root`, breadth-first, bounded so huge Asset trees stay fast. */
async function findFiles(root, test, { limit = 25, budget = 4000, skip = /^(?:Library|Temp|Logs|obj|node_modules|\.git)$/ } = {}) {
  const found = [], queue = [root];
  while (queue.length && found.length < limit && budget > 0) {
    const folder = queue.shift();
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      if (--budget <= 0) break;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) { if (!skip.test(entry.name)) queue.push(full); }
      else if (test(entry.name) && found.length < limit) found.push(full);
    }
  }
  return found;
}

export function describe(info) {
  const label = kinds[info.kind] || info.kind;
  return info.version ? `${label} ${info.version} projesi` : `${label} projesi`;
}

async function overview(folder, info, title = path.basename(folder)) {
  const lines = [`# ${title}`, '', `- **Tür:** ${describe(info)}`, `- **Klasör:** \`${folder}\``];
  const modified = await stat(path.join(folder, info.kind === 'unity' ? 'Assets' : '.')).then(item => localDay(item.mtime), () => null);
  if (modified) lines.push(`- **Son değişiklik:** ${modified}`);
  // Only the project's own repository; a parent repository's history would mislead.
  const git = await exists(path.join(folder, '.git')) && await execute('git', ['-C', folder, 'log', '-1', '--date=short', '--format=%cd · %s'], { windowsHide: true, timeout: 5000 }).then(result => result.stdout.trim(), () => '');
  if (git) lines.push(`- **Son commit:** ${git}`);
  lines.push('', 'Bu özet Stüdyo tarafından oluşturulur; projedeki dosyalar değiştirilmez. Güncellemek için karttaki **Yenile** düğmesini kullanın.');

  if (info.kind === 'unity') {
    const assets = path.join(folder, 'Assets');
    // Build Settings order first; Unity's autosaved _Recovery copies are noise.
    const build = await readFile(path.join(folder, 'ProjectSettings', 'EditorBuildSettings.asset'), 'utf8').catch(() => '');
    const inBuild = [...build.matchAll(/enabled:\s*(\d)\s*\n\s*path:\s*(\S+\.unity)/g)].map(match => ({ path: match[2], enabled: match[1] === '1' }));
    if (inBuild.length) lines.push('', '## Derlemedeki sahneler', '', ...inBuild.map((scene, index) => `${index + 1}. \`${scene.path}\`${scene.enabled ? '' : ' (kapalı)'}`));
    const known = new Set(inBuild.map(scene => path.normalize(scene.path).toLowerCase()));
    const scenes = (await findFiles(assets, name => name.endsWith('.unity'), { skip: /^(?:_Recovery|Library|Temp|Logs|obj|node_modules|\.git)$/ })).map(file => path.relative(folder, file)).filter(file => !known.has(path.normalize(file).toLowerCase()));
    if (scenes.length) lines.push('', inBuild.length ? '## Diğer sahneler' : '## Sahneler', '', ...scenes.map(file => `- \`${file}\``));
    const manifest = await readJsonFile(path.join(folder, 'Packages', 'manifest.json'));
    const packages = Object.keys(manifest?.dependencies || {}).filter(name => !name.startsWith('com.unity.modules.'));
    if (packages.length) lines.push('', '## Paketler', '', packages.map(name => `\`${name}\``).join(' · '));
  }
  if (info.kind === 'expo' || info.kind === 'react-native' || info.kind === 'node' || info.kind === 'workshop') {
    const pkg = await readJsonFile(path.join(folder, 'package.json'));
    const scripts = Object.entries(pkg?.scripts || {}).slice(0, 12);
    if (scripts.length) lines.push('', '## Komutlar', '', ...scripts.map(([name, command]) => `- \`npm run ${name}\` → \`${command}\``));
  }
  const builds = [...await findFiles(path.join(folder, 'Builds'), name => /\.(apk|aab|exe|zip)$/i.test(name), { limit: 10 }), ...await findFiles(path.join(folder, 'android', 'app', 'build', 'outputs'), name => /\.(apk|aab)$/i.test(name), { limit: 10 })];
  if (builds.length) {
    const rows = await Promise.all(builds.map(async file => { const item = await stat(file); return `- \`${path.relative(folder, file)}\` · ${size(item.size)} · ${localDay(item.mtime)}`; }));
    lines.push('', '## Derlemeler', '', ...rows);
  }
  for (const name of ['CLAUDE.md', 'AGENTS.md', 'README.md']) {
    const text = await readFile(path.join(folder, name), 'utf8').catch(() => null);
    if (!text) continue;
    // A short excerpt: agent guides often hold very long lines.
    const excerpt = text.split(/\r?\n/).slice(0, 20).map(line => line.length > 240 ? line.slice(0, 239) + '…' : line);
    let head = excerpt.join('\n').trim();
    if (head.length > 1600) head = head.slice(0, 1599) + '…';
    lines.push('', `## ${name} (ilk satırlar)`, '', fence(head));
    break;
  }
  return lines.join('\n') + '\n';
}

export class Projects {
  constructor({ repo, workspace, home = os.homedir(), appData = process.env.APPDATA || '', programFiles = process.env.ProgramFiles || 'C:\\Program Files' }) {
    Object.assign(this, { repo, workspace, home, appData, programFiles });
  }
  async included() {
    const { entities } = await this.workspace.registry();
    return entities.filter(item => item.project?.path);
  }
  /** The Workshop itself can be a project card (kind `workshop`); its own guides are never managed by the Project Brain. */
  async workshopInfo() { return { kind: 'workshop', version: (await readJsonFile(path.join(this.repo, 'package.json')))?.version || null }; }
  isWorkshop(entity) { return entity.project?.kind === 'workshop' || samePath(entity.project.path, this.repo); }
  /** Projects found through Unity Hub's list and one level of the usual folders. */
  async candidates() {
    const found = new Map();
    const add = (folder, info, extra = {}) => { const key = path.resolve(folder).toLowerCase(); if (!found.has(key)) found.set(key, { path: path.resolve(folder), name: path.basename(folder), ...info, ...extra }); };
    const hub = await readJsonFile(path.join(this.appData, 'UnityHub', 'projects-v1.json'));
    for (const item of Object.values(hub?.data || {})) {
      if (!item?.path || !(await exists(path.join(item.path, 'ProjectSettings')))) continue;
      const info = await detectProject(item.path);
      add(item.path, info || { kind: 'unity', version: item.version || null }, { buildTarget: item.buildTarget || null });
    }
    const roots = [this.home, ...['Desktop', 'Documents', 'Unity Projects', path.join('OneDrive', 'Desktop'), path.join('OneDrive', 'Documents')].map(name => path.join(this.home, name))];
    for (const root of roots) {
      const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
      for (const entry of entries.slice(0, 300)) {
        if (!entry.isDirectory() || skipFolders.test(entry.name)) continue;
        const folder = path.join(root, entry.name);
        if (samePath(folder, this.repo)) continue;
        const info = await detectProject(folder);
        if (info && info.kind !== 'node') add(folder, info);
      }
    }
    const included = await this.included();
    const list = await Promise.all([...found.values()].map(async item => ({
      ...item, label: describe(item),
      modified: await stat(path.join(item.path, item.kind === 'unity' ? 'Assets' : '.')).then(value => value.mtime.toISOString(), () => null),
      cardId: included.find(entity => samePath(entity.project.path, item.path))?.id || null,
    })));
    // The Workshop comes first; the folder scan skips it.
    const workshop = await this.workshopInfo();
    list.unshift({ path: this.repo, name: 'Stüdyo', ...workshop, label: describe(workshop), modified: null, cardId: included.find(entity => samePath(entity.project.path, this.repo))?.id || null });
    // Included projects stay listed even when they live somewhere the scan does not reach.
    for (const entity of included) if (!list.some(item => item.cardId === entity.id) && !samePath(entity.project.path, this.repo)) list.push({ path: entity.project.path, name: entity.title, kind: entity.project.kind, version: entity.project.version, label: describe(entity.project), modified: null, cardId: entity.id });
    return [list[0], ...list.slice(1).sort((a, b) => String(b.modified).localeCompare(String(a.modified)))];
  }
  async include(folder) {
    if (typeof folder !== 'string' || !folder.trim()) throw new Error(say('Choose a project folder.', 'Bir proje klasörü seçin.'));
    folder = path.resolve(folder.trim());
    if (!(await stat(folder).then(item => item.isDirectory(), () => false))) throw new Error(say('That folder does not exist.', 'Bu klasör bulunamadı.'));
    const workshop = samePath(folder, this.repo);
    const existing = (await this.included()).find(entity => samePath(entity.project.path, folder));
    if (existing) return existing;
    const info = workshop ? await this.workshopInfo() : await detectProject(folder) || { kind: 'folder', version: null };
    const { entities } = await this.workspace.registry();
    const base = workshop ? 'atolye' : slugify(path.basename(folder));
    let slug = base; for (let index = 2; entities.some(item => item.id === `proje-${slug}`); index++) slug = `${base}-${index}`;
    const entity = {
      id: `proje-${slug}`, title: workshop ? 'Stüdyo' : path.basename(folder), description: describe(info), type: 'standalone', category: 'game',
      created: localDay(), updated: localDay(), folder: `projeler/${slug}`, steps: [{ name: 'Proje özeti', path: 'ozet.md' }],
      status: 'active', project: { path: folder, kind: info.kind, version: info.version },
    };
    await this.writeOverview(entity);
    return this.workspace.mutate(registry => {
      const duplicate = registry.entities.find(item => item.project?.path && samePath(item.project.path, folder));
      if (duplicate) return duplicate;
      registry.entities.push(entity); return entity;
    });
  }
  async writeOverview(entity) {
    const target = path.join(this.repo, 'workspace', entity.folder);
    await mkdir(target, { recursive: true });
    await writeFile(path.join(target, 'ozet.md'), await overview(entity.project.path, entity.project, entity.title));
  }
  async card(id) {
    const entity = (await this.included()).find(item => item.id === id);
    if (!entity) throw new Error(say('Project card was not found.', 'Proje kartı bulunamadı.'));
    return entity;
  }
  async refresh(id) {
    const entity = await this.card(id);
    const info = this.isWorkshop(entity) ? await this.workshopInfo() : await detectProject(entity.project.path);
    if (!info) throw new Error(say('The project folder is missing or no longer recognised.', 'Proje klasörü bulunamadı ya da artık tanınmıyor.'));
    await this.writeOverview({ ...entity, project: { ...entity.project, ...info } });
    return this.workspace.mutate(registry => {
      const item = registry.entities.find(value => value.id === id);
      if (!item) throw new Error(say('Project card was not found.', 'Proje kartı bulunamadı.'));
      // A description the user wrote in Project settings stays; only the generated one follows the project.
      if (!item.description || item.description === describe(item.project)) item.description = describe(info);
      Object.assign(item.project, info); item.updated = localDay();
      return item;
    });
  }
  async remove(id) {
    const entity = await this.card(id);
    await this.workspace.mutate(registry => { registry.entities = registry.entities.filter(item => item.id !== id); return true; });
    // Only the generated summary is deleted; the game project itself is never touched.
    const generated = path.join(this.repo, 'workspace', 'projeler');
    const target = path.resolve(this.repo, 'workspace', entity.folder);
    if (target.startsWith(generated + path.sep)) await rm(target, { recursive: true, force: true });
    return { removed: id };
  }
  /** The card's Project Brain (its CLAUDE.md/AGENTS.md pair and on-demand detail files). */
  /** Where agents find the Workshop's tools: a path under the home folder, quoted for any shell. */
  get toolsFolder() { return path.join(this.home, '.atolye', 'araclar'); }
  brainTools() { return [`Hata ayıklarken önce çalıştır: \`node "${path.join(this.toolsFolder, 'hatalar.mjs').replaceAll(path.sep, '/')}"\` (Unity Editor.log, Logs/*.log ve Android logcat'teki son hatalar; kısa, tekrarsız).`, "Sahne hiyerarşisi ve kod haritası `.atolye/agaclar/` altında olabilir (kaydedilmiş sahnelerden üretilir); sahne yapısını MCP'ye sormadan önce oraya bak."]; }
  /** Copies the error summary tool under the user's home so every agent can run it. */
  async installTools() {
    const target = path.join(this.toolsFolder, 'hatalar.mjs');
    const [source, current] = await Promise.all([readFile(errorTool, 'utf8'), readFile(target, 'utf8').catch(() => null)]);
    if (source === current) return target;
    await mkdir(this.toolsFolder, { recursive: true });
    await copyFile(errorTool, target);
    return target;
  }
  async errors(id) { return collectErrors((await this.card(id)).project.path); }
  async brain(id) {
    const entity = await this.card(id);
    if (this.isWorkshop(entity)) throw new Error(say("The Workshop's own CLAUDE.md and AGENTS.md are not managed by the Project Brain.", 'Stüdyonun kendi CLAUDE.md ve AGENTS.md dosyaları Proje Beyni ile yönetilmez.'));
    return new Brain(entity.project.path, { tools: this.brainTools() });
  }
  async createBrain(id) {
    const entity = await this.card(id);
    if (this.isWorkshop(entity)) throw new Error(say("The Workshop's own CLAUDE.md and AGENTS.md are not managed by the Project Brain.", 'Stüdyonun kendi CLAUDE.md ve AGENTS.md dosyaları Proje Beyni ile yönetilmez.'));
    return new Brain(entity.project.path, { tools: this.brainTools() }).create({ name: entity.title, description: entity.description || describe(entity.project) });
  }
  /** After an agent finishes a turn: copy whichever guide it edited onto the other one. */
  async syncBrainFor(folder) {
    // Never the Workshop: its CLAUDE.md and AGENTS.md differ on purpose.
    const root = await brainFolder(folder, (await this.included()).filter(entity => !this.isWorkshop(entity)).map(entity => entity.project.path));
    if (!root) return null;
    const result = await new Brain(root).sync();
    const card = (await this.included()).find(entity => samePath(entity.project.path, root));
    return { ...result, cardId: card?.id || null };
  }
  async unityEditor(version) {
    const hubPath = await readFile(path.join(this.appData, 'UnityHub', 'secondaryInstallPath.json'), 'utf8').then(JSON.parse, () => '');
    const roots = [hubPath, path.join(this.programFiles, 'Unity', 'Hub', 'Editor')].filter(Boolean);
    for (const root of roots) { const file = path.join(root, version, 'Editor', 'Unity.exe'); if (await exists(file)) return file; }
    return null;
  }
  async openEditor(id) {
    const entity = await this.card(id);
    if (entity.project.kind !== 'unity') throw new Error(say('Only Unity projects can be opened in an editor from here.', 'Buradan yalnızca Unity projeleri editörde açılabilir.'));
    const info = await detectProject(entity.project.path);
    const version = info?.version || entity.project.version;
    const editor = version && await this.unityEditor(version);
    if (!editor) throw new Error(say(`Unity ${version} is not installed. Install it from Unity Hub.`, `Unity ${version} kurulu değil. Unity Hub'dan kurun.`));
    spawn(editor, ['-projectPath', entity.project.path], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
    return { opened: true, version };
  }
}
