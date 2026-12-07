// The gallery's three.js side: one shared WebGL renderer for both the orbit viewer and the 3D
// thumbnails, model loading (glTF/GLB, FBX, OBJ) through the content server, budget facts
// (triangles, vertices, materials, textures, bones, bounds) and animation clips. Adapted from
// Genex Desktop (MIT, see THIRD_PARTY_NOTICES.md): src/renderer/asset-model-viewer.js (stage,
// framing, disposal, clip control) and src/renderer/panels/AssetThumbnail.tsx (render once, snapshot).
//
// GPU care for small cards (GT 730): one context for the whole app, released after a short idle;
// thumbnails are drawn one at a time at 1× and never while the viewer is open; the viewer draws only
// while something moves (orbit damping or a playing clip) and at most 1.5× device pixels.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

export interface ModelClip { name: string; duration: number }
export interface ModelStats {
  triangles: number; vertices: number; meshes: number; materials: string[]; textures: number; largestTexture: number
  bones: number; skinned: boolean; size: [number, number, number]; missing: string[]
}
export interface LoadedModel { clips: ModelClip[]; stats: ModelStats }

const IDLE_RELEASE_MS = 20000
const TEXTURE_WAIT_MS = 15000
const TIME_REPORT_MS = 100
const MAX_STEP_S = 0.1

// ── One renderer for the app ──
interface Shared { renderer: THREE.WebGLRenderer; env: THREE.Texture; users: number; lost: boolean; timer?: ReturnType<typeof setTimeout> }
let shared: Shared | null = null

function acquire(): Shared {
  if (shared && !shared.lost) { clearTimeout(shared.timer); shared.users++; return shared }
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.setClearColor(0x000000, 0)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.domElement.className = 'gallery-gl'
  const room = new RoomEnvironment(), pmrem = new THREE.PMREMGenerator(renderer)
  const env = pmrem.fromScene(room, 0.04).texture
  room.dispose(); pmrem.dispose()
  const value: Shared = { renderer, env, users: 1, lost: false }
  renderer.domElement.addEventListener('webglcontextlost', event => { event.preventDefault(); value.lost = true; if (shared === value) shared = null })
  shared = value
  return value
}

function release(value: Shared) {
  if (--value.users > 0) return
  const free = () => {
    if (value.users > 0) return
    if (shared === value) shared = null
    value.env.dispose(); value.renderer.dispose(); value.renderer.forceContextLoss(); value.renderer.domElement.remove()
  }
  if (value.lost) free(); else value.timer = setTimeout(free, IDLE_RELEASE_MS)
}

// Thumbnails wait while the viewer owns the canvas.
let viewerOpen: Promise<void> | null = null
let closeViewer: (() => void) | null = null

// ── Loading ──
const materialsOf = (node: THREE.Object3D) => { const material = (node as THREE.Mesh).material; return (Array.isArray(material) ? material : [material]).filter(Boolean) as THREE.Material[] }

/** Free an object's geometry, materials and textures. */
function disposeObject(root: THREE.Object3D | null) {
  root?.traverse(node => {
    (node as THREE.Mesh).geometry?.dispose()
    for (const material of materialsOf(node)) {
      for (const value of Object.values(material)) if ((value as THREE.Texture | null)?.isTexture) (value as THREE.Texture).dispose()
      material.dispose()
    }
  })
}

/** Friendlier words for the decoders the app's content policy cannot run. */
function explain(error: unknown): Error {
  const text = error instanceof Error ? error.message : String(error)
  if (/DRACOLoader/.test(text)) return new Error('draco')
  if (/Meshopt/i.test(text)) return new Error('meshopt')
  if (/KTX2/.test(text)) return new Error('ktx2')
  return error instanceof Error ? error : new Error(text)
}

async function loadObject(url: string, ext: string): Promise<{ root: THREE.Object3D; clips: THREE.AnimationClip[]; missing: string[] }> {
  const missing: string[] = []
  const manager = new THREE.LoadingManager()
  let done!: () => void
  const settled = new Promise<void>(resolve => { done = resolve })
  manager.onLoad = () => done()
  // A texture that is not beside the model is reported, not fatal.
  manager.onError = item => { missing.push(decodeURIComponent(item.split(/[\\/]/).pop() || item)); }
  manager.addHandler(/\.tga$/i, new TGALoader(manager))
  let root: THREE.Object3D, clips: THREE.AnimationClip[] = []
  try {
    if (ext === 'glb' || ext === 'gltf') { const gltf = await new GLTFLoader(manager).loadAsync(url); root = gltf.scene; clips = gltf.animations }
    else if (ext === 'fbx') { root = await new FBXLoader(manager).loadAsync(url); clips = root.animations || [] }
    else if (ext === 'obj') root = await new OBJLoader(manager).loadAsync(url)
    else throw new Error('format')
  } catch (error) { throw explain(error) }
  // Textures an FBX or OBJ names arrive after the model itself.
  await Promise.race([settled, new Promise(resolve => setTimeout(resolve, TEXTURE_WAIT_MS))])
  return { root, clips, missing: missing.filter(name => !url.endsWith(encodeURIComponent(name))) }
}

function measure(root: THREE.Object3D, missing: string[]): ModelStats {
  let triangles = 0, vertices = 0, meshes = 0, bones = 0, skinned = false, largestTexture = 0
  const materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>()
  root.updateMatrixWorld(true)
  root.traverse(node => {
    if ((node as THREE.Bone).isBone) bones++
    const mesh = node as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    meshes++
    if ((node as THREE.SkinnedMesh).isSkinnedMesh) skinned = true
    const position = mesh.geometry.attributes.position
    const instances = (node as THREE.InstancedMesh).isInstancedMesh ? (node as THREE.InstancedMesh).count : 1
    triangles += Math.floor((mesh.geometry.index?.count ?? position?.count ?? 0) / 3) * instances
    vertices += (position?.count ?? 0) * instances
    for (const material of materialsOf(node)) {
      materials.add(material)
      for (const value of Object.values(material)) if ((value as THREE.Texture | null)?.isTexture) textures.add(value as THREE.Texture)
    }
  })
  for (const texture of textures) { const image = texture.image as { width?: number; height?: number } | undefined; largestTexture = Math.max(largestTexture, image?.width || 0, image?.height || 0) }
  const box = new THREE.Box3().setFromObject(root, true)
  const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3())
  return { triangles, vertices, meshes, materials: [...materials].map((material, index) => material.name || `#${index + 1}`), textures: textures.size, largestTexture, bones, skinned, size: [size.x, size.y, size.z], missing: [...new Set(missing)] }
}

function stage(env: THREE.Texture) {
  const scene = new THREE.Scene()
  scene.environment = env
  scene.environmentIntensity = 0.55
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 0.7))
  const light = new THREE.DirectionalLight(0xffffff, 1.5)
  light.position.set(3, 5, 4)
  scene.add(light)
  return scene
}

/** How far back the camera must stand, looking at `center`, to see every corner of the box. */
function framingDistance(camera: THREE.PerspectiveCamera, box: THREE.Box3, center: THREE.Vector3) {
  const inverse = camera.quaternion.clone().invert(), tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), tanH = tanV * camera.aspect
  let distance = 0
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const point = new THREE.Vector3(x, y, z).sub(center).applyQuaternion(inverse)
    distance = Math.max(distance, Math.abs(point.y) / tanV + point.z, Math.abs(point.x) / tanH + point.z)
  }
  return distance
}

/** Face the object three-quarters on and stand back far enough; returns its radius. */
function frame(root: THREE.Object3D, camera: THREE.PerspectiveCamera, controls?: OrbitControls) {
  const box = new THREE.Box3().setFromObject(root, true)
  if (box.isEmpty()) return 1
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3())
  const radius = Math.max(size.x, size.y, size.z, 0.001)
  const direction = new THREE.Vector3(1, 0.65, 1.3).normalize()
  camera.position.copy(center).add(direction); camera.lookAt(center)
  const distance = Math.max(framingDistance(camera, box, center) * 1.12, radius * 0.1)
  camera.position.copy(center).addScaledVector(direction, distance)
  camera.near = Math.max(radius / 10000, 0.00001); camera.far = Math.max(radius * 1000, distance * 10)
  camera.updateProjectionMatrix()
  if (controls) { controls.target.copy(center); controls.minDistance = radius * 0.05; controls.maxDistance = radius * 100; controls.update() }
  return radius
}

// ── Thumbnails ──
export interface ModelThumb { image: string; clips: number; triangles: number }

/** A model drawn once at `width`×`height` (1×), snapshotted, and thrown away. */
export async function modelThumbnail(url: string, ext: string, width: number, height: number, signal: AbortSignal): Promise<ModelThumb> {
  while (viewerOpen) await viewerOpen
  signal.throwIfAborted()
  const holder = acquire()
  let root: THREE.Object3D | null = null, mixer: THREE.AnimationMixer | null = null
  try {
    const loaded = await loadObject(url, ext)
    root = loaded.root
    signal.throwIfAborted()
    while (viewerOpen) await viewerOpen
    const scene = stage(holder.env)
    scene.add(root)
    if (loaded.clips[0]) { mixer = new THREE.AnimationMixer(root); mixer.clipAction(loaded.clips[0]).play(); mixer.update(Math.min(loaded.clips[0].duration * 0.25, 1)) }
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.01, 1000)
    frame(root, camera)
    const { renderer } = holder
    renderer.setPixelRatio(1); renderer.setSize(width, height, false)
    renderer.render(scene, camera)
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height
    canvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0, width, height)
    const stats = measure(root, loaded.missing)
    return { image: canvas.toDataURL('image/webp', 0.82), clips: loaded.clips.length, triangles: stats.triangles }
  } finally {
    if (mixer && root) { mixer.stopAllAction(); mixer.uncacheRoot(root) }
    disposeObject(root)
    release(holder)
  }
}

// ── The orbit viewer ──
export class ModelViewer {
  private holder = acquire()
  private scene = stage(this.holder.env)
  private camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000)
  private controls: OrbitControls
  private resize: ResizeObserver
  private root: THREE.Object3D | null = null
  private grid: THREE.GridHelper | null = null
  private mixer: THREE.AnimationMixer | null = null
  private action: THREE.AnimationAction | null = null
  private clips: THREE.AnimationClip[] = []
  private raf = 0
  private last = 0
  private reported = 0
  private disposed = false
  playing = false
  speed = 1
  private onTime: (seconds: number) => void

  constructor(host: HTMLElement, onTime: (seconds: number) => void) {
    this.onTime = onTime
    if (!viewerOpen) viewerOpen = new Promise(resolve => { closeViewer = resolve })
    const { renderer } = this.holder
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    renderer.domElement.tabIndex = 0
    host.append(renderer.domElement)
    this.controls = new OrbitControls(this.camera, renderer.domElement)
    this.controls.enableDamping = true
    this.controls.addEventListener('change', this.request)
    this.resize = new ResizeObserver(() => {
      const w = host.clientWidth, h = host.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.request()
    })
    this.resize.observe(host)
  }

  async load(url: string, ext: string): Promise<LoadedModel> {
    const loaded = await loadObject(url, ext)
    if (this.disposed) { disposeObject(loaded.root); throw new Error('closed') }
    this.root = loaded.root; this.clips = loaded.clips
    this.scene.add(this.root)
    this.mixer = new THREE.AnimationMixer(this.root)
    const stats = measure(this.root, loaded.missing)
    const radius = frame(this.root, this.camera, this.controls)
    // A faint floor grid at the model's feet, for a sense of size.
    const box = new THREE.Box3().setFromObject(this.root, true)
    if (!box.isEmpty()) {
      this.grid = new THREE.GridHelper(radius * 3, 12, 0x555555, 0x2c2c2c)
      this.grid.position.set((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2)
      const material = this.grid.material as THREE.Material; material.transparent = true; material.opacity = 0.55
      this.scene.add(this.grid)
    }
    this.request()
    return { clips: loaded.clips.map((clip, index) => ({ name: clip.name || `#${index + 1}`, duration: clip.duration })), stats }
  }

  /** Starts clip `index` from its beginning (playing), or shows the rest pose for -1. */
  select(index: number) {
    if (!this.mixer) return
    this.mixer.stopAllAction()
    this.action = index >= 0 && this.clips[index] ? this.mixer.clipAction(this.clips[index]) : null
    this.action?.reset().play()
    this.mixer.update(0)
    this.playing = !!this.action
    this.onTime(0); this.request()
  }
  play(value: boolean) { this.playing = value && !!this.action; this.request() }
  seek(seconds: number) { if (!this.action || !this.mixer) return; this.action.time = seconds; this.mixer.update(0); this.onTime(seconds); this.request() }
  setSpeed(value: number) { this.speed = value }
  fit() { if (this.root) { frame(this.root, this.camera, this.controls); this.request() } }
  /** The view as it is on screen now, as a PNG: drawn and copied in one go, as the canvas keeps no drawing buffer. */
  snapshot(): Promise<Blob> {
    const { renderer } = this.holder
    renderer.render(this.scene, this.camera)
    const source = renderer.domElement, canvas = document.createElement('canvas')
    canvas.width = source.width; canvas.height = source.height
    canvas.getContext('2d')!.drawImage(source, 0, 0)
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('snapshot')), 'image/png'))
  }

  private request = () => { if (!this.raf && !this.disposed) this.raf = requestAnimationFrame(this.draw) }
  private draw = (now: number) => {
    this.raf = 0
    const delta = this.last ? Math.min((now - this.last) / 1000, MAX_STEP_S) : 0
    let moving = this.controls.update(delta)
    if (this.mixer && this.action && this.playing) {
      this.mixer.update(delta * this.speed); moving = true
      if (now - this.reported > TIME_REPORT_MS) { this.reported = now; this.onTime(this.action.time) }
    }
    this.holder.renderer.render(this.scene, this.camera)
    this.last = moving ? now : 0
    if (moving) this.request()
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.resize.disconnect()
    this.controls.removeEventListener('change', this.request)
    this.controls.dispose()
    this.mixer?.stopAllAction()
    if (this.root) this.mixer?.uncacheRoot(this.root)
    disposeObject(this.root)
    if (this.grid) { this.grid.geometry.dispose(); (this.grid.material as THREE.Material).dispose() }
    this.holder.renderer.domElement.remove()
    release(this.holder)
    closeViewer?.(); viewerOpen = null; closeViewer = null
  }
}
