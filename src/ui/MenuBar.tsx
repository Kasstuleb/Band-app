import { openMenu, useMenuOwner } from './ContextMenu'
import { MENUS } from './menu'

/**
 * File, Edit, Track, Region, Transport, View, Help: the menus of a desktop app,
 * shown where there is a mouse. Press one and move along the bar, or use the
 * arrow keys, to go from menu to menu.
 */
export function MenuBar() {
  const open = useMenuOwner()
  return (
    <nav className="menubar" aria-label="Menus">
      {MENUS.map((m) => (
        <button
          type="button"
          key={m.id}
          data-menubar={m.id}
          aria-haspopup="menu"
          aria-expanded={open === m.id}
          className={open === m.id ? 'on' : ''}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            openMenu({ clientX: r.left, clientY: r.bottom + 3 }, m.items(), undefined, m.id)
          }}
        >
          {m.label}
        </button>
      ))}
    </nav>
  )
}
