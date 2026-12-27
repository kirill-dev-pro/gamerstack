import { expect, test } from 'bun:test'

import { type Clock, Scheduler } from './scheduler.ts'

/** A clock the test moves; timers may be told to fire late. */
function fakeClock() {
  let now = 0
  let timers: { at: number; fn: () => void }[] = []
  const clock: Clock = {
    now: () => now,
    after(ms, fn) {
      const timer = { at: now + ms, fn }
      timers.push(timer)
      return () => void (timers = timers.filter((other) => other !== timer))
    },
  }
  return {
    clock,
    timers: () => timers.length,
    spend: (ms: number) => void (now += ms),
    /** `late` is how much later than asked a timer fires. */
    runUntil(end: number, late: () => number = () => 0) {
      for (;;) {
        const next = timers.toSorted((a, b) => a.at - b.at)[0]
        if (!next || next.at > end) break
        timers = timers.filter((timer) => timer !== next)
        now = Math.max(now, next.at + late())
        next.fn()
      }
      now = Math.max(now, end)
    },
  }
}

test('late timers do not add up', () => {
  const { clock, runUntil } = fakeClock()
  let ticks = 0
  new Scheduler(clock).add(30, () => void ticks++)
  let n = 0
  runUntil(60_000, () => (n++ % 7) * 0.9)
  expect(Math.abs(ticks - 1_800)).toBeLessThanOrEqual(1)
})

test('a short pause is caught up, a long one is skipped', () => {
  const { clock, runUntil, spend } = fakeClock()
  let ticks = 0
  let dropped = 0
  new Scheduler(clock, { onDropped: (n) => void (dropped += n) }).add(
    10,
    () => void ticks++,
  )
  runUntil(1_000)
  const before = ticks
  spend(300)
  runUntil(1_300)
  expect(ticks - before).toBe(3)
  expect(dropped).toBe(0)
  const later = ticks
  spend(5_000)
  runUntil(6_300)
  expect(ticks - later).toBeLessThanOrEqual(7)
  expect(ticks - later + dropped).toBe(50)
})

test('a room that is too slow does not stop the others', () => {
  const { clock, runUntil, spend } = fakeClock()
  const scheduler = new Scheduler(clock)
  let other = 0
  scheduler.add(10, () => spend(250))
  scheduler.add(10, () => void other++)
  runUntil(20_000)
  expect(other).toBeGreaterThan(50)
})

test('without rooms there is no timer', () => {
  const { clock, timers, runUntil } = fakeClock()
  const scheduler = new Scheduler(clock)
  const stop = scheduler.add(30, () => {})
  const stopFromInside = scheduler.add(30, () => stopFromInside())
  expect(timers()).toBe(1)
  runUntil(200)
  stop()
  expect(timers()).toBe(0)
  runUntil(400)
  expect(timers()).toBe(0)
})

test('rooms opened together do not tick together', () => {
  const { clock, runUntil } = fakeClock()
  const scheduler = new Scheduler(clock)
  const at = new Set<number>()
  for (let i = 0; i < 10; i++)
    scheduler.add(10, () => void at.add(Math.round(clock.now() % 100)))
  runUntil(1_000)
  expect(at.size).toBeGreaterThan(8)
})
