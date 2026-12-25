/**
 * The sustain pedal of a MIDI keyboard: notes whose key comes up while the
 * pedal is down keep sounding until the pedal comes up.
 *
 * It remembers which track every note went to, so a held note is let go on
 * the track that is playing it whatever is selected by then. And it can always
 * be let go by hand (`release`): the message that says "pedal up" can get lost
 * (the keyboard is unplugged, a Bluetooth link drops, the iPad goes to sleep),
 * and nothing must be able to ring for ever because of that.
 */
export class Pedal {
  /** the pedal is down */
  down = false
  /** the pedal is wired the other way round: it says "down" when it is up */
  flipped = false
  /** the first thing the pedal ever said was "up", which a pedal the right way round does not do */
  suspect = false
  private spoke = false
  /** keys that are down now: note -> the track it plays */
  private keys = new Map<number, string>()
  /** notes whose key came up while the pedal was down: "track|note" */
  private ringing = new Set<string>()

  constructor(private off: (track: string, note: number) => void) {}

  /** A key went down on this track. */
  noteOn(track: string, note: number) {
    const was = this.keys.get(note)
    // the same key again on another track: the first track still owes its note an ending
    if (was !== undefined && was !== track) this.ringing.add(`${was}|${note}`)
    this.keys.set(note, track)
  }

  /** A key came up. `fallback` is the track to tell when the key was never seen going down. */
  noteOff(note: number, fallback: string | null) {
    const track = this.keys.get(note)
    this.keys.delete(note)
    if (track === undefined) {
      if (fallback) this.off(fallback, note)
      return
    }
    if (this.down) this.ringing.add(`${track}|${note}`)
    else {
      this.ringing.delete(`${track}|${note}`)
      this.off(track, note)
    }
  }

  /** The pedal moved: a controller value, 0 to 127. */
  pedal(value: number) {
    const down = this.flipped ? value < 64 : value >= 64
    if (!this.spoke) {
      this.spoke = true
      this.suspect = !down
    }
    if (down === this.down) return
    this.down = down
    if (!down) this.flush()
  }

  /** Turn the pedal round. Whatever it was holding is let go. */
  flip(flipped: boolean) {
    this.flipped = flipped
    this.suspect = false
    this.spoke = false
    this.down = false
    this.flush()
  }

  /** Let go of everything: the pedal, the notes it holds and the keys that are down. */
  release() {
    this.down = false
    for (const [note, track] of this.keys) this.ringing.add(`${track}|${note}`)
    this.keys.clear()
    this.flush()
  }

  /** How many notes are sounding because of a key or the pedal. */
  sounding() {
    const all = new Set(this.ringing)
    for (const [note, track] of this.keys) all.add(`${track}|${note}`)
    return all.size
  }

  private flush() {
    const held = new Set<string>()
    for (const [note, track] of this.keys) held.add(`${track}|${note}`)
    for (const k of this.ringing) {
      // a key that is down again keeps its note; it ends when the key comes up
      if (held.has(k)) continue
      const at = k.lastIndexOf('|')
      this.off(k.slice(0, at), Number(k.slice(at + 1)))
    }
    this.ringing.clear()
  }
}
