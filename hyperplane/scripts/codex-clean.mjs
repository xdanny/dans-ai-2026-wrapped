#!/usr/bin/env node
// The official SDK still owns the prompt, model, tools, sandbox and JSON protocol.
// Suppress session persistence and discard private reasoning before API logging.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

const [command, ...args] = process.argv.slice(2)
if (command !== 'exec' || !args.includes('gpt-6.3-astra'))
  throw Error('Expected an Astra exec turn')
const cli = fileURLToPath(new URL('../node_modules/@openai/codex/bin/codex.js', import.meta.url))
const child = spawn(process.execPath, [cli, 'exec', '--ephemeral', ...args], {
  stdio: ['inherit', 'pipe', 'inherit']
})
const finished = once(child, 'close')
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
for await (const line of createInterface({ input: child.stdout })) {
  if (!line) continue
  const event = JSON.parse(line)
  if (event.item?.type === 'reasoning' || event.type?.includes('reasoning')) continue
  process.stdout.write(line + '\n')
}
process.exitCode = (await finished)[0] ?? 1
