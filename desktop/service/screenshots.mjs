import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { watch } from 'node:fs';
import { mkdir, readdir, realpath, rmdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { say, within } from './util.mjs';

// Ekran görüntüleri: Atölye'nin inbox/attachments/<gün>/ altına kaydettiği görseller (alan yakalama,
// işaretli kopyalar, sohbete yapıştırılanlar) ve Android ekran kayıtları. Ekran bunları listeler ve
// seçilenleri Geri Dönüşüm Kutusu'na gönderir; klasör izlenir, yeni bir görüntü kendiliğinden görünür.

const MEDIA = /\.(png|jpe?g|webp|gif|bmp|mp4|webm)$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DELETE = 500;

/** What made the file, from the name the Workshop gave it. */
export function screenshotKind(name) {
  if (/\.(mp4|webm)$/i.test(name)) return 'recording';
  if (/-kareler\.png$/i.test(name)) return 'frames';
  if (/isaretli/i.test(name)) return 'marked';
  if (/^Ekran alani/i.test(name)) return 'capture';
  if (/^Telefon-/i.test(name)) return 'phone';
  return 'pasted';
}

/** Sends files to the Windows Recycle Bin in one PowerShell call; the paths travel in an environment variable. */
export function recycleFiles(paths) {
  if (process.platform !== 'win32') return Promise.reject(new Error(say('The Recycle Bin is available on Windows only.', 'Geri Dönüşüm Kutusu yalnızca Windows\'ta kullanılabilir.')));
  const script = "Add-Type -AssemblyName Microsoft.VisualBasic; foreach ($file in (ConvertFrom-Json $env:ATOLYE_RECYCLE)) { try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($file, 'OnlyErrorDialogs', 'SendToRecycleBin') } catch { [Console]::Error.WriteLine($_.Exception.Message) } }";
  return new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: { ...process.env, ATOLYE_RECYCLE: JSON.stringify(paths) }, timeout: 60_000, windowsHide: true }, error => error ? reject(error) : resolve()));
}

export class Screenshots extends EventEmitter {
  /** viewUrl(file) → a URL the window can load the file from; recycle(paths) moves files to the Recycle Bin. */
  constructor({ repo, viewUrl, recycle = recycleFiles }) {
    super();
    Object.assign(this, { root: path.join(repo, 'inbox', 'attachments'), viewUrl, recycle, watcher: null, timer: null });
  }

  async init() {
    await mkdir(this.root, { recursive: true });
    try {
      this.watcher = watch(this.root, { recursive: true }, () => { clearTimeout(this.timer); this.timer = setTimeout(() => this.emit('changed'), 400); });
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; });
    } catch { this.watcher = null; }
    return this;
  }

  close() { this.watcher?.close(); this.watcher = null; clearTimeout(this.timer); }

  /** Every image and recording, newest first. */
  async list() {
    const days = (await readdir(this.root, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory() && DAY.test(entry.name));
    const items = [];
    for (const day of days) {
      const folder = path.join(this.root, day.name);
      for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        if (!entry.isFile() || !MEDIA.test(entry.name)) continue;
        const file = path.join(folder, entry.name), info = await stat(file).catch(() => null);
        if (!info) continue;
        items.push({ name: entry.name, path: file, url: this.viewUrl(file), folder: day.name, kind: screenshotKind(entry.name), size: info.size, modifiedAt: info.mtime.toISOString() });
      }
    }
    items.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    return { folder: this.root, items };
  }

  /** Moves the chosen files (only those under inbox/attachments) to the Recycle Bin; empty day folders are removed. */
  async remove(paths) {
    if (!Array.isArray(paths) || !paths.length || paths.length > MAX_DELETE) throw new Error(say(`Choose between 1 and ${MAX_DELETE} files.`, `1 ile ${MAX_DELETE} arasında dosya seçin.`));
    const root = await realpath(this.root), files = [];
    for (const value of paths) {
      if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error(say('Choose a screenshot file.', 'Bir ekran görüntüsü dosyası seçin.'));
      const actual = await realpath(value).catch(() => null);
      if (!actual) continue; // Already gone.
      if (!within(root, actual) || actual.toLowerCase() === root.toLowerCase() || !(await stat(actual)).isFile()) throw new Error(say('Only files in inbox/attachments can be deleted here.', 'Burada yalnızca inbox/attachments içindeki dosyalar silinebilir.'));
      files.push(actual);
    }
    if (files.length) await this.recycle(files);
    const left = (await Promise.all(files.map(file => stat(file).then(() => file, () => null)))).filter(Boolean);
    for (const folder of new Set(files.map(file => path.dirname(file)))) if (DAY.test(path.basename(folder))) await rmdir(folder).catch(() => {});
    if (left.length) throw new Error(say(`${left.length} file(s) could not be moved to the Recycle Bin.`, `${left.length} dosya Geri Dönüşüm Kutusu'na taşınamadı.`));
    return { deleted: files.length };
  }
}
