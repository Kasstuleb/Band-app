import '@fontsource-variable/bricolage-grotesque/wght.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { host } from './audio/host'
import { initKeyboard } from './audio/keyboard'
import { feedMidi } from './audio/midi'
import { loadLibrary } from './state/library'
import { claudeRuntime, local } from './state/claude'
import { initDesktop } from './state/desktop'
import { flushSave, initAutosave } from './state/projects'
import { store } from './state/store'
import { ui } from './state/ui'
import { App } from './ui/App'
import { Lock } from './ui/Lock'
import './ui/app.css'

initKeyboard()
if (local.get('band.example') === '0') ui.set({ example: false })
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
    // only an update of an already-installed app is worth announcing
    const hadController = !!navigator.serviceWorker.controller
    navigator.serviceWorker
      .register(new URL('./sw.js', document.baseURI), { scope: './' })
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const sw = reg.installing
          sw?.addEventListener('statechange', () => {
            if (sw.state === 'activated' && hadController) ui.toast('A new version is ready. Reload to use it.', 6000)
          })
        })
      })
      .catch((err) => console.warn('Service worker registration failed', err))
  })
}

// Handy for debugging and for the browser tests.
;(window as unknown as Record<string, unknown>).__band = { host, store, ui, feedMidi, flush: flushSave }
