import type { Track } from '../core/types'

/** Audio region editing arrives in phase 2. */
export function AudioEditor(_props: { clipKey: string; track: Track }) {
  return <div className="empty">Drag the region's edges on the timeline to trim it.</div>
}
