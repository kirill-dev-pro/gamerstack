// The browser side: joins rooms, keeps the state, survives lost connections.
//
// Browser code: no Bun APIs, and only types from the game.
import type { Game, Period, RoomInput, RoomView } from './game.ts'
import type { RoomListing } from './host.ts'
import type { At, Predict, PredictContext } from './prediction.ts'
import type {
  AchievementNote,
  ClientMessage,
  EndReason,
  Hello,
  PlayerInfo,
  RefusalCode,
  ServerFrame,
  ServerMessage,
} from './protocol.ts'
import type { ScoreRow } from './records.ts'

import { Interpolator } from './interpolation.ts'
import { applyPatch } from './patch.ts'
import { Predictor } from './prediction.ts'
import { PROTOCOL_VERSION } from './protocol.ts'
import { RoundTrip } from './round-trip.ts'
import { Platform, type Visit } from './visit.ts'

export type {
  AchievementNote,
  At,
  EndReason,
  PlayerInfo,
  Predict,
  PredictContext,
  RefusalCode,
  RoomListing,
  ScoreRow,
  Visit,
}

export type ConnectOptions = {
  /** Where the game server is. Default: the page's own origin. */
  url?: string
  /** The name others see. Default: "Guest 1a2b". */
  name?: string
  /**
   * Who a second tab is. `browser`: the same player, which moves the match
   * there. `tab`: another player, so one person can try a multiplayer game
   * alone. Default: `tab` on localhost, `browser` elsewhere.
   */
  identity?: 'browser' | 'tab'
  /**
   * How far behind the newest state `sample()` draws, ms. Default: as little as
   * the connection allows, usually 50 to 100.
   */
  delayMs?: number
  /**
   * The site that may frame the game and say who plays: OpenVapor, or its copy
   * on another address. `false`: nobody.
   */
  platform?: string | false
}

export type JoinOptions = {
  /** Open a private room; friends enter it with `match.code`. */
  private?: boolean
  code?: string
  /** One public room, from `client.rooms()`. */
  id?: string
  /**
   * Only watch, in a room with `maxSpectators`. Without a code or an id: any
   * public match that is being played.
   */
  watch?: boolean
}

export type MatchEvents<S> = {
  state: S
  players: readonly PlayerInfo[]
  /** The connection was lost; the match returns by itself if it can. */
  disconnected: undefined
  reconnected: undefined
  /** An achievement earned for the first time; OpenVapor shows it too. */
  award: AchievementNote
  /** A new version of the game is live. This match goes on. */
  draining: { ms: number }
  end: EndReason
}

export class JoinError extends Error {
  constructor(
    readonly code: RefusalCode | 'network',
    message: string,
  ) {
    super(message)
    this.name = 'JoinError'
  }
}

export type Match<S = unknown, I = unknown> = {
  readonly me: string
  readonly id: string
  /** Null in a public room. */
  readonly code: string | null
  readonly players: readonly PlayerInfo[]
  /** How many people only watch. */
  readonly spectators: number
  /** The newest state received: what `view` returns, if the room has one. */
  readonly state: S
  /** Round trip to the server, ms; null until measured. */
  readonly latency: number | null
  readonly connected: boolean
  /**
   * The state to draw in this frame, with motion made smooth: with
   * `interpolate`, all of it as it was `delayMs` ago. With `predict`, the own
   * player in it is where the inputs sent so far will have brought it.
   */
  sample(): S
  send(input: I): void
  on<E extends keyof MatchEvents<S>>(
    event: E,
    listener: (value: MatchEvents<S>[E]) => void,
  ): () => void
  /**
   * Listens for `room.send(…, event, data)`. In a room with `interpolate` an
   * event comes when `sample()` shows the moment it belongs to.
   */
  onEvent(event: string, listener: (data: unknown) => void): () => void
  leave(): void
}

/** A match in one of the game's rooms: `MatchOf<typeof game, 'arena'>`. */
export type MatchOf<G extends Game, K extends keyof G['rooms']> = Match<
  RoomView<G['rooms'][K]>,
  RoomInput<G['rooms'][K]>
>

export type GameClient<G extends Game> = {
  join<K extends keyof G['rooms'] & string, P extends string = string>(
    room: K,
    options?: JoinOptions & {
      /** Moves the own player at once, before the server answers. */
      predict?: Predict<RoomView<G['rooms'][K]>, RoomInput<G['rooms'][K]>, P>
    },
  ): Promise<MatchOf<G, K>>
  /**
   * About a visit from OpenVapor: the player's name, the language, a friend to
   * join. Null anywhere else. `join` does not need it: inside OpenVapor the
   * player has their account's name, and lands in their friend's room.
   */
  visit(): Promise<Visit | null>
  leaderboard(
    name: keyof G['leaderboards'] & string,
    options?: {
      limit?: number
      /** Only what was scored today or this week; see `periods`. */
      period?: Period
    },
  ): Promise<ScoreRow[]>
  /** The public rooms open now. `join(room, { id })` enters one of them. */
  rooms(room: keyof G['rooms'] & string): Promise<RoomListing[]>
}

const TOKEN_KEY = 'gamerstack.player'
const DEAD_MS = 8_000
/** The server keeps the place for 20 seconds. */
const RETURN_MS = 25_000
const JOIN_MS = 15_000

/** Connects to the game: `connect<typeof game>()`. */
export function connect<G extends Game>(
  options: ConnectOptions = {},
): GameClient<G> {
  const base = new URL(options.url ?? globalThis.location.origin)
  const tokens = tokenStorage(options.identity, base)
  const platform = new Platform(options.platform)
  return {
    visit: () => platform.visit(),
    async join(room, joinOptions = {}) {
      const { private: own, code, id, watch } = joinOptions
      const chosen = own || watch || code !== undefined || id !== undefined
      const friend = chosen ? null : await platform.follow(room)
      const match = new LiveMatch(
        base,
        tokens,
        platform,
        options,
        {
          room,
          ...(options.name === undefined ? {} : { name: options.name }),
          ...(own ? { private: true } : {}),
          ...(code === undefined ? {} : { code }),
          ...(id === undefined ? {} : { id }),
          ...(friend === null ? {} : { id: friend }),
          ...(watch ? { watch: true } : {}),
        },
        // Somebody who watches has nobody to move.
        watch ? undefined : (joinOptions.predict as Predict),
      )
      await match.start()
      return match as never
    },
    async rooms(room) {
      const response = await fetch(new URL(`/_gamer/rooms/${room}`, base))
      if (!response.ok)
        throw new Error(`[gamerstack] rooms of ${room}: ${response.status}`)
      return ((await response.json()) as { rooms: RoomListing[] }).rooms
    },
    async leaderboard(name, { limit = 10, period } = {}) {
      const url = new URL(`/_gamer/leaderboards/${name}?limit=${limit}`, base)
      if (period) url.searchParams.set('period', period)
      const response = await fetch(url)
      if (!response.ok)
        throw new Error(`[gamerstack] leaderboard ${name}: ${response.status}`)
      return ((await response.json()) as { rows: ScoreRow[] }).rows
    },
  }
}

type TokenStorage = { get(): string | null; set(token: string): void }

function tokenStorage(
  identity: ConnectOptions['identity'],
  base: URL,
): TokenStorage {
  let memory: string | null = null
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
  const kind = (identity ?? (local ? 'tab' : 'browser')) + 'Storage'
  // Reading the property alone throws where the browser blocks storage.
  const storage = () =>
    globalThis[kind === 'tabStorage' ? 'sessionStorage' : 'localStorage'] as
      | Storage
      | undefined
  return {
    get() {
      try {
        return storage()?.getItem(TOKEN_KEY) ?? memory
      } catch {
        return memory
      }
    },
    set(token) {
      memory = token
      try {
        storage()?.setItem(TOKEN_KEY, token)
      } catch {
        // The guest is known until the page is closed.
      }
    },
  }
}

type Listener = (value: never) => void

class LiveMatch {
  me = ''
  id = ''
  code: string | null = null
  players: readonly PlayerInfo[] = []
  spectators = 0
  state: object = {}
  connected = false
  /** The version that holds the match; null once it has given it away. */
  #release: string | null = null
  #socket: WebSocket | null = null
  #interpolator = new Interpolator()
  #predictor: Predictor | null = null
  #listeners = new Map<string, Set<Listener>>()
  #events: { key: string; data: unknown }[] = []
  #over = false
  #joined = false
  /** Of an account. Not stored: the next visit may be somebody else's. */
  #accountToken: string | null = null
  #lostAt = 0
  #ping: ReturnType<typeof setTimeout> | null = null
  #trip = new RoundTrip()
  #retry: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly base: URL,
    private readonly tokens: TokenStorage,
    private readonly platform: Platform,
    private readonly options: ConnectOptions,
    private readonly wanted: Omit<Hello, 't' | 'v' | 'token'>,
    private readonly predict: Predict | undefined,
  ) {}

  /** Resolves with the first state, so `match.state` is there from the start. */
  async start(): Promise<void> {
    const until = Date.now() + JOIN_MS
    for (;;) {
      try {
        return await this.#open()
      } catch (error) {
        // The version that answered is being replaced by a new one.
        const again =
          error instanceof JoinError &&
          error.code === 'draining' &&
          Date.now() < until
        if (!again) throw error
        await new Promise((done) => setTimeout(done, 500))
      }
    }
  }

  get latency(): number | null {
    return this.#trip.ms
  }

  sample(): object {
    const now = performance.now()
    const state = this.#interpolator.sample(now) ?? this.state
    return this.#predicting(now)?.sample(state) ?? state
  }

  send(input: unknown): void {
    if (!this.connected) return
    const predictor = this.#predicting(performance.now())
    if (!predictor) return this.#write({ t: 'i', d: input })
    // A copy: the page may go on changing the object it has sent.
    const n = predictor.send(structuredClone(input))
    this.#write({ t: 'i', d: input, n })
  }

  /** The predictor with its clock at `now`; null when there is none. */
  #predicting(now: number): Predictor | null {
    const server = this.#interpolator.clock(now)
    if (!this.#predictor || server === null) return null
    this.#predictor.tell(now, server, this.latency)
    return this.#predictor
  }

  on(event: string, listener: Listener): () => void {
    return this.#listen(`own:${event}`, listener)
  }

  onEvent(event: string, listener: Listener): () => void {
    return this.#listen(`game:${event}`, listener)
  }

  leave(): void {
    if (this.connected) this.#write({ t: 'leave' })
    this.#finish('left')
  }

  #listen(key: string, listener: Listener): () => void {
    const set = this.#listeners.get(key) ?? new Set()
    this.#listeners.set(key, set.add(listener))
    return () => void set.delete(listener)
  }

  #emit(key: string, value: unknown): void {
    for (const listener of this.#listeners.get(key) ?? []) {
      try {
        listener(value as never)
      } catch (error) {
        // One broken listener must not stop the state from arriving.
        if (typeof reportError === 'function') reportError(error)
        else console.error(error)
      }
    }
  }

  /** Holds an event back until the picture is there too. */
  #event(key: string, data: unknown): void {
    const { delay } = this.#interpolator
    if (delay === 0) return this.#emit(key, data)
    this.#events.push({ key, data })
    // Each timer takes the first in line, so the order stays.
    setTimeout(() => this.#nextEvent(), delay)
  }

  #nextEvent(): void {
    const event = this.#events.shift()
    if (event) this.#emit(event.key, event.data)
  }

  #write(message: ClientMessage): void {
    if (this.#socket?.readyState === WebSocket.OPEN)
      this.#socket.send(JSON.stringify(message))
  }

  async #open(): Promise<void> {
    const ticket = await this.platform.ticket(this.#joined)
    if (this.#over) throw new JoinError('network', 'The match is over.')
    return this.#connect(ticket)
  }

  #connect(ticket: string | null): Promise<void> {
    return new Promise((done, fail) => {
      // The address names the version, so a player returns to the process
      // that holds their match while a new one takes everybody else.
      const path = this.#release ? `/_gamer/${this.#release}/ws` : '/_gamer/ws'
      const url = new URL(path, this.base)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(url)
      this.#socket = socket
      let settled = false
      const reject = (error: JoinError) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        fail(error)
      }
      const timer = setTimeout(() => {
        reject(new JoinError('network', 'The server did not answer.'))
        socket.close()
      }, DEAD_MS)
      socket.onopen = () => {
        const token = this.#accountToken ?? this.tokens.get()
        this.#write({
          t: 'hello',
          v: PROTOCOL_VERSION,
          ...(token ? { token } : {}),
          ...(ticket ? { ticket } : {}),
          ...this.wanted,
          ...(this.#joined ? { resume: this.id } : {}),
        })
      }
      socket.onmessage = ({ data }) => {
        if (this.#socket !== socket) return
        const frame = JSON.parse(String(data)) as ServerFrame
        for (const message of Array.isArray(frame) ? frame : [frame]) {
          if (message.t === 'refused')
            return reject(new JoinError(message.code, message.message))
          if (message.t === 'welcome' && this.predict && !message.tickRate) {
            reject(
              new JoinError(
                'bad_request',
                '`predict` needs a room with a tickRate.',
              ),
            )
            return socket.close()
          }
          this.#receive(message)
          if (message.t !== 'f' || settled) continue
          settled = true
          clearTimeout(timer)
          this.connected = true
          this.#joined = true
          this.#startPing(socket)
          done()
        }
      }
      socket.onclose = () => {
        reject(new JoinError('network', 'The connection was closed.'))
        if (this.#socket !== socket) return
        this.#socket = null
        if (this.connected) this.#lost()
      }
    })
  }

  #receive(message: ServerMessage): void {
    switch (message.t) {
      case 'welcome':
        if (message.account) this.#accountToken = message.token
        else this.tokens.set(message.token)
        if (!this.wanted.watch)
          this.platform.entered(message.room.type, message.room.id)
        this.me = message.me
        this.id = message.room.id
        this.code = message.room.code
        this.#release = message.release
        this.#interpolator = new Interpolator(
          message.interpolate,
          this.options.delayMs,
          message.stateMs,
        )
        if (this.#predictor) this.#predictor.reconnected()
        else if (this.predict && message.tickRate)
          this.#predictor = new Predictor(
            this.predict,
            message.me,
            message.tickRate,
            message.interpolate,
          )
        break
      case 'f':
        this.#setState(message.s, message.g)
        break
      case 'd':
        this.#setState(applyPatch(this.state, message.p), message.g)
        break
      case 'a':
        this.#predictor?.heard(message.n, message.g)
        break
      case 'players':
        this.players = message.players
        this.spectators = message.spectators
        this.#emit('own:players', message.players)
        break
      case 'e':
        this.#event(`game:${message.n}`, message.d)
        break
      case 'p': {
        this.#trip.add(performance.now() - message.c)
        this.#pingSentAt = null
        break
      }
      case 'award':
        this.platform.awarded(message.achievement)
        this.#emit('own:award', message.achievement)
        break
      case 'draining':
        this.#emit('own:draining', { ms: message.ms })
        break
      case 'end':
        this.#finish(message.reason)
        break
      case 'refused':
        break
    }
  }

  #setState(state: object, at: number): void {
    this.state = state
    this.#interpolator.push(state, at, performance.now())
    this.#predictor?.push(state, at)
    this.#emit('own:state', state)
  }

  #pingSentAt: number | null = null
  #pingChecks = 0

  #startPing(socket: WebSocket): void {
    this.#stopPing()
    this.#trip.reset()
    const ping = () => {
      const { hurries } = this.#trip
      this.#ping = setTimeout(ping, this.#trip.ask())
      const now = performance.now()
      if (this.#pingSentAt === null || hurries) this.#write({ t: 'p', c: now })
      if (this.#pingSentAt === null) {
        this.#pingSentAt = now
        this.#pingChecks = 0
        return
      }
      // Timers of a hidden tab run rarely, so time alone proves nothing: the
      // answer must also be missing at several checks.
      if (now - this.#pingSentAt < DEAD_MS || ++this.#pingChecks < 3) return
      this.#socket = null
      socket.close()
      this.#lost()
    }
    this.#pingSentAt = null
    ping()
  }

  #stopPing(): void {
    if (this.#ping) clearTimeout(this.#ping)
    this.#ping = null
  }

  #lost(): void {
    this.connected = false
    this.#stopPing()
    if (this.#over) return
    this.#lostAt = Date.now()
    this.#emit('own:disconnected', undefined)
    this.#return(100)
  }

  #return(waitMs: number): void {
    this.#retry = setTimeout(() => {
      this.#open().then(
        () => {
          if (this.#over) return
          this.#emit('own:reconnected', undefined)
        },
        (error: JoinError) => {
          if (this.#over) return
          // The room sleeps, and only the new version may wake it.
          if (error.code === 'draining') this.#release = null
          // Refused means the server is there and the match is not.
          const again = error.code === 'network' || error.code === 'draining'
          const over = !again || Date.now() - this.#lostAt > RETURN_MS
          if (over) this.#finish(error.code === 'kicked' ? 'kicked' : 'lost')
          else this.#return(Math.min(waitMs * 2, 3_000))
        },
      )
    }, waitMs)
  }

  #finish(reason: EndReason): void {
    if (this.#over) return
    this.#over = true
    this.connected = false
    this.#stopPing()
    if (this.#retry) clearTimeout(this.#retry)
    if (this.#joined && !this.wanted.watch) this.platform.left()
    const socket = this.#socket
    this.#socket = null
    // After what was just written has been sent.
    socket?.close(1000)
    // What happened last is told before the end; who left hears no more.
    if (reason === 'left') this.#events = []
    while (this.#events.length > 0) this.#nextEvent()
    this.#emit('own:end', reason)
  }
}
