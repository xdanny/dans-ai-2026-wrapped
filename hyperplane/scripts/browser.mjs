import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './common.mjs'

// Playwright resolves the browser location when it loads. Prefer the private installation.
if (existsSync(join(root, '.lab/browsers')))
  process.env.PLAYWRIGHT_BROWSERS_PATH = join(root, '.lab/browsers')
export async function browser(channel) {
  const { chromium } = await import('playwright')
  const libs = join(root, '.lab/libs/usr/lib/x86_64-linux-gnu')
  return chromium.launch({
    ...(channel ? {channel} : {}),
    env: {
      ...process.env,
      ...(existsSync(libs)
        ? {
            LD_LIBRARY_PATH:
              libs + (process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : '')
          }
        : {})
    },
    args: [
      '--disable-gpu-compositing',
      '--use-gl=angle',
      '--use-angle=swiftshader-webgl',
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows'
    ]
  })
}
export async function renderer(page) {
  return page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return 'WebGL2 unavailable'
    const name = gl.getParameter(
      gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL
    )
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return name
  })
}
