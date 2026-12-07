import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { say, within } from './util.mjs';

// Production recipes: the project skills strung into visible steps on a task card (character,
// animation, level, effect). The user picks the role for every step; no agent or model is fixed
// here. A step starts only when the user sends its previewed prompt. The agent lists what it made
// and any paid job ids in a manifest file, which the Workshop reads without AI. Approved outputs are
// kept with their hashes, become the next step's inputs, and are flagged if a retry changes them.
// Recorded paid jobs are handed back on retry so a timeout continues the same job.

export const RECIPES = {
  character: { title: 'Karakter', steps: [
    { key: 'concept', title: 'Konsept görseli', skill: 'image-reference-workflow', paid: true },
    { key: 'sheet', title: 'Karakter sayfası', skill: 'character-sheet-pipeline', paid: true },
    { key: 'model', title: '3B model', skill: '3d-production-routing', paid: true },
    { key: 'rig', title: 'Rig ve animasyon', skill: 'blender-game-animation' },
    { key: 'integrate', title: 'Oyuna bağlama', skill: 'game-animation-integration' },
    { key: 'review', title: 'Oyunda inceleme', skill: 'gameplay-visual-review' },
  ] },
  animation: { title: 'Animasyon', steps: [
    { key: 'motion', title: 'Hareket referansı', skill: 'motion-reference-workflow', paid: true },
    { key: 'animate', title: 'Blender animasyonu', skill: 'blender-game-animation' },
    { key: 'integrate', title: 'Oyuna bağlama', skill: 'game-animation-integration' },
    { key: 'review', title: 'Oyunda inceleme', skill: 'gameplay-visual-review' },
  ] },
  level: { title: 'Bölüm', steps: [
    { key: 'plan', title: 'Bölüm planı', skill: 'game-level-design' },
    { key: 'build', title: 'Sahneye uygulama', skill: 'game-level-design' },
    { key: 'review', title: 'Oyunda inceleme', skill: 'gameplay-visual-review' },
  ] },
  effect: { title: 'Efekt', steps: [
    { key: 'reference', title: 'Efekt referansı ve hareket çalışması', skill: 'game-vfx-workflow', paid: true },
    { key: 'engine', title: 'Motora aktarım', skill: 'game-vfx-workflow' },
    { key: 'review', title: 'Oyunda inceleme', skill: 'gameplay-visual-review' },
  ] },
};

const fail = (english, turkish, status = 400) => Object.assign(new Error(say(english, turkish)), { status });
const clean = (value, limit) => typeof value === 'string' ? value.replace(/\r/g, '').trim().slice(0, limit) : '';
async function sha256(file) { const hash = createHash('sha256'); for await (const chunk of createReadStream(file)) hash.update(chunk); return hash.digest('hex'); }

export class Production {
  constructor({ repo, workspace, projects }) { Object.assign(this, { repo, workspace, projects }); }

  async place(entity) {
    const project = entity.task?.projectId ? (await this.projects.included()).find(item => item.id === entity.task.projectId) : null;
    return { root: project?.project.path || this.repo, project };
  }
  manifestPath(root, production, step) { return path.join(root, '.atolye', 'uretim', production.id, `${step.key}.json`); }

  /** Applies `change(production, entity, place)` to a task card's production under the registry lock. */
  async change(id, change) {
    const before = (await this.workspace.registry()).entities.find(item => item.id === id);
    if (!before?.task) throw fail('This card has no task.', 'Bu kartta görev yok.');
    const place = await this.place(before);
    return this.workspace.mutate(async registry => {
      const entity = registry.entities.find(item => item.id === id);
      if (!entity?.task) throw fail('This card has no task.', 'Bu kartta görev yok.');
      const result = await change(entity.production, entity, place);
      return result === undefined ? entity.production : result;
    });
  }
  step(production, key) {
    if (!production) throw fail('Choose a recipe first.', 'Önce bir tarif seçin.');
    const step = production.steps.find(item => item.key === key);
    if (!step) throw fail('Unknown step.', 'Bilinmeyen adım.');
    return step;
  }

  choose(id, recipe) {
    const template = RECIPES[recipe];
    if (!template) throw fail('Unknown recipe.', 'Bilinmeyen tarif.');
    return this.change(id, (current, entity) => {
      if (current?.steps.some(step => step.attempts > 0)) throw fail('This task already has a production in progress.', 'Bu görevde süren bir üretim var.');
      entity.production = { id: randomUUID().slice(0, 8), recipe, title: template.title, created: new Date().toISOString(),
        steps: template.steps.map(step => ({ ...step, role: '', status: 'pending', attempts: 0, chat: null, outputs: [], approved: [], jobs: [], note: '' })) };
      return entity.production;
    });
  }

  setRole(id, key, role) {
    return this.change(id, production => { this.step(production, key).role = clean(role, 80); });
  }

  /** The inputs of a step: the approved outputs of the closest earlier step that has any. */
  inputs(production, key) {
    const index = production.steps.findIndex(step => step.key === key);
    for (let i = index - 1; i >= 0; i--) if (production.steps[i].approved.length) return { from: production.steps[i], files: production.steps[i].approved };
    return { from: null, files: [] };
  }

  /** The exact prompt a step's chat receives. */
  async prompt(id, key) {
    const entity = (await this.workspace.registry()).entities.find(item => item.id === id);
    if (!entity?.production) throw fail('Choose a recipe first.', 'Önce bir tarif seçin.');
    const production = entity.production, step = this.step(production, key), { root } = await this.place(entity);
    const manifest = this.manifestPath(root, production, step);
    const skill = path.join(this.repo, '.agents', 'skills', step.skill, 'SKILL.md');
    const { from, files } = this.inputs(production, key);
    const open = step.jobs.filter(job => job.status !== 'done' && job.status !== 'failed');
    const lines = [
      `Görev: ${entity.title} · ${production.title} tarifi · Adım ${production.steps.indexOf(step) + 1}/${production.steps.length}: ${step.title}`,
      '', `Önce şu yeteneği oku ve ona göre çalış: ${skill}`,
    ];
    if (entity.task.goal) lines.push('', `Görevin amacı: ${entity.task.goal}`);
    if (entity.task.criteria.length) lines.push('', 'Kabul ölçütleri:', ...entity.task.criteria.map(item => `- ${item.text}`));
    lines.push('', from ? `Girdiler (önceki adım "${from.title}" için kullanıcının onayladığı dosyalar):` : 'Girdi: önceki adımdan onaylı dosya yok; görevin referanslarını kullan.');
    for (const file of files) lines.push(`- ${file.path} (sha256 ${file.sha256.slice(0, 12)})`);
    if (step.approved.length) lines.push('', 'Bu adımda kullanıcının onayladığı dosyalar var. Bunları değiştirme, silme ya da üzerine yazma; yeni sürümü yeni bir dosya adıyla yaz:', ...step.approved.map(file => `- ${file.path}`));
    if (open.length) lines.push('', 'Bu adımın kayıtlı ücretli işleri bitmedi. Yeni iş başlatma; aynı iş kimliğiyle durumu sorgula ve sonucu al:', ...open.map(job => `- ${job.provider} · ${job.id} (${job.status})`));
    if (step.paid) lines.push('', 'Bu adım ücretli üretim içerebilir. Yalnızca gereken işi başlat; her ücretli işin sağlayıcısını ve iş kimliğini başlatır başlatmaz bildirim dosyasına yaz. Zaman aşımında aynı işi yeniden başlatma.');
    lines.push('', `İş bitince (ya da bir ücretli iş başlattığında) şu bildirim dosyasını yaz: ${manifest}`,
      'Biçim (JSON): {"outputs": ["dosya yolu", …], "jobs": [{"provider": "…", "id": "…", "status": "pending|done|failed|timeout"}], "status": "done|failed", "note": "kısa not"}',
      'Çıktılar proje klasöründe kalsın. Kullanıcı çıktıları inceleyip onaylayacak; onay vermiş gibi davranma.');
    return { text: lines.join('\n'), hash: createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16), manifest, root };
  }

  /** Marks a step running after the user sent its prompt; paid steps need consent each time. */
  begin(id, key, { chat, paidConsent = false } = {}) {
    return this.change(id, async (production, entity, { root }) => {
      const step = this.step(production, key);
      if (!step.role) throw fail('Choose a role for this step first.', 'Önce bu adım için bir rol seçin.');
      // The manifest's folder is ready before the agent starts writing.
      await mkdir(path.dirname(this.manifestPath(root, production, step)), { recursive: true });
      if (step.paid && paidConsent !== true) throw fail('This step may start paid generation; confirm it for this run.', 'Bu adım ücretli üretim başlatabilir; bu çalıştırma için onaylayın.');
      if (step.status === 'running') throw fail('This step is already running.', 'Bu adım zaten çalışıyor.', 409);
      Object.assign(step, { status: 'running', attempts: step.attempts + 1, chat: chat || null, startedAt: new Date().toISOString(), note: '' });
      // The step's chat works on this task, so its turns move the task like any linked chat.
      if (chat && !entity.task.chats.some(item => item.id === chat)) entity.task.chats = [...entity.task.chats, { id: chat, name: step.title, agent: '' }].slice(-10);
      return step;
    });
  }

  /** Reads the step's manifest (no AI): outputs with hashes, paid jobs merged by id, done or failed. */
  readManifest(id, key) {
    return this.change(id, async (production, entity, { root }) => {
      const step = this.step(production, key);
      const file = this.manifestPath(root, production, step);
      const text = await readFile(file, 'utf8').catch(() => null);
      // A manifest left from an earlier attempt does not describe this one.
      const written = text == null ? null : (await stat(file)).mtimeMs;
      if (text == null || (step.startedAt && written < Date.parse(step.startedAt) - 1000)) throw fail('The step has not written its manifest for this attempt yet.', 'Adım bu deneme için bildirim dosyasını henüz yazmadı.', 404);
      let manifest; try { manifest = JSON.parse(text); } catch { throw fail('The manifest is not valid JSON.', 'Bildirim dosyası geçerli JSON değil.'); }
      for (const job of Array.isArray(manifest.jobs) ? manifest.jobs.slice(0, 20) : []) {
        const provider = clean(job?.provider, 60), jobId = clean(job?.id, 200), status = ['pending', 'done', 'failed', 'timeout'].includes(job?.status) ? job.status : 'pending';
        if (!provider || !jobId) continue;
        const existing = step.jobs.find(item => item.provider === provider && item.id === jobId);
        if (existing) Object.assign(existing, { status, updated: new Date().toISOString() });
        else step.jobs.push({ provider, id: jobId, status, at: new Date().toISOString(), attempt: step.attempts });
      }
      const outputs = [];
      for (const value of Array.isArray(manifest.outputs) ? manifest.outputs.slice(0, 40) : []) {
        const full = path.resolve(root, clean(value, 1000));
        if (!within(path.resolve(root), full) && !within(path.resolve(this.repo), full)) continue;
        const info = await stat(full).catch(() => null);
        if (info?.isFile()) outputs.push({ path: full, sha256: await sha256(full), size: info.size, attempt: step.attempts });
      }
      step.outputs = outputs;
      step.note = clean(manifest.note, 400);
      const waiting = step.jobs.some(job => job.status === 'pending');
      step.status = manifest.status === 'failed' ? 'failed' : waiting && !outputs.length ? 'running' : outputs.length ? 'review' : step.status;
      return step;
    });
  }

  /** The user's approval of chosen outputs; they become the next step's inputs. */
  approve(id, key, paths) {
    return this.change(id, production => {
      const step = this.step(production, key);
      const chosen = step.outputs.filter(output => Array.isArray(paths) && paths.includes(output.path));
      if (!chosen.length) throw fail('Choose the outputs to approve.', 'Onaylanacak çıktıları seçin.');
      const kept = step.approved.filter(item => !chosen.some(output => output.path === item.path));
      step.approved = [...kept, ...chosen.map(output => ({ ...output, approvedAt: new Date().toISOString() }))];
      step.status = 'approved';
      return step;
    });
  }

  markFailed(id, key, note) {
    return this.change(id, production => { const step = this.step(production, key); step.status = 'failed'; step.note = clean(note, 400) || step.note; return step; });
  }

  /** A retry keeps approved outputs and recorded jobs; the next start continues from them. */
  retry(id, key) {
    return this.change(id, production => {
      const step = this.step(production, key);
      if (step.status === 'running') throw fail('Wait until the step finishes or mark it failed.', 'Adım bitene kadar bekleyin ya da başarısız olarak işaretleyin.', 409);
      step.status = 'pending'; step.outputs = [];
      return step;
    });
  }

  /** The production with live checks: approved files that changed or went missing since approval. */
  async view(id) {
    const entity = (await this.workspace.registry()).entities.find(item => item.id === id);
    if (!entity?.task) throw fail('This card has no task.', 'Bu kartta görev yok.');
    const production = entity.production;
    if (!production) return { production: null, recipes: Object.fromEntries(Object.entries(RECIPES).map(([key, value]) => [key, { title: value.title, steps: value.steps.map(step => ({ title: step.title, skill: step.skill, paid: !!step.paid })) }])) };
    const { root } = await this.place(entity);
    for (const step of production.steps) {
      step.manifest = this.manifestPath(root, production, step);
      step.skillPath = path.join(this.repo, '.agents', 'skills', step.skill, 'SKILL.md');
      for (const file of step.approved) {
        const info = await stat(file.path).catch(() => null);
        file.state = !info ? 'missing' : info.size === file.size && await sha256(file.path) === file.sha256 ? 'ok' : 'changed';
      }
      step.inputs = this.inputs(production, step.key).files.map(file => file.path);
    }
    return { production };
  }

  /** After a step's chat finishes a turn, its manifest is read (a local file read, no AI). */
  async chatFinished(sessionId) {
    const { entities } = await this.workspace.registry();
    const changed = [];
    for (const entity of entities) for (const step of entity.production?.steps || []) {
      if (step.chat !== sessionId || step.status !== 'running') continue;
      await this.readManifest(entity.id, step.key).then(() => changed.push(entity.id), () => {});
    }
    return changed;
  }
}
