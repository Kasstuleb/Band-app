/**
 * The optional passphrase lock. The build is given the SHA-256 of
 * "band:" + passphrase (never the passphrase itself); the app asks for the
 * passphrase once on each device and compares hashes.
 *
 * This keeps a shared link to the people who were told the passphrase. It is
 * not strong protection: the app's files are public wherever it is hosted, and
 * songs never leave the device anyway, so there is nothing on a server to
 * guard. For a real login in front of the site, see the README.
 */
export async function lockHash(passphrase: string): Promise<string> {
  const data = new TextEncoder().encode('band:' + passphrase.trim())
  const sum = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
