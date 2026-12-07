import {createReadStream} from 'node:fs';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

// Shared browser chrome and external-link routing. Document layouts, artwork,
// scripts and explicitly styled body colours remain owned by the report.
const prelude = Buffer.from(`<meta name="color-scheme" content="dark"><style data-atolye-chrome>
html{color-scheme:dark;background-color:#101115;color:#d3d0d9}
html,body,body *{scrollbar-color:#514c59 #111217!important;scrollbar-width:thin}
::-webkit-scrollbar{width:8px;height:8px}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:#111217!important}
::-webkit-scrollbar-thumb{background:#514c59!important;border:2px solid #111217;border-radius:6px}
</style><script data-atolye-links>
(() => {
  const route = event => {
    const link = event.target.closest?.('a[href]');
    if (!link || link.hasAttribute('download') || event.defaultPrevented) return;
    const raw = link.getAttribute('href');
    let url;
    try { url = new URL(link.href, location.href); } catch { return; }
    const workshop = raw.toLowerCase().startsWith('atolye://') || raw.startsWith('#/');
    const file = /^(?:file:|[a-z]:[\\\\/])/i.test(raw);
    const local = url.origin === location.origin && !raw.startsWith('#') && !/\\.html?$/i.test(url.pathname);
    if (window.top !== window && (workshop || file || local || /^(?:mailto|tel):/i.test(raw))) {
      event.preventDefault();
      window.top.postMessage({ type: 'mak:open-link', href: raw, base: location.href }, '*');
      return;
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.origin === location.origin) return;
    link.target = '_blank';
    link.relList.add('noopener', 'noreferrer');
  };
  document.addEventListener('click', route, true);
  document.addEventListener('auxclick', route, true);
  // Keys typed inside a report never reach Atölye; pass its screenshot shortcut up.
  document.addEventListener('keydown', event => {
    if (!event.ctrlKey || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 's' || window.top === window) return;
    event.preventDefault(); event.stopImmediatePropagation();
    window.top.postMessage({ type: 'mak:snap' }, '*');
  }, true);
  // Right-click on a picture, video or model of the page opens Atölye's file menu (send it to a chat…).
  let rightAt = null;
  document.addEventListener('pointerdown', event => { if (event.button === 2) rightAt = [event.clientX, event.clientY]; }, true);
  const media = element => {
    const tag = element.localName;
    if (tag === 'img') return element.currentSrc || element.src;
    if (tag === 'video') return element.currentSrc || element.src || element.poster;
    if (tag === 'image' || tag === 'model-viewer') return element.getAttribute('href') || element.getAttribute('xlink:href') || element.getAttribute('src');
    const link = tag === 'a' && element.getAttribute('href');
    if (link && /\\.(?:png|jpe?g|gif|webp|bmp|svg|mp4|webm|glb|gltf|fbx|obj)(?:[?#]|$)/i.test(link)) return link;
    // A background picture, but not the page's own backdrop.
    const box = element.getBoundingClientRect();
    if (box.width * box.height > innerWidth * innerHeight * 0.8) return null;
    const background = /url\\(["']?(.+?)["']?\\)/.exec(getComputedStyle(element).backgroundImage);
    return background && background[1];
  };
  window.addEventListener('contextmenu', event => {
    if (window.top === window || event.defaultPrevented) return;
    if (rightAt && Math.hypot(event.clientX - rightAt[0], event.clientY - rightAt[1]) > 4) return;
    for (const element of document.elementsFromPoint(event.clientX, event.clientY)) {
      if (element === document.body || element === document.documentElement) break;
      let url;
      try { const found = media(element); url = found && new URL(found, location.href); } catch { continue; }
      if (!url || url.origin !== location.origin) continue;
      event.preventDefault();
      window.top.postMessage({ type: 'mak:file-menu', href: url.href, x: event.clientX, y: event.clientY }, '*');
      return;
    }
  });
  // An asset page (its frame is named atolye-pictures by Atölye): every picture fits the frame without
  // scrolling, and a click opens it in Atölye's own viewer over the whole window; two pictures side by side
  // (before / after) open together.
  if (window.top === window || window.name !== 'atolye-pictures') return;
  const fit = document.createElement('style');
  fit.setAttribute('data-atolye-pictures', '');
  // .grid-2/3/4 are the report pages' columns (a before / after pair); report.css only narrows them, so they are
  // laid out here unless the page lays them out itself.
  fit.textContent = 'img:not(.mak-lightbox img){max-height:max(160px,calc(100vh - 96px))!important}:where(img){object-fit:contain}'
    + ':where(.grid-2,.grid-3,.grid-4){display:grid;align-items:start}:where(.grid-2){grid-template-columns:repeat(2,minmax(0,1fr))}'
    + ':where(.grid-3){grid-template-columns:repeat(3,minmax(0,1fr))}:where(.grid-4){grid-template-columns:repeat(4,minmax(0,1fr))}';
  document.documentElement.append(fit);
  const skipped = image => image.closest('.mak-lightbox, [data-mak-nozoom]');
  const address = image => { try { const url = new URL(image.currentSrc || image.src, location.href); return url.origin === location.origin ? url.href : null; } catch { return null; } };
  const shown = image => { const box = image.getBoundingClientRect(); return box.width >= 48 && box.height >= 48 ? box : null; };
  const title = image => {
    const caption = image.closest('figure')?.querySelector('figcaption')?.textContent?.trim();
    if (caption) return caption.slice(0, 200);
    if (image.alt) return image.alt.slice(0, 200);
    try { return decodeURIComponent(new URL(image.src, location.href).pathname.split('/').pop()) || 'Görsel'; } catch { return 'Görsel'; }
  };
  const openable = image => !!image && !skipped(image) && !!address(image) && !!shown(image)
    && (image.hasAttribute('data-mak-zoom') || (!image.closest('a[href], button, [role=button], [onclick]') && getComputedStyle(image).cursor !== 'pointer'));
  // Pictures in one row of the same box: exactly two make a pair.
  const items = () => {
    const all = [...document.images].filter(image => !skipped(image) && address(image) && shown(image));
    const rows = new Map();
    for (const image of all) {
      const holder = (image.closest('figure') || image).parentElement;
      const key = rows.get(holder) || []; key.push(image); rows.set(holder, key);
    }
    const partner = new Map();
    for (const list of rows.values()) {
      const lines = [];
      for (const image of list) {
        const top = image.getBoundingClientRect().top;
        const line = lines.find(item => Math.abs(item.top - top) < 12);
        if (line) line.images.push(image); else lines.push({ top, images: [image] });
      }
      for (const line of lines) if (line.images.length === 2 && line.images.every(image => { const box = shown(image); return box.width >= 120 && box.height >= 120; })) { partner.set(line.images[0], line.images[1]); partner.set(line.images[1], line.images[0]); }
    }
    const result = [], index = new Map(), done = new Set();
    for (const image of all) {
      if (done.has(image)) continue;
      const pair = partner.get(image);
      const group = pair && !done.has(pair) ? [image, pair] : [image];
      for (const item of group) { done.add(item); index.set(item, result.length); }
      result.push({ images: group.map(item => ({ url: address(item), title: title(item) })) });
    }
    return { result: result.slice(0, 500), index };
  };
  const open = image => {
    const { result, index } = items();
    window.top.postMessage({ type: 'mak:pictures', items: result, index: index.get(image) || 0 }, '*');
  };
  window.addEventListener('click', event => {
    const image = event.target.closest?.('img');
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !openable(image)) return;
    event.preventDefault(); event.stopImmediatePropagation(); open(image);
  }, true);
  window.addEventListener('keydown', event => {
    if ((event.key !== 'Enter' && event.key !== ' ') || event.target.localName !== 'img' || !openable(event.target)) return;
    event.preventDefault(); event.stopImmediatePropagation(); open(event.target);
  }, true);
})();
</script>`);

export function reportChromeStream() {
  let pending = Buffer.alloc(0), inserted = false;
  const emit = function () {
    const text = pending.toString('utf8');
    // Preserve doctype, charset declarations and original bytes, including BOM.
    const head = /<head(?:\s[^>]*)?>/i.exec(text);
    const fallback = /^\uFEFF?\s*<!doctype[^>]*>/i.exec(text);
    const position = head ? head.index + head[0].length : fallback ? fallback[0].length : text.startsWith('\uFEFF') ? 1 : 0;
    const offset = Buffer.byteLength(text.slice(0, position));
    this.push(pending.subarray(0, offset)); this.push(prelude); this.push(pending.subarray(offset));
    pending = null; inserted = true;
  };
  return new Transform({
    transform(chunk, encoding, callback) {
      if (inserted) this.push(chunk);
      else {
        pending = Buffer.concat([pending, chunk]);
        if (/<head(?:\s[^>]*)?>/i.test(pending.toString('utf8')) || pending.length >= 65536) emit.call(this);
      }
      callback();
    },
    flush(callback) { if (!inserted) emit.call(this); callback(); },
  });
}

export async function serveReport(request, response, file, info, headers) {
  response.writeHead(200, {'Content-Type':'text/html; charset=utf-8', 'Content-Length':info.size + prelude.length, 'Cache-Control':'no-cache', 'X-Content-Type-Options':'nosniff', ...headers});
  if (request.method === 'HEAD') { response.end(); return; }
  await pipeline(createReadStream(file), reportChromeStream(), response).catch(error => {
    if (!request.destroyed && !response.destroyed) throw error;
  });
}
