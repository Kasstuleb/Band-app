import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { packKeys } from '../src/audio/packs'
import { newPlugin } from '../src/core/factory'
import { audioRefs, laterVersion, matchFiles, readCatalog, readPack, readSounds, renameAudio, toPcm, type PackInfo } from '../src/core/pack'
import { askShelf, installPack, keepAll, packBlob, packHas, packOf, readShelf } from '../src/state/packs'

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

describe('packs from the shelf on the web', () => {
  const pack = (version: string, files: Record<string, string>) => JSON.stringify({ musiPack: 1, id: 'winds', name: 'Winds', version, files, data: { v: version }, credits: [{ what: 'Sax', by: 'Someone', licence: 'CC BY 4.0', url: 'https://example.org' }] })
  const catalog = (version: string, more: object[] = []) => JSON.stringify({ musiCatalog: 1, packs: [{ id: 'winds', name: 'Winds', version, path: 'winds/', kind: 'instrument', access: 'free', bytes: 100 }, ...more] })
  /** A web with these pages; every address asked for is noted. */
  function web(pages: Record<string, string>) {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      const body = pages[url]
      return body === undefined ? { ok: false, status: 404 } : { ok: true, text: async () => body, blob: async () => new Blob([body]) }
    })
    return asked
  }
  afterEach(() => vi.unstubAllGlobals())

  it('reads a catalogue, and leaves out what makes no sense in it', () => {
    const list = readCatalog(catalog('2', [{ id: 'gold', name: 'Gold', path: 'gold/', access: 'premium', price: '4 €', kind: 'sounds' }, { id: 'Bad Id' }, { id: 'sneaky', path: '../elsewhere/' }, { id: 'far', path: 'https://example.org/x/' }]))!
    expect(list.map((e) => [e.id, e.access, e.kind, e.path])).toEqual([
      ['winds', 'free', 'instrument', 'winds/'],
      ['gold', 'premium', 'sounds', 'gold/'],
    ])
    expect(list[1].price).toBe('4 €')
    expect(readCatalog('{}')).toBeNull()
    expect(readCatalog('nope')).toBeNull()
  })

  it('knows which version is the later one', () => {
    expect(laterVersion('2', '1')).toBe(true)
    expect(laterVersion('1.10', '1.9')).toBe(true)
    expect(laterVersion('1', '1')).toBe(false)
    expect(laterVersion('1', '2')).toBe(false)
  })

  it('takes a pack from the shelf by its list alone, fetches a recording the first time it is played, and keeps it', async () => {
    const asked = web({ 'https://x.test/packs/catalog.json': catalog('5'), 'https://x.test/packs/winds/musi-pack.json': pack('5', { a: 'a b.flac', b: 'sub/b.flac' }), 'https://x.test/packs/winds/a%20b.flac': 'AAA', 'https://x.test/packs/winds/sub/b.flac': 'BBB' })
    await readShelf('https://x.test/packs/')
    const p = packOf('winds')!
    expect([p.version, p.base, Object.keys(p.files).length]).toEqual(['5', 'https://x.test/packs/winds/', 2])
    // nothing was fetched but the two lists
    expect(asked.length).toBe(2)
    expect(await packHas(p, 'a')).toBe(false)
    expect(await (await packBlob(p, 'a'))!.text()).toBe('AAA')
    expect(await packHas(p, 'a')).toBe(true)
    await packBlob(p, 'a')
    expect(asked.filter((u) => u.endsWith('.flac')).length).toBe(1)
    // with no network a recording that is not here is simply not to be had
    web({})
    expect(await packBlob(p, 'b')).toBeUndefined()
    expect(await (await packBlob(p, 'a'))!.text()).toBe('AAA')
  })

  it('moves to a later version on the shelf, never back to an earlier one, and clears the old recordings away', async () => {
    const old = packOf('winds')!
    web({ 'https://x.test/packs/catalog.json': catalog('4'), 'https://x.test/packs/winds/musi-pack.json': pack('4', { a: 'a.flac' }) })
    await readShelf('https://x.test/packs/')
    expect(packOf('winds')!.version).toBe('5')
    web({ 'https://x.test/packs/catalog.json': catalog('6'), 'https://x.test/packs/winds/musi-pack.json': pack('6', { a: 'a.flac', c: 'c.flac' }), 'https://x.test/packs/winds/a.flac': 'A6', 'https://x.test/packs/winds/c.flac': 'C6' })
    await readShelf('https://x.test/packs/')
    const now = packOf('winds')!
    expect(now.version).toBe('6')
    await new Promise((r) => setTimeout(r, 20))
    expect(await packHas(old, 'a')).toBe(false)
    // all of it, for playing without a network
    const steps: number[] = []
    expect(await keepAll('winds', (d) => steps.push(d))).toBe(2)
    expect(steps.at(-1)).toBe(2)
    expect(await packHas(now, 'c')).toBe(true)
  })

  it('a premium pack is listed but not handed out, and a shelf that is not there changes nothing', async () => {
    web({ 'https://x.test/packs/catalog.json': JSON.stringify({ musiCatalog: 1, packs: [{ id: 'gold', name: 'Gold', path: 'gold/', kind: 'instrument', access: 'premium' }] }), 'https://x.test/packs/gold/musi-pack.json': JSON.stringify({ musiPack: 1, id: 'gold', files: { a: 'a.flac' } }) })
    await readShelf('https://x.test/packs/')
    expect(packOf('gold')).toBeUndefined()
    web({})
    await readShelf('https://nowhere.test/packs/')
    expect(packOf('winds')!.version).toBe('6')
  })

  it('a shelf that could not be read when the app opened is asked again when the network is back, and then left alone', async () => {
    const on = new Map<string, () => void>()
    const ears = { addEventListener: (n: string, f: () => void) => void on.set(n, f), removeEventListener: (n: string) => void on.delete(n) }
    vi.stubGlobal('window', ears)
    vi.stubGlobal('document', { ...ears, visibilityState: 'visible' })
    const rest = () => new Promise((r) => setTimeout(r, 20))
    try {
      web({})
      askShelf('https://y.test/packs/')
      await rest()
      expect([...on.keys()].sort()).toEqual(['online', 'visibilitychange'])
      const asked = web({ 'https://y.test/packs/catalog.json': catalog('7').replaceAll('x.test', 'y.test'), 'https://y.test/packs/winds/musi-pack.json': pack('7', { a: 'a.flac' }) })
      // looking away and back at once is no reason to ask again
      on.get('visibilitychange')!()
      await rest()
      expect(asked.length).toBe(0)
      on.get('online')!()
      await rest()
      expect(packOf('winds')!.version).toBe('7')
      expect(on.size).toBe(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('sounds handed from one player to another', () => {
  it('finds the sound files a sound plays, and calls them by other names without touching the rest', () => {
    const data = { zones: [{ audioId: 'x1', root: 60 }, { audioId: 'x2', root: 62 }, { audioId: 'x1', root: 64 }], samples: { kick: { audioId: 'kit-kick-24', gain: 1 } } }
    expect(audioRefs(data)).toEqual(['x1', 'x2', 'kit-kick-24'])
    const moved = renameAudio(data, { x1: 's1', x2: 's2' })
    expect(moved.zones.map((z) => z.audioId)).toEqual(['s1', 's2', 's1'])
    expect(moved.samples.kick.audioId).toBe('kit-kick-24')
    expect(data.zones[0].audioId).toBe('x1')
  })
  it('reads a pack of sounds and turns away what is not one', () => {
    const text = JSON.stringify({ musiSounds: 1, name: 'My piano', by: 'Me', sounds: [{ name: 'My piano', plugin: 'sampler', params: { vol: 0.8, bad: 'x' }, data: { zones: [{ audioId: 's1' }] } }, { name: 'No', plugin: '../x' }], audio: { s1: 'audio/s1', s2: '../../etc' } })
    const p = readSounds(text)!
    expect([p.name, p.by, p.sounds.length]).toEqual(['My piano', 'Me', 1])
    expect(p.sounds[0].params).toEqual({ vol: 0.8 })
    expect(p.audio).toEqual({ s1: 'audio/s1' })
    expect(readSounds('{}')).toBeNull()
    expect(readSounds(JSON.stringify({ musiSounds: 1, sounds: [] }))).toBeNull()
  })
})
