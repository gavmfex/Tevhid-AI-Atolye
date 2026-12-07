import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { say } from './util.mjs';

// One mockup as a single HTML file to send to a phone (WhatsApp, mail…). Its scripts and style sheets
// are written inline, and the files it loads (pictures, fonts, sounds, SVGs) travel inside as data
// addresses. Many mockups build picture paths in scripts (`../../assets/avatars/${id}.webp`), so every
// path-like word in the page is looked up: a file is packed, and a folder prefix packs the pictures
// and fonts directly in it. A small script at the top of the page then answers those addresses at run
// time (img/src, setAttribute, inline styles, <style>, fetch, XHR, Audio). Web fonts from a CDN stay
// as links and load when the phone is online.

const TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm',
  json: 'application/json', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', txt: 'text/plain',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', bin: 'application/octet-stream', wasm: 'application/wasm',
};
/** A folder prefix only packs these: the pictures and fonts a script picks by name. */
const FOLDER_TYPES = /\.(png|jpe?g|webp|gif|svg|avif|woff2?|ttf|otf)$/i;
const FILE_LIMIT = 20 * 1024 * 1024;
const FOLDER_LIMIT = 15 * 1024 * 1024;
const TOTAL_LIMIT = 60 * 1024 * 1024;
const blocked = part => part.startsWith('.') || /^(node_modules|oauth_.*\.json|.*_secret.*\.json|tokens?\.json|auth\.json|.*\.(pem|key))$/i.test(part);
const extension = file => path.extname(file).slice(1).toLowerCase();
const posix = value => value.split(path.sep).join('/');
const fail = (english, turkish) => { throw Object.assign(new Error(say(english, turkish)), { status: 400 }); };

/** The path-like words of a text: `../../assets/a.png`, `rozet-taso/taso.js`, `../../assets/avatars/`. */
export function pathWords(text) {
  const words = new Set();
  for (const match of text.matchAll(/(?:\.{1,2}\/)*[\w%-][\w%.-]*(?:\/[\w%.-]*)*/g)) {
    const word = match[0], before = text[match.index - 1];
    // The tail of a web address (https://cdn…/x.js) or of a longer word is not a path of its own.
    if (word.length < 3 || word.length > 300 || word.includes('//') || before === '/' || before === ':' || before === '@' || before === '.') continue;
    if (word.endsWith('/') ? word.length > 3 : TYPES[extension(word)]) words.add(word);
  }
  return [...words];
}

const toData = (file, bytes) => `data:${TYPES[extension(file)] ?? 'application/octet-stream'};base64,${bytes.toString('base64')}`;
const inlineScript = text => text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

const shim = (base, files) => `<script data-paket>(() => {
const M = ${JSON.stringify(files).replace(/</g, '\\u003c')}, B = 'http://paket/' + ${JSON.stringify(base)};
const R = u => { if (typeof u !== 'string' || /^(data|blob|https?|mailto|tel|javascript):|^#|^\\/\\//i.test(u.trim())) return null; try { const p = decodeURIComponent(new URL(u.trim(), B).pathname.slice(1)); return M[p] || null } catch { return null } };
const S = u => R(u) || u;
const C = t => typeof t === 'string' && t.includes('url(') ? t.replace(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/g, (all, q, u) => { const d = R(u); return d ? 'url("' + d + '")' : all }) : t;
for (const [type, keys] of [[HTMLImageElement, ['src']], [HTMLSourceElement, ['src']], [HTMLMediaElement, ['src']], [HTMLScriptElement, ['src']], [HTMLLinkElement, ['href']], [HTMLVideoElement, ['poster']]]) for (const key of keys) {
  const d = Object.getOwnPropertyDescriptor(type.prototype, key); if (!d?.set) continue;
  Object.defineProperty(type.prototype, key, { ...d, set(v) { d.set.call(this, S(v)) } });
}
const setAttribute = Element.prototype.setAttribute;
Element.prototype.setAttribute = function (name, value) { const n = String(name).toLowerCase(); return setAttribute.call(this, name, ['src', 'href', 'poster', 'xlink:href'].includes(n) ? S(String(value)) : n === 'style' ? C(String(value)) : value) };
const cssText = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, 'cssText');
if (cssText?.set) Object.defineProperty(CSSStyleDeclaration.prototype, 'cssText', { ...cssText, set(v) { cssText.set.call(this, C(String(v))) } });
const setProperty = CSSStyleDeclaration.prototype.setProperty;
CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) { return setProperty.call(this, name, C(value), priority) };
for (const key of ['backgroundImage', 'background', 'maskImage', 'webkitMaskImage', 'listStyleImage', 'content', 'borderImage', 'borderImageSource']) {
  const d = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, key); if (d?.set) Object.defineProperty(CSSStyleDeclaration.prototype, key, { ...d, set(v) { d.set.call(this, C(v)) } });
}
const fix = e => {
  if (e.nodeType !== 1) return;
  for (const a of ['src', 'href', 'poster', 'xlink:href']) { const v = e.getAttribute(a); const d = v && R(v); if (d) setAttribute.call(e, a, d) }
  const s = e.getAttribute('style'); if (s && s.includes('url(')) { const c = C(s); if (c !== s) setAttribute.call(e, 'style', c) }
  if (e.tagName === 'STYLE') { const c = C(e.textContent); if (c !== e.textContent) e.textContent = c }
};
new MutationObserver(list => { for (const m of list) { if (m.type === 'attributes') fix(m.target); else for (const n of m.addedNodes) { fix(n); n.querySelectorAll?.('*').forEach(fix) } } })
  .observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'href', 'poster', 'style'] });
const f = window.fetch; if (f) window.fetch = (input, init) => f(typeof input === 'string' ? S(input) : input, init);
const open = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (method, url, ...rest) { return open.call(this, method, S(String(url)), ...rest) };
const A = window.Audio; if (A) { window.Audio = function (u) { return u === undefined ? new A() : new A(S(u)) }; window.Audio.prototype = A.prototype }
})();</script>`;

/**
 * The mockup `file` (served from `root`, the folder its ../ links resolve in) as one HTML text.
 * Returns { html, packed, missing, size }.
 */
export async function bundleMockup(root, file) {
  const page = path.resolve(file), top = path.resolve(root);
  const inside = target => { const relative = path.relative(top, target); return relative && !relative.startsWith('..') && !path.isAbsolute(relative) && !relative.split(path.sep).some(blocked); };
  if (!inside(page)) fail('This mockup is outside its folder.', 'Bu maket kendi klasörünün dışında.');
  const pageDir = path.dirname(page);
  let html = await readFile(page, 'utf8');
  const files = {};
  let total = 0;
  const add = (target, bytes) => {
    const key = posix(path.relative(top, target));
    if (files[key]) return;
    total += bytes.length;
    if (total > TOTAL_LIMIT) fail('This mockup uses too many files to fit in one file (over 60 MB).', 'Bu maket tek dosyaya sığmayacak kadar çok dosya kullanıyor (60 MB üstü).');
    files[key] = toData(target, bytes);
  };
  const read = async target => {
    const info = inside(target) ? await stat(target).catch(() => null) : null;
    return info?.isFile() && info.size <= FILE_LIMIT ? readFile(target) : null;
  };

  // Style sheets: url(...) relative to the sheet, written in as data addresses.
  const packCss = async (text, from) => {
    const found = new Map();
    for (const [, , address] of text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
      if (/^(data|blob|https?):|^#|^\/\//i.test(address.trim()) || found.has(address)) continue;
      const target = path.resolve(from, decodeURIComponent(address.trim().split(/[?#]/)[0]));
      const bytes = await read(target);
      if (bytes) found.set(address, toData(target, bytes));
    }
    return text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, quote, address) => found.has(address) ? `url("${found.get(address)}")` : all);
  };

  // <link rel=stylesheet> and <script src> of own files go inline, in place, so their order is kept.
  const scripts = [];
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag[0])?.[1];
    if (!/\brel\s*=\s*["']?stylesheet/i.test(tag[0]) || !href || /^(https?:)?\/\//i.test(href)) continue;
    const target = path.resolve(pageDir, decodeURIComponent(href.split(/[?#]/)[0]));
    const bytes = await read(target);
    if (!bytes) continue;
    const marker = `\0css:${scripts.length}\0`;
    html = html.replace(tag[0], () => `<style>${marker}</style>`);
    scripts.push({ marker, target, css: true, bytes });
  }
  for (const tag of html.matchAll(/<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi)) {
    if (/^(https?:)?\/\//i.test(tag[2])) continue;
    const target = path.resolve(pageDir, decodeURIComponent(tag[2].split(/[?#]/)[0]));
    const bytes = await read(target);
    if (!bytes) continue;
    const attributes = `${tag[1]}${tag[3]}`.replace(/\s+onerror\s*=\s*("[^"]*"|'[^']*')/i, '');
    const marker = `\0js:${scripts.length}\0`;
    html = html.replace(tag[0], () => `<script${attributes.trimEnd()}>${marker}</script>`);
    scripts.push({ marker, target, bytes });
  }

  // Every path-like word of the page and its scripts: a file is packed, a folder prefix packs its pictures.
  const texts = [html, ...scripts.filter(item => !item.css).map(item => item.bytes.toString('utf8'))];
  const words = new Set(texts.flatMap(pathWords));
  const missing = [];
  const folders = [];
  const packWord = async (word, from) => {
    const target = path.resolve(from, decodeURIComponent(word));
    if (!inside(target)) return false;
    const info = await stat(target).catch(() => null);
    if (info?.isFile()) { const bytes = await read(target); if (bytes) add(target, bytes); return !!bytes; }
    if (!info?.isDirectory() || !word.endsWith('/')) return false;
    folders.push(target);
    let size = 0;
    for (const entry of await readdir(target, { withFileTypes: true })) {
      if (!entry.isFile() || !FOLDER_TYPES.test(entry.name) || blocked(entry.name)) continue;
      const bytes = await read(path.join(target, entry.name));
      if (!bytes || (size += bytes.length) > FOLDER_LIMIT) break;
      add(path.join(target, entry.name), bytes);
    }
    return true;
  };
  const unresolved = [];
  for (const word of words) if (!await packWord(word, pageDir)) unresolved.push(word);
  // A prefix kept in a variable (`${A}shared/avatars/`) is tried under the folders found above.
  for (const word of unresolved) {
    let done = false;
    for (const folder of [...folders]) if (!done && word.includes('/') && await packWord(word, folder)) done = true;
    if (!done && /^\.{1,2}\//.test(word) && !word.endsWith('/')) missing.push(word);
  }

  for (const item of scripts) {
    const text = item.css ? await packCss(item.bytes.toString('utf8'), path.dirname(item.target)) : inlineScript(item.bytes.toString('utf8'));
    html = html.replace(item.marker, () => text);
  }
  // The page's own <style> blocks (style="" attributes are answered by the script at the top).
  const styles = [];
  for (const block of html.matchAll(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi)) styles.push([block[0], `${block[1]}${await packCss(block[2], pageDir)}${block[3]}`]);
  for (const [from, to] of styles) if (from !== to) html = html.replace(from, () => to);

  // Pictures written in the page's tags are answered here, before the browser asks for them.
  html = html.replace(/(<(?:img|source|audio|video|image|use|input)\b[^>]*?\s(?:src|poster|href|xlink:href)\s*=\s*)(["'])([^"'<>]+)\2/gi, (all, start, quote, address) => {
    if (/^(data|blob|https?):|^#|^\/\//i.test(address)) return all;
    const key = posix(path.relative(top, path.resolve(pageDir, decodeURIComponent(address.split(/[?#]/)[0]))));
    return files[key] ? `${start}${quote}${files[key]}${quote}` : all;
  });
  const base = posix(path.relative(top, pageDir));
  const head = `${/<meta[^>]+charset/i.test(html) ? '' : '<meta charset="utf-8">'}${/<meta[^>]+name\s*=\s*["']viewport/i.test(html) ? '' : '<meta name="viewport" content="width=device-width, initial-scale=1">'}${shim(base ? `${base}/` : '', files)}`;
  const at = /<head(?:\s[^>]*)?>/i.exec(html) ?? /<html(?:\s[^>]*)?>/i.exec(html) ?? /^﻿?\s*<!doctype[^>]*>/i.exec(html);
  html = at ? `${html.slice(0, at.index + at[0].length)}${head}${html.slice(at.index + at[0].length)}` : `${head}${html}`;
  return { html, packed: Object.keys(files).length, missing: [...new Set(missing)], size: Buffer.byteLength(html) };
}

/**
 * The packed page saved as `<name>.html` in `folder` (the Downloads folder), ready to send to a phone.
 * An existing file of the same name is kept; the new one is numbered.
 */
export async function saveBundle(root, file, name, folder = path.join(os.homedir(), 'Downloads')) {
  const result = await bundleMockup(root, file);
  await mkdir(folder, { recursive: true });
  for (let n = 1; ; n++) {
    const target = path.join(folder, `${name}${n > 1 ? `-${n}` : ''}.html`);
    try { await writeFile(target, result.html, { encoding: 'utf8', flag: 'wx' }); return { path: target, size: result.size, packed: result.packed, missing: result.missing }; }
    catch (error) { if (error.code !== 'EEXIST' || n > 200) throw error; }
  }
}
