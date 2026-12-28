import { expect, test } from 'bun:test'

import { Arena, Screen } from './arena.ts'

// The page says that motion stays smooth on bad internet. This measures it.
test('the same messages look smoother with Gamerstack', async () => {
  const arena = new Arena()
  arena.runner = 'dora'
  const screen = new Screen('dora', { delay: 90, jitter: 60 })
  arena.show(screen)
  arena.start()
  // The match has been going on: the runner first gets out of the water.
  await Bun.sleep(3_200)

  const steps = { raw: [] as number[], smooth: [] as number[] }
  const last: Record<string, { x: number; y: number }> = {}
  for (let i = 0; i < 150; i++) {
    await Bun.sleep(16)
    const frame = screen.frame(performance.now())
    for (const kind of ['raw', 'smooth'] as const) {
      const me = frame[kind].penguins.dora!
      const before = last[kind]
      if (before && me.wet === 0)
        steps[kind].push(Math.hypot(me.x - before.x, me.y - before.y))
      last[kind] = { x: me.x, y: me.y }
    }
  }
  arena.stop()

  const still = (list: number[]) =>
    list.filter((step) => step < 0.2).length / list.length
  expect(steps.raw.length).toBeGreaterThan(100)
  // Drawn as it arrives, most pictures repeat the one before.
  expect(still(steps.raw)).toBeGreaterThan(0.4)
  expect(still(steps.smooth)).toBeLessThan(0.15)
}, 10_000)

test('a player whose internet is cut keeps the place in the match', () => {
  const arena = new Arena()
  arena.plug('phone', false)
  expect(arena.unplugged('phone')).toBe(true)
  expect(arena.state.penguins.phone).toBeDefined()
  arena.plug('phone', true)
  expect(arena.unplugged('phone')).toBe(false)
  expect(Object.keys(arena.state.penguins)).toHaveLength(7)
})
