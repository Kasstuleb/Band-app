import '@fontsource-variable/bricolage-grotesque/wght.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { host } from './audio/host'
import { initKeyboard } from './audio/keyboard'
import { feedMidi } from './audio/midi'
import { loadLibrary } from './state/library'
import { keepAwake } from './state/awake'
import { claudeRuntime, local } from './state/claude'
import { initDesktop } from './state/desktop'
import { flushSave, initAutosave } from './state/projects'
import { store } from './state/store'
import { watchUpdates } from './state/update'
import { ui } from './state/ui'
import { App } from './ui/App'
import { Lock } from './ui/Lock'
import './ui/app.css'

initKeyboard()
keepAwake()
if (local.get('band.example') === '0') ui.set({ example: false })
if (local.get('band.tapSound') === '0') ui.set({ tapSound: false })
initAutosave()
void loadLibrary()
void initDesktop()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Lock>
      <App />
    </Lock>
  </StrictMode>,
)

// Offline support: the service worker precaches the whole app.
if ('serviceWorker' in navigator && import.meta.env.PROD && !claudeRuntime()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(new URL('./sw.js', document.baseURI), { scope: './' })
      .then(watchUpdates)
      .catch((err) => console.warn('Service worker registration failed', err))
  })
}

// Handy for debugging and for the browser tests.
;(window as unknown as Record<string, unknown>).__band = { host, store, ui, feedMidi, flush: flushSave }
