import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { lazy, Suspense } from 'react'
import App from './App'
import { isDesktop } from './desktop/client'
import './theme'
import './i18n'
import './styles/tokens.css'
import './styles/global.css'
import './styles/theme-palettes.css'
import './styles/theme-light.css'
import './styles/theme-engine.css'
import './styles/reading-themes.css'
import './styles/chat-signatures.css'
import './styles/light-icons.css'
import './styles/terminal-theme.css'
import './styles/appearance.css'
import './styles/mode-surfaces.css'
import './styles/mercan-theme.css'

// This entrypoint mounts once; it is not a Fast Refresh component module.
// eslint-disable-next-line react-refresh/only-export-components
const DesktopApp = lazy(() => import('./desktop/DesktopApp'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={<div className="boot" />}>
      {isDesktop ? <DesktopApp /> : <App />}
    </Suspense>
  </StrictMode>,
)
