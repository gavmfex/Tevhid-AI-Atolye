import { access, copyFile, mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { readJson, saveJson, say } from './util.mjs';

// Blender → Unity (2026-10-24): a Unity game names the folder its Blender exports land in. The Workshop
// lists the FBX/GLB files there with their measured size and the project's mobile limits (asset-findings),
// and copies the chosen ones into the game's Assets/Atolye/Modeller. No import script: checked in Unity
// 6000.6 with Blender 5.2, Unity's defaults already bring a default FBX export upright at its size, and
// baking the axis conversion only turned the model around. A clean root (rotation 0, scale 1) comes from
// Blender's FBX export with Apply Scalings "FBX All" and Apply Transform, which the tab tells the user.

export const TARGET = 'Assets/Atolye/Modeller';
const MODELS = /\.(fbx|glb|gltf)$/i;
const exists = file => access(file).then(() => true, () => false);
const fail = (english, turkish, status = 400) => Object.assign(new Error(say(english, turkish)), { status });

export class BlenderBridge {
  /** `findings` measures a model and holds it against the project's limits: (projectId, root, items) like AssetFindings.apply. */
  constructor({ stateDir, projects, findings }) {
    Object.assign(this, { dir: path.join(stateDir, 'blender-bridge'), projects, findings });
  }

  file(projectId) {
    if (!/^[\w-]+$/.test(projectId)) throw fail('Bad project id', 'Geçersiz proje', 400);
    return path.join(this.dir, `${projectId}.json`);
  }

  async place(projectId) {
    const entity = await this.projects.card(projectId);
    const root = path.resolve(entity.project.path);
    if (!await exists(path.join(root, 'ProjectSettings'))) throw fail('Blender → Unity is for Unity games.', 'Blender → Unity yalnızca Unity oyunları içindir.');
    return { root, ...(await readJson(this.file(projectId), {})) };
  }

  async setSource(projectId, source) {
    const { root } = await this.place(projectId);
    const folder = typeof source === 'string' && source.trim() ? path.resolve(source.trim()) : '';
    if (folder && !(await stat(folder).then(info => info.isDirectory(), () => false))) throw fail('That folder was not found.', 'Bu klasör bulunamadı.', 404);
    if (folder && (folder + path.sep).toLowerCase().startsWith(path.join(root, 'Assets').toLowerCase() + path.sep)) throw fail('Choose the folder Blender exports to, outside the game\'s Assets.', 'Oyunun Assets klasörünün dışında, Blender\'ın dışa aktardığı klasörü seçin.');
    await saveJson(this.file(projectId), { source: folder });
    return this.list(projectId);
  }

  /** The exports waiting in the source folder (and one level below), each measured and marked imported or not. */
  async list(projectId) {
    const { root, source } = await this.place(projectId);
    if (!source) return { source: '', target: TARGET, files: [] };
    const names = (await readdir(source, { recursive: true }).catch(() => [])).filter(name => MODELS.test(name) && name.split(/[\\/]/).length <= 2);
    const files = [];
    for (const name of names.slice(0, 200)) {
      const full = path.join(source, name);
      const info = await stat(full).catch(() => null);
      if (!info?.isFile()) continue;
      const base = path.basename(name);
      const placed = await stat(path.join(root, ...TARGET.split('/'), base)).catch(() => null);
      files.push({ name: name.replace(/\\/g, '/'), size: info.size, mtime: info.mtimeMs, imported: !!placed, outdated: !!placed && (placed.size !== info.size || placed.mtimeMs < info.mtimeMs) });
    }
    // The same limits and measurements as the Assets screen's warnings, on the source files.
    const items = files.map(item => ({ path: item.name, kind: 'model', size: item.size }));
    await this.findings(projectId, source, items).catch(() => {});
    items.forEach((item, index) => { files[index].findings = item.findings || []; });
    files.sort((a, b) => b.mtime - a.mtime);
    return { source, target: TARGET, files };
  }

  /** Copies chosen exports into Assets/Atolye/Modeller; Unity imports them when it next has focus. */
  async bring(projectId, names = []) {
    const { root, source } = await this.place(projectId);
    if (!source) throw fail('Choose the Blender export folder first.', 'Önce Blender dışa aktarım klasörünü seçin.');
    const target = path.join(root, ...TARGET.split('/'));
    await mkdir(target, { recursive: true });
    const copied = [];
    for (const name of [...new Set(names)].slice(0, 50)) {
      const from = path.resolve(source, String(name));
      if (!(from + '').toLowerCase().startsWith(source.toLowerCase() + path.sep) || !MODELS.test(from) || !await exists(from)) throw fail(`Not an export in the folder: ${name}`, `Klasörde böyle bir dışa aktarım yok: ${name}`);
      await copyFile(from, path.join(target, path.basename(from)));
      copied.push(`${TARGET}/${path.basename(from)}`);
    }
    return { copied };
  }
}
