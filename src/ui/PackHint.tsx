import { pickFile } from '../state/files'
import { usePack, usePackBusy } from '../state/packs'
import { AUDIO_TYPES, importSoundPack } from './actions'

export const PACK_TYPES = AUDIO_TYPES + ',.zip,application/zip,.sfz,.json,application/json'

/** Shown by an instrument that has recordings to bring in, for as long as this device does not have them. */
export function PackHint({ id, children }: { id: string; children: string }) {
  const busy = usePackBusy(id)
  if (usePack(id))
    return busy ? (
      <span className="pack-busy" role="status" title="Recordings for this instrument are on their way from the web. Until a note has arrived, its built sound plays.">
        Getting real sounds… {busy}
      </span>
    ) : null
  return (
    <button
      type="button"
      className="btn small pack-hint"
      title={children}
      onClick={async () => {
        const files = await pickFile(PACK_TYPES, true)
        if (files.length) await importSoundPack(files)
      }}
    >
      Load real sounds…
    </button>
  )
}
