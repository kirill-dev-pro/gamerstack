// The rooms of one process: who joins which, who may come back, when a room
// is over. Knows connections only as something to send to and close.
import type { Game, Player } from './game.ts'
import type {
  ClientMessage,
  EndReason,
  Hello,
  RefusalCode,
  ServerMessage,
} from './protocol.ts'
import type { Records } from './records.ts'
import type { PlayerRecords } from './room-instance.ts'

import { cleanName, issueToken, newPlayerId, readToken } from './identity.ts'
import { CLOSE, PROTOCOL_VERSION } from './protocol.ts'
import { RoomInstance } from './room-instance.ts'
import { type Clock, Scheduler, systemClock } from './scheduler.ts'
import { GameStats } from './stats.ts'

export type Connection = {
  /** False when the client reads slower than it is sent to. */
  send(json: string): boolean
  close(code: number, reason: string): void
}

export type HostLimits = {
  maxRooms: number
  /** How long a lost player keeps their place. */
  reconnectMs: number
  /** How long an empty room stays open. */
  emptyMs: number
  /** How long a client may stay behind before it is disconnected. */
  slowMs: number
  /** Inputs a second from one player. */
  inputRate: number
}

export const DEFAULT_LIMITS: HostLimits = {
  maxRooms: 200,
  reconnectMs: 20_000,
  emptyMs: 30_000,
  slowMs: 10_000,
  inputRate: 60,
}

type Seat = {
  connection: Connection | null
  /** Gives the place away when the player does not return. */
  cancelLeave: (() => void) | null
  cancelSlow: (() => void) | null
}

type OpenRoom = {
  instance: RoomInstance
  seats: Map<string, Seat>
  stopTicking: () => void
  cancelEmpty: (() => void) | null
}

/** Codes are read aloud and typed: no letters that look or sound alike. */
const CODE_LETTERS = 'ACDEFHJKMNPRTUVWXY'
const NO_RECORDS: PlayerRecords = {
  load: (data) => data.initial(),
  save: () => refuseUnregistered('data'),
  score: () => refuseUnregistered('leaderboards'),
}

function refuseUnregistered(option: string): never {
  throw new Error(`[gamerstack] register it in gamerstack({ ${option} }) first`)
}

class Refused extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
  ) {
    super(message)
  }
}

export class GameHost {
  readonly stats = new GameStats()
  /** What is running now; the watchdog names it when a tick never ends. */
  onEnter: (roomType: string) => void = () => {}
  /** Called when the last room closes while draining. */
  onDrained: () => void = () => {}
  #rooms = new Map<string, OpenRoom>()
  #scheduler: Scheduler
  #clock: Clock
  #limits: HostLimits
  #draining = false

  constructor(
    private readonly options: {
      game: Game
      secret: string
      release: string
      records?: Records | null
      limits?: Partial<HostLimits>
      clock?: Clock
      onError?: (error: unknown, where: string) => void
    },
  ) {
    this.#clock = options.clock ?? systemClock
    this.#limits = { ...DEFAULT_LIMITS, ...options.limits }
    this.#scheduler = new Scheduler(this.#clock, {
      onTick: (late) => this.stats.tickLate.record(late),
      onDropped: (ticks) => void (this.stats.ticksDropped += ticks),
    })
  }

  get draining(): boolean {
    return this.#draining
  }

  summary(): { rooms: number; players: number } {
    let players = 0
    for (const room of this.#rooms.values()) players += room.instance.size
    return { rooms: this.#rooms.size, players }
  }

  /** Rooms and players by kind of room, the kinds nobody plays included. */
  census(): Map<string, { rooms: number; players: number }> {
    const census = new Map(
      Object.keys(this.options.game.rooms).map((type) => [
        type,
        { rooms: 0, players: 0 },
      ]),
    )
    for (const { instance } of this.#rooms.values()) {
      const entry = census.get(instance.type)!
      entry.rooms++
      entry.players += instance.size
    }
    return census
  }

  /** One connection. Every message it receives goes to `message`. */
  connect(connection: Connection): Session {
    return new Session(this, connection)
  }

  /** Takes no new players; matches already running go on. */
  drain(ms: number): void {
    if (this.#draining) return
    this.#draining = true
    for (const room of this.#rooms.values()) {
      if (room.instance.size === 0) room.instance.close('shutdown')
      else room.instance.broadcast({ t: 'draining', ms })
    }
    if (this.#rooms.size === 0) this.onDrained()
  }

  closeAll(reason: EndReason = 'shutdown'): void {
    for (const room of this.#rooms.values()) room.instance.close(reason)
    this.#scheduler.stop()
  }

  reportError(error: unknown, where: string): void {
    this.stats.errors++
    if (this.options.onError) this.options.onError(error, where)
    else console.error(`[gamerstack] error in ${where}:`, error)
  }

  /** @internal */
  async enter(
    hello: Hello,
    connection: Connection,
    stillOpen: () => boolean,
  ): Promise<{ room: OpenRoom; playerId: string } | null> {
    try {
      if (hello.v !== PROTOCOL_VERSION)
        throw new Refused('bad_request', 'This page is out of date: reload it.')
      const id = readToken(this.options.secret, hello.token) ?? newPlayerId()
      if (typeof hello.resume === 'string')
        return this.#resume(hello.resume, id, connection)
      const room = await this.#join(hello, id, connection, stillOpen)
      return room && { room, playerId: id }
    } catch (error) {
      if (!(error instanceof Refused)) throw error
      connection.send(
        JSON.stringify({
          t: 'refused',
          code: error.code,
          message: error.message,
        } satisfies ServerMessage),
      )
      connection.close(CLOSE.refused, error.code)
      return null
    }
  }

  #resume(roomId: string, playerId: string, connection: Connection) {
    const room = this.#rooms.get(roomId)
    if (!room?.instance.has(playerId))
      throw new Refused('gone', 'This match is over.')
    this.stats.reconnects++
    this.#sit(room, playerId, connection)
    return { room, playerId }
  }

  async #join(
    hello: Hello,
    id: string,
    connection: Connection,
    stillOpen: () => boolean,
  ): Promise<OpenRoom | null> {
    const type = hello.room
    if (
      typeof type !== 'string' ||
      !Object.hasOwn(this.options.game.rooms, type)
    )
      throw new Refused('no_room', 'There is no such room.')
    this.#refuseWhenDraining()
    const player = { id, name: cleanName(hello.name, id) }
    let records = NO_RECORDS
    if (this.options.records) {
      try {
        records = await this.options.records.open(player)
      } catch (error) {
        this.reportError(error, 'records.open')
        throw new Refused('storage', 'Saved data is unavailable. Try again.')
      }
      if (!stillOpen()) return null
      this.#refuseWhenDraining()
    }
    const room = this.#find(type, hello, id)
    const { instance } = room
    room.cancelEmpty?.()
    room.cancelEmpty = null
    if (instance.has(id)) {
      this.#sit(room, id, connection)
      return room
    }
    // The seat comes first: joining already sends to it.
    room.seats.set(id, { connection, cancelLeave: null, cancelSlow: null })
    this.#welcome(room, id, connection)
    this.onEnter(type)
    instance.join(player, records)
    return room
  }

  #refuseWhenDraining(): void {
    if (this.#draining)
      throw new Refused('draining', 'A new version is starting. Try again.')
  }

  #find(type: string, hello: Hello, playerId: string): OpenRoom {
    const rooms = [...this.#rooms.values()].filter(
      ({ instance }) => instance.type === type,
    )
    if (typeof hello.code === 'string') {
      const code = hello.code.trim().toUpperCase()
      const room = rooms.find(({ instance }) => instance.code === code)
      if (!room)
        throw new Refused('no_room', 'There is no room with this code.')
      if (!room.instance.has(playerId) && !hasPlace(room))
        throw new Refused('full', 'This room is full.')
      return room
    }
    if (!hello.private) {
      const open = rooms.filter(({ instance }) => instance.code === null)
      const room =
        open.find(({ instance }) => instance.has(playerId)) ??
        open.find(hasPlace)
      if (room) return room
    }
    return this.#open(type, Boolean(hello.private))
  }

  #open(type: string, isPrivate: boolean): OpenRoom {
    if (this.#rooms.size >= this.#limits.maxRooms)
      throw new Refused('full', 'All rooms are taken. Try again later.')
    const id = `r_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`
    const opened = this.#clock.now()
    const seats = new Map<string, Seat>()
    const definition = this.options.game.rooms[type]!
    const instance = new RoomInstance({
      id,
      type,
      code: isPrivate ? this.#newCode() : null,
      definition,
      seed: crypto.getRandomValues(new Uint32Array(1))[0]!,
      elapsed: () => this.#clock.now() - opened,
      sink: {
        send: (playerId, json) => this.#send(id, playerId, json),
        ended: (reason) => this.#close(id, reason),
        error: (error, where) => this.reportError(error, where),
      },
    })
    const stopTicking = definition.tickRate
      ? this.#scheduler.add(definition.tickRate, () => {
          this.onEnter(type)
          const started = this.#clock.now()
          instance.step()
          this.stats.tickDuration.record(this.#clock.now() - started)
        })
      : () => {}
    const room: OpenRoom = { instance, seats, stopTicking, cancelEmpty: null }
    this.#rooms.set(id, room)
    return room
  }

  #newCode(): string {
    for (;;) {
      const code = [...crypto.getRandomValues(new Uint8Array(5))]
        .map((byte) => CODE_LETTERS[byte % CODE_LETTERS.length])
        .join('')
      if (![...this.#rooms.values()].some((r) => r.instance.code === code))
        return code
    }
  }

  #welcome(room: OpenRoom, playerId: string, connection: Connection): void {
    const { instance } = room
    const json = JSON.stringify({
      t: 'welcome',
      token: issueToken(this.options.secret, playerId),
      me: playerId,
      release: this.options.release,
      room: { id: instance.id, type: instance.type, code: instance.code },
      interpolate: instance.definition.interpolate ?? {},
      tickRate: instance.definition.tickRate ?? null,
    } satisfies ServerMessage)
    this.stats.bytesOut += json.length
    connection.send(json)
  }

  /** Puts a connection on a place that is already the player's. */
  #sit(room: OpenRoom, playerId: string, connection: Connection): void {
    const seat = room.seats.get(playerId)!
    const previous = seat.connection
    seat.cancelLeave?.()
    seat.cancelSlow?.()
    seat.cancelLeave = seat.cancelSlow = null
    seat.connection = connection
    if (previous) {
      previous.send(
        JSON.stringify({
          t: 'end',
          reason: 'replaced',
        } satisfies ServerMessage),
      )
      previous.close(CLOSE.replaced, 'replaced')
    }
    this.#welcome(room, playerId, connection)
    room.instance.setConnected(playerId, true)
  }

  #send(roomId: string, playerId: string, json: string): boolean {
    const seat = this.#rooms.get(roomId)?.seats.get(playerId)
    const connection = seat?.connection
    if (!connection) return true
    this.stats.bytesOut += json.length
    if (connection.send(json)) return true
    seat.cancelSlow ??= this.#clock.after(this.#limits.slowMs, () => {
      seat.cancelSlow = null
      if (seat.connection === connection)
        connection.close(CLOSE.tooSlow, 'too slow')
    })
    return false
  }

  /** @internal The client read everything it was sent. */
  drained(room: OpenRoom, playerId: string, connection: Connection): void {
    const seat = room.seats.get(playerId)
    if (seat?.connection !== connection || !seat.cancelSlow) return
    seat.cancelSlow()
    seat.cancelSlow = null
    this.stats.resyncs++
    room.instance.caughtUp(playerId)
  }

  /** @internal */
  lost(room: OpenRoom, playerId: string, connection: Connection): void {
    const seat = room.seats.get(playerId)
    if (seat?.connection !== connection || room.instance.ended) return
    seat.connection = null
    seat.cancelSlow?.()
    seat.cancelSlow = null
    room.instance.setConnected(playerId, false)
    seat.cancelLeave = this.#clock.after(this.#limits.reconnectMs, () =>
      this.leave(room, playerId),
    )
  }

  /** @internal */
  leave(room: OpenRoom, playerId: string): void {
    const seat = room.seats.get(playerId)
    if (!seat) return
    seat.cancelLeave?.()
    seat.cancelSlow?.()
    room.seats.delete(playerId)
    this.onEnter(room.instance.type)
    room.instance.leave(playerId)
    if (room.instance.ended || room.instance.size > 0) return
    if (this.#draining) return room.instance.close('shutdown')
    room.cancelEmpty = this.#clock.after(this.#limits.emptyMs, () =>
      room.instance.close('ended'),
    )
  }

  /** @internal */
  input(room: OpenRoom, playerId: string, value: unknown, n?: unknown): void {
    this.onEnter(room.instance.type)
    this.stats.inputs++
    const number = Number.isSafeInteger(n) ? (n as number) : 0
    if (!room.instance.input(playerId, value, number))
      this.stats.inputsRejected++
  }

  get inputRate(): number {
    return this.#limits.inputRate
  }

  now(): number {
    return this.#clock.now()
  }

  #close(id: string, reason: EndReason): void {
    const room = this.#rooms.get(id)
    if (!room) return
    this.#rooms.delete(id)
    room.stopTicking()
    room.cancelEmpty?.()
    for (const seat of room.seats.values()) {
      seat.cancelLeave?.()
      seat.cancelSlow?.()
      seat.connection?.close(CLOSE.ended, reason)
    }
    if (this.#draining && this.#rooms.size === 0) this.onDrained()
  }
}

function hasPlace({ instance }: OpenRoom): boolean {
  return (
    !instance.locked &&
    !instance.ended &&
    instance.size < instance.definition.maxPlayers
  )
}

/** One connection's way through the host: hello, a room, goodbye. */
export class Session {
  #host: GameHost
  #connection: Connection
  #place: { room: OpenRoom; playerId: string } | null = null
  #greeted = false
  #closed = false
  #allowance: number
  #refilledAt: number

  constructor(host: GameHost, connection: Connection) {
    this.#host = host
    this.#connection = connection
    this.#allowance = host.inputRate
    this.#refilledAt = host.now()
  }

  get greeted(): boolean {
    return this.#greeted
  }

  get player(): Player | undefined {
    const place = this.#place
    return place?.room.instance.players.find(({ id }) => id === place.playerId)
  }

  async message(text: string): Promise<void> {
    let message: ClientMessage
    try {
      message = JSON.parse(text) as ClientMessage
      if (typeof message !== 'object' || message === null) throw new Error()
    } catch {
      return this.#bad()
    }
    if (message.t === 'hello') {
      if (this.#greeted) return this.#bad()
      this.#greeted = true
      const place = await this.#host.enter(
        message,
        this.#connection,
        () => !this.#closed,
      )
      this.#place = place
      if (this.#closed && place) this.#lost()
      return
    }
    if (message.t === 'p') {
      this.#connection.send(
        JSON.stringify({
          t: 'p',
          c: Number(message.c),
        } satisfies ServerMessage),
      )
      return
    }
    const place = this.#place
    if (!place) return this.#greeted ? undefined : this.#bad()
    if (message.t === 'i') {
      if (this.#allowed())
        this.#host.input(place.room, place.playerId, message.d, message.n)
      else this.#host.stats.inputsRejected++
    } else if (message.t === 'leave') {
      this.#place = null
      this.#host.leave(place.room, place.playerId)
      this.#connection.close(CLOSE.ended, 'left')
    } else this.#bad()
  }

  drained(): void {
    if (this.#place)
      this.#host.drained(
        this.#place.room,
        this.#place.playerId,
        this.#connection,
      )
  }

  closed(): void {
    if (this.#closed) return
    this.#closed = true
    this.#lost()
  }

  #lost(): void {
    if (!this.#place) return
    this.#host.lost(this.#place.room, this.#place.playerId, this.#connection)
    this.#place = null
  }

  #bad(): void {
    this.#connection.close(CLOSE.badMessage, 'bad message')
  }

  /** A second's worth of inputs may come at once, not more. */
  #allowed(): boolean {
    const now = this.#host.now()
    const rate = this.#host.inputRate
    this.#allowance = Math.min(
      rate,
      this.#allowance + ((now - this.#refilledAt) * rate) / 1_000,
    )
    this.#refilledAt = now
    if (this.#allowance < 1) return false
    this.#allowance--
    return true
  }
}
