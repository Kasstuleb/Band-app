import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { packKeys } from '../src/audio/packs'
import { newPlugin } from '../src/core/factory'
import { matchFiles, readPack, toPcm, type PackInfo } from '../src/core/pack'
import { installPack, packBlob, packOf } from '../src/state/packs'

const text = (o: object = {}) => JSON.stringify({ musiPack: 1, id: 'fun', name: 'Fun', version: 'a', files: { Dog: 'sounds/dog.flac', Cat: 'sounds/cat.flac' }, ...o })
const info = readPack(text())!

describe('recordings for the app’s own instruments', () => {
  it('reads what a pack says about itself, and turns away what is not one', () => {
    expect(info.files.Dog).toBe('sounds/dog.flac')
    expect(readPack('nope')).toBeNull()
    expect(readPack('{}')).toBeNull()
    expect(readPack(text({ musiPack: 2 }))).toBeNull()
    expect(readPack(text({ id: '../x' }))).toBeNull()
    expect(readPack(text({ files: {} }))).toBeNull()
  })
  it('finds the files in the zip, in a folder in the zip, or picked loose', () => {
    expect(matchFiles(info, '', new Map([['sounds/dog.flac', 1], ['x.wav', 2]]))).toEqual(new Map([['Dog', 1]]))
    expect(matchFiles(info, 'Pack/', new Map([['Pack/sounds/dog.flac', 1], ['Pack/sounds/cat.flac', 2]])).size).toBe(2)
    expect(matchFiles(info, '', new Map([['cat.flac', 2]])).get('Cat')).toBe(2)
  })
  it('mixes to one channel of whole numbers without wrapping round', () => {
    expect([...toPcm([new Float32Array([1.5, -1, 0.5]), new Float32Array([1.5, -1, -0.5])])]).toEqual([32767, -32767, 0])
  })
  it('keeps a pack, replaces it with a newer one and clears the old files away', async () => {
    const blob = (s: string) => new Blob([s])
    await installPack(info, new Map([['Dog', blob('d')], ['Cat', blob('c')]]))
    expect(await packBlob(info, 'Dog')).toBeTruthy()
    const next: PackInfo = { ...info, version: 'b' }
    // the cat did not come along: it is not promised
    await installPack(next, new Map([['Dog', blob('e')]]))
    expect(Object.keys(packOf('fun')!.files)).toEqual(['Dog'])
    expect(await packBlob(info, 'Dog')).toBeUndefined()
    expect(await packBlob(next, 'Dog')).toBeTruthy()
  })
  it('asks for nothing when there is no pack, or no instrument that has one', () => {
    expect(packKeys([null, newPlugin('keys')], () => info).size).toBe(0)
  })
})
