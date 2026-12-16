import { join } from 'node:path'
import { root, read, text } from './common.mjs'

// The original pitch had a blank page. A new playthrough can instead pitch a
// new interpretation while retaining the title and the measured campaign rules.
export function conceptDefinition(fresh = false) {
  const def = read(join(root, 'workflow/concept.json'))
  if (fresh) {
    def.name = 'A fresh pitch · The Gravity Orchard'
    def.nodes[0].instruction = text(join(root, 'workflow/fresh-pitch.md'))
  }
  return def
}

export function sameBrief(run) {
  const req = run.options.request
  const original = conceptDefinition()
  const def = run.workflowName === original.name ? original : conceptDefinition(true)
  return (
    run.workflowName === def.name &&
    req.instruction === def.instruction &&
    req.nodes?.length === 3 &&
    req.nodes.every((n, i) => {
      const expected = def.nodes[i]
      return (
        n.id === expected.id &&
        n.instruction === expected.instruction &&
        n.kind === expected.kind &&
        (n.dependsOn ?? []).join(',') === expected.dependsOn.join(',')
      )
    })
  )
}
