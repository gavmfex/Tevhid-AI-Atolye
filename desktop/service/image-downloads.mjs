import { createReadStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { importFile } from './file-transfers.mjs';
import { say } from './util.mjs';

const execute = promisify(execFile);
const LIMIT = 100 * 1024 * 1024;
const extensions = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/bmp': '.bmp', 'image/x-icon': '.ico', 'image/vnd.microsoft.icon': '.ico', 'image/avif': '.avif' };
const imageExtension = /\.(?:png|jpe?g|webp|gif|svg|bmp|ico|avif)$/i;

/** Honor a redirected Windows Downloads folder; never ask the webview to save a blob. */
export async function downloadsFolder() {
  if (process.platform === 'win32') {
    const script = "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding; $value = (Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders').'{374DE290-123F-4565-9164-39C4925E467B}'; if ($value) { [Console]::Write([Environment]::ExpandEnvironmentVariables($value)) }";
    try {
      const { stdout } = await execute('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
      if (path.isAbsolute(stdout.trim())) return stdout.trim();
    } catch { /* Use the current user's conventional folder if the shell setting is absent. */ }
  }
  return path.join(os.homedir(), 'Downloads');
}

export class ImageDownloads {
  constructor(files, folder) { this.files = files; this.folder = folder; }
  async save({ url: value, name } = {}) {
    if (typeof value !== 'string' || value.length > 8192) throw new Error(say('Choose an image to download.', 'İndirilecek görseli seçin.'));
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error(say('Only HTTP and HTTPS images can be downloaded.', 'Yalnızca HTTP ve HTTPS görselleri indirilebilir.'));
    let source, filename, response;
    if (url.origin === this.files.origin) {
      const { file, info } = await this.files.resolveContent(url);
      if (!imageExtension.test(file)) throw new Error(say('Choose an image file.', 'Bir görsel dosyası seçin.'));
      if (info.size > LIMIT) throw new Error(say('The image exceeds the 100 MB limit.', 'Görsel 100 MB sınırını aşıyor.'));
      filename = path.basename(file);
      // Open only after the folder and name have been validated below.
      source = () => createReadStream(file);
    } else {
      response = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { Accept: 'image/*' } });
      const extension = extensions[(response.headers.get('content-type') || '').split(';')[0].toLowerCase()];
      if (!response.ok || !extension || !response.body || Number(response.headers.get('content-length')) > LIMIT) {
        await response.body?.cancel();
        throw new Error(say('This address did not return a supported image under 100 MB.', 'Bu adres 100 MB altında desteklenen bir görsel döndürmedi.'));
      }
      let basename;
      try { basename = decodeURIComponent(url.pathname.split('/').pop() || 'image'); } catch { basename = 'image'; }
      filename = basename.replace(/\.[^.]*$/, '') + extension;
      source = () => response.body;
    }
    this.folder ||= downloadsFolder();
    let input;
    try {
      const folder = await this.folder;
      await mkdir(folder, { recursive: true });
      // Keep the real extension even if a caller supplies a label rather than a filename.
      let requested = typeof name === 'string' && name.trim() ? name.trim() : filename;
      if (!imageExtension.test(requested)) requested += path.extname(filename);
      if (path.extname(requested).toLowerCase() !== path.extname(filename).toLowerCase()) requested = requested.slice(0, -path.extname(requested).length) + path.extname(filename);
      input = source();
      return await importFile(input, folder, requested, LIMIT);
    } finally { input?.destroy?.(); if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {}); }
  }
}
