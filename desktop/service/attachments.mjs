import path from 'node:path';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { say, within } from './util.mjs';

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export function imageExtension(data) {
  if (data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return '.png';
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return '.jpg';
  if (/^GIF8[79]a/.test(data.subarray(0, 6).toString())) return '.gif';
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return '.webp';
  if (data.subarray(0, 2).toString() === 'BM') return '.bmp';
  throw new Error(say('Attach a PNG, JPEG, WebP, GIF or BMP image.', "PNG, JPEG, WebP, GIF veya BMP görseli ekleyin."));
}
export class Attachments {
  constructor(repo) { this.repo = repo; }
  async save(data, name = 'Screenshot') {
    if (!data.length || data.length > MAX_IMAGE_BYTES) throw new Error(say('Choose an image smaller than 25 MB.', "25 MB'tan küçük bir görsel seçin."));
    const extension = imageExtension(data);
    const date = new Date().toISOString();
    const actual = await this.folder(date);
    const basename = path.basename(String(name), path.extname(String(name))).replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 65) || 'Screenshot';
    const file = path.join(actual, `${basename}-${date.slice(11, 19).replaceAll(':', '')}-${randomUUID().slice(0, 8)}${extension}`);
    await writeFile(file, data, { flag: 'wx' });
    return { path: file, name: path.basename(file), size: data.length };
  }
  // Today's attachments folder, created on demand and kept inside the repository.
  async folder(date = new Date().toISOString()) {
    const folder = path.join(this.repo, 'inbox', 'attachments', date.slice(0, 10));
    await mkdir(folder, { recursive: true });
    const actual = await realpath(folder);
    if (!within(await realpath(this.repo), actual)) throw new Error(say('The attachments folder must stay inside the repository.', "Ekler klasörü depo içinde kalmalıdır."));
    return actual;
  }
  async copyImage(file) {
    const actual = await realpath(path.resolve(file));
    const info = await stat(actual);
    if (!info.isFile() || info.size > MAX_IMAGE_BYTES) throw new Error(say('Choose an image file smaller than 25 MB.', "25 MB'tan küçük bir görsel dosyası seçin."));
    return this.save(await readFile(actual), path.basename(actual));
  }
  async paths(files) {
    if (!Array.isArray(files) || !files.length || files.length > 100) throw new Error(say('Choose between 1 and 100 files or folders.', "1 ile 100 arasında dosya veya klasör seçin."));
    const result = [];
    for (const file of files) {
      if (typeof file !== 'string' || !path.isAbsolute(file) || /[\x00-\x1f\x7f]/.test(file)) throw new Error(say('Choose an existing file or folder with an absolute path.', "Tam yolu belli, var olan bir dosya veya klasör seçin."));
      // Keep the dropped spelling, including a folder junction or symlink alias.
      // Only inspect metadata; references never read, copy or expand a folder.
      const absolute = path.resolve(file);
      const info = await stat(absolute);
      if (!info.isFile() && !info.isDirectory()) throw new Error(say('Choose a regular file or folder.', "Normal bir dosya veya klasör seçin."));
      result.push(absolute);
    }
    return result;
  }
}
export function attachmentText(paths, agent) {
  // In a shell, literal single quotes prevent an attachment path from expanding.
  return paths.map(file => agent === 'shell' ? "'" + file.replaceAll("'", "''") + "'" : '"' + file.replaceAll('"', '') + '"').join(' ') + ' ';
}
