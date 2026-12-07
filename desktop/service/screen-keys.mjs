// Ekran görüntüsü yardımcısı (screen-keys.ps1): Atölye arkadayken de çalışan Ctrl+Alt+S kısayolu ve
// panoya gelen görüntüler. Yalnızca masaüstü uygulaması başlatır (main.mjs); testler kendi sahtesini verir.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { say } from './util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SAVE_LIMIT = 15_000;
// A helper that keeps failing (e.g. PowerShell blocked) is left alone after a few tries.
const RESTARTS = 3;

/** Events: 'hotkey', 'phone-hotkey', 'clipboard' ({ seq }), 'state' ({ hotkey, clipboard, phone }). */
export class ScreenKeys extends EventEmitter {
  constructor() { super(); this.hotkeyWanted = true; this.phoneWanted = null; this.child = null; this.wanted = false; this.restarts = 0; this.waiting = new Map(); this.state = { hotkey: false, clipboard: false, phone: false }; }

  /** Starts the helper; with hotkey false only the clipboard is watched. */
  start({ hotkey = this.hotkeyWanted } = {}) {
    this.hotkeyWanted = hotkey;
    if (process.platform !== 'win32' || this.child) return;
    this.wanted = true;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'screen-keys.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child;
    child.on('error', () => {});
    child.stdin.on('error', () => {});
    if (!hotkey) this.hotkey(false);
    if (this.phoneWanted) this.phoneHotkey(this.phoneWanted);
    createInterface({ input: child.stdout }).on('line', line => {
      let event; try { event = JSON.parse(line); } catch { return; }
      if (event.type === 'ready') { this.restarts = 0; this.state = { hotkey: !!event.hotkey, clipboard: !!event.clipboard, phone: !!event.phone }; this.emit('state', this.state); }
      else if (event.type === 'hotkey') this.emit('hotkey');
      else if (event.type === 'phone-hotkey') this.emit('phone-hotkey');
      else if (event.type === 'clipboard' && Number.isFinite(event.seq)) this.emit('clipboard', { seq: event.seq });
      else if (event.type === 'saved') { const done = this.waiting.get(event.id); if (done) { this.waiting.delete(event.id); done(event); } }
    });
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = null; this.state = { hotkey: false, clipboard: false, phone: false }; this.emit('state', this.state);
      for (const done of this.waiting.values()) done({ error: 'stopped' });
      this.waiting.clear();
      if (this.wanted && this.restarts++ < RESTARTS) setTimeout(() => { if (this.wanted) this.start(); }, 2000 * this.restarts).unref();
    });
  }

  stop() {
    this.wanted = false;
    const child = this.child; this.child = null;
    if (!child) return;
    this.state = { hotkey: false, clipboard: false, phone: false }; this.emit('state', this.state);
    // Closing stdin ends the helper's message loop, which releases the shortcut.
    try { child.stdin.end(); } catch { /* Already closed. */ }
    setTimeout(() => { try { child.kill(); } catch { /* Already gone. */ } }, 1500).unref();
  }

  /** Takes or releases Ctrl+Alt+S; other programs get it back while it is off. */
  hotkey(on) {
    this.hotkeyWanted = on;
    this.child?.stdin.write(JSON.stringify({ id: randomUUID(), hotkey: on ? 'on' : 'off' }) + '\n');
  }

  /** Takes the phone screenshot shortcut ({ modifiers, key } from parseHotkey in phone-screenshot.mjs), or releases it (null). */
  phoneHotkey(spec) {
    this.phoneWanted = spec || null;
    this.child?.stdin.write(JSON.stringify({ id: randomUUID(), phone: spec ? `${spec.modifiers},${spec.key}` : 'off' }) + '\n');
  }

  /** Writes the clipboard's image to `file` as PNG. */
  saveClipboard(file) {
    if (!this.child) return Promise.reject(new Error(say('Clipboard images are available in the Windows desktop app.', 'Panodaki görüntü yalnızca Windows masaüstü uygulamasında alınabilir.')));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(say('The clipboard image could not be read.', 'Panodaki görüntü okunamadı.'))); }, SAVE_LIMIT);
      this.waiting.set(id, event => {
        clearTimeout(timer);
        if (event.error === 'empty') reject(new Error(say('There is no image on the clipboard any more.', 'Panoda artık görüntü yok.')));
        else if (event.error) reject(new Error(say('The clipboard image could not be read.', 'Panodaki görüntü okunamadı.')));
        else resolve(event.path);
      });
      this.child.stdin.write(JSON.stringify({ id, save: file }) + '\n');
    });
  }
}
