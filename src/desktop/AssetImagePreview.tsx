import { useState } from 'react'
import ImagePreview, { type PreviewImage } from '../components/ImagePreview'
import { t } from '../i18n'
import { api } from './client'
import { Icon } from './Icons'
import Annotator from './Annotator'
import { sendToChat } from './sendToChat'
import { recordFile, type AssetRecords, type RecordPage } from './projectData'

/** One recorded picture, with its real file available to reveal, copy, mark up or send. */
export function recordPreview(records: AssetRecords, page: RecordPage, source: string, title: string): PreviewImage {
  return {
    url: recordFile(records, page, source), title,
    path: `${records.folder.replace(/[\\/]+$/, '')}/${page.dir ? page.dir + '/' : ''}${source}`.replace(/\//g, '\\'),
  }
}

/** All asset enlargements use the Studio's existing image viewer and its existing annotation editor. */
export default function AssetImagePreview({ images, start = 0, onClose, onDelete }: {
  images: PreviewImage[]; start?: number; onClose: () => void; onDelete?: (image: PreviewImage) => void
}) {
  const [editing, setEditing] = useState<PreviewImage | null>(null)
  const [resume, setResume] = useState(start), [preparing, setPreparing] = useState(false), [error, setError] = useState('')
  const image = images[Math.min(Math.max(0, resume), images.length - 1)]
  if (!image) return null
  const edit = async (shot: PreviewImage) => {
    if (preparing) return
    setPreparing(true); setError('')
    try {
      const source = shot.path || (await api<{ path: string }>('/files/import-image', { url: new URL(shot.url, location.href).href })).path
      const index = images.findIndex(item => item.url === shot.url)
      if (index >= 0) setResume(index)
      setEditing({ ...shot, path: source })
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setPreparing(false) }
  }
  if (editing?.path) return <Annotator source={editing.path} label={editing.title} close={() => setEditing(null)} done={() => setEditing(null)} />
  return <ImagePreview url={image.url} title={image.title} path={image.path} images={images} start={resume} onClose={onClose} onEditImage={shot => { void edit(shot) }} actions={shot => <>
    {shot.path && <button type="button" onClick={() => sendToChat([shot.path!])}><Icon name="chats" size={15} />{t('Send to a chat…')}</button>}
    {onDelete && <button type="button" className="iv-icon" onClick={() => onDelete(shot)} aria-label={t('Delete for good')} title={t('Delete for good')}><Icon name="trash" size={16} /></button>}
    {preparing && <span role="status">{t('Preparing…')}</span>}{error && <span role="alert">{error}</span>}
  </>} />
}
