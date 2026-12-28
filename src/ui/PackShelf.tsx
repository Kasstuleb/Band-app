import { useState } from 'react'
import type { PackInfo } from '../core/pack'
import { keepAll, usePack, usePackBusy, useShelf } from '../state/packs'
import { ui } from '../state/ui'

const mb = (n: number) => (n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`)

/** Who made the recordings of a pack, said once for each maker and licence. */
function Credits({ pack }: { pack: PackInfo }) {
  const seen = new Set<string>()
  const rows = (pack.credits ?? []).filter((c) => {
    const k = `${c.by}|${c.licence}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  if (!rows.length) return null
  return (
    <details className="pack-credits">
      <summary>Who recorded these ({rows.length})</summary>
      <ul>
        {rows.slice(0, 400).map((c, i) => (
          <li key={i}>
            {c.by}, {c.licence}
            {c.url ? (
              <>
                {' · '}
                <a href={c.url} target="_blank" rel="noreferrer">
                  source
                </a>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  )
}

function Row({ id, bytes }: { id: string; bytes?: number }) {
  const pack = usePack(id)
  const busy = usePackBusy(id)
  const [at, setAt] = useState<[number, number] | null>(null)
  if (!pack) return null
  const n = Object.keys(pack.files).length
  return (
    <li className="pack-row">
      <strong>{pack.name}</strong>
      <span className="hint">
        {n} recordings.{' '}
        {pack.base
          ? at
            ? `Fetching ${at[0]} of ${at[1]}…`
            : busy
              ? `Fetching ${busy} now…`
              : 'Each one is fetched the first time a song plays it, and kept on this device.'
          : 'All on this device.'}
      </span>
      {pack.base && !at ? (
        <button
          type="button"
          className="btn small"
          title="For playing where there is no network: fetches every recording of this pack now"
          onClick={async () => {
            setAt([0, n])
            const got = await keepAll(id, (d, of) => setAt([d, of]))
            setAt(null)
            ui.toast(got >= n ? `${pack.name}: all of it is on this device now.` : `${pack.name}: ${got} of ${n} recordings are on this device. The rest could not be fetched just now.`, 6000)
          }}
        >
          Keep all of it on this device{bytes ? ` (${mb(bytes)})` : ''}
        </button>
      ) : null}
      <Credits pack={pack} />
    </li>
  )
}

/** In Settings: the recordings this device plays, where they come from and who made them. */
export function PackShelf() {
  const shelf = useShelf()
  const winds = usePack('winds')
  const fun = usePack('fun')
  const ids = [...new Set([...shelf.filter((e) => e.kind === 'instrument').map((e) => e.id), ...(winds ? ['winds'] : []), ...(fun ? ['fun'] : [])])]
  const have = ids.filter((id) => (id === 'winds' ? winds : id === 'fun' ? fun : true))
  if (!have.length) return <>None on this device. Winds &amp; Brass and Fun play their built sounds; “Import sound pack” in the File menu brings recordings in from a zip.</>
  return (
    <ul className="pack-shelf">
      {have.map((id) => (
        <Row key={id} id={id} bytes={shelf.find((e) => e.id === id)?.bytes} />
      ))}
    </ul>
  )
}
