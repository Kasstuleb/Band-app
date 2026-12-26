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

/** The sounds a synthesized drum can have: the drum machine's `char` setting, in order. */
export const DRUM_CHARS = ['Deep analog', 'Punchy', 'Vintage box', 'Hand percussion', 'Big drums', 'Found sounds', '8-bit', 'Digital', 'Beatbox', 'Glitch', 'Film trailer', 'Water', 'Singing metal', 'Factory', 'Tabla', 'Outer space']

/** What the drums are called in the characters where a "Low Tom" is no tom at all. The first three are plain drum machines. */
const CHAR_NAMES: Record<number, string[]> = {
  3: ['Cajon', 'Cajon Slap', 'Hand Clap', 'Claves', 'Maraca', 'Guiro', 'Tumba', 'Conga', 'Bongo', 'Agogo', 'Rain Stick', 'Shekere'],
  4: ['Taiko', 'Field Drum', 'Sticks', 'Taiko Rim', 'Finger Bell', 'Hand Cymbal', 'Giant Drum', 'Surdo', 'Shime', 'Anvil', 'Gong', 'Sleigh Bell'],
  5: ['Cardboard', 'Newspaper', 'Book Slam', 'Pencil', 'Spray Can', 'Long Spray', 'Oil Drum', 'Bucket', 'Bottle', 'Wine Glass', 'Pot Lid', 'Keys'],
  6: ['Kick', 'Snare', 'Clap', 'Blip', 'Closed Hat', 'Open Hat', 'Low Zap', 'Mid Zap', 'High Zap', 'Coin', 'Explosion', 'Static'],
  7: ['Kick', 'Snare', 'Clang', 'Tick', 'Closed Hat', 'Open Hat', 'Low Tom', 'Mid Tom', 'High Tom', 'Bell', 'Cymbal', 'Tin Shaker'],
  8: ['Boom', 'Pff', 'Finger Snap', 'Tongue', 'Ts', 'Tss', 'Chest Thump', 'Low Dum', 'High Dum', 'Lip Pop', 'Kshh', 'Shh'],
  9: ['Thud', 'Static', 'Stutter', 'Tick', 'Needle', 'Buzz', 'Hum', 'Bleep', 'High Bleep', 'Ping', 'Swell', 'Crackle'],
  10: ['Impact', 'Thunder Crack', 'Door Slam', 'Dry Hit', 'Clockwork', 'Reverse Hiss', 'Sub Drop', 'Low Horn', 'High Horn', 'Dread Bell', 'Riser', 'Chase'],
  11: ['Deep Plop', 'Slap', 'Splatter', 'Drip', 'Tiny Drip', 'Trickle', 'Low Bloop', 'Mid Bloop', 'High Bloop', 'Wet Glass', 'Wave', 'Bubbles'],
  12: ['Low Gong', 'Pan Slap', 'Chime Flick', 'Tine', 'Finger Chime', 'Singing Bowl', 'Low Pan', 'Mid Pan', 'High Pan', 'Temple Bell', 'Great Gong', 'Wind Chime'],
  13: ['Piston', 'Nail Gun', 'Metal Door', 'Ratchet', 'Air Valve', 'Steam', 'Engine', 'Saw', 'Drill', 'Rail', 'Sheet Metal', 'Gears'],
  14: ['Bayan', 'Na', 'Ke', 'Te', 'Tick', 'Manjira', 'Ghe', 'Tun', 'Tin', 'Sitar Ping', 'Tanpura', 'Ghungroo'],
  15: ['Warp Kick', 'Blaster', 'Scatter', 'Zip', 'Spark', 'Radar', 'Low Laser', 'Mid Laser', 'Beam Up', 'Signal', 'Fly-by', 'Robot Talk'],
}

/** The character one drum plays in: its own if it was given one, else the kit's. */
export function drumChar(params: Record<string, number> | undefined, voice: number): number {
  const own = Math.round(params?.[DRUM_IDS[voice] + '_src'] ?? 0)
  return own > 0 ? own - 1 : Math.round(params?.char ?? 0)
}

/** What a drum is called in a character. */
export const charDrumName = (char: number, voice: number): string => CHAR_NAMES[char]?.[voice] ?? DRUM_VOICES[voice]

/** What the twelve drums of this kit are called: the name the kit gives, or that of the sound each one plays. */
export function drumNames(d: unknown, params?: Record<string, number>): string[] {
  const { names, samples } = kitOf(d)
  return DRUM_VOICES.map((n, i) => names?.[DRUM_IDS[i]] || (samples?.[DRUM_IDS[i]] ? n : charDrumName(drumChar(params, i), i)))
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
