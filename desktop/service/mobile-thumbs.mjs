import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Small copies of pictures for Phone access (2026-11-30): a chat's renders are often 1–2 MB PNGs, and over a Tailscale
 * relay one took 2–4 s on the phone. A copy at most `width` pixels wide (JPEG, or PNG when the picture is transparent)
 * is made once with Windows' own System.Drawing and kept in the service state, keyed by the file's path, size and
 * time, so a changed picture gets a new copy. WebP, AVIF and GIF, and pictures already small, go as they are.
 */

export const THUMB_WIDTHS = [480, 960, 1600];
const RESIZABLE = new Set(['.png', '.jpg', '.jpeg', '.bmp']);
const SMALL = 160 * 1024;
const SCRIPT = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$source = [System.Drawing.Image]::FromFile($env:THUMB_SOURCE)
try {
  $width = [int]$env:THUMB_WIDTH
  if ($source.Width -le $width) { exit 3 }
  $height = [int][Math]::Round($source.Height * $width / $source.Width)
  $alpha = [System.Drawing.Image]::IsAlphaPixelFormat($source.PixelFormat)
  $bitmap = New-Object System.Drawing.Bitmap $width, $height
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.DrawImage($source, 0, 0, $width, $height)
  $graphics.Dispose()
  if ($alpha) { $bitmap.Save($env:THUMB_TARGET, [System.Drawing.Imaging.ImageFormat]::Png); 'png' }
  else {
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
    $parameters = New-Object System.Drawing.Imaging.EncoderParameters 1
    $parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 80L
    $bitmap.Save($env:THUMB_TARGET, $codec, $parameters); 'jpeg'
  }
  $bitmap.Dispose()
} finally { $source.Dispose() }`;

/** The nearest allowed width at or above the one asked for (so the cache holds few sizes). */
export const thumbWidth = value => { const asked = Number(value) || 0; return asked > 0 ? THUMB_WIDTHS.find(width => width >= asked) || THUMB_WIDTHS.at(-1) : 0; };

export class Thumbs {
  /** `make(source, target, width)` → 'jpeg' | 'png' | null (null: keep the original); PowerShell by default. */
  constructor({ dir, make = powershellThumb, parallel = 2 }) {
    Object.assign(this, { dir, make, parallel, running: 0, waiting: [], pending: new Map() });
  }
  /** A small copy of `file` for `width`, or null to send the original: { file, type, etag }. */
  async get(file, width) {
    const extension = path.extname(file).toLowerCase();
    const info = await stat(file);
    if (!width || !RESIZABLE.has(extension) || info.size <= SMALL) return null;
    const key = createHash('sha1').update(`${file}|${info.size}|${info.mtimeMs}|${width}`).digest('hex');
    for (const [kind, type] of [['jpg', 'image/jpeg'], ['png', 'image/png']]) {
      const ready = path.join(this.dir, `${key}.${kind}`);
      if (await stat(ready).then(() => true, () => false)) return { file: ready, type, etag: `"${key}"` };
    }
    if (await stat(path.join(this.dir, `${key}.keep`)).then(() => true, () => false)) return null;
    if (!this.pending.has(key)) this.pending.set(key, this.queue(() => this.build(file, key, width)).finally(() => this.pending.delete(key)));
    return this.pending.get(key);
  }
  async build(file, key, width) {
    await mkdir(this.dir, { recursive: true });
    const temp = path.join(this.dir, `${key}.${process.pid}.tmp`);
    try {
      const made = await this.make(file, temp, width).catch(() => null);
      // Too small or unreadable: remembered, so the original is sent at once next time.
      if (!made) { await writeFile(path.join(this.dir, `${key}.keep`), ''); return null; }
      const kind = made === 'png' ? 'png' : 'jpg', ready = path.join(this.dir, `${key}.${kind}`);
      await rename(temp, ready);
      return { file: ready, type: kind === 'png' ? 'image/png' : 'image/jpeg', etag: `"${key}"` };
    } finally { await rm(temp, { force: true }); }
  }
  /** At most `parallel` copies are made at once; a long list of pictures waits its turn. */
  queue(task) {
    return new Promise((resolve, reject) => {
      const run = () => { this.running++; task().then(resolve, reject).finally(() => { this.running--; this.waiting.shift()?.(); }); };
      if (this.running < this.parallel) run(); else this.waiting.push(run);
    });
  }
}

function powershellThumb(source, target, width) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], { windowsHide: true, timeout: 30000, env: { ...process.env, THUMB_SOURCE: source, THUMB_TARGET: target, THUMB_WIDTH: String(width) } }, (error, stdout) => {
      const kind = String(stdout || '').trim();
      resolve(!error && (kind === 'png' || kind === 'jpeg') ? kind : null);
    });
  });
}
