# Third-party notices

Inherited components retain their original notices and licenses.

- Parts of the desktop interface are adapted from Genex Desktop
  (https://github.com/genex-games/genex-desktop, commit `235086f`), MIT License,
  Copyright (c) 2026 genex.games. Adapted: the visual shape language from
  `src/renderer/theme.css` (surface levels, 1px line separation, card, control and
  chip radii, overlay shadows) in `src/styles/tokens.css` and `src/desktop/*.css`;
  the message queue and steering (`pending-sends.ts`, `use-pending-sends.ts`,
  `QueuedMessage.tsx`, `engines/claude-steer.ts`, `docs/conversation-coordinator.md`)
  and the plan and question cards (`PlanQuestion.tsx`, `ChatQuestion.tsx`,
  `plan-review.ts`) in `src/desktop/ChatFlow.tsx`, `gui-chat.mjs` and
  `codex-driver.mjs`; the notification bell (`NotificationsMenu.tsx`,
  `notifications.ts`, `use-notifications.ts`) in `src/desktop/NotificationsMenu.tsx`,
  `src/desktop/notifications.ts` and `desktop/service/notifications.mjs`; the asset
  gallery and model viewer (`asset-model-viewer.js`, `AssetThumbnail.tsx`,
  `AssetPreview.tsx`, `AssetTile.tsx`, `AssetsCanvas.tsx`, `AudioStrip.tsx`,
  `audio-player.ts`, `ui/Lightbox.tsx`) in `src/desktop/AssetGallery.tsx`,
  `assetViewer.ts` and `galleryMedia.ts`; and the performance profile rules
  (`preview-profiler.ts`, `loop/performance.ts`, `loop/optimization.ts`,
  `OptimizationPanel.tsx`) in `desktop/service/perf.mjs` and `src/desktop/PerfPanel.tsx`;
  the task graph (`canvas-view.ts`, `run-steps.ts`, `RunGraph.tsx`,
  `run-graph/use-graph-camera.ts`, `run-graph/nodes.tsx`, `run-graph/gates.tsx`,
  `run-graph/chrome.tsx`) in `desktop/service/task-graph.mjs` and
  `src/desktop/TaskGraph.tsx`; and the learned skill changes (`shared/skill-edits.ts`,
  `main/self-changes.ts`, `shared/self-change-files.ts`, `edit-diff.ts`,
  `ui/ProposalsTable.tsx`, `ReviewPanel.tsx`, `LearningSummary.tsx`,
  `learning-parts.ts`) in `desktop/service/learning.mjs` and `src/desktop/Learning.tsx`.
  The Genex name and logo are not used.
- `src/assets/fonts/ZalandoSansSemiExpanded-variable.woff2` (Copyright 2025 The Zalando Sans Project Authors, Reserved Font Name "Zalando")
  and `Geist-variable.woff2` (Copyright 2024 The Geist Project Authors) are
  unmodified and distributed under the SIL Open Font License 1.1; the license
  texts are in `src/assets/fonts/`.
- The Windows NSIS template is adapted from Tauri 2.11.4
  (https://github.com/tauri-apps/tauri/tree/tauri-cli-v2.11.4), under the MIT license
  retained in `src-tauri/TAURI-LICENSE.txt`.
- JavaScript and Rust dependencies are recorded in their lockfiles. Their
  respective license files remain in the packaged dependency distributions.
- Codex, Claude Code, Kimi, Blender, Higgsfield, fal.ai and the referenced MCP
  servers are separate products. This template does not grant access to their
  accounts, models or services. Provider names and logos identify integrations.

This is an independent community project, not an official product of the
listed providers.

## Inherited Mr. Mak Workspace code

MIT License

Copyright (c) 2026 Mr. Mak Workspace contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Adapted Genex Desktop code

MIT License

Copyright (c) 2026 genex.games

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
