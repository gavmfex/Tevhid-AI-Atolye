import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../server.mjs';
import { CONDUCTOR_MCP, WORKER_TOOL_NAMES, conductorRunner, conductorTools, workerTools } from '../conductor.mjs';
import { ChatLayouts, chatPlaceKey } from '../chat-layout.mjs';
import { sleep } from '../util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');

/** Every file under a folder, for the check that nothing secret was written. */
async function filesUnder(folder) {
  const found = [];
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) found.push(...await filesUnder(file)); else if ((await stat(file).catch(() => null))?.size < 5_000_000) found.push(file); // a temp file may vanish meanwhile
  }
  return found;
}

test('the Beyin chat gets all the chat tools, every other chat the worker set, only during its turn', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'conductor-test-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const log = path.join(repo, 'args.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const codexLog = path.join(repo, 'codex.log');
  process.env.FAKE_CODEX_LOG = codexLog;
  const codexGuiBinary = () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] });
  const guiBinary = () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] });
  let service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary, codexGuiBinary, helperWaitMs: 1200 });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const entries = async () => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const calls = async () => (await entries()).filter(entry => entry.conductorCall);
  const offeredTools = async chat => {
    const pid = service.sessions.gui.chats.get(chat.id).process.pid;
    let offered;
    await until(async () => !!(offered = (await entries()).find(entry => entry.sdkServer && entry.pid === pid)));
    return offered.tools;
  };
  // One message to a chat; the answer is its last words once the turn is over.
  const ask = async (id, text) => {
    const before = (await call(`/gui/${id}`)).data.messages.length;
    await call(`/gui/${id}/send`, { text });
    let answer;
    await until(async () => {
      const { messages } = (await call(`/gui/${id}`)).data;
      const start = messages.findIndex((message, index) => index >= before && message.role === 'user' && message.text === text);
      if (start < 0) return false;
      const next = messages.findIndex((message, index) => index > start && message.role === 'user');
      answer = messages.slice(start + 1, next < 0 ? undefined : next).findLast(message => message.role === 'assistant' && message.seconds != null);
      return !!answer;
    });
    return answer.blocks?.find(block => block.type === 'text')?.text || '';
  };
  const result = text => JSON.parse(text.replace(/^Araç: /, ''));
  try {
    await call('/settings', { defaultBypass: true });
    const { data: brain } = await call('/sessions', { agent: 'claude', name: 'Beyin', cwd: repo, permissionMode: 'bypassPermissions' });
    const { data: plain } = await call('/sessions', { agent: 'claude', name: 'Sıradan', cwd: repo });
    const { data: codex } = await call('/sessions', { agent: 'codex', name: 'Codex sohbeti', cwd: repo });

    // The mark: one chat at a time, a visual Claude or Codex chat only, set through the app (its token) only.
    assert.equal((await call(`/sessions/${codex.id}`, { conductor: true }, 'PATCH')).data.conductor, true, 'A visual Codex chat can be Beyin too.');
    assert.equal((await call(`/sessions/${plain.id}`, { conductor: true }, 'PATCH')).data.conductor, true);
    assert.equal((await call(`/sessions/${brain.id}`, { conductor: true }, 'PATCH')).data.conductor, true);
    assert.equal(service.sessions.get(plain.id).conductor, false, 'Marking another chat takes the mark from the first.');
    const outside = await fetch(`${service.origin}/api/sessions/${plain.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conductor: true }) });
    assert.equal(outside.status, 401, 'Without the app token nothing can mark a chat.');

    // The marked chat's Claude Code starts with the SDK server (a name only) and lists exactly the Beyin tools.
    const listed = result(await ask(brain.id, 'beyin:list_chats'));
    assert.ok(listed.some(item => item.id === brain.id && item.self === true));
    const runs = (await entries()).filter(Array.isArray);
    assert.ok(runs.at(-1).includes(CONDUCTOR_MCP), 'The Beyin chat starts with the Workshop tools.');
    assert.doesNotMatch(JSON.stringify(runs.at(-1)), /token|bearer|secret|http:/i, 'Its start carries no key and no address.');
    assert.deepEqual(await offeredTools(brain), ['list_chats', 'read_chat', 'open_chat', 'send_to_chat', 'follow_chat', 'interrupt_chat', 'rename_chat', 'set_chat_group', 'archive_chat', 'delete_chat', 'unlink_chat', 'link_chat', 'list_issues', 'update_issue', 'answer_question', 'post_question']);

    // An unmarked chat gets the worker set (2026-11-24): list, read and its own helpers; Beyin's own tools are refused.
    assert.ok(result(await ask(plain.id, 'beyin:list_chats')).some(item => item.id === plain.id && item.self === true));
    assert.ok((await entries()).filter(Array.isArray).at(-1).includes(CONDUCTOR_MCP), 'An unmarked chat starts with the worker tools.');
    assert.deepEqual(await offeredTools(plain), WORKER_TOOL_NAMES);
    assert.match(await ask(plain.id, `beyin:rename_chat {"id":"${brain.id}","name":"x"}`), /^Araç: hata.*Beyin/, 'rename_chat stays with Beyin.');
    assert.equal(service.sessions.get(brain.id).name, 'Beyin');

    // open_chat: a normal visual chat that shows who opened it, with the chosen model and the user's default (full access).
    const opened = result(await ask(brain.id, 'beyin:open_chat {"agent":"claude","name":"Kapı modeli","model":"sonnet","effort":"high"}'));
    const worker = service.sessions.get(opened.id);
    assert.equal(worker.model, 'sonnet'); assert.equal(worker.guiEffort, 'high'); assert.equal(worker.permissionMode, 'bypassPermissions'); assert.equal(worker.bypass, true);
    assert.deepEqual(worker.openedBy, { id: brain.id, name: 'Beyin' }); assert.ok(!worker.conductor); assert.equal(worker.view, 'gui');
    assert.ok(service.sessions.active().some(item => item.id === worker.id), 'It is listed with the other chats.');

    // The link (2026-12-06): Beyin cuts it with unlink_chat (no more notices, the chat stays), ties it with link_chat;
    // list_chats names only a link that differs from the default; the user does the same through the app.
    assert.deepEqual(result(await ask(brain.id, `beyin:unlink_chat {"id":"${worker.id}"}`)), { id: worker.id, name: 'Kapı modeli', linked: false });
    assert.equal(service.sessions.get(worker.id).beyinLink, false);
    assert.equal(result(await ask(brain.id, 'beyin:list_chats')).find(item => item.id === worker.id).linked, false);
    assert.equal(result(await ask(brain.id, `beyin:link_chat {"id":"${worker.id}"}`)).linked, true);
    assert.equal(service.sessions.get(worker.id).beyinLink, undefined, 'Back at its default the mark goes.');
    assert.equal(result(await ask(brain.id, 'beyin:list_chats')).find(item => item.id === worker.id).linked, undefined);
    assert.match(await ask(brain.id, `beyin:unlink_chat {"id":"${brain.id}"}`), /^Araç: hata/, 'Not its own chat.');
    assert.match(await ask(plain.id, `beyin:unlink_chat {"id":"${worker.id}"}`), /^Araç: hata.*Beyin/, 'unlink_chat stays with Beyin.');
    assert.equal((await call(`/sessions/${plain.id}`, { beyinLink: true }, 'PATCH')).data.beyinLink, true, 'The user links any chat.');
    assert.equal(result(await ask(brain.id, 'beyin:list_chats')).find(item => item.id === plain.id).linked, true);
    assert.equal((await call(`/sessions/${plain.id}`, { beyinLink: false }, 'PATCH')).data.beyinLink, false, 'A cut manual link stays visible on the map.');
    assert.equal((await call(`/sessions/${brain.id}`, { beyinLink: false }, 'PATCH')).status, 400, 'The Beyin chat has no link to itself.');
    const codexWorker = service.sessions.get(result(await ask(brain.id, 'beyin:open_chat {"agent":"codex","name":"Codex işi"}')).id);
    assert.equal(codexWorker.agent, 'codex'); assert.equal(codexWorker.model, 'gpt-6.2-sol'); assert.equal(codexWorker.openedBy.id, brain.id);
    const astraWorker = result(await ask(brain.id, 'beyin:open_chat {"agent":"codex","name":"Codex kapsamlı iş","model":"gpt-6.2-astra"}'));
    assert.equal(service.sessions.get(astraWorker.id).model, 'gpt-6.2-astra');
    assert.match(await ask(brain.id, 'beyin:open_chat {"agent":"claude","name":"Yanlış","model":"haiku"}'), /^Araç: hata/, 'Claude chats open with Opus or Sonnet only.');

    // Full access follows the manual New chat path all the way to each CLI.
    const fullClaude = result(await ask(brain.id, 'beyin:open_chat {"agent":"claude","name":"Claude tam erişim","permissionMode":"bypassPermissions"}'));
    assert.equal(fullClaude.permissionMode, 'bypassPermissions');
    assert.equal(service.sessions.get(fullClaude.id).bypass, true);
    await ask(fullClaude.id, 'echo:Tam erişim hazır');
    const fullArgs = (await entries()).filter(Array.isArray).at(-1);
    assert.equal(fullArgs[fullArgs.indexOf('--permission-mode') + 1], 'bypassPermissions');
    const fullCodex = result(await ask(brain.id, 'beyin:open_chat {"agent":"codex","name":"Codex tam erişim","permissionMode":"full-access"}'));
    assert.equal(fullCodex.permissionMode, 'full-access');
    assert.equal(service.sessions.get(fullCodex.id).bypass, true);
    await call(`/gui/${fullCodex.id}/send`, { text: 'interrupt-me' });
    const codexEntries = async () => (await readFile(codexLog, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
    await until(async () => (await codexEntries()).some(entry => entry.method === 'turn/start'));
    const started = (await codexEntries()).find(entry => entry.method === 'thread/start').params;
    assert.equal((await codexEntries()).find(entry => entry.method === 'turn/start').params.model, 'gpt-6.2-sol');
    assert.equal(started.approvalPolicy, 'never');
    assert.equal(started.sandbox, 'danger-full-access');
    assert.equal((await codexEntries()).find(entry => entry.method === 'turn/start').params.approvalPolicy, 'never');
    await call(`/gui/${fullCodex.id}/interrupt`, {});
    await until(async () => !(await call(`/gui/${fullCodex.id}`)).data.working);

    // Beyin can set a limit: the given mode is kept even though the user's default is full access.
    for (const [agent, permissionMode] of [['claude', 'default'], ['claude', 'acceptEdits'], ['codex', 'auto'], ['codex', 'read-only']]) {
      const limited = service.sessions.get(result(await ask(brain.id, `beyin:open_chat ${JSON.stringify({ agent, name: 'Sınırlı iş', permissionMode })}`)).id);
      assert.equal(limited.permissionMode, permissionMode); assert.equal(limited.bypass, false);
    }
    // Omission uses the user's default; turned off in Settings, chats ask first again.
    await call('/settings', { defaultBypass: false });
    for (const agent of ['claude', 'codex']) {
      const inherited = service.sessions.get(result(await ask(brain.id, `beyin:open_chat ${JSON.stringify({ agent, name: 'Varsayılan izin' })}`)).id);
      assert.equal(inherited.permissionMode, agent === 'claude' ? 'default' : 'auto'); assert.equal(inherited.bypass, false);
    }
    assert.equal(codexWorker.permissionMode, 'full-access');

    // send_to_chat gives the worker its first message; the worker has the worker tools of its own.
    const sent = result(await ask(brain.id, `beyin:send_to_chat {"id":"${worker.id}","text":"echo:Kapı hazır"}`));
    assert.equal(sent.id, worker.id); assert.equal(sent.name, worker.name);
    assert.ok(JSON.stringify(sent).length < 300, 'send_to_chat answers in a few fields.');
    await until(async () => (await call(`/gui/${worker.id}`)).data.messages.some(message => message.blocks?.some(block => block.text === 'Kapı hazır')));
    await until(async () => !(await call(`/gui/${worker.id}`)).data.working);
    assert.ok((await entries()).filter(Array.isArray).at(-1).includes(CONDUCTOR_MCP), 'A chat Beyin opened gets the worker tools.');
    assert.match(await ask(brain.id, `beyin:read_chat {"id":"${worker.id}"}`), /Kapı hazır/);
    // A worker opens no visible chat (2026-11-24, "kendisi yönetsin, altında görünsün"): open, send and follow are gone.
    // A worker passes a finding to another chat (2026-12-10, chat-relay.mjs): it says who sent it, never twice, never to itself.
    const relayed = result(await ask(worker.id, `beyin:send_to_chat {"id":"${codexWorker.id}","text":"Kapı ölçüsü 2 m"}`));
    assert.equal(relayed.id, codexWorker.id);
    await until(async () => (await call(`/gui/${codexWorker.id}`)).data.messages.some(message => message.role === 'user' && message.text.includes(`[${worker.name} sohbetinden gelen mesaj`) && message.text.includes('Kapı ölçüsü 2 m')));
    assert.match(await ask(worker.id, `beyin:send_to_chat {"id":"${codexWorker.id}","text":"Kapı ölçüsü 2 m"}`), /^Araç: hata.*zaten/);
    assert.match(await ask(worker.id, `beyin:send_to_chat {"id":"${worker.id}","text":"kendime"}`), /^Araç: hata.*kendi/);
    for (const name of ['open_chat', 'follow_chat']) assert.match(await ask(worker.id, `beyin:${name} {"agent":"codex","name":"Kapı konsepti","id":"${brain.id}","text":"x"}`), /^Araç: hata.*Beyin/, `${name} stays with Beyin.`);
    assert.ok(!service.sessions.active().some(item => item.openedBy?.id === worker.id), 'No sub-chat was opened.');
    // run_helper: the other agent works as the worker's own helper, on its helper cards, and its answer comes back.
    const helped = result(await ask(worker.id, `beyin:run_helper ${JSON.stringify({ agent: 'codex', name: 'Kapı konsepti', task: 'Kapı için konsept çiz' })}`));
    assert.equal(helped.state, 'done'); assert.equal(helped.agent, 'codex'); assert.match(helped.result, /Codex yardımcısı: Kapı için konsept çiz/);
    assert.equal(helped.mode, 'full-access', "The opener's full access stays full access.");
    const card = service.sessions.get(worker.id).helpers.find(item => item.id === helped.id);
    assert.equal(card.agent, 'codex'); assert.equal(card.task, 'Kapı konsepti'); assert.equal(card.state, 'done'); assert.match(card.result, /Kapı için konsept çiz/);
    const exec = (await codexEntries()).filter(entry => entry.exec).at(-1).exec;
    assert.equal(exec[exec.indexOf('-m') + 1], 'gpt-6.2-sol');
    assert.ok(exec.includes('--dangerously-bypass-approvals-and-sandbox') && exec.includes('--json') && exec[exec.indexOf('-C') + 1] === worker.cwd, 'codex exec in the opener\'s folder, with its mode.');
    assert.equal(service.sessions.active().filter(item => item.openedBy?.id === worker.id).length, 0, 'The helper is no chat of its own.');
    // A slow helper: run_helper returns its id; helper_result waits for it.
    const slow = result(await ask(worker.id, `beyin:run_helper ${JSON.stringify({ agent: 'claude', task: 'yavaş bir iş' })}`));
    assert.equal(slow.state, 'working'); assert.ok(slow.id);
    assert.equal(service.sessions.get(worker.id).helpers.find(item => item.id === slow.id).state, 'working');
    await until(async () => service.sessions.get(worker.id).helpers.find(item => item.id === slow.id).state === 'done', 10000);
    const late = result(await ask(worker.id, `beyin:helper_result {"id":"${slow.id}"}`));
    assert.equal(late.state, 'done'); assert.match(late.result, /Claude yardımcısı: yavaş bir iş/);
    assert.match(await ask(worker.id, 'beyin:helper_result {"id":"yok"}'), /^Araç: hata/);
    assert.match(await ask(worker.id, 'beyin:run_helper {"agent":"gemini","task":"x"}'), /^Araç: hata/);
    // Beyin keeps its own set: it opens chats, it runs no helpers.
    assert.match(await ask(brain.id, 'beyin:run_helper {"agent":"codex","task":"x"}'), /^Araç: hata.*Beyin/);
    assert.match(await ask(worker.id, `beyin:archive_chat {"id":"${brain.id}"}`), /^Araç: hata.*Beyin/, "Archiving stays Beyin's.");

    // Groups (2026-11-11): open_chat files the chat in its project's group, made when missing; the list shows it live.
    const place = chatPlaceKey(repo);
    const grouped = result(await ask(brain.id, `beyin:open_chat ${JSON.stringify({ agent: 'claude', name: 'Mescid konsepti', cwd: repo, group: 'Mescid' })}`));
    assert.equal(grouped.group, 'Mescid');
    let saved = (await call('/chat-layout')).data.layout;
    const mescid = saved.folders.find(item => item.title === 'Mescid');
    assert.equal(mescid.place, place); assert.equal(saved.homes[grouped.id], mescid.id);
    const second = result(await ask(brain.id, `beyin:open_chat ${JSON.stringify({ agent: 'codex', name: 'Mescid modeli', cwd: repo, group: 'mescid' })}`));
    saved = (await call('/chat-layout')).data.layout;
    assert.equal(saved.folders.filter(item => item.place === place).length, 1, 'The same name finds the same group.');
    assert.equal(saved.homes[second.id], mescid.id);
    assert.equal(result(await ask(brain.id, 'beyin:list_chats')).find(item => item.id === grouped.id).group, 'Mescid');
    assert.ok(!('group' in result(await ask(brain.id, 'beyin:list_chats')).find(item => item.id === worker.id)), 'A chat outside groups has no group.');
    assert.equal(result(await ask(brain.id, `beyin:set_chat_group {"id":"${worker.id}","group":"Manav"}`)).group, 'Manav');
    assert.equal(result(await ask(brain.id, `beyin:set_chat_group {"id":"${second.id}","group":""}`)).group, null);
    saved = (await call('/chat-layout')).data.layout;
    assert.equal(saved.homes[second.id], undefined, 'An empty group takes the chat out.');
    assert.deepEqual(saved.folders.map(item => item.title), ['Mescid', 'Manav'], 'Taking a chat out never deletes its group.');

    // Ultra Takip, renaming and stopping.
    assert.deepEqual(result(await ask(brain.id, `beyin:follow_chat {"id":"${worker.id}"}`)), { following: true, id: worker.id });
    assert.ok((await call('/bootstrap')).data.settings.ultra.chats.includes(worker.id));
    // Short answers (2026-11-30): a chat with a long record still renames in a few fields, never its first prompt or report.
    Object.assign(service.sessions.get(worker.id), { firstPrompt: 'x'.repeat(20000), report: { text: 'y'.repeat(20000) } });
    const renamedText = await ask(brain.id, `beyin:rename_chat {"id":"${worker.id}","name":"Kapı modeli v2"}`);
    const renamed = result(renamedText);
    assert.deepEqual(Object.keys(renamed).sort(), ['agent', 'id', 'name', 'state']);
    assert.equal(renamed.id, worker.id); assert.equal(renamed.name, 'Kapı modeli v2');
    assert.ok(renamedText.length < 300, `rename_chat stays short (${renamedText.length} characters).`);
    const regrouped = await ask(brain.id, `beyin:set_chat_group {"id":"${worker.id}","group":"Manav"}`);
    assert.ok(regrouped.length < 300 && !/xxxx|yyyy/.test(regrouped), 'set_chat_group stays short.');
    assert.ok((await ask(brain.id, `beyin:follow_chat {"id":"${worker.id}"}`)).length < 200, 'follow_chat stays short.');
    await call(`/gui/${worker.id}/send`, { text: 'interrupt-me' });
    await until(async () => (await call(`/gui/${worker.id}`)).data.working);
    await ask(brain.id, `beyin:interrupt_chat {"id":"${worker.id}"}`);
    await until(async () => !(await call(`/gui/${worker.id}`)).data.working);

    // Not given, and not on itself.
    assert.match(await ask(brain.id, `beyin:close_chat {"id":"${worker.id}"}`), /^Araç: hata Unknown tool/);
    assert.ok(service.sessions.get(worker.id).open, 'The worker is still open.');
    assert.match(await ask(brain.id, `beyin:send_to_chat {"id":"${brain.id}","text":"kendime"}`), /^Araç: hata/);

    // archive_chat: as the menu's "Arşivle" (2026-11-10, "arşive al, silme"): the chat leaves the list, stays in History, comes back.
    const shelved = result(await ask(brain.id, `beyin:archive_chat {"id":"${codexWorker.id}"}`));
    assert.deepEqual(shelved, { id: codexWorker.id, name: codexWorker.name, archived: true, open: false });
    assert.ok(service.sessions.get(codexWorker.id), 'Archived, not deleted.');
    assert.ok(!result(await ask(brain.id, 'beyin:list_chats')).some(item => item.id === codexWorker.id), 'An archived chat leaves the list.');
    assert.deepEqual(result(await ask(brain.id, 'beyin:list_chats {"archived":true}')).filter(item => item.id === codexWorker.id).map(item => item.archived), [true], 'Asked for, it is listed as archived.');
    assert.match(await ask(brain.id, `beyin:archive_chat {"id":"${brain.id}"}`), /^Araç: hata/, 'Not its own chat.');
    assert.equal(result(await ask(brain.id, `beyin:archive_chat {"id":"${codexWorker.id}","archive":false}`)).archived, false);
    assert.equal(service.sessions.get(codexWorker.id).archived, false, 'Out of the archive, as the History button does.');

    // delete_chat (2026-11-24): History's delete, into the chat trash, only with confirmed: true; never Beyin's own.
    const { data: spare } = await call('/sessions', { agent: 'claude', name: 'Silinecek', cwd: repo });
    await call(`/sessions/${spare.id}`, { archived: true }, 'PATCH');
    assert.match(await ask(brain.id, `beyin:delete_chat {"ids":["${spare.id}"]}`), /^Araç: hata/, 'Without confirmed nothing is deleted.');
    assert.ok(service.sessions.items.has(spare.id));
    const removed = result(await ask(brain.id, `beyin:delete_chat {"ids":["${spare.id}","${brain.id}","yok-boyle"],"confirmed":true}`));
    assert.deepEqual(removed.deleted.map(item => item.id), [spare.id], 'An archived chat is deleted too.');
    assert.deepEqual(removed.skipped.map(item => item.id), [brain.id, 'yok-boyle'], 'Its own chat and an unknown id are skipped.');
    assert.ok(removed.restore, 'It says how to restore.');
    assert.ok(!service.sessions.items.has(spare.id) && service.sessions.trashList().some(item => item.id === spare.id), 'It waits in the chat trash.');
    assert.deepEqual((await call('/chats/trash/restore', { ids: [spare.id] })).data.restored, [spare.id], 'And comes back from it.');

    // Outside its turn the same chat's call is refused.
    const counted = (await calls()).length;
    await ask(brain.id, 'beyin-late:list_chats');
    await until(async () => (await calls()).length > counted);
    assert.match((await calls()).at(-1).answer.result.content[0].text, /turn|turunda/);

    // A fork of the Beyin chat is a normal chat.
    const fork = (await call(`/gui/${brain.id}/fork`, {})).data;
    assert.ok(!service.sessions.get(fork.id).conductor, 'A fork does not inherit the mark.');

    // Nothing secret is written: there is no key, and the files hold only the mark itself.
    for (const file of await filesUnder(path.join(repo, '.atolye-durum'))) assert.doesNotMatch(await readFile(file, 'utf8').catch(() => ''), /ATOLYE_COORDINATOR_TOKEN|Bearer [\w-]{20}/, file);

    // A restart keeps the mark and the cut link.
    await call(`/sessions/${worker.id}`, { beyinLink: false }, 'PATCH');
    await service.close();
    service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary, codexGuiBinary });
    assert.equal(service.sessions.get(brain.id).conductor, true, 'The mark survives a restart.');
    assert.equal(service.sessions.get(worker.id).openedBy.id, brain.id, '"Beyin açtı" survives a restart.');
    assert.equal(service.sessions.get(worker.id).beyinLink, false, 'The cut link survives a restart.');
    assert.ok(result(await ask(brain.id, 'beyin:list_chats')).some(item => item.id === worker.id && item.openedByYou));
    const resumed = (await entries()).filter(Array.isArray).at(-1);
    assert.ok(resumed.includes('--resume') && resumed.includes(CONDUCTOR_MCP), 'The same conversation goes on with the tools.');

    // Taking the mark away ends Beyin's own tools: the chat starts again with the worker set only.
    await call(`/sessions/${brain.id}`, { conductor: false }, 'PATCH');
    await ask(brain.id, 'beyin:list_chats');
    assert.deepEqual(await offeredTools(brain), WORKER_TOOL_NAMES);
    assert.match(await ask(brain.id, 'beyin:list_issues'), /^Araç: hata.*Beyin/);
  } finally { await service.close(); delete process.env.FAKE_CLAUDE_LOG; delete process.env.FAKE_CODEX_LOG; }
});
test('open_chat validates the optional permission mode, keeps a limit Beyin sets and preserves omitted defaults', async () => {
  const offered = conductorTools.find(tool => tool.name === 'open_chat');
  assert.deepEqual(offered.inputSchema.properties.permissionMode.enum, ['bypassPermissions', 'default', 'acceptEdits', 'plan', 'auto', 'full-access', 'read-only']);
  assert.ok(!offered.inputSchema.required.includes('permissionMode'));
  const created = [];
  const run = conductorRunner({ taskTitle: text => text, createChat: async options => { created.push(options); return { id: 'worker', ...options }; } });
  for (const [agent, permissionMode] of [['claude', 'bypassPermissions'], ['codex', 'full-access']]) {
    const args = { agent, name: 'Tam erişim' };
    const opened = await run({ id: 'brain', name: 'Beyin', conductor: true }, 'open_chat', { ...args, permissionMode });
    assert.equal(opened.permissionMode, permissionMode);
    assert.equal(created.at(-1).bypass, true);
    await run({ id: 'brain', name: 'Beyin', conductor: true }, 'open_chat', args);
    assert.ok(!Object.hasOwn(created.at(-1), 'permissionMode'));
    assert.ok(!Object.hasOwn(created.at(-1), 'bypass'));
    const limit = agent === 'claude' ? 'default' : 'auto';
    const limited = await run({ id: 'brain', name: 'Beyin', conductor: true }, 'open_chat', { ...args, permissionMode: limit });
    assert.equal(limited.permissionMode, limit); assert.equal(created.at(-1).bypass, false);
    for (const invalid of ['full', 'unknown', null, true, agent === 'claude' ? 'full-access' : 'bypassPermissions', agent === 'claude' ? 'read-only' : 'acceptEdits']) {
      const before = created.length;
      await assert.rejects(run({ id: 'brain', conductor: true }, 'open_chat', { ...args, permissionMode: invalid }), /opens with one of|modlardan biriyle/);
      assert.equal(created.length, before, 'Invalid modes never create a chat.');
    }
  }
});

test('chat groups: places follow the chat list, existing groups are kept and found by name', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const layouts = await new ChatLayouts(await mkdtemp(path.join(root, '.cache', 'conductor-groups-'))).init();
  const town = 'C:\\Oyunlar\\TevhidKasabasi', place = 'c:/oyunlar/tevhidkasabasi';
  assert.equal(chatPlaceKey(`${town}\\Unity\\Assets`, [{ path: 'C:\\Oyunlar' }, { path: town }]), place, 'The deepest project holds the chat.');
  assert.equal(chatPlaceKey('C:\\Atolye\\Projesiz\\x', [], 'C:\\Atolye\\Projesiz\\'), 'c:/atolye/projesiz');
  assert.equal(chatPlaceKey('D:\\Baska\\'), 'd:/baska');
  // The user's own groups, made in the list, stay as they are.
  await layouts.change([{ type: 'create', folder: { id: 'arazi', place, title: 'Arazi', glyph: 'tree', color: '#4cb782' } }, { type: 'create', folder: { id: 'mescid', place, title: 'Mescid', glyph: 'mosque' } }]);
  const chats = new Map([['beyin', { id: 'beyin', name: 'Beyin', conductor: true, cwd: 'C:\\Atolye' }], ['old', { id: 'old', name: 'Eski', agent: 'claude', cwd: `${town}\\Unity` }]]);
  const sessions = { get: id => { if (!chats.has(id)) throw new Error('Unknown chat'); return chats.get(id); }, active: () => [...chats.values()], list: () => [...chats.values()] };
  let changed = 0;
  const run = conductorRunner({ sessions, briefChat: item => ({ id: item.id, name: item.name, cwd: item.cwd }), taskTitle: text => text, layouts, layoutChanged: () => changed++, projectList: async () => [{ id: 'kasaba', path: town, title: 'Örnek Oyun' }],
    createChat: async options => { const made = { id: `c${chats.size}`, agent: options.agent, name: options.name, cwd: options.cwd || 'C:\\Atolye' }; chats.set(made.id, made); return made; } });
  const self = chats.get('beyin');
  const opened = await run(self, 'open_chat', { agent: 'claude', name: 'Manav konsepti', cwd: town, group: '  MESCİD ' });
  assert.equal(opened.group, 'Mescid', 'Turkish case folding finds the existing group.');
  assert.equal(layouts.snapshot().layout.homes[opened.id], 'mescid'); assert.equal(changed, 1, 'The open lists hear about it.');
  const manav = await run(self, 'open_chat', { agent: 'codex', name: 'Manav modeli', cwd: town, group: 'Manav' });
  const made = layouts.snapshot().layout.folders.find(item => item.title === 'Manav');
  assert.equal(made.place, place); assert.equal(layouts.snapshot().layout.homes[manav.id], made.id);
  const plain = await run(self, 'open_chat', { agent: 'claude', name: 'Grupsuz', cwd: town });
  assert.ok(!('group' in plain)); assert.equal(layouts.snapshot().layout.homes[plain.id], undefined, 'Without a group nothing changes.');
  assert.equal((await run(self, 'set_chat_group', { id: 'old', group: 'arazi' })).group, 'Arazi');
  const listed = await run(self, 'list_chats', {});
  assert.deepEqual(Object.fromEntries(listed.map(item => [item.id, item.group || null])), { beyin: null, old: 'Arazi', [opened.id]: 'Mescid', [manav.id]: 'Manav', [plain.id]: null });
  assert.equal((await run(self, 'set_chat_group', { id: 'old', group: '' })).group, null);
  // A worker opens no chat (2026-11-24): its helpers run under it instead.
  await assert.rejects(run(chats.get(opened.id), 'open_chat', { agent: 'claude', name: 'Mescit alt işi', cwd: town }), /Beyin/);
  assert.deepEqual(layouts.snapshot().layout.folders.map(item => [item.id, item.title, item.glyph]), [['arazi', 'Arazi', 'tree'], ['mescid', 'Mescid', 'mosque'], [made.id, 'Manav', undefined]], 'Existing groups keep their look; none is deleted.');
  await assert.rejects(run(self, 'set_chat_group', { id: 'old' }), /group|grup/);
  await assert.rejects(run(self, 'open_chat', { agent: 'claude', name: 'Hatalı', group: 5 }), /group/);
  assert.ok(![...chats.values()].some(item => item.name === 'Hatalı'), 'A bad group never opens a chat.');
  // A group in another project is not this chat's group.
  await layouts.change([{ type: 'placeChat', chat: 'old', folder: 'arazi', list: 'arazi' }]);
  chats.get('old').cwd = 'D:\\Baska';
  assert.equal((await run(self, 'list_chats', {})).find(item => item.id === 'old').group, undefined);
  const noLayouts = conductorRunner({ sessions, taskTitle: text => text, createChat: async () => { throw new Error('should not open'); } });
  await assert.rejects(noLayouts(self, 'open_chat', { agent: 'claude', name: 'x', group: 'Mescid' }), /groups|grupları/);
});

test('a visual Codex chat gets the worker tools through its own stdio server and key, only during its turn', async () => {
  await mkdir(path.join(root, '.cache'), { recursive: true });
  const repo = await mkdtemp(path.join(root, '.cache', 'conductor-codex-'));
  await mkdir(path.join(repo, 'ui')); await writeFile(path.join(repo, 'ui', 'index.html'), '<html>Test</html>');
  const codexLog = path.join(repo, 'codex.log');
  process.env.FAKE_CODEX_LOG = codexLog;
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), guiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-claude.mjs')] }), codexGuiBinary: () => ({ file: process.execPath, args: [path.join(here, 'fake-codex.mjs')] }) });
  const call = async (pathname, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(service.origin + '/api' + pathname, { method, headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const until = async (check, timeout = 8000) => { const end = Date.now() + timeout; while (!(await check())) { if (Date.now() > end) throw new Error('Timed out'); await sleep(25); } };
  const codexEntries = async () => (await readFile(codexLog, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse);
  try {
    const { data: codex } = await call('/sessions', { agent: 'codex', name: 'Codex işçi', permissionMode: 'full-access', model: 'gpt-6.2-astra', cwd: repo });
    await call(`/gui/${codex.id}/send`, { text: 'interrupt-me' });
    await until(async () => (await codexEntries()).some(entry => entry.method === 'turn/start'));
    const started = (await codexEntries()).find(entry => entry.method === 'thread/start').params;
    assert.equal((await codexEntries()).find(entry => entry.method === 'turn/start').params.model, 'gpt-6.2-astra');
    const server = started.config['mcp_servers.atolye'];
    assert.equal(server.command, process.execPath); assert.match(server.args[0], /chat-tools-mcp\.mjs$/);
    const { ATOLYE_CHAT_TOOL_URL: url, ATOLYE_CHAT_TOOL_KEY: key } = server.env;
    const tool = async (name, args = {}, auth = key) => { const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name, arguments: args }) }); return { status: response.status, data: await response.json() }; };
    assert.equal((await tool('list_chats', {}, 'yanlis-anahtar')).status, 401, 'Another key names no chat.');
    assert.ok((await tool('list_chats')).data.result.some(item => item.id === codex.id && item.self));
    assert.match((await tool('archive_chat', { id: codex.id })).data.error, /araç|tool/i, "Beyin's tools are not given.");
    assert.match((await tool('open_chat', { agent: 'claude', name: 'Kod alt işi' })).data.error, /araç|tool/i, 'A Codex chat opens no visible chat either.');
    // Its Claude helper runs under it (agent: claude on its cards), in its folder, with its mode in Claude's words.
    const helped = (await tool('run_helper', { agent: 'claude', name: 'Kod alt işi', task: 'Kapı betiğini yaz' })).data.result;
    assert.equal(helped.state, 'done'); assert.match(helped.result, /Claude yardımcısı: Kapı betiğini yaz/);
    assert.equal(helped.mode, 'bypassPermissions', 'A full-access Codex chat gives its helper full access.');
    const card = service.sessions.get(codex.id).helpers.find(item => item.id === helped.id);
    assert.equal(card.agent, 'claude'); assert.equal(card.state, 'done');
    assert.equal(service.sessions.active().filter(item => item.openedBy?.id === codex.id).length, 0, 'No sub-chat.');
    for (const [model, expected] of [
      [undefined, 'gpt-6.2-sol'], ['', 'gpt-6.2-sol'], ['auto', 'gpt-6.2-sol'], ['gpt-6.2-astra', 'gpt-6.2-astra'],
    ]) {
      const helper = (await tool('run_helper', { agent: 'codex', task: 'Kısa taslak', model })).data.result;
      assert.equal(helper.state, 'done');
      const { exec } = (await codexEntries()).filter(entry => entry.exec).at(-1);
      assert.equal(exec[exec.indexOf('-m') + 1], expected, 'The helper uses its own model selection.');
    }
    // The stdio server lists the worker set and passes a call on with its key.
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: server.command, args: server.args, env: { ...process.env, ...server.env } }));
    try {
      assert.deepEqual((await client.listTools()).tools.map(item => item.name), WORKER_TOOL_NAMES);
      const described = (await client.listTools()).tools.find(item => item.name === 'run_helper').description;
      assert.match(described, /concept\/visual work.*Codex, code → Claude/s); assert.match(described, /No separate visible chat/);
      assert.match(described, /gpt-6\.2-sol.*gpt-6\.2-astra.*expensive/);
      const listed = await client.callTool({ name: 'list_chats', arguments: {} });
      assert.ok(JSON.parse(listed.content[0].text).some(item => item.id === codex.id));
    } finally { await client.close(); }
    // Outside its turn nothing runs.
    await call(`/gui/${codex.id}/interrupt`, {});
    await until(async () => !(await call(`/gui/${codex.id}`)).data.working);
    assert.match((await tool('list_chats')).data.error, /turn|turunda/);
    assert.deepEqual(workerTools.map(item => item.name), WORKER_TOOL_NAMES);
    assert.equal(server.tool_timeout_sec, 900, 'run_helper may wait longer than the default MCP call limit.');
  } finally { await service.close(); delete process.env.FAKE_CODEX_LOG; }
});
