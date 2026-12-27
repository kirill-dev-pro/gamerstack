// The map and its numbers, shared by the server and the page that draws it.
export const ARENA = { width: 1600, height: 1000 }
export const TANK = { radius: 22, speed: 190, hp: 3, respawn: 3 }
export const SHOT = { radius: 5, speed: 560, seconds: 1.6 }
export const RELOAD = 0.45

type Wall = { x: number; y: number; width: number; height: number }

export const WALLS: Wall[] = [
  { x: 300, y: 200, width: 40, height: 260 },
  { x: 1260, y: 540, width: 40, height: 260 },
  { x: 300, y: 760, width: 260, height: 40 },
  { x: 1040, y: 200, width: 260, height: 40 },
  { x: 700, y: 440, width: 200, height: 120 },
]

export function hitsWall(x: number, y: number, radius: number): boolean {
  return WALLS.some((wall) => {
    const nearestX = Math.min(wall.x + wall.width, Math.max(wall.x, x))
    const nearestY = Math.min(wall.y + wall.height, Math.max(wall.y, y))
    return Math.hypot(x - nearestX, y - nearestY) < radius
  })
}
