import { expect, test } from 'bun:test'
import { testRoom } from 'gamerstack/testing'

import { game } from './guide/game.ts'

const article = new URL(
  '../how-to-make-a-multiplayer-browser-game/index.html',
  import.meta.url,
)

test('the article prints the code that was tried', async () => {
  const html = await Bun.file(article).text()
  for (const [id, file] of [
    ['code-game', 'game.ts'],
    ['code-main', 'main.ts'],
    ['code-page', 'page.html'],
  ] as const) {
    const printed = html
      .split(`<code id="${id}">`)[1]!
      .split('</code>')[0]!
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&')
    const source = Bun.file(new URL(`./guide/${file}`, import.meta.url))
    expect(printed.trim()).toBe((await source.text()).trim())
  }
})

test('tag: who is caught is it, and somebody always is', () => {
  const match = testRoom(game.rooms.tag)
  const anna = match.join('Anna')
  const boris = match.join('Boris')
  const { runners } = match.state
  Object.assign(runners[anna.id]!, { x: 300, y: 200 })
  Object.assign(runners[boris.id]!, { x: 400, y: 200 })
  match.input(anna, { dx: 1, dy: 0 })
  match.advanceSeconds(0.5)
  expect(runners[boris.id]!.it).toBe(true)
  expect(runners[anna.id]!.it).toBe(false)
  match.leave(boris)
  expect(runners[anna.id]!.it).toBe(true)
  expect(() => match.input(anna, { dx: 900, dy: 0 })).toThrow()
})
