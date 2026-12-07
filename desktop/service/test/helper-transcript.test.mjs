import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { helperTranscript, readSubagent } from '../helper-transcript.mjs';

const jsonl = list => list.map(item => JSON.stringify(item)).join('\n') + '\n';
const record = [
  { type: 'user', timestamp: '2026-11-11T05:00:00.000Z', message: { role: 'user', content: 'Ölç ve raporla.' } },
  { type: 'user', isMeta: true, message: { role: 'user', content: 'meta' } },
  { type: 'assistant', uuid: 'a', timestamp: '2026-11-11T05:00:02.000Z', message: { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'Başlıyorum.' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls', description: 'Klasörü listele' } }, { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'C:\\a.md' } }] } },
  { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }, { type: 'tool_result', tool_use_id: 't2', content: 'yok', is_error: true }] } },
  'not json',
  { type: 'assistant', uuid: 'b', timestamp: '2026-11-11T05:00:09.000Z', message: { content: [{ type: 'text', text: 'Bitti: 3 dosya.' }] } },
];

test('a sub-agent record becomes its task, steps and last report', () => {
  const read = readSubagent(jsonl(record).replace('"not json"', 'not json'));
  assert.equal(read.task, 'Ölç ve raporla.');
  assert.equal(read.model, 'claude-sonnet-5-5');
  assert.deepEqual(read.steps.map(step => step.text || `${step.tool}:${step.detail}:${step.state}`), ['Başlıyorum.', 'Bash:Klasörü listele:done', 'Read:C:\\a.md:failed', 'Bitti: 3 dosya.']);
  assert.equal(read.report, 'Bitti: 3 dosya.');
  assert.equal(read.startedAt, '2026-11-11T05:00:00.000Z');
  assert.equal(readSubagent(''), null);
});

test('the record is found by agent id, by the Agent call id, or reported missing', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'helper-transcript-'));
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = base;
  try {
    const cwd = path.join(base, 'Beyin Klasörü'), nativeId = '11111111-2222-3333-4444-555555555555';
    const dir = path.join(base, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), nativeId, 'subagents');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'agent-abc.jsonl'), jsonl(record.filter(item => typeof item === 'object')));
    await writeFile(path.join(dir, 'agent-fg.jsonl'), jsonl([record[0]]));
    await writeFile(path.join(dir, 'agent-fg.meta.json'), JSON.stringify({ toolUseId: 'toolu_fg' }));
    const helper = (id, agentId, extra = {}) => ({ id, agentId, task: id, kind: 'general-purpose', prompt: 'İstem', state: 'done', startedAt: '2026-11-11T05:00:00.000Z', endedAt: null, result: 'Kartın sonucu', model: null, ranModel: null, ...extra });
    const session = { agent: 'claude', cwd, nativeId, helpers: [helper('toolu_bg', 'abc'), helper('toolu_fg', null), helper('toolu_none', 'gone')] };
    const bg = await helperTranscript(session, 'toolu_bg');
    assert.equal(bg.found, true);
    assert.equal(bg.report, 'Bitti: 3 dosya.');
    const fg = await helperTranscript(session, 'toolu_fg');
    assert.equal(fg.found, true);
    assert.equal(fg.task, 'Ölç ve raporla.');
    assert.equal(fg.report, 'Kartın sonucu', 'no words of its own yet: the card’s result');
    const none = await helperTranscript(session, 'toolu_none');
    assert.deepEqual([none.found, none.missing, none.task, none.helper.startedAt], [false, 'record', 'İstem', '2026-11-11T05:00:00.000Z']);
    assert.deepEqual(await helperTranscript(session, 'unknown'), { found: false, missing: 'helper', helper: null });
    assert.equal((await helperTranscript({ ...session, agent: 'codex' }, 'toolu_bg')).found, false);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before;
    await rm(base, { recursive: true, force: true });
  }
});
