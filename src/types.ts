export interface WorkspaceStep {
  name: string
  path: string
  /**
   * Omitted = HTML in an iframe, formatted Markdown, or an image preview,
   * selected by file extension. `compare3d` = a Compare3DManifest JSON and
   * the step renders the side-by-side 3D viewer instead.
   */
  viewer?: 'compare3d'
}

export interface WorkspaceEntity {
  id: string
  title: string
  description: string
  /** Optional project emblem, relative to this entity's folder. */
  icon?: string
  type: 'standalone' | 'group'
  category: string
  created: string
  /** Last day an agent touched this entity; dashboard sorts/archives by it. */
  updated?: string
  folder: string
  steps: WorkspaceStep[]
  /** Tab to open for a card link without an explicit step; otherwise use latest. */
  defaultStep?: number
  status: 'active' | 'done' | 'archived'
  pinned?: boolean
  /** Starter examples remain visible until explicitly archived. */
  sample?: boolean
  /** Project card (id) this card belongs to: it is shown on that project's page instead of the home grid. */
  parent?: string
  /** Shown as this category of its project's Assets screen ("badges") instead of among the project's cards. */
  assetCategory?: string
  /** Pictures (relative to the folder) shown on that Assets category's card. */
  assetPreviews?: string[]
  /** A game project outside the Workshop that the user chose to include. */
  project?: { path: string; kind: string; version: string | null; recipe?: import('./desktop/types').BuildRecipe }
  /** Work tracked on this card; see desktop/service/tasks.mjs for the state rules. */
  task?: WorkspaceTask
}

export type TaskState = 'ready' | 'working' | 'review' | 'verified' | 'approved'

export interface TaskEvidence {
  id: string
  text: string
  kind: 'game' | 'check' | 'image' | 'build'
  at: string
  /** A file that shows the result: absolute, or relative to the project (or the Workshop). */
  path?: string
  build?: string
  source?: string
}

export interface WorkspaceTask {
  state: TaskState
  goal: string
  criteria: { text: string; done: boolean }[]
  /** The chosen reference: a file path or a link. */
  reference: string
  /** Role id from Settings → Roles, or empty. */
  owner: string
  /** `game` tasks are verified in the game; `other` tasks get a plain verification. */
  kind: 'game' | 'other'
  /** Project card the work happens in; chats start in its folder. */
  projectId: string
  files: string[]
  chats: { id: string; name: string; agent: string }[]
  evidence: TaskEvidence[]
  /** Marked-up screenshots sent to chats; not evidence. */
  feedback?: { id: string; image: string; source: string; note: string; at: string; chat?: string }[]
  /** Only ever set by the user, and cleared whenever the task leaves the approved state. */
  approval: { at: string; by: 'user'; evidence: string[] } | null
  history: { at: string; from: TaskState; to: TaskState; by: 'user' | 'chat'; note?: string }[]
}

export interface WorkspaceState {
  entities: WorkspaceEntity[]
}

/* ─── 3D comparison steps ─────────────────────────────────────────────────
   A manifest lives inside the entity folder next to a models/ directory. Paths
   in `file` are relative to the manifest. Model binaries stay local (gitignored,
   they run to tens of MB) — the manifest and the card are what get versioned. */

export interface Compare3DModel {
  /** Path to the .glb, relative to the manifest file. */
  file: string
  /** Shown above the pane — the generator name and version. */
  label: string
  /** Logo shown next to the label, relative to the manifest file. */
  logo?: string
  /** Optional second line: version, settings, generation time. */
  note?: string
  /** Optional colour for the pane label. */
  accent?: string
  /** Extra yaw in degrees, for exports that come out facing the wrong way. */
  rotationY?: number
  /**
   * Cover name shown instead of `label` while Redact is on. For models under
   * embargo: the card is filmed with the alias up, and the toggle reveals the
   * real name for the user's own use.
   */
  alias?: string
}

export interface Compare3DTest {
  id: string
  name: string
  /** `lowpoly` opens on the wireframe and hides texture-channel modes. */
  kind: 'lowpoly' | 'highpoly'
  /** Overrides the per-kind default opening mode. */
  defaultMode?: 'wire' | 'quads' | 'solid' | 'normals' | 'pbr' | 'albedo' | 'normalMap' | 'rough' | 'metal'
  note?: string
  /**
   * The reference image every model in this test was generated from, relative
   * to the manifest. Rendered as a thumbnail in the bar and full size on click
   * — without it there is no way to judge a result against its input.
   */
  input?: string
  models: Compare3DModel[]
}

export interface Compare3DManifest {
  title?: string
  tests: Compare3DTest[]
}
