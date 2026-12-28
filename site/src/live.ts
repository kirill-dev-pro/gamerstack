// The match with everybody who has the page open. When the server cannot be
// reached, the page plays with the computer in its own room instead.
import type { MatchOf } from 'gamerstack/client'

import { connect } from 'gamerstack/client'

import type { GameEvent } from './arena.ts'
import type { demo } from './demo.ts'
import type { Cursor, State } from './game.ts'

type Demo = typeof demo
export const SERVER =
  import.meta.env.VITE_GAME_SERVER ??
  (import.meta.env.DEV
    ? 'http://localhost:3710'
    : 'https://tanks-eqje.vps.kcrz.dev')
/** A page nobody looks at gives its place on the ice back. */
const LEAVE_MS = 20_000
const SEND_MS = 66

export type Move = { dx: number; dy: number; dash?: boolean }

export class Live {
  match: MatchOf<Demo, 'floe'> | null = null
  /** Joined, or it is clear that the server does not answer. */
  settled = false
  /** What this person does; null when they do nothing. */
  move: () => Move | null = () => null
  cursor: () => Cursor | null = () => null
  onPeople: (count: number | null) => void = () => {}
  #wanted = false
  #joining = false
  #retry = 0
  #failures = 0
  #events: GameEvent[] = []
  #said = 'null'
  #leave = 0

  /** Whether somebody is looking at the page and has not paused it. */
  want(on: boolean): void {
    clearTimeout(this.#leave)
    this.#wanted = on
    if (on) void this.#join()
    else this.#leave = window.setTimeout(() => this.#quit(), LEAVE_MS)
  }

  /** Pause means no traffic either. */
  quit(): void {
    this.#wanted = false
    this.#quit()
  }

  frame(): { state: State; events: GameEvent[]; me: string } | null {
    if (!this.match) return null
    const events = this.#events
    this.#events = []
    return { state: this.match.sample() as State, events, me: this.match.me }
  }

  #quit(): void {
    clearTimeout(this.#retry)
    const { match } = this
    this.match = null
    match?.leave()
    this.onPeople(null)
  }

  async #join(): Promise<void> {
    if (this.match || this.#joining) return
    this.#joining = true
    clearTimeout(this.#retry)
    try {
      // Every tab is a penguin of its own.
      const match = await connect<Demo>({ url: SERVER, identity: 'tab' }).join(
        'floe',
      )
      if (!this.#wanted) return match.leave()
      this.#failures = 0
      this.#said = 'null'
      this.#events = []
      this.match = match
      for (const name of ['splash', 'jump'])
        match.onEvent(name, (data) => {
          if (this.#events.length < 50) this.#events.push({ name, data })
        })
      const count = () =>
        this.onPeople(match.players.filter((p) => p.connected).length)
      match.on('players', count)
      count()
      // A new version is out: everybody goes there, or they would not meet.
      match.on('draining', () => match.leave())
      match.on('end', () => {
        if (this.match !== match) return
        this.match = null
        this.onPeople(null)
        this.#later()
      })
      this.#send()
    } catch {
      this.#failures++
      this.#later()
    } finally {
      this.#joining = false
      this.settled = true
    }
  }

  #later(): void {
    if (!this.#wanted) return
    const wait = Math.min(60_000, 1_000 * 2 ** this.#failures)
    // Not all at the same moment after a restart.
    this.#retry = window.setTimeout(
      () => void this.#join(),
      wait * (0.5 + Math.random()),
    )
  }

  #send(): void {
    const { match } = this
    if (!match) return
    const move = this.move()
    const cursor = this.cursor()
    const said = JSON.stringify(cursor)
    if (move || said !== this.#said)
      match.send({
        ...(move ? { move } : {}),
        ...(said === this.#said ? {} : { cursor }),
      })
    this.#said = said
    window.setTimeout(() => {
      if (this.match === match) this.#send()
    }, SEND_MS)
  }
}
