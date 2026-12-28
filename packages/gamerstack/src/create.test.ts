import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createGame, installSkills } from './create.ts'

const made: string[] = []
async function directory(name = 'My Game!') {
  const parent = await mkdtemp(join(tmpdir(), 'gamerstack-'))
  made.push(parent)
  return join(parent, name)
}
afterEach(async () => {
  for (const path of made.splice(0))
    await rm(path, { recursive: true, force: true })
})
const read = (...path: string[]) => Bun.file(join(...path)).text()

test('new writes the starter game, named after its directory', async () => {
  const game = await directory()
  await createGame(game, '1.2.3')
  const manifest = JSON.parse(await read(game, 'package.json'))
  expect(manifest.name).toBe('my-game')
  expect(manifest.dependencies.gamerstack).toBe('^1.2.3')
  expect(JSON.stringify(manifest)).not.toContain('workspace:')
  expect((await readdir(game)).sort()).toEqual([
    '.agents',
    '.gitignore',
    'AGENTS.md',
    'CLAUDE.md',
    'index.html',
    'package.json',
    'src',
    'tsconfig.json',
    'vite.config.ts',
  ])
  expect(await read(game, 'src/game.ts')).toBe(
    await read(import.meta.dir, '../../../examples/starter/src/game.ts'),
  )
  expect(await read(game, 'AGENTS.md')).toContain(
    '.agents/skills/gamerstack/SKILL.md',
  )
})

test('new leaves a directory with something in it alone', async () => {
  const game = await directory()
  await Bun.write(join(game, 'index.html'), 'mine')
  await expect(createGame(game, '1.2.3')).rejects.toThrow(
    'not empty: it has index.html',
  )
  expect(await readdir(game)).toEqual(['index.html'])
})

test('new works where git and the agent have been before', async () => {
  const game = await directory()
  await Bun.write(join(game, '.git/config'), '')
  await Bun.write(join(game, '.gitignore'), '*.log\n')
  await Bun.write(join(game, 'AGENTS.md'), '# Rules\n\nBe kind.\n')
  await createGame(game, '1.2.3')
  expect(await read(game, 'AGENTS.md')).toStartWith('# Rules\n\nBe kind.\n')
  expect(await read(game, '.gitignore')).toMatch(/^\*\.log\nnode_modules\n/)
})

test('skills updates what this version wrote and nothing else', async () => {
  const game = await directory()
  await Bun.write(join(game, 'CLAUDE.md'), 'mine')
  expect(await installSkills(game)).toContain('AGENTS.md')
  expect(await read(game, 'CLAUDE.md')).toBe('mine')
  expect(await installSkills(game)).toEqual([])

  const agents = join(game, 'AGENTS.md')
  await Bun.write(agents, `${await read(agents)}\nMore.\n`)
  expect(await installSkills(game)).toEqual([])

  const skill = '.agents/skills/gamerstack/SKILL.md'
  await Bun.write(join(game, skill), 'old')
  expect(await installSkills(game, { check: true })).toEqual([skill])
  expect(await read(game, skill)).toBe('old')
  expect(await installSkills(game)).toEqual([skill])
  expect(await read(game, skill)).toStartWith('---\nname: gamerstack\n')
})
