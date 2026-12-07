import type { CSSProperties } from 'react'
import { emojiPicture, useActiveEmojiSet, type EmojiPicture } from './emojiSet'
import './emoji-icon.css'

/** The picture alone. A tinted picture is a mask filled with a theme colour, so it follows light
 *  and dark themes; any other picture keeps its own colours. */
export function EmojiArt({ picture, className = 'app-emoji-art' }: { picture: EmojiPicture; className?: string }) {
  if (picture.color) return <span className={`${className} emoji-tinted`} aria-hidden="true" style={{ '--emoji-mask': `url("${picture.url}")`, '--emoji-color': `var(--${picture.color}, var(--accent))` } as CSSProperties} />
  return <img className={className} src={picture.url} alt="" aria-hidden="true" draggable={false} loading="lazy" />
}

/** An emoji in a chat message: the active set's picture, or the emoji itself when the set has none.
 *  The emoji stays in the text (transparent) so it is read aloud, shown as a tooltip and copied. */
export default function AppEmoji({ emoji }: { emoji: string }) {
  const picture = emojiPicture(useActiveEmojiSet(), emoji)
  if (!picture) return <>{emoji}</>
  return <span className="app-emoji" data-emoji={emoji} role="img" aria-label={emoji} title={emoji}><EmojiArt picture={picture} /><span className="app-emoji-char">{emoji}</span></span>
}
