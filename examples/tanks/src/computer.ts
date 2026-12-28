// How the computer drives: its own tanks, and the players of the demo.
import type { State, Tank } from './game'

import { DISK, fits, STEP, type Dir } from './field'

export type Order = { dir: Dir | null; fire: boolean }
type Point = { x: number; y: number }

const DIRS: Dir[] = [0, 1, 2, 3]

function toward(from: Point, to: Point, random: () => number): Dir {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const across = random() * (Math.abs(dx) + Math.abs(dy)) < Math.abs(dx)
  if (across) return dx > 0 ? 1 : 3
  return dy > 0 ? 2 : 0
}

/** The way to shoot from here, if `to` is straight ahead somewhere. */
function lineTo(from: Point, to: Point): Dir | null {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (Math.abs(dx) < 7) return dy > 0 ? 2 : 0
  if (Math.abs(dy) < 7) return dx > 0 ? 1 : 3
  return null
}

const canDrive = (state: State, tank: Tank, dir: Dir, throughBricks: boolean) =>
  fits(
    state.stage,
    state.gone,
    // Turning puts a tank back on the grid.
    dir % 2 === 0 ? Math.round(tank.x / 8) * 8 : tank.x + STEP[dir].x * 3,
    dir % 2 === 1 ? Math.round(tank.y / 8) * 8 : tank.y + STEP[dir].y * 3,
    throughBricks,
  )

/** An enemy: wanders, and with every stage is drawn more to the disk. */
export function enemyOrder(
  state: State,
  tank: Tank,
  mind: { turnIn: number },
  dt: number,
  random: () => number,
): Order {
  mind.turnIn -= dt
  const open = canDrive(state, tank, tank.dir, false)
  let { dir } = tank
  if (mind.turnIn <= 0 || !open) {
    // It stays in front of bricks for a while, to shoot its way through.
    const digs = !open && canDrive(state, tank, dir, true) && random() < 0.94
    if (!digs || mind.turnIn <= 0) {
      dir =
        random() < Math.min(0.5, state.stage * 0.09)
          ? toward(tank, DISK, random)
          : DIRS[Math.floor(random() * 4)]!
      if (!canDrive(state, tank, dir, true))
        dir = DIRS[Math.floor(random() * 4)]!
      mind.turnIn = 0.5 + random() * 1.8
    }
  }
  return { dir, fire: random() < (open ? 0.9 : 1.6) * dt }
}

/** Somebody who plays for people: hunts the enemy nearest to the disk. */
export function pilot(
  state: State,
  me: string,
  mind: { dir: Dir; for: number },
  random: () => number,
): Order {
  const own = state.tanks[me]
  if (!own || own.life !== 'here') return { dir: null, fire: false }
  const enemies = Object.values(state.tanks).filter(
    (tank) => tank.side === 'computer' && tank.life === 'here',
  )
  for (const enemy of enemies) {
    const dir = lineTo(own, enemy)
    const near = Math.hypot(enemy.x - own.x, enemy.y - own.y) < 130
    if (dir !== null && near && mind.for <= 0) return { dir, fire: true }
  }
  if (mind.for-- > 0) return { dir: mind.dir, fire: random() < 0.15 }
  const danger = (tank: Tank) =>
    Math.hypot(tank.x - DISK.x, tank.y - DISK.y) +
    Math.hypot(tank.x - own.x, tank.y - own.y)
  const target = enemies.sort((a, b) => danger(a) - danger(b))[0]
  if (!target) return { dir: null, fire: false }
  let dir = toward(own, target, random)
  if (!canDrive(state, own, dir, true)) {
    const ways = DIRS.filter((d) => canDrive(state, own, d, true))
    dir = ways[Math.floor(random() * ways.length)] ?? dir
    mind.for = 4
  }
  mind.dir = dir
  mind.for = Math.max(mind.for, 2)
  return { dir, fire: !canDrive(state, own, dir, false) }
}
