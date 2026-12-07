import { useState } from 'react'
import ChatImage from './ChatImage'
import type { Revision } from './revisionText'
import { t } from '../i18n'

/**
 * One image revision in a sent message: the marked image (click to enlarge), a small switch to the
 * untouched source, the image name and the numbered notes. The long paths stay in the text the agent reads.
 */
export default function RevisionCard({ revision }: { revision: Revision }) {
  const [showSource, setShowSource] = useState(false)
  return <figure className="chat-revision" aria-label={t('Image revision: {name}', { name: revision.name })}>
    <ChatImage src={showSource && revision.source ? revision.source : revision.marked} alt={revision.name} bare />
    <figcaption>
      <div className="chat-revision-head">
        <b title={revision.name}>{revision.name}</b>
        {revision.source && <button type="button" aria-pressed={showSource} onClick={() => setShowSource(value => !value)}>{showSource ? t('Show the marked image') : t('Show the source image')}</button>}
      </div>
      {revision.notes.length > 0 && <ul className="chat-revision-notes">{revision.notes.map((line, index) => {
        const numbered = /^(\d+)\.\s+(.*)$/.exec(line)
        return <li key={index} className={numbered ? 'numbered' : ''}>{numbered ? <><span className="chat-revision-number">{numbered[1]}</span><span>{numbered[2]}</span></> : line}</li>
      })}</ul>}
    </figcaption>
  </figure>
}
