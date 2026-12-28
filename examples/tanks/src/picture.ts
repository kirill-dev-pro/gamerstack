// Draws the battle on a small canvas; the page stretches it to big pixels.
import type { State, Tank } from './game'

import { DISK, FIELD, mapOf, TILE, tilePlace } from './field'
import { INK, makeSprites } from './sprites'

export const FONT = '8px "Press Start 2P"'
const EDGE = 8
/** The whole field, with the numbers beside it. */
const WIDE = { width: EDGE + FIELD.width + 56, height: EDGE * 2 + FIELD.height }
/** For a phone: a window that follows the player, numbers below. */
const TALL = { width: EDGE * 2 + 208, height: EDGE + 208 + 24 }
/** The first screen of a phone. */
const TALL_TITLE = { width: 256, height: 440 }

type Burst = { x: number; y: number; at: number; size: number; ms: number }
type Point = { x: number; y: number }

// Five by five, for the name built of bricks.
const LETTERS: Record<string, string> = {
  T: '#####..#....#....#....#..',
  A: '.###.#...#######...##...#',
  N: '#...###..##.#.##..###...#',
  K: '#..#.#.#..##...#.#..#..#.',
  S: '.#####.....###.....#####.',
}

export class Picture {
  readonly #ctx: CanvasRenderingContext2D
  readonly #sprites = makeSprites()
  #bursts: Burst[] = []
  #tall = false
  /** Where the tracks of a tank are. */
  #tracks = new Map<string, Point & { way: number }>()

  constructor(readonly canvas: HTMLCanvasElement) {
    this.#ctx = canvas.getContext('2d')!
  }

  /** Takes the shape for a wide screen or for a phone. */
  fit(tall: boolean): void {
    this.#tall = tall
  }

  /** Setting a size clears the canvas and is slow: only when it changes. */
  #size(size: { width: number; height: number }): void {
    const { canvas } = this
    if (canvas.width !== size.width || canvas.height !== size.height)
      Object.assign(canvas, size)
  }

  /** What `room.send()` told. */
  event(name: string, data: unknown): void {
    const at = performance.now()
    if (name === 'hit')
      this.#bursts.push({ ...(data as Point), at, size: 7, ms: 160 })
    else if (name === 'boom') {
      const { x, y, big } = data as Point & { big: boolean }
      this.#bursts.push({ x, y, at, size: big ? 20 : 14, ms: 420 })
    } else if (name === 'lost')
      this.#bursts.push({ ...(data as Point), at, size: 34, ms: 900 })
  }

  draw(state: State, me: string | null, now: number): void {
    this.#size(this.#tall ? TALL : WIDE)
    const ctx = this.#ctx
    const { width, height } = this.canvas
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = INK.light
    ctx.fillRect(0, 0, width, height)

    const view = this.#tall ? 208 : FIELD.width
    const own = me === null ? undefined : state.tanks[me]
    const left = this.#tall
      ? Math.round(
          Math.min(
            FIELD.width - view,
            Math.max(0, (own?.x ?? DISK.x) - view / 2),
          ),
        )
      : 0
    ctx.save()
    ctx.beginPath()
    ctx.rect(EDGE, EDGE, view, FIELD.height)
    ctx.clip()
    ctx.translate(EDGE - left, EDGE)
    this.#field(state, me, now)
    ctx.restore()
    if (this.#tall) this.#below(state)
    else this.#beside(state)
    const middle = EDGE + view / 2
    if (state.phase === 'ready') this.#say(`STAGE ${state.stage}`, middle, 88)
    if (state.phase === 'won') this.#say('STAGE CLEAR', middle, 88)
    if (state.phase === 'lost')
      this.#say('GAME OVER', middle, 88, INK.brightRed)
  }

  /** The name of the game, built of bricks. */
  title(now: number): void {
    this.#size(this.#tall ? TALL_TITLE : WIDE)
    const ctx = this.#ctx
    const { width, height } = this.canvas
    const top = this.#tall ? 72 : 24
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = INK.black
    ctx.fillRect(0, 0, width, height)
    const word = 'TANKS'
    const left = Math.round((width - (word.length * 6 - 1) * TILE) / 2)
    for (const [i, letter] of [...word].entries())
      for (const [k, dot] of [...LETTERS[letter]!].entries())
        if (dot === '#')
          ctx.drawImage(
            this.#sprites.brick,
            left + (i * 6 + (k % 5)) * TILE,
            top + Math.floor(k / 5) * TILE,
          )
    // One tank drives by under it, and one that would like to catch it.
    const x = ((now / 1000) * 40) % (width + 120)
    const frame = Math.floor(now / 90) % 2
    ctx.drawImage(
      this.#sprites.people[0]![1]![frame]!,
      Math.round(x) - 16,
      top + 52,
    )
    ctx.drawImage(
      this.#sprites.enemies.plain[1]![frame]!,
      Math.round(x) - 80,
      top + 52,
    )
  }

  #field(state: State, me: string | null, now: number): void {
    const ctx = this.#ctx
    const sprites = this.#sprites
    ctx.fillStyle = INK.black
    ctx.fillRect(0, 0, FIELD.width, FIELD.height)
    const map = mapOf(state.stage)
    const wave = Math.floor(now / 600) % 2
    for (const [id, tile] of map.entries()) {
      if (tile === null || tile === 'bush' || state.gone[id]) continue
      const { x, y } = tilePlace(id)
      ctx.drawImage(
        tile === 'water' ? sprites.water[wave]! : sprites[tile],
        x,
        y,
      )
    }
    ctx.drawImage(
      state.disk ? sprites.disk : sprites.broken,
      DISK.x - 8,
      DISK.y - 8,
    )
    ctx.fillStyle = INK.white
    for (const { x, y, dir } of Object.values(state.shots)) {
      const [w, h] = dir % 2 === 0 ? [2, 4] : [4, 2]
      ctx.fillRect(Math.round(x) - w / 2, Math.round(y) - h / 2, w, h)
    }
    for (const id of this.#tracks.keys())
      if (!state.tanks[id]) this.#tracks.delete(id)
    for (const [id, tank] of Object.entries(state.tanks))
      this.#tank(id, tank, now)
    for (const [id, tile] of map.entries())
      if (tile === 'bush') {
        const { x, y } = tilePlace(id)
        ctx.drawImage(sprites.bush, x, y)
      }
    this.#bursts = this.#bursts.filter(({ at, ms }) => now - at < ms)
    for (const burst of this.#bursts) this.#burst(burst, now)
    // Names stay above the bushes.
    for (const [id, tank] of Object.entries(state.tanks)) {
      if (tank.side !== 'people' || tank.life !== 'here') continue
      const x = Math.round(tank.x)
      const y = Math.round(tank.y)
      // The first word, below the tank when there is no room above.
      const name = tank.name.split(' ')[0]!.slice(0, 8)
      if (id !== me) this.#text(name, x, y < 20 ? y + 11 : y - 18, 'center')
      else if (Math.floor(now / 300) % 2 === 0) {
        ctx.fillStyle = INK.white
        for (let i = 0; i < 3; i++)
          ctx.fillRect(x - 3 + i, y - 14 + i, 6 - i * 2, 1)
      }
    }
  }

  #tank(id: string, tank: Tank, now: number): void {
    const ctx = this.#ctx
    if (tank.life === 'out') return
    const x = Math.round(tank.x)
    const y = Math.round(tank.y)
    if (tank.life === 'coming') {
      // A star that opens and closes.
      const size = 2 + (Math.floor(now / 70) % 4) * 2
      ctx.fillStyle = tank.side === 'people' ? INK.yellow : INK.white
      ctx.fillRect(x - size, y - 1, size * 2, 2)
      ctx.fillRect(x - 1, y - size, 2, size * 2)
      ctx.fillRect(x - size / 2, y - size / 2, size, size)
      return
    }
    const track = this.#tracks.get(id) ?? { x, y, way: 0 }
    track.way += Math.abs(x - track.x) + Math.abs(y - track.y)
    Object.assign(track, { x, y })
    this.#tracks.set(id, track)
    const frame = Math.floor(track.way / 2) % 2
    const { people, enemies } = this.#sprites
    const coat =
      tank.side === 'people' ? people[tank.color]! : enemies[tank.kind]
    ctx.drawImage(coat[tank.dir]![frame]!, x - 8, y - 8)
    if (tank.shield && Math.floor(now / 60) % 2 === 0) {
      ctx.strokeStyle = INK.brightCyan
      ctx.strokeRect(x - 9.5, y - 9.5, 19, 19)
    }
  }

  #burst({ x, y, at, size, ms }: Burst, now: number): void {
    const ctx = this.#ctx
    // Four pictures, not a smooth movement.
    const step = Math.floor(((now - at) / ms) * 4)
    const radius = [0.45, 1, 0.8, 0.5][step]! * size
    const colors = [INK.white, INK.yellow, INK.brightRed, INK.dark]
    for (let i = 0; i < 24; i++) {
      const angle = i * 2.4
      const far = radius * Math.sqrt((i + 0.5) / 24)
      const dot = Math.max(1, Math.round((size / 5) * (1 - (i % 3) / 4)))
      ctx.fillStyle = colors[(step + (i % 2)) % 4]!
      ctx.fillRect(
        Math.round(x + Math.cos(angle) * far - dot / 2),
        Math.round(y + Math.sin(angle) * far - dot / 2),
        dot,
        dot,
      )
    }
  }

  #beside(state: State): void {
    const ctx = this.#ctx
    const x = EDGE * 2 + FIELD.width
    for (let i = 0; i < Math.min(20, state.waiting); i++)
      ctx.drawImage(
        this.#sprites.enemy,
        x + 8 + (i % 2) * 10,
        12 + (i >> 1) * 9,
      )
    this.#people(state).forEach(([, tank], i) => {
      const y = 112 + i * 11
      ctx.drawImage(this.#sprites.person[tank.color]!, x, y)
      this.#text(String(tank.score), x + 11, y, 'left', INK.black)
    })
    this.#text('STAGE', x - 1, 202, 'left', INK.black)
    this.#text(String(state.stage), x + 19, 213, 'center', INK.black)
  }

  #below(state: State): void {
    const ctx = this.#ctx
    const y = EDGE + 208 + 4
    this.#text(`STAGE ${state.stage}`, EDGE, y, 'left', INK.black)
    const count = state.waiting + this.#enemies(state)
    ctx.drawImage(this.#sprites.enemy, 88, y)
    this.#text(String(count), 99, y, 'left', INK.black)
    this.#people(state)
      .slice(0, 8)
      .forEach(([, tank], i) => {
        const x = EDGE + i * 27
        ctx.drawImage(this.#sprites.person[tank.color]!, x, y + 10)
        this.#text(String(tank.score), x + 9, y + 10, 'left', INK.black)
      })
  }

  #enemies = (state: State) =>
    Object.values(state.tanks).filter((tank) => tank.side === 'computer').length

  #people = (state: State) =>
    Object.entries(state.tanks)
      .filter(([, tank]) => tank.side === 'people')
      .sort(([, a], [, b]) => b.score - a.score)

  #say(text: string, x: number, y: number, color = INK.white): void {
    const ctx = this.#ctx
    const width = text.length * 8 + 16
    ctx.fillStyle = INK.black
    ctx.fillRect(Math.round(x - width / 2), y, width, 24)
    this.#text(text, x, y + 8, 'center', color)
  }

  #text(
    text: string,
    x: number,
    y: number,
    align: CanvasTextAlign,
    color = INK.white,
  ): void {
    const ctx = this.#ctx
    ctx.font = FONT
    ctx.textBaseline = 'top'
    ctx.textAlign = 'left'
    ctx.fillStyle = color
    // On whole pixels, or the letters blur.
    const width = align === 'center' ? ctx.measureText(text).width / 2 : 0
    ctx.fillText(text, Math.round(x - width), y)
  }
}
