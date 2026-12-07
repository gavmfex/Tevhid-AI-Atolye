import { open, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { say } from './util.mjs';

// Local, AI-free checks for asset files. Each check reports what it measured; limits come only from
// budgets the user set on the asset. Formats without a reliable reader get a plainly labelled hint.

const exists = file => stat(file).then(info => info.isFile(), () => false);

/** Width and height from PNG or JPEG bytes, or null. */
export function imageSize(bytes) {
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let offset = 2; offset + 9 < bytes.length;) {
      if (bytes[offset] !== 0xff) { offset++; continue; }
      const marker = bytes[offset + 1], length = bytes.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
      offset += 2 + length;
    }
  }
  return null;
}

async function head(file, bytes) {
  const handle = await open(file, 'r');
  try { const buffer = Buffer.alloc(bytes); const { bytesRead } = await handle.read(buffer, 0, bytes, 0); return buffer.subarray(0, bytesRead); } finally { await handle.close(); }
}

// ── glTF / GLB ────────────────────────────────────────────────────────────
const multiply = (a, b) => { const out = new Array(16).fill(0); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return out; };
function local(node) {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1], [sx, sy, sz] = node.scale || [1, 1, 1], [tx, ty, tz] = node.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0, 2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
}
const apply = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

export function readGlb(buffer) {
  if (buffer.toString('latin1', 0, 4) !== 'glTF') throw new Error('GLB');
  const length = buffer.readUInt32LE(12);
  const json = JSON.parse(buffer.toString('utf8', 20, 20 + length));
  const binStart = 20 + length;
  const bin = buffer.length > binStart + 8 && buffer.readUInt32LE(binStart + 4) === 0x004e4942 ? buffer.subarray(binStart + 8, binStart + 8 + buffer.readUInt32LE(binStart)) : null;
  return { json, bin };
}

export async function checkGltf(file) {
  const raw = await readFile(file);
  const { json, bin } = /\.glb$/i.test(file) ? readGlb(raw) : { json: JSON.parse(raw.toString('utf8')), bin: null };
  const folder = path.dirname(file);
  const accessors = json.accessors || [];
  let triangles = 0;
  for (const mesh of json.meshes || []) for (const primitive of mesh.primitives || []) {
    if ((primitive.mode ?? 4) !== 4) continue;
    const count = accessors[primitive.indices ?? primitive.attributes?.POSITION]?.count || 0;
    triangles += Math.floor(count / 3);
  }
  // World-space bounds: each mesh's POSITION bounds through its node transforms.
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const visit = (index, parent) => {
    const node = json.nodes?.[index]; if (!node) return;
    const matrix = multiply(parent, local(node));
    for (const primitive of json.meshes?.[node.mesh]?.primitives || []) {
      const position = accessors[primitive.attributes?.POSITION];
      if (!position?.min || !position?.max) continue;
      for (let corner = 0; corner < 8; corner++) {
        const point = apply(matrix, [0, 1, 2].map(axis => (corner >> axis) & 1 ? position.max[axis] : position.min[axis]));
        point.forEach((value, axis) => { min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value); });
      }
    }
    for (const child of node.children || []) visit(child, matrix);
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const root of json.scenes?.[json.scene ?? 0]?.nodes || (json.nodes || []).map((_, index) => index)) visit(root, identity);
  const size = Number.isFinite(min[0]) ? max.map((value, axis) => Math.round((value - min[axis]) * 1000) / 1000) : null;
  const missing = [];
  let largest = 0;
  for (const image of json.images || []) {
    let bytes = null;
    if (image.uri?.startsWith('data:')) bytes = Buffer.from(image.uri.split(',')[1] || '', 'base64');
    else if (image.uri) {
      const target = path.resolve(folder, decodeURIComponent(image.uri));
      if (!await exists(target)) { missing.push(image.uri); continue; }
      bytes = await head(target, 64 * 1024);
    } else if (image.bufferView !== undefined && bin) {
      const view = json.bufferViews?.[image.bufferView];
      if (view) bytes = bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    }
    const dimensions = bytes && imageSize(bytes);
    if (dimensions) largest = Math.max(largest, dimensions.width, dimensions.height);
  }
  for (const buffer of json.buffers || []) if (buffer.uri && !buffer.uri.startsWith('data:') && !await exists(path.resolve(folder, decodeURIComponent(buffer.uri)))) missing.push(buffer.uri);
  return { format: 'gltf', triangles, materials: (json.materials || []).length, textures: (json.images || []).length, largestTexture: largest || null, missingFiles: missing, rig: (json.skins || []).length > 0, animations: (json.animations || []).length, size };
}

// ── FBX: names only, so the results are labelled as hints ─────────────────
export async function checkFbx(file) {
  const raw = await readFile(file);
  const text = raw.toString('latin1');
  const binary = text.startsWith('Kaydara FBX Binary');
  const names = [...new Set([...text.matchAll(/[\w\-. \\/:]{1,200}\.(?:png|jpe?g|tga|psd|tiff?|exr)/gi)].map(match => match[0].trim()))];
  const folder = path.dirname(file);
  const missing = [];
  for (const name of names.slice(0, 60)) {
    const base = name.split(/[\\/]/).pop();
    const candidates = [path.isAbsolute(name) ? name : path.resolve(folder, name), path.join(folder, base), path.join(folder, 'textures', base), path.join(folder, 'Textures', base)];
    let found = false; for (const candidate of candidates) if (await exists(candidate)) { found = true; break; }
    if (!found) missing.push(base);
  }
  return { format: 'fbx', binary, hint: true, textures: names.length, missingFiles: [...new Set(missing)], rig: /Deformer[\s\S]{0,40}Skin|\x00Skin\x00|SubDeformer/.test(text) };
}

// ── Unity prefab: every referenced asset GUID must exist in the project ──
const metaCache = new Map();
async function projectGuids(root) {
  const cached = metaCache.get(root);
  if (cached && Date.now() - cached.at < 60000) return cached.guids;
  const guids = new Set();
  const entries = await readdir(path.join(root, 'Assets'), { recursive: true }).catch(() => []);
  for (const entry of entries.filter(name => name.endsWith('.meta')).slice(0, 60000)) {
    const text = await head(path.join(root, 'Assets', entry), 200).then(value => value.toString('utf8'), () => '');
    const guid = /guid:\s*([0-9a-f]{32})/.exec(text)?.[1];
    if (guid) guids.add(guid);
  }
  // Packages ship their own assets; their GUIDs live under Library and are not checked here.
  metaCache.set(root, { at: Date.now(), guids });
  return guids;
}
const builtin = guid => /^0{16}[ef]0{15}$/.test(guid) || guid === '0000000000000000f000000000000000';

export async function checkPrefab(file, projectRoot) {
  const text = await readFile(file, 'utf8');
  const referenced = [...new Set([...text.matchAll(/guid:\s*([0-9a-f]{32})/g)].map(match => match[1]).filter(guid => !builtin(guid)))];
  const known = await projectGuids(projectRoot);
  const broken = referenced.filter(guid => !known.has(guid));
  return { format: 'prefab', references: referenced.length, brokenReferences: broken, packageNote: broken.length ? say('References to package assets also appear here.', 'Paket varlıklarına giden referanslar da burada görünebilir.') : undefined };
}

export async function checkBlend(file) {
  const header = (await head(file, 12)).toString('latin1');
  return { format: 'blend', valid: header.startsWith('BLENDER'), compressed: !header.startsWith('BLENDER') && /^(\x1f\x8b|\x28\xb5\x2f\xfd)/.test(header) };
}

/** Runs the check that fits the file; unknown formats only get their size. */
export async function checkFile(file, projectRoot) {
  try {
    if (/\.(glb|gltf)$/i.test(file)) return await checkGltf(file);
    if (/\.fbx$/i.test(file)) return await checkFbx(file);
    if (/\.prefab$/i.test(file)) return await checkPrefab(file, projectRoot);
    if (/\.blend$/i.test(file)) return await checkBlend(file);
    if (/\.(png|jpe?g)$/i.test(file)) return { format: 'image', ...(imageSize(await head(file, 256 * 1024)) || {}) };
    return { format: path.extname(file).slice(1).toLowerCase() || 'file' };
  } catch (error) { return { format: 'error', error: say(`The file could not be read: ${error.message}`, `Dosya okunamadı: ${error.message}`) }; }
}

/** Compares a check with the budget the user set; nothing is compared without a budget. */
export function budgetFindings(check, budget = {}) {
  const findings = [];
  if (budget.triangles && check.triangles > budget.triangles) findings.push(say(`${check.triangles} triangles, budget ${budget.triangles}`, `${check.triangles} üçgen, bütçe ${budget.triangles}`));
  if (budget.materials && check.materials > budget.materials) findings.push(say(`${check.materials} materials, budget ${budget.materials}`, `${check.materials} malzeme, bütçe ${budget.materials}`));
  if (budget.textureSize && check.largestTexture > budget.textureSize) findings.push(say(`largest texture ${check.largestTexture} px, budget ${budget.textureSize} px`, `en büyük doku ${check.largestTexture} px, bütçe ${budget.textureSize} px`));
  if (check.size && (budget.heightMin || budget.heightMax)) {
    const height = check.size[1];
    if ((budget.heightMin && height < budget.heightMin) || (budget.heightMax && height > budget.heightMax)) findings.push(say(`height ${height} m, expected ${budget.heightMin || 0}–${budget.heightMax || '∞'} m`, `yükseklik ${height} m, beklenen ${budget.heightMin || 0}–${budget.heightMax || '∞'} m`));
  }
  if (budget.rig === true && check.rig === false) findings.push(say('no rig found', 'rig bulunamadı'));
  if (check.missingFiles?.length) findings.push(say(`missing files: ${check.missingFiles.join(', ')}`, `eksik dosyalar: ${check.missingFiles.join(', ')}`));
  if (check.brokenReferences?.length) findings.push(say(`${check.brokenReferences.length} broken references`, `${check.brokenReferences.length} kopuk referans`));
  if (check.format === 'blend' && check.valid === false && !check.compressed) findings.push(say('not a Blender file', 'Blender dosyası değil'));
  if (check.error) findings.push(check.error);
  return findings;
}
