(request => {
  const fail = error => ({ error });
  if (location.href !== request.url) return fail('Sayfa değişti, siteyi yeniden kontrol edin.');
  const visible = node => node instanceof HTMLElement && node.getClientRects().length > 0 &&
    getComputedStyle(node).visibility === 'visible' && !node.closest('[inert],[aria-hidden=true]');
  const cut = (value, size = 512) => String(value || '').trim().slice(0, size);
  const inputSelector = 'input,textarea,select,[contenteditable]';
  const payment = /checkout|purchase|place.?order|buy.?now|payment|subscribe|billing|credit.?card|paypal|satın.?al|sipariş|ödeme|abonelik/i;
  const login = /sign.?in|log.?in|register|sign.?up|authenticat|oauth|parola|şifre|oturum.?aç|giriş.?yap/i;
  const sensitive = /password|passcode|one.?time|otp|pin\b|cvv|cvc|card.?number|cc-|current-password|new-password|security.?code|parola|şifre/i;
  const label = node => cut([
    node.getAttribute('aria-label'), node.getAttribute('placeholder'), node.getAttribute('title'),
    node.getAttribute('name'), node.id, ...[...node.labels || []].map(item => item.innerText),
  ].filter(Boolean).join(' '));
  const guardedPage = () => login.test(location.pathname) || payment.test(location.pathname) ||
    [...document.querySelectorAll('input')].some(node => visible(node) && sensitive.test(node.type + ' ' + node.autocomplete + ' ' + label(node)));
  const linkInfo = node => {
    try {
      const url = new URL(node.href, location.href);
      if (url.protocol === 'https:' && !url.username && !url.password) return url.origin + url.pathname;
    } catch {}
    return '';
  };
  const element = selector => {
    try {
      const matches = [...document.querySelectorAll(selector)].filter(visible);
      return matches.length === 1 ? matches[0] : null;
    } catch { return null; }
  };
  const action = node => node.closest('a[href],button,[role=button],input[type=button],input[type=submit],summary') || node;
  const fingerprint = node => [
    node.tagName, label(node), cut(node.innerText), cut(node.getAttribute('value')),
    node.getAttribute('href'), node.getAttribute('type'), node.getAttribute('formaction'), node.closest('form')?.action,
  ];
  const classify = node => {
    const fingerprintValue = fingerprint(node);
    const all = fingerprintValue.filter(Boolean).join(' ');
    const manual = guardedPage() || payment.test(all) || login.test(all) || node.closest(inputSelector) && sensitive.test(all);
    const safe = node.tagName === 'A' && !!linkInfo(node) && !node.hasAttribute('download') &&
      !node.closest('form') && !node.getAttribute('onclick') && !node.getAttribute('role');
    return {
      manual: !!manual, safe, fingerprint: fingerprintValue, target: cut(node.innerText || label(node), 100),
      destination: node.tagName === 'A' ? linkInfo(node) : '',
    };
  };

  if (request.op === 'download' && request.source) {
    const url = new URL(request.source);
    if (guardedPage() || payment.test(url.pathname) || login.test(url.pathname)) return fail('Bu işlemi tarayıcıda kendiniz tamamlayın.');
    return { source: url.href };
  }
  if (request.op === 'inspect-click' || request.op === 'click' || request.op === 'download') {
    const found = element(request.selector);
    if (!found) return fail('Seçici tek bir görünür öğeyi göstermeli.');
    const node = action(found);
    const result = classify(node);
    if (request.op === 'inspect-click') return result;
    if (result.manual) return fail('Bu işlemi tarayıcıda kendiniz tamamlayın.');
    if (request.op === 'click' && JSON.stringify(result.fingerprint) !== JSON.stringify(request.fingerprint)) {
      return fail('Onaydan sonra sayfadaki öğe değişti.');
    }
    if (request.op === 'download' && (node.tagName !== 'A' || !linkInfo(node))) return fail('Görünür bir indirme bağlantısı seçin.');
    if (request.op === 'download') return { source: node.href };
    node.click();
    return { clicked: true };
  }

  if (guardedPage()) return fail('Giriş veya ödeme sayfasını kullanıcı yönetir.');
  if (request.op === 'fill') {
    const fields = request.fields.map(({ selector, text: value }) => ({ node: element(selector), value }));
    for (const { node } of fields) {
      if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) ||
        node instanceof HTMLInputElement && !['text', 'search', 'url', 'tel', 'number'].includes(node.type) ||
        node.disabled || node.readOnly || sensitive.test(node.autocomplete + ' ' + label(node)) ||
        login.test(label(node) + ' ' + node.form?.action) || payment.test(label(node) + ' ' + node.form?.action)) {
        return fail('Yalnızca görünür, hassas olmayan metin alanları doldurulabilir.');
      }
    }
    for (const { node, value } of fields) {
      const prototype = node instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, value);
      node.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return { filled: fields.length };
  }
  if (request.op === 'screenshot' || request.format === 'accessibility') {
    if ([...document.querySelectorAll(inputSelector + ', iframe, object, embed, video')].some(visible)) {
      return fail('Form veya çerçeve içeren sayfada görüntü ya da erişilebilirlik ağacı yerine sayfa metnini okuyun.');
    }
    return { ready: true };
  }
  if (request.op === 'javascript' && request.query === 'title') return { title: cut(document.title) };
  if (request.op === 'javascript' && request.query === 'headings') {
    return { headings: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')].filter(visible).slice(0, 120).map(node => cut(node.innerText)) };
  }
  if (request.op === 'javascript' && request.query === 'links') {
    return { links: [...document.querySelectorAll('a[href]')].filter(visible).slice(0, 120).map(node => ({ text: cut(node.innerText), url: linkInfo(node) })).filter(link => link.url) };
  }
  if (request.op === 'read') {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const parts = [];
    let length = 0;
    for (let node; (node = walker.nextNode()) && length < 20000;) {
      const parent = node.parentElement;
      if (!parent || parent.closest(inputSelector + ',script,style,template,noscript') || !visible(parent)) continue;
      const part = cut(node.textContent);
      if (part) { parts.push(part); length += part.length + 1; }
    }
    return { title: cut(document.title), text: parts.join('\n').slice(0, 20000) };
  }
  return fail('Bilinmeyen tarayıcı işlemi.');
})
