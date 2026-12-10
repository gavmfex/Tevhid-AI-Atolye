// Stand-in for `claude -p --input-format stream-json --output-format stream-json`: replays the
// event shapes Claude Code emits so visual chat tests never call the real service.
import { createInterface } from 'node:readline';
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify(args) + '\n');
const session = flag('--session-id') || flag('--resume');
// The last answer's message id: a turn ends with its full record (an `assistant` event with the entry uuid a fork stops at).
let lastMessage = null;
const out = value => { if (value.type === 'stream_event' && value.event?.type === 'message_start') lastMessage = value.event.message?.id; else if (value.type === 'assistant') lastMessage = value.message?.id; process.stdout.write(JSON.stringify(value) + '\n'); };
const waiting = new Map();
let turn = 0, busy = false;
// Messages pushed during a turn with priority 'next' (steering): read at the next tool result.
const steers = [];
// The user's messages this process holds, for `rewind_conversation` and the `what-history` reply.
const history = [];
let held = null;
let promptSuggestions = false;
// File checkpoints (CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING): each turn's message and the files written after it,
// with what they held before. Kept per conversation outside the working folder (as Claude Code keeps them
// in its own folder), so `--rewind-files` in a later run finds them and the project's files stay as they are.
const checkpointing = !!process.env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING;
const checkpointFile = path.join(os.tmpdir(), `fake-claude-checkpoints-${String(session).replace(/[^\w-]/g, '')}.json`);
const checkpoints = () => existsSync(checkpointFile) ? JSON.parse(readFileSync(checkpointFile, 'utf8')) : { turns: [], edits: [] };
let lastTurn = null;
function writeTracked(file, text) {
  if (checkpointing && lastTurn) { const kept = checkpoints(); kept.edits.push({ turn: lastTurn, file, before: existsSync(file) ? readFileSync(file, 'utf8') : null }); writeFileSync(checkpointFile, JSON.stringify(kept)); }
  writeFileSync(file, text);
}
function rewindFiles(uuid, dryRun, needTurn) {
  if (!checkpointing) return { canRewind: false, error: 'File rewinding is not enabled.' };
  if (needTurn && !lastTurn) return { canRewind: false, error: 'rewindFiles: no turn received yet' };
  const kept = checkpoints(), at = kept.turns.indexOf(uuid);
  if (at < 0) return { canRewind: false, error: 'No file checkpoint found for this message.' };
  const later = new Set(kept.turns.slice(at)), undone = kept.edits.filter(edit => later.has(edit.turn));
  if (dryRun) return { canRewind: true, filesChanged: [...new Set(undone.map(edit => edit.file))], insertions: undone.length, deletions: undone.filter(edit => edit.before !== null).length };
  for (const edit of undone.reverse()) { if (edit.before === null) rmSync(edit.file, { force: true }); else writeFileSync(edit.file, edit.before); }
  writeFileSync(checkpointFile, JSON.stringify({ turns: kept.turns, edits: kept.edits.filter(edit => !later.has(edit.turn)) }));
  return { canRewind: true, skippedLinks: 0 };
}
// `claude -p --output-format json` with the prompt on stdin: a chat's helper (cross-helpers.mjs); answers with its last line.
if (flag('--output-format') === 'json' && !args.includes('--input-format')) {
  let prompt = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => { prompt += chunk; });
  await new Promise(resolve => process.stdin.on('end', resolve));
  if (prompt.includes('yavaş')) await new Promise(resolve => setTimeout(resolve, 2500));
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: `Claude yardımcısı: ${prompt.trim().split('\n').at(-1)}`, session_id: 'helper' }) + '\n');
  process.exit(0);
}
// `claude -p --resume <id> --rewind-files <message>` takes the files back and exits without a prompt.
if (flag('--rewind-files')) {
  const result = rewindFiles(flag('--rewind-files'), false, false);
  if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ rewindFilesAlone: flag('--rewind-files') }) + '\n');
  if (result.canRewind) process.stdout.write(`Files rewound to state at message ${flag('--rewind-files')}\n`); else process.stderr.write(`${result.error}\n`);
  process.exit(result.canRewind ? 0 : 1);
}

function stream(index, block, deltas) {
  out({ type: 'stream_event', event: { type: 'content_block_start', index, content_block: block } });
  for (const delta of deltas) out({ type: 'stream_event', event: { type: 'content_block_delta', index, delta } });
  out({ type: 'stream_event', event: { type: 'content_block_stop', index } });
}
const ask = (tool, input) => new Promise(resolve => {
  const id = `req-${++turn}`;
  waiting.set(id, resolve);
  out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input, description: input.file_path || '', permission_suggestions: [{ type: 'addRules', rules: [{ toolName: tool }], behavior: 'allow', destination: 'session' }] } });
});
// The Workshop's SDK MCP server (the Beyin chat's tools): its messages go out as `mcp_message` control requests.
const sdkServers = (() => { const index = args.indexOf('--mcp-config'); if (index < 0) return []; const names = []; for (const value of args.slice(index + 1)) { if (value.startsWith('-')) break; try { for (const [name, server] of Object.entries(JSON.parse(value).mcpServers || {})) if (server.type === 'sdk') names.push(name); } catch { /* a file path */ } } return names; })();
let mcpId = 0;
const mcp = (server, message) => new Promise(resolve => {
  const id = `mcp-${++mcpId}`;
  waiting.set(id, response => resolve(response?.mcp_response ?? response));
  out({ type: 'control_request', request_id: id, request: { subtype: 'mcp_message', server_name: server, message: { jsonrpc: '2.0', ...message } } });
});
const fakeLog = value => { if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify(value) + '\n'); };
// `beyin:<tool> <json>` calls one of the Beyin tools in the turn; `beyin-late:` calls it after the turn ended.
const toolCall = async (spec, server = sdkServers[0] || 'atolye') => {
  const [, name, json] = /^(\S+)\s*(.*)$/s.exec(spec.trim());
  const answer = await mcp(server, { id: ++mcpId, method: 'tools/call', params: { name, arguments: json ? JSON.parse(json) : {} } });
  fakeLog({ conductorCall: name, answer });
  return answer;
};

// `FAKE_CLAUDE_SCRIPT`: a JSON file of replies by the message's exact words, so a test can write as a person does
// (the Beyin box's pictures). A reply says `say`, may ask `ask` (AskUserQuestion's input) and then says `then`
// ({answer} = the chosen labels); `later` is a turn nobody sent that starts a moment after this one ends, as when
// background work reports back.
const scripted = text => { try { return JSON.parse(readFileSync(process.env.FAKE_CLAUDE_SCRIPT, 'utf8'))[text] || null; } catch { return null; } };
let scriptId = 0;
async function play(step) {
  // `tools`: tool calls made before the words (names only), each with a short result, as Beyin's chat tools are.
  for (const [index, name] of (step.tools || []).entries()) {
    const id = `script-tool-${scriptId}-${index}`;
    stream(index, { type: 'tool_use', id, name, input: {} }, [{ type: 'input_json_delta', partial_json: '{}' }]);
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
  }
  if (step.say) stream((step.tools || []).length, { type: 'text', text: '' }, [{ type: 'text_delta', text: step.say }]);
  if (step.ask) {
    const decision = await ask('AskUserQuestion', step.ask);
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-script-${++scriptId}` } } });
    const chosen = decision.behavior === 'allow' ? Object.values(decision.updatedInput?.answers || {}).join(', ') : '';
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: String(step.then || 'Tamam: {answer}').replace('{answer}', chosen) }]);
  }
  finish();
  if (step.later) setTimeout(() => {
    turn++; busy = true;
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-script-${++scriptId}` } } });
    void play(step.later);
  }, step.later.after || 400);
}

async function reply(text) {
  out({ type: 'system', subtype: 'init', session_id: session, model: flag('--model') === 'opus' ? 'claude-opus-test' : 'claude-default-test', permissionMode: flag('--permission-mode'), capabilities: ['msg_lifecycle_v1'], mcp_servers: [{ name: 'unity', status: 'connected' }] });
  if (process.env.FAKE_CLAUDE_SCRIPT && scripted(text)) { out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-script-${++scriptId}` } } }); return play(scripted(text)); }
  out({ type: 'system', subtype: 'commands_changed', commands: [{ name: 'compact', description: 'Free up context. Summarizes the chat.', argumentHint: '<instructions>', builtin: true }, { name: 'pixel-art', description: 'Piksel sanat', argumentHint: '' }] });
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.46, resetsAt: 1790935800 }, seven_day: { utilization: 0.65, resetsAt: 1791205200 } } } });
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-a` } } });
  // `echo:<markdown>` answers with that markdown, for tests of how replies are drawn.
  if (text.startsWith('echo:')) { stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: text.slice(5) }]); finish(); return; }
  if (text.startsWith('[Atölye bildirimi]')) { stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: '[sessiz]' }]); finish(); return; }
  if (text.startsWith('beyin:')) { const answer = await toolCall(text.slice(6)); stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: `Araç: ${answer?.result?.isError ? 'hata ' : ''}${answer?.result?.content?.[0]?.text ?? JSON.stringify(answer)}` }]); finish(); return; }
  if (text.startsWith('beyin-late:')) { stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Bitti.' }]); finish(); setTimeout(() => void toolCall(text.slice(11)), 200); return; }
  // `/goal <condition>` as Claude Code runs it in stream-json: one turn, a synthetic "Stop hook feedback" per check that
  // says "not yet" (`goal-loops:<n>` of them, else until Stop), each followed by more work; `/goal clear` answers at once.
  if (text.startsWith('/goal')) {
    const rest = text.slice(5).trim();
    if (/^(clear|stop|off|reset|none|cancel)$/i.test(rest)) { stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: `Goal cleared: ${rest}` }]); finish(); return; }
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: `Goal set: ${rest}` }]);
    let stopped = false;
    waiting.set('interrupt', () => { stopped = true; });
    const loops = Number(/goal-loops:(\d+)/.exec(rest)?.[1] ?? 1000);
    for (let index = 0; index < loops && !stopped; index++) {
      await new Promise(resolve => setTimeout(resolve, 30));
      if (stopped) break;
      out({ type: 'user', isSynthetic: true, message: { role: 'user', content: [{ type: 'text', text: `Stop hook feedback:\n[${rest}]: Henüz değil ${index + 1}` }] } });
      out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-goal-${turn}-${index}` } } });
      stream(0, { type: 'tool_use', id: `goal-tool-${turn}-${index}`, name: 'Bash', input: {} }, [{ type: 'input_json_delta', partial_json: JSON.stringify({ command: 'npm test', description: `Testler ${index + 1}` }) }]);
    }
    waiting.delete('interrupt');
    if (stopped) { busy = false; out({ type: 'result', subtype: 'error_during_execution', uuid: `r-${turn}` }); return; }
    finish(); return;
  }
  if (text === 'what-history') { stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: `Geçmiş: ${history.map(item => item.text).join(' | ')}` }]); finish(); return; }
  if (text.includes('ask-question') || text.includes('ask-preview') || text.includes('ask-twice') || text.includes('plan-me')) return askTool(text);
  if (text.includes('self-turn')) return selfTurn();
  // `tool-image`: a tool whose result is a picture.
  if (text.includes('tool-image')) {
    out({ type: 'assistant', message: { id: `msg-${turn}-a`, content: [{ type: 'tool_use', id: 'shot-1', name: 'mcp__tarayici__ekran', input: {} }] } });
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'shot-1', content: [{ type: 'text', text: 'Ekran alındı' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/7yMK/gAAAABJRU5ErkJggg==' } }] }] } });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Baktım.' }]); finish(); return;
  }
  // `sub-agent-steps`: a sub-agent that says something, runs one tool that works and one that fails.
  if (text.includes('sub-agent-steps')) {
    out({ type: 'assistant', message: { id: `msg-${turn}-agent`, content: [{ type: 'tool_use', id: 'agent-call', name: 'Agent', input: { description: 'Sahneyi incele', model: 'sonnet' } }] } });
    out({ type: 'system', subtype: 'task_started', task_id: 'agent-task', tool_use_id: 'agent-call', description: 'Sahneyi incele', prompt: 'Sahneyi incele', task_type: 'local_agent', subagent_type: 'Explore' });
    const inner = (type, content) => out({ type, parent_tool_use_id: 'agent-call', message: { id: `inner-${type}`, ...(type === 'assistant' ? { model: 'claude-haiku-4-5-20251001' } : {}), content } });
    inner('assistant', [{ type: 'text', text: 'Sahneye bakıyorum.' }, { type: 'tool_use', id: 'inner-1', name: 'Read', input: { file_path: 'sahne.json' } }, { type: 'tool_use', id: 'inner-2', name: 'Bash', input: { command: 'ls   eksik', description: '' } }]);
    inner('user', [{ type: 'tool_result', tool_use_id: 'inner-1', content: 'tamam' }, { type: 'tool_result', tool_use_id: 'inner-2', is_error: true, content: 'yok' }]);
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'agent-call', content: 'Sahne temiz.' }] } });
    out({ type: 'system', subtype: 'task_notification', task_id: 'agent-task', status: 'completed', summary: 'Sahne temiz.' });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Alt ajan bitti.' }]); finish(); return;
  }
  // `write-file:<name>` writes that file in the working folder without asking, the way a chat without
  // permission prompts works, and ends with a note.
  const written = /write-file:(\S+)/.exec(text);
  // `slow-write:<name>` waits a moment first, as a real agent does, so the turn's checkpoint comes before the file.
  const slow = /slow-write:(\S+)/.exec(text);
  if (slow) {
    await new Promise(resolve => setTimeout(resolve, 2500));
    writeTracked(slow[1], `${slow[1]} yazıldı\n`);
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: `Dosyayı yazdım.\n\nSonuç: ${slow[1]} hazır.` }]);
    finish(); return;
  }
  if (written) {
    // The Write call and its structured result (a new file), as Claude Code reports them.
    const content = `${written[1]} yazıldı\n`;
    out({ type: 'assistant', message: { id: `msg-${turn}-a`, content: [{ type: 'tool_use', id: `write-${turn}`, name: 'Write', input: { file_path: written[1], content } }] } });
    writeTracked(written[1], content);
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `write-${turn}`, content: `File created successfully at: ${written[1]}` }] }, tool_use_result: { type: 'create', filePath: written[1], content, structuredPatch: [] } });
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-b` } } });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: `Dosyayı yazdım.\n\nSonuç: ${written[1]} hazır.` }]);
    finish(); return;
  }
  // `bg-task` starts a command in the background with a to-do list, and answers while it runs; it ends on its own
  // a while later unless the tasks pane stops it first.
  if (text.includes('bg-task')) {
    const id = `bg${turn}`;
    out({ type: 'assistant', message: { id: `msg-${turn}-a`, content: [{ type: 'tool_use', id: `todo-${turn}`, name: 'TodoWrite', input: { todos: [{ content: 'Sunucuyu başlat', status: 'completed', activeForm: 'Sunucu başlatılıyor' }, { content: 'Sayfayı kontrol et', status: 'in_progress', activeForm: 'Sayfa kontrol ediliyor' }, { content: 'Raporu yaz', status: 'pending', activeForm: 'Rapor yazılıyor' }] } }, { type: 'tool_use', id: `bash-${turn}`, name: 'Bash', input: { command: 'npm run dev', run_in_background: true, description: 'Geliştirme sunucusu' } }] } });
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `todo-${turn}`, content: 'Todos updated' }] } });
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: id, task_type: 'local_bash', description: 'Geliştirme sunucusu' }] });
    out({ type: 'system', subtype: 'task_started', task_id: id, tool_use_id: `bash-${turn}`, description: 'Geliştirme sunucusu', is_backgrounded: true, task_type: 'local_bash' });
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `bash-${turn}`, content: `Command running in background with ID: ${id}.` }] }, tool_use_result: { backgroundTaskId: id } });
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-b` } } });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Sunucu arka planda çalışıyor: http://localhost:5173' }]);
    finish();
    setTimeout(() => { out({ type: 'system', subtype: 'task_updated', task_id: id, patch: { status: 'completed' } }); out({ type: 'system', subtype: 'task_notification', task_id: id, status: 'completed', summary: 'Sunucu kapandı.' }); out({ type: 'system', subtype: 'background_tasks_changed', tasks: [] }); }, 60000).unref();
    return;
  }
  // `limit-me` hits the usage limit, which opens again in about a second (the chat waits 30 s past the reset).
  if (text.includes('limit-me')) {
    out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) - 29 } });
    busy = false;
    out({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your limit", uuid: `r-${turn}`, session_id: session });
    return;
  }
  if (text.startsWith('Kullanım sınırı açıldı')) { stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Kaldığım yerden devam ediyorum.' }]); finish(); return; }
  // `review-me` reports two code-review findings with the ReportFindings tool, as `/code-review` does.
  if (text.includes('review-me')) {
    const findings = [{ file: 'Assets/HeroController.cs', line: 3, summary: 'Zıplama gücü kare hızına bağlı.', short_summary: 'Zıplama kare hızına bağlı', failure_scenario: '30 FPS cihazda karakter daha alçak zıplar.', category: 'correctness' }, { file: 'Assets/HeroController.cs', line: 4, summary: 'Jump boş.', category: 'simplification' }];
    out({ type: 'assistant', message: { id: `msg-${turn}-a`, content: [{ type: 'tool_use', id: `review-${turn}`, name: 'ReportFindings', input: { level: 'high', findings } }] } });
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `review-${turn}`, content: '2 findings reported.' }] } });
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-b` } } });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'İnceleme bitti.' }]);
    finish(); return;
  }
  // `edit-file:<name>` changes the third line of that file, with Claude Code's line-numbered patch.
  const edited = /edit-file:(\S+)/.exec(text);
  if (edited) {
    const before = existsSync(edited[1]) ? readFileSync(edited[1], 'utf8') : '';
    const lines = before.split('\n'), old = lines[2] ?? '';
    lines[2] = `${old} // düzeltildi`;
    out({ type: 'assistant', message: { id: `msg-${turn}-a`, content: [{ type: 'tool_use', id: `edit-${turn}`, name: 'Edit', input: { file_path: edited[1], old_string: old, new_string: lines[2] } }] } });
    writeTracked(edited[1], lines.join('\n'));
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `edit-${turn}`, content: 'The file has been updated.' }] }, tool_use_result: { filePath: edited[1], oldString: old, newString: lines[2], structuredPatch: [{ oldStart: 2, oldLines: 3, newStart: 2, newLines: 3, lines: [` ${lines[1]}`, `-${old}`, `+${lines[2]}`, ` ${lines[3] ?? ''}`] }] } });
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-b` } } });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: `Düzelttim: \`${edited[1]}:3\`` }]);
    finish(); return;
  }
  // `read-two` reads a file and searches, two tool calls in a row, then answers (the folded steps line).
  if (text.includes('read-two')) {
    out({ type: 'assistant', message: { id: `msg-${turn}-a`, content: [{ type: 'tool_use', id: `read-${turn}`, name: 'Read', input: { file_path: 'Assets/HeroController.cs' } }, { type: 'tool_use', id: `grep-${turn}`, name: 'Grep', input: { pattern: 'Jump' } }] } });
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `read-${turn}`, content: 'class HeroController {}' }, { type: 'tool_result', tool_use_id: `grep-${turn}`, content: 'Assets/HeroController.cs:3' }] } });
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-b` } } });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Zıplama kodunu buldum.' }]);
    finish(); return;
  }
  // `look-at:<picture>` opens that picture and finishes, the way an agent checks its change by eye.
  if (text.startsWith('look-at:')) {
    const file = text.slice(8).split(/\s/)[0];
    out({ type: 'assistant', message: { id: `msg-${turn}-a`, content: [{ type: 'tool_use', id: `look-${turn}`, name: 'Read', input: { file_path: file } }] } });
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `look-${turn}`, content: 'image' }] } });
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-b` } } });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Kartların yeni hâli ekranda doğrulandı.' }]);
    finish(); return;
  }
  // `team-me`: a sub-agent in the turn and one in the background; the turn ends while the background one
  // works, and its task notification comes later (the Work net's purple light and badge).
  if (text.includes('team-me')) {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    out({ type: 'assistant', message: { id: `msg-${turn}-a`, model: 'claude-default-test', content: [
      { type: 'tool_use', id: `fg-${turn}`, name: 'Agent', input: { description: 'Menü dosyalarını bul', prompt: 'Menü dosyalarını bul ve listele', subagent_type: 'Explore' } },
      { type: 'tool_use', id: `bg-${turn}`, name: 'Agent', input: { description: 'Buton stillerini incele', prompt: 'Buton stillerini incele', subagent_type: 'general-purpose', run_in_background: true } },
    ] } });
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `bg-${turn}`, content: 'Async agent launched successfully.\nagentId: bg-agent-1' }] } });
    await pause(4000);
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `fg-${turn}`, content: 'Üç menü dosyası buldum.' }] } });
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-b` } } });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Arka plandaki alt ajanı bekliyorum.' }]);
    finish();
    await pause(5000);
    out({ type: 'system', subtype: 'task_notification', task_id: 'bg-agent-1', status: 'completed', summary: 'Butonlar tek stilde.' });
    return;
  }
  // `interrupt-later` starts answering before it waits for Stop; `interrupt-me` waits without a word.
  if (text.includes('interrupt-later')) stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Yarım yanıt' }]);
  if (text.includes('interrupt-me') || text.includes('interrupt-later')) { await new Promise(resolve => waiting.set('interrupt', resolve)); busy = false; out({ type: 'result', subtype: 'error_during_execution', uuid: `r-${turn}` }); return; }
  stream(0, { type: 'thinking', thinking: '' }, [{ type: 'thinking_delta', thinking: 'Dosyayı yazmam gerek.' }]);
  stream(1, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Tamam, ' }, { type: 'text_delta', text: 'yazıyorum.' }]);
  stream(2, { type: 'tool_use', id: 'tool-1', name: 'Write', input: {} }, [{ type: 'input_json_delta', partial_json: '{"file_path":"merhaba.txt",' }, { type: 'input_json_delta', partial_json: '"content":"selam"}' }]);
  out({ type: 'assistant', message: { id: `msg-${turn}-a`, content: [{ type: 'tool_use', id: 'tool-1', name: 'Write', input: { file_path: 'merhaba.txt', content: 'selam' } }] } });
  const decision = await ask('Write', { file_path: 'merhaba.txt', content: 'selam' });
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: decision.behavior === 'allow' ? 'File created' : decision.message, is_error: decision.behavior !== 'allow' }] } });
  // A message steered in meanwhile is read at this tool result, unless it came for the end of the turn.
  const late = text.includes('late-steer');
  const read = late ? [] : steers.splice(0).map(item => { out({ type: 'command_lifecycle', command_uuid: item.uuid, state: 'started' }); return item.message.content; });
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-b` } } });
  stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: (decision.behavior === 'allow' ? 'Dosya hazır.' : 'İzin verilmedi.') + (read.length ? ` Ara mesaj: ${read.join(', ')}` : '') }]);
  if (late) { finish(); for (const item of steers.splice(0)) { busy = true; out({ type: 'command_lifecycle', command_uuid: item.uuid, state: 'started' }); out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-${item.uuid}` } } }); stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: `Sonra okunan: ${item.message.content}` }]); finish(); } return; }
  finish();
}
function finish() {
  busy = false;
  if (lastMessage) out({ type: 'assistant', uuid: `entry-${turn}`, message: { id: lastMessage, content: [] } });
  out({ type: 'result', subtype: 'success', uuid: `r-${turn}`, session_id: session, usage: { input_tokens: 10, output_tokens: 40, iterations: [{ input_tokens: 10, cache_read_input_tokens: 17936, cache_creation_input_tokens: 8488, output_tokens: 41 }] }, modelUsage: { 'claude-default-test': { contextWindow: 200000 } }, ...(process.env.FAKE_CLAUDE_COST ? { total_cost_usd: turn * Number(process.env.FAKE_CLAUDE_COST) } : {}) });
  // Asked for in `initialize`: the next-message suggestion comes after the result. `suggest:<text>` sets its words, `no-suggest` skips it.
  if (promptSuggestions && !history.at(-1)?.text.includes('no-suggest')) out({ type: 'prompt_suggestion', suggestion: /suggest:(.+)/.exec(history.at(-1)?.text || '')?.[1] || 'Gri olsun', uuid: `s-${turn}`, session_id: session });
}
// `self-turn` ends its turn, then starts one nobody sent, as background work reporting back does: it asks, and answers a moment after the reply.
async function selfTurn() {
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'Alt ajan çalışıyor.' }]);
  finish();
  await pause(300);
  busy = true;
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-self` } } });
  const decision = await ask('AskUserQuestion', { questions: [{ question: 'Hangi renk?', header: 'Renk', multiSelect: false, options: [{ label: 'Mavi', description: '' }] }] });
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-self-after` } } });
  await pause(1000);
  stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: `Tamam: ${JSON.stringify(decision.updatedInput?.answers || 'yok')}` }]);
  finish();
}
// AskUserQuestion and ExitPlanMode: the answer the app gives is echoed back as the reply.
async function askTool(text) {
  // `ask-twice`: two question calls at once, as parallel tool calls come.
  if (text.includes('ask-twice')) {
    const one = label => ({ questions: [{ question: `${label} hangisi?`, header: label, multiSelect: false, options: [{ label: 'Evet', description: '' }, { label: 'Hayır', description: '' }] }] });
    await Promise.all([ask('AskUserQuestion', one('Birinci')), ask('AskUserQuestion', one('İkinci'))]);
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-q` } } });
    stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: 'İkisi de tamam.' }]); finish(); return;
  }
  const tool = text.includes('plan-me') ? 'ExitPlanMode' : 'AskUserQuestion';
  // The app asks for HTML previews with this variable, as Claude Code does.
  const previews = text.includes('ask-preview') && process.env.CLAUDE_CODE_QUESTION_PREVIEW_FORMAT === 'html';
  const input = previews ? { questions: [{ question: 'Hangi kart?', header: 'Kart', multiSelect: false, options: [{ label: 'Kompakt', description: 'Küçük', preview: '<div id="kompakt">Küçük kart<img src="x" onerror="parent.document.title=\'kacti\'"></div>' }, { label: 'Geniş', description: 'Büyük', preview: '<div id="genis">Büyük kart</div>' }, { label: 'Fark etmez', description: 'Sen seç' }] }] } : tool === 'ExitPlanMode' ? { plan: '# Plan\n1. Sahneyi aç\n2. Işığı düzelt' } : { questions: [{ question: 'Hangi motor?', header: 'Motor', multiSelect: false, options: [{ label: 'Unity', description: 'C#' }, { label: 'Godot', description: 'GDScript' }] }, { question: 'Hangi platformlar?', header: 'Platform', multiSelect: true, options: [{ label: 'Android', description: '' }, { label: 'PC', description: '' }] }] };
  const decision = await ask(tool, input);
  if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ tool, decision }) + '\n');
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: `msg-${turn}-q` } } });
  stream(0, { type: 'text', text: '' }, [{ type: 'text_delta', text: decision.behavior === 'allow' ? `Tamam: ${JSON.stringify(decision.updatedInput.answers || 'onay')}` : decision.message }]);
  finish();
}

// A message's text, whether it came alone or with image blocks.
const contentText = message => Array.isArray(message.message.content) ? message.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n') : String(message.message.content);

createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.type === 'user' && message.priority === 'next' && busy) { steers.push(message); out({ type: 'command_lifecycle', command_uuid: message.uuid, state: 'queued' }); return; }
  // `stay-queued` is held in the queue unstarted, as a prompt is while Claude Code gets ready.
  if (message.type === 'user' && contentText(message).includes('stay-queued')) { held = message; busy = true; out({ type: 'command_lifecycle', command_uuid: message.uuid, state: 'queued' }); return; }
  if (message.type === 'user') {
    turn++; busy = true; history.push({ uuid: message.uuid, text: contentText(message) });
    if (Array.isArray(message.message.content) && process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ images: message.message.content.filter(block => block.type === 'image').map(block => ({ type: block.source.media_type, bytes: Buffer.from(block.source.data, 'base64').length })) }) + '\n');
    if (checkpointing && message.uuid) { lastTurn = message.uuid; const kept = checkpoints(); kept.turns.push(message.uuid); writeFileSync(checkpointFile, JSON.stringify(kept)); }
    void reply(contentText(message));
  }
  if (message.type === 'control_request' && message.request.subtype === 'rewind_files') out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: busy ? { canRewind: false, error: 'turn running' } : rewindFiles(message.request.user_message_id, message.request.dry_run === true, true) } });
  if (message.type === 'control_response') { waiting.get(message.response.request_id)?.(message.response.response); waiting.delete(message.response.request_id); }
  if (message.type === 'control_request' && message.request.subtype === 'initialize') promptSuggestions = message.request.promptSuggestions === true;
  // As Claude Code does: the SDK servers named in the config and in `initialize` are asked for their tools.
  if (message.type === 'control_request' && message.request.subtype === 'initialize') for (const server of sdkServers.filter(name => (message.request.sdkMcpServers || []).includes(name))) void mcp(server, { id: ++mcpId, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } }).then(() => mcp(server, { id: ++mcpId, method: 'tools/list' })).then(answer => fakeLog({ sdkServer: server, pid: process.pid, tools: (answer?.result?.tools || []).map(item => item.name) }));
  if (message.type === 'control_request' && message.request.subtype === 'initialize') out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { models: [
    { value: 'default', resolvedModel: 'claude-opus-9-9', displayName: 'Default (recommended)' },
    { value: 'opus', resolvedModel: 'claude-opus-9-9', displayName: 'Opus 9.9', description: 'Everyday work', supportsEffort: true, supportedEffortLevels: ['low', 'high'], supportsAutoMode: true },
    { value: 'haiku', resolvedModel: 'claude-haiku-9-0', displayName: 'Haiku 9.0', description: 'Quick answers' },
    { value: 'claude-opus-8-8', resolvedModel: 'claude-opus-8-8', displayName: 'Opus 8.8', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'], supportsAutoMode: true },
  ] } } });
  if (message.type === 'control_request' && message.request.subtype === 'rewind_conversation') {
    const target = message.request.target_message_uuid, index = history.findIndex(item => item.uuid === target);
    if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ rewind: target }) + '\n');
    const refused = busy ? 'turn_running' : index < 0 ? 'target_not_found' : null;
    out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: refused ? { rewound: false, prefillText: null, precedingAssistantUuid: null, error: refused.replace('_', ' '), reason: refused } : { rewound: true, targetMessageUuid: target, prefillText: history.splice(index)[0].text, precedingAssistantUuid: null } } });
  }
  if (message.type === 'control_request' && message.request.subtype === 'cancel_async_message') {
    const cancelled = held?.uuid === message.request.message_uuid;
    out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { cancelled } } });
    if (cancelled) { out({ type: 'command_lifecycle', command_uuid: held.uuid, state: 'cancelled' }); held = null; busy = false; }
  }
  // The tasks pane: a background command's output, stopping it; and the side question (/btw).
  const answerControl = response => out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } });
  // Claude Code changes the permission mode live; Skip permissions only when launched allowing it.
  if (message.type === 'control_request' && message.request.subtype === 'set_permission_mode') {
    if (message.request.mode === 'bypassPermissions' && !process.argv.includes('--allow-dangerously-skip-permissions')) out({ type: 'control_response', response: { subtype: 'error', request_id: message.request_id, error: 'bypass_not_launched' } });
    else answerControl({ mode: message.request.mode });
  }
  if (message.type === 'control_request' && message.request.subtype === 'get_task_output') answerControl({ output: `${message.request.task_id} çıktısı\nsatır 2` });
  if (message.type === 'control_request' && message.request.subtype === 'stop_task') {
    answerControl({});
    out({ type: 'system', subtype: 'task_notification', task_id: message.request.task_id, status: 'stopped', summary: 'Durduruldu.' });
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [] });
  }
  if (message.type === 'control_request' && message.request.subtype === 'side_question') {
    const past = (message.request.history || []).map(item => item.question).join(' | ');
    setTimeout(() => answerControl({ response: `Yan cevap: ${message.request.question}${past ? ` (önceki: ${past})` : ''} · sohbette ${history.length} mesaj var`, synthetic: false }), 300);
  }
  if (message.type === 'control_request' && message.request.subtype === 'interrupt') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { still_queued: held ? [held.uuid] : [] } } });
    if (waiting.has('interrupt')) { waiting.get('interrupt')(); waiting.delete('interrupt'); return; }
    // Stopped while waiting for the user's answer: the question is dropped and the turn ends.
    if (busy && waiting.size) { waiting.clear(); busy = false; out({ type: 'result', subtype: 'error_during_execution', uuid: `r-${turn}` }); }
  }
});
