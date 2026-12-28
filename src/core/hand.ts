/**
 * What the hand did to a note while it sounded: a finger slid along the string, a pen leant in, breath swelled, the
 * pitch wheel was moved. Kept with the note as a flat list, three numbers to a moment: how long after the note began
 * (in beats), the bend in semitones, and the pressure (1 = as it was played). A pressure below nothing is not a
 * pressure but a way for the note to end (a fall, a doit; core/winds.ts), and belongs to its end wherever that is.
 */
import type { Note } from './types'

/** Changes smaller than this are not heard, and are not kept. */
const FINE = 0.01
const round = (x: number) => Math.round(x * 1000) / 1000

/** Add a moment to the end of the list. One in the same instant as the last, or no different from it, takes no room. */
export function addHand(hand: number[], at: number, bend: number, press: number) {
  const n = hand.length
  at = Math.max(0, round(at))
  if (press >= 0 && n) {
    if (Math.abs(hand[n - 2] - bend) < FINE && Math.abs(hand[n - 1] - press) < FINE) return
    if (hand[n - 3] === at) {
      hand[n - 2] = round(bend)
      hand[n - 1] = round(press)
      return
    }
  }
  // a note begins straight and as it was played: nothing to say about that
  else if (press >= 0 && Math.abs(bend) < FINE && Math.abs(press - 1) < FINE) return
  hand.push(at, round(bend), round(press))
}

/** The beginning of a note is cut away: what the hand had done by then is where it begins now. */
export function cutHand(n: Note, by: number) {
  if (!n.hand || by <= 0) return
  const out: number[] = []
  for (let i = 0; i < n.hand.length; i += 3) {
    const at = n.hand[i] - by
    if (at <= 0) out.length = 0
    out.push(Math.max(0, round(at)), n.hand[i + 1], n.hand[i + 2])
  }
  n.hand = out
}
