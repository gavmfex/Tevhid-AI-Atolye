import { spawn } from 'node:child_process';
import { access, stat } from 'node:fs/promises';
import path from 'node:path';
import { findBlender } from './readiness.mjs';

// Only source and text files belong in a code editor. Creative files and documents
// open in their own application; folders open in Explorer.
const textExtensions = new Set(['.txt', '.md', '.mdx', '.json', '.jsonc', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.css', '.scss', '.sass', '.less', '.html', '.htm', '.py', '.rs', '.cs', '.c', '.cpp', '.h', '.hpp', '.java', '.kt', '.swift', '.go', '.lua', '.gd', '.shader', '.hlsl', '.glsl', '.compute', '.toml', '.yaml', '.yml', '.csv', '.tsv', '.log', '.xml', '.ini', '.cfg', '.conf', '.ps1', '.cmd', '.bat', '.sh', '.sql', '.meta', '.prefab', '.asset', '.uss', '.uxml']);
const isTextFile = file => textExtensions.has(path.extname(file).toLowerCase()) || /^(?:\.env(?:\..*)?|\.gitignore|\.gitattributes|\.editorconfig|Dockerfile|Makefile|LICENSE|README)$/i.test(path.basename(file));

const launchDetached = (file, args) => new Promise((resolve, reject) => {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  // No windowsHide: an Electron app such as VS Code takes the hidden start state for its first window.
  const child = spawn(file, args, { detached: true, stdio: 'ignore', env });
  child.once('error', reject);
  child.once('spawn', () => { child.unref(); resolve(); });
});

const editors = () => [
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe'),
  path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft VS Code', 'Code.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'cursor', 'Cursor.exe'),
];

export async function findEditor() {
  for (const file of editors()) if (await access(file).then(() => true, () => false)) return { file, name: path.basename(file, '.exe') === 'Code' ? 'VS Code' : 'Cursor' };
  return null;
}

/** A clicked mail or telephone link uses its Windows handler, without a shell command. */
export async function openExternal(href, launch = launchDetached) {
  if (typeof href !== 'string' || href.length > 4096 || /[\r\n\0]/.test(href)) throw new Error('Geçersiz uygulama bağlantısı.');
  const url = new URL(href);
  if (!['mailto:', 'tel:'].includes(url.protocol)) throw new Error('Bu bağlantı türü desteklenmiyor.');
  await launch('rundll32.exe', ['url.dll,FileProtocolHandler', url.href]);
  return { opened: true };
}

/** Opens the file (or folder) and says which application took it. */
export async function openInEditor(target, line, launch = launchDetached, { editor = findEditor, blender = findBlender } = {}) {
  if (typeof target !== 'string' || !target.trim()) throw new Error('Açılacak dosyayı seçin.');
  const file = path.resolve(target);
  const info = await stat(file);
  if (info.isFile() && /\.blend\d*$/i.test(file)) {
    const app = await blender();
    if (app) { await launch(app, [file]); return { opened: 'Blender' }; }
  } else if (info.isFile() && isTextFile(file)) {
    const app = await editor();
    const atLine = Number.isSafeInteger(line) && line > 0;
    if (app) { await launch(app.file, atLine ? ['-g', `${file}:${line}`] : [file]); return { opened: app.name }; }
  }
  await launch('explorer.exe', [file]);
  return { opened: null };
}
