import { useState, type CSSProperties, type KeyboardEvent } from 'react'
import { accentColors, appearances, appearancePalette, resolveAppearance, type ChatStyle, type ThemeConfig } from '../appearance'
import { isHex, isPalette } from '../theme-engine'
import type { Settings } from './types'

/** Each selection saves all resolved axes, so legacy defaults cannot move another selection. */
export default function ThemeSettings({ settings, change }: { settings: Settings; change: (patch: Partial<Settings>) => Promise<void> }) {
  const current = resolveAppearance(settings)
  const [busy, setBusy] = useState(false)
  const [colorText, setColorText] = useState<string | null>(null)
  const select = async (patch: ThemeConfig) => {
    if (busy) return
    const next = resolveAppearance({ ...current, ...patch })
    setBusy(true)
    try { await change(next) } finally { setBusy(false) }
  }
  const selectAppearance = (appearance: ThemeConfig['appearance']) => select(appearance === 'mercan' && current.appearance !== 'mercan'
    ? { appearance, accentColor: '#ff6748', chatStyle: 'kart' }
    : { appearance })
  // Saved personal colours stay available beside the one shared set.
  const colors = [...accentColors]
  for (const palette of Object.values(settings.palettes || {})) {
    if (isPalette(palette) && !colors.some(item => item.color === palette.colors[0].toLowerCase())) {
      colors.push({ name: palette.name, color: palette.colors[0].toLowerCase() })
    }
  }
  if (!colors.some(item => item.color === current.accentColor)) colors.push({ name: 'Mevcut renk', color: current.accentColor })

  return <div className="theme-settings unified-theme-settings" aria-busy={busy}>
    <div className="reading-theme-intro"><strong>Görünüm</strong><p>Çalışma alanının çizgilerini ve yazı biçimini seç.</p></div>
    <div className="appearance-picker" role="radiogroup" aria-label="Görünüm" onKeyDown={radioKeys}>
      {appearances.map(item => <button key={item.id} className="appearance-option" role="radio" aria-checked={current.appearance === item.id} tabIndex={current.appearance === item.id ? 0 : -1} disabled={busy} onClick={() => void selectAppearance(item.id)}>
        <span className="appearance-mini" data-preview={item.id} style={previewStyle({ ...current, appearance: item.id, ...(item.id === 'mercan' && current.appearance !== 'mercan' ? { accentColor: '#ff6748' } : {}) })} aria-hidden="true"><i /><span><b>{item.id === 'terminal' ? '>_' : 'Aa'}</b><span className="appearance-mini-lines" /><em /></span></span>
        <span><b>{item.name}</b><small>{item.note}</small></span><em aria-hidden="true">{current.appearance === item.id ? '✓' : ''}</em>
      </button>)}
    </div>
    <div className="reading-theme-intro"><strong>Gece / Gündüz</strong><p>Menüler, sohbetler, kartlar ve pencereler seçtiğin moda uyum sağlar.</p></div>
    <div className="scheme-picker" role="radiogroup" aria-label="Gece / Gündüz" onKeyDown={radioKeys}>
      {([{ id: 'dark', name: 'Gece' }, { id: 'light', name: 'Gündüz' }] as const).map(item => <button key={item.id} role="radio" aria-checked={current.colorScheme === item.id} tabIndex={current.colorScheme === item.id ? 0 : -1} disabled={busy} onClick={() => void select({ colorScheme: item.id })}><i data-scheme={item.id} aria-hidden="true" />{item.name}<b aria-hidden="true">{current.colorScheme === item.id ? '✓' : ''}</b></button>)}
    </div>
    <div className="reading-theme-intro"><strong>Renk</strong><p>Başlık, düğme ve seçim vurguları; bütün görünümlerde aynı renk seçimi.</p></div>
    <div className="accent-picker" role="radiogroup" aria-label="Renk" onKeyDown={radioKeys}>
      {colors.map(item => <button key={item.color} role="radio" aria-checked={current.accentColor === item.color} tabIndex={current.accentColor === item.color ? 0 : -1} disabled={busy} onClick={() => void select({ accentColor: item.color })}><i style={{ background: item.color }} aria-hidden="true" /><span>{item.name}</span><b aria-hidden="true">{current.accentColor === item.color ? '✓' : ''}</b></button>)}
    </div>
    <label className="custom-accent"><span>Özel renk</span><input type="color" aria-label="Özel renk" value={current.accentColor} disabled={busy} onChange={event => void select({ accentColor: event.target.value })} /><input aria-label="Renk kodu" value={colorText ?? current.accentColor} maxLength={7} spellCheck={false} disabled={busy} onBlur={() => setColorText(null)} onChange={event => {
      const value = event.target.value; setColorText(value)
      if (isHex(value)) void select({ accentColor: value })
    }} /></label>
    <div className="reading-theme-intro"><strong>Sohbet yazıları</strong><p>Kart veya Akış seçimin görünüm ve renkten bağımsızdır.</p></div>
    <div className="chat-style-picker" role="radiogroup" aria-label="Sohbet yazıları" onKeyDown={radioKeys}>
      {chatStyles.map(item => <button key={item.id} role="radio" aria-checked={current.chatStyle === item.id} tabIndex={current.chatStyle === item.id ? 0 : -1} disabled={busy} className={current.chatStyle === item.id ? 'selected' : ''} onClick={() => void select({ chatStyle: item.id })}>
        <span className={`chat-style-preview ${item.id}`} aria-hidden="true"><span><i /><i /><i /></span><em /></span><b>{item.name}{current.chatStyle === item.id ? ' ✓' : ''}</b><small>{item.note}</small>
      </button>)}
    </div>
  </div>
}

const chatStyles: { id: ChatStyle; name: string; note: string }[] = [
  { id: 'kart', name: 'Kart', note: 'Yanıtlar çerçeveli kartlarda.' },
  { id: 'akis', name: 'Akış', note: 'Yanıtlar doğrudan zeminde.' },
]

function radioKeys(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'))
  if (!buttons.length) return
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (at + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) + buttons.length) % buttons.length
  event.preventDefault(); buttons[index]?.focus(); buttons[index]?.click()
}

function previewStyle(config: ThemeConfig): CSSProperties {
  const tokens = appearancePalette(config).tokens!
  return { '--preview-page': tokens['--page'], '--preview-card': tokens['--card'], '--preview-rail': tokens['--rail'], '--preview-line': tokens['--line'], '--preview-ink': tokens['--ink'], '--preview-accent': tokens['--accent'], '--preview-fill': tokens['--accent-fill'], '--preview-radius': tokens['--studio-radius'], '--preview-font': tokens['--font-body'] } as CSSProperties
}
