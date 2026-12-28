// Arrow keys or WASD and the space bar, or a thumb on the cross.
import type { Dir } from './field'

const KEYS: Record<string, Dir> = {
  ArrowUp: 0,
  KeyW: 0,
  ArrowRight: 1,
  KeyD: 1,
  ArrowDown: 2,
  KeyS: 2,
  ArrowLeft: 3,
  KeyA: 3,
}
const FIRE = new Set(['Space', 'Enter', 'KeyZ', 'KeyX'])

export class Controls {
  /** Only then keys belong to the game and not to the page. */
  active = false
  #held: string[] = []
  #firing = new Set<string>()
  #thumb: Dir | null = null

  constructor(cross: HTMLElement, fire: HTMLElement) {
    window.addEventListener('keydown', (event) => {
      if (!this.active || event.target instanceof HTMLInputElement) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (!(event.code in KEYS) && !FIRE.has(event.code)) return
      event.preventDefault()
      if (FIRE.has(event.code)) this.#firing.add(event.code)
      else if (!event.repeat) this.#held.push(event.code)
    })
    window.addEventListener('keyup', ({ code }) => {
      this.#held = this.#held.filter((key) => key !== code)
      this.#firing.delete(code)
    })
    // Keys released while the page is in the background are never reported.
    window.addEventListener('blur', () => this.release())

    const steer = (event: PointerEvent) => {
      const box = cross.getBoundingClientRect()
      const x = event.clientX - box.left - box.width / 2
      const y = event.clientY - box.top - box.height / 2
      if (Math.hypot(x, y) < box.width * 0.08) return
      if (Math.abs(x) > Math.abs(y)) this.#thumb = x > 0 ? 1 : 3
      else this.#thumb = y > 0 ? 2 : 0
      cross.dataset.dir = String(this.#thumb)
    }
    const hold = (
      element: HTMLElement,
      down: (event: PointerEvent) => void,
      up: () => void,
    ) => {
      element.addEventListener('pointerdown', (event) => {
        event.preventDefault()
        element.setPointerCapture(event.pointerId)
        down(event)
      })
      for (const end of ['pointerup', 'pointercancel'] as const)
        element.addEventListener(end, up)
      element.addEventListener('contextmenu', (event) => event.preventDefault())
    }
    hold(cross, steer, () => {
      this.#thumb = null
      delete cross.dataset.dir
    })
    cross.addEventListener('pointermove', (event) => {
      if (cross.hasPointerCapture(event.pointerId)) steer(event)
    })
    hold(
      fire,
      () => this.#firing.add('thumb'),
      () => this.#firing.delete('thumb'),
    )
  }

  release(): void {
    this.#held = []
    this.#firing.clear()
    this.#thumb = null
  }

  /** The key pressed last wins, as fingers expect. */
  order(): { dir: Dir | null; fire: boolean } {
    const last = this.#held.at(-1)
    return {
      dir: this.#thumb ?? (last === undefined ? null : KEYS[last]!),
      fire: this.#firing.size > 0,
    }
  }
}
