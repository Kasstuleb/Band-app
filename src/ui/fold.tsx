import { useState, type ReactNode } from 'react'
import { useUI } from '../state/ui'
import { Icon } from './controls'

/**
 * On a phone a toolbar is one row of what is used all the time, with the rest folded away behind "More": a row that
 * runs off the side of the screen looks broken and hides what is in it. Give the toolbar `cls`, end it with `btn`,
 * and mark what folds away with `tb-x` (or `tb-xp` for what only an upright phone has no room for). A wrapper that
 * exists only to carry the mark gets `tb-w`, which has no box of its own. On an iPad or a desktop none of this does
 * anything.
 */
export function useFold(): { cls: string; btn: ReactNode } {
  const phone = useUI((s) => s.phone)
  const [open, setOpen] = useState(false)
  if (!phone) return { cls: '', btn: null }
  return {
    cls: open ? ' fold open' : ' fold',
    btn: (
      <button type="button" className="btn small fold-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Less' : 'More'}
        <Icon n={open ? 'up' : 'down'} size={16} />
      </button>
    ),
  }
}
