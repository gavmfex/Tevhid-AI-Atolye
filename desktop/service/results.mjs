import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// A finished turn's result for the Work net: a picture of the work's last state and what was done.
// The picture is chosen from the work itself: an image the agent opened to check its work in the last
// turn wins (a screenshot of the changed screen: the change was verified by eye), then an image the turn
// changed in the project; otherwise
// the tool the work is about (Blender, Unity or the Android screen), guessed from the chat's role and
// its words, is captured if it is open. Work with nothing to show (code, text) keeps only its summary.

const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;
const SIGNS = {
  blender: /blender|model|rig|animasyon|animation|mesh|doku|texture|render|sculpt|uv\b|kemik|bone/g,
  android: /emülatör|emulator|android|apk|fps|performans|performance|cihaz|device|telefon|adb\b/g,
  unity: /unity|sahne|scene|prefab|canvas|arayüz|\bui\b|menü|menu|hud|oyun içi|in-game/g,
};

/** Which tool shows this work, or null: the role's MCP servers count most, then the chat's own words. */
export function resultKind({ role, roleName, firstPrompt, preview }, mcp = []) {
  const text = `${roleName || ''} ${role || ''} ${firstPrompt || ''} ${preview || ''}`.toLocaleLowerCase('tr');
  const score = Object.fromEntries(Object.entries(SIGNS).map(([kind, pattern]) => [kind, (text.match(pattern) || []).length]));
  for (const server of mcp || []) { const name = String(server).toLowerCase(); if (name.includes('blender')) score.blender += 3; if (name.includes('unity')) score.unity += 3; if (name.includes('android') || name.includes('adb')) score.android += 3; }
  const [kind, best] = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  return best > 0 ? kind : null;
}

/** The last image the agent looked at (Read) in a chat's last turn, as an absolute path: its visual check. */
export function checkedImage(messages, cwd) {
  const list = messages || [];
  const start = list.map(message => message.role).lastIndexOf('user') + 1;
  const reads = list.slice(start).filter(message => message.role === 'assistant').flatMap(message => message.blocks || [])
    .filter(block => block.type === 'tool' && block.name === 'Read' && IMAGE.test(String(block.input?.file_path || '')));
  const file = reads.length ? String(reads[reads.length - 1].input.file_path) : null;
  return file ? path.resolve(cwd || '.', file) : null;
}

/** The files the agent wrote or edited in a chat's last turn (Claude's Write/Edit, Codex's FileChange), as absolute paths. */
export function writtenFiles(messages, cwd) {
  const list = messages || [];
  const start = list.map(message => message.role).lastIndexOf('user') + 1;
  return list.slice(start).filter(message => message.role === 'assistant').flatMap(message => message.blocks || [])
    .filter(block => block.type === 'tool' && !block.isError)
    .flatMap(block => /^(?:Write|Edit|MultiEdit)$/.test(block.name) ? [block.input?.file_path] : block.name === 'FileChange' && Array.isArray(block.input?.changes) ? block.input.changes.map(change => change?.path) : [])
    .filter(file => typeof file === 'string' && file).map(file => path.resolve(cwd || '.', file));
}

/** The last image a turn left in the project (added or changed), as an absolute path. */
export function changedImage(files, projectRoot) {
  const image = [...(files || [])].reverse().find(file => IMAGE.test(file.path) && file.status !== 'D');
  return image && projectRoot ? path.join(projectRoot, image.path) : null;
}

const pad = value => String(value).padStart(2, '0');
/** Saves a captured picture under inbox/sonuclar/<day>/, where the Workshop can show it. */
export async function saveResultImage(repo, data, label) {
  const now = new Date();
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const slug = String(label || 'sonuc').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'sonuc';
  const folder = path.join(repo, 'inbox', 'sonuclar', day);
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, `${slug}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.png`);
  await writeFile(file, data);
  return file;
}

/** Saves a working chat's live picture of a tool as inbox/sonuclar/canli/<kind>.png: one file per tool,
 *  written over each time, so live pictures do not pile up. */
export async function saveLiveImage(repo, data, kind) {
  const folder = path.join(repo, 'inbox', 'sonuclar', 'canli');
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, `${kind}.png`);
  await writeFile(file, data);
  return file;
}

/** "- " lines of a summary answer as a short list (at most four items). */
export function summaryLines(output) {
  return String(output || '').split('\n').map(line => line.trim()).filter(line => /^[-•*]\s+/.test(line))
    .map(line => line.replace(/^[-•*]\s+/, '').replace(/\*\*/g, '').trim()).filter(Boolean).slice(0, 4).map(line => line.slice(0, 160));
}

// A build or run the agent started: the command's first word (or a whole Unity/Godot call) tells it.
const BUILD = /\b(?:build|compile|assemble\w*|gradlew?|msbuild|xcodebuild|tsc|webpack)\b|-buildTarget\b|-executeMethod\b|\bdotnet\s+publish\b/i;
const RUN = /\badb\s+(?:install|shell\s+(?:am\s+start|monkey))\b|\b(?:dotnet|cargo|flutter)\s+run\b|\brun-(?:android|ios)\b|\bexpo\s+(?:start|run)\b|\bgodot\b|\blove\s+\.|\bnpm\s+(?:run\s+)?(?:start|dev)\b/i;
// Lines that only look around (list, read, search, move) are not a build even when a path says "build".
const LOOK = /^(?:cd|ls|dir|cat|type|head|tail|grep|rg|find|sed|awk|echo|git|get-content|get-childitem|select-string|test-path|rm|del|mkdir|cp|mv|copy|move|where|which|wc|stat)\b/i;
const MCP_RUN = /(?:^|_)(?:build|play|run_game|enter_play_mode)(?:_|$)/i;
/** The last build or run the agent did in a chat, from its tool calls: what it ran, whether it worked and,
 *  when it did not, the first error line. null when it built or ran nothing. */
export function lastRun(messages) {
  const blocks = (messages || []).filter(message => message.role === 'assistant').flatMap(message => message.blocks || [])
    .filter(block => block.type === 'tool' && block.done !== false);
  for (const block of blocks.reverse()) {
    let kind = null, command = '';
    if (/^(?:Bash|PowerShell)$/.test(block.name)) {
      const parts = String(block.input?.command || '').split(/&&|\|\||;|\n/).map(part => part.trim()).filter(part => part && !LOOK.test(part));
      const run = parts.find(part => RUN.test(part)), build = parts.find(part => BUILD.test(part));
      kind = run ? 'run' : build ? 'build' : null;
      command = run || build || '';
    } else if (block.name?.startsWith('mcp__') && MCP_RUN.test(block.name.split('__').pop())) {
      kind = /build/i.test(block.name) ? 'build' : 'run';
      command = block.name.split('__').slice(1).join(' · ');
    }
    if (!kind) continue;
    const ok = !block.isError;
    const lines = String(block.result || '').split('\n').map(line => line.trim()).filter(Boolean);
    const error = ok ? null : (lines.find(line => /error|hata|failed|exception|cannot|not found/i.test(line)) || lines[lines.length - 1] || '').slice(0, 200) || null;
    return { kind, command: command.replace(/\s+/g, ' ').slice(0, 160), ok, error };
  }
  return null;
}
