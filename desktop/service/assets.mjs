import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { readJsonStrict, saveJson, say, withFileLock, within } from './util.mjs';
import { budgetFindings, checkFile } from './asset-checks.mjs';

// Each included project keeps an asset register beside its card (varliklar.json): for every asset,
// the versions of each stage from the approved concept to proof in the game, with stable ids,
// paths and hashes. The register never moves, overwrites or deletes the files it points at.
// Approval belongs to one version and its hash: a new version, or a changed file, is not approved.

export const ASSET_STAGES = ['concept', 'source', 'export', 'prefab', 'evidence'];
const KINDS = ['character', 'prop', 'environment', 'vfx', 'ui', 'other'];
const fail = (english, turkish, status = 400) => Object.assign(new Error(say(english, turkish)), { status });
const clean = (value, limit) => typeof value === 'string' ? value.replace(/\r/g, '').trim().slice(0, limit) : '';
const slugify = text => text.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'varlik';

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function budget(value = {}) {
  const out = {};
  for (const key of ['triangles', 'materials', 'textureSize', 'heightMin', 'heightMax']) { const number = Number(value[key]); if (Number.isFinite(number) && number > 0) out[key] = number; }
  if (value.rig === true) out.rig = true;
  return out;
}

export class Assets {
  constructor({ repo, projects }) { Object.assign(this, { repo, projects }); }

  async place(projectId) {
    const entity = await this.projects.card(projectId);
    return { entity, root: entity.project.path, file: path.join(this.repo, 'workspace', entity.folder, 'varliklar.json') };
  }
  async load(file) { return readFile(file, 'utf8').then(JSON.parse).catch(() => ({ assets: [] })); }

  /** The register for a change: the whole file (asset pages keep their list in it too), read strictly so an
   *  unreadable file is never replaced by an empty register. */
  async loadForChange(file) {
    const value = await readJsonStrict(file, null);
    const register = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    if (!Array.isArray(register.assets)) register.assets = [];
    return register;
  }

  /** One write at a time per file, in the queue the asset pages (asset-pages.mjs) share; `change(register, place)` edits it in place. */
  async change(projectId, change) {
    const place = await this.place(projectId);
    return withFileLock(place.file, async () => {
      const register = await this.loadForChange(place.file);
      const result = await change(register, place);
      await mkdir(path.dirname(place.file), { recursive: true });
      await saveJson(place.file, register);
      return result;
    });
  }

  /** Paths are kept relative to the project when inside it; files must be in the project or the Workshop. */
  async resolve(root, value) {
    const input = clean(value, 1000);
    if (!input) throw fail('Give the file path.', 'Dosya yolunu verin.');
    const full = path.resolve(root, input);
    if (!within(path.resolve(root), full) && !within(path.resolve(this.repo), full)) throw fail('Choose a file inside the project or the Workshop.', 'Proje ya da Stüdyo içinde bir dosya seçin.');
    const info = await stat(full).catch(() => null);
    if (!info?.isFile()) throw fail(`File not found: ${input}`, `Dosya bulunamadı: ${input}`, 404);
    return { full, stored: within(path.resolve(root), full) ? path.relative(root, full).replaceAll('\\', '/') : full, info };
  }

  async create(projectId, value = {}) {
    const name = clean(value.name, 120);
    if (!name) throw fail('Give the asset a name.', 'Varlığa bir ad verin.');
    return this.change(projectId, register => {
      const base = slugify(name);
      let id = base; for (let index = 2; register.assets.some(item => item.id === id); index++) id = `${base}-${index}`;
      const asset = { id, name, kind: KINDS.includes(value.kind) ? value.kind : 'other', budget: budget(value.budget), versions: [], approved: {}, inGame: null, created: new Date().toISOString() };
      register.assets.push(asset);
      return asset;
    });
  }

  edit(projectId, assetId, value = {}) {
    return this.change(projectId, register => {
      const asset = this.find(register, assetId);
      const name = clean(value.name, 120);
      if (value.name !== undefined && !name) throw fail('Give the asset a name.', 'Varlığa bir ad verin.');
      if (name) asset.name = name;
      if (KINDS.includes(value.kind)) asset.kind = value.kind;
      if (value.budget !== undefined) asset.budget = budget(value.budget);
      return asset;
    });
  }

  find(register, assetId) {
    const asset = register.assets.find(item => item.id === assetId);
    if (!asset) throw fail('Asset was not found.', 'Varlık bulunamadı.', 404);
    return asset;
  }

  /** Records a new version of a stage; `from` links it to the version of an earlier stage it came from. */
  addVersion(projectId, assetId, value = {}) {
    if (!ASSET_STAGES.includes(value.stage)) throw fail('Unknown stage.', 'Bilinmeyen aşama.');
    return this.change(projectId, async (register, { root }) => {
      const asset = this.find(register, assetId);
      const { full, stored, info } = await this.resolve(root, value.path);
      const from = clean(value.from, 40);
      if (from) {
        const parent = asset.versions.find(item => item.id === from);
        if (!parent || ASSET_STAGES.indexOf(parent.stage) >= ASSET_STAGES.indexOf(value.stage)) throw fail('Link to a version of an earlier stage.', 'Önceki bir aşamanın sürümüne bağlayın.');
      }
      const number = asset.versions.filter(item => item.stage === value.stage).length + 1;
      const version = { id: `${value.stage}-${number}`, stage: value.stage, number, path: stored, sha256: await sha256(full), size: info.size, modified: info.mtime.toISOString(), at: new Date().toISOString(), from: from || null, note: clean(value.note, 400), build: clean(value.build, 40) || null,
        // Where it came from (2026-10-24): the tool or AI that made it, its paid job's id and the prompt.
        tool: clean(value.tool, 60) || null, job: clean(value.job, 120) || null, prompt: clean(value.prompt, 2000) || null };
      version.check = await checkFile(full, root);
      asset.versions.push(version);
      return version;
    });
  }

  /** The user's approval of one version, tied to its hash; withdrawing clears only that stage. */
  approve(projectId, assetId, { stage, version, approved = true } = {}) {
    return this.change(projectId, async (register, { root }) => {
      const asset = this.find(register, assetId);
      if (!approved) { delete asset.approved[stage]; return asset; }
      const target = asset.versions.find(item => item.id === version && item.stage === stage);
      if (!target) throw fail('Version was not found.', 'Sürüm bulunamadı.', 404);
      const current = await this.resolve(root, target.path).catch(() => null);
      if (!current || await sha256(current.full) !== target.sha256) throw fail('The file changed or is missing since this version was recorded; record a new version first.', 'Dosya bu sürüm kaydedildikten sonra değişmiş ya da kaybolmuş; önce yeni bir sürüm kaydedin.');
      asset.approved[stage] = { version: target.id, sha256: target.sha256, at: new Date().toISOString() };
      return asset;
    });
  }

  /** Marks the export or prefab version the game uses now (or none). */
  inGame(projectId, assetId, version) {
    return this.change(projectId, register => {
      const asset = this.find(register, assetId);
      if (!version) { asset.inGame = null; return asset; }
      const target = asset.versions.find(item => item.id === version && ['export', 'prefab'].includes(item.stage));
      if (!target) throw fail('Choose an export or prefab version.', 'Bir dışa aktarım ya da prefab sürümü seçin.');
      asset.inGame = { version: target.id, sha256: target.sha256, at: new Date().toISOString() };
      return asset;
    });
  }

  /** Re-runs a version's check after its file changed (or on request). */
  recheck(projectId, assetId, version) {
    return this.change(projectId, async (register, { root }) => {
      const target = this.find(register, assetId).versions.find(item => item.id === version);
      if (!target) throw fail('Version was not found.', 'Sürüm bulunamadı.', 404);
      const current = await this.resolve(root, target.path);
      target.check = await checkFile(current.full, root);
      target.checkedHash = await sha256(current.full);
      return target;
    });
  }

  /**
   * The register with live file state: missing files, files changed since they were recorded,
   * broken links, approvals that no longer match, and budget findings. Hashes are recomputed only
   * when a file's size or date changed.
   */
  async list(projectId) {
    const { root, file } = await this.place(projectId);
    const register = await this.load(file);
    for (const asset of register.assets) {
      for (const version of asset.versions) {
        const full = path.resolve(root, version.path);
        const info = await stat(full).catch(() => null);
        version.state = !info ? 'missing' : info.size === version.size && info.mtime.toISOString() === version.modified ? 'ok' : await sha256(full) === version.sha256 ? 'ok' : 'changed';
        version.findings = version.check ? budgetFindings(version.check, asset.budget) : [];
        if (version.from && !asset.versions.some(item => item.id === version.from)) version.findings.push(say('linked version no longer recorded', 'bağlı sürüm artık kayıtlı değil'));
      }
      const byId = id => asset.versions.find(item => item.id === id);
      asset.status = {};
      for (const stage of ASSET_STAGES) {
        const versions = asset.versions.filter(item => item.stage === stage);
        const approved = asset.approved[stage] && byId(asset.approved[stage].version);
        asset.status[stage] = {
          latest: versions.at(-1)?.id || null,
          approved: approved ? approved.id : null,
          // Approval holds only while the file is the one that was approved.
          approvalValid: !!approved && approved.state === 'ok' && approved.sha256 === asset.approved[stage].sha256,
          newerThanApproved: !!approved && versions.at(-1)?.id !== approved.id,
        };
      }
      const used = asset.inGame && byId(asset.inGame.version);
      asset.inGameState = !asset.inGame ? null : !used ? 'unknown' : used.state === 'missing' ? 'missing' : used.state === 'changed' || used.sha256 !== asset.inGame.sha256 ? 'changed' : 'ok';
      // An export or prefab without an editable source upstream is worth knowing about.
      asset.noSource = asset.versions.some(item => ['export', 'prefab'].includes(item.stage)) && !asset.versions.some(item => item.stage === 'source' && item.state !== 'missing');
    }
    return { file, root, assets: register.assets };
  }
}
