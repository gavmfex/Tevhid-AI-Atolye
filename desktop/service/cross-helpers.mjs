import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { childEnvironment } from './agents.mjs';
import { codexOverrides } from './roles.mjs';
import { say } from './util.mjs';

// The other agent as a chat's own helper (2026-11-24, the user: "kendisi yönetsin, altında görünsün"): a Claude chat runs
// Codex, a Codex chat runs Claude, as a one-off job of the service (`codex exec`, `claude -p`). It is no chat of its own:
// it shows on its opener's helper cards (session.helpers, with `agent` naming the CLI) and its answer goes back to the
// opener as the tool's result. Its mode follows the opener's (full access stays full access, a limit stays a limit), the
// MCP servers are the opener's allowed ones, and it works in the opener's folder. At most MAX_CROSS run at once per chat;
// one stops with its opener's agent (release) or after JOB_LIMIT_MS.

export const MAX_CROSS = 4;
export const DEFAULT_CODEX_HELPER_MODEL = 'gpt-6.2-sol';

// Resolve automatic choices here so the CLI's configured model cannot pick Astra for a helper.
export function codexHelperModel(model) {
  return model == null || model === '' || model === 'auto' ? DEFAULT_CODEX_HELPER_MODEL : String(model);
}
const JOB_LIMIT_MS = 60 * 60000;
const KEEP_DONE = 20;
const NAMES = { codex: 'Codex', claude: 'Claude' };
const clean = (env, pattern) => { for (const key of Object.keys(env)) if (pattern.test(key)) delete env[key]; return env; };

/** The helper's mode, from its opener's: the same reach in the other agent's words. */
export function helperMode(agent, openerMode) {
  if (agent === 'codex') return openerMode === 'bypassPermissions' || openerMode === 'full-access' ? 'full-access' : openerMode === 'plan' || openerMode === 'read-only' ? 'read-only' : 'auto';
  return openerMode === 'full-access' || openerMode === 'bypassPermissions' ? 'bypassPermissions' : openerMode === 'read-only' || openerMode === 'plan' ? 'plan' : 'acceptEdits';
}

/** A TOML value for `codex exec -c key=value`. */
const tomlValue = value => typeof value === 'string' ? JSON.stringify(value) : String(value);

export class CrossHelpers {
  /**
   * sessions: the chat store (helperEvent); settings(session): the opener's gui settings; mcpAllow(session): its allowed
   * MCP servers or null; claudeMcpFile(session): their --mcp-config file; binaries: { claude(), codex() } -> { file, args }.
   */
  constructor({ sessions, settings, mcpAllow = () => null, claudeMcpFile = async () => null, binaries, repo, codexHome, waitMs = 10 * 60000 }) {
    Object.assign(this, { sessions, settings, mcpAllow, claudeMcpFile, binaries, repo, codexHome, waitMs });
    this.jobs = new Map();
  }

  working(sessionId) { return [...this.jobs.values()].filter(job => job.sessionId === sessionId && job.state === 'working'); }

  /** Starts a helper for `session` and waits for it up to the wait limit; what it said, or that it is still working. */
  async run(session, args) {
    const agent = args.agent === 'codex' ? 'codex' : args.agent === 'claude' ? 'claude' : null;
    if (!agent) throw new Error(say('Choose claude or codex.', 'claude ya da codex seçin.'));
    const task = typeof args.task === 'string' ? args.task.trim() : '';
    if (!task) throw new Error(say('Write the task first.', 'Önce işi yazın.'));
    if (task.length > 60000) throw new Error(say('The task is too long.', 'İş çok uzun.'));
    const model = agent === 'codex' ? codexHelperModel(args.model) : (args.model == null || args.model === '' ? null : String(args.model));
    if (model && !/^[\w.:\[\]-]{1,80}$/.test(model)) throw new Error(say('Unknown model.', 'Bilinmeyen model.'));
    const running = this.working(session.id).length;
    if (running >= MAX_CROSS) throw new Error(say(`${running} helpers of this chat are already working (at most ${MAX_CROSS} at once). Wait for one with helper_result.`, `Bu sohbetin ${running} yardımcısı zaten çalışıyor (aynı anda en çok ${MAX_CROSS}). helper_result ile birinin bitmesini bekleyin.`));
    const mode = helperMode(agent, this.settings(session).permissionMode);
    const id = `cross-${randomUUID()}`;
    const title = String(args.name || '').trim() || task.split('\n')[0];
    const job = { id, sessionId: session.id, agent, mode, model, state: 'working', result: '', images: [], threadId: null, child: null, done: null };
    this.jobs.set(id, job);
    this.sessions.helperEvent(session, { kind: 'start', id, agent, input: { subagent_type: NAMES[agent], description: title, prompt: task, model: model || undefined, run_in_background: true } });
    this.sessions.helperEvent(session, { kind: 'launched', id, agentId: id });
    job.done = this.start(session, job, task).then(outcome => this.finish(session, job, outcome), error => this.finish(session, job, { error: true, text: error.message }));
    this.prune();
    return this.wait(job, this.waitMs);
  }

  /** Waits again for a helper of this chat. */
  async result(session, args) {
    const id = String(args.id || '');
    const job = this.jobs.get(id);
    if (job && job.sessionId === session.id) return this.wait(job, this.waitMs);
    // After a restart the job table is empty: the opener's helper card still holds how it ended and what it said.
    const card = !job && id.startsWith('cross-') ? session.helpers?.find(item => item.id === id && item.agent) : null;
    if (!card) throw new Error(say('No such helper of this chat.', 'Bu sohbetin böyle bir yardımcısı yok.'));
    const state = card.state === 'working' ? 'stopped' : card.state;
    return { id, agent: card.agent, state, result: card.result || '', note: say('From the saved helper card (the service restarted); the answer may be shortened.', 'Kayıtlı yardımcı kartından (hizmet yeniden başladı); cevap kısaltılmış olabilir.') };
  }

  async wait(job, ms) {
    let timer;
    await Promise.race([job.done, new Promise(resolve => { timer = setTimeout(resolve, ms); timer.unref?.(); })]);
    clearTimeout(timer);
    const value = { id: job.id, agent: job.agent, mode: job.mode, state: job.state };
    if (job.state === 'working') return { ...value, note: say('Still working. Call helper_result with this id to wait for it.', 'Hâlâ çalışıyor. Beklemek için bu id ile helper_result çağırın.') };
    return { ...value, result: job.result, ...(job.images.length ? { images: job.images } : {}), ...(job.threadId ? { threadId: job.threadId } : {}) };
  }

  finish(session, job, outcome) {
    if (job.state !== 'working') return;
    // A stopped job stays stopped even when its CLI wrote something before it was ended.
    job.state = job.stopped ? 'stopped' : outcome.error ? 'failed' : 'done';
    job.result = String(outcome.text || '').trim() || (job.state !== 'done' ? say('The helper stopped without an answer.', 'Yardımcı cevap vermeden durdu.') : say('The helper finished without an answer.', 'Yardımcı cevapsız bitti.'));
    job.images = outcome.images || [];
    job.threadId = outcome.threadId || null;
    job.child = null;
    const live = this.sessions.items?.get(session.id) || session;
    const shown = job.images.length ? `${job.result}\n\n${job.images.join('\n')}` : job.result;
    if (job.state === 'stopped') this.sessions.helperEvent(live, { kind: 'notice', agentId: job.id, state: 'stopped', text: shown });
    else this.sessions.helperEvent(live, { kind: 'result', id: job.id, text: shown, error: !!outcome.error });
  }

  /** The opener's agent is gone (its CLI closed): its helpers end with it. */
  release(sessionId) {
    for (const job of this.working(sessionId)) { job.stopped = true; job.child?.kill(); }
  }

  prune() {
    const done = [...this.jobs.values()].filter(job => job.state !== 'working');
    for (const job of done.slice(0, Math.max(0, done.length - KEEP_DONE))) this.jobs.delete(job.id);
  }

  async start(session, job, task) {
    const brief = [
      say(`You are a helper of the Workshop chat "${session.name}". Do the task below in this folder and end with a short report of what you did and where the results are (full paths). The chat that called you reports to the user; do not ask questions, decide sensibly and say what you assumed.`,
        `"${session.name}" Atölye sohbetinin yardımcısısın. Aşağıdaki işi bu klasörde yap ve sonunda ne yaptığını ve sonuçların nerede olduğunu (tam yollar) kısa bir raporla söyle. Seni çağıran sohbet kullanıcıya rapor verir; soru sorma, makul karar ver ve neyi varsaydığını söyle.`),
      '', task,
    ].join('\n');
    return job.agent === 'codex' ? this.codex(session, job, brief) : this.claude(session, job, brief);
  }

  spawnJob(job, command, args, cwd, env, input, onLine) {
    // Stopped while it waited for its settings (its opener closed): it never starts.
    if (job.stopped) return Promise.reject(new Error(say('The helper was stopped before it started.', 'Yardımcı başlamadan durduruldu.')));
    return new Promise((resolve, reject) => {
      const child = spawn(command.file, [...command.args, ...args], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      job.child = child;
      let buffer = '', errors = '';
      const timer = setTimeout(() => { job.stopped = true; child.kill(); }, JOB_LIMIT_MS);
      timer.unref?.();
      child.stdout.on('data', chunk => {
        buffer += chunk;
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, newline).trim(); buffer = buffer.slice(newline + 1); if (line) onLine(line); }
      });
      child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-3000); });
      child.stdin.on('error', () => {});
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => { clearTimeout(timer); if (buffer.trim()) onLine(buffer.trim()); resolve({ code, errors: errors.trim() }); });
      child.stdin.end(input);
    });
  }

  async codex(session, job, brief) {
    const args = ['exec', '--json', '--skip-git-repo-check', '-C', session.cwd];
    if (job.mode === 'full-access') args.push('--dangerously-bypass-approvals-and-sandbox');
    else args.push('-s', job.mode === 'read-only' ? 'read-only' : 'workspace-write');
    args.push('-m', job.model);
    const allow = this.mcpAllow(session);
    if (allow) for (const [key, value] of Object.entries(await codexOverrides(allow, { codexHome: this.codexHome }))) args.push('-c', `${key}=${tomlValue(value)}`);
    args.push('-');
    const env = clean(childEnvironment(this.repo), /^(CODEX_THREAD_ID|CODEX_TURN_ID|CODEX_SHELL|CODEX_INTERNAL_.*|CLAUDECODE|CLAUDE_CODE_.*)$/);
    let message = '', threadId = null; const failures = [];
    const { code, errors } = await this.spawnJob(job, this.binaries.codex(), args, session.cwd, env, brief, line => {
      let event; try { event = JSON.parse(line); } catch { return; }
      if (event.type === 'thread.started') { threadId = event.thread_id || null; job.threadId = threadId; }
      else if (event.type === 'item.completed' && event.item?.type === 'agent_message') message = String(event.item.text || '');
      else if (event.type === 'error' || event.type === 'turn.failed') failures.push(String(event.message || event.error?.message || line));
    });
    const images = threadId ? this.codexImages(threadId) : [];
    const failed = !!code || (!message && failures.length > 0);
    return { error: failed, text: message || failures.join('\n') || errors.split('\n').slice(-3).join('\n'), images, threadId };
  }

  codexImages(threadId) {
    const folder = path.join(this.codexHome, 'generated_images', threadId);
    if (!existsSync(folder)) return [];
    try { return readdirSync(folder).filter(name => /\.(png|jpe?g|webp)$/i.test(name)).map(name => path.join(folder, name)).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs); } catch { return []; }
  }

  async claude(session, job, brief) {
    const args = ['-p', '--output-format', 'json', '--permission-mode', job.mode];
    if (job.mode === 'bypassPermissions') args.push('--allow-dangerously-skip-permissions');
    if (job.model) args.push('--model', job.model);
    const mcp = await this.claudeMcpFile(session).catch(() => null);
    if (mcp) args.push('--strict-mcp-config', '--mcp-config', mcp);
    const env = clean(childEnvironment(this.repo), /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT_SDK.*|CODEX_THREAD_ID|CODEX_TURN_ID|CODEX_INTERNAL_.*)$/);
    let answer = null; const lines = [];
    const { code, errors } = await this.spawnJob(job, this.binaries.claude(), args, session.cwd, env, brief, line => {
      let event = null; try { event = JSON.parse(line); } catch { lines.push(line); return; }
      if (event?.type === 'result') answer = event;
    });
    if (answer) return { error: !!answer.is_error, text: String(answer.result || answer.error || '') };
    return { error: true, text: lines.join('\n').slice(-3000) || errors.split('\n').slice(-3).join('\n') || say(`Claude Code stopped (${code}).`, `Claude Code durdu (${code}).`) };
  }
}
