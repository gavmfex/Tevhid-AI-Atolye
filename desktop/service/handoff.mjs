import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { say } from './util.mjs';

// Handoff: one AI passes its work to another (Claude ↔ Codex, or Claude Desktop / the Codex app
// → a Workshop chat). The note is a short Markdown file in the project's .atolye/devir/ folder,
// so the next agent reads a few hundred tokens instead of the whole conversation. The quick
// note is assembled from the conversation file with no AI; the "AI writes it" option asks the
// outgoing agent for a fuller note (about 1–2K tokens of its turn).

const pad = value => String(value).padStart(2, '0');
const stamp = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
const human = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
const slugify = text => String(text || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'devir';
const quote = text => String(text || '').trim().split('\n').map(line => `> ${line}`).join('\n');
const MAX_FILES = 40;

/** Where a handoff note goes: the project's .atolye/devir/, else the Workshop's inbox/devir/. */
export function notePath({ projectRoot, repo, title, now = new Date() }) {
  const folder = projectRoot ? path.join(projectRoot, '.atolye', 'devir') : path.join(repo, 'inbox', 'devir');
  return path.join(folder, `${stamp(now)}-${slugify(title)}.md`);
}

export const agentName = agent => agent === 'codex' ? 'Codex' : agent === 'claude' ? 'Claude' : agent;

/**
 * The quick note, written from the conversation file alone: what was asked first and last,
 * the last answer and the files the conversation changed.
 */
export function quickNote({ info, project, to, files = [], now = new Date() }) {
  const lines = [
    '---', `tarih: ${human(now)}`, `kimden: ${JSON.stringify(`${info.appName} · ${agentName(info.agent)}${info.model ? ` · ${info.model}` : ''}`)}`, `kime: ${JSON.stringify(to)}`,
    ...(project ? [`proje: ${JSON.stringify(project.title)}`] : []), `konusma: ${info.nativeId || ''}`, 'tur: hizli', '---', '',
    `# Devir notu: ${info.title}`, '',
    `${info.appName} içinde ${agentName(info.agent)}${info.model ? ` (${info.model})` : ''} ile yürüyen iş, ${to} tarafından devralınıyor. Bu not konuşma dosyasından otomatik çıkarıldı; yapay zeka kullanılmadı.`, '',
  ];
  if (info.firstPrompt) lines.push('## İlk istek', '', quote(info.firstPrompt), '');
  if (info.lastPrompt && info.lastPrompt !== info.firstPrompt) lines.push('## Son istek', '', quote(info.lastPrompt), '');
  if (info.lastAnswer) lines.push('## Son yanıt', '', quote(info.lastAnswer), '');
  if (files.length) {
    lines.push('## Değişen dosyalar', '', ...files.slice(0, MAX_FILES).map(file => `- \`${file}\``));
    if (files.length > MAX_FILES) lines.push(`- … ve ${files.length - MAX_FILES} dosya daha`);
    lines.push('');
  }
  lines.push('## Devralan için', '',
    '- Önce değişen dosyaların diskteki güncel hâline bak; bu not bir özet, kanıt değil.',
    '- Son istekten devam et. Not ile dosyalar çelişirse dosyalara güven, emin olmadığın kararı kullanıcıya sor.',
    '- Kalıcı karar veya durum notunu projenin `.atolye/bilgi/` dosyalarına yaz.', '');
  return lines.join('\n');
}

/** What the outgoing agent is asked when the user picks "AI writes it". */
export function writeRequest(file, to) {
  return [
    `Bu işi ${to} tarafına devrediyorum. Başka bir şey yapmadan yalnızca şu dosyayı oluştur: ${file}`,
    'Türkçe, en fazla 60 satır, şu başlıklarla:',
    '## Amaç · ## Yapılanlar · ## Alınan kararlar · ## Değişen dosyalar (yol ve bir cümle) · ## Açık işler ve sıradaki adım · ## Dikkat (dokunulmaması gerekenler, bilinen hatalar, test durumu)',
    'Diskteki güncel durumu esas al, konuşmadaki eski ilerleme mesajlarını değil. Şifre, anahtar veya kişisel bilgi yazma. Dosyayı yazınca tek cümleyle "Devir notu hazır." de.',
  ].join('\n');
}

/** The first message of the receiving chat. */
export function receivePrompt(file) {
  return `Başka bir yapay zekadan devraldığın bir iş var. Önce şu devir notunu oku: ${file}\nSonra nottaki son istekten devam et. Not ile dosyalar çelişirse dosyalara güven; emin olmadığın kararı bana sor.`;
}

/** `file`, or `name-2.md`, `name-3.md`… when a note with that name already exists (same minute, same title). */
export async function freePath(file) {
  const exists = candidate => stat(candidate).then(() => true, () => false);
  let candidate = file;
  for (let n = 2; await exists(candidate); n++) candidate = file.replace(/\.md$/, `-${n}.md`);
  return candidate;
}

export const writeNote = async (file, text) => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, text); return file; };
export const noteExists = file => stat(file).then(item => item.isFile() && item.size > 40, () => false);

/** Validates a handoff target: an agent, a role from the role table, or "copy" (for another app). */
export function parseTarget(target, roles) {
  if (target === 'claude' || target === 'codex') return { agent: target, label: agentName(target) };
  if (target === 'copy') return { copy: true, label: say('another app', 'başka bir uygulama') };
  const role = typeof target === 'string' && target.startsWith('role:') ? roles.find(item => item.id === target.slice(5)) : null;
  if (role) return { role: role.id, label: `${role.name} (${agentName(role.agent)})` };
  throw new Error(say('Choose who takes over: Claude, Codex or a role.', 'Kimin devralacağını seçin: Claude, Codex ya da bir görev.'));
}
