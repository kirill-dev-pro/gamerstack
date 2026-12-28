// Canvases that are drawn only while somebody can see them.
import type { Ctx } from './draw.ts'

export type Stage = {
  canvas: HTMLCanvasElement
  ctx: Ctx
  width: number
  height: number
  visible: boolean
}

type Drawn = Stage & {
  draw: (stage: Stage, now: number) => void
  seen?: (visible: boolean) => void
}

const stages: Drawn[] = []
const find = (canvas: Element) => stages.find((s) => s.canvas === canvas)!

const sizes = new ResizeObserver((entries) => {
  for (const { target } of entries) fit(find(target))
})
const sight = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      const stage = find(target)
      if (stage.visible === isIntersecting) continue
      stage.visible = isIntersecting
      stage.seen?.(isIntersecting)
    }
    draw(true)
  },
  { rootMargin: '80px' },
)

function fit(stage: Drawn) {
  const ratio = Math.min(2, devicePixelRatio || 1)
  stage.width = stage.canvas.clientWidth
  stage.height = stage.canvas.clientHeight
  stage.canvas.width = Math.round(stage.width * ratio)
  stage.canvas.height = Math.round(stage.height * ratio)
  stage.ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  if (stage.visible) paint(stage)
}

function paint(stage: Drawn) {
  stage.ctx.clearRect(0, 0, stage.width, stage.height)
  stage.ctx.globalAlpha = 1
  stage.draw(stage, performance.now())
}

export function stage(
  selector: string,
  draw: Drawn['draw'],
  seen?: Drawn['seen'],
): void {
  const canvas = document.querySelector<HTMLCanvasElement>(selector)!
  stages.push({
    canvas,
    ctx: canvas.getContext('2d')!,
    width: 0,
    height: 0,
    visible: false,
    draw,
    ...(seen ? { seen } : {}),
  })
  sizes.observe(canvas)
  sight.observe(canvas)
}

let playing = false
/** Runs with every frame. */
let always = () => {}
export const everyFrame = (fn: () => void) => void (always = fn)

/** Paints what is in sight; `once` also when the page is paused. */
export function draw(once = false): void {
  if (playing || once)
    for (const one of stages) if (one.visible && one.width) paint(one)
}

export function play(on: boolean): void {
  if (on === playing) return
  playing = on
  const next = () => {
    if (!playing) return
    draw()
    always()
    requestAnimationFrame(next)
  }
  if (on) requestAnimationFrame(next)
}
