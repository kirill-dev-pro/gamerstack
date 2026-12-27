import { expect, test } from 'bun:test'

import { Interpolator } from './interpolation.ts'

type State = { tanks: Record<string, { x: number; aim: number; hp: number }> }
const RULES = { 'tanks.*.x': 'linear', 'tanks.*.aim': 'angle' } as const
const tank = (x: number, aim = 0, hp = 3) => ({ x, aim, hp })

function filled(states: State[], everyMs = 50) {
  const interpolator = new Interpolator<State>(RULES, 100)
  states.forEach((state, i) =>
    interpolator.push(state, i * everyMs, i * everyMs),
  )
  return { interpolator, end: (states.length - 1) * everyMs }
}

test('draws between two states, a delay behind the newest', () => {
  const { interpolator, end } = filled(
    [0, 10, 20, 30, 40].map((x) => ({ tanks: { a: tank(x) } })),
  )
  expect(interpolator.sample(end)!.tanks.a!.x).toBeCloseTo(20)
  expect(interpolator.sample(end + 25)!.tanks.a!.x).toBeCloseTo(25)
  // Nothing new arrived: it stops at the last known place.
  expect(interpolator.sample(end + 5_000)!.tanks.a!.x).toBe(40)
})

test('an angle turns the short way', () => {
  const { interpolator, end } = filled([
    { tanks: { a: tank(0, 3.1) } },
    { tanks: { a: tank(0, 3.1) } },
    { tanks: { a: tank(0, -3.1) } },
    { tanks: { a: tank(0, -3.1) } },
  ])
  const aim = interpolator.sample(end + 25)!.tanks.a!.aim
  expect(Math.abs(Math.cos(aim) - -1)).toBeLessThan(0.001)
})

test('takes everything else from the newest state and changes no state', () => {
  const old = { tanks: { a: tank(0), gone: tank(5) } } as State
  const now = { tanks: { a: tank(10, 0, 1), fresh: tank(70) } } as State
  const { interpolator, end } = filled([old, old, now])
  const drawn = interpolator.sample(end + 75)!
  expect(drawn.tanks.a!.hp).toBe(1)
  expect(drawn.tanks.a!.x).toBeCloseTo(5)
  expect(Object.keys(drawn.tanks)).toEqual(['a', 'fresh'])
  expect(drawn.tanks.fresh!.x).toBe(70)
  expect(now.tanks.a!.x).toBe(10)
})

test('uneven arrival does not make motion uneven', () => {
  const interpolator = new Interpolator<State>(RULES, 100)
  const jitter = [0, 30, 5, 22, 40, 0, 13]
  const xs: number[] = []
  let sent = 0
  for (let now = 0; now < 6_000; now += 10) {
    while (sent * 50 + jitter[sent % jitter.length]! <= now) {
      interpolator.push({ tanks: { a: tank(sent * 10) } }, sent * 50, now)
      sent++
    }
    if (now > 3_000) xs.push(interpolator.sample(now)!.tanks.a!.x)
  }
  const steps = xs.slice(1).map((x, i) => x - xs[i]!)
  expect(Math.min(...steps)).toBeGreaterThan(1)
  expect(Math.max(...steps)).toBeLessThan(3)
})
