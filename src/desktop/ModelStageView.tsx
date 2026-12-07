import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'

interface Props { url: string; ext: string }

export default function ModelStageView(props: Props) {
  return <ModelStage key={props.ext + ':' + props.url} {...props} />
}

function ModelStage({ url, ext }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    let live = true, viewer: { dispose: () => void } | null = null
    void import('./assetViewer').then(async ({ ModelViewer }) => {
      if (!live || !host.current) return
      const made = new ModelViewer(host.current, () => {}); viewer = made
      await made.load(url, ext)
      if (live) setStatus('ready')
    }).catch(() => {
      if (!live) return
      viewer?.dispose()
      viewer = null
      setStatus('failed')
    })
    return () => { live = false; viewer?.dispose() }
  }, [url, ext])
  return status === 'failed' ? <p className="ph-note bad" role="alert">{t('This model could not be opened.')}</p> : <div className="ph-model" ref={host} aria-busy={status === 'loading'} aria-label={t('A 3D model you can turn')} />
}
