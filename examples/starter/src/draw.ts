import type { RoomState } from 'gamerstack'

import type { field } from './game'

import { COIN, FIELD, RUNNER } from './world'

type State = RoomState<typeof field>
const COLORS = [
  '#ff6b5e',
  '#4cc3ff',
  '#8ddb5a',
  '#c792ff',
  '#ff9ed2',
  '#ffa23e',
  '#3fe0c0',
  '#f4f1de',
  '#8fa8ff',
  '#d8e34a',
  '#ff7ab0',
  '#a9b4c2',
]
export const colorOf = (index: number) => COLORS[index % COLORS.length]!

/** Which way everybody looks, from how they moved since the last frame. */
const looks = new Map<string, { x: number; y: number; angle: number }>()
const sparks: { x: number; y: number; at: number }[] = []
export const sparkAt = (x: number, y: number) =>
  void sparks.push({ x, y, at: performance.now() })

export function draw(
  canvas: HTMLCanvasElement,
  state: State | null,
  me: string,
): void {
  const context = canvas.getContext('2d')!
  const { clientWidth, clientHeight } = canvas
  const width = Math.round(clientWidth * devicePixelRatio)
  const height = Math.round(clientHeight * devicePixelRatio)
  // Setting the size clears the canvas and is slow: only when it changed.
  if (canvas.width !== width || canvas.height !== height)
    Object.assign(canvas, { width, height })
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, width, height)
  // The whole field fits on every screen, and nothing depends on its size.
  const scale = Math.min(width, height) / FIELD
  context.setTransform(
    scale,
    0,
    0,
    scale,
    (width - FIELD * scale) / 2,
    (height - FIELD * scale) / 2,
  )

  context.fillStyle = '#20304a'
  context.beginPath()
  context.roundRect(0, 0, FIELD, FIELD, 24)
  context.fill()
  context.fillStyle = '#263957'
  for (let y = 0; y < 10; y++)
    for (let x = y % 2; x < 10; x += 2)
      context.fillRect(x * 100 + 4, y * 100 + 4, 92, 92)
  if (!state) return

  const now = performance.now()
  for (const { x, y } of Object.values(state.coins)) {
    circle(context, x, y, COIN.radius, '#e0a100')
    circle(context, x, y - 2, COIN.radius - 2, '#ffd23f')
    // Turns, so it catches the eye.
    const turn = Math.abs(Math.sin(now / 400 + x))
    context.fillStyle = '#e0a100'
    context.fillRect(x - 3 * turn, y - 8, 6 * turn, 12)
  }

  while (sparks[0] && now - sparks[0].at > 350) sparks.shift()
  context.strokeStyle = '#ffd23f'
  context.lineWidth = 5
  for (const spark of sparks) {
    const age = Math.max(0, (now - spark.at) / 350)
    context.globalAlpha = 1 - age
    context.beginPath()
    context.arc(spark.x, spark.y, 14 + age * 40, 0, Math.PI * 2)
    context.stroke()
  }
  context.globalAlpha = 1

  for (const id of looks.keys()) if (!state.runners[id]) looks.delete(id)
  for (const [id, runner] of Object.entries(state.runners)) {
    const { x, y } = runner
    const look = looks.get(id) ?? { x, y, angle: Math.PI / 2 }
    if (Math.hypot(x - look.x, y - look.y) > 0.5)
      look.angle = Math.atan2(y - look.y, x - look.x)
    looks.set(id, Object.assign(look, { x, y }))

    if (id === me) circle(context, x, y, RUNNER.radius + 6, '#ffffff')
    circle(context, x, y, RUNNER.radius, colorOf(runner.color))
    for (const side of [-0.5, 0.5]) {
      const eyeX = x + Math.cos(look.angle + side) * 15
      const eyeY = y + Math.sin(look.angle + side) * 15
      circle(context, eyeX, eyeY, 7, '#ffffff')
      circle(
        context,
        eyeX + Math.cos(look.angle) * 3,
        eyeY + Math.sin(look.angle) * 3,
        3.5,
        '#101826',
      )
    }
    context.fillStyle = '#ffffff'
    context.font = '600 22px system-ui, sans-serif'
    context.textAlign = 'center'
    // Inside the field, also for somebody who runs along its edge.
    const half = context.measureText(runner.name).width / 2 + 6
    context.fillText(
      runner.name,
      Math.min(FIELD - half, Math.max(half, x)),
      y < 80 ? y + RUNNER.radius + 30 : y - RUNNER.radius - 14,
    )
  }
}

function circle(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
) {
  context.fillStyle = color
  context.beginPath()
  context.arc(x, y, radius, 0, Math.PI * 2)
  context.fill()
}
