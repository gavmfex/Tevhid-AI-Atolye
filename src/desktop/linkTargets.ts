// Shared classification for chat, terminal and report links. Never execute arbitrary URI schemes.
const WINDOWS_PATH = /^[a-z]:(?:[\\/]|%5c|%2f)/i
export const imagePath = (path: string) => /\.(?:png|jpe?g|webp|gif|svg|bmp|ico|avif)(?:[?#].*|:\d+)?$/i.test(path)
export const nativeFilePath = (path: string) => /\.(?:blend\d*|psd|psb|kra|xcf|ase|aseprite|ai|afdesign|afphoto|aep|prproj|drp|aup3|flp|als|rpp|docx?|xlsx?|pptx?|odt|ods|odp|unity)$/i.test(path)

export function webHref(href: string): string | null {
  const value = /^(?:localhost|127\.0\.0\.1|\[::1\]):\d/i.test(href) ? `http://${href}` : href.startsWith('//') ? `https:${href}` : href
  try { const url = new URL(value); return /^https?:$/.test(url.protocol) ? url.href : null } catch { return null }
}

/** Markdown encodes backslashes; file URIs encode spaces and Unicode. Decode exactly once. */
export function localFilePath(href: string): string | null {
  let value = href
  if (webHref(value)) return null
  if (/^file:/i.test(value)) {
    try {
      const url = new URL(value)
      if (url.hostname && url.hostname !== 'localhost') return null
      value = url.pathname + url.hash
    } catch { return null }
  } else if (value.startsWith('#') || value.startsWith('//') || (/^[a-z][\w+.-]*:/i.test(value) && !WINDOWS_PATH.test(value))) return null
  try { value = decodeURIComponent(value) } catch { /* Literal percent in a filename. */ }
  return value.replace(/^\/(?=[a-z]:[\\/])/i, '')
}

// xterm's provider joins wrapped lines. Quoted paths and standalone Windows paths can include spaces.
export const terminalFileRegex = /(?:file:\/\/\/[^\s<>"'`]+|"(?:[a-z]:[\\/]|\.{1,2}[\\/])[^"\r\n]+"|'(?:[a-z]:[\\/]|\.{1,2}[\\/])[^'\r\n]+'|[a-z]:[\\/][^<>"'`|?*\r\n]*?\.[a-z0-9]{1,10}(?::\d+(?::\d+)?|#L\d+)?(?=\s*$|[)\],;])|(?:[a-z]:[\\/]|\.{1,2}[\\/])[^\s<>"'`|?*]+|(?:[\p{L}\p{N}_@.-]+[\\/])*[\p{L}\p{N}_@.-]+\.[a-z0-9]{1,10}(?::\d+|#L\d+)?)/iu
