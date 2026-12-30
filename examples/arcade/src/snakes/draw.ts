import type { Snake, State } from './game'

import { colorOf } from '../shell'
import { nameOf } from '../words'
import { GAP, GARDEN, shown, WIDTH } from './world'

type Ctx = CanvasRenderingContext2D
type Burst = { x: number; y: number; at: number; color: string }

const dot = (ctx: Ctx, x: number, y: number, r: number) => {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 7)
  ctx.fill()
}
/** The same flowers every time. */
const chance = (n: number) => {
  const x = Math.sin(n * 127.1) * 43758.5
  return x - Math.floor(x)
}
const FLOWERS = Array.from({ length: 150 }, (_, i) => ({
  x: chance(i) * GARDEN,
  y: chance(i + 500) * GARDEN,
  color: ['#fff', '#ffe066', '#ffb3d1'][i % 3]!,
}))

export class Garden {
  #bursts: Burst[] = []
  #camera: { x: number; y: number } | null = null

  crash(x: number, y: number, color: number, now: number) {
    this.#bursts.push({ x, y, at: now, color: colorOf(color) })
  }

  /** `me` is followed; without it the longest snake is. */
  draw(
    ctx: Ctx,
    width: number,
    height: number,
    state: State,
    me: string,
    now: number,
    zoom = 1,
  ) {
    const all = Object.entries(state.snakes)
    const followed =
      state.snakes[me] ??
      all.map(([, s]) => s).toSorted((a, b) => b.length - a.length)[0]
    if (followed?.alive || !this.#camera) {
      const { x, y } = followed ?? { x: GARDEN / 2, y: GARDEN / 2 }
      this.#camera ??= { x, y }
      const far = Math.hypot(x - this.#camera.x, y - this.#camera.y)
      // Glides to a new place, and stays with a snake that crawls.
      const step = me && far < 60 ? 1 : 0.1
      this.#camera.x += (x - this.#camera.x) * step
      this.#camera.y += (y - this.#camera.y) * step
    }
    const { x, y } = this.#camera
    const scale =
      zoom * Math.min(1.25, Math.max(0.5, Math.min(width, height) / 780))

    ctx.save()
    ctx.fillStyle = '#1f6b3a'
    ctx.fillRect(0, 0, width, height)
    ctx.translate(width / 2, height / 2)
    ctx.scale(scale, scale)
    ctx.translate(-x, -y)
    this.#lawn(ctx)
    for (const [id, apple] of Object.entries(state.apples)) {
      if (Math.abs(apple.x - x) * scale > width / 2 + 20) continue
      if (Math.abs(apple.y - y) * scale > height / 2 + 20) continue
      const bob = Math.sin(now / 300 + Number(id)) * 1.5
      ctx.fillStyle = '#0003'
      dot(ctx, apple.x + 2, apple.y + 7, 9)
      ctx.fillStyle = '#f0353d'
      dot(ctx, apple.x, apple.y + bob, 10)
      ctx.fillStyle = '#ffffffb0'
      dot(ctx, apple.x - 3.5, apple.y - 3.5 + bob, 2.6)
      ctx.fillStyle = '#0d4d26'
      ctx.beginPath()
      ctx.ellipse(apple.x + 4, apple.y - 11 + bob, 5.5, 2.6, -0.6, 0, 7)
      ctx.fill()
    }
    for (const [id, snake] of all) if (snake.alive) body(ctx, snake, id === me)
    for (const [id, snake] of all) if (snake.alive) head(ctx, snake, id === me)
    this.#bursts = this.#bursts.filter(({ at }) => now - at < 600)
    for (const burst of this.#bursts) {
      const age = (now - burst.at) / 600
      ctx.fillStyle = burst.color
      ctx.globalAlpha = 1 - age
      for (let i = 0; i < 12; i++) {
        const angle = (i / 12) * Math.PI * 2
        const far = 20 + age * 90
        dot(
          ctx,
          burst.x + Math.cos(angle) * far,
          burst.y + Math.sin(angle) * far,
          9 * (1 - age),
        )
      }
      ctx.globalAlpha = 1
    }
    ctx.restore()
  }

  #lawn(ctx: Ctx) {
    ctx.fillStyle = '#58b95b'
    ctx.fillRect(0, 0, GARDEN, GARDEN)
    ctx.fillStyle = '#63c465'
    for (let i = 0; i < GARDEN; i += 220) ctx.fillRect(i, 0, 110, GARDEN)
    for (const flower of FLOWERS) {
      ctx.fillStyle = flower.color
      for (let i = 0; i < 5; i++)
        dot(
          ctx,
          flower.x + Math.cos(i * 1.257) * 5,
          flower.y + Math.sin(i * 1.257) * 5,
          3.6,
        )
      ctx.fillStyle = '#f0a020'
      dot(ctx, flower.x, flower.y, 2.8)
    }
    // The hedge around it.
    ctx.fillStyle = '#17572f'
    for (let i = 0; i <= GARDEN; i += 44)
      for (const [hx, hy] of [
        [i, -14],
        [i, GARDEN + 14],
        [-14, i],
        [GARDEN + 14, i],
      ] as const)
        dot(ctx, hx, hy, 32)
  }
}

function body(ctx: Ctx, snake: Snake, mine: boolean) {
  const keys = Object.keys(snake.trail)
  const points = Object.values(snake.trail)
  if (points.length < 2) return
  const [nx, ny] = points.at(-1)!
  // The tail follows as smoothly as the head goes on.
  const part = Math.min(1, Math.hypot(snake.x - nx, snake.y - ny) / GAP)
  const [ax, ay] = points[0]!
  const [bx, by] = points[1]!
  const path = new Path2D()
  path.moveTo(ax + (bx - ax) * part, ay + (by - ay) * part)
  for (const [px, py] of points.slice(1)) path.lineTo(px, py)
  path.lineTo(snake.x, snake.y)

  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.save()
  ctx.translate(3, 8)
  ctx.strokeStyle = '#0a3d1c40'
  ctx.lineWidth = WIDTH
  ctx.stroke(path)
  ctx.restore()
  if (mine) {
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = WIDTH + 7
    ctx.stroke(path)
  }
  ctx.strokeStyle = colorOf(snake.color)
  ctx.lineWidth = WIDTH
  ctx.stroke(path)
  // Rings that lie still while the snake crawls.
  ctx.lineCap = 'butt'
  ctx.strokeStyle = '#ffffff73'
  ctx.lineWidth = WIDTH - 9
  ctx.setLineDash([10, 34])
  ctx.lineDashOffset = ((Number(keys[0]) + part) * GAP) % 44
  ctx.stroke(path)
  ctx.setLineDash([])
}

function head(ctx: Ctx, snake: Snake, mine: boolean) {
  ctx.save()
  ctx.translate(snake.x, snake.y)
  ctx.font = '700 17px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillStyle = mine ? '#fff' : '#0b3d1d'
  const label = mine ? shown(snake.length) : nameOf(snake)
  ctx.fillText(String(label), 0, -30)
  ctx.rotate(snake.dir)
  ctx.strokeStyle = '#d3122a'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(14, 0)
  ctx.lineTo(27, 0)
  ctx.moveTo(33, -5)
  ctx.lineTo(27, 0)
  ctx.lineTo(33, 5)
  ctx.stroke()
  ctx.fillStyle = mine ? '#fff' : colorOf(snake.color)
  if (mine) dot(ctx, 1, 0, WIDTH * 0.62 + 3.5)
  ctx.fillStyle = colorOf(snake.color)
  dot(ctx, 1, 0, WIDTH * 0.62)
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#fff'
    dot(ctx, 6, side * 7.5, 6)
    ctx.fillStyle = '#0b1b40'
    dot(ctx, 8.5, side * 7.5, 3)
  }
  ctx.restore()
}
