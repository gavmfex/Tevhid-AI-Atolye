/* Shared report image viewer: no dependencies, network calls or content rewriting. */
(() => {
  if (window.__makReportViewer) return;
  window.__makReportViewer = true;
  const ready = () => {
    // A region with its own viewer (data-mak-nozoom) keeps its images out of this one.
    const skipped = image => image.closest('.mak-lightbox, [data-mak-nozoom]');
    const images = () => [...document.querySelectorAll('img')].filter(image => !skipped(image));
    let dialog, stage, display, caption, counter, download, original, note, ratio, current = 0, restoreFocus;
    // The picture is fitted first; the wheel zooms where the pointer is, dragging moves it, a double
    // click looks closer and again fits it back. Keys: ← → step, + − zoom, 0 fits, 1 shows actual size.
    let view = { zoom: 1, x: 0, y: 0 }, manual = false, drag = null;
    const clamp = value => Math.min(16, Math.max(0.05, value));
    const natural = () => ({ width: display.naturalWidth || 300, height: display.naturalHeight || 300 });
    const draw = () => { display.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`; display.style.imageRendering = view.zoom >= 4 ? 'pixelated' : ''; ratio.textContent = `${Math.round(view.zoom * 100)}%`; };
    const fitZoom = () => { const { width, height } = natural(); return clamp(Math.min(4, (stage.clientWidth - 48) / width, (stage.clientHeight - 48) / height)); };
    const centre = zoom => { const { width, height } = natural(); view = { zoom, x: (stage.clientWidth - width * zoom) / 2, y: (stage.clientHeight - height * zoom) / 2 }; draw(); };
    const fit = () => { manual = false; centre(fitZoom()); };
    const actual = () => { manual = true; centre(1); };
    const zoomAt = (x, y, zoom) => { manual = true; zoom = clamp(zoom); view = { zoom, x: x - (x - view.x) * (zoom / view.zoom), y: y - (y - view.y) * (zoom / view.zoom) }; draw(); };
    const zoomMiddle = factor => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, view.zoom * factor);
    // A click on the empty stage closes the preview; one on the picture itself does not.
    const onPicture = event => { const rect = display.getBoundingClientRect(); return event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom; };
    const button = (label, action, title) => { const node = document.createElement('button'); node.type = 'button'; node.textContent = label; if (title) { node.title = title; node.setAttribute('aria-label', title); } node.addEventListener('click', action); return node; };
    const show = image => {
      if (!dialog) {
        dialog = document.createElement('dialog'); dialog.className = 'mak-lightbox'; dialog.setAttribute('aria-label', 'Görsel önizleme'); dialog.tabIndex = -1;
        const toolbar = document.createElement('div'); toolbar.className = 'mak-lightbox-toolbar';
        caption = document.createElement('span'); caption.className = 'mak-lightbox-caption';
        counter = document.createElement('span');
        original = document.createElement('a'); original.target = '_blank'; original.rel = 'noreferrer'; original.textContent = 'Orijinali aç';
        download = document.createElement('a'); download.textContent = 'İndir';
        const zoom = document.createElement('span'); zoom.className = 'mak-lightbox-zoom';
        ratio = document.createElement('output'); ratio.setAttribute('aria-live', 'polite');
        zoom.append(button('−', () => zoomMiddle(1 / 1.25), 'Uzaklaştır (−)'), ratio, button('+', () => zoomMiddle(1.25), 'Yakınlaştır (+)'), button('Sığdır', fit, 'Pencereye sığdır (0)'), button('1:1', actual, 'Gerçek boyut (1)'));
        toolbar.append(caption, counter, button('Önceki', () => change(-1)), button('Sonraki', () => change(1)), zoom, original, download, button('Kapat', () => dialog.close()));
        const body = document.createElement('div'); body.className = 'mak-lightbox-body';
        stage = document.createElement('div'); stage.className = 'mak-lightbox-stage'; display = document.createElement('img'); display.draggable = false; stage.append(display); body.append(stage);
        note = document.createElement('p'); note.className = 'mak-lightbox-note'; note.setAttribute('role', 'status');
        display.addEventListener('load', () => { display.style.visibility = ''; if (!manual) fit(); });
        display.addEventListener('error', () => { note.textContent = 'Görsel açılamadı. Orijinali açmayı deneyin.'; });
        // A trackpad pinch arrives as a wheel with Ctrl held and small steps, so it gets a stronger factor.
        stage.addEventListener('wheel', event => { event.preventDefault(); const rect = stage.getBoundingClientRect(); zoomAt(event.clientX - rect.left, event.clientY - rect.top, view.zoom * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015))); }, { passive: false });
        stage.addEventListener('pointerdown', event => { if (event.button !== 0) return; drag = { x: event.clientX, y: event.clientY, from: { x: view.x, y: view.y }, moved: false }; stage.setPointerCapture(event.pointerId); });
        stage.addEventListener('pointermove', event => { if (!drag) return; const dx = event.clientX - drag.x, dy = event.clientY - drag.y; if (!drag.moved && Math.hypot(dx, dy) < 3) return; drag.moved = true; manual = true; view = { ...view, x: drag.from.x + dx, y: drag.from.y + dy }; draw(); });
        stage.addEventListener('pointerup', event => { const start = drag; drag = null; if (start && !start.moved && !onPicture(event)) dialog.close(); });
        stage.addEventListener('pointercancel', () => { drag = null; });
        stage.addEventListener('dblclick', event => { const rect = stage.getBoundingClientRect(), closer = Math.max(1, fitZoom() * 2.5); if (view.zoom < closer * 0.9) zoomAt(event.clientX - rect.left, event.clientY - rect.top, closer); else fit(); });
        new ResizeObserver(() => { if (!manual && dialog.open) fit(); }).observe(stage);
        dialog.append(toolbar, body, note); document.body.append(dialog);
        dialog.addEventListener('close', () => restoreFocus?.focus({ preventScroll: true }));
        dialog.addEventListener('keydown', event => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          const act = { ArrowRight: () => change(1), ArrowLeft: () => change(-1), '+': () => zoomMiddle(1.25), '=': () => zoomMiddle(1.25), '-': () => zoomMiddle(1 / 1.25), '0': fit, '1': actual }[event.key];
          if (act) { event.preventDefault(); act(); }
        });
      }
      const collection = images(); current = collection.indexOf(image);
      const url = image.currentSrc || image.src;
      let filename = 'image'; try { filename = decodeURIComponent(new URL(url, location.href).pathname.split('/').pop()) || filename; } catch { /* Data URLs use the fallback. */ }
      caption.textContent = image.alt || filename; counter.textContent = `${current + 1} / ${collection.length}`;
      manual = false;
      if (display.getAttribute('src') !== url) { display.style.visibility = 'hidden'; display.src = url; }
      display.alt = image.alt || filename; original.href = url; download.href = url; download.download = filename;
      note.textContent = 'Tekerlekle yakınlaştırın · sürükleyerek kaydırın · çift tıklayarak yaklaşın · Esc ile kapatın';
      if (!dialog.open) { restoreFocus = image; dialog.showModal(); dialog.focus(); }
      if (display.complete && display.naturalWidth) { display.style.visibility = ''; fit(); }
    };
    const change = delta => { const all = images(); if (all.length) show(all[(current + delta + all.length) % all.length]); };
    const prepare = root => { for (const image of root.querySelectorAll('img:not([data-mak-zoom])')) { if (skipped(image)) continue; image.dataset.makZoom = 'true'; if (!image.hasAttribute('tabindex')) image.tabIndex = 0; if (!image.title) image.title = 'Görseli aç · önizlemede indirilebilir'; } };
    prepare(document);
    new MutationObserver(records => { if (records.some(record => [...record.addedNodes].some(node => node.nodeType === 1 && !node.closest?.('.mak-lightbox')))) prepare(document); }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', event => { const image = event.target.closest?.('img[data-mak-zoom]'); if (!image || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); event.stopImmediatePropagation(); show(image); }, true);
    document.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches?.('img[data-mak-zoom]')) { event.preventDefault(); event.stopImmediatePropagation(); show(event.target); } }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true }); else ready();
})();
