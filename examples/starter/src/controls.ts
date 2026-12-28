// Where the player wants to go: the keyboard, or a finger dragged anywhere.

const keys = new Set<string>()
let drag: { id: number; x: number; y: number; dx: number; dy: number } | null =
  null
/** Pixels of dragging for full speed. */
const REACH = 50

const pressed = (...codes: string[]) => (codes.some((c) => keys.has(c)) ? 1 : 0)

export function listenTo(element: HTMLElement): void {
  window.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement) return
    if (event.code.startsWith('Arrow')) event.preventDefault()
    keys.add(event.code)
  })
  window.addEventListener('keyup', (event) => keys.delete(event.code))
  // Keys released while the page is in the background are never reported.
  window.addEventListener('blur', () => {
    keys.clear()
    drag = null
  })
  element.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') return
    element.setPointerCapture(event.pointerId)
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      dx: 0,
      dy: 0,
    }
  })
  element.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    const length = Math.max(REACH, Math.hypot(dx, dy))
    drag.dx = dx / length
    drag.dy = dy / length
  })
  for (const end of ['pointerup', 'pointercancel'] as const)
    element.addEventListener(end, (event) => {
      if (drag?.id === event.pointerId) drag = null
    })
}

export function direction(): { dx: number; dy: number } {
  if (drag) return { dx: drag.dx, dy: drag.dy }
  return {
    dx: pressed('ArrowRight', 'KeyD') - pressed('ArrowLeft', 'KeyA'),
    dy: pressed('ArrowDown', 'KeyS') - pressed('ArrowUp', 'KeyW'),
  }
}
