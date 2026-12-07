// Ekran alanı yakalama: Atölye penceresi kenara çekilir, region-capture.ps1 ekranı dondurur,
// kullanıcı bir alan seçer ve görüntü inbox/attachments altına kaydedilir.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { say } from './util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// The user may take a while to choose; after this the overlay closes on its own.
const SELECT_LIMIT = 5 * 60_000;
// Long enough for the window's minimize animation to leave the screen before it is frozen.
const HIDE_DELAY = 350;

export function createRegionCapture({ attachments, native }) {
  let busy = false;
  const run = () => new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'region-capture.ps1')],
    { encoding: 'utf8', timeout: SELECT_LIMIT, windowsHide: true, maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => {
      if (error) { reject(error.killed ? new Error(say('No area was chosen in time.', 'Zamanında bir alan seçilmedi.')) : error); return; }
      try { resolve(JSON.parse(String(stdout).trim().split(/\r?\n/).pop())); } catch { reject(new Error(say('The screen capture returned no image.', 'Ekran yakalama görüntü döndürmedi.'))); }
    }));

  /** Captures a user-chosen screen area; window is the Atölye window to move aside meanwhile. */
  return async function captureRegion({ window, hide = true } = {}) {
    if (process.platform !== 'win32') throw new Error(say('Area capture works on Windows only.', 'Alan yakalama yalnızca Windows\'ta çalışır.'));
    if (busy) throw new Error(say('An area capture is already open.', 'Zaten açık bir alan yakalama var.'));
    busy = true;
    const owner = ['chats', 'workspace'].includes(window) || /^chat-[\w-]{1,80}$/.test(window) ? window : null;
    try {
      if (hide && owner) { native({ type: 'window', action: 'minimize', window: owner }); await sleep(HIDE_DELAY); }
      const result = await run();
      if (result.error) throw new Error(result.error);
      if (result.cancelled) return { cancelled: true };
      const saved = await attachments.save(Buffer.from(result.data, 'base64'), 'Ekran alani');
      return { ...saved, width: result.width, height: result.height };
    } finally {
      busy = false;
      if (hide && owner) native({ type: 'window', action: 'show', window: owner });
    }
  };
}
