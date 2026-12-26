/** Recording level: a voice sung at arm's length into the device's own microphone comes in quiet, and there is no knob on it to turn up. */

/** Where the loudest moment of a raised take ends up: 6 dB below full level, so there is room for effects and for the rest of the song. */
const TARGET = 0.5
/** At most 18 dB: beyond that it is mostly the room that gets louder. */
const MOST = 8
/** Below this (about -54 dB) nobody was singing. */
const SILENT = 0.002

/** The microphone inside an iPad, iPhone or laptop, as opposed to a headset or an interface with a gain knob of its own. */
export const isOnboardMic = (label: string) => /\b(ipad|iphone|macbook|imac)\b|built[- ]?in/i.test(label)

/** On an iPad or iPhone the whole app plays more quietly for as long as the microphone is open. */
export const isTabletMic = (label: string) => /\b(ipad|iphone)\b/i.test(label)

/**
 * The gain that brings a quiet take up to a healthy level. 1 when it is loud enough already.
 *
 * The first and last fifth of a second are not looked at: that is where the tap on the screen is heard.
 * before   the gain of an earlier raised take on the same track, which is not exceeded, so that
 *          a soft verse sung after a loud chorus stays softer than the chorus
 */
export function takeGain(d: Float32Array, sr: number, from: number, before = 1): number {
  const edge = Math.round(sr * 0.2)
  let pk = 0
  for (let i = Math.round(from * sr) + edge; i < d.length - edge; i++) {
    const a = d[i] < 0 ? -d[i] : d[i]
    if (a > pk) pk = a
  }
  if (pk < SILENT) return 1
  const g = Math.min(MOST, TARGET / pk, before > 1 ? before : MOST)
  // less than 1 dB is not worth touching
  return g > 1.12 ? g : 1
}
