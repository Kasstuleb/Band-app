import { useState, type ReactNode } from 'react'
import { lockHash } from '../core/lock'
import { claudeRuntime } from '../state/claude'

/** Set when the site was built with a passphrase (see the README, "Keeping it to yourselves"). */
const HASH = String(import.meta.env.VITE_LOCK_HASH ?? '').trim().toLowerCase()
const KEY = 'band.unlocked'

function remembered(): boolean {
  try {
    return localStorage.getItem(KEY) === HASH
  } catch {
    return false
  }
}

/** Asks for the passphrase once on this device, when the site was built with one. */
export function Lock({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(() => !HASH || claudeRuntime() || remembered())
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState(false)
  const [busy, setBusy] = useState(false)
  if (open) return <>{children}</>
  const tryIt = async () => {
    if (busy || !text.trim()) return
    setBusy(true)
    let ok = false
    try {
      ok = (await lockHash(text)) === HASH
    } catch {
      ok = false
    }
    setBusy(false)
    if (!ok) return setWrong(true)
    try {
      localStorage.setItem(KEY, HASH)
    } catch {
      // private browsing: it will ask again next time
    }
    setOpen(true)
  }
  return (
    <main className="lock">
      <form
        className="lock-card"
        onSubmit={(e) => {
          e.preventDefault()
          void tryIt()
        }}
      >
        <h1>MUSI</h1>
        <p>This copy of the app is for invited people. Enter the passphrase you were given; this device will remember it.</p>
        <label htmlFor="lock-pass">Passphrase</label>
        <input
          id="lock-pass"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={text}
          aria-invalid={wrong}
          aria-describedby={wrong ? 'lock-wrong' : undefined}
          onChange={(e) => {
            setText(e.target.value)
            setWrong(false)
          }}
        />
        {wrong ? (
          <p id="lock-wrong" className="lock-wrong" role="alert">
            That is not the passphrase. Check capitals and spaces, and try again.
          </p>
        ) : null}
        <button type="submit" className="btn primary" disabled={busy || !text.trim()}>
          Open the app
        </button>
      </form>
    </main>
  )
}
