import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { slug } from './asset-pages.mjs';
import { imageType } from './plans.mjs';
import { readJson, saveJson, say, within } from './util.mjs';

// The project's own screen (ProjectHome.tsx, ProjectAssets.tsx): its introduction lives in proje.json in
// the project card's folder, and the asset records of a page are read from the page's veri.js, so the
// Workshop draws them itself and no page needs hand-written HTML. A page without records keeps opening as
// its own HTML. What is added from the screen waits in yeni-varliklar.json beside veri.js until an agent
// has measured it and moved it there (a veri.js is written by hand or by agents and may hold comments).

export const SHOWCASE_FILE = 'proje.json';
export const ADDED_FILE = 'yeni-varliklar.json';
export const MAX_UPLOAD = 512 * 1024 * 1024;
const MAX_RECORDS = 4 * 1024 * 1024;
const IMAGE_EXT = /^(?:png|jpe?g|webp|gif)$/;
const MODEL_EXT = /^(?:glb|gltf|fbx|obj|blend)$/;

const fail = (en, tr, status = 400) => { throw Object.assign(new Error(say(en, tr)), { status }); };
const line = (value, max) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const list = value => Array.isArray(value) ? value : [];
const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14);

/** The assets a page's veri.js holds. The file is data only: it runs in an empty context with a short limit. */
export function parseRecords(source) {
  if (!source || source.length > MAX_RECORDS) return null;
  try {
    const context = { window: {} };
    runInNewContext(source, context, { timeout: 500 });
    const page = Object.values(context.window).find(value => Array.isArray(value?.varliklar));
    return page ? JSON.parse(JSON.stringify({ color: page.renk || null, assets: page.varliklar, ...(Array.isArray(page.bina) ? { buildings: page.bina } : {}) })) : null;
  } catch { return null; }
}

/** Only what the screen draws, in the shape it expects, whatever an older record has or lacks. */
function record(value) {
  if (!value || typeof value.id !== 'string') return null;
  return {
    id: value.id, name: line(value.ad, 120) || value.id, emoji: line(value.emoji, 12), type: line(value.tur, 120),
    status: line(value.durum, 20) || 'taslak', unity: line(value.unity, 20) || 'yok', plan: line(value.plan, 200) || null,
    cover: line(value.kapak, 400) || null, ...(['konsept', 'model'].includes(value.kapakTuru) ? { coverMode: value.kapakTuru } : {}), model: line(value.model, 400) || null, summary: typeof value.ozet === 'string' ? value.ozet.slice(0, 2000) : '',
    stats: list(value.kisa).filter(Array.isArray).slice(0, 4).map(item => [String(item[0] ?? ''), String(item[1] ?? '')]),
    budget: list(value.butce).filter(item => item?.sinir).map(item => ({ name: line(item.ad, 80), triangles: Number(item.ucgen) || 0, limit: Number(item.sinir) || 0 })),
    pictures: list(value.gorseller).filter(item => typeof item?.src === 'string').map(item => ({ kind: line(item.tur, 20), src: item.src, name: line(item.ad, 200) })),
    colors: list(value.renkler).filter(item => typeof item?.hex === 'string').slice(0, 16).map(item => ({ hex: item.hex, name: line(item.ad, 60), where: line(item.nerede, 120) })),
    parts: list(value.parcalar).slice(0, 24).map(item => ({ name: line(item?.ad, 100), triangles: item?.ucgen ?? null, count: Number(item?.adet) || 1 })),
    notes: list(value.notlar).filter(Array.isArray).slice(0, 12).map(item => [line(item[0], 20), String(item[1] ?? '').slice(0, 600)]),
    files: list(value.dosyalar).filter(Array.isArray).slice(0, 12).map(item => [line(item[0], 80), String(item[1] ?? '').slice(0, 600)]),
    measured: line(value.olcum, 80) || null,
  };
}

// Only a page with the explicit building directory uses the nested gallery.
function buildingDirectory(items, assets) {
  const assetIds = new Set(assets.map(asset => asset.id));
  const roles = new Set(['asil', 'secenek', 'arsiv', 'konsept', 'referans']);
  const kinds = new Set(['oyun', 'yakin', 'aci', 'karsilastirma', 'konsept', 'referans']);
  const ids = values => list(values).filter(item => typeof item?.id === 'string' && item.id);
  const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  const image = value => typeof value === 'string' && !/[\\:?#]/.test(value)
    && !value.split('/').some(part => !part || part === '.' || part === '..') && /\.(png|jpe?g|webp|gif)$/i.test(value);
  function versions(values) {
    return ids(values).filter(v => assetIds.has(v.kayit) && roles.has(v.rol)).map(v => {
      const views = ids(v.gorunum).filter(g => image(g.src) && kinds.has(g.tur) && !/blender/i.test(g.src + ' ' + (g.ad || ''))).map(g => ({
        id: g.id, name: line(g.ad, 250) || g.id, src: g.src, kind: g.tur, date: date(g.tarih),
      }));
      return { id: v.id, name: line(v.ad, 120) || v.id, assetId: v.kayit, role: v.rol,
        ...(v.kapakOdak === 'right' ? { coverFocus: 'right' } : {}),
        ...(Number.isSafeInteger(v.ucgen) && v.ucgen >= 0 ? { triangles: v.ucgen } : {}),
        ...(typeof v.binaSurumId === 'string' ? { buildingVersionId: v.binaSurumId } : {}),
        active: typeof v.etkin === 'boolean' ? v.etkin : null, date: date(v.tarih),
        cover: views.find(view => view.src === v.kapak)?.src || views[0]?.src || null, views };
    });
  }
  return ids(items).map(b => {
    const revisions = versions(b.surum);
    const main = revisions.find(v => v.id === b.asilSurumId && v.role === 'asil');
    const cover = main?.cover || revisions.find(v => v.cover === b.kapak)?.cover || revisions.find(v => v.cover)?.cover || null;
    return { id: b.id, name: line(b.ad, 120) || b.id, mainVersionId: main?.id || null,
      cover, ...(main?.coverFocus ? { coverFocus: main.coverFocus } : {}), status: line(b.durum, 80), versions: revisions,
      parts: ids(b.parca).map(p => ({ id: p.id, name: line(p.ad, 120) || p.id, versions: versions(p.surum) })) };
  });
}

export class ProjectShowcase {
  constructor({ pages }) { this.pages = pages; }

  async read(projectId) {
    const { folder } = await this.pages.place(projectId);
    const saved = await readJson(path.join(folder, SHOWCASE_FILE), null);
    return {
      tagline: line(saved?.tagline, 240), about: typeof saved?.about === 'string' ? saved.about.slice(0, 6000) : '', cover: line(saved?.cover, 400) || null,
      coverFit: saved?.coverFit === 'contain' ? 'contain' : 'cover', facts: list(saved?.facts).map(item => line(item, 48)).filter(Boolean).slice(0, 8),
      shelf: list(saved?.shelf).filter(item => typeof item?.page === 'string' && typeof item?.asset === 'string').slice(0, 6),
      concepts: line(saved?.concepts, 80) || null,
    };
  }

  async save(projectId, data = {}) {
    const { folder } = await this.pages.place(projectId);
    const current = await this.read(projectId);
    const next = {
      ...current,
      tagline: data.tagline === undefined ? current.tagline : line(data.tagline, 240),
      about: data.about === undefined ? current.about : String(data.about ?? '').slice(0, 6000),
      facts: data.facts === undefined ? current.facts : list(data.facts).map(item => line(item, 48)).filter(Boolean).slice(0, 8),
    };
    if (data.cover !== undefined) next.cover = data.cover ? await this.pages.imageIn(folder, data.cover) : null;
    await saveJson(path.join(folder, SHOWCASE_FILE), next);
    return next;
  }

  /** A new cover picture: stored beside proje.json by what its bytes say it is. */
  async putCover(projectId, data) {
    const { folder } = await this.pages.place(projectId);
    const type = imageType(data);
    if (!type || type === 'svg') fail('The cover must be a png, jpg, webp or gif picture.', 'Kapak png, jpg, webp ya da gif olmalı.');
    const name = `gorsel/kapak-${stamp()}.${type}`;
    await mkdir(path.join(folder, 'gorsel'), { recursive: true });
    await writeFile(path.join(folder, ...name.split('/')), data);
    const current = await this.read(projectId);
    const next = { ...current, cover: name, coverFit: 'cover' };
    await saveJson(path.join(folder, SHOWCASE_FILE), next);
    return next;
  }

  /** Every asset page with its records; a page with none is `native: false` and opens as its own HTML. */
  async records(projectId) {
    const { base, folder, pages } = await this.pages.list(projectId);
    const result = [];
    for (const page of pages) {
      const dir = page.page.includes('/') ? page.page.slice(0, page.page.lastIndexOf('/')) : '';
      const parsed = dir ? parseRecords(await readFile(path.join(folder, ...dir.split('/'), 'veri.js'), 'utf8').catch(() => null)) : null;
      const added = dir ? await readJson(path.join(folder, ...dir.split('/'), ADDED_FILE), null) : null;
      const own = list(parsed?.assets).map(record).filter(Boolean);
      const known = new Set(own.map(item => item.id));
      const extra = list(added?.assets).map(record).filter(item => item && !known.has(item.id));
      const assets = [...extra, ...own];
      for (const asset of assets) asset.updated = asset.cover ? await stat(path.join(folder, ...dir.split('/'), ...asset.cover.split('/'))).then(info => info.mtime.toISOString(), () => null) : null;
      result.push({ id: page.id, title: page.title, description: page.description, icon: page.icon, category: page.category, page: page.page, dir, cover: page.cover, missing: page.missing, native: !!parsed || !!added, color: parsed?.color || null, assets,
        ...(parsed?.buildings ? { buildings: buildingDirectory(parsed.buildings, assets) } : {}) });
    }
    return { base, folder, pages: result };
  }

  /** Copies a file into a page's folder and lists it as a new record; `type` makes a new page first. */
  async addAsset(projectId, { page: pageId, type, name, fileName, measuring }, data) {
    const { folder } = await this.pages.place(projectId);
    const ext = path.extname(String(fileName || '')).slice(1).toLowerCase();
    const isImage = IMAGE_EXT.test(ext), isModel = MODEL_EXT.test(ext);
    if (!isImage && !isModel) fail('Add a picture (png, jpg, webp, gif) or a model (glb, gltf, fbx, obj, blend).', 'Bir görsel (png, jpg, webp, gif) ya da model (glb, gltf, fbx, obj, blend) ekleyin.');
    if (isImage && !imageType(data)) fail('This file is not a picture.', 'Bu dosya bir görsel değil.');
    const title = line(name, 120) || path.basename(String(fileName), path.extname(String(fileName)));
    let id = pageId;
    if (type) id = (await this.pages.save(projectId, { title: line(type, 80), create: true })).saved;
    const page = (await this.pages.current(projectId)).pages.find(item => item.id === id);
    if (!page) fail('Unknown asset page.', 'Bilinmeyen varlık sayfası.', 404);
    if (!page.page.includes('/')) fail('This page has no folder of its own.', 'Bu sayfanın kendi klasörü yok.');
    const dir = path.join(folder, ...page.page.split('/').slice(0, -1));
    if (!within(folder, dir)) fail('This page is outside the project folder.', 'Bu sayfa proje klasörünün dışında.');
    const sub = isImage ? 'gorseller' : 'modeller', stem = slug(title) || 'varlik', file = `${sub}/${stem}-${stamp()}.${ext}`;
    await mkdir(path.join(dir, sub), { recursive: true });
    await writeFile(path.join(dir, ...file.split('/')), data);
    const saved = await readJson(path.join(dir, ADDED_FILE), null);
    const parsed = parseRecords(await readFile(path.join(dir, 'veri.js'), 'utf8').catch(() => null));
    const taken = new Set([...list(parsed?.assets), ...list(saved?.assets)].map(item => item?.id));
    let asset = stem, n = 2;
    while (taken.has(asset)) asset = `${stem}-${n++}`;
    const entry = { id: asset, ad: title, tur: `${page.title} · yeni`, durum: measuring ? 'olculuyor' : 'taslak', unity: 'yok', ...(isImage ? { kapak: file, gorseller: [{ tur: 'konsept', src: file, ad: title }] } : { model: file }), ozet: '', eklendi: new Date().toISOString() };
    await saveJson(path.join(dir, ADDED_FILE), { note: say('Assets added on the project screen, waiting to be measured and moved into veri.js.', 'Proje ekranından eklenen varlıklar; ölçülüp veri.js dosyasına taşınmayı bekliyor.'), assets: [entry, ...list(saved?.assets)] });
    return { page: id, asset, file: `${page.page.split('/').slice(0, -1).join('/')}/${file}`, folder: dir };
  }
}
