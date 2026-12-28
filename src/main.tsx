import '@fontsource-variable/inter/wght.css'
import '@fontsource/dm-mono/latin-400.css'
import '@fontsource/dm-mono/latin-500.css'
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
import { putAudio } from './state/audiostore'
import { jam } from './state/jam'
import { store } from './state/store'
import { watchUpdates } from './state/update'
import { ui } from './state/ui'
import { App } from './ui/App'
import { Lock } from './ui/Lock'
import { watchPhone } from './ui/Phone'
import './ui/app.css'
import './ui/skin.css'
import './ui/poster.css'
import './ui/phone.css'
import '@fontsource-variable/archivo/index.css'

initKeyboard()
// A pinch on a trackpad (a wheel with Ctrl held) zooms the timeline or the piano roll under it, never the whole page.
window.addEventListener('wheel', (e) => void (e.ctrlKey && e.preventDefault()), { passive: false })
keepAwake()
// the skin goes on before anything is drawn
{
  const skin = local.get('musi.skin') === 'light' ? 'light' : 'dark'
  document.documentElement.dataset.skin = skin
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', skin === 'light' ? '#e9e5db' : '#0c0b0e')
  ui.set({ skin })
}
if (local.get('musi.surface') === 'strings') ui.set({ surface: 'strings' })
if (local.get('musi.windKeys') === '1') ui.set({ windKeys: true })
if (local.get('musi.windInKey') === '1') ui.set({ windInKey: true })
if (local.get('band.example') === '0') ui.set({ example: false })
{
  const over = local.get('musi.recOver')
  if (over === 'replace' || over === 'layer') ui.set({ recOver: over })
  if (local.get('musi.recLoop') === 'once') ui.set({ recLoop: 'once' })
}
if (local.get('band.tapSound') === '0') ui.set({ tapSound: false })
watchPhone()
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
;(window as unknown as Record<string, unknown>).__band = { host, store, ui, feedMidi, flush: flushSave, jam, putAudio }
