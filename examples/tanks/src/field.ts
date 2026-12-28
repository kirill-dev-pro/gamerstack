// The battlefield and its numbers, shared by the server and the page.
//
// Everything is measured in pixels of an old screen: a tank is 16 by 16, and
// walls are made of tiles of 8.
export const TILE = 8
export const CELL = 16
export const COLS = 21
export const ROWS = 13
export const FIELD = { width: COLS * CELL, height: ROWS * CELL }
const TILES = COLS * 2

/** Up, right, down, left. */
export type Dir = 0 | 1 | 2 | 3
export const STEP: Record<Dir, { x: number; y: number }> = {
  0: { x: 0, y: -1 },
  1: { x: 1, y: 0 },
  2: { x: 0, y: 1 },
  3: { x: -1, y: 0 },
}

export type Tile = 'brick' | 'steel' | 'water' | 'bush'
const KINDS: Record<string, Tile> = {
  '#': 'brick',
  '@': 'steel',
  '~': 'water',
  '%': 'bush',
}

// The left half with the middle column; the right half is its reflection.
const HALVES = [
  `...........
.#.#.#.#.#.
.#.#.#.#.#.
.#.#.#.#.#@
.#.#.#...#.
.....#.#...
@##.......#
......#.#..
.#.#.#.###.
.#.#.#.#.#.
.#.#.#.#.#.
.#.#.......
...........`,
  `...........
..##..%%...
.@##..%%.##
......%%.#.
~~~.~~~~.@.
......##...
%%##......#
%%##..@@..#
%%....##...
~~.~~~~..#.
.....##..#.
.##........
...........`,
  `...........
.##.@..##..
.##.@..##.@
....@.....#
%%%...###..
%%%...#....
@.##..#.%%%
..##....%%%
#....##....
#.~~.##.##.
..~~....##.
.#....#....
...........`,
  `...........
.####.####.
.#..#.#..#.
.#..#.#..#.
......#....
@@..##..~~~
....#...~~~
.##...#....
.#%%%.#.@@.
.#%%%......
.####.#.##.
......#....
...........`,
]

const cell = (col: number, row: number) => ({
  x: (col + 0.5) * CELL,
  y: (row + 0.5) * CELL,
})
/** What people protect. */
export const DISK = cell(10, 12)
/** One for each of the eight colours. */
export const PEOPLE_START = [8, 12, 6, 14, 4, 16, 2, 18].map((c) => cell(c, 12))
export const COMPUTER_START = [0, 20, 10, 5, 15].map((c) => cell(c, 0))

function build(half: string): (Tile | null)[] {
  const tiles = half.split('\n').flatMap((left) => {
    const row = left + left.slice(0, -1).split('').reverse().join('')
    const line = [...row].flatMap((c) => [KINDS[c] ?? null, KINDS[c] ?? null])
    return [...line, ...line]
  })
  // A low wall around the disk.
  const x = DISK.x / TILE - 2
  const y = DISK.y / TILE - 2
  for (let i = 0; i < 4; i++) tiles[y * TILES + x + i] = 'brick'
  for (const i of [1, 2])
    tiles[(y + i) * TILES + x] = tiles[(y + i) * TILES + x + 3] = 'brick'
  return tiles
}
const MAPS = HALVES.map(build)
export const STAGES = MAPS.length

/** The walls of a stage; after the last map comes the first one again. */
export const mapOf = (stage: number) => MAPS[(stage - 1) % STAGES]!

/** Shot away bricks by the number of their tile. */
export type Gone = Record<string, 1>

export const tileId = (tx: number, ty: number) => ty * TILES + tx
export const tilePlace = (id: number) => ({
  x: (id % TILES) * TILE,
  y: Math.floor(id / TILES) * TILE,
})

export function tileAt(
  stage: number,
  gone: Gone,
  x: number,
  y: number,
): { id: number; tile: Tile | 'edge' | null } {
  if (x < 0 || y < 0 || x >= FIELD.width || y >= FIELD.height)
    return { id: -1, tile: 'edge' }
  const id = tileId(Math.floor(x / TILE), Math.floor(y / TILE))
  return { id, tile: gone[id] ? null : mapOf(stage)[id]! }
}

/** Whether a tank fits here, other tanks aside. */
export function fits(
  stage: number,
  gone: Gone,
  x: number,
  y: number,
  /** For looking ahead: bricks are no obstacle to who can shoot. */
  throughBricks = false,
): boolean {
  if (Math.abs(x - DISK.x) < CELL && Math.abs(y - DISK.y) < CELL) return false
  for (let dy = -7.9; dy < 8; dy += 7.9)
    for (let dx = -7.9; dx < 8; dx += 7.9) {
      const { tile } = tileAt(stage, gone, x + dx, y + dy)
      if (tile === null || tile === 'bush') continue
      if (tile === 'brick' && throughBricks) continue
      return false
    }
  return true
}
