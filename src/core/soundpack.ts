/**
 * Sound packs: a folder or zip of samples becomes instruments. Each folder in the pack is one instrument:
 * drum hits make a drum kit, notes of one instrument (named C3, F#2, 060...) a keyboard that plays them across
 * the keys, one sound on its own a keyboard too, anything else a set of pads. A pack that carries an .sfz file is laid out the way that file says.
 */
import { voiceFor } from './drumkit'

export interface PackZone {
  file: string
  root: number
  lo: number
  hi: number
  /** cents */
  tune?: number
  /** linear gain */
  gain?: number
  loop?: [number, number]
}
export interface PackInstrument {
  name: string
  kind: 'drums' | 'keys' | 'pads'
  /** drums: the files (the drum machine shares them out by name); keys and pads: where each file sits */
  files: string[]
  zones: PackZone[]
}

const SEMIS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }
const base = (path: string) => (path.split('/').pop() ?? path).replace(/\.[a-z0-9]+$/i, '')
const dir = (path: string) => path.split('/').slice(0, -1).join('/')

/** The note a file name gives: "Piano_C#3", "bass-Gb1", "Rhodes 060". Middle C is C4 (60). Null when it names none. */
export function noteFromName(path: string): number | null {
  const n = base(path)
  // a note name standing on its own: not the "a" in "pad2" or the "d" in "bd1"
  const m = /(?:^|[^a-zA-Z])([A-Ga-g])([#sb]?)(-?\d)(?![0-9a-zA-Z])/.exec(n.replace(/sharp/gi, '#').replace(/flat/gi, 'b'))
  if (m) {
    const acc = m[2] === '#' || m[2] === 's' ? 1 : m[2] === 'b' ? -1 : 0
    const key = SEMIS[m[1].toLowerCase()] + acc + (parseInt(m[3], 10) + 1) * 12
    if (key >= 0 && key <= 127) return key
  }
  // or a MIDI key number written with three digits
  const k = /(?:^|[^0-9])(0\d\d|1[01]\d|12[0-7])(?![0-9])/.exec(n)
  return k ? parseInt(k[1], 10) : null
}

/** Spread sampled notes over the keyboard: each plays from halfway to the note below up to halfway to the one above. */
export function spreadKeys(notes: { file: string; root: number }[]): PackZone[] {
  const byRoot = new Map<number, string>()
  for (const n of [...notes].sort((a, b) => a.file.localeCompare(b.file))) if (!byRoot.has(n.root)) byRoot.set(n.root, n.file)
  const roots = [...byRoot.keys()].sort((a, b) => a - b)
  return roots.map((root, i) => ({
    file: byRoot.get(root)!,
    root,
    lo: i === 0 ? 0 : Math.floor((roots[i - 1] + root) / 2) + 1,
    hi: i === roots.length - 1 ? 127 : Math.floor((root + roots[i + 1]) / 2),
  }))
}

const keyOf = (v: string): number | null => (/^-?\d+$/.test(v) ? parseInt(v, 10) : noteFromName(' ' + v))

/** Read the regions of an SFZ instrument: which sample, on which keys, at what pitch. Paths are relative to the file. */
export function parseSfz(text: string): PackZone[] {
  const out: PackZone[] = []
  const clean = text.replace(/\/\/.*$/gm, '')
  let control: Record<string, string> = {}
  let global: Record<string, string> = {}
  let group: Record<string, string> = {}
  const push = (r: Record<string, string>) => {
    const o = { ...global, ...group, ...r }
    if (!o.sample) return
    const key = o.key !== undefined ? keyOf(o.key) : null
    const root = (o.pitch_keycenter !== undefined ? keyOf(o.pitch_keycenter) : null) ?? key ?? 60
    const lo = (o.lokey !== undefined ? keyOf(o.lokey) : null) ?? key ?? 0
    const hi = (o.hikey !== undefined ? keyOf(o.hikey) : null) ?? key ?? 127
    // only the loudest layer of each key is kept: the sampler plays one sound per key
    if (o.hivel !== undefined && parseInt(o.hivel, 10) < 127) return
    const z: PackZone = { file: ((control.default_path ?? '') + o.sample).replace(/\\/g, '/'), root, lo: Math.min(lo, hi), hi: Math.max(lo, hi) }
    const tune = parseFloat(o.tune ?? '0') + 100 * parseFloat(o.transpose ?? '0')
    if (tune) z.tune = tune
    if (o.volume !== undefined) z.gain = Math.pow(10, Math.max(-24, Math.min(12, parseFloat(o.volume))) / 20)
    if (o.loop_start !== undefined && o.loop_end !== undefined && o.loop_mode !== 'no_loop' && o.loop_mode !== 'one_shot') z.loop = [parseInt(o.loop_start, 10), parseInt(o.loop_end, 10)]
    out.push(z)
  }
  // headers and the opcodes under each; a sample path may hold spaces, so a value runs up to the next "name="
  const parts = clean.split(/<(\w+)>/)
  for (let i = 1; i < parts.length; i += 2) {
    const head = parts[i]
    const ops: Record<string, string> = {}
    const re = /(\w+)=([\s\S]*?)(?=\s+\w+=|\s*$)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(parts[i + 1].trim()))) ops[m[1]] = m[2].trim()
    if (head === 'control') control = ops
    else if (head === 'global') {
      global = ops
      group = {}
    } else if (head === 'group') group = ops
    else if (head === 'region') push(ops)
  }
  return out
}

const tidy = (s: string) =>
  s
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Decide what each folder of a pack is. `sfz` maps the path of every .sfz file in the pack to its text. */
export function planPack(paths: string[], sfz: Record<string, string> = {}, packName = 'Sound pack'): PackInstrument[] {
  const out: PackInstrument[] = []
  const used = new Set<string>()
  const have = new Map(paths.map((p) => [p.toLowerCase(), p]))
  for (const [path, text] of Object.entries(sfz).sort()) {
    const zones: PackZone[] = []
    for (const z of parseSfz(text)) {
      const want = [dir(path), z.file].filter(Boolean).join('/').replace(/\/\.\//g, '/')
      // ".." steps out of the folder the .sfz is in
      const parts: string[] = []
      for (const seg of want.split('/')) seg === '..' ? parts.pop() : seg !== '.' && parts.push(seg)
      const real = have.get(parts.join('/').toLowerCase())
      if (real) zones.push({ ...z, file: real })
    }
    if (!zones.length) continue
    for (const z of zones) used.add(z.file)
    const oneEach = zones.every((z) => z.lo === z.hi)
    out.push({ name: tidy(base(path)), kind: oneEach ? 'pads' : 'keys', files: [...new Set(zones.map((z) => z.file))], zones })
  }
  const groups = new Map<string, string[]>()
  for (const p of paths) {
    if (used.has(p)) continue
    const d = dir(p)
    groups.set(d, [...(groups.get(d) ?? []), p])
  }
  for (const [d, files] of [...groups.entries()].sort()) {
    files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    const name = tidy(d.split('/').pop() || packName)
    const noted = files.map((f) => ({ file: f, root: noteFromName(f) })).filter((n): n is { file: string; root: number } => n.root !== null)
    const drummy = files.filter((f) => voiceFor(base(f))).length
    if (noted.length >= 2 && noted.length >= files.length * 0.6 && new Set(noted.map((n) => n.root)).size >= 2) {
      out.push({ name, kind: 'keys', files: noted.map((n) => n.file), zones: spreadKeys(noted) })
    } else if (drummy >= Math.max(2, files.length * 0.4) || /drum|kit|perc/i.test(d)) {
      // twelve drums to a kit; a folder with more makes a second and a third kit
      for (let i = 0, k = 1; i < files.length && k <= 4; k++) {
        const kit = pickKit(files.slice(i))
        i += kit.length
        out.push({ name: k > 1 ? `${name} ${k}` : name, kind: 'drums', files: kit, zones: [] })
      }
    } else if (files.length === 1) {
      // one sound alone in its folder is an instrument to play: at the note its name gives, or else from middle C
      out.push({ name: tidy(base(files[0])), kind: 'keys', files, zones: [{ file: files[0], root: noted[0]?.root ?? 60, lo: 0, hi: 127 }] })
    } else {
      const some = files.slice(0, 64)
      out.push({ name, kind: 'pads', files: some, zones: some.map((f, i) => ({ file: f, root: 36 + i, lo: 36 + i, hi: 36 + i })) })
    }
  }
  return out
}

/** The next twelve files for one kit: one of each drum first, in the order they come. */
function pickKit(files: string[]): string[] {
  return files.slice(0, 12)
}
