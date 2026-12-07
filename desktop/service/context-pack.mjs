import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tokens } from './brain.mjs';
import { say, within } from './util.mjs';

// A task's context package: the pieces of a task, its files, the Project Brain's decisions and
// recent handoff notes that the user picks, assembled into one Markdown text with no AI. Only the
// task itself is selected by default; nothing else is added on its own. Secret-looking files are
// refused and secret-looking lines are removed. The preview is the exact text that is sent: sending
// rebuilds it and refuses if anything changed since the preview.

const MAX_CONTENT = 48 * 1024;
const TEXT = /\.(md|txt|cs|js|mjs|cjs|ts|tsx|jsx|json|ya?ml|toml|ini|cfg|xml|html?|css|shader|hlsl|glsl|py|gd|lua|uss|uxml|asmdef|csv)$/i;
const SECRET_FILE = /(^|[\\/])(\.env(\..*)?|id_rsa|id_ed25519|.*\.(pem|key|p12|pfx|keystore|jks)|credentials?(\.json)?|secrets?(\.\w+)?|tokens?\.json|auth\.json)$/i;
const SECRET_VALUE = /^(.*?\b(?:api[_-]?key|secret|token|password|passwd|pwd|authorization|client[_-]?secret|private[_-]?key)\b["']?\s*[:=]\s*)(["']?)(?!Bearer\s)[^\s"'`]{6,}\2/gim;
const SECRET_TEXT = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(sk-[A-Za-z0-9_-]{16,}|sk_live_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/g,
];
const fail = (english, turkish, status = 400) => Object.assign(new Error(say(english, turkish)), { status });
const words = text => new Set(String(text).toLocaleLowerCase('tr').split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 3));

/** Removes secret-looking values; returns the cleaned text and how many were removed. */
export function redact(text) {
  let count = 0;
  const mark = '[gizli değer çıkarıldı]';
  // Named values first (api_key = …), then key-shaped text anywhere.
  let out = String(text).replace(SECRET_VALUE, (_, prefix) => { count++; return prefix + mark; });
  for (const pattern of SECRET_TEXT) out = out.replace(pattern, () => { count++; return mark; });
  return { text: out, count };
}

export const secretFile = file => SECRET_FILE.test(file);

export class ContextPacks {
  constructor({ repo, workspace, projects, builds }) { Object.assign(this, { repo, workspace, projects, builds }); }

  async card(id) {
    const entity = (await this.workspace.registry()).entities.find(item => item.id === id);
    if (!entity?.task) throw fail('This card has no task.', 'Bu kartta görev yok.');
    const project = entity.task.projectId ? (await this.projects.included()).find(item => item.id === entity.task.projectId) : null;
    return { entity, task: entity.task, project, root: project?.project.path || this.repo };
  }

  resolve(root, value) {
    const full = path.resolve(root, value);
    if (!within(path.resolve(root), full) && !within(path.resolve(this.repo), full)) return null;
    return full;
  }

  /** Everything that could go into the package, with sizes; only the task is selected by default. */
  async candidates(id) {
    const { entity, task, project, root } = await this.card(id);
    const topic = words(`${entity.title} ${task.goal} ${task.criteria.map(item => item.text).join(' ')}`);
    const related = text => [...words(text)].some(word => topic.has(word));
    const items = [{ id: 'task', group: 'task', label: entity.title, tokens: tokens(this.taskBlock(entity)), selected: true }];
    const fileItem = async (group, value, extra = {}) => {
      if (/^https?:\/\//i.test(value)) return { id: `${group}:${value}`, group, label: value, path: value, link: true, tokens: tokens(value), selected: false, ...extra };
      const full = this.resolve(root, value);
      const info = full && await stat(full).catch(() => null);
      const item = { id: `${group}:${value}`, group, label: value, path: full || value, tokens: tokens(value) + 8, selected: false, ...extra };
      if (!full) return { ...item, blocked: say('outside the project and the Workshop', 'proje ve Stüdyo dışında') };
      if (secretFile(full)) return { ...item, blocked: say('may contain keys or passwords', 'anahtar ya da şifre içerebilir') };
      if (!info?.isFile()) return { ...item, missing: true };
      if (TEXT.test(full) && info.size <= MAX_CONTENT) item.contentTokens = Math.ceil(info.size / 3.2);
      return item;
    };
    if (task.reference) items.push(await fileItem('reference', task.reference));
    for (const file of task.files) items.push(await fileItem('file', file));
    if (project) {
      const brain = await this.projects.brain(project.id);
      for (const detail of await brain.details()) {
        const text = await readFile(path.join(root, detail.file), 'utf8').catch(() => '');
        items.push({ id: `brain:${detail.file}`, group: 'brain', label: detail.file.replace('.atolye/bilgi/', ''), path: path.join(root, detail.file), tokens: detail.tokens, selected: false, suggested: related(`${detail.file} ${text.slice(0, 2000)}`), content: true });
      }
      for (const rule of await brain.rules()) items.push({ id: `rule:${rule.file}`, group: 'rule', label: rule.name, detail: rule.globs.join(', '), path: path.join(root, rule.file), tokens: rule.tokens, selected: false, suggested: related(`${rule.name} ${rule.text}`), content: true });
      const notes = (await readdir(path.join(root, '.atolye', 'devir')).catch(() => [])).filter(name => name.endsWith('.md')).sort().reverse().slice(0, 3);
      for (const name of notes) { const file = path.join(root, '.atolye', 'devir', name); const info = await stat(file); items.push({ id: `handoff:${name}`, group: 'handoff', label: name, path: file, tokens: Math.ceil(info.size / 3.2), selected: false, content: true }); }
      const run = (await this.builds?.list(project.id).catch(() => []))?.[0];
      if (run) items.push({ id: `build:${run.id}`, group: 'build', label: `${run.id} · ${run.state}`, tokens: tokens(this.buildBlock(run)), selected: false });
    }
    for (const item of (task.feedback || []).slice(-3).reverse()) items.push({ id: `feedback:${item.id}`, group: 'feedback', label: item.note.split('\n')[0].slice(0, 80) || item.id, detail: item.at, tokens: tokens(item.note) + 20, selected: false });
    return { title: entity.title, root, items };
  }

  taskBlock(entity) {
    const task = entity.task;
    const states = { ready: 'Hazır', working: 'Çalışılıyor', review: 'Kontrol bekliyor', verified: task.kind === 'other' ? 'Doğrulandı' : 'Oyunda doğrulandı', approved: 'Onaylandı' };
    const lines = [`## Görev: ${entity.title}`, '', `- Durum: ${states[task.state] || task.state}${task.approval ? ' (kullanıcı onayladı)' : ''}`, `- Doğrulama: ${task.kind === 'other' ? 'oyun dışı görev' : 'oyunda doğrulanır'}`];
    if (task.goal) lines.push('', '### Amaç', '', task.goal);
    if (task.criteria.length) lines.push('', '### Kabul ölçütleri', '', ...task.criteria.map(item => `- [${item.done ? 'x' : ' '}] ${item.text}`));
    if (task.evidence.length) lines.push('', '### Kayıtlı kanıtlar', '', ...task.evidence.map(item => `- ${item.text}${item.path ? ` (\`${item.path}\`)` : ''}${item.build ? ` · derleme ${item.build}` : ''}`));
    lines.push('', 'Onay yalnızca kullanıcıdan gelir; işi bitirdiğinde kontrol için kullanıcıya bildir.');
    return lines.join('\n');
  }

  buildBlock(run) {
    return [`## Son derleme: ${run.id}`, '', `- Sonuç: ${run.state}${run.error ? ` — ${run.error}` : ''}`, `- Kaynak: ${run.source?.label || '?'}`, ...(run.artifact ? [`- Çıktı: \`${run.artifact.path}\` (${run.artifact.fresh ? 'bu çalıştırmada üretildi' : 'eski'})`] : []), ...(run.summary?.length ? ['', '```', ...run.summary, '```'] : [])].join('\n');
  }

  /**
   * The package text for a selection. `selection` maps item ids to true (pointer) or 'content'
   * (include a text file's content). Returns the text, its size and a hash for the send check.
   */
  async build(id, selection = {}) {
    const { entity, task, root } = await this.card(id);
    const { items } = await this.candidates(id);
    const chosen = items.filter(item => selection[item.id] && !item.blocked && !item.missing);
    const blocks = [`# Bağlam paketi: ${entity.title}`, '', 'Stüdyo bu paketi kullanıcının seçtiği parçalardan yapay zeka kullanmadan oluşturdu. Dosya yolları güncel diskteki dosyalardır; paket ile dosyalar çelişirse dosyalara güven.'];
    let removed = 0;
    const pointers = [];
    for (const item of chosen) {
      if (item.id === 'task') { blocks.push('', this.taskBlock(entity)); continue; }
      if (item.group === 'build') { const run = (await this.builds.list(task.projectId))[0]; if (run) blocks.push('', this.buildBlock(run)); continue; }
      if (item.group === 'feedback') { const feedback = task.feedback.find(entry => `feedback:${entry.id}` === item.id); const clean = redact(feedback.note); removed += clean.count; blocks.push('', `## Görsel geri bildirim (${feedback.at.slice(0, 16).replace('T', ' ')})`, '', clean.text); continue; }
      const wantsContent = item.content || (selection[item.id] === 'content' && item.contentTokens);
      if (!wantsContent) { pointers.push(item); continue; }
      const clean = redact(await readFile(item.path, 'utf8'));
      removed += clean.count;
      const title = { brain: 'Proje kararı', rule: 'Kapsamlı kural', handoff: 'Devir notu', reference: 'Referans', file: 'Dosya' }[item.group] || 'Dosya';
      blocks.push('', `## ${title}: ${item.label}`, '', `Kaynak: \`${item.path}\``, '', '````', clean.text.trim(), '````');
    }
    if (pointers.length) blocks.push('', '## İlgili dosyalar (gerektiğinde kendin oku)', '', ...pointers.map(item => `- ${item.group === 'reference' ? 'Referans: ' : ''}${item.link ? item.path : `\`${item.path}\``}`));
    const text = blocks.join('\n') + '\n';
    return { text, tokens: tokens(text), removed, hash: createHash('sha256').update(text).digest('hex').slice(0, 16), items: chosen.map(item => item.id), root };
  }

  /** Writes the package as a file in the project (or the Workshop inbox) and returns its path. */
  /** Where a package is saved: named by its hash, so the preview can show the exact path. */
  async filePath(id, hash) {
    const { entity, project } = await this.card(id);
    const folder = project ? path.join(project.project.path, '.atolye', 'baglam') : path.join(this.repo, 'inbox', 'baglam');
    return path.join(folder, `${entity.id}-${hash}.md`);
  }
  async save(file, text) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
    return file;
  }

  /** Preview and send share this: the package, the chat message and (in file mode) the file path. */
  async preview(id, selection, mode = 'inline') {
    const pack = await this.build(id, selection);
    const file = mode === 'file' ? await this.filePath(id, pack.hash) : null;
    return { ...pack, mode, file, message: this.message(mode, pack.text, file) };
  }

  /** The exact message a chat receives: the package itself, or a short pointer to its saved file. */
  message(mode, text, file) {
    return mode === 'file' ? `Bu görev için bağlam paketi hazırladım. Önce şu dosyayı oku: ${file}\nSonra görevdeki amaç ve kabul ölçütlerine göre devam et; emin olmadığın kararı bana sor.` : text;
  }
}
