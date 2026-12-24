/** Shared DSP building blocks. No allocations in the audio path. */

export const TAU = Math.PI * 2
export const mtof = (n: number) => 440 * Math.pow(2, (n - 69) / 12)
export const dbToGain = (db: number) => Math.pow(10, db / 20)
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/** Cheap tanh-like soft clipper (Padé), exact enough for saturation. */
export function tanhFast(x: number): number {
  if (x < -3) return -1
  if (x > 3) return 1
  const x2 = x * x
  return (x * (27 + x2)) / (27 + 9 * x2)
}

/** PolyBLEP residual for band-limited steps. t = phase 0..1, dt = phase increment. */
export function polyblep(t: number, dt: number): number {
  if (t < dt) {
    t /= dt
    return t + t - t * t - 1
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt
    return t * t + t + t + 1
  }
  return 0
}

/** White noise, -1..1 (xorshift32). */
export class Noise {
  private s: number
  constructor(seed = 0x2f6e2b1) {
    this.s = seed | 0 || 1
  }
  next(): number {
    let s = this.s
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    this.s = s
    return s / 2147483648
  }
}

// ---------------------------------------------------------------- table maths
// Control code runs a few thousand times a second per voice. Calling Math.pow
// or Math.tan there costs heap allocations in V8's mid-tier compiler, so the
// two functions the synths need all the time are done with small tables.

/** 2^(i/256) for i = 0..256 */
export const EXP2_FRAC = new Float64Array(257)
/** 2^(k - 32) for k = 0..63 */
export const EXP2_INT = new Float64Array(64)
for (let i = 0; i <= 256; i++) EXP2_FRAC[i] = Math.pow(2, i / 256)
for (let k = 0; k < 64; k++) EXP2_INT[k] = Math.pow(2, k - 32)

/**
 * Filter pre-warp table: g = tan(pi * f / sr) for f on a logarithmic grid,
 * indexed by octaves above 16 Hz (64 steps per octave, 11 octaves).
 */
export const G_STEPS = 64
export const G_OCTAVES = 11
export function makeGTable(sr: number): Float64Array {
  const t = new Float64Array(G_STEPS * G_OCTAVES + 2)
  for (let i = 0; i < t.length; i++) t[i] = Math.tan((Math.PI * Math.min(16 * Math.pow(2, i / G_STEPS), sr * 0.45)) / sr)
  return t
}

/** One cycle of a sine in 4096 steps, plus a guard sample for interpolation. */
export const SINE_BITS = 12
export const SINE_SIZE = 1 << SINE_BITS
export const SINE = new Float64Array(SINE_SIZE + 1)
for (let i = 0; i <= SINE_SIZE; i++) SINE[i] = Math.sin((TAU * i) / SINE_SIZE)

/** Time constant -> one-pole coefficient (per sample). */
export const onePole = (seconds: number, sr: number) => (seconds <= 0 ? 1 : 1 - Math.exp(-1 / (seconds * sr)))

/*
 * A note on style. V8 (Chrome, Edge) boxes a floating-point number on the heap
 * whenever it is stored in an object field or passed to / returned from a
 * function it did not inline. In an audio callback that turns into a steady
 * stream of garbage. So the classes below keep their running state in typed
 * arrays and process whole runs of samples in place: `run(buf, from, to)`.
 */

export const ENV_V = 0

/** Analog-style ADSR: exponential segments, attack overshoots its target. Value is st[ENV_V]. */
export class ADSR {
  /** [value, attack, decay, release, sustain, attack/block, decay/block, release/block] */
  st = new Float64Array(8)
  /** 0 idle, 1 attack, 2 decay/sustain, 3 release */
  stage = 0
  /** `block` is the number of samples tickBlock() advances by. */
  set(a: number, d: number, s: number, r: number, sr: number, block = 1) {
    const st = this.st
    st[1] = 1 - Math.exp(-1 / (Math.max(a, 0.0005) * sr * 0.35))
    st[2] = 1 - Math.exp(-1 / (Math.max(d, 0.001) * sr * 0.22))
    st[3] = 1 - Math.exp(-1 / (Math.max(r, 0.001) * sr * 0.22))
    st[4] = s
    st[5] = 1 - Math.pow(1 - st[1], block)
    st[6] = 1 - Math.pow(1 - st[2], block)
    st[7] = 1 - Math.pow(1 - st[3], block)
  }
  gate(on: boolean) {
    if (on) this.stage = 1
    else if (this.stage !== 0) this.stage = 3
  }
  kill() {
    this.stage = 0
    this.st[0] = 0
  }
  /** Advance by one control block. */
  tickBlock() {
    const st = this.st
    const stage = this.stage
    if (stage === 1) {
      st[0] += (1.25 - st[0]) * st[5]
      if (st[0] >= 1) {
        st[0] = 1
        this.stage = 2
      }
    } else if (stage === 2) st[0] += (st[4] - st[0]) * st[6]
    else if (stage === 3) {
      st[0] -= st[0] * st[7]
      if (st[0] < 0.0002) {
        st[0] = 0
        this.stage = 0
      }
    }
  }
  /** Write n per-sample envelope values to out[0..n). */
  run(out: Float64Array, n: number) {
    const st = this.st
    let v = st[0]
    let stage = this.stage
    const aC = st[1]
    const dC = st[2]
    const rC = st[3]
    const s = st[4]
    for (let i = 0; i < n; i++) {
      if (stage === 1) {
        v += (1.25 - v) * aC
        if (v >= 1) {
          v = 1
          stage = 2
        }
      } else if (stage === 2) v += (s - v) * dC
      else if (stage === 3) {
        v -= v * rC
        if (v < 0.0002) {
          v = 0
          stage = 0
        }
      }
      out[i] = v
    }
    st[0] = v
    this.stage = stage
  }
}

export type BiquadType = 'lp' | 'hp' | 'bp' | 'peak' | 'ls' | 'hs' | 'notch' | 'ap'

/** RBJ biquad, transposed direct form II. */
export class Biquad {
  /** coefficients [b0, b1, b2, a1, a2] */
  c = new Float64Array([1, 0, 0, 0, 0])
  s = new Float64Array(2)
  /** true when the filter is a pass-through (zero gain) and can be skipped */
  flat = true
  set(type: BiquadType, f: number, q: number, gainDb: number, sr: number) {
    f = clamp(f, 10, sr * 0.49)
    const w = (TAU * f) / sr
    const cs = Math.cos(w)
    const sn = Math.sin(w)
    const alpha = sn / (2 * Math.max(q, 0.05))
    const A = Math.pow(10, gainDb / 40)
    let b0 = 1,
      b1 = 0,
      b2 = 0,
      a0 = 1,
      a1 = 0,
      a2 = 0
    switch (type) {
      case 'lp':
        b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha
        break
      case 'hp':
        b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha
        break
      case 'bp':
        b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha
        break
      case 'notch':
        b0 = 1; b1 = -2 * cs; b2 = 1; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha
        break
      case 'ap':
        b0 = 1 - alpha; b1 = -2 * cs; b2 = 1 + alpha; a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha
        break
      case 'peak':
        b0 = 1 + alpha * A; b1 = -2 * cs; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cs; a2 = 1 - alpha / A
        break
      case 'ls': {
        const sq = 2 * Math.sqrt(A) * alpha
        b0 = A * (A + 1 - (A - 1) * cs + sq); b1 = 2 * A * (A - 1 - (A + 1) * cs); b2 = A * (A + 1 - (A - 1) * cs - sq)
        a0 = A + 1 + (A - 1) * cs + sq; a1 = -2 * (A - 1 + (A + 1) * cs); a2 = A + 1 + (A - 1) * cs - sq
        break
      }
      case 'hs': {
        const sq = 2 * Math.sqrt(A) * alpha
        b0 = A * (A + 1 + (A - 1) * cs + sq); b1 = -2 * A * (A - 1 + (A + 1) * cs); b2 = A * (A + 1 + (A - 1) * cs - sq)
        a0 = A + 1 - (A - 1) * cs + sq; a1 = 2 * (A - 1 - (A + 1) * cs); a2 = A + 1 - (A - 1) * cs - sq
        break
      }
    }
    const inv = 1 / a0
    const c = this.c
    c[0] = b0 * inv
    c[1] = b1 * inv
    c[2] = b2 * inv
    c[3] = a1 * inv
    c[4] = a2 * inv
    this.flat = (type === 'peak' || type === 'ls' || type === 'hs') && Math.abs(gainDb) < 0.01
  }
  /** Filter buf[from..to) in place. */
  run(buf: Float32Array | Float64Array, from: number, to: number) {
    const c = this.c
    const b0 = c[0]
    const b1 = c[1]
    const b2 = c[2]
    const a1 = c[3]
    const a2 = c[4]
    const s = this.s
    let z1 = s[0]
    let z2 = s[1]
    for (let i = from; i < to; i++) {
      const x = buf[i]
      const y = b0 * x + z1
      z1 = b1 * x - a1 * y + z2
      z2 = b2 * x - a2 * y
      buf[i] = y
    }
    // flush denormals
    s[0] = z1 < 1e-20 && z1 > -1e-20 ? 0 : z1
    s[1] = z2 < 1e-20 && z2 > -1e-20 ? 0 : z2
  }
  reset() {
    this.s[0] = this.s[1] = 0
  }
  /** Magnitude response at frequency f (for drawing). */
  mag(f: number, sr: number): number {
    const w = (TAU * f) / sr
    const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w)
    const c = this.c
    const nr = c[0] + c[1] * c1 + c[2] * c2, ni = -(c[1] * s1 + c[2] * s2)
    const dr = 1 + c[3] * c1 + c[4] * c2, di = -(c[3] * s1 + c[4] * s2)
    return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
  }
}

/** Zero-delay state-variable filter (trapezoidal). Stable under fast modulation. */
export class SVF {
  s = new Float64Array(2)
  /** [g, k] */
  c = new Float64Array([0.1, 1.4])
  set(fc: number, q: number, sr: number) {
    this.c[0] = Math.tan((Math.PI * clamp(fc, 16, sr * 0.45)) / sr)
    this.c[1] = 1 / Math.max(q, 0.3)
  }
  /** Filter in place. mode: 0 low-pass, 1 band-pass, 2 high-pass. */
  run(buf: Float32Array | Float64Array, from: number, to: number, mode: number) {
    const g = this.c[0]
    const k = this.c[1]
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    const a3 = g * a2
    const s = this.s
    let ic1 = s[0]
    let ic2 = s[1]
    for (let i = from; i < to; i++) {
      const x = buf[i]
      const v3 = x - ic2
      const v1 = a1 * ic1 + a2 * v3
      const v2 = ic2 + a2 * ic1 + a3 * v3
      ic1 = 2 * v1 - ic1
      ic2 = 2 * v2 - ic2
      buf[i] = mode === 0 ? v2 : mode === 1 ? v1 : x - k * v1 - v2
    }
    s[0] = ic1 < 1e-20 && ic1 > -1e-20 ? 0 : ic1
    s[1] = ic2 < 1e-20 && ic2 > -1e-20 ? 0 : ic2
  }
  reset() {
    this.s[0] = this.s[1] = 0
  }
}

/** One-pole low-pass / high-pass. */
export class OnePole {
  /** [state, coefficient] */
  s = new Float64Array([0, 1])
  setFreq(f: number, sr: number) {
    this.s[1] = 1 - Math.exp((-TAU * clamp(f, 1, sr * 0.49)) / sr)
  }
  lp(buf: Float32Array | Float64Array, from: number, to: number) {
    const a = this.s[1]
    let z = this.s[0]
    for (let i = from; i < to; i++) {
      z += (buf[i] - z) * a
      buf[i] = z
    }
    this.s[0] = z < 1e-20 && z > -1e-20 ? 0 : z
  }
  hp(buf: Float32Array | Float64Array, from: number, to: number) {
    const a = this.s[1]
    let z = this.s[0]
    for (let i = from; i < to; i++) {
      const x = buf[i]
      z += (x - z) * a
      buf[i] = x - z
    }
    this.s[0] = z < 1e-20 && z > -1e-20 ? 0 : z
  }
}

/**
 * Delay line storage: a power-of-two buffer and a write index. Effects read and
 * write it inline (buf[(w - d) & mask]) so that no call sits in the sample loop.
 */
export class Delay {
  buf: Float32Array
  mask: number
  w = 0
  constructor(maxSamples: number) {
    let n = 16
    while (n < maxSamples + 4) n <<= 1
    this.buf = new Float32Array(n)
    this.mask = n - 1
  }
  clear() {
    this.buf.fill(0)
  }
}

/**
 * Look-ahead brickwall limiter. The gain is the sliding minimum of the wanted
 * gain, box-smoothed over the look-ahead, so it is fully down when the peak arrives.
 */
export class Limiter {
  private n: number
  private dl: Float32Array
  private dr: Float32Array
  private gains: Float64Array
  private box: Float64Array
  private w = 0
  private bw = 0
  private minAge = 0
  /** [envelope, sliding minimum, box sum, lowest gain of the last call, release coefficient, ceiling] */
  private st = new Float64Array(6)
  constructor(sr: number, lookaheadMs = 1.5, releaseMs = 120) {
    this.n = Math.max(8, Math.round((sr * lookaheadMs) / 1000))
    this.dl = new Float32Array(this.n)
    this.dr = new Float32Array(this.n)
    this.gains = new Float64Array(this.n).fill(1)
    this.box = new Float64Array(this.n).fill(1)
    this.st[1] = 1
    this.st[2] = this.n
    this.st[3] = 1
    this.st[4] = Math.exp(-1 / ((releaseMs / 1000) * sr))
    this.st[5] = 0.97
  }
  setRelease(ms: number, sr: number) {
    this.st[4] = Math.exp(-1 / ((ms / 1000) * sr))
  }
  get ceiling(): number {
    return this.st[5]
  }
  set ceiling(v: number) {
    this.st[5] = v
  }
  /** lowest gain applied in the last process() call (1 = no reduction) */
  get gr(): number {
    return this.st[3]
  }
  process(L: Float32Array, R: Float32Array, from: number, to: number) {
    const n = this.n
    const gains = this.gains
    const box = this.box
    const dlb = this.dl
    const drb = this.dr
    const st = this.st
    const rel = st[4]
    const c = st[5]
    let env = st[0]
    let min = st[1]
    let sum = st[2]
    let w = this.w
    let bw = this.bw
    let minAge = this.minAge
    let grMin = 1
    for (let i = from; i < to; i++) {
      const l = L[i]
      const r = R[i]
      const al = l < 0 ? -l : l
      const ar = r < 0 ? -r : r
      const a = al > ar ? al : ar
      env = a > env ? a : env * rel
      const want = env > c ? c / env : 1
      // sliding minimum over the last n wanted gains
      gains[w] = want
      if (want <= min) {
        min = want
        minAge = 0
      } else if (++minAge >= n) {
        let m = 1
        let age = 0
        for (let j = 0; j < n; j++) {
          const g = gains[(w - j + n) % n]
          if (g < m) {
            m = g
            age = j
          }
        }
        min = m
        minAge = age
      }
      // box smoothing of the minimum (read before update, so every averaged
      // window already contains the sample that is about to leave the delay)
      const g = sum / n
      if (g < grMin) grMin = g
      sum += min - box[bw]
      box[bw] = min
      bw = bw + 1 === n ? 0 : bw + 1
      // delayed signal
      const dl = dlb[w]
      const dr = drb[w]
      dlb[w] = l
      drb[w] = r
      w = w + 1 === n ? 0 : w + 1
      L[i] = dl * g
      R[i] = dr * g
    }
    st[0] = env < 1e-20 ? 0 : env
    st[1] = min
    st[2] = sum
    st[3] = grMin
    this.w = w
    this.bw = bw
    this.minAge = minAge
  }
}

/** Linear-interpolated stereo read from an audio buffer, used by clips and the sampler. */
export function lerpAt(buf: Float32Array, pos: number): number {
  const i = pos | 0
  if (i < 0 || i >= buf.length - 1) return i === buf.length - 1 ? buf[i] : 0
  const f = pos - i
  return buf[i] + (buf[i + 1] - buf[i]) * f
}

// ---------------------------------------------------------------- oversampling

/** Modified Bessel function I0, for the Kaiser window. */
function bessel0(x: number): number {
  let sum = 1
  let term = 1
  for (let k = 1; k < 40; k++) {
    term *= (x / (2 * k)) * (x / (2 * k))
    sum += term
    if (term < 1e-12 * sum) break
  }
  return sum
}

/**
 * One half-band stage: doubles or halves the sample rate with a linear-phase
 * low-pass at a quarter of the higher rate. Every other tap of such a filter is
 * zero, so it costs M + 1 multiplications per sample pair (filter length 2M + 1).
 */
class HalfBand {
  private M: number
  /** twice the non-zero outer taps: c[j] = 2 h[2j], j = 0..M */
  private c: Float64Array
  private upH: Float64Array
  private dnH: Float64Array
  constructor(M: number, beta: number, maxIn: number) {
    this.M = M
    const c = new Float64Array(M + 1)
    let sum = 0
    for (let j = 0; j <= M; j++) {
      const k = 2 * j - M // distance from the centre tap, always odd
      const w = bessel0(beta * Math.sqrt(1 - (k / (M + 1)) * (k / (M + 1)))) / bessel0(beta)
      c[j] = (Math.sin((Math.PI * k) / 2) / ((Math.PI * k) / 2)) * w
      sum += c[j]
    }
    // unity gain: the outer taps of the up-sampler (times 2) must add up to 1
    for (let j = 0; j <= M; j++) c[j] /= sum
    this.c = c
    this.upH = new Float64Array(M + maxIn)
    this.dnH = new Float64Array(2 * M + 2 * maxIn)
  }
  /** n samples of inp (from inOff) become 2n samples in out. */
  up(inp: Float32Array | Float64Array, inOff: number, n: number, out: Float64Array) {
    const M = this.M
    const h = this.upH
    const c = this.c
    const d = (M - 1) >> 1
    for (let i = 0; i < n; i++) h[M + i] = inp[inOff + i]
    for (let i = 0; i < n; i++) {
      const p = M + i
      let acc = 0
      for (let j = 0; j <= M; j++) acc += c[j] * h[p - j]
      out[2 * i] = acc
      out[2 * i + 1] = h[p - d]
    }
    h.copyWithin(0, n, n + M)
  }
  /** 2n samples of inp become n samples in out (from outOff). */
  down(inp: Float64Array, n: number, out: Float32Array | Float64Array, outOff: number) {
    const M = this.M
    const h = this.dnH
    const c = this.c
    const M2 = 2 * M
    const n2 = 2 * n
    for (let i = 0; i < n2; i++) h[M2 + i] = inp[i]
    for (let i = 0; i < n; i++) {
      const q = M2 + 2 * i
      let acc = h[q - M]
      for (let j = 0; j <= M; j++) acc += c[j] * h[q - 2 * j]
      out[outOff + i] = acc * 0.5
    }
    h.copyWithin(0, n2, n2 + M2)
  }
}

/**
 * Four times oversampling for wave shapers. Call up(), reshape `x[0 .. 4n)` in
 * place, then call down(). Runs of at most 128 samples.
 */
export class Oversampler4 {
  x = new Float64Array(512)
  private mid = new Float64Array(256)
  // The first stage sits next to the audible band and is the long one. The
  // second only has to clear the wide gap up at twice the rate.
  private a = new HalfBand(23, 8, 128)
  private b = new HalfBand(9, 7, 256)
  up(buf: Float32Array | Float64Array, from: number, to: number) {
    const n = to - from
    this.a.up(buf, from, n, this.mid)
    this.b.up(this.mid, 0, 2 * n, this.x)
  }
  down(buf: Float32Array | Float64Array, from: number, to: number) {
    const n = to - from
    this.b.down(this.x, 2 * n, this.mid, 0)
    this.a.down(this.mid, n, buf, from)
  }
}
