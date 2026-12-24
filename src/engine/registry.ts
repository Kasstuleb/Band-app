import { drums } from './instruments/drums'
import { polysynth } from './instruments/polysynth'
import type { PluginDef } from './plugin'

/** Every instrument and effect. Add a module here and it appears in the app. */
export const PLUGINS: PluginDef[] = [polysynth, drums]

const byId = new Map<string, PluginDef>()
for (const p of PLUGINS) byId.set(p.id, p)

export const getPlugin = (id: string) => byId.get(id)
export const instruments = () => PLUGINS.filter((p) => p.kind === 'inst')
export const effects = () => PLUGINS.filter((p) => p.kind === 'fx')

/** Used by tests to add probe plugins. */
export function registerPlugin(def: PluginDef) {
  if (!byId.has(def.id)) PLUGINS.push(def)
  byId.set(def.id, def)
}
