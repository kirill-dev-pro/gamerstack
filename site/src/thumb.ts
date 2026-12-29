export type Direction = { x: number; y: number }

/** One of eight directions, or none in the very middle. */
export function thumbOn(x: number, y: number, width: number): Direction | null {
  if (Math.hypot(x, y) < width * 0.09) return null
  const eighth = Math.PI / 4
  const angle = Math.round(Math.atan2(y, x) / eighth) * eighth
  return { x: Math.cos(angle), y: Math.sin(angle) }
}
