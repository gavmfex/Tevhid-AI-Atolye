import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChatLeftovers, looksTemporary } from '../chat-leftovers.mjs';
import { Sessions } from '../sessions.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const exists = file => access(file).then(() => true, () => false);
const put = async (file, text = 'x') => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, text); return file; };

test('names and places count as temporary, a lasting tool in a project does not', () => {
  assert.equal(looksTemporary(path.resolve('/o/.cache/voice-apply.py')), true);
  assert.equal(looksTemporary(path.resolve('/o/test/_tmp-zoom-check.mjs')), true);
  assert.equal(looksTemporary(path.resolve('/o/Docs/Modeller/Mescit/mescit_atolye.py')), false);
  assert.equal(looksTemporary(path.resolve('/o/.claude/skills/template/run.py')), false);
  assert.equal(looksTemporary(path.resolve('/temp/Oyun/Docs/run.py'), path.resolve('/temp/Oyun')), false, 'a project kept under a folder named temp');
  assert.equal(looksTemporary(path.resolve('/temp/Oyun/.cache/run.py'), path.resolve('/temp/Oyun')), true);
});

test('a deleted chat offers only what it left behind, and only what is ticked goes', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'chat-leftovers-'));
  const stateDir = path.join(repo, 'state'), tempRoot = path.join(repo, 'os-temp'), project = path.join(repo, 'project');
  const configDir = path.join(repo, 'claude-home');
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = configDir;
  const sessions = await new Sessions(repo, stateDir).init();
  try {
    const concept = await put(path.join(repo, 'inbox/attachments/2026-11-05/Mescit konsept.png'), 'concept');
    const unused = await put(path.join(repo, 'inbox/attachments/2026-11-05/Deneme.png'), 'draft');
    const model = await put(path.join(repo, 'inbox/attachments/2026-11-05/mescit.blend'), 'blend');
    const copiedModel = await put(path.join(repo, 'inbox/attachments/2026-11-05/kopya.blend'), 'copied blend');
    await put(path.join(project, 'Assets/kopya.blend'), 'copied blend');
    const recorded = await put(path.join(repo, 'inbox/sonuclar/2026-11-05/planda.png'), 'in the plan');
    const live = await put(path.join(repo, 'inbox/sonuclar/canli/unity.png'), 'live');
    const shared = await put(path.join(repo, 'inbox/sonuclar/2026-11-05/ortak.png'), 'shared');
    const scratch = await put(path.join(tempRoot, 'mescit-fix/patch.py'));
    const fromBash = await put(path.join(tempRoot, 'mescit-fix/out.log'));
    const printed = await put(path.join(tempRoot, 'someone-elses-test/sessions.json'));
    const lasting = await put(path.join(project, 'Docs/mescit_atolye.py'));
    const cached = await put(path.join(project, '.cache/apply.py'));
    const trackedTemp = await put(path.join(project, 'scripts/temp-tool.py'));
    await put(path.join(project, 'Assets/konsept-kopya.png'), 'concept');
    const away = await put(path.join(repo, 'elsewhere/secret.txt'));
    const transcript = await put(path.join(configDir, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'), 'native-1.jsonl'), '{"type":"assistant"}\n');
    const subagent = await put(path.join(path.dirname(transcript), 'native-1/subagents/a.jsonl'), 'sub');
    await put(path.join(repo, 'workspace/planlar/p/plan.json'), JSON.stringify({ image: 'planda.png' }));

    const chat = { id: 'c1', name: 'Mescit', agent: 'claude', view: 'gui', cwd: project, nativeId: 'native-1', hasConversation: true, open: false, createdAt: new Date().toISOString() };
    sessions.items.set('c1', sessions.make(chat));
    sessions.items.set('c2', sessions.make({ ...chat, id: 'c2', name: 'Diğer', nativeId: 'native-2' }));
    await put(path.join(stateDir, 'gui/c1.json'), JSON.stringify({ messages: [
      { role: 'user', text: `şuna bak: ${concept} ve ${live} ve ${shared} ve ${model} ve ${copiedModel} ve ${recorded} ve inbox/attachments/2026-11-05/yok.png` },
      { role: 'assistant', blocks: [
        { type: 'tool', name: 'Write', input: { file_path: scratch, content: '' } },
        { type: 'tool', name: 'Write', input: { file_path: lasting, content: '' } },
        { type: 'tool', name: 'Write', input: { file_path: cached, content: '' } },
        { type: 'tool', name: 'Write', input: { file_path: trackedTemp, content: '' } },
        { type: 'tool', name: 'Bash', input: { command: `python x > ${fromBash}` } },
        { type: 'tool', name: 'Read', input: { file_path: away } },
        { type: 'tool', name: 'Bash', input: { command: 'npm test' }, output: `log: ${printed}` },
      ] },
    ] }));
    await put(path.join(stateDir, 'gui/c2.json'), JSON.stringify({ messages: [{ role: 'user', text: `ortak.png: ${shared}` }] }));

    const recycled = [];
    const leftovers = new ChatLeftovers({
      repo, sessions, tempRoot, viewUrl: file => `view:${file}`, tracked: async file => file === trackedTemp,
      recycle: async files => { recycled.push(...files); await Promise.all(files.map(file => rm(file))); },
    });

    const items = await leftovers.list(['c1']);
    const named = kind => items.filter(item => item.kind === kind).map(item => item.name).sort();
    assert.deepEqual(named('picture'), ['Mescit konsept.png'], 'not a live tool picture, a missing or unmentioned file, nor one another chat or the plan names');
    assert.deepEqual(named('model'), ['kopya.blend'], 'a model whose one copy is in inbox stays out');
    assert.deepEqual(named('temporary'), ['apply.py', 'out.log', 'patch.py'], 'a lasting tool, a file in Git, a merely read file and one a tool only printed stay out');
    assert.deepEqual(named('transcript'), [], 'the conversation record is not asked about');
    const of = name => items.find(item => item.name === name);
    assert.match(of('Mescit konsept.png').copyIn, /konsept-kopya\.png$/);
    assert.ok(of('Mescit konsept.png').url.startsWith('view:'));

    const refused = await leftovers.plan(['c1'], [away, lasting, unused, scratch, transcript]);
    assert.deepEqual(refused.map(item => item.name), ['patch.py'], 'a path the service did not offer is ignored');
    const records = await leftovers.records([sessions.get('c1')]);
    assert.deepEqual(records.map(item => item.name), ['native-1.jsonl']);
    assert.equal(records[0].size, 21 + 3, 'the transcript counts its helpers');

    await sessions.delete('c1');
    assert.deepEqual(await leftovers.recycleItems([...refused, ...records]), { recycled: 3 });
    assert.deepEqual(recycled.sort(), [scratch, subagent, transcript].sort());
    for (const file of [scratch, transcript, subagent]) assert.equal(await exists(file), false);
    assert.equal(await exists(path.dirname(subagent)), false, 'the emptied helper folder goes');
    assert.equal(await exists(path.dirname(transcript)), true);
    for (const file of [concept, unused, model, copiedModel, shared, recorded, lasting, cached, fromBash, away]) assert.equal(await exists(file), true, `${file} stays`);

    assert.equal(sessions.trash.find(item => item.id === 'c1').hasConversation, false);
    await sessions.restoreTrash(['c1']);
    assert.equal(sessions.items.get('c1').hasConversation, false, 'it starts a new conversation instead of resuming a deleted one');

    const needed = await put(path.join(path.dirname(transcript), 'native-3.jsonl'), '{}');
    const old = await put(path.join(path.dirname(transcript), 'native-4.jsonl'), '{}');
    sessions.items.set('c3', sessions.make({ ...chat, id: 'c3', nativeId: 'native-3' }));
    sessions.items.set('c5', sessions.make({ ...chat, id: 'c5', nativeId: 'native-5', forkOf: { nativeId: 'native-3' } }));
    assert.deepEqual(await leftovers.records([sessions.get('c3')]), [], 'a chat going on from this conversation still needs it');
    assert.equal(await exists(needed), true);

    // The trash clearing a chat from before this rule takes its transcript too.
    sessions.onPurge = chats => leftovers.records(chats).then(items => leftovers.recycleItems(items));
    sessions.items.set('c4', sessions.make({ ...chat, id: 'c4', nativeId: 'native-4' }));
    await sessions.delete('c4');
    assert.equal(await exists(old), true, 'deleting at this level leaves it for the service');
    await sessions.purge(['c4']);
    assert.equal(await exists(old), false);
  } finally {
    await sessions.close();
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved;
  }
});
