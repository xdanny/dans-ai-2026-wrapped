import { spawn, execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  lstatSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { createServer } from 'node:net'

const root = fileURLToPath(new URL('..', import.meta.url))
const lab = join(root, '.lab'),
  runtime = join(lab, 'runtime'),
  state = join(lab, 'state')
const port = Number(process.env.LAB_PORT || 46251)
const pg =
  process.env.PG_BIN ||
  join(
    root,
    'node_modules',
    '@embedded-postgres',
    process.platform + '-' + process.arch,
    'native',
    'bin'
  )
const run = (command, ...args) => execFileSync(join(pg, command), args, { stdio: 'inherit' })
const dir = join(state, 'pgdata'),
  marker = join(state, 'owned')
const identity = 'flight-lab-1'
for (const path of [lab, state, dir])
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw Error('Refusing symlink ' + path)
if (existsSync(state) && readFileSync(marker, 'utf8') !== identity)
  throw Error('This directory is not a flight lab')
if (process.argv[2] === 'reset') {
  if (
    ['running', 'supervisor.pid'].some((f) => existsSync(join(state, f))) ||
    existsSync(join(dir, 'postmaster.pid'))
  )
    throw Error('Stop the live lab before resetting')
  if (existsSync(marker)) rmSync(state, { recursive: true })
  console.log('Removed the private runtime state. Bundled evidence and game are unchanged.')
  process.exit()
}
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid LAB_PORT')
const probe = createServer()
probe.listen(port, '127.0.0.1')
await once(probe, 'listening')
probe.close()
if (!existsSync(state)) {
  mkdirSync(state, { mode: 0o700 })
  writeFileSync(marker, identity, { flag: 'wx', mode: 0o600 })
}
chmodSync(state, 0o700)
for (const name of ['target', 'runs', 'sessions', 'socket'])
  mkdirSync(join(state, name), { mode: 0o700, recursive: true })
const preferred = join(state, 'socket')
const short = Buffer.byteLength(preferred) > 88
// The socket itself has a kernel path length limit. A private, temporary
// socket directory keeps the data and run files in this checkout.
const socket = short
  ? mkdtempSync(join(Buffer.byteLength(tmpdir()) < 64 ? tmpdir() : '/tmp', 'flight-'))
  : preferred
if (!existsSync(join(dir, 'PG_VERSION')))
  run(
    'initdb',
    '-D',
    dir,
    '-U',
    'flight',
    '--no-locale',
    '--encoding=UTF8',
    '--auth-local=trust',
    '--auth-host=reject'
  )
const ctl = (...args) => run('pg_ctl', '-D', dir, '-w', ...args)
const lock = join(state, 'running')
writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
let started = false
try {
  // No TCP listener. Keep the Unix socket inside a private directory.
  const quoted = socket.replaceAll("'", "'\\''")
  ctl(
    '-l',
    join(state, 'postgres.log'),
    '-o',
    "-h '' -k '" + quoted + "' -p 35421 -c unix_socket_permissions=0700",
    'start'
  )
  started = true
  const env = Object.fromEntries(
    [
      'HOME',
      'PATH',
      'CODEX_HOME',
      'LANG',
      'TMPDIR',
      'LC_ALL',
      'USER',
      'SHELL',
      'SSL_CERT_FILE',
      'SSL_CERT_DIR'
    ]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]])
  )
  writeFileSync(join(state, 'port'), String(port))
  console.log('Hyperplane Board at http://127.0.0.1:' + port + '/board')
  const api = spawn(join(lab, 'bin', 'api'), [], {
    cwd: runtime,
    stdio: 'inherit',
    env: {
      ...env,
      HYPERPLANE_ADDR: '127.0.0.1:' + port,
      HYPERPLANE_PLATFORM_ROOT: runtime,
      HYPERPLANE_WEB_DIR: join(runtime, 'apps/web/dist'),
      HYPERPLANE_RUNS_DIR: join(state, 'runs'),
      HYPERPLANE_TARGET_ROOT: join(state, 'target'),
      HYPERPLANE_SEED_DEFAULTS: 'off',
      HYPERPLANE_CODEX_EXECUTABLE: join(root, 'scripts', 'codex-clean.mjs'),
      HYPERPLANE_MODEL: 'gpt-6.3-astra',
      DATABASE_URL:
        'postgres://flight@/postgres?sslmode=disable&port=35421&host=' + encodeURIComponent(socket)
    }
  })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => api.kill('SIGTERM'))
  process.exitCode = (await once(api, 'exit'))[0] ?? 1
} finally {
  if (started) ctl('-m', 'fast', 'stop')
  if (short) rmSync(socket, { recursive: true, force: true })
  rmSync(join(state, 'port'), { force: true })
  rmSync(lock, { force: true })
}
