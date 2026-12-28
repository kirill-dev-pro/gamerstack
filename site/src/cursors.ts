// The pointers of the other people. A position is a part of the page and a
// fraction of it, so it means the same on a small screen and on a large one.
import type { Cursor, State } from './game.ts'

import { SCARVES } from './draw.ts'

const parts = [...document.querySelectorAll<HTMLElement>('[data-part]')]
const layer = document.querySelector<HTMLElement>('#cursors')!
const shown = new Map<string, HTMLElement>()

let pointer: { x: number; y: number } | null = null

document.addEventListener(
  'pointermove',
  (event) => {
    if (event.pointerType === 'mouse')
      pointer = { x: event.clientX, y: event.clientY }
  },
  { passive: true },
)
document.documentElement.addEventListener('pointerleave', () => {
  pointer = null
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pointer = null
})

const round = (n: number) => Math.round(n * 1e4) / 1e4

export function ownCursor(): Cursor | null {
  if (!pointer) return null
  const { x, y } = pointer
  // A smaller part lies in a larger one and comes after it.
  for (let on = parts.length - 1; on >= 0; on--) {
    const box = parts[on]!.getBoundingClientRect()
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) continue
    return {
      on,
      x: round((x - box.left) / box.width),
      y: round((y - box.top) / box.height),
    }
  }
  return null
}

export function drawCursors(state: State | null, me: string): void {
  const seen = new Set<string>()
  for (const [id, { cursor, color }] of Object.entries(state?.people ?? {})) {
    const part = cursor && parts[cursor.on]
    if (id === me || !part) continue
    seen.add(id)
    let element = shown.get(id)
    if (!element) {
      element = document
        .querySelector<HTMLTemplateElement>('#cursor')!
        .content.firstElementChild!.cloneNode(true) as HTMLElement
      element.style.color = SCARVES[color]!
      layer.append(element)
      shown.set(id, element)
    }
    const box = part.getBoundingClientRect()
    const x = box.left + cursor.x * box.width
    const y = box.top + scrollY + cursor.y * box.height
    element.style.transform = `translate(${x}px, ${y}px)`
  }
  for (const [id, element] of shown)
    if (!seen.has(id)) {
      element.remove()
      shown.delete(id)
    }
}
