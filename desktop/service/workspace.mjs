import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { realFile, saveJson, say } from './util.mjs';
import { newTask, editTask, addEvidence, removeEvidence, approveTask, chatTurn, addFeedback } from './tasks.mjs';

const execute = promisify(execFile);
export const localDay = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const slugify = text => String(text).toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'kart';
const text = (value, limit) => typeof value === 'string' ? value.replace(/\r/g, '').trim().slice(0, limit) : undefined;
const NOTES = 'notlar.md';
const brief = ({ id, title, description, status, created, updated, pinned, steps, task }) => ({ id, title, description, status, created, updated, pinned: !!pinned, steps: (steps || []).map(({ name }, index) => ({ name, index })), ...(task ? { task: { state: task.state, goal: task.goal } } : {}) });

export class Workspace {
  constructor(repo, changed = () => {}) { this.repo = repo; this.file = path.join(repo, 'workspace', 'workspace.json'); this.changed = changed; this.writes = Promise.resolve(); }
  async registry() {
    const registry = JSON.parse(await readFile(this.file, 'utf8'));
    if (!Array.isArray(registry.entities)) throw new Error('Workspace registry is not ready.');
    return registry;
  }
  /** A report page keeps a small JSON file of its own (choices made on the page) in its card's folder. */
  async saveData(id, name, data) {
    if (typeof name !== 'string' || !/^[\w-]+(\.[\w-]+)*\.json$/.test(name)) throw new Error(say('Name the data file like choices.json.', 'Veri dosyasının adı secimler.json gibi olmalı.'));
    const entity = (await this.registry()).entities.find(item => item.id === id);
    if (!entity) throw new Error(say('Workspace card was not found.', 'Atölye kartı bulunamadı.'));
    const root = path.resolve(this.repo, 'workspace'), folder = path.resolve(root, entity.folder || '');
    // Never the registry itself or anything outside the card's own folder.
    if (folder === root || !folder.startsWith(root + path.sep)) throw new Error(say('This card has no folder of its own.', 'Bu kartın kendi klasörü yok.'));
    const body = JSON.stringify(data ?? null, null, 2) + '\n';
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, name), body);
    return { name, size: Buffer.byteLength(body) };
  }
  async list({ query = '', date, status } = {}) {
    const { entities } = await this.registry();
    return entities.filter(item => (!query || `${item.id} ${item.title} ${item.description}`.toLowerCase().includes(query.toLowerCase())) && (!date || item.created === date || item.updated === date) && (!status || item.status === status)).map(brief);
  }
  async read(id, step = 0) {
    const entity = (await this.registry()).entities.find(item => item.id === id);
    if (!entity) throw new Error(say('Workspace card was not found.', 'Atölye kartı bulunamadı.'));
    const result = { ...brief(entity), text: '' };
    const selected = entity.steps?.[step];
    if (!selected) return result;
    const relative = path.join(entity.folder, selected.path.split('?')[0]);
    const { file } = await realFile(path.join(this.repo, 'workspace'), relative);
    if (!/\.(html?|md|txt)$/i.test(file) || (await stat(file)).size > 3 * 1024 * 1024) return { ...result, note: 'The card uses a visual or large report. Open it for the full content.' };
    const text = await readFile(file, 'utf8');
    result.text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, 12000);
    return result;
  }
  async activity(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('Use a date in YYYY-MM-DD format.');
    const registry = await this.registry();
    const { stdout = '' } = await execute('git', ['log', `--since=${date}T00:00:00`, `--until=${date}T23:59:59`, '--format=%s', '--name-only', '--max-count=45', '--', 'workspace'], { cwd: this.repo, windowsHide: true, maxBuffer: 128 * 1024 }).catch(() => ({}));
    const lines = stdout.split(/\r?\n/).filter(Boolean);
    const paths = lines.filter(line => line.startsWith('workspace/'));
    const cards = registry.entities.filter(item => item.created === date || item.updated === date || paths.some(file => file.startsWith(`workspace/${item.folder}/`))).map(brief);
    return { date, cards, commits: [...new Set(lines.filter(line => !line.startsWith('workspace/')))].slice(0, 15), basis: 'Workspace dates and recorded Git changes; not a complete record of unsaved work.' };
  }
  /** Applies `change(registry)` to the latest registry; it returns the value to resolve with. */
  mutate(change) {
    const operation = this.writes.catch(() => {}).then(async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const source = await readFile(this.file, 'utf8');
        const registry = JSON.parse(source);
        const result = await change(registry);
        if (await readFile(this.file, 'utf8') !== source) continue;
        await saveJson(this.file, registry); this.changed();
        return result;
      }
      throw new Error(say('Workspace is being updated by another task. Try the change again.', 'Atölye başka bir iş tarafından güncelleniyor. Değişikliği tekrar deneyin.'));
    });
    this.writes = operation;
    return operation;
  }
  /** A card made in the app: its own folder with an editable notes page. */
  async create({ title, description = '', category = 'other', note = '', task, parent }) {
    const name = text(title, 120);
    if (!name) throw new Error(say('Give the card a title.', 'Karta bir başlık verin.'));
    const summary = text(description, 400) || '', group = slugify(text(category, 40) || 'other'), body = text(note, 20000) || '';
    const day = localDay();
    const work = task ? newTask(task) : null;
    return this.mutate(async registry => {
      const base = slugify(name);
      let id = base; for (let index = 2; registry.entities.some(item => item.id === id); index++) id = `${base}-${index}`;
      // A project's card lives in that project's folder and on its page.
      const owner = parent ? registry.entities.find(item => item.id === parent && item.project) : null;
      if (parent && !owner) throw new Error(say('Project card was not found.', 'Proje kartı bulunamadı.'));
      const folder = owner ? `${owner.folder}/${id}` : `${day}_${id}`;
      await mkdir(path.join(this.repo, 'workspace', folder), { recursive: true });
      const goal = work && [work.goal && `## Amaç\n\n${work.goal}`, work.criteria.length && `## Kabul ölçütleri\n\n${work.criteria.map(item => `- ${item.text}`).join('\n')}`].filter(Boolean).join('\n\n');
      const page = [`# ${name}`, work?.goal ? '' : summary, goal, body].filter(Boolean).join('\n\n') + '\n';
      await writeFile(path.join(this.repo, 'workspace', folder, NOTES), page, { flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      const entity = { id, title: name, description: summary, type: 'standalone', category: group, created: day, updated: day, folder, steps: [{ name: 'Notlar', path: NOTES }], status: 'active', ...(owner ? { parent: owner.id } : {}), ...(work ? { task: work } : {}) };
      registry.entities.push(entity);
      return entity;
    });
  }
  /** Title, description, category, status and pin changes from the card menu. */
  edit(id, patch) {
    return this.mutate(registry => {
      const entity = registry.entities.find(item => item.id === id);
      if (!entity) throw new Error(say('Workspace card was not found.', 'Kart bulunamadı.'));
      const title = text(patch.title, 120), description = text(patch.description, 400), category = text(patch.category, 40);
      if (patch.title !== undefined && !title) throw new Error(say('Give the card a title.', 'Karta bir başlık verin.'));
      if (patch.status !== undefined && !['active', 'done', 'archived'].includes(patch.status)) throw new Error(say('Use active, done or archived status.', 'Durum etkin, bitti ya da arşivlendi olmalı.'));
      if (title) entity.title = title;
      if (description !== undefined) entity.description = description;
      if (category) entity.category = slugify(category);
      if (patch.status !== undefined) entity.status = patch.status;
      if (typeof patch.pinned === 'boolean') entity.pinned = patch.pinned;
      entity.updated = localDay();
      return entity;
    });
  }
  /** Adds the editable notes page to a card that has none; returns its step index. */
  notes(id) {
    return this.mutate(async registry => {
      const entity = registry.entities.find(item => item.id === id);
      if (!entity) throw new Error(say('Workspace card was not found.', 'Kart bulunamadı.'));
      entity.steps ||= [];
      let index = entity.steps.findIndex(step => step.path === NOTES);
      if (index < 0) {
        const { file } = await realFile(path.join(this.repo, 'workspace'), entity.folder).catch(async () => { await mkdir(path.join(this.repo, 'workspace', entity.folder), { recursive: true }); return { file: path.join(this.repo, 'workspace', entity.folder) }; });
        await writeFile(path.join(file, NOTES), `# ${entity.title} · Notlar\n\n`, { flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
        entity.steps.push({ name: 'Notlar', path: NOTES });
        index = entity.steps.length - 1;
      }
      entity.updated = localDay();
      return { id, step: index };
    });
  }
  /** Task changes on a card: `change(task, entity)` edits the task in place (a card gains one if missing). */
  task(id, change, { create = true } = {}) {
    return this.mutate(registry => {
      const entity = registry.entities.find(item => item.id === id);
      if (!entity) throw new Error(say('Workspace card was not found.', 'Kart bulunamadı.'));
      if (!entity.task && !create) throw new Error(say('This card has no task.', 'Bu kartta görev yok.'));
      entity.task ||= newTask();
      const result = change(entity.task, entity);
      entity.updated = localDay();
      return result === undefined ? entity : result;
    });
  }
  editTask(id, patch) { return this.task(id, task => { editTask(task, patch); }); }
  addEvidence(id, item) { return this.task(id, task => { addEvidence(task, item); }, { create: false }); }
  removeEvidence(id, evidenceId) { return this.task(id, task => { removeEvidence(task, evidenceId); }, { create: false }); }
  addFeedback(id, item) { return this.task(id, task => { addFeedback(task, item); }, { create: false }); }
  approveTask(id, approved) { return this.task(id, task => { approveTask(task, approved); }, { create: false }); }
  /** A chat turn started or finished: move the tasks linked to that chat. Returns the changed card ids. */
  async chatTurn(sessionId, kind) {
    const linked = (await this.registry()).entities.filter(item => item.task?.chats?.some(chat => chat.id === sessionId));
    if (!linked.length) return [];
    return this.mutate(registry => {
      const changed = [];
      for (const entity of registry.entities) {
        if (!entity.task?.chats?.some(chat => chat.id === sessionId) || !chatTurn(entity.task, kind)) continue;
        entity.updated = localDay(); changed.push(entity.id);
      }
      return changed;
    });
  }
  update(id, patch) {
    const operation = this.writes.catch(() => {}).then(async () => {
      if (patch.status !== undefined && !['active', 'done', 'archived'].includes(patch.status)) throw new Error(say('Use active, done or archived status.', 'Durum etkin, bitti ya da arşivlendi olmalı.'));
      if (patch.pinned !== undefined && typeof patch.pinned !== 'boolean') throw new Error('Pinned must be true or false.');
      if (patch.status === undefined && patch.pinned === undefined) throw new Error('Choose a status or pin change.');
      for (let attempt = 0; attempt < 4; attempt++) {
        const source = await readFile(this.file, 'utf8');
        const registry = JSON.parse(source);
        const entity = registry.entities.find(item => item.id === id);
        if (!entity) throw new Error('Workspace card was not found.');
        if (patch.status !== undefined) entity.status = patch.status;
        if (patch.pinned !== undefined) entity.pinned = patch.pinned;
        entity.updated = localDay();
        // Preserve other agents' latest registry changes instead of saving a stale snapshot.
        if (await readFile(this.file, 'utf8') !== source) continue;
        await saveJson(this.file, registry); this.changed();
        return brief(entity);
      }
      throw new Error(say('Workspace is being updated by another task. Try the change again.', 'Atölye başka bir iş tarafından güncelleniyor. Değişikliği tekrar deneyin.'));
    });
    this.writes = operation;
    return operation;
  }
}
