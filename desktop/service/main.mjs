import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from './server.mjs';
import { aiJournal, aiPlain, aiProfile, aiRecap, aiSuggestions, aiSummary, aiTitle } from './ai-title.mjs';
import { saveJson } from './util.mjs';
import { Toasts, linkTarget } from './toast.mjs';
import { ScreenKeys } from './screen-keys.mjs';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { rename } from 'node:fs/promises';

async function stateFolder(repo) {
  const current = path.join(repo, '.atolye-durum'), old = path.join(repo, '.mrmak');
  if (existsSync(current) || !existsSync(old)) return current;
  return rename(old, current).then(() => current, () => old);
}

const directory = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index < 0 ? null : args[index + 1]; };
const repo = path.resolve(option('--repo') || process.env.ATOLYE_REPO || path.join(directory, '../..'));
const uiDir = path.resolve(option('--ui') || path.join(directory, '../../dist'));
// The Workshop's state folder was .mrmak (from the Mr. Mak template) until 2026-10-23: moved once, kept if that fails.
const stateDir = path.resolve(option('--state') || await stateFolder(repo));
const writeNative = value => process.stdout.write(JSON.stringify(value) + '\n');
const service = await createService({ repo, uiDir, stateDir, native: writeNative, nativeBrowser: process.env.ATOLYE_NATIVE_BROWSER === '1', restoreSessions: true, ensureWorkshopCard: true, toasts: new Toasts({ links: process.env.ATOLYE_TOAST_LINKS === '1' }), screenKeys: new ScreenKeys(), titler: text => aiTitle(text), summarizer: text => aiSummary(text), suggester: text => aiSuggestions(text), recapper: text => aiRecap(text), plainer: text => aiPlain(text), journaler: text => aiJournal(text), profiler: text => aiProfile(text) });
// Diagnostics are readable project state. Window credentials travel only over
// the private startup pipe to the desktop shell, never through this file.
await saveJson(path.join(stateDir, 'runtime.json'), { pid: process.pid, origin: service.origin });
// Started by a clicked toast while the app was closed: the Workshop window opens on that toast's screen,
// or the windows open on the chat it came from (selected before they connect).
const start = linkTarget(option('--open-link'));
if (start?.chat) service.nativeMessage({ type: 'open-link', link: option('--open-link') });
writeNative({ type: 'ready', ...service.urls, ...(start?.route && { workspace: service.urls.workspace + start.route }) });
service.restoreChatWindows();
let exiting = false;
async function stop() {
  if (exiting) return; exiting = true;
  const deadline = setTimeout(() => process.exit(1), 8000); deadline.unref();
  await service.close(); process.exit(0);
}
process.on('SIGINT', stop); process.on('SIGTERM', stop);
if (process.env.ATOLYE_PARENT_PID) {
  const parent = Number(process.env.ATOLYE_PARENT_PID);
  const timer = setInterval(() => { try { process.kill(parent, 0); } catch { stop(); } }, 2000); timer.unref();
}
createInterface({ input: process.stdin }).on('line', line => {
  if (line.trim() === 'quit') { void stop(); return; }
  try { service.nativeMessage(JSON.parse(line)); } catch { /* Ignore malformed native messages. */ }
});
// A pipe to a CLI that already exited, or a file Windows held for a moment, must not end every chat
// with it: those are logged and the service goes on. Anything else still stops it.
const passing = error => ['EPIPE', 'ECONNRESET', 'ERR_STREAM_DESTROYED', 'EPERM', 'EBUSY', 'EACCES'].includes(error?.code);
process.on('uncaughtException', error => { process.stderr.write(`Service error: ${error?.stack || error?.message}\n`); if (!passing(error)) stop(); });
process.on('unhandledRejection', error => { process.stderr.write(`Service error (promise): ${error?.stack || error?.message || error}\n`); });
