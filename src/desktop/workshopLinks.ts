// Stable, credential-free links to Workshop screens, shared by Markdown and terminals.
// They are handled inside the app; no Windows protocol registration is needed.
export function workshopRoute(href: string, origin?: string): string | null {
  if (href.startsWith('#/')) return href
  try {
    const url = new URL(href)
    if (url.protocol === 'atolye:' && url.hostname && !url.username && !url.password && !url.port && !url.hash) {
      return `#/${url.hostname}${url.pathname === '/' ? '' : url.pathname}${url.search}`
    }
    return origin && url.origin === origin && url.hash.startsWith('#/') ? url.hash : null
  } catch { return null }
}

// xterm's WebLinksAddon also handles wrapped lines and mouse-reporting agent TUIs.
export const workshopUrlRegex = /atolye:\/\/[^\s"'!*(){}|\\^<>`]*[^\s"':,.!?{}|\\^~[\]`()<>]/i
