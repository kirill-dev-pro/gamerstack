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
  for (const file of ['client', 'patch', 'interpolation', 'protocol']) {
    const source = await read(`packages/gamerstack/src/${file}.ts`)
    expect([file, /\bBun\.|\bprocess\.|Buffer/.test(source)]).toEqual([
      file,
      false,
    ])
    for (const [, from] of source.matchAll(
      /^import (?!type)[^;]*?from '([^']+)'/gm,
    ))
      expect(['./patch.ts', './interpolation.ts', './protocol.ts']).toContain(
        from!,
      )
  }
})
