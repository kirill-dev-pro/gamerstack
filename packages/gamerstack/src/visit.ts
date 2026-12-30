// The page of a game inside OpenVapor (https://openvapor.app), which opens
// games in a frame: who is playing, and which friend's room to enter.
//
// Browser code: no Bun APIs. OpenVapor has the other half of these messages.
import type { AchievementNote } from './protocol.ts'

export const PLATFORM_URL = 'https://openvapor.app'
const ANSWER_MS = 3_000

/** What the page learns about the visit; null when it is not in OpenVapor. */
export type Visit = {
  /** Null for somebody who is not signed in there. */
  player: { name: string; image: string | null } | null
  /** The language of the site around the game, such as `ru`. */
  language: string
  /** The game's page there. */
  url: string
  /** The room of a friend the player wants to join. */
  room: { type: string; id: string } | null
}

type Answer = Visit & { ticket: string | null }

export type ToPlatform =
  | { openvapor: 1; t: 'hello' }
  /** Where the player is now, so that friends can follow; null: nowhere. */
  | { openvapor: 1; t: 'room'; room: string | null }
  /** The server says something was earned: time to look. */
  | { openvapor: 1; t: 'award'; id: string }

/** False only when the browser knows that another site frames this page. */
function mayBeFramedBy(origin: string): boolean {
  if (typeof window === 'undefined' || window.parent === window) return false
  const { ancestorOrigins } = window.location
  const outer = ancestorOrigins?.length
    ? ancestorOrigins[ancestorOrigins.length - 1]
    : null
  return outer ? outer === origin : true
}

export class Platform {
  readonly #origin: string
  readonly #framed: boolean
  #first: Promise<Answer | null> | null = null
  /** A friend is followed once; the next match is the player's own choice. */
  #followed = false

  constructor(url: string | false | undefined) {
    this.#origin = new URL(url || PLATFORM_URL).origin
    this.#framed = url !== false && mayBeFramedBy(this.#origin)
  }

  async visit(): Promise<Visit | null> {
    const answer = await (this.#first ??= this.#ask())
    if (!answer) return null
    const { ticket: _, ...visit } = answer
    return visit
  }

  /** A fresh one for each connection: a ticket is good for minutes. */
  async ticket(again: boolean): Promise<string | null> {
    if (!this.#framed) return null
    if (again) this.#first = this.#ask()
    return (await (this.#first ??= this.#ask()))?.ticket ?? null
  }

  /** The id of the friend's room, once, if it is of this kind. */
  async follow(type: string): Promise<string | null> {
    const room = (await this.visit())?.room
    if (this.#followed || room?.type !== type) return null
    this.#followed = true
    return room.id
  }

  entered(type: string, id: string): void {
    this.#tell({ openvapor: 1, t: 'room', room: `${type}:${id}` })
  }

  left(): void {
    this.#tell({ openvapor: 1, t: 'room', room: null })
  }

  awarded({ id }: AchievementNote): void {
    this.#tell({ openvapor: 1, t: 'award', id })
  }

  #tell(message: ToPlatform): void {
    if (this.#framed) window.parent.postMessage(message, this.#origin)
  }

  #ask(): Promise<Answer | null> {
    if (!this.#framed) return Promise.resolve(null)
    return new Promise((done) => {
      const finish = (answer: Answer | null) => {
        clearTimeout(timer)
        window.removeEventListener('message', hear)
        done(answer)
      }
      const hear = ({ origin, source, data }: MessageEvent) => {
        if (origin !== this.#origin || source !== window.parent) return
        const answer = data as Partial<Answer> & { openvapor?: number }
        if (answer?.openvapor !== 1 || typeof answer.url !== 'string') return
        const { player = null, language = 'en', url, ticket = null } = answer
        const { room = null } = answer
        finish({ player, language, url, ticket, room })
      }
      // Some page that is not OpenVapor, or an old one: play as a guest.
      const timer = setTimeout(() => finish(null), ANSWER_MS)
      window.addEventListener('message', hear)
      this.#tell({ openvapor: 1, t: 'hello' })
    })
  }
}
