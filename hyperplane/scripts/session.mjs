import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { existsSync, rmSync } from 'node:fs'
import { localServer } from './serve.mjs'
import { root, state, text, origin, api } from './common.mjs'

const run = process.argv[2] === 'run'
const port = Number(process.env.SHOW_PORT || 46252)
if (!Number.isInteger(port) || port < 1024 || port > 65535 || origin.endsWith(':' + port))
  throw Error('Choose a free SHOW_PORT above 1023, distinct from LAB_PORT')
const show = localServer({ live: true })
show.listen(port, '127.0.0.1')
await once(show, 'listening')
console.log('Live view at http://127.0.0.1:' + port + '/')
const command = (script, ...args) =>
  spawn(process.execPath, [join(root, 'scripts', script + '.mjs'), ...args], {
    cwd: root,
    stdio: 'inherit'
  })
let host,
  supervisor,
  stopping = false
const stop = () => {
  if (stopping) return
  stopping = true
  if (supervisor && supervisor.exitCode === null) supervisor.kill('SIGTERM')
  if (host && host.exitCode === null) host.kill('SIGTERM')
  show.closeAllConnections()
  show.close()
}
for (const name of ['SIGINT', 'SIGTERM']) process.on(name, stop)
if (run) {
  try {
    if (existsSync(join(state, 'running')))
      throw Error('This lab already has a server. Use ./lab monitor and ./lab auto.')
    if (!existsSync(join(root, '.lab/bin/api'))) throw Error('Run ./lab setup first')
    host = command('runtime')
    host.on('exit', (code) => {
      if (!stopping) process.exitCode = code || 1
      stop()
    })
    const end = Date.now() + 75_000
    while (!stopping) {
      const lock = join(state, 'running')
      if (existsSync(lock) && text(lock) === String(host.pid)) {
        try {
          if ((await api('health')).ok) break
        } catch {}
      }
      if (Date.now() > end) throw Error('The local API did not become ready')
      await delay(400)
    }
    if (!stopping) {
      console.log('Board at ' + origin + '/board')
      supervisor = command('autonomy', ...process.argv.slice(3))
      supervisor.on('exit', (code, signal) => {
        const lock = join(state, 'supervisor.pid')
        if (existsSync(lock) && text(lock) === String(supervisor.pid)) rmSync(lock, { force: true })
        if (stopping) return
        if (code !== 0) {
          process.exitCode = code || 1
          console.error(
            'The supervisor stopped (' +
              (signal || code) +
              '). Inspect the workspace and resume with ./lab auto.'
          )
        } else console.log('Workflow finished. Read the decision in the live view.')
        console.log('Press Ctrl+C to stop the private server.')
      })
    }
  } catch (e) {
    stop()
    throw e
  }
}
