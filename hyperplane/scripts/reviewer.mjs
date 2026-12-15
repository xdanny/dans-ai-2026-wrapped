import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { model, root, sha, state } from './common.mjs'

// Fresh SDK threads receive only their own observations. No resumable sessions,
// model text logs or other reviewer output are part of the driver.
export const string = { type: 'string' }
export const choices = (values) => ({ type: 'string', enum: values })
export const list = (items, minItems = 0, maxItems = 5) => ({
  type: 'array',
  items,
  minItems,
  maxItems
})
export const fields = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false
})
export const roles = {
  designer:
    'You are an experienced game designer. Prioritize readable motion, physical cause and effect, fair recovery, game feel, mastery, variety and meaningful decisions.',
  gamer:
    'You are an avid arcade gamer. Test for instant fun, speed you can actually feel, risk worth taking, clear controls and an urge to play again. Be candid about friction or boredom.'
}
export async function consult(role, instruction, photos, schema, effort = 'medium') {
  if (!Object.hasOwn(roles, role)) throw Error('Unknown playtester')
  const workingDirectory = join(state, 'observers', role)
  mkdirSync(workingDirectory, { recursive: true })
  const src = join(root, '.lab/runtime/packages/agents/src')
  const { workflowCodex } = await import(pathToFileURL(join(src, 'index.mjs')))
  const { runTurn } = await import(pathToFileURL(join(src, 'turn.mjs')))
  const env = Object.fromEntries(
    ['HOME', 'USER', 'PATH', 'CODEX_HOME', 'LANG', 'TMPDIR', 'SSL_CERT_FILE', 'SSL_CERT_DIR']
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]])
  )
  env.HYPERPLANE_CODEX_EXECUTABLE = join(root, 'scripts/codex-clean.mjs')
  const client = workflowCodex({ env, config: { project_doc_max_bytes: 0 } })
  const thread = client.startThread({
    model,
    workingDirectory,
    skipGitRepoCheck: true,
    sandboxMode: 'read-only',
    networkAccessEnabled: false,
    webSearchMode: 'disabled',
    approvalPolicy: 'never',
    modelReasoningEffort: effort,
    threadSource: 'hyperplane'
  })
  const input = [
    {
      type: 'text',
      text:
        roles[role] +
        '\nYou are an AI playtester using the operator’s real browser controls. Use only these frames, your own actions and measured telemetry. Never read files, run tools, or assume unobserved capabilities. Return only the requested public test record.\n' +
        instruction
    },
    ...photos.map((path) => ({ type: 'local_image', path }))
  ]
  const result = await runTurn(thread, input, {
    signal: AbortSignal.timeout(240000),
    outputSchema: schema,
    onEvent: async (event) => {
      if (
        event.item &&
        ['command_execution', 'file_change', 'web_search', 'mcp_tool_call'].includes(
          event.item.type
        )
      )
        throw Error('Playtest must be independent of external tools')
    }
  })
  if (!result.threadId) throw Error('Missing reviewer identity')
  return { conversation: sha(result.threadId), answer: JSON.parse(result.text) }
}
