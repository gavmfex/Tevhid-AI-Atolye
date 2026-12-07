import { open, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { patchOf } from './gui-chat.mjs';

// Claude Code conversations started outside the workshop (a terminal, VS Code), as `claude --resume` lists them:
// the newest first, with their folder and first request, so one can be continued here as a visual chat. The list
// reads only the start and end of each file; continuing one turns its record into the chat's messages.

const HEAD = 256 * 1024, TAIL = 64 * 1024, KEEP = 600;
const clip = (text, size) => { const value = String(text || '').replace(/\s+/g, ' ').trim(); return value.length > size ? `${value.slice(0, size - 1)}…` : value; };
async function slice(file, size, from) {
  const handle = await open(file, 'r');
  try { const buffer = Buffer.alloc(size); const { bytesRead } = await handle.read(buffer, 0, size, from); return buffer.subarray(0, bytesRead).toString('utf8'); } finally { await handle.close(); }
}
const records = text => text.split('\n').flatMap(line => { try { const record = JSON.parse(line); return record && typeof record === 'object' ? [record] : []; } catch { return []; } });
/** What the user typed in a record, leaving out tool results, the CLI's own notes and commands. */
function promptOf(record) {
  if (record?.type !== 'user' || record.isMeta || record.isSidechain) return null;
  const content = record.message?.content;
  if (Array.isArray(content) && content.some(item => item?.type === 'tool_result')) return null;
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(item => item?.type === 'text').map(item => item.text).join('\n') : '';
  if (!text.trim() || /^\s*(?:<|\[Request interrupted|Caveat:)/.test(text)) return null;
  return text.trim();
}

/** The conversations of the last `days`, newest first; `known` holds ids the workshop already has. */
export async function claudeConversations({ home, known = new Set(), days = 60, limit = 150 }) {
  const root = path.join(home, '.claude', 'projects');
  const since = Date.now() - days * 86400000;
  const files = [];
  for (const folder of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!folder.isDirectory()) continue;
    for (const entry of await readdir(path.join(root, folder.name), { withFileTypes: true }).catch(() => [])) {
      const id = entry.name.slice(0, -6);
      if (!entry.isFile() || !entry.name.endsWith('.jsonl') || known.has(id)) continue;
      const file = path.join(root, folder.name, entry.name), info = await stat(file).catch(() => null);
      if (info && info.size > 0 && info.mtimeMs >= since) files.push({ id, file, at: info.mtimeMs, size: info.size });
    }
  }
  files.sort((a, b) => b.at - a.at);
  const found = [];
  for (const item of files) {
    if (found.length >= limit) break;
    const head = records(await slice(item.file, HEAD, 0).catch(() => ''));
    const tail = item.size > HEAD ? records(await slice(item.file, TAIL, item.size - TAIL).catch(() => '')) : [];
    const cwd = head.find(record => typeof record.cwd === 'string')?.cwd;
    const first = head.map(promptOf).find(Boolean);
    if (!cwd || !first) continue;
    const last = [...head, ...tail].reduce((value, record) => record.type === 'last-prompt' && typeof record.lastPrompt === 'string' ? record.lastPrompt : promptOf(record) || value, first);
    found.push({ id: item.id, cwd, title: clip(first, 90), last: clip(last, 160), updatedAt: new Date(item.at).toISOString(), size: item.size });
  }
  return found;
}

/** The file of one conversation, by its id. */
export async function conversationFile(home, id) {
  if (!/^[\w-]{8,80}$/.test(String(id || ''))) throw new Error('Unknown conversation');
  const root = path.join(home, '.claude', 'projects');
  for (const folder of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    const file = path.join(root, folder.name, `${id}.jsonl`);
    if (folder.isDirectory() && await stat(file).then(info => info.isFile(), () => false)) return file;
  }
  return null;
}

/** A conversation's record as visual chat messages: the user's requests, the answers with their steps and results. */
export async function transcriptMessages(file) {
  const messages = [], tools = new Map();
  let current = null;
  for (const record of records(await readFile(file, 'utf8'))) {
    if (record.isSidechain) continue;
    const at = typeof record.timestamp === 'string' ? record.timestamp : new Date().toISOString();
    const prompt = promptOf(record);
    if (prompt) { current = null; messages.push({ id: randomUUID(), at, role: 'user', text: prompt, uuid: record.uuid }); continue; }
    if (record.type === 'assistant' && Array.isArray(record.message?.content)) {
      const id = record.message.id || record.uuid;
      if (current?.messageId !== id) { current = { messageId: id, message: { id: randomUUID(), at, role: 'assistant', blocks: [] } }; messages.push(current.message); }
      const { message } = current;
      if (record.uuid) message.entry = record.uuid;
      for (const item of record.message.content) {
        if (item?.type === 'text' && item.text) message.blocks.push({ type: 'text', text: item.text });
        else if (item?.type === 'thinking' && item.thinking) message.blocks.push({ type: 'thinking', text: item.thinking });
        else if (item?.type === 'tool_use') { const block = { type: 'tool', id: item.id, name: item.name, input: item.input || {}, done: false }; message.blocks.push(block); tools.set(item.id, block); }
      }
      continue;
    }
    if (record.type === 'user' && Array.isArray(record.message?.content)) {
      const results = record.message.content.filter(item => item?.type === 'tool_result');
      for (const item of results) {
        const block = tools.get(item.tool_use_id);
        if (!block) continue;
        const text = typeof item.content === 'string' ? item.content : Array.isArray(item.content) ? item.content.map(part => part?.type === 'text' ? part.text : '').join('\n') : '';
        Object.assign(block, { result: text.length > 12000 ? `${text.slice(0, 12000)}…` : text, isError: !!item.is_error, done: true });
        const patch = results.length === 1 && !item.is_error ? patchOf(block.name, record.toolUseResult) : null;
        if (patch) block.patch = patch;
      }
    }
  }
  for (const block of tools.values()) block.done = true;
  return messages.filter(message => message.role === 'user' || message.blocks.length).slice(-KEEP);
}
