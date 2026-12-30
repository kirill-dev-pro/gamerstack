// OpenVapor (https://openvapor.app), the library of browser games: who its
// players are, and which achievements they have earned here.
//
// The page brings a ticket that OpenVapor has signed with the key of this
// server. The key never leaves the server, so a browser can neither pretend to
// be somebody nor hand itself an achievement.
import { createHmac, timingSafeEqual } from 'node:crypto'

import type { Achievement, Text } from './game.ts'

export const PLATFORM_URL = 'https://openvapor.app'

export type PlatformConfig = {
  /** From OpenVapor, for this server alone. */
  key: string
  url?: string
}

/** Somebody signed in on OpenVapor. */
export type Account = {
  /** Their id there. */
  id: string
  name: string
  /** The game in the library they came from. */
  game: string
}

export type Award = { player: string; game: string; achievement: string }

export type AchievementCard = {
  id: string
  title: Text
  description: Text
  icon: string | null
  hidden: boolean
  room: string | null
}

const SEND_MS = 200
const MAX_RETRY_MS = 60_000
const REQUEST_MS = 10_000
const MOST_AT_ONCE = 100
/** Remembered so that a rule checked in every tick asks only once. */
const MOST_ASKED = 20_000

const sign = (key: string, text: string) =>
  createHmac('sha256', key).update(text).digest()

/** `1.<payload>.<signature>`. Exported for tests and for the platform's. */
export function writeTicket(
  key: string,
  account: Account,
  expiresAt: number,
): string {
  const { id, name, game } = account
  const payload = Buffer.from(
    JSON.stringify({ sub: id, name, game, exp: Math.floor(expiresAt / 1_000) }),
  ).toString('base64url')
  const text = `1.${payload}`
  return `${text}.${sign(key, text).toString('base64url')}`
}

/** Null for a ticket that is not from this key, not whole or too old. */
export function readTicket(
  key: string,
  ticket: unknown,
  now = Date.now(),
): Account | null {
  if (typeof ticket !== 'string' || ticket.length > 2_000) return null
  const [version, payload, signature, ...rest] = ticket.split('.')
  if (version !== '1' || !payload || !signature || rest.length > 0) return null
  const expected = sign(key, `1.${payload}`)
  const given = Buffer.from(signature, 'base64url')
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return null
  try {
    const { sub, name, game, exp } = JSON.parse(
      Buffer.from(payload, 'base64url').toString(),
    ) as Record<string, unknown>
    if (typeof exp !== 'number' || exp * 1_000 < now) return null
    if (typeof sub !== 'string' || !sub || typeof game !== 'string') return null
    return { id: sub, name: String(name ?? ''), game }
  } catch {
    return null
  }
}

/** What OpenVapor shows of the achievements, also of those not earned yet. */
export const cardsOf = (
  achievements: Readonly<Record<string, Achievement>>,
): AchievementCard[] =>
  Object.entries(achievements).map(([id, achievement]) => ({
    id,
    ...achievement,
  }))

type Waiting = Award & { done: () => void }

/** Tells OpenVapor what was earned. Nothing in a room ever waits for it. */
export class Platform {
  readonly #key: string
  readonly #url: string
  #asked = new Set<string>()
  #waiting: Waiting[] = []
  #known = false
  #timer: ReturnType<typeof setTimeout> | null = null
  #sending: Promise<void> | null = null
  #retryMs = SEND_MS
  #closed = false

  constructor(
    config: PlatformConfig,
    private readonly cards: AchievementCard[],
    private readonly onError: (error: unknown) => void = () => {},
    private readonly request: typeof fetch = fetch,
  ) {
    this.#key = config.key
    this.#url = config.url ?? PLATFORM_URL
    // Told at the start: the list is there before anybody plays.
    this.#schedule()
  }

  verify(ticket: unknown): Account | null {
    return ticket === undefined ? null : readTicket(this.#key, ticket)
  }

  /** `done` is called when this is new for the player, not when they had it. */
  award(account: Account, achievement: string, done: () => void): void {
    const key = `${account.id} ${account.game} ${achievement}`
    if (this.#asked.has(key) || this.#closed) return
    if (this.#asked.size >= MOST_ASKED) this.#asked.clear()
    this.#asked.add(key)
    this.#waiting.push({
      player: account.id,
      game: account.game,
      achievement,
      done,
    })
    this.#schedule()
  }

  /** Sends what is left, trying for `ms` at most. */
  async close(ms = 3_000): Promise<void> {
    const until = Date.now() + ms
    while (this.#waiting.length > 0 && Date.now() < until) {
      await Promise.race([this.#send(), Bun.sleep(until - Date.now())])
      if (this.#waiting.length > 0) await Bun.sleep(100)
    }
    this.#closed = true
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
  }

  #schedule(): void {
    if (this.#timer || this.#sending || this.#closed) return
    this.#timer = setTimeout(() => {
      this.#timer = null
      void this.#send()
    }, this.#retryMs)
    // It keeps no process alive that has nothing else to do.
    this.#timer.unref?.()
  }

  #send(): Promise<void> {
    return (this.#sending ??= this.#deliver().finally(() => {
      this.#sending = null
      if (this.#waiting.length > 0 || !this.#known) this.#schedule()
    }))
  }

  async #deliver(): Promise<void> {
    try {
      if (!this.#known) {
        await this.#post('achievements', { achievements: this.cards })
        this.#known = true
      }
      const batch = this.#waiting.slice(0, MOST_AT_ONCE)
      if (batch.length > 0) {
        const { fresh } = (await this.#post('awards', {
          awards: batch.map(({ player, game, achievement }) => ({
            player,
            game,
            achievement,
          })),
        })) as { fresh: number[] }
        this.#waiting.splice(0, batch.length)
        for (const index of fresh) batch[index]?.done()
      }
      this.#retryMs = SEND_MS
    } catch (error) {
      this.#retryMs = Math.min(MAX_RETRY_MS, this.#retryMs * 4)
      this.onError(error)
    }
  }

  async #post(path: string, body: object): Promise<unknown> {
    const response = await this.request(
      new URL(`/api/platform/${path}`, this.#url),
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.#key}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_MS),
      },
    )
    if (!response.ok)
      throw new Error(
        `[gamerstack] OpenVapor answered ${response.status} to ${path}: ${(await response.text()).slice(0, 200)}`,
      )
    return response.json()
  }
}
