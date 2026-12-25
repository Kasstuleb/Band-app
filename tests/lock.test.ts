import { describe, expect, it } from 'vitest'
import { lockHash } from '../src/core/lock'

describe('the passphrase lock', () => {
  it('hashes the passphrase the way the deploy workflow does: sha256 of "band:" + passphrase', async () => {
    // printf '%s' "band:open sesame" | sha256sum
    const want = '8a2f5c6cf8b4842e759e4bd39c6944c31566458e7f85028f1fcd6cab450d4644'
    expect(await lockHash('open sesame')).toBe(want)
    // spaces round it are forgiven; capitals are not
    expect(await lockHash('  open sesame ')).toBe(want)
    expect(await lockHash('Open sesame')).not.toBe(want)
  })
})
