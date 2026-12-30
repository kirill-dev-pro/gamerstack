// Small cars race on a kitchen table. There are always six: who comes in the
// middle of a race drives on with a car of the computer.
import { leaderboard, room, type Player, type Room } from 'gamerstack'
import * as v from 'valibot'

import { career, raceAwards } from '../awards'
import {
  CAR,
  HALF,
  heading,
  LAPS,
  MILK,
  nextPoint,
  TABLE,
  THINGS,
  TRACK,
} from './world'

export const CARS = 6
const SECONDS = { ready: 3, last: 12, done: 7 }
const ENGINE = 560
const TURN = 4.4

export type Car = {
  name: string
  color: number
  computer: boolean
  x: number
  y: number
  dir: number
  /** 0 before the line is crossed for the first time. */
  lap: number
  place: number
  finished: boolean
  /** Fell off the table and is being put back. */
  fell: boolean
}
export type State = {
  phase: 'ready' | 'race' | 'done'
  /** Whole seconds until the phase ends; 0 while nobody has finished. */
  left: number
  cars: Record<string, Car>
}
type Wheel = {
  dx: number
  dy: number
  vx: number
  vy: number
  gate: number
  /** Seconds until it is back on the table. */
  back: number
  lost: number
  lapTime: number
  /** Of this race: driven by one from the start, falls, was it ever last. */
  whole: boolean
  falls: number
  last: boolean
  skill: number
  lane: number
}
type Hidden = { wheels: Record<string, Wheel>; time: number; nextId: number }
type Ctx = { state: State; hidden: Hidden; room: Room }

/** Seconds; the quickest is on top. */
export const bestLap = leaderboard({ keep: 'best', order: 'asc' })

const axis = v.pipe(v.number(), v.minValue(-1), v.maxValue(1))
const round = (n: number, by = 10) => Math.round(n * by) / by

function lineUp({ state, hidden, room }: Ctx) {
  state.phase = 'ready'
  hidden.time = state.left = SECONDS.ready
  const order = Object.keys(state.cars)
  // Who was last starts first.
  order.sort((a, b) => state.cars[b]!.place - state.cars[a]!.place)
  for (const [i, id] of order.entries()) {
    const gate = TRACK.length - 2 - i
    const dir = heading(gate)
    const side = i % 2 ? 30 : -30
    const { x, y } = nextPoint(gate, 0)
    Object.assign(state.cars[id]!, {
      x: round(x - Math.sin(dir) * side),
      y: round(y + Math.cos(dir) * side),
      dir: round(dir, 100),
      lap: 0,
      place: i + 1,
      finished: false,
      fell: false,
    })
    hidden.wheels[id] = {
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0,
      gate,
      back: 0,
      lost: 0,
      lapTime: 0,
      whole: true,
      falls: 0,
      last: false,
      skill: 0.8 + room.random() * 0.17,
      lane: room.random() * 70 - 35,
    }
  }
}

function hand(ctx: Ctx, from: string, to: string, who: Partial<Car>) {
  const { state, hidden } = ctx
  state.cars[to] = { ...state.cars[from]!, ...who }
  hidden.wheels[to] = {
    ...hidden.wheels[from]!,
    dx: 0,
    dy: 0,
    lapTime: 99,
    // Before the start it is as good as one's own.
    whole: state.phase === 'ready',
    last: false,
  }
  delete state.cars[from]
  delete hidden.wheels[from]
}

function steer(car: Car, wheel: Wheel) {
  const point = nextPoint(wheel.gate, 4)
  const way = heading(wheel.gate + 4)
  const dx = point.x - Math.sin(way) * wheel.lane - car.x
  const dy = point.y + Math.cos(way) * wheel.lane - car.y
  const far = Math.hypot(dx, dy) || 1
  const bend = Math.abs(turnTo(car.dir, Math.atan2(dy, dx)))
  const gas = wheel.skill * (bend > 0.7 ? 0.6 : 1)
  wheel.dx = (dx / far) * gas
  wheel.dy = (dy / far) * gas
}

function turnTo(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from))
}

function drive(car: Car, wheel: Wheel, dt: number) {
  const gas = Math.min(1, Math.hypot(wheel.dx, wheel.dy))
  const speed = Math.hypot(wheel.vx, wheel.vy)
  if (gas > 0.1) {
    const turn = turnTo(car.dir, Math.atan2(wheel.dy, wheel.dx))
    const most = TURN * dt * Math.min(1, 0.35 + speed / 260)
    car.dir = round(
      turnTo(0, car.dir + Math.sign(turn) * Math.min(Math.abs(turn), most)),
      100,
    )
  }
  const cos = Math.cos(car.dir)
  const sin = Math.sin(car.dir)
  const onMilk =
    ((car.x - MILK.x) / MILK.rx) ** 2 + ((car.y - MILK.y) / MILK.ry) ** 2 < 1
  const { x, y } = nextPoint(wheel.gate, 0)
  const crumbs = Math.hypot(car.x - x, car.y - y) > HALF * 1.25
  // Along the car it rolls, across it it grips.
  let along = wheel.vx * cos + wheel.vy * sin
  let across = wheel.vy * cos - wheel.vx * sin
  along = (along + ENGINE * gas * dt) * Math.exp(-(crumbs ? 2.8 : 1.3) * dt)
  across *= Math.exp(-(onMilk ? 0.5 : 5.5) * dt)
  wheel.vx = along * cos - across * sin
  wheel.vy = along * sin + across * cos
  car.x += wheel.vx * dt
  car.y += wheel.vy * dt
}

function bump(state: State, hidden: Hidden) {
  const cars = Object.entries(state.cars).filter(([, car]) => !car.fell)
  for (const [i, [id, car]] of cars.entries()) {
    const wheel = hidden.wheels[id]!
    for (const thing of THINGS) {
      const far = Math.hypot(car.x - thing.x, car.y - thing.y) || 1
      const deep = thing.r + CAR * 0.8 - far
      if (deep <= 0) continue
      const nx = (car.x - thing.x) / far
      const ny = (car.y - thing.y) / far
      car.x += nx * deep
      car.y += ny * deep
      const into = wheel.vx * nx + wheel.vy * ny
      if (into >= 0) continue
      wheel.vx -= nx * into * 1.5
      wheel.vy -= ny * into * 1.5
    }
    for (const [otherId, other] of cars.slice(i + 1)) {
      const far = Math.hypot(other.x - car.x, other.y - car.y) || 1
      const deep = CAR * 1.7 - far
      if (deep <= 0) continue
      const nx = (other.x - car.x) / far
      const ny = (other.y - car.y) / far
      car.x -= (nx * deep) / 2
      car.y -= (ny * deep) / 2
      other.x += (nx * deep) / 2
      other.y += (ny * deep) / 2
      const pushed = hidden.wheels[otherId]!
      const into = (wheel.vx - pushed.vx) * nx + (wheel.vy - pushed.vy) * ny
      if (into <= 0) continue
      wheel.vx -= nx * into * 0.9
      wheel.vy -= ny * into * 0.9
      pushed.vx += nx * into * 0.9
      pushed.vy += ny * into * 0.9
    }
  }
}

function fall(car: Car, wheel: Wheel) {
  car.fell = true
  wheel.falls++
  wheel.back = 1.2
  wheel.lost = wheel.vx = wheel.vy = 0
}

function putBack(car: Car, wheel: Wheel) {
  const { x, y } = nextPoint(wheel.gate, 0)
  const dir = round(heading(wheel.gate), 100)
  Object.assign(car, { x: round(x), y: round(y), dir, fell: false })
}

/** The next points of the track have to be passed one after another. */
function follow(ctx: Ctx, id: string, dt: number) {
  const { state, hidden, room } = ctx
  const car = state.cars[id]!
  const wheel = hidden.wheels[id]!
  wheel.lapTime += dt
  wheel.lost += dt
  for (let ahead = 6; ahead > 0; ahead--) {
    const { x, y } = nextPoint(wheel.gate, ahead)
    if (Math.hypot(car.x - x, car.y - y) > HALF * 1.35) continue
    const before = nextPoint(wheel.gate, ahead - 1)
    if (
      Math.hypot(car.x - before.x, car.y - before.y) <
      Math.hypot(car.x - x, car.y - y)
    )
      continue
    wheel.lost = 0
    wheel.gate += ahead
    if (wheel.gate < TRACK.length) return
    wheel.gate -= TRACK.length
    const player = room.players.find((p) => p.id === id)
    if (player && car.lap > 0 && wheel.lapTime < 60)
      timed(room, player, wheel.lapTime)
    car.lap++
    wheel.lapTime = 0
    if (car.lap <= LAPS) return void (player && room.send(player, 'lap'))
    car.finished = true
    car.lap = LAPS
    // Ranks are counted a few times a second, and this moment decides.
    car.place = Object.values(state.cars).filter((c) => c.finished).length
    if (player) finished(ctx, player)
    if (hidden.time === 0) hidden.time = SECONDS.last
    room.send('all', 'finish', { id, place: car.place })
    return
  }
  // Somewhere among the plates, going nowhere.
  const { x, y } = nextPoint(wheel.gate, 0)
  if (wheel.lost > 4 && Math.hypot(car.x - x, car.y - y) > HALF * 1.35)
    fall(car, wheel)
}

function timed(room: Room, player: Player, seconds: number) {
  room.score(bestLap, player, round(seconds, 100))
  if (seconds < 11) room.award(raceAwards.raceFast, player)
}

function finished({ state, hidden, room }: Ctx, player: Player) {
  const { place } = state.cars[player.id]!
  const wheel = hidden.wheels[player.id]!
  room.award(raceAwards.raceFinish, player)
  const behind = Object.values(state.cars).some(
    (car) => !car.computer && !car.finished,
  )
  if (behind) room.award(raceAwards.racePerson, player)
  if (place !== 1) return
  room.award(raceAwards.raceWin, player)
  if (wheel.whole && wheel.falls === 0) room.award(raceAwards.raceClean, player)
  if (wheel.last) room.award(raceAwards.raceComeback, player)
  const own = room.load(career, player)
  const raceWins = own.raceWins + 1
  room.save(career, player, { ...own, raceWins })
  if (raceWins >= 10) room.award(raceAwards.raceTen, player)
}

function rank({ state, hidden }: Ctx) {
  const way = (id: string) => {
    const { lap } = state.cars[id]!
    const { gate } = hidden.wheels[id]!
    return lap * TRACK.length + gate - (lap === 0 ? TRACK.length : 0)
  }
  const finished = Object.values(state.cars).filter((c) => c.finished).length
  const order = Object.keys(state.cars)
    .filter((id) => !state.cars[id]!.finished)
    .sort(
      (a, b) => way(b) - way(a) || state.cars[a]!.place - state.cars[b]!.place,
    )
  for (const [i, id] of order.entries()) {
    const car = state.cars[id]!
    car.place = finished + i + 1
    if (car.place === CARS && car.lap >= 2) hidden.wheels[id]!.last = true
  }
}

export const race = room({
  maxPlayers: CARS,
  tickRate: 30,
  /** Where the car should go: its nose turns there. */
  input: v.object({ dx: axis, dy: axis }),
  interpolate: {
    'cars.*.x': 'linear',
    'cars.*.y': 'linear',
    'cars.*.dir': 'angle',
  },
  state: (): State => ({ phase: 'ready', left: 0, cars: {} }),
  hidden: (): Hidden => ({ wheels: {}, time: 0, nextId: 1 }),

  onJoin(ctx) {
    const { state, player } = ctx
    fill(ctx)
    const free = Object.keys(state.cars)
      .filter((id) => state.cars[id]!.computer)
      .sort((a, b) => state.cars[a]!.place - state.cars[b]!.place)
    // Not the leader: there is somebody left to overtake.
    const seat = free[Math.min(2, free.length - 1)]!
    hand(ctx, seat, player.id, { name: player.name, computer: false })
  },

  onLeave(ctx) {
    const { hidden, player } = ctx
    const id = `cpu${hidden.nextId++}`
    hand(ctx, player.id, id, { name: `Robot ${hidden.nextId}`, computer: true })
  },

  onInput({ hidden, player, input }) {
    Object.assign(hidden.wheels[player.id]!, input)
  },

  tick(ctx) {
    const { state, hidden, room, dt } = ctx
    fill(ctx)
    if (hidden.time > 0) {
      hidden.time = Math.max(0, hidden.time - dt)
      state.left = Math.ceil(hidden.time)
      if (hidden.time === 0 && state.phase === 'ready') {
        state.phase = 'race'
        room.send('all', 'go')
      } else if (hidden.time === 0 && state.phase === 'race') {
        state.phase = 'done'
        hidden.time = state.left = SECONDS.done
      } else if (hidden.time === 0) lineUp(ctx)
    }
    if (state.phase === 'ready') return

    for (const [id, car] of Object.entries(state.cars)) {
      const wheel = hidden.wheels[id]!
      if (car.fell) {
        wheel.back -= dt
        if (wheel.back <= 0) putBack(car, wheel)
        continue
      }
      if (car.finished) wheel.dx = wheel.dy = 0
      else if (car.computer && (room.tick & 1) === 0) steer(car, wheel)
      drive(car, wheel, dt)
      if (
        car.x < 0 ||
        car.y < 0 ||
        car.x > TABLE.width ||
        car.y > TABLE.height
      ) {
        room.send('all', 'fall', { id, x: round(car.x), y: round(car.y) })
        fall(car, wheel)
      } else if (!car.finished && state.phase === 'race') follow(ctx, id, dt)
    }
    bump(state, hidden)
    for (const car of Object.values(state.cars)) {
      car.x = round(car.x)
      car.y = round(car.y)
    }
    if (state.phase !== 'race') return
    if (room.tick % 6 === 0) rank(ctx)
    const people = Object.values(state.cars).filter((car) => !car.computer)
    if (people.length > 0 && people.every((car) => car.finished))
      hidden.time = Math.min(hidden.time, 1.5)
  },
})

function fill(ctx: Ctx) {
  const { state, hidden } = ctx
  if (Object.keys(state.cars).length > 0) return
  for (let color = 0; color < CARS; color++)
    state.cars[`cpu${hidden.nextId}`] = {
      name: `Robot ${++hidden.nextId}`,
      color,
      computer: true,
      x: 0,
      y: 0,
      dir: 0,
      lap: 0,
      place: CARS - color,
      finished: false,
      fell: false,
    }
  lineUp(ctx)
}
