// The controller under the ice. It is pressed by a thumb or a mouse, and it
// also shows what the penguin does while the keys, the mouse on the ice or the
// computer play, so that one look at it explains the game.
import type { Ctx } from './draw.ts'
import type { Penguin } from './game.ts'
import type { Direction } from './thumb.ts'

import { COLOR, ellipse, marker, penguin, scarfOf } from './draw.ts'
import { DASH_EVERY } from './game.ts'
import { stage } from './stage.ts'
import { thumbOn } from './thumb.ts'

export class Gamepad {
  /** Where the thumb pushes the cross. */
  thumb: Direction | null = null
  /** The red button is held down. */
  held = false
  readonly #cross = document.querySelector<HTMLElement>('#gamepad-cross')!
  #me: Penguin | undefined
  #crown = false

  constructor(pressed: (what: 'move' | 'charge') => void) {
    const move = document.querySelector<HTMLElement>('#gamepad-move')!
    const charge = document.querySelector<HTMLElement>('#gamepad-charge')!

    const steer = (event: PointerEvent) => {
      const box = this.#cross.getBoundingClientRect()
      const x = event.clientX - box.left - box.width / 2
      const y = event.clientY - box.top - box.height / 2
      this.thumb = thumbOn(x, y, box.width) ?? this.thumb
      pressed('move')
    }
    hold(move, steer, () => (this.thumb = null))
    move.addEventListener('pointermove', (event) => {
      if (move.hasPointerCapture(event.pointerId)) steer(event)
    })
    hold(
      charge,
      () => {
        this.held = true
        pressed('charge')
      },
      () => (this.held = false),
    )
    // Pressed from the keyboard, where there is no pointer.
    charge.addEventListener('click', (event) => {
      if (event.detail === 0) pressed('charge')
    })
    window.addEventListener('blur', () => {
      this.thumb = null
      this.held = false
    })

    stage('#gamepad-you', ({ ctx, width, height }, now) =>
      this.#drawYou(ctx, width, height, now / 1000),
    )
    stage('#gamepad-button', ({ ctx, width, height }) =>
      this.#drawButton(ctx, width, height),
    )
  }

  /** `move` is what the person does now; without it the penguin shows it. */
  show(
    me: Penguin | undefined,
    crown: boolean,
    move: { dx: number; dy: number } | null,
  ): void {
    this.#me = me
    this.#crown = crown
    const asleep = !me || me.wet > 0
    const x = this.thumb?.x ?? move?.dx ?? (asleep ? 0 : me.dx)
    const y = this.thumb?.y ?? move?.dy ?? (asleep ? 0 : me.dy)
    const on = [
      y < -0.38 ? 'up' : y > 0.38 ? 'down' : '',
      x < -0.38 ? 'left' : x > 0.38 ? 'right' : '',
    ]
      .join(' ')
      .trim()
    if (this.#cross.dataset.on !== on) this.#cross.dataset.on = on
  }

  #drawYou(ctx: Ctx, width: number, height: number, t: number) {
    const me = this.#me
    if (!me) return
    const scale = Math.min(width / 84, height / 190)
    const foot = height - 14 * scale
    const walks = me.wet === 0 && Math.hypot(me.vx, me.vy) > 25
    penguin(ctx, width / 2, foot, scale, {
      look: Math.PI / 2,
      scarf: scarfOf(me),
      walk: walks ? t * 2.1 : null,
      cheer: me.wet > 0 ? 0.5 + Math.sin(t * 9) * 0.3 : 0,
      crown: this.#crown,
    })
    const top = foot - (this.#crown ? 26 : 4) * scale
    marker(ctx, width / 2, top, scale * 1.15, t)
  }

  #drawButton(ctx: Ctx, width: number, height: number) {
    const me = this.#me
    const ready = !me || me.wet > 0 ? 0 : 1 - Math.min(1, me.dash / DASH_EVERY)
    const down = this.held || (me !== undefined && me.dash > DASH_EVERY - 0.22)
    const x = width / 2
    const y = height / 2
    const ring = Math.min(width, height) / 2 - 5
    const size = ring - 7

    // Runs full while the next charge gets ready.
    ctx.lineWidth = 6
    ctx.strokeStyle = '#b3aea2'
    ellipse(ctx, x, y, ring, ring)
    ctx.stroke()
    ctx.strokeStyle = COLOR.ink
    ctx.beginPath()
    ctx.arc(x, y, ring, -Math.PI / 2, -Math.PI / 2 + ready * Math.PI * 2)
    ctx.stroke()

    ctx.fillStyle = '#8c1218'
    ellipse(ctx, x, y, size, size)
    ctx.fill()
    const sunk = down ? 0 : 5
    ctx.fillStyle = ready < 1 || down ? '#c9222a' : '#ee2f38'
    ellipse(ctx, x, y - sunk, size - 1, size - 1)
    ctx.fill()

    // A penguin that rushes forward on its belly.
    const unit = size / 100
    ctx.strokeStyle = '#fff'
    ctx.lineCap = 'round'
    ctx.lineWidth = 9 * unit
    for (const [row, from, to] of [
      [-32, -50, -22],
      [-6, -74, -36],
      [20, -60, -40],
    ] as const) {
      ctx.beginPath()
      ctx.moveTo(x + from * unit, y - sunk + row * unit)
      ctx.lineTo(x + to * unit, y - sunk + row * unit)
      ctx.stroke()
    }
    penguin(ctx, x - 24 * unit, y - sunk + 34 * unit, unit * 0.92, {
      look: 0,
      slide: 1,
      scarf: me ? scarfOf(me) : null,
    })
  }
}

function hold(
  element: HTMLElement,
  down: (event: PointerEvent) => void,
  up: () => void,
) {
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    element.setPointerCapture(event.pointerId)
    down(event)
  })
  for (const end of ['pointerup', 'pointercancel'] as const)
    element.addEventListener(end, up)
  element.addEventListener('contextmenu', (event) => event.preventDefault())
}
