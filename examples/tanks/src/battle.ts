// One player's side of a match: keys go out, the picture and sounds come in.
import type { MatchOf } from 'gamerstack/client'

import type { Controls } from './controls'
import type { game } from './game'
import type { Picture } from './picture'

import { hello, play } from './sound'

export type Match = MatchOf<typeof game, 'arena'>
const EVENTS = ['shot', 'hit', 'boom', 'lost', 'won']

export class Battle {
  match: Match | null = null
  #said = ''

  constructor(
    private readonly picture: Picture,
    private readonly controls: Controls,
  ) {
    setInterval(() => this.#send(), 1_000 / 30)
  }

  enter(match: Match, over: (reason: string) => void): void {
    this.match = match
    this.#said = ''
    this.controls.release()
    this.controls.active = true
    hello()
    for (const name of EVENTS)
      match.onEvent(name, (data) => {
        this.picture.event(name, data)
        play(name, data, match.me)
      })
    // The server forgot what is held when the connection was lost.
    match.on('reconnected', () => (this.#said = ''))
    match.on('end', (reason) => {
      if (this.match !== match) return
      this.match = null
      this.controls.active = false
      over(reason)
    })
  }

  leave(): void {
    this.match?.leave()
  }

  draw(now: number): void {
    if (this.match) this.picture.draw(this.match.sample(), this.match.me, now)
  }

  #send(): void {
    if (!this.match) return
    const order = this.controls.order()
    const said = JSON.stringify(order)
    if (said !== this.#said) this.match.send(order)
    this.#said = said
  }
}
