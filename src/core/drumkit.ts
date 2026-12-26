/** Drum kits made of recordings: which sound file each of the twelve drums plays, and what the drum is called. */
import { DRUM_VOICES } from './time'

/** Parameter id prefixes of the drum machine's voices, same order as DRUM_VOICES. */
export const DRUM_IDS = ['kick', 'snare', 'clap', 'rim', 'chat', 'ohat', 'ltom', 'mtom', 'htom', 'bell', 'cym', 'shk']

/** The drum machine's `data`. A drum with no sample is synthesized. */
export interface DrumKitData {
  samples?: Record<string, { audioId: string; gain?: number }>
  /** other names for drums, by voice id: a kit whose "Cowbell" is a ride cymbal says so */
  names?: Record<string, string>
}

export const kitOf = (d: unknown): DrumKitData => (d && typeof d === 'object' ? (d as DrumKitData) : {})

/** What the twelve drums of this kit are called. */
export function drumNames(d: unknown): string[] {
  const names = kitOf(d).names
  return DRUM_VOICES.map((n, i) => names?.[DRUM_IDS[i]] || n)
}

/**
 * Audio that ships with the app has an id that says where to fetch it: "kit-kick-24" is ./kits/kick-24.wav,
 * "snd-soft-strings" is ./sounds/soft-strings.wav.
 */
export const builtinAudio = (id: string): string | null => (id.startsWith('kit-') ? `./kits/${id.slice(4)}.wav` : id.startsWith('snd-') ? `./sounds/${id.slice(4)}.wav` : null)

// What file names say about which drum they are. Checked in order, the first that fits wins, so that
// "hihat open" is not taken for a closed hat and "floor tom" not for a kick.
const WORDS: [RegExp, string][] = [
  [/open.?h(i.?)?h?at|h(i.?)?h?at.?op|\bhh.?op|\bop(en)?.?hh\b|ohh|\bho\b|hat.?o\b|\boh\b|pedal.?hat/, 'ohat'],
  [/h(i.?)?h?at|chh|\bhh\b|closed|\bhc\b|\bch\b/, 'chat'],
  [/floor|low.?tom|tom.?(lo|low|l|3|floor)\b|lo.?tom|\blt\b|tom.?16|tom.?18/, 'ltom'],
  [/hi(gh)?.?tom|tom.?(hi|high|h|1)\b|rack.?tom.?1|\bht\b|tom.?10|tom.?12/, 'htom'],
  [/mid.?tom|tom.?(mid|m|2)\b|\bmt\b|tom/, 'mtom'],
  [/rim|side.?stick|stick|clave|x.?stick/, 'rim'],
  [/clap|\bcp\b|snap/, 'clap'],
  [/kick|bass.?drum|\bbd\b|\bkik\b|\bkck\b|\bbdrum\b/, 'kick'],
  [/snare|\bsd\b|\bsnr\b|\bsn\b/, 'snare'],
  [/cow.?bell|\bcb\b|bell|ride|\brd\b/, 'bell'],
  [/crash|cymbal|\bcym\b|\bcr\b|splash|china/, 'cym'],
  [/shak|tamb|marac|cabasa|perc|conga|bongo|jingle/, 'shk'],
]

/** Which drum a sound file is, going by its name, or null when the name gives nothing away. */
export function voiceFor(fileName: string): string | null {
  const n = fileName
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, '')
    .replace(/[_\-.]+/g, ' ')
  for (const [re, id] of WORDS) if (re.test(n)) return id
  return null
}

/**
 * Share sound files out over the twelve drums. Each file goes to the drum its name says; a drum takes the first
 * file that asks for it. Files left over (a second snare, a sound with a name that says nothing) fill the drums
 * that are still empty, so that every file that fits on the twelve pads can be played.
 */
export function assignKit(files: string[]): { voice: string; file: string }[] {
  const out: { voice: string; file: string }[] = []
  const taken = new Set<string>()
  const rest: string[] = []
  for (const f of [...files].sort((a, b) => a.localeCompare(b))) {
    const v = voiceFor(f.split('/').pop() ?? f)
    if (v && !taken.has(v)) {
      taken.add(v)
      out.push({ voice: v, file: f })
    } else rest.push(f)
  }
  for (const f of rest) {
    const free = DRUM_IDS.find((id) => !taken.has(id))
    if (!free) break
    taken.add(free)
    out.push({ voice: free, file: f })
  }
  return out
}
