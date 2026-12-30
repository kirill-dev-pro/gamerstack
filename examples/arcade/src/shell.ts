// What the three pages share: getting into a match at once, a link for
// friends, a name, and what to say when the connection is gone.
import { connect, JoinError, type MatchOf, type Visit } from 'gamerstack/client'

import type { game } from './game'

import { say, speak } from './words'
import './shell.css'

type Rooms = (typeof game)['rooms']
export type Match<K extends keyof Rooms> = MatchOf<typeof game, K>
export type Row = { name: string; value: string; color?: string; me?: boolean }

// The server of the page's own address, unless the build names another one.
const url = import.meta.env?.VITE_GAME_SERVER as string | undefined
const platform = import.meta.env?.VITE_PLATFORM as string | undefined
const server = { ...(url ? { url } : {}), ...(platform ? { platform } : {}) }
/** A tab nobody looks at gives its place back. */
const LEAVE_MS = 45_000

const FIRST = [
  'Quick',
  'Sleepy',
  'Brave',
  'Tiny',
  'Lucky',
  'Sly',
  'Calm',
  'Odd',
]
const LAST = ['Fox', 'Otter', 'Crow', 'Mole', 'Lynx', 'Moth', 'Newt', 'Wren']
const any = (list: string[]) => list[Math.floor(Math.random() * list.length)]!

function ownName(): string {
  const saved = localStorage.getItem('arcade.name')
  if (saved) return saved
  const name = `${any(FIRST)} ${any(LAST)}`
  localStorage.setItem('arcade.name', name)
  return name
}

export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  element.className = className
  // Names come from other people: always text, never markup.
  element.textContent = text
  return element
}

export class Shell<K extends keyof Rooms & string> {
  match: Match<K> | null = null
  readonly #notice = make('p', 'notice')
  readonly #board = make('ol', 'board')
  readonly #headline = make('p', 'headline')
  readonly #again = make('button', 'again')
  readonly #name = make('button', '', ownName())
  readonly #invite = make('button')
  #client = this.#connect()
  /** Set inside OpenVapor, which knows the player and invites friends. */
  #visit: Visit | null = null
  /** Of the private room somebody returns to. */
  #code: string | null = null
  #said = ''
  #hiddenAt = 0
  #left = false

  constructor(
    root: HTMLElement,
    private readonly room: K,
    private readonly entered: (match: Match<K>) => void,
  ) {
    const bar = make('div', 'bar')
    for (const button of [this.#again, this.#name, this.#invite])
      button.type = 'button'
    this.#notice.setAttribute('role', 'status')
    this.#again.hidden = true
    bar.append(this.#name, this.#invite)
    root.append(this.#board, bar, this.#headline, this.#notice, this.#again)

    this.#again.addEventListener('click', () => void this.#return())
    this.#name.addEventListener('click', () => {
      const name = prompt(say().yourName, ownName())?.trim().slice(0, 16)
      this.#name.blur()
      if (!name || name === ownName()) return
      localStorage.setItem('arcade.name', name)
      this.#name.textContent = name
      this.#client = this.#connect()
      void this.#move(this.match?.code ? { code: this.match.code } : {})
    })
    this.#invite.addEventListener('click', () => void this.#share())
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.#hiddenAt = window.setTimeout(() => this.#leave(), LEAVE_MS)
        return
      }
      clearTimeout(this.#hiddenAt)
      if (this.#left) void this.#return()
    })
    void this.#begin()
  }

  #connect() {
    return connect<typeof game>({
      ...server,
      name: ownName(),
      // Every tab is a player of its own.
      identity: 'tab',
    })
  }

  async #begin() {
    this.#visit = await this.#client.visit()
    if (this.#visit) speak(this.#visit.language)
    const words = say()
    this.#name.title = words.changeName
    this.#again.textContent = words.play
    this.#invite.textContent = words.invite
    const player = this.#visit?.player
    if (player) {
      // The name of the account is changed there, not here.
      this.#name.replaceWith(who(player))
    }
    await this.enter()
  }

  #return() {
    return this.enter(this.#code ? { code: this.#code } : {})
  }

  async enter(options: { code?: string; private?: boolean } = {}) {
    this.#again.hidden = true
    this.#left = false
    const invited = new URLSearchParams(location.search).get('room')
    try {
      const match = (await this.#client.join(this.room, {
        ...(invited && !options.private ? { code: invited } : {}),
        ...options,
      })) as Match<K>
      this.match = match
      this.#code = match.code
      this.say('')
      match.on('disconnected', () => this.say(say().lost))
      match.on('reconnected', () => this.say(''))
      match.on('end', (reason) => {
        if (this.match !== match) return
        this.match = null
        if (reason === 'left') return
        // A new version of the server, most of the time.
        this.say(say().over)
        setTimeout(() => void this.#return(), 1_500)
      })
      this.entered(match)
      return match
    } catch (error) {
      this.#offer(
        error instanceof JoinError && error.code !== 'network'
          ? (say().refused[error.code] ?? error.message)
          : say().silent,
      )
      if (error instanceof JoinError && error.code !== 'network')
        this.#code = null
      // That room is closed; the next try opens a public one.
      if (invited) history.replaceState(null, '', location.pathname)
      return null
    }
  }

  say(text: string): void {
    this.#notice.textContent = text
  }

  headline(text: string): void {
    if (this.#headline.textContent !== text) this.#headline.textContent = text
  }

  board(rows: Row[]): void {
    const said = JSON.stringify(rows)
    if (said === this.#said) return
    this.#said = said
    this.#board.replaceChildren(
      ...rows.map(({ name, value, color, me }) => {
        const row = make('li', me ? 'me' : '')
        const label = make('span', '', name)
        if (color) label.style.setProperty('--color', color)
        row.append(label, make('b', '', value))
        return row
      }),
    )
  }

  #offer(problem: string): void {
    this.say(problem)
    this.#again.textContent = say().again
    this.#again.hidden = false
  }

  #leave(): void {
    if (!this.match) return
    this.#left = true
    this.match.leave()
    this.match = null
  }

  async #move(options: { code?: string; private?: boolean }) {
    const { match } = this
    this.match = null
    match?.leave()
    return await this.enter(options)
  }

  /** Friends get a table of their own; the link leads straight to it. */
  async #share() {
    this.#invite.blur()
    const match = this.match?.code
      ? this.match
      : await this.#move({ private: true })
    if (!match?.code) return
    const room = encodeURIComponent(match.code)
    if (!this.#visit) history.replaceState(null, '', `?room=${room}`)
    // Friends from OpenVapor come in through its page of the game.
    const url = this.#visit
      ? `${this.#visit.url}?room=${this.room}:${match.id}`
      : location.href
    try {
      if ('share' in navigator && matchMedia('(pointer: coarse)').matches)
        await navigator.share({ title: document.title, url })
      else {
        await navigator.clipboard.writeText(url)
        this.#invite.textContent = say().copied
        setTimeout(() => (this.#invite.textContent = say().invite), 2_500)
      }
    } catch {
      // The person closed the share sheet, or the browser keeps the clipboard.
      this.say(url)
      setTimeout(() => this.say(''), 8_000)
    }
  }
}

/** The player's name and picture, as OpenVapor knows them. */
function who({ name, image }: NonNullable<Visit['player']>): HTMLElement {
  const label = make('p', 'who', name)
  if (image) {
    const picture = make('img')
    picture.src = image
    picture.alt = ''
    picture.referrerPolicy = 'no-referrer'
    picture.addEventListener('error', () => picture.remove())
    label.prepend(picture)
  }
  return label
}

/** A canvas that fills the element, drawn while somebody can see it. */
export function picture(
  root: HTMLElement,
  draw: (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    now: number,
  ) => void,
): HTMLCanvasElement {
  const canvas = make('canvas')
  const ctx = canvas.getContext('2d')!
  root.prepend(canvas)
  let seen = true
  const fit = () => {
    const ratio = Math.min(2, devicePixelRatio || 1)
    canvas.width = Math.round(canvas.clientWidth * ratio)
    canvas.height = Math.round(canvas.clientHeight * ratio)
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  }
  new ResizeObserver(fit).observe(canvas)
  new IntersectionObserver(
    (entries) => (seen = entries.at(-1)!.isIntersecting),
  ).observe(canvas)
  requestAnimationFrame(function frame(now) {
    if (seen && canvas.width > 0)
      draw(ctx, canvas.clientWidth, canvas.clientHeight, now)
    requestAnimationFrame(frame)
  })
  return canvas
}

const KEYS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  KeyW: [0, -1],
  ArrowDown: [0, 1],
  KeyS: [0, 1],
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
}
/** Pixels of dragging for full speed. */
const REACH = 46

/** Where to go: the keys, or a finger dragged anywhere on the picture. */
export class Steering {
  /** Set while a finger is down, to draw the stick. */
  drag: { x: number; y: number; dx: number; dy: number } | null = null
  /** The mouse, from the middle of the picture; null when keys were last. */
  mouse: { x: number; y: number } | null = null
  readonly #held = new Set<string>()
  #finger: number | null = null

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (event) => {
      if (!(event.code in KEYS) || event.metaKey || event.ctrlKey) return
      // Below the game the arrows scroll the text again.
      const { bottom } = canvas.getBoundingClientRect()
      if (bottom < innerHeight / 2) return
      event.preventDefault()
      this.#held.add(event.code)
      this.mouse = null
    })
    window.addEventListener('keyup', (event) => this.#held.delete(event.code))
    window.addEventListener('blur', () => {
      this.#held.clear()
      this.drag = null
    })
    const at = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect()
      return { x: event.clientX - box.left, y: event.clientY - box.top }
    }
    canvas.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse') return
      canvas.setPointerCapture(event.pointerId)
      this.#finger = event.pointerId
      this.drag = { ...at(event), dx: 0, dy: 0 }
    })
    canvas.addEventListener('pointermove', (event) => {
      const point = at(event)
      if (event.pointerType === 'mouse') {
        const x = point.x - canvas.clientWidth / 2
        this.mouse = { x, y: point.y - canvas.clientHeight / 2 }
      } else if (this.drag && this.#finger === event.pointerId) {
        const dx = point.x - this.drag.x
        const dy = point.y - this.drag.y
        const length = Math.max(REACH, Math.hypot(dx, dy))
        this.drag.dx = dx / length
        this.drag.dy = dy / length
      }
    })
    for (const end of ['pointerup', 'pointercancel'] as const)
      canvas.addEventListener(end, (event) => {
        if (this.#finger === event.pointerId) this.drag = null
      })
  }

  direction(): { dx: number; dy: number } {
    if (this.drag) return { dx: this.drag.dx, dy: this.drag.dy }
    let dx = 0
    let dy = 0
    for (const key of this.#held) {
      dx += KEYS[key]![0]
      dy += KEYS[key]![1]
    }
    const length = Math.max(1, Math.hypot(dx, dy))
    return { dx: dx / length, dy: dy / length }
  }

  /** The stick under the thumb. */
  draw(ctx: CanvasRenderingContext2D): void {
    if (!this.drag) return
    const { x, y, dx, dy } = this.drag
    ctx.fillStyle = '#ffffff33'
    ctx.beginPath()
    ctx.arc(x, y, REACH + 14, 0, 7)
    ctx.fill()
    ctx.fillStyle = '#ffffffcc'
    ctx.beginPath()
    ctx.arc(x + dx * REACH, y + dy * REACH, 24, 0, 7)
    ctx.fill()
  }
}

export const COLORS = [
  '#ff7a1a',
  '#ff3d8b',
  '#8b5cff',
  '#ffc61a',
  '#12b5cb',
  '#e5342b',
  '#3f6bff',
  '#b8d900',
  '#ff9ec4',
  '#a5652a',
  '#00c795',
  '#f1f8ff',
  '#5a6b8c',
  '#c12bd6',
]
export const colorOf = (n: number) => COLORS[n % COLORS.length]!
