import { join } from 'node:path'
import { copyFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs'
import { root, sha, text } from './common.mjs'

// Both names have appeared in builder import maps. The bytes are always the
// unmodified, minified r180 distribution, selected by hash outside the target.
export function moduleName(html) {
  return html.includes('three.module.min.js') ? 'three.module.min.js' : 'three.module.js'
}
export function supplyThree(dir) {
  const wanted = existsSync(join(dir, 'index.html'))
    ? moduleName(text(join(dir, 'index.html')))
    : 'three.module.js'
  const source = join(root, 'game/lib')
  const dest = join(dir, 'lib')
  mkdirSync(dest, { recursive: true })
  const files = [
    ['LICENSE', 'LICENSE', 'bfe119ea4fd413f5f7ca3fcd63adb0c4a073ed39daa2fe7d3e6b769e21272601'],
    [
      'three.core.min.js',
      'three.core.min.js',
      '61ba0df005b05991361d040d8ff670e1aadfd0ce7aeebd1fdb0725957a8957de'
    ],
    [
      existsSync(join(source, 'three.module.js')) ? 'three.module.js' : 'three.module.min.js',
      wanted,
      'e2b5ee6bccd38fd6d8a2428546b83c5f2426d84b152ef82be8055556e3b40eb6'
    ]
  ]
  for (const [name, out, hash] of files) {
    if (sha(readFileSync(join(source, name))) !== hash) throw Error('Three.js source changed')
    copyFileSync(join(source, name), join(dest, out))
  }
}
