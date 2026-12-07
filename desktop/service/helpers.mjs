import { open, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

// Sub-agents a Claude chat hands work to (its Agent tool), for the Work net: each is drawn as a small card
// above or below its chat with its kind, model, task and state, so a chat whose own agent only waits for
// its helpers still shows as working. Only the chat's own records are read: the Agent call starts a
// helper, its tool result ends it (a background helper's result only says it was launched), and a task
// notification ends a background one. A finished background helper can be resumed: the chat sends it a
// message (its SendMessage tool, addressed to the helper's agent ID) and, once the result confirms it (or
// says nothing either way), the helper is at work again until its next task notification. A message to
// anyone else (a peer chat, the main agent) changes nothing. The model is the one the call asked for
// until the helper's own stream or transcript shows the model that really ran. The chat's own model is
// noted on the way. A Codex chat writes its sub-agents' start, new messages and end in its own transcript
// (SubAgentActivity). An agent's shell command that runs the other agent's CLI counts as a helper too, with
// `agent` naming the CLI so its badge takes that agent's colour; a helper without `agent` is the chat's own.

const KEEP = 12;
const isAgentTool = name => name === 'Agent' || name === 'Task';
const textOf = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(item => item?.type === 'text' ? item.text : '').join('\n') : '';
const clip = (value, size) => { const text = String(value || '').trim(); return text.length > size ? `${text.slice(0, size - 1)}…` : text; };
const isSendTool = name => name === 'SendMessage';
const isShellTool = name => name === 'Bash' || name === 'PowerShell';
// SendMessage calls still waiting for their result, per chat: call ID -> the agent ID it was sent to.
const sending = new WeakMap();
const STATES = { completed: 'done', failed: 'failed', error: 'failed', killed: 'stopped', stopped: 'stopped', cancelled: 'stopped' };

/** A helper's own words: without the frame Claude Code puts around a hand-back (its note, then the report
 *  indented) and without the internal agent ID line after it. */
function report(text) {
  const body = text.split(/\n\s*agentId:/)[0];
  const framed = /^\s*\[Subagent hand-back\][\s\S]*?The report follows:\s*\n/.exec(body);
  return framed ? body.slice(framed[0].length).replace(/^ {2}/gm, '') : body;
}

/** The helper a SendMessage result says it resumed, and whether the send failed. The result is JSON
 *  ({"success":true,"message":"Resuming agent a8c77c3","resumedAgentId":"a8c77c3b45396f6ef"}) or plain text. */
function resumeOf(text, extra) {
  let data = extra && typeof extra === 'object' ? extra : null;
  if (!data && /^\s*\{/.test(text)) try { const parsed = JSON.parse(text); if (parsed && typeof parsed === 'object') data = parsed; } catch { /* Plain text. */ }
  const resumed = typeof data?.resumedAgentId === 'string' ? data.resumedAgentId : /"resumedAgentId"\s*:\s*"([\w-]+)"/.exec(text)?.[1] || null;
  return { resumed, failed: data?.success === false };
}

/** Task notifications in a text: the helpers they name, how they ended and what they said. */
function notices(text) {
  if (!text || !text.includes('<task-notification>')) return [];
  return text.split('<task-notification>').slice(1).flatMap(part => {
    const body = part.split('</task-notification>')[0];
    const ids = [...body.matchAll(/<task-id>\s*([^<\s]+)\s*<\/task-id>/g)].map(match => match[1]);
    const status = /<status>\s*([^<\s]+)\s*<\/status>/.exec(body)?.[1] || 'completed';
    const said = /<result>([\s\S]*?)<\/result>/.exec(body)?.[1] || /<summary>([\s\S]*?)<\/summary>/.exec(body)?.[1] || '';
    return ids.map(agentId => ({ kind: 'notice', agentId, state: STATES[status.toLowerCase()] || 'done', text: said }));
  });
}

// A CLI at the start of a command (after a separator or PowerShell's `&`), with or without its path.
const startsWith = (name, then) => new RegExp(`(?:^|[\\n;&|(])\\s*(?:&\\s*)?(?:"[^"\\n]*[\\\\/]|'[^'\\n]*[\\\\/]|[^\\s"';&|()]*[\\\\/])?${name}(?:\\.exe|\\.cmd)?["']?\\s+${then}`, 'i');
const CODEX_RUN = startsWith('codex', 'exec\\b'), CLAUDE_RUN = startsWith('claude', '(?:[^\\n;&|]*\\s)?(?:-p|--print)\\b');
const CLI_NAMES = { codex: 'Codex', claude: 'Claude' };

/** The agent a shell command runs as a one-off job (`codex exec`, the codex-gorsel script, `claude -p`), or null. */
export function cliAgent(command) {
  const text = String(command || '');
  if (/\s--(?:help|version)\b/.test(text)) return null;
  if (CODEX_RUN.test(text) || (/\bnode\b/.test(text) && text.includes('codex-image.mjs') && !text.includes('--collect'))) return 'codex';
  return CLAUDE_RUN.test(text) ? 'claude' : null;
}

/** The start event of a shell command that runs another agent, or null. */
export function cliHelperStart(id, command, description, background = false) {
  const agent = cliAgent(command);
  return agent && { kind: 'start', id, agent, input: { subagent_type: CLI_NAMES[agent], description, prompt: String(command), run_in_background: background } };
}

/** Helper events in one record of a Codex transcript. */
export function codexHelperEvents(record) {
  const item = record?.type === 'event_msg' && record.payload?.type === 'item_completed' ? record.payload.item : null;
  if (item?.type !== 'SubAgentActivity' || !item.agent_thread_id) return [];
  const id = item.agent_thread_id;
  const start = { kind: 'start', id, input: { description: String(item.agent_path || '').split('/').pop().replaceAll('_', ' '), model: item.model, run_in_background: true } };
  if (item.kind === 'started') return [start];
  // A message to a helper that had finished puts it back to work; a chat reopened mid-work first meets it here.
  if (item.kind === 'interacted') return [start, { kind: 'wake', id }];
  return item.kind === 'completed' ? [{ kind: 'result', id, text: '' }] : [];
}

/** Helper events in one record of a Claude chat: a transcript line or a stream-json event. */
export function helperEvents(record) {
  if (!record || typeof record !== 'object') return [];
  // A helper's own messages (stream-json) carry the call they belong to: they tell its model.
  if (record.parent_tool_use_id) return record.type === 'assistant' && record.message?.model ? [{ kind: 'model', id: record.parent_tool_use_id, model: record.message.model }] : [];
  if (record.isSidechain) return [];
  if (record.type === 'system' && record.subtype === 'task_notification' && record.task_id) return [{ kind: 'notice', agentId: String(record.task_id), state: STATES[String(record.status || '').toLowerCase()] || 'done', text: String(record.summary || '') }];
  if (record.type === 'queue-operation') return notices(typeof record.content === 'string' ? record.content : '');
  const content = record.message?.content;
  const events = [];
  if (record.type === 'assistant') {
    if (record.message?.model && record.message.model !== '<synthetic>') events.push({ kind: 'own-model', model: record.message.model });
    for (const item of Array.isArray(content) ? content : []) {
      if (item?.type !== 'tool_use' || !item.id) continue;
      if (isAgentTool(item.name)) events.push({ kind: 'start', id: item.id, input: item.input || {} });
      else if (isSendTool(item.name) && typeof item.input?.to === 'string' && item.input.to) events.push({ kind: 'send', id: item.id, to: item.input.to });
      else if (isShellTool(item.name)) { const start = cliHelperStart(item.id, item.input?.command, item.input?.description, !!item.input?.run_in_background); if (start) events.push(start); }
    }
  }
  if (record.type === 'user') {
    for (const item of Array.isArray(content) ? content : []) {
      if (item?.type !== 'tool_result' || !item.tool_use_id) continue;
      const text = textOf(item.content);
      const launched = /^\s*Async agent launched/i.test(text), command = /^\s*Command running in background with ID:\s*([\w-]+)/i.exec(text);
      if (launched || command) { events.push({ kind: 'launched', id: item.tool_use_id, agentId: command?.[1] || /agentId:\s*([\w-]+)/.exec(text)?.[1] || null }); continue; }
      // A transcript also keeps the tool's own answer beside the message.
      const { resumed, failed } = resumeOf(text, content.length === 1 ? record.toolUseResult : null);
      events.push({ kind: 'result', id: item.tool_use_id, text, error: !!item.is_error, failed, resumed });
    }
    events.push(...notices(textOf(content)));
  }
  return events;
}

/** Applies one helper event to a chat; true when something on its cards changed. */
export function applyHelper(session, event, now = new Date().toISOString()) {
  if (event.kind === 'own-model') {
    if (session.runModel === event.model) return false;
    session.runModel = event.model;
    return true;
  }
  const list = session.helpers || (session.helpers = []);
  if (event.kind === 'start') {
    const input = event.input || {};
    const known = list.find(item => item.id === event.id);
    if (known) return false;
    const prompt = String(input.prompt || '');
    list.push({ id: event.id, agentId: null, agent: event.agent || null, kind: String(input.subagent_type || 'general-purpose'), task: clip(input.description || prompt.split('\n')[0], 120), prompt: clip(prompt, 3000), model: input.model ? String(input.model) : null, ranModel: null, background: !!input.run_in_background, state: 'working', startedAt: now, endedAt: null, result: '' });
    // The newest helpers stay; finished ones go first.
    while (list.length > KEEP) { const old = list.findIndex(item => item.state !== 'working'); list.splice(old >= 0 ? old : 0, 1); }
    return true;
  }
  if (event.kind === 'send') {
    // Only a message to one of this chat's helpers can resume it; its result decides.
    if (!list.some(item => item.agentId && item.agentId === event.to)) return false;
    const calls = sending.get(session) || new Map();
    sending.set(session, calls.set(event.id, event.to));
    return false;
  }
  if (event.kind === 'result' && !list.some(item => item.id === event.id)) {
    const to = sending.get(session)?.get(event.id);
    sending.get(session)?.delete(event.id);
    if (event.error || event.failed || (!to && !event.resumed)) return false;
    const helper = list.find(item => item.agentId && (item.agentId === event.resumed || item.agentId === to));
    if (!helper || helper.state === 'working') return false;
    Object.assign(helper, { state: 'working', endedAt: null, result: '', resumedAt: now, resumes: (helper.resumes || 0) + 1 });
    return true;
  }
  const helper = event.kind === 'notice' ? list.find(item => item.agentId === event.agentId) : list.find(item => item.id === event.id);
  if (!helper) return false;
  if (event.kind === 'model') {
    if (helper.ranModel === event.model) return false;
    helper.ranModel = event.model;
    return true;
  }
  if (event.kind === 'launched') { helper.background = true; helper.agentId = event.agentId; return true; }
  if (event.kind === 'report') { if (helper.state === 'working' || helper.result) return false; helper.result = clip(event.text, 1500); return true; }
  if (event.kind === 'wake') {
    if (helper.state === 'working') return false;
    Object.assign(helper, { state: 'working', endedAt: null, result: '', resumedAt: now, resumes: (helper.resumes || 0) + 1 });
    return true;
  }
  if (helper.state !== 'working') return false;
  helper.state = event.kind === 'notice' ? event.state : event.error ? 'failed' : 'done';
  helper.endedAt = now;
  helper.result = clip(report(String(event.text || '')), 1500);
  return true;
}

/** Helpers still marked working when their chat's agent is gone stop with it. */
export function stopHelpers(session, now = new Date().toISOString()) {
  let changed = false;
  for (const helper of session.helpers || []) if (helper.state === 'working') { helper.state = 'stopped'; helper.endedAt = now; changed = true; }
  return changed;
}

/** The model a terminal chat's helper ran on, from its transcript (<chat>/subagents/agent-*.jsonl, whose
 *  meta file names the Agent call); null until it has answered once. */
export async function helperModel(transcript, toolUseId) {
  const folder = path.join(transcript.replace(/\.jsonl$/i, ''), 'subagents');
  const names = await readdir(folder).catch(() => []);
  for (const name of names.filter(item => item.endsWith('.meta.json'))) {
    const meta = await readFile(path.join(folder, name), 'utf8').then(JSON.parse).catch(() => null);
    if (meta?.toolUseId !== toolUseId) continue;
    const handle = await open(path.join(folder, name.replace(/\.meta\.json$/, '.jsonl')), 'r').catch(() => null);
    if (!handle) return null;
    try {
      const buffer = Buffer.alloc(256 * 1024);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return /"model":"(claude-[^"]+)"/.exec(buffer.subarray(0, bytesRead).toString('utf8'))?.[1] || null;
    } finally { await handle.close(); }
  }
  return null;
}
