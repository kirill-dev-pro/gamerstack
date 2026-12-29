// Everything on the ice, drawn with plain canvas paths.
import type { GameEvent, State } from './arena.ts'
import type { Penguin } from './game.ts'

import { FLOE } from './game.ts'

export type Ctx = CanvasRenderingContext2D

export const COLOR = {
  sea: '#1550f0',
  seaLight: '#4a7dff',
  ice: '#f1f8ff',
  iceSide: '#a9cdf8',
  iceDeep: '#6ea3ee',
  ink: '#0b1b40',
  beak: '#ff7a1a',
}
/** One for every color a person can have. */
export const SCARVES = [
  '#ff7a1a',
  '#ff3d8b',
  '#1fbf75',
  '#ffc61a',
  '#8b5cff',
  '#12b5cb',
  '#e5342b',
  '#7a8cff',
  '#b8d900',
  '#ff9ec4',
  '#a5652a',
  '#00d6a3',
]

/** The camera looks down at an angle: depth is shorter than width. */
const TILT = 0.62
const TAU = Math.PI * 2

export type View = { x: number; y: number; scale: number }

export function ellipse(
  ctx: Ctx,
  x: number,
  y: number,
  rx: number,
  ry: number,
  turn = 0,
) {
  ctx.beginPath()
  ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), turn, 0, TAU)
}

export type Pose = {
  look: number
  /** Null for the computer. */
  scarf: string | null
  /** 0 to 1: how far through a step; still when null. */
  walk?: number | null
  /** 0 upright, 1 flat on its belly. */
  slide?: number
  /** Height over the ground. */
  lift?: number
  crown?: boolean
  alpha?: number
  /** Flippers up. */
  cheer?: number
  /** Cut off below: it stands in the water. */
  swim?: boolean
}

/** A penguin of about 100 units, standing on 0, 0. */
export function penguin(
  ctx: Ctx,
  x: number,
  y: number,
  scale: number,
  pose: Pose,
) {
  const { look, scarf, walk = null, slide = 0, lift = 0, cheer = 0 } = pose
  const side = Math.cos(look)
  const depth = Math.sin(look)
  const away = depth < -0.45
  const sway = walk === null ? 0 : Math.sin(walk * TAU)

  ctx.save()
  ctx.globalAlpha *= pose.alpha ?? 1
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  if (!pose.swim) {
    ctx.fillStyle = 'rgb(20 60 140 / 0.2)'
    ellipse(ctx, 0, 0, 34 - lift * 0.08, 13 - lift * 0.03)
    ctx.fill()
  }
  ctx.translate(0, -lift)
  if (pose.swim) {
    ctx.beginPath()
    ctx.rect(-80, -170, 160, 170)
    ctx.clip()
    ctx.translate(0, 34)
  }

  // Feet stay on the ground, the body sways above them.
  if (slide < 0.5) {
    ctx.fillStyle = COLOR.beak
    for (const foot of [-1, 1]) {
      const up = Math.max(0, sway * foot) * 6
      ellipse(ctx, foot * 13 + side * 5, -3 - up, 11, 6)
      ctx.fill()
    }
  }
  ctx.translate(0, -4 + slide * 6)
  ctx.rotate(sway * 0.09 + slide * side * 1.05)
  const squash = 1 - slide * (1 - Math.abs(side)) * 0.35
  ctx.scale(1, squash)

  const flipper = (dir: number) => {
    ctx.save()
    ctx.translate(dir * 27, -58)
    ctx.rotate(-dir * (0.32 + slide * 0.9 + cheer * 2.1 + sway * dir * 0.12))
    ctx.fillStyle = COLOR.ink
    ellipse(ctx, dir * 2, 18, 8, 23)
    ctx.fill()
    ctx.restore()
  }
  flipper(side > 0 ? -1 : 1)

  // Body and head are one shape.
  ctx.fillStyle = COLOR.ink
  ctx.beginPath()
  ctx.moveTo(0, -112)
  ctx.bezierCurveTo(24, -112, 27, -92, 27, -76)
  ctx.bezierCurveTo(38, -58, 40, 0, 0, 0)
  ctx.bezierCurveTo(-40, 0, -38, -58, -27, -76)
  ctx.bezierCurveTo(-27, -92, -24, -112, 0, -112)
  ctx.fill()

  const face = side * 11
  if (!away) {
    ctx.save()
    ctx.clip()
    ctx.fillStyle = '#fff'
    ellipse(ctx, face * 0.9, -31, 25, 33)
    ctx.fill()
    for (const eye of [-1, 1]) {
      ellipse(ctx, face * 1.25 + eye * 9, -88, 11, 13)
      ctx.fill()
    }
    ctx.restore()
    ctx.fillStyle = COLOR.ink
    for (const eye of [-1, 1]) {
      ellipse(ctx, face * 1.55 + eye * 8.5, -89 + depth * 2, 3.7, 4.7)
      ctx.fill()
    }
    ctx.fillStyle = COLOR.beak
    ctx.beginPath()
    ctx.moveTo(face * 1.5 - 8, -82)
    ctx.quadraticCurveTo(face * 1.5, -88, face * 1.5 + 8, -82)
    ctx.quadraticCurveTo(face * 2.5, -68, face * 1.5 - 8, -82)
    ctx.fill()
  }

  if (scarf) {
    ctx.strokeStyle = scarf
    ctx.lineWidth = 11
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(-25, -69)
    ctx.quadraticCurveTo(face * 0.5, -57, 25, -69)
    ctx.stroke()
    ctx.beginPath()
    const tail = side > 0 ? -1 : 1
    ctx.moveTo(tail * 21, -66)
    ctx.quadraticCurveTo(
      tail * 34,
      -56 + sway * 3,
      tail * (33 + slide * 16),
      -42 - slide * 18 + sway * 4,
    )
    ctx.stroke()
  }
  flipper(side > 0 ? 1 : -1)

  if (pose.crown) {
    ctx.fillStyle = '#ffc61a'
    ctx.beginPath()
    ctx.moveTo(-17, -108)
    ctx.lineTo(-20, -130)
    ctx.lineTo(-9, -120)
    ctx.lineTo(0, -135)
    ctx.lineTo(9, -120)
    ctx.lineTo(20, -130)
    ctx.lineTo(17, -108)
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()
}

/** A closed, uneven outline, the same for the same seed. */
function outline(
  ctx: Ctx,
  x: number,
  y: number,
  radius: number,
  seed: number,
  corners = 17,
) {
  const points: [number, number][] = []
  for (let i = 0; i < corners; i++) {
    const angle = (i / corners) * TAU
    const wobble =
      1 +
      0.028 * Math.sin(i * 2.7 + seed) +
      0.022 * Math.sin(i * 5.3 + seed * 3)
    points.push([
      x + Math.cos(angle) * radius * wobble,
      y + Math.sin(angle) * radius * wobble * TILT,
    ])
  }
  ctx.beginPath()
  for (const [i, [px, py]] of points.entries())
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  ctx.closePath()
}

export function iceFloe(
  ctx: Ctx,
  x: number,
  y: number,
  radius: number,
  t: number,
  seed = 1,
) {
  const thick = radius * 0.13
  ctx.lineJoin = 'round'
  for (const [i, wide] of [1.17, 1.085].entries()) {
    ctx.strokeStyle = `rgb(255 255 255 / ${i ? 0.4 : 0.16})`
    ctx.lineWidth = radius * 0.02
    outline(
      ctx,
      x,
      y + thick,
      radius * (wide + Math.sin(t * 1.3 - i) * 0.012),
      seed + i,
    )
    ctx.stroke()
  }
  ctx.lineWidth = radius * 0.03
  // Layers close enough to look like one wall.
  for (let layer = 8; layer >= 0; layer--) {
    ctx.fillStyle = ctx.strokeStyle =
      layer > 4 ? COLOR.iceDeep : layer > 0 ? COLOR.iceSide : COLOR.ice
    outline(ctx, x, y + (thick * layer) / 8, radius, seed)
    ctx.fill()
    ctx.stroke()
  }
}

/** What one screen remembers between frames to draw splashes and jumps. */
export class Effects {
  #splashes: { x: number; y: number; at: number }[] = []
  #jumps = new Map<string, number>()

  add(events: GameEvent[], t: number) {
    for (const { name, data } of events) {
      if (name === 'splash')
        this.#splashes.push({ ...(data as { x: number; y: number }), at: t })
      if (name === 'jump') this.#jumps.set((data as { id: string }).id, t)
    }
    this.#splashes = this.#splashes.filter(({ at }) => t - at < 0.9)
  }

  lift(id: string, t: number): number {
    const since = (t - (this.#jumps.get(id) ?? -9)) / 0.45
    return since < 1 && since > 0 ? Math.sin(since * Math.PI) * 60 : 0
  }

  draw(ctx: Ctx, view: View, t: number) {
    for (const splash of this.#splashes) {
      const age = (t - splash.at) / 0.9
      if (age < 0) continue
      const x = view.x + splash.x * view.scale
      const y = view.y + splash.y * view.scale * TILT
      ctx.strokeStyle = `rgb(255 255 255 / ${1 - age})`
      ctx.lineWidth = 6 * view.scale
      ellipse(
        ctx,
        x,
        y,
        (20 + age * 70) * view.scale,
        (12 + age * 42) * view.scale,
      )
      ctx.stroke()
      ctx.fillStyle = `rgb(255 255 255 / ${1 - age * age})`
      for (let i = 0; i < 9; i++) {
        const angle = (i / 9) * TAU + 0.3
        const height = Math.sin(Math.min(1, age * 1.25) * Math.PI)
        ellipse(
          ctx,
          x + Math.cos(angle) * age * 62 * view.scale,
          y +
            (Math.sin(angle) * age * 30 - height * (46 + (i % 3) * 26)) *
              view.scale,
          7 * (1 - age * 0.6) * view.scale,
          7 * (1 - age * 0.6) * view.scale,
        )
        ctx.fill()
      }
    }
  }
}

export const scarfOf = (p: Penguin) =>
  p.scarf === null ? null : SCARVES[p.scarf % SCARVES.length]!
/** So that they do not all bob and step together. */
const phase = (p: Penguin) => (p.scarf ?? p.pushed + 5) * 0.9

export function leader(state: State): string | null {
  let best: string | null = null
  for (const [id, p] of Object.entries(state.penguins))
    if (p.pushed > (best ? state.penguins[best]!.pushed : 0)) best = id
  return best
}

export function match(
  ctx: Ctx,
  view: View,
  state: State,
  t: number,
  options: {
    me?: string
    effects?: Effects
    marker?: boolean
    /** Drawn on the ice, below the penguins. */
    marks?: () => void
  } = {},
) {
  const { effects, me } = options
  const at = (p: Penguin) =>
    [view.x + p.x * view.scale, view.y + p.y * view.scale * TILT] as const
  const all = Object.entries(state.penguins).toSorted(
    ([, a], [, b]) => a.y - b.y,
  )
  const swimmer = ([id, p]: (typeof all)[number]) => {
    if (p.wet === 0) return
    const [x, y] = at(p)
    const bob = Math.sin(t * 5 + phase(p)) * 4
    ctx.strokeStyle = 'rgb(255 255 255 / 0.55)'
    ctx.lineWidth = 4 * view.scale
    ellipse(ctx, x, y, (36 + bob) * view.scale, (15 + bob / 2) * view.scale)
    ctx.stroke()
    penguin(ctx, x, y + bob * 0.5 * view.scale, view.scale * 0.8, {
      look: Math.PI / 2,
      scarf: scarfOf(p),
      cheer: 0.5 + Math.sin(t * 9) * 0.3,
      swim: true,
      alpha: p.away ? 0.4 : 1,
    })
    if (id === me && options.marker) marker(ctx, x, y, view.scale, t)
  }
  for (const entry of all) if (entry[1].y < 0) swimmer(entry)
  iceFloe(ctx, view.x, view.y, FLOE * view.scale, t)
  options.marks?.()
  const first = leader(state)
  for (const [id, p] of all) {
    if (p.wet > 0) continue
    const [x, y] = at(p)
    const speed = Math.hypot(p.vx, p.vy)
    if (id === me && options.marker) {
      ctx.strokeStyle = scarfOf(p) ?? COLOR.beak
      ctx.lineWidth = 5 * view.scale
      ellipse(ctx, x, y, 40 * view.scale, 23 * view.scale)
      ctx.stroke()
    }
    penguin(ctx, x, y, view.scale * 0.8, {
      look: p.look,
      scarf: scarfOf(p),
      walk: speed > 25 && !p.away ? t * 2.1 + phase(p) : null,
      slide: Math.min(1, Math.max(0, (speed - 270) / 130)),
      lift: effects?.lift(id, t) ?? 0,
      crown: id === first,
      alpha: p.away ? 0.35 : 1,
    })
    if (id === me && options.marker)
      marker(ctx, x, y - (id === first ? 20 : 0) * view.scale, view.scale, t)
  }
  for (const entry of all) if (entry[1].y >= 0) swimmer(entry)
  effects?.draw(ctx, view, t)
}

export function marker(
  ctx: Ctx,
  x: number,
  y: number,
  scale: number,
  t: number,
) {
  const top = y - (100 + Math.sin(t * 5) * 6) * scale
  ctx.fillStyle = COLOR.beak
  ctx.beginPath()
  ctx.moveTo(x - 15 * scale, top - 20 * scale)
  ctx.lineTo(x + 15 * scale, top - 20 * scale)
  ctx.lineTo(x, top)
  ctx.closePath()
  ctx.fill()
}

/** Where a point of the picture is on the floe. */
export function onFloe(view: View, x: number, y: number) {
  return {
    x: (x - view.x) / view.scale,
    y: (y - view.y) / view.scale / TILT,
  }
}

export function waves(
  ctx: Ctx,
  width: number,
  height: number,
  t: number,
  /** Where words are. */
  calm: { left: number; right: number; top: number; bottom: number }[] = [],
) {
  ctx.strokeStyle = 'rgb(255 255 255 / 0.13)'
  ctx.lineWidth = 3
  ctx.lineCap = 'round'
  const step = 170
  for (let row = 0; row * 84 < height + 84; row++)
    for (let col = -1; col * step < width + step; col++) {
      const seed = Math.sin(row * 12.9 + col * 78.2) * 43758.5
      const pick = seed - Math.floor(seed)
      if (pick < 0.45) continue
      const x = col * step + pick * 120 + Math.sin(t * 0.5 + row) * 14
      const y = row * 84 + pick * 40
      // A wave is 44 wide.
      if (
        calm.some(
          (box) =>
            x < box.right && x + 44 > box.left && y > box.top && y < box.bottom,
        )
      )
        continue
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.quadraticCurveTo(x + 11, y - 9, x + 22, y)
      ctx.quadraticCurveTo(x + 33, y - 9, x + 44, y)
      ctx.stroke()
    }
}

/** The server of the page lives in here. */
export function igloo(
  ctx: Ctx,
  x: number,
  y: number,
  size: number,
  pulse: number,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 100, size / 100)
  ctx.fillStyle = COLOR.iceSide
  ellipse(ctx, 0, 4, 128, 42)
  ctx.fill()
  ctx.fillStyle = '#fff'
  ellipse(ctx, 0, -4, 128, 42)
  ctx.fill()

  const dome = () => {
    ctx.beginPath()
    ctx.moveTo(-86, 0)
    ctx.bezierCurveTo(-88, -128, 88, -128, 86, 0)
    ctx.quadraticCurveTo(0, 26, -86, 0)
    ctx.closePath()
  }
  ctx.fillStyle = '#d6e8ff'
  dome()
  ctx.fill()
  ctx.save()
  ctx.clip()
  ctx.strokeStyle = COLOR.iceSide
  ctx.lineWidth = 4
  for (const [row, up] of [0, 26, 52, 76].entries()) {
    ctx.beginPath()
    ctx.moveTo(-100, -up)
    ctx.quadraticCurveTo(0, 26 - up, 100, -up)
    ctx.stroke()
    for (let i = -3; i <= 3; i++) {
      const bx = (i + (row % 2) / 2) * 31 * (1 - row * 0.09)
      ctx.beginPath()
      ctx.moveTo(bx, 13 - up - Math.abs(bx) * 0.09)
      ctx.lineTo(bx * 0.93, -13 - up - Math.abs(bx) * 0.09)
      ctx.stroke()
    }
  }
  ctx.restore()

  ctx.fillStyle = '#fff'
  ctx.beginPath()
  ctx.moveTo(-40, 14)
  ctx.bezierCurveTo(-42, -62, 42, -62, 40, 14)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = COLOR.ink
  ctx.beginPath()
  ctx.moveTo(-27, 14)
  ctx.bezierCurveTo(-28, -42, 28, -42, 27, 14)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = `rgb(255 198 26 / ${0.35 + pulse * 0.65})`
  ellipse(ctx, 0, -7, 9 + pulse * 3, 9 + pulse * 3)
  ctx.fill()
  ctx.restore()
}
