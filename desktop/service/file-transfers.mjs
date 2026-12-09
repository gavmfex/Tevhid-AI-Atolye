import { open, realpath, stat, lstat, unlink, link, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { say, within } from './util.mjs';

export const MAX_FILE_BYTES = 1024 * 1024 * 1024;
const invalid = message => Object.assign(new Error(message), { status: 400 });

export async function importFile(source, folder, name, maxBytes = MAX_FILE_BYTES) {
  if (typeof folder !== 'string' || !folder) throw invalid(say('Choose a destination folder.', "Hedef klasörü seçin."));
  if (typeof name !== 'string' || !name || name.length > 240 || /[<>:"/\\|?*\x00-\x1f]/.test(name)
    || /[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw invalid(say('This file name cannot be used on Windows.', "Bu dosya adı Windows'ta kullanılamaz."));
  }
  const destination = await realpath(path.resolve(folder));
  if (!(await stat(destination)).isDirectory()) throw invalid(say('Choose a folder to copy files into.', "Dosyaların kopyalanacağı klasörü seçin."));
  const extension = path.extname(name), stem = name.slice(0, name.length - extension.length);
  let handle, target;
  for (let copy = 1; copy <= 9999; copy++) {
    target = path.join(destination, copy === 1 ? name : `${stem} (${copy})${extension}`);
    try { handle = await open(target, 'wx'); break; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  if (!handle) throw invalid(say('Too many copies with this name. Rename the file and try again.', "Bu adla çok fazla kopya var. Dosyayı yeniden adlandırıp tekrar deneyin."));
  let size = 0;
  try {
    // Stream directly to the new file; large assets never accumulate in memory.
    for await (const chunk of source) {
      size += chunk.length;
      if (size > maxBytes) throw Object.assign(new Error(say('Choose files of 1 GB or less.', "1 GB veya daha küçük dosyalar seçin.")), { status: 413 });
      await handle.writeFile(chunk);
    }
    await handle.close();
    return { path: target, name: path.basename(target), size, renamed: path.basename(target) !== name };
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(target).catch(() => {});
    throw error;
  }
}

export async function dragFiles(paths) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 100 || paths.some(file => typeof file !== 'string' || !file)) {
    throw invalid(say('Choose between 1 and 100 files or folders to drag.', "Sürüklemek için 1 ile 100 arasında dosya veya klasör seçin."));
  }
  return Promise.all(paths.map(async file => {
    const actual = await realpath(path.resolve(file));
    const info = await stat(actual);
    if (!info.isFile() && !info.isDirectory()) throw invalid(say('Drag a regular file or folder from the tree.', "Ağaçtan normal bir dosya veya klasör sürükleyin."));
    return actual;
  }));
}

export async function entryPath(value) {
  if (typeof value !== 'string' || !value.trim()) throw invalid(say('Choose a file or folder.', "Bir dosya veya klasör seçin."));
  const absolute = path.resolve(value);
  if (path.dirname(absolute) === absolute) throw invalid(say('A drive root cannot be changed here.', "Bir sürücünün kökü burada değiştirilemez."));
  // Resolve the parent, never the last link: recycling a junction must not delete its target.
  const actual = path.join(await realpath(path.dirname(absolute)), path.basename(absolute));
  await lstat(actual);
  return actual;
}

export async function recyclePath(value, repo) {
  const actual = await entryPath(value);
  if (within(actual, repo)) throw invalid(say('The workshop repository and its parent folders cannot be deleted here.', "Atölye deposu ve üst klasörleri burada silinemez."));
  return actual;
}

export async function moveFile(value, folder) {
  const source = await entryPath(value);
  if (typeof folder !== 'string' || !folder) throw invalid(say('Choose a destination folder.', "Hedef klasörü seçin."));
  const destination = await realpath(path.resolve(folder));
  if (!(await stat(destination)).isDirectory()) throw invalid(say('Choose a destination folder.', "Hedef klasörü seçin."));
  const target = path.join(destination, path.basename(source));
  if (source.toLowerCase() === target.toLowerCase()) return { path: source, moved: false };
  const before = await lstat(source);
  if (!before.isFile() || before.isSymbolicLink()) throw invalid(say('Move individual files here. Use Explorer for folder or link moves.', "Burada tek tek dosya taşıyın. Klasör veya bağlantı taşımak için Explorer kullanın."));
  try {
    // A same-volume hard link is an exclusive, constant-time move reservation.
    // Neither this path nor the cross-volume fallback can overwrite another file.
    try { await link(source, target); }
    catch (error) {
      if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EACCES'].includes(error.code)) throw error;
      await copyFile(source, target, constants.COPYFILE_EXCL);
    }
  } catch (error) {
    if (error.code === 'EEXIST') throw Object.assign(new Error(say('A file with this name already exists in that folder. Nothing was moved.', "O klasörde bu adda bir dosya zaten var. Hiçbir şey taşınmadı.")), { status: 409 });
    throw error;
  }
  try {
    const current = await lstat(source);
    if (current.ino !== before.ino || current.size !== before.size || current.mtimeMs !== before.mtimeMs) throw invalid(say('The source changed during the move. Try again after it finishes saving.', "Kaynak dosya taşıma sırasında değişti. Kaydetme bittikten sonra tekrar deneyin."));
    await unlink(source);
  } catch (error) { await unlink(target).catch(() => {}); throw error; }
  return { path: target, moved: true };
}
