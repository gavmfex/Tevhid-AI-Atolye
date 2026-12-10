import { open, stat, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { StringDecoder } from 'node:string_decoder';
import { answerTail, say } from './util.mjs';
import { codexHelperEvents, helperEvents } from './helpers.mjs';

export function completedTurn(record, agent) {
  if (agent === 'codex' && record.type === 'event_msg' && record.payload?.type === 'task_complete') return { kind: 'turn-completed', id: record.payload.turn_id, text: say('The agent finished its turn. Review the result.', 'Ajan işini bitirdi. Sonucu inceleyin.'), preview: answerTail(record.payload.last_agent_message) };
  // Claude writes thinking and text as separate records with the same message ID
  // and stop reason. Only the actual final answer creates a completion notice.
  if (agent === 'claude' && !record.isSidechain && record.type === 'assistant' && record.message?.stop_reason === 'end_turn' && record.message.content?.some(item => item.type === 'text')) return { kind: 'turn-completed', id: record.message.id, text: say('The agent finished its turn. Review the result.', 'Ajan işini bitirdi. Sonucu inceleyin.'), preview: answerTail(record.message.content.filter(item => item.type === 'text').map(item => item.text).join('\n')) };
  if (agent === 'claude' && !record.isSidechain && record.type === 'system' && record.subtype === 'api_error') return { kind: 'attention', ask: 'error', text: say('The agent reported an API error.', 'Ajan bir API hatası bildirdi.') };
  return null;
}

/** What the user typed in a terminal chat, for its automatic title. */
export function userPrompt(record, agent) {
  if (agent === 'codex' && record.type === 'event_msg' && record.payload?.type === 'user_message' && typeof record.payload.message === 'string') return record.payload.message;
  if (agent !== 'claude' || record.isSidechain || record.isMeta || record.type !== 'user' || record.toolUseResult) return null;
  const content = record.message?.content;
  const text = typeof content === 'string' ? content : Array.isArray(content) && !content.some(item => item.type === 'tool_result') ? content.filter(item => item.type === 'text').map(item => item.text).join('\n') : '';
  return text && !/^\s*(?:<|\[Request interrupted|Caveat:)/.test(text) ? text : null;
}

export function nativeActivity(record, agent) {
  const completed = completedTurn(record, agent);
  if (completed) return completed;
  if (agent === 'codex' && record.type === 'event_msg') {
    if (record.payload?.type === 'task_started') return { kind: 'turn-started' };
    if (record.payload?.type === 'turn_aborted') return { kind: 'turn-interrupted' };
  }
  if (agent === 'claude' && !record.isSidechain) {
    if (record.type === 'user' && !record.isMeta) {
      const content = record.message?.content;
      const interrupted = value => typeof value === 'string' && value.startsWith('[Request interrupted by user');
      if (interrupted(content) || Array.isArray(content) && content.some(item => item.type === 'text' && interrupted(item.text))) return { kind: 'turn-interrupted' };
      // Tool results also confirm ongoing work; file snapshots and metadata do not.
      if (content) return { kind: 'turn-started' };
    }
    if (record.type === 'assistant' && record.message?.stop_reason !== 'end_turn') return { kind: 'turn-started' };
  }
  return null;
}

function updateQuestions(record, agent, waiting) {
  if (agent === 'codex' && record.type === 'response_item') {
    const item = record.payload;
    if (item?.type === 'function_call' && item.name === 'request_user_input' && item.call_id) waiting.add(item.call_id);
    if (item?.type === 'function_call_output') waiting.delete(item.call_id);
  }
  if (agent === 'claude' && !record.isSidechain && !record.isMeta && Array.isArray(record.message?.content)) {
    for (const item of record.message.content) {
      if (record.type === 'assistant' && item?.type === 'tool_use' && ['AskUserQuestion', 'ExitPlanMode'].includes(item.name) && item.id) waiting.add(item.id);
      if (record.type === 'user' && item?.type === 'tool_result') waiting.delete(item.tool_use_id);
    }
  }
}

// Only read records appended after this managed session starts. These files belong
// to the native CLI; the Workshop never modifies them or replaces the user's hooks.
export function tailNativeFile(file, agent, onEvent, from = 0) {
  let offset = from, partial = '', closed = false, reading = false, decoder = new StringDecoder('utf8');
  const questions = new Set();
  const tick = async () => {
    if (closed || reading) return;
    reading = true;
    try {
      const info = await stat(file);
      if (info.size < offset) { offset = 0; partial = ''; decoder = new StringDecoder('utf8'); questions.clear(); }
      if (info.size === offset) return;
      if (info.size - offset > 4 * 1024 * 1024) { offset = info.size - 4 * 1024 * 1024; partial = ''; decoder = new StringDecoder('utf8'); }
      const handle = await open(file, 'r');
      try {
        const buffer = Buffer.alloc(info.size - offset);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
        offset += bytesRead;
        const lines = (partial + decoder.write(buffer.subarray(0, bytesRead))).split('\n');
        partial = lines.pop() || '';
        for (const line of lines) {
          try {
            const record = JSON.parse(line);
            const prompt = userPrompt(record, agent);
            if (prompt && !closed) onEvent({ kind: 'prompt', text: prompt });
            let event = nativeActivity(record, agent);
            const wasWaiting = questions.size > 0;
            updateQuestions(record, agent, questions);
            if (event?.kind === 'turn-completed' || event?.kind === 'turn-interrupted') questions.clear();
            else if (questions.size) event = wasWaiting ? null : { kind: 'attention' };
            else if (wasWaiting) event = { kind: 'turn-started' };
            if (event && !closed) onEvent(event);
            for (const item of agent === 'claude' ? helperEvents(record) : agent === 'codex' ? codexHelperEvents(record) : []) if (!closed) onEvent({ kind: 'helper', event: item });
          } catch { /* Partial records are ignored, never guessed. */ }
        }
      } finally { await handle.close(); }
    } catch { /* CLI may not have created its transcript yet. */ }
    finally { reading = false; }
  };
  const timer = setInterval(tick, 400); timer.unref(); tick();
  return () => { closed = true; clearInterval(timer); };
}

export async function claudeTranscript(cwd, nativeId) {
  const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  const escaped = cwd.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
  const folders = await readdir(root).catch(() => []);
  const folder = folders.find(item => item.toLowerCase() === escaped) || cwd.replace(/[^a-zA-Z0-9]/g, '-');
  return path.join(root, folder, `${nativeId}.jsonl`);
}

export { codexTranscript } from './codex-history.mjs';
