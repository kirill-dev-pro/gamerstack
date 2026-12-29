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

test('everything belongs to the moment drawn, and no state changes', () => {
  const old = { tanks: { a: tank(0), gone: tank(5) } } as State
  const now = { tanks: { a: tank(10, 0, 1), fresh: tank(70) } } as State
  const { interpolator, end } = filled([old, old, now])
  const drawn = interpolator.sample(end + 75)!
  expect(drawn.tanks.a!.x).toBeCloseTo(5)
  expect(drawn.tanks.a!.hp).toBe(3)
  expect(Object.keys(drawn.tanks)).toEqual(['a', 'gone'])
  const later = interpolator.sample(end + 100)!
  expect(later).toEqual(now)
  expect(old.tanks.a!.x).toBe(0)
})

test('a shot leaves the gun, never flies back and reaches the wall', () => {
  type Shots = { shots: Record<string, { x: number }> }
  const interpolator = new Interpolator<Shots>({ 'shots.*.x': 'linear' }, 100)
  const xs: number[] = []
  let sent = 0
  for (let now = 0; now < 2_000; now += 10) {
    for (; sent * 50 <= now; sent++) {
      const at = sent * 50
      const flying = at >= 1_000 && at <= 1_500
      const shots = flying ? { s1: { x: at - 1_000 } } : {}
      interpolator.push({ shots } as Shots, at, now)
    }
    const shot = interpolator.sample(now)!.shots.s1
    if (shot) xs.push(shot.x)
  }
  expect(xs[0]).toBe(0)
  expect(xs.at(-1)).toBe(500)
  const steps = xs.slice(1).map((x, i) => x - xs[i]!)
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(0)
  expect(Math.max(...steps)).toBeLessThan(11)
})

test('who comes back to life elsewhere is not seen sliding there', () => {
  const at = (x: number, hp: number): State => ({
    tanks: { a: tank(x, 0, hp) },
  })
  const { interpolator, end } = filled([
    at(0, 1),
    at(0, 0),
    at(900, 3),
    at(900, 3),
  ])
  for (let now = end - 50; now < end + 200; now += 5) {
    const { x, hp } = interpolator.sample(now)!.tanks.a!
    if (hp > 0) expect([0, 900]).toContain(x)
  }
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

/** Draws 60 frames a second of something moving at 1 a ms, over a network. */
function drive(late: (i: number) => number, delayMs?: number) {
  const interpolator = new Interpolator<{ x: number }>(
    { x: 'linear' },
    delayMs,
    50,
  )
  const arrivals = Array.from({ length: 600 }, (_, i) => ({
    at: i * 50,
    now: i * 50 + 30 + late(i),
  }))
  let last = -Infinity
  let frozen = 0
  let frames = 0
  for (let now = 100; now < 30_000; now += 16) {
    while (arrivals[0] && arrivals[0].now <= now) {
      const { at, now: came } = arrivals.shift()!
      interpolator.push({ x: at }, at, came)
    }
    const { x } = interpolator.sample(now)!
    expect(x).toBeGreaterThanOrEqual(last)
    // The first seconds are for getting to know the network.
    if (now > 10_000) {
      frames++
      if (x === last) frozen++
    }
    last = x
  }
  return { delay: interpolator.delay, frozen: frozen / frames }
}

test('the delay is as short as the network allows', () => {
  expect(drive(() => 0).delay).toBeLessThan(65)
  // Every state up to 90 ms late, in no order that repeats soon.
  const uneven = (i: number) => (i * 37) % 91
  const adapted = drive(uneven)
  expect(adapted.delay).toBeGreaterThan(110)
  expect(adapted.frozen).toBeLessThan(0.05)
  expect(drive(uneven, 60).frozen).toBeGreaterThan(adapted.frozen * 2)
  expect(drive(uneven, 60).delay).toBe(60)
})
