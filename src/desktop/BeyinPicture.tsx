import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import ImagePreview from '../components/ImagePreview'
import { api } from './client'
import { localFilePath } from './chatPaths'
import type { Preview } from './types'
import { t } from '../i18n'

// A picture Beyin names in the Beyin box (2026-12-08): the box showed only its name, so a status summary's renders
// before a question were never seen there. It loads through the same preview API as the full chat and opens full size.
export default function BeyinPicture({ src = '', alt = '' }: { src?: string; alt?: string }) {
  const local = src ? localFilePath(src) : null
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<HTMLElement | null>(null)
  const name = alt || local?.split(/[\\/]/).pop() || t('Image')
  useEffect(() => {
    let active = true
    if (local) api<Preview>(`/preview?path=${encodeURIComponent(local)}`).then(file => { if (active) { if (file.kind === 'image' && file.url) setUrl(file.url); else setFailed(true) } }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [local])
  if (!local || failed) return <span className="beyin-path">{name}</span>
  if (!url) return <span className="beyin-pic loading" role="status">{t('Loading…')}</span>
  return <>
    <button type="button" className="beyin-pic" onClick={event => setOpen(event.currentTarget)} title={t('Open image')} aria-label={`${t('Open image')}: ${name}`}><img src={url} alt={name} loading="lazy" decoding="async" /></button>
    {open && createPortal(<ImagePreview url={url} title={name} path={local} from={open} onClose={() => setOpen(null)} />, document.body)}
  </>
}
