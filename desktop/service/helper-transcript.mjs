import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { claudeTranscript } from './native-events.mjs';

// A sub-agent's own conversation, read-only (Ultra Takip's sub-agent view). Claude Code keeps it beside the chat's
// record, `<projects>/<folder>/<session>/subagents/agent-<agentId>.jsonl` (its `.meta.json` names the Agent call's
// tool_use id), and a background one also as the task's output, `<tmp>/claude/<folder>/<session>/tasks/<agentId>.output`.
// The view shows the task, the steps (what it said and the tools it used) and its last report.

const STEPS = 400, TEXT = 4000;
const clip = (text, size) => { const value = String(text || '').trim(); return value.length > size ? `${value.slice(0, size - 1)}…` : value; };
const records = text => text.split('\n').flatMap(line => { try { const value = JSON.parse(line); return value && typeof value === 'object' ? [value] : []; } catch { return []; } });
const textOf = content => typeof content === 'string' ? content : Array.isArray(content) ? content.filter(item => item?.type === 'text').map(item => item.text || '').join('\n') : '';
/** One line for a tool call: its description, command, file, pattern or address. */
function detailOf(input = {}) {
  for (const key of ['description', 'command', 'file_path', 'path', 'pattern', 'url', 'query', 'prompt']) if (typeof input[key] === 'string' && input[key].trim()) return clip(input[key].split('\n')[0], 200);
  return '';
}

/** The task, steps and report of a sub-agent record; null when the record holds nothing. */
export function readSubagent(text) {
  let task = '', report = '', model = null, startedAt = null, endedAt = null;
  const steps = [], tools = new Map();
  for (const record of records(text)) {
    const at = typeof record.timestamp === 'string' ? record.timestamp : null;
    if (at) { startedAt ||= at; endedAt = at; }
    const content = record.message?.content;
    if (record.type === 'user' && !record.isMeta) {
      const results = Array.isArray(content) ? content.filter(item => item?.type === 'tool_result') : [];
      if (!task && !results.length && textOf(content).trim()) { task = clip(textOf(content), TEXT); continue; }
      for (const item of results) {
        const step = tools.get(item.tool_use_id);
        if (step) step.state = item.is_error ? 'failed' : 'done';
      }
    } else if (record.type === 'assistant' && Array.isArray(content)) {
      if (record.message?.model && record.message.model !== '<synthetic>') model = record.message.model;
      for (const item of content) {
        if (item?.type === 'text' && item.text?.trim()) { report = item.text.trim(); steps.push({ id: `${record.uuid || steps.length}-${steps.length}`, at, text: clip(item.text, TEXT) }); }
        else if (item?.type === 'tool_use') { const step = { id: item.id || String(steps.length), at, tool: String(item.name || ''), detail: detailOf(item.input), state: 'running' }; steps.push(step); tools.set(item.id, step); }
      }
    }
  }
  if (!task && !steps.length) return null;
  return { task, steps: steps.slice(-STEPS), more: Math.max(0, steps.length - STEPS), report: clip(report, TEXT * 3), model, startedAt, endedAt };
}

const configRoot = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

/** Where a helper's record may be, newest knowledge first: by its agent id, by its Agent call's id, then the task output. */
export async function subagentFiles(session, helper) {
  if (session.agent !== 'claude' || !session.nativeId) return [];
  const transcript = await claudeTranscript(session.cwd, session.nativeId);
  const folder = path.dirname(transcript), dir = path.join(folder, session.nativeId, 'subagents');
  const files = [];
  if (helper.agentId && /^[\w-]+$/.test(helper.agentId)) files.push(path.join(dir, `agent-${helper.agentId}.jsonl`));
  for (const name of await readdir(dir).catch(() => [])) {
    if (!name.endsWith('.meta.json')) continue;
    const meta = await readFile(path.join(dir, name), 'utf8').then(JSON.parse, () => null);
    if (meta?.toolUseId === helper.id) files.push(path.join(dir, name.replace(/\.meta\.json$/, '.jsonl')));
  }
  if (helper.agentId && /^[\w-]+$/.test(helper.agentId)) files.push(path.join(os.tmpdir(), 'claude', path.basename(folder), session.nativeId, 'tasks', `${helper.agentId}.output`));
  return [...new Set(files)];
}

/** What Ultra Takip shows for one of a chat's sub-agents; `found: false` when Claude Code kept no record of it. */
export async function helperTranscript(session, helperId) {
  const helper = (session.helpers || []).find(item => item.id === helperId);
  if (!helper) return { found: false, missing: 'helper', helper: null };
  const base = { helper: { id: helper.id, task: helper.task, kind: helper.kind, state: helper.state, startedAt: helper.startedAt, endedAt: helper.endedAt, model: helper.ranModel || helper.model } };
  for (const file of await subagentFiles(session, helper)) {
    const text = await readFile(file, 'utf8').catch(() => '');
    const read = text && readSubagent(text);
    if (read) return { found: true, ...base, ...read, task: read.task || helper.prompt, report: helper.state === 'working' ? read.report : read.report || helper.result };
  }
  return { found: false, missing: 'record', ...base, task: helper.prompt, report: helper.result };
}
