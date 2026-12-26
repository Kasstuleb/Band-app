import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { Icon } from './controls'

/** One row of a context menu. */
export interface CtxItem {
  label: string
  icon?: string
  /** keyboard shortcut shown at the right, e.g. "⌘D" */
  hint?: string
  /** a line above this item */
  sep?: boolean
  danger?: boolean
  disabled?: boolean
  /** shows a tick: for things that are on or off */
  checked?: boolean
  onClick?: () => void
  /** a row of colour dots instead of a label */
  colors?: { list: string[]; current: string; onPick: (c: string) => void }
}

interface Open {
  x: number
  y: number
  items: CtxItem[]
  title?: string
  /** id of the menu-bar title this menu hangs from, if it does */
  owner?: string
}

let open: Open | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Whether the Mac's command key is the modifier (for the shortcut hints). */
export const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
/** "⌘D" on a Mac, "Ctrl+D" elsewhere. */
export const key = (k: string) => (MAC ? '⌘' + k : 'Ctrl+' + k)

/** Show a menu at a point on screen (a right-click or long-press position). */
export function openMenu(at: { clientX: number; clientY: number }, items: CtxItem[], title?: string, owner?: string) {
  const list = items.filter(Boolean)
  if (!list.length) return
  open = { x: at.clientX, y: at.clientY, items: list, title, owner }
  emit()
}
/** Which menu-bar menu is open, if one is. */
export function useMenuOwner(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open?.owner ?? null,
  )
}
/** The menu-bar title under a point, looking through the backdrop that an open menu lays over the app. */
function barTitleAt(back: HTMLElement, x: number, y: number): HTMLElement | null {
  const was = back.style.pointerEvents
  back.style.pointerEvents = 'none'
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-menubar]') ?? null
  back.style.pointerEvents = was
  return el
}
export function closeMenu() {
  if (!open) return
  open = null
  emit()
}

/**
 * Long-press for touch screens, where there is no right button. Spread the
 * returned handlers on an element; `show` gets the position of the press.
 * `started()` tells the element's own pointer code that a menu just opened,
 * so it can drop the drag it had begun.
 */
export function useLongPress(show: (at: { clientX: number; clientY: number }) => void, ms = 520) {
  const st = useRef<{
    timer: number
    x: number
    y: number
    fired: boolean
  } | null>(null)
  const cancel = () => {
    if (st.current) window.clearTimeout(st.current.timer)
  }
  return {
    fired: () => !!st.current?.fired,
    down(e: React.PointerEvent) {
      cancel()
      if (e.pointerType === 'mouse') {
        st.current = null
        return
      }
      const at = { clientX: e.clientX, clientY: e.clientY }
      const s = { timer: 0, x: e.clientX, y: e.clientY, fired: false }
      s.timer = window.setTimeout(() => {
        s.fired = true
        show(at)
      }, ms)
      st.current = s
    },
    move(e: React.PointerEvent) {
      const s = st.current
      if (s && !s.fired && Math.abs(e.clientX - s.x) + Math.abs(e.clientY - s.y) > 10) cancel()
    },
    up: cancel,
  }
}

/** Rendered once, at the top of the app. */
export function ContextMenuHost() {
  const cur = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open,
  )
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<CSSProperties>({
    left: 0,
    top: 0,
    visibility: 'hidden',
  })

  // keep the menu on screen: measure it, then place it
  useLayoutEffect(() => {
    const el = ref.current
    if (!cur || !el) return
    const r = el.getBoundingClientRect()
    const left = Math.max(8, Math.min(cur.x, window.innerWidth - r.width - 8))
    const top = Math.max(8, cur.y + r.height + 8 > window.innerHeight ? Math.max(8, cur.y - r.height) : cur.y)
    setPos({ left, top, visibility: 'visible' })
    const first = el.querySelector<HTMLElement>('button:not(:disabled)')
    first?.focus({ preventScroll: true })
  }, [cur])

  useEffect(() => {
    if (!cur) return
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeMenu()
        return
      }
      // in the menu bar, left and right walk from one menu to the next
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && cur.owner) {
        const titles = [...document.querySelectorAll<HTMLElement>('[data-menubar]')]
        const at = titles.findIndex((t) => t.dataset.menubar === cur.owner)
        if (at >= 0) {
          e.preventDefault()
          e.stopPropagation()
          titles[(at + (e.key === 'ArrowRight' ? 1 : -1) + titles.length) % titles.length].click()
        }
        return
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
      const btns = [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])]
      if (!btns.length) return
      e.preventDefault()
      e.stopPropagation()
      const i = btns.indexOf(document.activeElement as HTMLElement)
      const n = e.key === 'Home' ? 0 : e.key === 'End' ? btns.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length
      btns[n].focus()
    }
    window.addEventListener('wheel', closeMenu, { passive: true })
    window.addEventListener('keydown', keys, true)
    window.addEventListener('blur', closeMenu)
    window.addEventListener('resize', closeMenu)
    return () => {
      window.removeEventListener('wheel', closeMenu)
      window.removeEventListener('keydown', keys, true)
      window.removeEventListener('blur', closeMenu)
      window.removeEventListener('resize', closeMenu)
    }
  }, [cur])

  if (!cur) return null
  return (
    <>
      {/* A press anywhere else only puts the menu away: it must not also play a key or draw a note underneath. */}
      <div
        className="ctx-back"
        onPointerDown={(e) => {
          e.preventDefault()
          if (e.button === 2) return
          // a press on another title of the menu bar goes straight to that menu
          const title = barTitleAt(e.currentTarget, e.clientX, e.clientY)
          const other = title && title.dataset.menubar !== cur.owner ? title : null
          closeMenu()
          other?.click()
        }}
        onPointerMove={(e) => {
          // with a menu of the menu bar open, moving along the bar opens each menu in turn
          if (!cur.owner || e.pointerType !== 'mouse') return
          const title = barTitleAt(e.currentTarget, e.clientX, e.clientY)
          if (title && title.dataset.menubar !== cur.owner) title.click()
        }}
        onContextMenu={(e) => {
          // a right-click somewhere else opens that thing's menu instead
          e.preventDefault()
          const { clientX, clientY } = e
          e.currentTarget.style.pointerEvents = 'none'
          const under = document.elementFromPoint(clientX, clientY)
          closeMenu()
          under?.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX,
              clientY,
              button: 2,
            }),
          )
        }}
      />
      <div className="menu-list ctx" role="menu" aria-label={cur.title ?? 'Actions'} ref={ref} style={pos} onContextMenu={(e) => e.preventDefault()}>
        {cur.title ? <div className="ctx-title">{cur.title}</div> : null}
        {/* a wrapper with no box of its own, except on a phone on its side, where it lays the rows out in two columns */}
        <div className="ctx-items">
        {cur.items.map((it, i) =>
          it.colors ? (
            <div key={i} className={`ctx-colors ${it.sep ? 'sep' : ''}`} role="group" aria-label={it.label}>
              {it.colors.list.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="menuitemradio"
                  aria-checked={c === it.colors!.current}
                  aria-label={`Colour ${it.colors!.list.indexOf(c) + 1}`}
                  className={c === it.colors!.current ? 'on' : ''}
                  style={{ '--c': c } as CSSProperties}
                  onClick={() => {
                    closeMenu()
                    it.colors!.onPick(c)
                  }}
                />
              ))}
            </div>
          ) : (
            <button
              key={i}
              type="button"
              role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={it.checked}
              className={`${it.sep ? 'sep' : ''} ${it.danger ? 'danger' : ''}`}
              disabled={it.disabled}
              onClick={() => {
                closeMenu()
                it.onClick?.()
              }}
            >
              {it.checked ? <Icon n="check" size={18} /> : it.icon ? <Icon n={it.icon} size={18} /> : <span className="icon-gap" />}
              <span className="grow">{it.label}</span>
              {it.hint ? <kbd>{it.hint}</kbd> : null}
            </button>
          ),
        )}
        </div>
      </div>
    </>
  )
}
