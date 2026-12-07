import { stat } from 'node:fs/promises';
import path from 'node:path';
import { checkFbx, checkGltf } from './asset-checks.mjs';
import { readJson, saveJson, say } from './util.mjs';

// Kontrol uyarıları (2026-10-24): each catalogue file is held against the project's mobile limits, and
// models are opened for missing textures and their size (asset-checks.mjs). The findings go on the
// file's card as a badge. The limits are the user's: kept per project in the state folder, with
// defaults for a phone game. Local and AI-free; a model's reading is kept until the file changes.

export const DEFAULT_LIMITS = { imageSide: 2048, imageKb: 1024, audioKb: 3072, modelTriangles: 20000, textureSide: 2048 };
const MODEL_MAX_BYTES = 40 * 1024 * 1024;
// Models read for the first time per catalogue: a big Unity game is measured over a few opens, not at once.
export const NEW_MODELS_PER_LOOK = 25;
const MODEL_TYPES = /\.(glb|gltf|fbx)$/i;

const clean = limits => Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([key, value]) => {
  const number = Math.round(Number(limits?.[key]));
  return [key, Number.isFinite(number) && number > 0 ? Math.min(number, 10_000_000) : value];
}));

export class AssetFindings {
  constructor({ stateDir }) {
    this.dir = path.join(stateDir, 'asset-limits');
    this.models = new Map();
  }

  file(projectId) {
    if (!/^[\w-]+$/.test(projectId)) throw Object.assign(new Error('Bad project id'), { status: 400 });
    return path.join(this.dir, `${projectId}.json`);
  }

  async limits(projectId) { return clean(await readJson(this.file(projectId), {})); }
  async setLimits(projectId, limits) { const value = clean(limits); await saveJson(this.file(projectId), value); return value; }

  /**
   * A model's reading, kept while its time and size stay the same: { check, read } where `read` says it
   * was opened now. With `open: false` only a kept reading is given (check null otherwise).
   */
  async model(full, { open = true } = {}) {
    const info = await stat(full).catch(() => null);
    if (!info || info.size > MODEL_MAX_BYTES) return { check: null, read: false };
    const key = `${info.mtimeMs}:${info.size}`;
    const kept = this.models.get(full);
    if (kept?.key === key) return { check: kept.check, read: false };
    if (!open) return { check: null, read: false };
    const check = await (/\.fbx$/i.test(full) ? checkFbx(full) : checkGltf(full)).catch(error => ({ error: error.message }));
    this.models.set(full, { key, check });
    return { check, read: true };
  }

  /** Puts `findings` (plain sentences) on the catalogue's files that cross a limit or miss a file. */
  async apply(projectId, root, items) {
    const limits = await this.limits(projectId);
    let opened = 0;
    for (const item of items) {
      const found = [];
      if (item.kind === 'image') {
        const side = Math.max(item.width || 0, item.height || 0);
        if (side > limits.imageSide) found.push(say(`${item.width}×${item.height} px, limit ${limits.imageSide} px`, `${item.width}×${item.height} px, sınır ${limits.imageSide} px`));
        if (item.size > limits.imageKb * 1024) found.push(say(`${Math.round(item.size / 1024)} KB, limit ${limits.imageKb} KB`, `${Math.round(item.size / 1024)} KB, sınır ${limits.imageKb} KB`));
      }
      if (item.kind === 'audio' && item.size > limits.audioKb * 1024) found.push(say(`${Math.round(item.size / 1024)} KB sound, limit ${limits.audioKb} KB`, `${Math.round(item.size / 1024)} KB ses, sınır ${limits.audioKb} KB`));
      if (item.kind === 'model' && MODEL_TYPES.test(item.path)) {
        const { check, read } = await this.model(path.join(root, ...item.path.split('/')), { open: opened < NEW_MODELS_PER_LOOK });
        if (read) opened++;
        if (check?.triangles > limits.modelTriangles) found.push(say(`${check.triangles} triangles, limit ${limits.modelTriangles}`, `${check.triangles} üçgen, sınır ${limits.modelTriangles}`));
        if (check?.largestTexture > limits.textureSide) found.push(say(`largest texture ${check.largestTexture} px, limit ${limits.textureSide} px`, `en büyük doku ${check.largestTexture} px, sınır ${limits.textureSide} px`));
        if (check?.missingFiles?.length) found.push(say(`missing files: ${check.missingFiles.slice(0, 4).join(', ')}`, `eksik dosyalar: ${check.missingFiles.slice(0, 4).join(', ')}`));
        if (check?.error) found.push(say(`could not be read: ${check.error}`, `okunamadı: ${check.error}`));
      }
      if (found.length) item.findings = found;
    }
    return limits;
  }
}
