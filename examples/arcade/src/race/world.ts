// The kitchen table, shared by the server and the picture.
export const TABLE = { width: 1800, height: 1120 }
export const HALF = 82
export const LAPS = 4
export const CAR = 22

type Point = { x: number; y: number }

/** Corners of the track, driven in this order. */
const CORNERS: [number, number][] = [
  [620, 170],
  [900, 190],
  [1090, 340],
  [1290, 330],
  [1440, 180],
  [1630, 270],
  [1650, 520],
  [1470, 680],
  [1230, 640],
  [1010, 700],
  [960, 890],
  [720, 970],
  [480, 900],
  [430, 700],
  [230, 600],
  [160, 380],
  [330, 200],
]

/** Every 40 units or so along the middle, through the corners. */
export const TRACK: Point[] = CORNERS.flatMap(([bx, by], i) => {
  const at = (step: number) =>
    CORNERS[(i + step + CORNERS.length) % CORNERS.length]!
  const [ax, ay] = at(-1)
  const [cx, cy] = at(1)
  const [dx, dy] = at(2)
  const steps = Math.round(Math.hypot(cx - bx, cy - by) / 40)
  const curve = (a: number, b: number, c: number, d: number, t: number) =>
    b +
    (t *
      (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))) /
      2
  return Array.from({ length: steps }, (_, s) => ({
    x: curve(ax, bx, cx, dx, s / steps),
    y: curve(ay, by, cy, dy, s / steps),
  }))
})

/** Things on the table that stop a car. */
export const THINGS = [
  { kind: 'plate', x: 690, y: 470, r: 150 },
  { kind: 'mug', x: 1250, y: 490, r: 62 },
  { kind: 'orange', x: 1340, y: 880, r: 74 },
  { kind: 'orange', x: 1500, y: 960, r: 56 },
  { kind: 'jam', x: 200, y: 900, r: 84 },
  { kind: 'sugar', x: 1130, y: 120, r: 34 },
  { kind: 'sugar', x: 690, y: 780, r: 34 },
] as const

/** Spilled milk across the track: no grip. */
export const MILK = { x: 1590, y: 610, rx: 150, ry: 86 }

export const nextPoint = (gate: number, ahead: number) =>
  TRACK[(gate + ahead + TRACK.length) % TRACK.length]!

/** Which way the track goes here. */
export function heading(gate: number): number {
  const a = nextPoint(gate, 0)
  const b = nextPoint(gate, 1)
  return Math.atan2(b.y - a.y, b.x - a.x)
}
