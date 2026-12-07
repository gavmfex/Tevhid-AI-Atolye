// Prepare the owner's building data separately from installing the Workshop.
// Usage: node scripts/prepare-building-gallery.mjs <binalar/veri.js> <output-dir>
// The input is never modified. Installation can copy the output after backing up veri.js.
import { readFile, mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { conceptCover, pictureGroup } from '../src/desktop/assetPictures.ts';

export function prepareBuildings(source) {
  const context = { window: {} };
  runInNewContext(source, context, { timeout: 500 });
  const [key, page] = Object.entries(context.window).find(([, value]) => Array.isArray(value?.varliklar)) || [];
  if (!page) throw new Error('Bina kayıtları okunamadı.');
  if (Array.isArray(page.bina)) return { source, missing: [], assets: page.varliklar };
  const missing = [];
  for (const asset of page.varliklar) {
    for (const picture of asset.gorseller || []) {
      // These signed-off level drawings predate explicit concept kinds.
      if (/^(bufe|manav)-seviye\d/.test(path.basename(picture.src))) picture.tur = 'konsept';
      else picture.tur = pictureGroup({ kind: picture.tur === 'oyun' ? '' : picture.tur || '', src: picture.src, name: picture.ad || '' });
    }
  }
  const covers = page.varliklar.map(asset => ({ pictures: (asset.gorseller || []).map(g => ({ kind: g.tur, src: g.src, name: g.ad || '' })), cover: asset.kapak, coverMode: asset.kapakTuru }));
  page.varliklar.forEach((asset, index) => {
    if (!covers[index].pictures.some(g => g.kind === 'konsept')) missing.push(asset.id);
    asset.kapak = conceptCover(covers[index], covers);
  });
  return { source: `window.${key} = ${JSON.stringify(page, null, 2)};\n`, missing, assets: page.varliklar };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output || path.basename(path.dirname(input)) !== 'binalar') throw new Error('binalar/veri.js ve ayrı bir çıktı klasörü belirtin.');
  const target = path.resolve(output);
  if (target === path.dirname(path.resolve(input))) throw new Error('Kaynak yerine ayrı çıktı klasörü kullanın.');
  const original = await readFile(input, 'utf8');
  const prepared = prepareBuildings(original);
  for (const asset of prepared.assets) {
    for (const picture of asset.gorseller || []) await access(path.resolve(path.dirname(input), picture.src));
  }
  await mkdir(target, { recursive: true });
  await writeFile(path.join(target, 'veri.js.bak-20261114-kart'), original, { flag: 'wx' });
  await writeFile(path.join(target, 'veri.js'), prepared.source);
  console.log(JSON.stringify({ total: prepared.assets.length, missing: prepared.missing, output: target }));
}
