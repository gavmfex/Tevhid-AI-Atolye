import type { AssetPicture, AssetRecord } from './projectData'

export type PictureGroup = 'konsept' | 'oyun' | 'detay'
export const PICTURE_GROUPS: [PictureGroup, string][] = [['konsept', 'Concept'], ['oyun', 'Game appearance'], ['detay', 'Details']]

const plain = (value: string) => value.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '')

/** New records can name their group; older records keep their kinds and are inferred without mutation. */
export function pictureGroup(picture: AssetPicture): PictureGroup {
  if (['konsept', 'oyun', 'detay'].includes(picture.kind)) return picture.kind as PictureGroup
  if (picture.kind === 'yakin') return 'detay'
  const text = plain(`${picture.src} ${picture.name}`)
  if (picture.kind === 'referans' && /firca|desen|doku|texture|pattern/.test(text)) return 'detay'
  if (/konsept|concept|tasarim|referans/.test(text)) return 'konsept'
  if (/yakin|close.?up|detail|detay|(?:^|[\s/_-])(?:kapi|pencere|rahle|sembol|lamba|parca)(?:[\s/_.-]|$)/.test(text) && !/on.sag|genel|cephe|oyun.kamera/.test(text)) return 'detay'
  if (picture.kind === 'referans') return 'konsept'
  return 'oyun'
}

/** The recorded concept cover wins; otherwise prefer an approved concept, then a front-right model. */
export function initialPicture(asset: Pick<AssetRecord, 'pictures' | 'cover'>): number {
  const pictures = asset.pictures
  const concepts = pictures.map((picture, index) => ({ picture, index })).filter(({ picture }) => pictureGroup(picture) === 'konsept')
  if (concepts.length) return (concepts.find(({ picture }) => picture.src === asset.cover)
    || concepts.find(({ picture }) => picture.kind === 'konsept' && /onayli|approved/.test(plain(picture.name)))
    || concepts.find(({ picture }) => picture.kind === 'konsept')
    || concepts.find(({ picture }) => /onayli|approved/.test(plain(picture.name))) || concepts[0]).index
  const front = pictures.findIndex(picture => /on[\s_-]*sag|front[\s_-]*right/.test(plain(`${picture.src} ${picture.name}`)))
  if (front >= 0) return front
  const cover = pictures.findIndex(picture => picture.src === asset.cover)
  return cover >= 0 ? cover : 0
}

type CoverAsset = Pick<AssetRecord, 'pictures' | 'cover' | 'coverMode'>

/** Covers can identify a model revision; the detail viewer still opens the concept first. */
export function conceptCover(asset: CoverAsset, peers: CoverAsset[] = [asset]): string | null {
  const preferred = asset.pictures[initialPicture(asset)]
  const isConcept = preferred && pictureGroup(preferred) === 'konsept'
  const shared = isConcept && peers.some(other => other !== asset && other.pictures.some(picture => pictureGroup(picture) === 'konsept' && picture.src === preferred.src))
  const models = asset.pictures.filter(picture => pictureGroup(picture) !== 'konsept' && pictureGroup(picture) !== 'detay'
    && !/unity|oyun.kamera/.test(plain(`${picture.src} ${picture.name}`))
    && (picture.kind === 'model' || /blender|on[\s_-]*sag|front[\s_-]*right|3\s*\/\s*4/.test(plain(`${picture.src} ${picture.name}`))))
  const model = models.find(picture => picture.src === asset.cover) || models[0]
  if (isConcept && asset.coverMode !== 'model' && (!shared || asset.coverMode === 'konsept' || !model)) return preferred.src
  if (model) return model.src
  if (asset.coverMode === 'model') return null
  // An old far-away game screenshot must not silently become a building's cover.
  return asset.cover && !/unity|oyun.kamera/.test(plain(asset.cover)) ? asset.cover : null
}

/** Match pale concept backgrounds; transparent model renders retain the cream fallback. */
export function matchCoverBackground(image: HTMLImageElement) {
  try {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return
    context.drawImage(image, 0, 0, 1, 1, 0, 0, 1, 1)
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
    if (a > 240 && r >= 180 && g >= 160 && b >= 130 && r >= g && g >= b && r - b < 90) image.parentElement?.style.setProperty('--building-bg', `rgb(${r},${g},${b})`)
  } catch { /* A missing or external image keeps the cream fallback. */ }
}
