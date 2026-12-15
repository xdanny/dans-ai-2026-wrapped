import { dirname, join } from 'node:path'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// Use the same check for the latest game and each historical source snapshot.
// The private archive still needs human review before distribution.
export function archiveFile(folder, name, from) {
  if (!name.split('/').every((part) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part)))
    throw Error('Invalid archive name')
  if (!lstatSync(from).isFile()) throw Error('Expected regular archive file')
  const data = readFileSync(from)
  if (
    !/\.(?:gz|jpg|webp|png|woff2)$/i.test(name) &&
    /\/(home|Users)\/|\bsk-[a-zA-Z0-9_-]{18,}|-----BEGIN [A-Z ]*PRIVATE KEY|<private_reasoning>/i.test(
      data.toString('utf8')
    )
  )
    throw Error('Review ' + name + ' for private data')
  const dest = join(folder, name)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, data, { flag: 'wx' })
}
