import {
  gamerstack,
  leaderboard,
  playerData,
  room,
  type Room,
} from 'gamerstack'
import * as v from 'valibot'

import { enemyOrder, type Order } from './computer'
import {
  CELL,
  COMPUTER_START,
  DISK,
  fits,
  PEOPLE_START,
  STEP,
  TILE,
  tileAt,
  type Dir,
  type Gone,
} from './field'

export type Tank = {
  side: 'people' | 'computer'
  kind: 'plain' | 'fast' | 'heavy'
  name: string
  color: number
  x: number
  y: number
  dir: Dir
  hp: number
  /** Enemies destroyed in this room. */
  score: number
  /** Destroyed, about to appear at its place, or in the battle. */
  life: 'out' | 'coming' | 'here'
  shield: boolean
}
type Shot = { x: number; y: number; dir: Dir }
export type State = {
  stage: number
  phase: 'ready' | 'fight' | 'won' | 'lost'
  /** Enemies that have not come yet. */
  waiting: number
  /** Whether the disk is still whole. */
  disk: boolean
  tanks: Record<string, Tank>
  shots: Record<string, Shot>
  gone: Gone
}

type Mind = {
  order: Order
  /** Seconds until the tank's `life` changes, or its shield ends. */
  timer: number
  reload: number
  turnIn: number
  /** Enemies destroyed since this player was. */
  run: number
}
type Hidden = {
  minds: Record<string, Mind>
  flights: Record<string, { owner: string; side: Tank['side']; speed: number }>
  /** Seconds until the phase changes. */
  clock: number
  nextEnemy: number
  nextId: number
}

export const MAX_PLAYERS = 8
const PHASE = { ready: 1.6, won: 3.5, lost: 4.5 }
const OUT_SECONDS = 1.6
const COMING_SECONDS = 1
const SHIELD_SECONDS = 2.5
const PERSON = { speed: 62, shot: 190, reload: 0.22 }
const ENEMY = {
  plain: { speed: 34, shot: 110, hp: 1 },
  fast: { speed: 60, shot: 120, hp: 1 },
  heavy: { speed: 28, shot: 120, hp: 3 },
}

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
const newMind = (): Mind => ({
  order: { dir: null, fire: false },
  timer: 0,
  reload: 0,
  turnIn: 0,
  run: 0,
})
const isClose = (a: Shot | Tank, b: { x: number; y: number }, by: number) =>
  Math.abs(a.x - b.x) < by && Math.abs(a.y - b.y) < by

function appear(tank: Tank, mind: Mind, at: { x: number; y: number }) {
  Object.assign(tank, { ...at, life: 'coming', shield: false })
  mind.timer = COMING_SECONDS
}

function startStage(state: State, hidden: Hidden, stage: number) {
  const people = Object.entries(state.tanks).filter(
    ([, tank]) => tank.side === 'people',
  )
  Object.assign(state, {
    stage,
    phase: 'ready',
    waiting: 8 + stage * 2 + people.length * 2,
    disk: true,
    tanks: Object.fromEntries(people),
    shots: {},
    gone: {},
  } satisfies State)
  hidden.flights = {}
  hidden.clock = PHASE.ready
  hidden.nextEnemy = 0
  for (const id of Object.keys(hidden.minds))
    if (!state.tanks[id]) delete hidden.minds[id]
  for (const [id, tank] of people) {
    tank.dir = 0
    appear(tank, hidden.minds[id]!, PEOPLE_START[tank.color]!)
  }
}

function sendEnemy(state: State, hidden: Hidden, room: Room, dt: number) {
  hidden.nextEnemy -= dt
  const tanks = Object.values(state.tanks)
  const here = tanks.filter((tank) => tank.side === 'computer').length
  const most = Math.min(10, 2 + room.players.length)
  if (state.waiting === 0 || here >= most || hidden.nextEnemy > 0) return
  const id = hidden.nextId++
  const at = COMPUTER_START[id % COMPUTER_START.length]!
  if (tanks.some((tank) => tank.life !== 'out' && isClose(tank, at, CELL)))
    return
  const luck = room.random()
  const heavy = Math.min(0.4, (state.stage - 1) * 0.1)
  const kind = luck < heavy ? 'heavy' : luck < heavy + 0.25 ? 'fast' : 'plain'
  const tank: Tank = {
    side: 'computer',
    kind,
    name: '',
    color: 0,
    x: 0,
    y: 0,
    dir: 2,
    hp: ENEMY[kind].hp,
    score: 0,
    life: 'coming',
    shield: false,
  }
  appear(tank, (hidden.minds[`c${id}`] = newMind()), at)
  state.tanks[`c${id}`] = tank
  state.waiting--
  hidden.nextEnemy = 1.8
}

function drive(state: State, tank: Tank, dir: Dir, distance: number) {
  if (dir !== tank.dir) {
    tank.dir = dir
    // On the grid of the walls again, so it fits between them.
    if (dir % 2 === 0) tank.x = Math.round(tank.x / TILE) * TILE
    else tank.y = Math.round(tank.y / TILE) * TILE
  }
  const step = STEP[dir]
  for (const other of Object.values(state.tanks)) {
    if (other === tank || other.life !== 'here') continue
    const ahead = (other.x - tank.x) * step.x + (other.y - tank.y) * step.y
    // Who stands too near may still drive away.
    if (ahead > 0 && isClose(tank, other, CELL)) return
  }
  const x = tank.x + step.x * distance
  const y = tank.y + step.y * distance
  if (fits(state.stage, state.gone, x, y)) {
    tank.x = round(x)
    tank.y = round(y)
    return
  }
  // The rest of the way to the wall.
  const wall = (value: number, way: number) =>
    way > 0
      ? Math.floor(value / TILE) * TILE
      : way < 0
        ? Math.ceil(value / TILE) * TILE
        : value
  const to = { x: wall(x, step.x), y: wall(y, step.y) }
  if ((to.x - tank.x) * step.x + (to.y - tank.y) * step.y > 0)
    if (fits(state.stage, state.gone, to.x, to.y)) Object.assign(tank, to)
}

function fire(hidden: Hidden, state: State, id: string, speed: number) {
  // One shot in the air each, as it always was.
  if (Object.values(hidden.flights).some(({ owner }) => owner === id)) return
  const { x, y, dir, side } = state.tanks[id]!
  const shot = `s${hidden.nextId++}`
  const step = STEP[dir]
  state.shots[shot] = {
    x: round(x + step.x * 6),
    y: round(y + step.y * 6),
    dir,
  }
  hidden.flights[shot] = { owner: id, side, speed }
  hidden.minds[id]!.reload = PERSON.reload
  return true
}

function destroy(
  state: State,
  hidden: Hidden,
  room: Room,
  id: string,
  owner: string,
) {
  const tank = state.tanks[id]!
  const big = tank.side === 'people' || tank.kind === 'heavy'
  room.send('all', 'boom', { x: tank.x, y: tank.y, big })
  if (tank.side === 'computer') {
    delete state.tanks[id]
    delete hidden.minds[id]
    const killer = room.players.find((player) => player.id === owner)
    const own = state.tanks[owner]
    if (!killer || !own) return
    own.score++
    room.score(kills, killer, 1)
    room.score(bestRun, killer, ++hidden.minds[owner]!.run)
    const saved = room.load(profile, killer)
    room.save(profile, killer, { ...saved, kills: saved.kills + 1 })
    return
  }
  tank.life = 'out'
  hidden.minds[id]!.timer = OUT_SECONDS
  hidden.minds[id]!.run = 0
  const player = room.players.find((one) => one.id === id)
  if (!player) return
  const saved = room.load(profile, player)
  room.save(profile, player, { ...saved, deaths: saved.deaths + 1 })
}

/** Moves a shot on. False when it is over. */
function fly(
  state: State,
  hidden: Hidden,
  room: Room,
  id: string,
  dt: number,
): boolean {
  const shot = state.shots[id]!
  const { owner, side, speed } = hidden.flights[id]!
  const step = STEP[shot.dir]
  shot.x = round(shot.x + step.x * speed * dt)
  shot.y = round(shot.y + step.y * speed * dt)

  for (const [other, { x, y }] of Object.entries(state.shots)) {
    if (hidden.flights[other]!.side === side || !isClose(shot, { x, y }, 5))
      continue
    delete state.shots[other]
    delete hidden.flights[other]
    return false
  }
  if (isClose(shot, DISK, CELL / 2)) {
    // Nobody can lose the battle for the others by shooting backwards.
    if (side === 'people') return false
    state.disk = false
    state.phase = 'lost'
    hidden.clock = PHASE.lost
    room.send('all', 'lost', DISK)
    return false
  }
  // It flies along the border of two tiles and breaks both.
  let over = false
  for (const aside of [-2, 2]) {
    const { id: tile, tile: kind } = tileAt(
      state.stage,
      state.gone,
      shot.x + step.y * aside,
      shot.y + step.x * aside,
    )
    if (kind === null || kind === 'water' || kind === 'bush') continue
    over = true
    if (kind === 'brick') state.gone[tile] = 1
  }
  if (over) {
    room.send('all', 'hit', { x: shot.x, y: shot.y })
    return false
  }
  for (const [victim, tank] of Object.entries(state.tanks)) {
    if (tank.side === side || tank.life !== 'here') continue
    if (!isClose(shot, tank, 9)) continue
    if (tank.shield) return false
    if (--tank.hp > 0) room.send('all', 'hit', { x: shot.x, y: shot.y })
    else destroy(state, hidden, room, victim, owner)
    return false
  }
  return true
}

export const arena = room({
  maxPlayers: MAX_PLAYERS,
  tickRate: 30,
  input: v.object({
    dir: v.nullable(v.picklist([0, 1, 2, 3])),
    fire: v.boolean(),
  }),
  interpolate: {
    'tanks.*.x': 'linear',
    'tanks.*.y': 'linear',
    'shots.*.x': 'linear',
    'shots.*.y': 'linear',
  },
  state: (): State => ({
    stage: 1,
    phase: 'ready',
    waiting: 10,
    disk: true,
    tanks: {},
    shots: {},
    gone: {},
  }),
  hidden: (): Hidden => ({
    minds: {},
    flights: {},
    clock: PHASE.ready,
    nextEnemy: 0,
    nextId: 0,
  }),

  onJoin({ state, hidden, player, room }) {
    const used = new Set(
      Object.values(state.tanks)
        .filter((tank) => tank.side === 'people')
        .map((tank) => tank.color),
    )
    let color = 0
    while (used.has(color)) color++
    const tank: Tank = {
      side: 'people',
      kind: 'plain',
      name: player.name,
      color,
      x: 0,
      y: 0,
      dir: 0,
      hp: 1,
      score: 0,
      life: 'coming',
      shield: false,
    }
    hidden.minds[player.id] = newMind()
    appear(tank, hidden.minds[player.id]!, PEOPLE_START[color]!)
    state.tanks[player.id] = tank
    // More people, more to do.
    if (state.phase === 'fight' || state.phase === 'ready') state.waiting += 2
    const own = room.load(profile, player)
    room.save(profile, player, { ...own, matches: own.matches + 1 })
  },

  onLeave({ state, hidden, player }) {
    delete state.tanks[player.id]
    delete hidden.minds[player.id]
  },

  onInput({ hidden, player, input }) {
    hidden.minds[player.id]!.order = input
  },

  tick({ state, hidden, room, dt }) {
    hidden.clock -= dt
    if (state.phase !== 'fight') {
      if (hidden.clock > 0) return
      if (state.phase === 'ready') state.phase = 'fight'
      else
        startStage(state, hidden, state.phase === 'won' ? state.stage + 1 : 1)
      return
    }
    sendEnemy(state, hidden, room, dt)

    const online = new Set(
      room.players.filter((p) => p.connected).map((p) => p.id),
    )
    for (const [id, tank] of Object.entries(state.tanks)) {
      const mind = hidden.minds[id]!
      const person = tank.side === 'people'
      mind.reload -= dt
      if (tank.life !== 'here' || tank.shield) {
        mind.timer -= dt
        if (mind.timer <= 0) {
          if (tank.life === 'out') appear(tank, mind, PEOPLE_START[tank.color]!)
          else if (tank.life === 'coming') {
            tank.life = 'here'
            tank.shield = person
            if (person) tank.hp = 1
            mind.timer = SHIELD_SECONDS
          } else tank.shield = false
        }
        if (tank.life !== 'here') continue
      }
      // Somebody whose connection is lost stands still.
      if (person && !online.has(id)) continue
      const { dir, fire: shoots } = person
        ? mind.order
        : enemyOrder(state, tank, mind, dt, room.random)
      const { speed, shot } = person ? PERSON : ENEMY[tank.kind]
      if (dir !== null) drive(state, tank, dir, speed * dt)
      if (shoots && mind.reload <= 0 && fire(hidden, state, id, shot) && person)
        room.send('all', 'shot', { by: id })
    }

    for (const id of Object.keys(state.shots)) {
      // Another one may have met it already.
      if (!state.shots[id] || fly(state, hidden, room, id, dt)) continue
      delete state.shots[id]
      delete hidden.flights[id]
    }
    if (state.phase !== 'fight' || state.waiting > 0) return
    if (Object.values(state.tanks).some((tank) => tank.side === 'computer'))
      return
    state.phase = 'won'
    hidden.clock = PHASE.won
    room.send('all', 'won')
  },
})

export const game = gamerstack({
  rooms: { arena },
  leaderboards: { kills, bestRun },
  data: { profile },
})
