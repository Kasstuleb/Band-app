import type { PluginState } from '../core/types'

/** Ready-made effect chains. Filled in with the effects in phase 2. */
export const CHAIN_PRESETS: { name: string; desc: string; build(): PluginState[] }[] = []
