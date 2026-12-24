/** Encode PCM as a WAV file. bits: 16 or 24 (integer) or 32 (float). */
export function encodeWav(ch: Float32Array[], sr: number, bits: 16 | 24 | 32 = 16): ArrayBuffer {
  const n = ch[0]?.length ?? 0
  const nc = ch.length
  const bytes = bits / 8
  const dataLen = n * nc * bytes
  const buf = new ArrayBuffer(44 + dataLen)
  const v = new DataView(buf)
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + dataLen, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, bits === 32 ? 3 : 1, true)
  v.setUint16(22, nc, true)
  v.setUint32(24, sr, true)
  v.setUint32(28, sr * nc * bytes, true)
  v.setUint16(32, nc * bytes, true)
  v.setUint16(34, bits, true)
  str(36, 'data')
  v.setUint32(40, dataLen, true)
  let o = 44
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nc; c++) {
      const x = ch[c][i]
      if (bits === 32) v.setFloat32(o, x, true)
      else {
        const s = x < -1 ? -1 : x > 1 ? 1 : x
        if (bits === 16) v.setInt16(o, Math.round(s * 32767), true)
        else {
          const q = Math.round(s * 8388607)
          v.setUint8(o, q & 255)
          v.setUint8(o + 1, (q >> 8) & 255)
          v.setUint8(o + 2, (q >> 16) & 255)
        }
      }
      o += bytes
    }
  }
  return buf
}

/** Min/max overview of a channel for waveform drawing: 2 values per bucket. */
export function overview(data: Float32Array, bucket: number): Float32Array {
  const n = Math.ceil(data.length / bucket)
  const out = new Float32Array(n * 2)
  for (let b = 0; b < n; b++) {
    let lo = 1
    let hi = -1
    const end = Math.min(data.length, (b + 1) * bucket)
    for (let i = b * bucket; i < end; i++) {
      const x = data[i]
      if (x < lo) lo = x
      if (x > hi) hi = x
    }
    out[b * 2] = lo
    out[b * 2 + 1] = hi
  }
  return out
}
