// Bir test komutunu çalıştırır, bitince testlerin .cache altında bıraktığı geçici
// klasörleri siler. Test başarısız olsa da temizler ve komutun çıkış kodunu korur.
// Bu çalıştırmada oluşanlarla birlikte bir günden eski artıklar da silinir; aynı anda
// başka bir oturumda süren testin klasörlerine dokunulmaz. desktop-runtime gibi
// sabit adlı klasörler korunur.
// Kullanım: node scripts/with-test-cleanup.mjs <komut> [argümanlar...]
import { spawnSync } from 'node:child_process';
import { readdir, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const cache = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.cache');
// mkdtemp'in 6 karakterlik eki ya da Date.now() ile adlandırılmış duman testleri.
const temporary = /-([A-Za-z0-9]{6}|\d{13})$/;
const dayAgo = Date.now() - 24 * 60 * 60 * 1000;

const started = Date.now() - 1000;
const result = spawnSync(process.argv.slice(2).join(' '), { stdio: 'inherit', shell: true });

let removed = 0;
for (const name of await readdir(cache).catch(() => [])) {
  if (!temporary.test(name)) continue;
  const target = path.join(cache, name);
  const info = await stat(target).catch(() => null);
  if (!info || (info.birthtimeMs < started && info.mtimeMs > dayAgo)) continue;
  await rm(target, { recursive: true, force: true, maxRetries: 3 }).then(() => removed++, () => {});
}
if (removed) console.log(`Test artıkları temizlendi: ${removed} klasör.`);
process.exit(result.status ?? 1);
