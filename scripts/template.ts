// Puts examples/starter into the package, where `gamerstack new` copies it
// from. Runs in the build of the demo's image too, which has no git.
import { cp, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'

const root = join(import.meta.dir, '..')
const to = join(root, 'packages/gamerstack/template')
const LOCAL = new Set([
  'node_modules',
  'dist',
  '.gamerstack',
  '.DS_Store',
  // The first build of the new game writes it, with its own version.
  'gamerstack.blueprint.yaml',
])

await rm(to, { recursive: true, force: true })
await cp(join(root, 'examples/starter'), to, {
  recursive: true,
  filter: (path) => !LOCAL.has(basename(path)),
})
