// The article about making a multiplayer game. The game in it is the code it
// prints, src/guide/game.ts, with its room running in this page.
import '@fontsource-variable/gabarito'
import type { ServerFrame } from '../../packages/gamerstack/src/protocol.ts'

import { Interpolator } from '../../packages/gamerstack/src/interpolation.ts'
import { RoomInstance } from '../../packages/gamerstack/src/room-instance.ts'
import { Scheduler } from '../../packages/gamerstack/src/scheduler.ts'
import { game } from './guide/game.ts'
import './play.css'

const { tag } = game.rooms
type State = ReturnType<typeof tag.state>
const YOU = 'you'
const OTHERS = ['ada', 'linus', 'grace']

const canvas = document.querySelector<HTMLCanvasElement>('#tag')!
const ctx = canvas.getContext('2d')!
const smooth = new Interpolator<State>(tag.interpolate)
const room = new RoomInstance({
  id: 'article',
  type: 'tag',
  definition: tag,
  seed: 11,
  elapsed: () => performance.now(),
  sink: {
    send(player, json) {
      if (player !== YOU) return true
      const frame = JSON.parse(json) as ServerFrame
      for (const message of Array.isArray(frame) ? frame : [frame])
        if (message.t === 'f' || message.t === 'd')
          // The room is in this page: no need to put the changes together.
          smooth.push(structuredClone(state()), message.g, performance.now())
      return true
    },
    ended() {},
    error: (error) => console.error(error),
  },
})
const state = () => room.state as State
for (const id of [...OTHERS, YOU])
  room.join(
    { id, name: id },
    { load: (data) => data.initial(), save() {}, score() {} },
  )

let target: { x: number; y: number } | null = null
const toField = (event: PointerEvent) => {
  const box = canvas.getBoundingClientRect()
  return {
    x: ((event.clientX - box.left) / box.width) * 600,
    y: ((event.clientY - box.top) / box.height) * 400,
  }
}
for (const name of ['pointermove', 'pointerdown'] as const)
  canvas.addEventListener(name, (event) => (target = toField(event)))
canvas.addEventListener('pointerleave', () => (target = null))

/** Runs after the nearest one, or away from who is it and from the walls. */
function decide(id: string): { dx: number; dy: number } {
  const { runners } = state()
  const me = runners[id]!
  if (id === YOU && target) {
    const [dx, dy] = [target.x - me.x, target.y - me.y]
    const far = Math.max(40, Math.hypot(dx, dy))
    return { dx: dx / far, dy: dy / far }
  }
  const others = Object.values(runners).filter((runner) => runner !== me)
  const far = (runner: typeof me) =>
    Math.hypot(runner.x - me.x, runner.y - me.y) || 1
  if (me.it) {
    const prey = others.toSorted((a, b) => far(a) - far(b))[0]!
    return {
      dx: ((prey.x - me.x) / far(prey)) * 0.9,
      dy: ((prey.y - me.y) / far(prey)) * 0.9,
    }
  }
  const hunter = others.find((runner) => runner.it)
  let dx = (300 - me.x) / 260
  let dy = (200 - me.y) / 170
  if (hunter && far(hunter) < 210) {
    dx += ((me.x - hunter.x) / far(hunter)) * 1.7
    dy += ((me.y - hunter.y) / far(hunter)) * 1.7
  }
  const length = Math.max(1, Math.hypot(dx, dy))
  return { dx: dx / length, dy: dy / length }
}

let ticks = 0
const step = () => {
  if (ticks++ % 3 === 0)
    for (const id of [...OTHERS, YOU]) room.input(id, decide(id))
  room.step()
}
for (let i = 0; i < 60; i++) step()

function draw() {
  const { runners } = smooth.sample(performance.now()) ?? state()
  ctx.clearRect(0, 0, 600, 400)
  for (const [id, runner] of Object.entries(runners)) {
    ctx.fillStyle = runner.it ? 'crimson' : 'royalblue'
    ctx.beginPath()
    ctx.arc(runner.x, runner.y, id === YOU ? 18 : 14, 0, 7)
    ctx.fill()
    if (id !== YOU) continue
    ctx.lineWidth = 4
    ctx.strokeStyle = '#0b1b40'
    ctx.stroke()
  }
}

const clock = new Scheduler()
const calm = matchMedia('(prefers-reduced-motion: reduce)')
let stop: (() => void) | null = null
let seen = false
function apply() {
  // Who asked for less motion starts it by touching the picture.
  const on = seen && !document.hidden && (!calm.matches || target !== null)
  if (on === (stop !== null)) return
  stop?.()
  smooth.reset()
  stop = on ? clock.add(30, step) : null
}
new IntersectionObserver((entries) => {
  seen = entries.at(-1)!.isIntersecting
  apply()
}).observe(canvas)
document.addEventListener('visibilitychange', apply)
canvas.addEventListener('pointerdown', apply)
draw()
requestAnimationFrame(function frame() {
  if (stop) draw()
  requestAnimationFrame(frame)
})

const copy = document.querySelector<HTMLButtonElement>('#copy')!
const prompt = document.querySelector<HTMLElement>('#prompt')!
copy.addEventListener('click', async () => {
  const text = [...prompt.querySelectorAll('p')]
    .map((p) => p.textContent!.replace(/\s+/g, ' ').trim())
    .join('\n\n')
  try {
    await navigator.clipboard.writeText(text)
    copy.textContent = 'Copied'
  } catch {
    getSelection()?.selectAllChildren(prompt)
    copy.textContent = 'Selected. Press copy on your keyboard'
  }
  setTimeout(() => (copy.textContent = 'Copy the prompt'), 3_000)
})
