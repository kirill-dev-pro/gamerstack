import { expect, test } from 'bun:test'
import { join } from 'node:path'

const read = (path: string) =>
  Bun.file(join(import.meta.dir, '..', path)).text()

test('the published README is the one of the repository', async () => {
  expect(await read('packages/gamerstack/README.md')).toBe(
    await read('README.md'),
  )
})

test('browser code imports nothing that needs a server', async () => {
  for (const file of [
    'client',
    'patch',
    'interpolation',
    'prediction',
    'protocol',
    'round-trip',
    'visit',
  ]) {
    const source = await read(`packages/gamerstack/src/${file}.ts`)
    expect([file, /\bBun\.|\bprocess\.|Buffer/.test(source)]).toEqual([
      file,
      false,
    ])
    for (const [, from] of source.matchAll(
      /^import (?!type)[^;]*?from '([^']+)'/gm,
    ))
      expect([
        './patch.ts',
        './interpolation.ts',
        './prediction.ts',
        './protocol.ts',
        './round-trip.ts',
        './visit.ts',
      ]).toContain(from!)
  }
})

const SKILL = 'packages/gamerstack/skills/gamerstack'

test('the skill names files, commands and scripts that exist', async () => {
  const skill = await read(`${SKILL}/SKILL.md`)
  const texts = [skill]
  for (const [, link] of skill.matchAll(/\]\((references\/[^)]+)\)/g))
    texts.push(await read(`${SKILL}/${link}`))
  expect(texts).toHaveLength(5)
  const all = texts.join('\n')

  const { scripts } = JSON.parse(await read('examples/starter/package.json'))
  for (const [, script] of all.matchAll(/bun run ([a-z]+)/g))
    expect(Object.keys(scripts)).toContain(script!)
  const help = await read('packages/gamerstack/src/cli.ts')
  for (const [, command] of all.matchAll(
    /gamerstack(?:@latest)? (new|skills)/g,
  ))
    expect(help).toContain(`command === '${command}'`)
  for (const [, file] of all.matchAll(/`(src\/[a-z.]+)`/g))
    expect([file, (await read(`examples/starter/${file}`)).length > 0]).toEqual(
      [file!, true],
    )
})

test('the description of the skill fits what agents read', async () => {
  const skill = await read(`${SKILL}/SKILL.md`)
  const [, description] = /^description: (.*)$/m.exec(skill)!
  expect(description!.length).toBeLessThanOrEqual(1024)
  // Unquoted YAML: a colon and a space would end the value.
  expect(description).not.toContain(': ')
})
