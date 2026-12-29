import { expect, test } from 'bun:test'
import * as v from 'valibot'

import type { Predict } from './prediction.ts'
import type { ServerFrame } from './protocol.ts'

import { room } from './game.ts'
import { Interpolator } from './interpolation.ts'
import { applyPatch } from './patch.ts'
import { Predictor } from './prediction.ts'
import { RoomInstance, seededRandom } from './room-instance.ts'

type Runner = { x: number; aim: number; speed: number; name: string }
type State = { runners: Record<string, Runner>; wall: number }
type Input = { dx: number; dash?: boolean }

const SPEED = 300
const TICK = 1_000 / 30

/** The rule that the server and the page share. */
function run(own: Runner, dx: number, dash: boolean, wall: number, dt: number) {
  if (dash) own.speed = 900
  own.x = Math.min(wall, own.x + (dx * SPEED + own.speed) * dt)
  own.speed = Math.max(0, own.speed - 3_000 * dt)
  if (dx !== 0) own.aim = dx > 0 ? 0 : Math.PI
}

const track = room({
  maxPlayers: 4,
  tickRate: 30,
  input: v.object({
    dx: v.pipe(v.number(), v.maxValue(1)),
    dash: v.optional(v.boolean()),
  }),
  interpolate: { 'runners.*.x': 'linear', 'runners.*.aim': 'angle' },
  state: (): State => ({ runners: {}, wall: 1e9 }),
  hidden: () => ({ inputs: {} as Record<string, Input> }),
  onJoin({ state, hidden, player }) {
    state.runners[player.id] = { x: 0, aim: 0, speed: 0, name: player.name }
    hidden.inputs[player.id] = { dx: 0 }
  },
  onInput({ hidden, player, input }) {
    const dash = input.dash || hidden.inputs[player.id]!.dash
    hidden.inputs[player.id] = { dx: input.dx, dash }
  },
  tick({ state, hidden, dt }) {
    for (const [id, own] of Object.entries(state.runners)) {
      const input = hidden.inputs[id]!
      run(own, input.dx, input.dash ?? false, state.wall, dt)
      input.dash = false
    }
  },
})

const predict: Predict<State, Input, 'runners.*'> = {
  own: 'runners.*',
  step(own, { input, arrived, state, dt }) {
    const dash = arrived.some((one) => one.dash)
    run(own, input?.dx ?? 0, dash, state.wall, dt)
  },
}

/** A server and a page with a network between them, in time moved by hand. */
function match(
  options: { lag?: number; jitter?: number; snap?: number; ping?: number } = {},
) {
  const { lag = 60, jitter = 0, ping = lag * 2 + jitter } = options
  const random = seededRandom(7)
  let now = 0
  let ticks = 0
  const mail: { at: number; run: () => void }[] = []
  let cut = false
  const last = { up: 0, down: 0 }
  const post = (way: 'up' | 'down', deliver: () => void) => {
    if (cut) return
    // In order, as in one connection.
    last[way] = Math.max(last[way], now + lag + random() * jitter)
    mail.push({ at: last[way], run: deliver })
  }
  const smooth = new Interpolator<State>(track.interpolate)
  const predictor = new Predictor(
    {
      ...predict,
      ...(options.snap === undefined ? {} : { snap: options.snap }),
    } as Predict,
    'me',
    30,
    track.interpolate!,
  )
  let known: State = { runners: {}, wall: 0 }
  const receive = (json: string) => {
    const frame = JSON.parse(json) as ServerFrame
    for (const message of Array.isArray(frame) ? frame : [frame]) {
      if (message.t === 'a') predictor.heard(message.n, message.g)
      if (message.t !== 'f' && message.t !== 'd') continue
      known =
        message.t === 'f' ? (message.s as State) : applyPatch(known, message.p)
      smooth.push(known, message.g, now)
      predictor.push(known, message.g)
    }
  }
  const server = new RoomInstance({
    id: 'r',
    type: 'track',
    definition: track,
    seed: 1,
    elapsed: () => now,
    sink: {
      send(id, json) {
        if (id === 'me') post('down', () => receive(json))
        return true
      },
      kick() {},
      ended() {},
      error(error) {
        throw error
      },
    },
  })
  const records = { load: () => null as never, save() {}, score() {} }
  server.join({ id: 'me', name: 'Anna' }, records)
  server.join({ id: 'other', name: 'Ben' }, records)
  const clock = () => {
    const time = smooth.clock(now)
    if (time !== null) predictor.tell(now, time, ping)
    return time !== null
  }
  const world = {
    server: server.state as State,
    cut: (on: boolean) => void (cut = on),
    send(input: Input) {
      clock()
      const n = predictor.send(input)
      post('up', () => server.input('me', input, n))
    },
    /** One picture. */
    draw(): State {
      const state = smooth.sample(now) ?? known
      return clock() ? (predictor.sample(state) as State) : state
    },
    /** Moves the time, with a picture every 10 ms; returns them. */
    play(ms: number, visible = true): State[] {
      const pictures: State[] = []
      for (const end = now + ms; now < end;) {
        now++
        for (;;) {
          const i = mail.findIndex(({ at }) => at <= now)
          if (i < 0) break
          mail.splice(i, 1)[0]!.run()
        }
        for (; (ticks + 1) * TICK <= now; ticks++) server.step()
        if (visible && now % 10 === 0) pictures.push(world.draw())
      }
      return pictures
    },
  }
  world.play(1_000)
  return world
}
const xs = (pictures: State[]) => pictures.map((p) => p.runners.me!.x)
const steps = (values: number[]) =>
  values.slice(1).map((x, i) => x - values[i]!)

test('a press is seen at once, long before the server answers', () => {
  const game = match({ lag: 100 })
  game.send({ dx: 1 })
  const pictures = game.play(90)
  // The server has not even heard of it.
  expect(game.server.runners.me!.x).toBe(0)
  expect(xs(pictures).at(-1)).toBeGreaterThan(20)
  expect(pictures[0]!.runners.me!.aim).toBe(0)
})

test('motion is even, and where the server will have it a way later', () => {
  const game = match({ lag: 100 })
  game.send({ dx: 1 })
  game.play(600)
  const pictures = xs(game.play(1_000))
  for (const step of steps(pictures)) expect(step).toBeCloseTo(3, 0)
  // An input sent now arrives in 100 ms; that is the moment drawn.
  const drawn = pictures.at(-1)!
  game.play(100)
  expect(Math.abs(game.server.runners.me!.x - drawn)).toBeLessThanOrEqual(11)
})

test('it stops where the server stops it, without going back', () => {
  const game = match({ lag: 80 })
  game.send({ dx: 1 })
  game.play(500)
  game.send({ dx: 0 })
  const pictures = xs(game.play(1_000))
  expect(Math.min(...steps(pictures))).toBeGreaterThan(-1)
  expect(pictures.at(-1)!).toBeCloseTo(game.server.runners.me!.x, 1)
})

test('an uneven network does not shake the own player', () => {
  const game = match({ lag: 60, jitter: 40 })
  let pictures: number[] = []
  for (const dx of [1, -1, 1, 0, 1, 1]) {
    game.send({ dx })
    pictures = [...pictures, ...xs(game.play(400))]
  }
  for (const step of steps(pictures)) expect(Math.abs(step)).toBeLessThan(8)
  game.send({ dx: 0 })
  expect(xs(game.play(1_500)).at(-1)!).toBeCloseTo(game.server.runners.me!.x, 1)
})

test('without any lag, as on localhost, motion is even too', () => {
  const game = match({ lag: 0 })
  game.send({ dx: 1 })
  game.play(300)
  for (const step of steps(xs(game.play(1_000)))) {
    expect(step).toBeGreaterThan(1.5)
    expect(step).toBeLessThan(4.5)
  }
})

test('a wall holds the own player before the server says so', () => {
  const game = match({ lag: 100 })
  game.server.wall = 30
  game.play(300)
  game.send({ dx: 1 })
  expect(Math.max(...xs(game.play(1_000)))).toBeLessThanOrEqual(30)
})

test('a press that counts once is played once', () => {
  const game = match({ lag: 100 })
  game.send({ dx: 0, dash: true })
  game.send({ dx: 0 })
  const pictures = xs(game.play(1_500))
  expect(pictures[8]!).toBeGreaterThan(30)
  expect(Math.min(...steps(pictures))).toBeGreaterThan(-1)
  expect(Math.max(...pictures)).toBeLessThan(game.server.runners.me!.x + 5)
  expect(pictures.at(-1)!).toBeCloseTo(game.server.runners.me!.x, 1)
})

test('what the server decides differently glides, a new start does not', () => {
  const push = (snap?: number) => {
    const game = match(snap === undefined ? {} : { snap })
    game.server.runners.me!.x += 100
    return xs(game.play(1_000))
  }
  const gliding = push()
  expect(Math.max(...steps(gliding))).toBeLessThan(20)
  expect(gliding.at(-1)!).toBeCloseTo(100, 0)
  expect(new Set(push(50))).toEqual(new Set([0, 100]))
})

test('an input the server refused does not hold for ever', () => {
  const game = match()
  game.send({ dx: 5 })
  game.play(3_000)
  game.server.runners.me!.name = 'Hanna'
  expect(xs(game.play(1_500)).at(-1)).toBeCloseTo(0, 1)
})

test('the own player stops when the server falls silent', () => {
  const game = match({ lag: 50 })
  game.send({ dx: 1 })
  game.play(500)
  game.cut(true)
  const before = xs(game.play(100)).at(-1)!
  const after = xs(game.play(5_000))
  expect(after.at(-1)! - before).toBeLessThan(SPEED * 0.5)
  expect(steps(after).at(-1)).toBe(0)
})

test('a page that comes back from the background shows what is', () => {
  const game = match({ lag: 100 })
  game.send({ dx: 1 })
  game.play(500)
  game.send({ dx: 0 })
  game.play(2_000, false)
  expect(game.draw().runners.me!.x).toBeCloseTo(game.server.runners.me!.x, 5)
})

test('after standing for long, the first step is as smooth as the others', () => {
  const game = match({ lag: 100 })
  game.play(20_000)
  game.send({ dx: 1 })
  for (const step of steps(xs(game.play(1_000)))) {
    expect(step).toBeGreaterThan(0)
    expect(step).toBeLessThan(6)
  }
})

test('the others and the state of the server stay as they are', () => {
  const game = match()
  const state = game.draw()
  const copy = structuredClone(state)
  game.send({ dx: 1 })
  const picture = game.play(100).at(-1)!
  expect(state).toEqual(copy)
  expect(picture.runners.other).toEqual(copy.runners.other!)
  expect(picture.runners.me!.name).toBe('Anna')
})

test('somebody who is not in the game is not predicted', () => {
  const game = match()
  delete game.server.runners.me
  expect(game.play(500).at(-1)!.runners.me).toBeUndefined()
})
