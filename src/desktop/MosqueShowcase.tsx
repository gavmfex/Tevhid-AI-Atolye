import { useState } from 'react'
import { t } from '../i18n'
import { Icon } from './Icons'
import AssetImagePreview from './AssetImagePreview'
import ModelStageView from './ModelStageView'
import { versionLabel } from './buildingRecords'
import type { BuildingVersion, BuildingView } from './projectData'
import './mosque-showcase.css'

function mediaGroup(view: BuildingView) {
  if (view.kind === 'konsept') return 'concept'
  if (['oyun', 'yakin', 'aci'].includes(view.kind) && !/blender/i.test(view.name)) return 'scene'
  return 'reference'
}

const goTo = (hash: string) => { window.location.hash = hash }

interface Props {
  version: BuildingVersion
  model?: string | null
  file: (path: string) => string | null
  filePath?: (path: string) => string
  chosen?: BuildingView
  modelSelected?: boolean
  modelLink: string
  versionLink?: string
  viewLink: (id: string) => string
}

export default function MosqueShowcase({ version, model, file, filePath, chosen, modelSelected = false, modelLink, versionLink, viewLink }: Props) {
  const scenes = version.views.filter(view => mediaGroup(view) === 'scene')
  const sketches = version.views.filter(view => mediaGroup(view) === 'concept')
  const references = version.views.filter(view => mediaGroup(view) === 'reference')
  const game = scenes.find(view => view.kind === 'oyun') ?? scenes[0]
  const close = scenes.find(view => view.kind === 'yakin')
  const ext = model?.split('.').pop()?.toLowerCase()
  const modelUrl = model && ext && ['fbx', 'glb', 'gltf', 'obj'].includes(ext) ? file(model) : null
  const view = chosen ?? game ?? sketches[0] ?? references[0]
  const modelOpen = modelSelected || (!view && !!modelUrl)
  const [enlarged, setEnlarged] = useState<BuildingView | null>(null)
  const [failed, setFailed] = useState<Set<string>>(() => new Set())
  const current = !modelOpen && view ? mediaGroup(view) : undefined
  const near = current === 'scene' && close !== view ? close : undefined
  const group = current === 'concept' ? sketches : current === 'reference' ? references : scenes
  const others = group.filter(v => v !== view && v !== near)
  const show = (next: BuildingView) => goTo(viewLink(next.id))
  const picture = (shot: BuildingView, cropped = false) => failed.has(shot.src)
    ? <span className="bl-no-photo">{t('No image')}</span>
    : <img src={file(shot.src) ?? undefined} className={cropped ? 'mosque-game-crop' : undefined} alt={shot.name} onError={() => setFailed(previous => new Set(previous).add(shot.src))} />
  return <section className="mosque-showcase bl-pane" aria-label={t('Preview')}>
    <header className="mosque-heading"><div><h2>{version.name}</h2><p>{versionLabel(version)}</p></div>
      {versionLink && <a className="ph-ghost" href={versionLink}>{t('Open version')}<Icon name="arrow" size={13} /></a>}
    </header>
    <div className="mosque-tabs" role="group" aria-label={t('View')}>
      {game && <button type="button" aria-pressed={current === 'scene'} onClick={() => show(game)}>{t(/unity/i.test(game.name) ? 'Unity appearance' : 'Game appearance')}</button>}
      {sketches.length > 0 && <button type="button" className="mosque-concepts" aria-pressed={current === 'concept'} onClick={() => show(sketches[0])}>{t('Concept drawings')}</button>}
      {references.length > 0 && <button type="button" aria-pressed={current === 'reference'} onClick={() => show(references[0])}>{t('References and comparisons')}</button>}
      {modelUrl && <button type="button" className="mosque-model" aria-pressed={modelOpen} onClick={() => { window.location.hash = modelLink }}><Icon name="box" size={14} />{t('3D model')}</button>}
    </div>
    {modelOpen && modelUrl && ext
      ? <figure className="mosque-model-figure"><div className="mosque-model-stage"><ModelStageView key={modelUrl} ext={ext} url={modelUrl} /></div><figcaption>{version.name} · {t('Drag to turn · Wheel to zoom')}</figcaption></figure>
      : view ? <>
        <div className={'mosque-photos' + (near ? ' has-near' : '')}>
          <figure className="mosque-primary"><button type="button" className="bl-stage" aria-label={t('Enlarge image')} onClick={() => setEnlarged(view)}>{picture(view, view === game && view.kind === 'oyun' && version.coverFocus === 'right')}</button>
            <figcaption>{view.name}</figcaption>
          </figure>
          {near && <figure className="mosque-near"><button type="button" aria-label={t('Show close-up')} onClick={() => show(near)}>{picture(near)}</button><figcaption>{t('Close-up image')}</figcaption></figure>}
        </div>
        {others.length > 0 && <div className="mosque-other bl-view-list">{others.map(v =>
          <a href={viewLink(v.id)} data-destination={viewLink(v.id)} key={v.id}>{v.name}</a>)}</div>}
      </> : <p className="ph-note">{t('No image')}</p>}
    {enlarged && <AssetImagePreview images={version.views.flatMap(view => { const url = file(view.src); return url ? [{ url, title: view.name, path: filePath?.(view.src) }] : [] })} start={Math.max(0, version.views.findIndex(view => view === enlarged))} onClose={() => setEnlarged(null)} />}
  </section>
}
