// OpenVapor (https://openvapor.app), the library of browser games: who its
// players are, and which achievements they have earned here.
//
// Nobody hands out keys. Both sides sign, and each finds the other's public
// key at the other's own address: OpenVapor knows the address of the game from
// its catalog, and whoever answers there is the game. The private key of this
// server is made from its secret and never leaves it, so a browser can neither
// pretend to be somebody nor hand itself an achievement.
import {
  createHmac,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  sign,
  verify,
} from 'node:crypto'

import type { About, Achievement, Game, Text } from './game.ts'

export const PLATFORM_URL = 'https://openvapor.app'

export type PlatformConfig = {
  /** OpenVapor, or its copy on another address. */
  url?: string
}

/** Somebody signed in on OpenVapor. */
export type Account = {
  /** Their id there. */
  id: string
  name: string
  /** The game in the library they came from. */
  game: string
  /** The address of this server, as OpenVapor knows it. */
  server: string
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

/** What the server says of itself at `/_gamer/platform`. */
export type PlatformCard = {
  gamerstack: 1
  /** Its public key: Ed25519, base64url. */
  key: string
  achievements: AchievementCard[]
  /** For the catalog, when the game wants to be in it. */
  about: About | null
}

const SEND_MS = 200
const MAX_RETRY_MS = 60_000
const REQUEST_MS = 10_000
const MOST_AT_ONCE = 100
const TOKEN_MS = 300_000
/** Remembered so that a rule checked in every tick asks only once. */
const MOST_ASKED = 20_000
/** A player waits for this when they join. */
const KEY_MS = 3_000
/** Forged tickets must not make this server ask again and again. */
const KEY_AGAIN_MS = 30_000

// An Ed25519 key in its standard wrapping is these bytes and the 32 of its own.
const PRIVATE = Buffer.from('302e020100300506032b657004220420', 'hex')
const PUBLIC = Buffer.from('302a300506032b6570032100', 'hex')

/** The same secret always gives the same key, so a new version keeps it. */
export function privateKeyOf(secret: string, purpose: string): KeyObject {
  const seed = createHmac('sha256', secret).update(purpose).digest()
  return createPrivateKey({
    key: Buffer.concat([PRIVATE, seed]),
    format: 'der',
    type: 'pkcs8',
  })
}
export const publicKeyOf = (key: KeyObject): string =>
  createPublicKey(key)
    .export({ format: 'der', type: 'spki' })
    .subarray(PUBLIC.length)
    .toString('base64url')

/** `<version>.<payload>.<signature>` */
export function seal(key: KeyObject, version: string, said: object): string {
  const payload = Buffer.from(JSON.stringify(said)).toString('base64url')
  const text = `${version}.${payload}`
  return `${text}.${sign(null, Buffer.from(text), key).toString('base64url')}`
}

/** What was said, or null when somebody else signed it. */
export function unseal(
  publicKey: string,
  version: string,
  token: unknown,
): Record<string, unknown> | null {
  if (typeof token !== 'string' || token.length > 2_000) return null
  const [given, payload, signature, ...rest] = token.split('.')
  if (given !== version || !payload || !signature || rest.length) return null
  try {
    const key = createPublicKey({
      key: Buffer.concat([PUBLIC, Buffer.from(publicKey, 'base64url')]),
      format: 'der',
      type: 'spki',
    })
    const text = Buffer.from(`${given}.${payload}`)
    if (!verify(null, text, key, Buffer.from(signature, 'base64url')))
      return null
    const said: unknown = JSON.parse(
      Buffer.from(payload, 'base64url').toString(),
    )
    return typeof said === 'object' && said !== null
      ? (said as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

const TICKET = 'ticket2'
const AWARDS = 'awards1'

/** As OpenVapor writes it; here for tests. */
export const writeTicket = (
  key: KeyObject,
  { id, name, game, server }: Account,
  expiresAt: number,
): string =>
  seal(key, TICKET, {
    sub: id,
    name,
    game,
    aud: server,
    exp: Math.floor(expiresAt / 1_000),
  })

/**
 * Null for a ticket that OpenVapor did not sign, that is too old, or that is
 * for another game: the owner of that one could play here as its players.
 */
export function readTicket(
  publicKey: string,
  ticket: unknown,
  host: string | null,
  now = Date.now(),
): Account | null {
  const said = unseal(publicKey, TICKET, ticket)
  if (!said) return null
  const { sub, name, game, aud, exp } = said
  if (typeof exp !== 'number' || exp * 1_000 < now) return null
  if (typeof sub !== 'string' || !sub || typeof game !== 'string') return null
  if (typeof aud !== 'string' || !URL.canParse(aud)) return null
  if (new URL(aud).host !== host) return null
  return { id: sub, name: String(name ?? ''), game, server: aud }
}

/** What OpenVapor shows of the achievements, also of those not earned yet. */
const cardsOf = (
  achievements: Readonly<Record<string, Achievement>>,
): AchievementCard[] =>
  Object.entries(achievements).map(([id, achievement]) => ({
    id,
    ...achievement,
  }))

type Waiting = Award & { server: string; done: () => void }

/** Tells OpenVapor what was earned. Nothing in a room ever waits for it. */
export class Platform {
  readonly card: PlatformCard
  readonly #key: KeyObject
  readonly #url: string
  /** OpenVapor's public key, asked for with the first ticket. */
  #known: { key: string | null; at: number } | null = null
  #asking: Promise<void> | null = null
  #asked = new Set<string>()
  #waiting: Waiting[] = []
  #timer: ReturnType<typeof setTimeout> | null = null
  #sending: Promise<void> | null = null
  #retryMs = SEND_MS
  #closed = false

  constructor(
    secret: string,
    game: Pick<Game, 'achievements' | 'about'>,
    config: PlatformConfig = {},
    private readonly onError: (error: unknown) => void = () => {},
    private readonly request: typeof fetch = fetch,
  ) {
    this.#key = privateKeyOf(secret, 'openvapor')
    this.#url = config.url ?? PLATFORM_URL
    this.card = {
      gamerstack: 1,
      key: publicKeyOf(this.#key),
      achievements: cardsOf(game.achievements),
      about: game.about,
    }
  }

  /** `host` is where the page has connected to. Null: play as a guest. */
  async verify(ticket: unknown, host: string | null): Promise<Account | null> {
    if (ticket === undefined) return null
    if (!this.#known) await this.#ask()
    const read = () =>
      this.#known?.key ? readTicket(this.#known.key, ticket, host) : null
    const account = read()
    if (account || Date.now() - this.#known!.at < KEY_AGAIN_MS) return account
    // OpenVapor may have a new key.
    await this.#ask()
    return read()
  }

  /** `done` is called when this is new for the player, not when they had it. */
  award(account: Account, achievement: string, done: () => void): void {
    const { id: player, game, server } = account
    const key = `${player} ${game} ${achievement}`
    if (this.#asked.has(key) || this.#closed) return
    if (this.#asked.size >= MOST_ASKED) this.#asked.clear()
    this.#asked.add(key)
    this.#waiting.push({ player, game, achievement, server, done })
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

  /** Many may join at once; OpenVapor is asked once. */
  #ask(): Promise<void> {
    return (this.#asking ??= (async () => {
      let key = this.#known?.key ?? null
      try {
        const response = await this.request(
          new URL('/api/platform/key', this.#url),
          { signal: AbortSignal.timeout(KEY_MS) },
        )
        if (!response.ok) throw await refusal(response, 'key')
        key = String(((await response.json()) as { key: unknown }).key)
      } catch (error) {
        this.onError(error)
      }
      this.#known = { key, at: Date.now() }
      this.#asking = null
    })())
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
      if (this.#waiting.length > 0) this.#schedule()
    }))
  }

  async #deliver(): Promise<void> {
    const server = this.#waiting[0]?.server
    // A server with two addresses signs for each by itself.
    const batch = this.#waiting
      .filter((one) => one.server === server)
      .slice(0, MOST_AT_ONCE)
    const settle = () =>
      (this.#waiting = this.#waiting.filter((one) => !batch.includes(one)))
    try {
      const token = seal(this.#key, AWARDS, {
        iss: server,
        exp: Math.floor((Date.now() + TOKEN_MS) / 1_000),
        awards: batch.map(({ player, game, achievement }) => ({
          player,
          game,
          achievement,
        })),
      })
      const response = await this.request(
        new URL('/api/platform/awards', this.#url),
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token }),
          signal: AbortSignal.timeout(REQUEST_MS),
        },
      )
      if (!response.ok) {
        // It will not think otherwise of the same awards later.
        if ([400, 403, 404].includes(response.status)) settle()
        throw await refusal(response, 'awards')
      }
      const { fresh } = (await response.json()) as { fresh: number[] }
      settle()
      this.#retryMs = SEND_MS
      for (const index of fresh) batch[index]?.done()
    } catch (error) {
      this.#retryMs = Math.min(MAX_RETRY_MS, this.#retryMs * 4)
      this.onError(error)
    }
  }
}

const refusal = async (response: Response, path: string) =>
  new Error(
    `[gamerstack] OpenVapor answered ${response.status} to ${path}: ${(await response.text()).slice(0, 200)}`,
  )
