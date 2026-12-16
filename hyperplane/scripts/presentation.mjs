import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './common.mjs'
const dist = join(root, '.lab/runtime/apps/web/dist')
copyFileSync(join(root, 'game/assets/fonts/space-grotesk.woff2'), join(dist, 'flight-sans.woff2'))
copyFileSync(join(root, 'studio/board.css'), join(dist, 'flight-board.css'))
const file = join(dist, 'index.html')
const html = readFileSync(file, 'utf8')
if (!html.includes('/flight-board.css'))
  writeFileSync(
    file,
    html.replace('</head>', '<link rel="stylesheet" href="/flight-board.css"></head>')
  )
