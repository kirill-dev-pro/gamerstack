import type { Car, State } from './game'

import { colorOf } from '../shell'
import { HALF, heading, MILK, nextPoint, TABLE, THINGS, TRACK } from './world'

type Ctx = CanvasRenderingContext2D

const disc = (ctx: Ctx, x: number, y: number, r: number, color: string) => {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 7)
  ctx.fill()
}
const oval = (
  ctx: Ctx,
  [x, y, rx, ry, turn]: [number, number, number, number, number],
  color: string,
) => {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, turn, 0, 7)
  ctx.fill()
}
const box = (
  ctx: Ctx,
  [x, y, w, h, r]: [number, number, number, number, number],
  color: string,
) => {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fill()
}

/** Everything that stands still, painted once. */
function lay(ctx: Ctx) {
  box(ctx, [0, 0, TABLE.width, TABLE.height, 46], '#d9924e')
  ctx.save()
  ctx.clip()
  for (let y = 0; y < TABLE.height; y += 160) {
    ctx.fillStyle = y % 320 ? '#e09c58' : '#d58c47'
    ctx.fillRect(0, y, TABLE.width, 157)
    ctx.fillStyle = '#b8722f'
    ctx.fillRect(0, y + 157, TABLE.width, 3)
    ctx.fillRect(((y * 7) % 1500) + 140, y, 3, 157)
  }
  // Flour marks the way.
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (const { x, y } of TRACK) ctx.lineTo(x, y)
  ctx.closePath()
  ctx.strokeStyle = '#f7ead2'
  ctx.lineWidth = HALF * 2
  ctx.stroke()
  ctx.strokeStyle = '#fff8ea'
  ctx.lineWidth = HALF * 1.1
  ctx.stroke()
  ctx.restore()

  // The finish is a strip of a chequered napkin.
  const line = nextPoint(0, 0)
  ctx.save()
  ctx.translate(line.x, line.y)
  ctx.rotate(heading(0))
  for (let row = 0; row < 10; row++)
    for (let col = 0; col < 3; col++) {
      ctx.fillStyle = (row + col) % 2 ? '#e5342b' : '#fff'
      ctx.fillRect(col * 16 - 24, (row - 5) * 16.4, 16, 16.4)
    }
  ctx.restore()

  // Breakfast rings along both edges.
  for (const side of [-1, 1])
    for (let i = 0; i < TRACK.length; i += 1.35) {
      const gate = Math.floor(i)
      const { x, y } = nextPoint(gate, 0)
      const dir = heading(gate)
      const px = x - Math.sin(dir) * side * (HALF + 14)
      const py = y + Math.cos(dir) * side * (HALF + 14)
      // In a narrow bend the edge would lie on the road.
      if (TRACK.some((p) => Math.hypot(p.x - px, p.y - py) < HALF + 8)) continue
      ctx.lineWidth = 9
      ctx.strokeStyle = '#8a4d1c50'
      ctx.beginPath()
      ctx.arc(px + 2, py + 5, 10, 0, 7)
      ctx.stroke()
      ctx.strokeStyle = ['#f0a63a', '#e5553a', '#7bb84a'][gate % 3]!
      ctx.beginPath()
      ctx.arc(px, py, 10, 0, 7)
      ctx.stroke()
    }
  oval(ctx, [MILK.x + 3, MILK.y + 6, MILK.rx, MILK.ry, 0], '#c9a57a55')
  oval(ctx, [MILK.x, MILK.y, MILK.rx, MILK.ry, 0], '#ffffff')
  oval(ctx, [MILK.x - 120, MILK.y + 54, 46, 26, 0.5], '#ffffff')
  oval(ctx, [MILK.x + 20, MILK.y - 14, 96, 42, 0], '#eaf4ff')

  for (const thing of THINGS) THING[thing.kind](ctx, thing.x, thing.y, thing.r)
}

const THING: Record<
  (typeof THINGS)[number]['kind'],
  (ctx: Ctx, x: number, y: number, r: number) => void
> = {
  plate(ctx, x, y, r) {
    disc(ctx, x + 6, y + 14, r, '#7a431c55')
    disc(ctx, x, y, r, '#ffffff')
    disc(ctx, x, y, r * 0.93, '#3f6bff')
    disc(ctx, x, y, r * 0.88, '#ffffff')
    disc(ctx, x, y, r * 0.68, '#eef3fb')
    for (const [dx, dy] of [
      [-0.2, -0.12],
      [0.26, 0.18],
    ] as const) {
      const [ex, ey] = [x + dx * r, y + dy * r]
      oval(ctx, [ex, ey, r * 0.36, r * 0.29, dx * 3], '#ffffff')
      oval(ctx, [ex + r * 0.13, ey + r * 0.1, r * 0.2, r * 0.17, 0], '#ffffff')
      disc(ctx, ex, ey, r * 0.13, '#ffb400')
      disc(ctx, ex - r * 0.04, ey - r * 0.04, r * 0.035, '#ffe59a')
    }
    ctx.lineCap = 'round'
    ctx.lineWidth = 17
    ctx.strokeStyle = '#a63a22'
    ctx.beginPath()
    ctx.arc(x + r * 0.1, y - r * 0.05, r * 0.52, -1.3, -0.2)
    ctx.stroke()
  },
  mug(ctx, x, y, r) {
    disc(ctx, x + 6, y + 14, r, '#7a431c55')
    ctx.lineWidth = 15
    ctx.strokeStyle = '#d42a22'
    ctx.beginPath()
    ctx.arc(x + r * 0.95, y - r * 0.5, r * 0.36, 0, 7)
    ctx.stroke()
    disc(ctx, x, y, r, '#e5342b')
    disc(ctx, x, y, r * 0.84, '#ffffff')
    disc(ctx, x, y, r * 0.76, '#5b3018')
    oval(ctx, [x - r * 0.2, y - r * 0.22, r * 0.34, r * 0.17, -0.6], '#8a5230')
  },
  orange(ctx, x, y, r) {
    disc(ctx, x + 5, y + 11, r, '#7a431c55')
    disc(ctx, x, y, r, '#ff8a1c')
    disc(ctx, x, y, r * 0.88, '#fff0d6')
    ctx.fillStyle = '#ffa53a'
    for (let i = 0; i < 9; i++) {
      const at = (i / 9) * Math.PI * 2
      ctx.beginPath()
      ctx.moveTo(x + Math.cos(at) * r * 0.1, y + Math.sin(at) * r * 0.1)
      ctx.arc(x, y, r * 0.8, at - 0.29, at + 0.29)
      ctx.fill()
    }
  },
  jam(ctx, x, y, r) {
    disc(ctx, x + 6, y + 14, r, '#7a431c55')
    disc(ctx, x, y, r, '#c3d8ee')
    disc(ctx, x, y, r * 0.86, '#a3123a')
    disc(ctx, x + r * 0.1, y + r * 0.1, r * 0.62, '#c81e4a')
    oval(ctx, [x - r * 0.35, y - r * 0.4, r * 0.24, r * 0.12, -0.7], '#ff8fab')
  },
  sugar(ctx, x, y, r) {
    box(ctx, [x - r + 4, y - r + 9, r * 2, r * 2, 8], '#7a431c55')
    box(ctx, [x - r, y - r, r * 2, r * 2, 8], '#dfe6f2')
    box(ctx, [x - r, y - r, r * 2, r * 1.6, 8], '#ffffff')
  },
}

export class Kitchen {
  #table: HTMLCanvasElement | null = null
  #camera = { x: TABLE.width / 2, y: TABLE.height / 2 }
  #fell = new Map<string, number>()

  draw(
    ctx: Ctx,
    width: number,
    height: number,
    state: State,
    me: string,
    now: number,
  ) {
    if (!this.#table) {
      this.#table = document.createElement('canvas')
      this.#table.width = TABLE.width
      this.#table.height = TABLE.height
      lay(this.#table.getContext('2d')!)
    }
    // All of the table where there is room for it, else the camera follows.
    const whole = Math.min(
      width / (TABLE.width + 90),
      height / (TABLE.height + 90),
    )
    const own = state.cars[me]
    const scale = own ? Math.max(whole, 0.5) : whole
    const reach = (size: number, table: number) =>
      Math.max(0, (table + 90 - size / scale) / 2)
    const aim = own ?? { x: TABLE.width / 2, y: TABLE.height / 2 }
    for (const [axis, size, table] of [
      ['x', width, TABLE.width],
      ['y', height, TABLE.height],
    ] as const) {
      const free = reach(size, table)
      const to = Math.max(-free, Math.min(free, aim[axis] - table / 2))
      this.#camera[axis] += (table / 2 + to - this.#camera[axis]) * 0.12
    }

    ctx.save()
    ctx.fillStyle = '#2f5d73'
    ctx.fillRect(0, 0, width, height)
    ctx.translate(width / 2, height / 2)
    ctx.scale(scale, scale)
    ctx.translate(-this.#camera.x, -this.#camera.y)
    // The floor, far below.
    ctx.fillStyle = '#376b84'
    for (let x = -1200; x < 3000; x += 300)
      for (let y = -1200; y < 2400; y += 300)
        if ((x + y) % 600 === 0) ctx.fillRect(x, y, 300, 300)
    box(ctx, [14, 34, TABLE.width, TABLE.height, 46], '#1a3a4a80')
    box(ctx, [0, 18, TABLE.width, TABLE.height, 46], '#9a5c26')
    ctx.drawImage(this.#table, 0, 0)

    for (const [id, car] of Object.entries(state.cars)) {
      if (!car.fell) this.#fell.delete(id)
      else if (!this.#fell.has(id)) this.#fell.set(id, now)
      const gone = car.fell ? (now - this.#fell.get(id)!) / 700 : 0
      if (gone >= 1) continue
      drawCar(ctx, car, id === me, 1 - gone, now)
    }
    ctx.restore()
  }
}

function drawCar(ctx: Ctx, car: Car, mine: boolean, size: number, now: number) {
  ctx.save()
  ctx.translate(car.x, car.y)
  if (mine && size === 1) {
    const y = -46 - Math.sin(now / 200) * 4
    ctx.fillStyle = '#0b1b40'
    ctx.beginPath()
    ctx.moveTo(-15, y - 20)
    ctx.lineTo(15, y - 20)
    ctx.lineTo(0, y)
    ctx.fill()
  }
  ctx.scale(size, size)
  ctx.rotate(car.dir)
  box(ctx, [-26, -13, 56, 34, 10], '#00000033')
  for (const x of [-20, 11])
    for (const y of [-19, 11]) box(ctx, [x, y, 14, 8, 3], '#1a1a20')
  if (mine) box(ctx, [-31, -18, 62, 36, 12], '#ffffff')
  box(ctx, [-28, -15, 56, 30, 10], colorOf(car.color))
  box(ctx, [2, -11, 12, 22, 4], '#0b1b40')
  box(ctx, [-20, -10, 7, 20, 3], '#0b1b40')
  box(ctx, [-11, -10, 12, 20, 3], '#ffffff66')
  box(ctx, [22, -12, 5, 7, 2], '#fff6c8')
  box(ctx, [22, 5, 5, 7, 2], '#fff6c8')
  ctx.restore()
}
