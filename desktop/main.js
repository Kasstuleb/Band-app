// Band as a desktop app. The window shows the same Band that is on the web:
// it keeps itself for offline use and updates itself, as it does in a browser.
// What this adds is a window and icon of its own, and MIDI without being asked.
const { app, BrowserWindow, session, shell, systemPreferences } = require('electron')
const path = require('node:path')

// The app was called Band until it became MUSI. It keeps its things where Band kept them, so that songs made
// before the new name are still there after it.
app.setPath('userData', path.join(app.getPath('appData'), 'Band'))

const HOME = 'https://kasstuleb.github.io/Band-app/'
const ORIGIN = new URL(HOME).origin
/** What the app may do without a question: play from MIDI keyboards, record, go full screen, keep its songs. */
const ALLOWED = ['midi', 'midiSysex', 'media', 'fullscreen', 'persistent-storage', 'clipboard-sanitized-write', 'window-management']

const ours = (url) => {
  try {
    return new URL(url).origin === ORIGIN
  } catch {
    return false
  }
}

let win = null

function open() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0c0b0e',
    title: 'MUSI',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  win.loadURL(HOME)
  // no internet and nothing kept yet (the very first start): say so, and try again when asked
  win.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && ours(url)) win.loadFile(path.join(__dirname, 'offline.html'))
  })
  // links to anywhere else open in the ordinary browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!ours(url)) shell.openExternal(url)
    return { action: ours(url) ? 'allow' : 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!ours(url) && !url.startsWith('file:')) {
      e.preventDefault()
      shell.openExternal(url)
    }
  })
  win.on('closed', () => (win = null))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  app.whenReady().then(() => {
    const ses = session.defaultSession
    ses.setPermissionCheckHandler((_wc, permission, origin) => ALLOWED.includes(permission) && (!origin || ours(origin)))
    ses.setPermissionRequestHandler(async (wc, permission, done, details) => {
      const ok = ALLOWED.includes(permission) && ours(details.requestingUrl || wc.getURL())
      // on a Mac the system has its own question for the microphone
      if (ok && permission === 'media' && process.platform === 'darwin') {
        try {
          return done(await systemPreferences.askForMediaAccess('microphone'))
        } catch {
          return done(false)
        }
      }
      done(ok)
    })
    open()
    app.on('activate', () => {
      if (!win) open()
    })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
