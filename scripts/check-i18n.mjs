// Türkçe sözlükleri denetler: aynı anahtara farklı çeviri verilmiş mi, koddaki
// t('...') anahtarlarından sözlükte eksik olan var mı?
// Kullanım: node scripts/check-i18n.mjs
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const dictDir = path.join(root, 'i18n', 'tr');
const seen = new Map();
for (const file of (await readdir(dictDir)).filter(name => name.endsWith('.ts') && name !== 'index.ts')) {
  const source = (await readFile(path.join(dictDir, file), 'utf8')).replace(/:\s*Record<string,\s*string>/, '');
  const dict = (await import(`data:text/javascript,${encodeURIComponent(source)}`)).default;
  for (const [key, value] of Object.entries(dict)) seen.set(key, [...(seen.get(key) || []), [file, value]]);
}
let problems = 0;
for (const [key, entries] of seen) {
  if (new Set(entries.map(([, value]) => value)).size > 1) { problems++; console.log(`ÇAKIŞMA ${JSON.stringify(key)}: ${entries.map(([file, value]) => `${file}=${JSON.stringify(value)}`).join(' | ')}`); }
}
async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'i18n') yield* walk(full); }
    else if (/\.(tsx?|ts)$/.test(entry.name)) yield full;
  }
}
for await (const file of walk(root)) {
  const source = await readFile(file, 'utf8');
  for (const match of source.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) {
    const key = match[2].replace(/\\(['"\\])/g, '$1');
    if (!seen.has(key)) { problems++; console.log(`EKSİK ${path.relative(root, file)}: ${JSON.stringify(key)}`); }
  }
}
console.log(`${seen.size} anahtar, ${problems} sorun`);
process.exitCode = problems ? 1 : 0;
