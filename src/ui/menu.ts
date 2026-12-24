import { ui } from '../state/ui'
import type { MenuItem } from './TopBar'

/** Features that arrive in later phases switch themselves on here. */
export const LAUNCHER = false
export const EXTRA_MENU: MenuItem[] = [{ label: 'Export audio (WAV)…', icon: 'wave', sep: true, onClick: () => ui.set({ dialog: 'export' }) }]
