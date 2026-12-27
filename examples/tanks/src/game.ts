import {
  gamerstack,
  leaderboard,
  playerData,
  room,
  type Room,
} from 'gamerstack'
import * as v from 'valibot'

import { ARENA, hitsWall, RELOAD, SHOT, TANK } from './arena'

export type Tank = {
  name: string
  x: number
  y: number
  /** Where the tracks and the gun point, radians. */
  body: number
  aim: number
  hp: number
  score: number
  color: number
  /** Seconds until it returns; 0 while alive. */
  respawn: number
}
type Shot = { x: number; y: number; owner: string }

/** Known to the server only: what the browser does not need to draw. */
type Control = { dx: number; dy: number; fire: boolean; reload: number }
type Flight = { vx: number; vy: number; left: number }

const axis = v.pipe(v.number(), v.minValue(-1), v.maxValue(1))

export const kills = leaderboard({ keep: 'total' })
export const bestRun = leaderboard({ keep: 'best' })
export const profile = playerData({
  schema: v.object({
    matches: v.number(),
    kills: v.number(),
    deaths: v.number(),
  }),
  initial: () => ({ matches: 0, kills: 0, deaths: 0 }),
})

const round = (value: number) => Math.round(value * 100) / 100

function spawn(tank: Tank, random: () => number): void {
  do {
    tank.x = round(TANK.radius + random() * (ARENA.width - 2 * TANK.radius))
    tank.y = round(TANK.radius + random() * (ARENA.height - 2 * TANK.radius))
  } while (hitsWall(tank.x, tank.y, TANK.radius))
  tank.hp = TANK.hp
  tank.respawn = 0
}

type State = {
  tanks: Record<string, Tank>
  shots: Record<string, Shot>
  hidden: {
    controls: Record<string, Control>
    flights: Record<string, Flight>
    nextShot: number
  }
}

function hit(state: State, room: Room, victimId: string, ownerId: string) {
  const victim = state.tanks[victimId]!
  victim.hp--
  room.send('all', 'hit', { x: victim.x, y: victim.y, killed: victim.hp <= 0 })
  if (victim.hp > 0) return
  victim.respawn = TANK.respawn
  victim.score = 0
  const player = room.players.find(({ id }) => id === victimId)
  if (player) {
    const own = room.load(profile, player)
    room.save(profile, player, { ...own, deaths: own.deaths + 1 })
  }
  const owner = state.tanks[ownerId]
  const killer = room.players.find(({ id }) => id === ownerId)
  if (!owner || !killer) return
  owner.score++
  room.score(kills, killer, 1)
  room.score(bestRun, killer, owner.score)
  const own = room.load(profile, killer)
  room.save(profile, killer, { ...own, kills: own.kills + 1 })
}

export const arena = room({
  maxPlayers: 16,
  tickRate: 30,
  input: v.object({
    dx: axis,
    dy: axis,
    aim: v.pipe(v.number(), v.finite()),
    fire: v.boolean(),
  }),
  interpolate: {
    'tanks.*.x': 'linear',
    'tanks.*.y': 'linear',
    'tanks.*.body': 'angle',
    'tanks.*.aim': 'angle',
    'shots.*.x': 'linear',
    'shots.*.y': 'linear',
  },
  state: (): State => ({
    tanks: {},
    shots: {},
    hidden: { controls: {}, flights: {}, nextShot: 1 },
  }),
  // The same for everyone, but without what only the server needs.
  view: ({ state }) => ({ tanks: state.tanks, shots: state.shots }),

  onJoin({ state, player, room }) {
    const used = new Set(Object.values(state.tanks).map((tank) => tank.color))
    let color = 0
    while (used.has(color)) color++
    const tank: Tank = {
      name: player.name,
      x: 0,
      y: 0,
      body: 0,
      aim: 0,
      hp: 0,
      score: 0,
      color,
      respawn: 0,
    }
    spawn(tank, room.random)
    state.tanks[player.id] = tank
    state.hidden.controls[player.id] = { dx: 0, dy: 0, fire: false, reload: 0 }
    const own = room.load(profile, player)
    room.save(profile, player, { ...own, matches: own.matches + 1 })
  },

  onLeave({ state, player }) {
    delete state.tanks[player.id]
    delete state.hidden.controls[player.id]
  },

  onInput({ state, player, input }) {
    const control = state.hidden.controls[player.id]!
    control.dx = input.dx
    control.dy = input.dy
    control.fire = input.fire
    state.tanks[player.id]!.aim = round(input.aim)
  },

  tick({ state, room, dt }) {
    const { controls, flights } = state.hidden
    for (const player of room.players) {
      const tank = state.tanks[player.id]!
      const control = controls[player.id]!
      if (tank.respawn > 0) {
        tank.respawn = Math.max(0, round(tank.respawn - dt))
        if (tank.respawn === 0) spawn(tank, room.random)
        continue
      }
      control.reload = Math.max(0, control.reload - dt)
      // Someone whose connection is lost stands still instead of driving on.
      const length = player.connected ? Math.hypot(control.dx, control.dy) : 0
      if (length > 0) {
        const step = (TANK.speed * dt) / Math.max(1, length)
        const x = clamp(tank.x + control.dx * step, ARENA.width)
        const y = clamp(tank.y + control.dy * step, ARENA.height)
        // One axis at a time, so a tank slides along a wall.
        if (!hitsWall(x, tank.y, TANK.radius)) tank.x = round(x)
        if (!hitsWall(tank.x, y, TANK.radius)) tank.y = round(y)
        tank.body = round(Math.atan2(control.dy, control.dx))
      }
      if (control.fire && player.connected && control.reload === 0) {
        control.reload = RELOAD
        const id = String(state.hidden.nextShot++)
        const vx = Math.cos(tank.aim) * SHOT.speed
        const vy = Math.sin(tank.aim) * SHOT.speed
        const reach = (TANK.radius + 6) / SHOT.speed
        state.shots[id] = {
          x: round(tank.x + vx * reach),
          y: round(tank.y + vy * reach),
          owner: player.id,
        }
        flights[id] = { vx, vy, left: SHOT.seconds }
        room.send('all', 'shot', { owner: player.id })
      }
    }
    for (const [id, shot] of Object.entries(state.shots)) {
      const flight = flights[id]!
      shot.x = round(shot.x + flight.vx * dt)
      shot.y = round(shot.y + flight.vy * dt)
      flight.left -= dt
      const target = Object.entries(state.tanks).find(
        ([tankId, tank]) =>
          tankId !== shot.owner &&
          tank.respawn === 0 &&
          Math.hypot(tank.x - shot.x, tank.y - shot.y) <
            TANK.radius + SHOT.radius,
      )
      if (target) hit(state, room, target[0], shot.owner)
      const out =
        shot.x < 0 ||
        shot.y < 0 ||
        shot.x > ARENA.width ||
        shot.y > ARENA.height
      if (
        target ||
        out ||
        flight.left <= 0 ||
        hitsWall(shot.x, shot.y, SHOT.radius)
      ) {
        delete state.shots[id]
        delete flights[id]
      }
    }
  },
})

function clamp(value: number, size: number): number {
  return Math.min(size - TANK.radius, Math.max(TANK.radius, value))
}

export const game = gamerstack({
  rooms: { arena },
  leaderboards: { kills, bestRun },
  data: { profile },
})
