// How a tank drives, shared by the server and the page: the page moves the own
// tank with it at once, and the server has the last word.
import type { Input, State, Tank } from './game'

import { CELL, fits, STEP, TILE, type Dir } from './field'

type Point = { x: number; y: number }

/** Pixels a second of a tank with a person in it. */
export const SPEED = 62

export const round = (value: number) => Math.round(value * 100) / 100
export const isClose = (a: Point, b: Point, by: number) =>
  Math.abs(a.x - b.x) < by && Math.abs(a.y - b.y) < by

export function drive(state: State, tank: Tank, dir: Dir, distance: number) {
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

/** For `join`: the own tank answers to the keys before the server does. */
export const predict = {
  own: 'tanks.*' as const,
  /** Who comes back does so at the start, not gliding there. */
  snap: CELL,
  step(
    own: Tank,
    { input, state, dt }: { input: Input | null; state: State; dt: number },
  ) {
    if (state.phase !== 'fight' || own.life !== 'here') return
    if (input && input.dir !== null) drive(state, own, input.dir, SPEED * dt)
  },
}
