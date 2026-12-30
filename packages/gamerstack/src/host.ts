// The rooms of one process: who joins which, who may come back, when a room
// is over. Knows connections only as something to send to and close.
import type { Achievement, Game, Player } from './game.ts'
import type { Account, Platform } from './platform.ts'
import type {
  ClientMessage,
  EndReason,
  Hello,
  RefusalCode,
  ServerMessage,
} from './protocol.ts'
import type { Records, RoomKey } from './records.ts'
import type { PlayerRecords, SavedRoom } from './room-instance.ts'

import {
  accountPlayerId,
  cleanName,
  issueToken,
  newPlayerId,
  readToken,
} from './identity.ts'
import { CLOSE, PROTOCOL_VERSION } from './protocol.ts'
import { RoomInstance } from './room-instance.ts'
import { type Clock, Scheduler, systemClock } from './scheduler.ts'
import { GameStats } from './stats.ts'

export type Connection = {
  /** False when the client reads slower than it is sent to. */
  send(json: string): boolean
  close(code: number, reason: string): void
  /** The host name the page has connected to. */
  host?: string | null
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

/** For writing the rooms down when the server stops; Docker waits 10 s. */
const SHUTDOWN_MS = 4_000

export type RoomListing = {
  id: string
  players: number
  maxPlayers: number
  spectators: number
  /** Whether somebody can join it now. */
  open: boolean
}

type Seat = {
  /** Set for somebody who came with a ticket of OpenVapor. */
  account: Account | null
  connection: Connection | null
  /** Gives the place away when the player does not return. */
  cancelLeave: (() => void) | null
  cancelSlow: (() => void) | null
}

type Who = { id: string; account: Account | null }

type OpenRoom = {
  instance: RoomInstance
  seats: Map<string, Seat>
  stopTicking: () => void
  cancelEmpty: (() => void) | null
  /** While it is being written down. */
  saving: Promise<void> | null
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
  /** One room is woken at a time: two friends must find the same one. */
  #waking: Promise<unknown> = Promise.resolve()
  /** Called when the last room closes while draining. */
  onDrained: () => void = () => {}
  #rooms = new Map<string, OpenRoom>()
  #achievements: Map<Achievement, string>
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
      platform?: Pick<Platform, 'verify' | 'award'> | null
      limits?: Partial<HostLimits>
      clock?: Clock
      /** The wall clock: how long a room slept. */
      today?: () => number
      onError?: (error: unknown, where: string) => void
    },
  ) {
    this.#clock = options.clock ?? systemClock
    this.#limits = { ...DEFAULT_LIMITS, ...options.limits }
    this.#achievements = new Map(
      Object.entries(options.game.achievements).map(([id, one]) => [one, id]),
    )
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

  /** The public rooms of a kind. */
  list(type: string): RoomListing[] {
    return [...this.#rooms.values()]
      .filter(
        ({ instance }) =>
          instance.type === type && instance.code === null && !instance.ended,
      )
      .map((room) => ({
        id: room.instance.id,
        players: room.instance.size,
        maxPlayers: room.instance.definition.maxPlayers,
        spectators: room.instance.spectators,
        open: hasPlace(room) && !this.#draining,
      }))
  }

  /** One connection. Every message it receives goes to `message`. */
  connect(connection: Connection): Session {
    return new Session(this, connection)
  }

  /**
   * Takes no new players; matches already running go on. Rooms that sleep are
   * given to the next version at once: they outlive any wait.
   */
  drain(ms: number): void {
    if (this.#draining) return
    this.#draining = true
    for (const room of this.#rooms.values()) {
      if (this.#sleeps(room)) void this.#handOver(room)
      else if (room.instance.size === 0) room.instance.close('shutdown')
      else room.instance.broadcast({ t: 'draining', ms })
    }
    if (this.#rooms.size === 0) this.onDrained()
  }

  closeAll(reason: EndReason = 'shutdown'): void {
    for (const room of this.#rooms.values()) room.instance.close(reason)
    this.#scheduler.stop()
  }

  /** The server stops now. Rooms that sleep are saved first. */
  async shutdown(ms = SHUTDOWN_MS): Promise<void> {
    this.#draining = true
    const saving = [...this.#rooms.values()]
      .filter((room) => this.#sleeps(room))
      .map((room) => this.#handOver(room))
    await Promise.race([Promise.all(saving), Bun.sleep(ms)])
    this.closeAll('shutdown')
  }

  /**
   * Saves a room with players in it. They are cut off without an end, and only
   * once it is saved: their pages look for it in the next process at once.
   */
  async #handOver(room: OpenRoom): Promise<void> {
    const { instance, seats } = room
    room.stopTicking()
    room.cancelEmpty?.()
    room.cancelEmpty = null
    const connections = [...seats.values()].map((seat) => {
      seat.cancelLeave?.()
      seat.cancelSlow?.()
      return seat.connection
    })
    seats.clear()
    for (const { id } of instance.players) instance.leave(id)
    if (!instance.ended) await this.#sleep(room)
    for (const connection of connections)
      connection?.close(CLOSE.restart, 'restart')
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
      const { secret, platform } = this.options
      const account =
        (await platform?.verify(hello.ticket, connection.host ?? null)) ?? null
      const id = account
        ? accountPlayerId(secret, account.id)
        : (readToken(secret, hello.token) ?? newPlayerId())
      if (account?.name) hello = { ...hello, name: account.name }
      const who = { id, account }
      if (hello.watch === true) return this.#watch(hello, who, connection)
      if (typeof hello.resume === 'string') {
        const kept = this.#resume(hello.resume, who, connection)
        if (kept) return kept
        // It fell asleep meanwhile, or the server started again.
        hello = { ...hello, id: hello.resume }
      }
      const room = await this.#join(hello, who, connection, stillOpen)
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

  #award(roomId: string, playerId: string, achievement: Achievement): void {
    const id = this.#achievements.get(achievement)
    if (id === undefined) refuseUnregistered('achievements')
    const account = this.#rooms.get(roomId)?.seats.get(playerId)?.account
    if (!account) return
    const { title, description, icon } = achievement
    this.options.platform?.award(account, id, () => {
      const json = JSON.stringify({
        t: 'award',
        achievement: { id, title, description, icon },
      } satisfies ServerMessage)
      this.#rooms.get(roomId)?.seats.get(playerId)?.connection?.send(json)
    })
  }

  #resume(roomId: string, who: Who, connection: Connection) {
    const playerId = who.id
    const room = this.#rooms.get(roomId)
    if (room?.instance.isBanned(playerId)) refuseKicked()
    if (!room?.instance.has(playerId)) {
      if (room && this.#sleeps(room)) return null
      const { rooms } = this.options.game
      if (!room && Object.values(rooms).some(({ sleep }) => sleep)) return null
      throw new Refused('gone', 'This match is over.')
    }
    this.stats.reconnects++
    this.#sit(room, who, connection)
    return { room, playerId }
  }

  /** A place to look from. It is nobody's: a second page may play. */
  #watch(hello: Hello, who: Who, connection: Connection) {
    const { id: playerId, account } = who
    this.#refuseWhenDraining()
    const wanted = hello.resume ?? hello.id
    const code = codeOf(hello)
    const room = [...this.#rooms.values()].find(
      ({ instance }) =>
        instance.type === hello.room &&
        !instance.ended &&
        (wanted !== undefined
          ? instance.id === wanted
          : code !== null
            ? instance.code === code
            : instance.code === null && instance.size > 0),
    )
    if (!room) throw new Refused('no_room', 'There is no such room to watch.')
    const { instance } = room
    if (instance.isBanned(playerId)) refuseKicked()
    const places = instance.definition.maxSpectators ?? 0
    if (places === 0)
      throw new Refused('no_room', 'This room cannot be watched.')
    if (instance.spectators >= places)
      throw new Refused('full', 'No more people can watch this room.')
    const id = `w_${newPlayerId().slice(2)}`
    room.seats.set(id, {
      account,
      connection,
      cancelLeave: null,
      cancelSlow: null,
    })
    this.#welcome(room, id, connection, playerId)
    instance.watch(id)
    return { room, playerId: id }
  }

  async #join(
    hello: Hello,
    who: Who,
    connection: Connection,
    stillOpen: () => boolean,
  ): Promise<OpenRoom | null> {
    const { id, account } = who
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
    const opensNew = hello.private && hello.id === undefined
    if (this.options.game.rooms[type]!.sleep && !opensNew) {
      try {
        await this.#wake(type, hello, id)
      } catch (error) {
        this.reportError(error, 'rooms.wake')
        throw new Refused('storage', 'The room cannot be read. Try again.')
      }
      if (!stillOpen()) return null
      this.#refuseWhenDraining()
    }
    const room = this.#find(type, hello, id)
    const { instance } = room
    room.cancelEmpty?.()
    room.cancelEmpty = null
    if (instance.has(id)) {
      this.#sit(room, who, connection)
      return room
    }
    // The seat comes first: joining already sends to it.
    room.seats.set(id, {
      account,
      connection,
      cancelLeave: null,
      cancelSlow: null,
    })
    this.#welcome(room, id, connection)
    this.onEnter(type)
    instance.join(player, records)
    return room
  }

  #refuseWhenDraining(): void {
    if (this.#draining)
      throw new Refused('draining', 'A new version is starting. Try again.')
  }

  /** The open room somebody asks for; null when there is none. */
  #present(type: string, hello: Hello, playerId: string): OpenRoom | null {
    const rooms = [...this.#rooms.values()].filter(
      ({ instance }) => instance.type === type && !instance.ended,
    )
    const code = codeOf(hello)
    if (hello.id !== undefined || code !== null)
      return (
        rooms.find(({ instance }) =>
          hello.id === undefined
            ? instance.code === code
            : instance.id === hello.id,
        ) ?? null
      )
    const open = rooms.filter(
      ({ instance }) => instance.code === null && !instance.isBanned(playerId),
    )
    return (
      open.find(({ instance }) => instance.has(playerId)) ??
      open.find((room) => hasPlace(room)) ??
      null
    )
  }

  #find(type: string, hello: Hello, playerId: string): OpenRoom {
    if (hello.private && hello.id === undefined) return this.#open(type, true)
    const room = this.#present(type, hello, playerId)
    if (hello.id === undefined && codeOf(hello) === null)
      return room ?? this.#open(type, false)
    if (!room && hello.resume !== undefined)
      throw new Refused('gone', 'This match is over.')
    if (!room)
      throw new Refused('no_room', 'There is no such room, or it is over.')
    const { instance } = room
    if (instance.isBanned(playerId)) refuseKicked()
    const returns = instance.has(playerId)
    if (!returns && !hasPlace(room, instance.knows(playerId)))
      throw new Refused('full', 'This room is full.')
    return room
  }

  /** Brings the room somebody asks for back from the database. */
  #wake(type: string, hello: Hello, playerId: string): Promise<void> {
    const wake = async () => {
      const { records } = this.options
      if (!records || this.#present(type, hello, playerId)) return
      const code = codeOf(hello)
      const key: RoomKey = {
        type,
        ...(hello.id !== undefined
          ? { id: String(hello.id) }
          : code !== null
            ? { code }
            : {}),
      }
      const row = await records.takeRoom(key)
      if (!row) return
      const room = this.#open(type, false, row)
      const today = this.options.today ?? Date.now
      room.instance.wake(Math.max(0, today() - row.at))
      // Until somebody sits down in it.
      if (!room.instance.ended) this.#emptied(room)
    }
    const woken = this.#waking.then(wake)
    this.#waking = woken.catch(() => {})
    return woken
  }

  #sleeps(room: OpenRoom): boolean {
    return Boolean(room.instance.definition.sleep && this.options.records)
  }

  /** Nobody is left: the room goes in a while. */
  #emptied(room: OpenRoom): void {
    room.cancelEmpty = this.#clock.after(this.#limits.emptyMs, () => {
      room.cancelEmpty = null
      if (this.#sleeps(room)) void this.#sleep(room)
      else room.instance.close('ended')
    })
  }

  /** Nobody is left, and this version of the game is on its way out. */
  #abandon(room: OpenRoom): void {
    if (this.#sleeps(room)) void this.#sleep(room)
    else room.instance.close('shutdown')
  }

  /** Written once at a time: a second copy could wake up as a second room. */
  #sleep(room: OpenRoom): Promise<void> {
    return (room.saving ??= this.#save(room).finally(() => {
      room.saving = null
    }))
  }

  async #save(room: OpenRoom): Promise<void> {
    const { instance } = room
    const { id, type, code } = instance
    const records = this.options.records!
    const today = this.options.today ?? Date.now
    let saved: SavedRoom
    try {
      saved = instance.snapshot()
    } catch (error) {
      // It would fail every time.
      this.reportError(error, `${type}.sleep`)
      return instance.close('error')
    }
    try {
      await records.saveRoom({ id, type, code, at: today(), room: saved })
      if (instance.size === 0 && !instance.ended) {
        instance.retire()
        this.#close(id, 'ended')
      }
      // Somebody came, or the game ended it, while it was being written.
      else await records.takeRoom({ type, id })
    } catch (error) {
      this.reportError(error, 'rooms.sleep')
      if (instance.size === 0 && !instance.ended) this.#emptied(room)
    }
  }

  #open(
    type: string,
    isPrivate: boolean,
    row?: { id: string; code: string | null; room: SavedRoom },
  ): OpenRoom {
    if (this.#rooms.size >= this.#limits.maxRooms)
      throw new Refused('full', 'All rooms are taken. Try again later.')
    const id =
      row?.id ?? `r_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`
    const opened = this.#clock.now()
    const seats = new Map<string, Seat>()
    const definition = this.options.game.rooms[type]!
    const instance = new RoomInstance({
      id,
      type,
      code: row ? row.code : isPrivate ? this.#newCode() : null,
      ...(row ? { saved: row.room } : {}),
      definition,
      seed: crypto.getRandomValues(new Uint32Array(1))[0]!,
      elapsed: () => this.#clock.now() - opened,
      sink: {
        send: (playerId, json) => this.#send(id, playerId, json),
        ended: (reason) => this.#close(id, reason),
        kick: (playerId) => this.#kick(id, playerId),
        award: (playerId, one) => this.#award(id, playerId, one),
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
    const room: OpenRoom = {
      instance,
      seats,
      stopTicking,
      cancelEmpty: null,
      saving: null,
    }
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

  #welcome(
    room: OpenRoom,
    playerId: string,
    connection: Connection,
    tokenOf = playerId,
  ): void {
    const { instance } = room
    const { tickRate = null } = instance.definition
    const json = JSON.stringify({
      t: 'welcome',
      token: issueToken(this.options.secret, tokenOf),
      account: Boolean(room.seats.get(playerId)?.account),
      me: playerId,
      release: this.options.release,
      room: { id: instance.id, type: instance.type, code: instance.code },
      interpolate: instance.definition.interpolate ?? {},
      tickRate,
      stateMs: instance.stateMs,
    } satisfies ServerMessage)
    this.stats.bytesOut += json.length
    connection.send(json)
  }

  /** Puts a connection on a place that is already the player's. */
  #sit(
    room: OpenRoom,
    { id: playerId, account }: Who,
    connection: Connection,
  ): void {
    const seat = room.seats.get(playerId)!
    // A page that returns may come without a new ticket.
    seat.account = account ?? seat.account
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
    if (!room.instance.players.some(({ id }) => id === playerId))
      return this.leave(room, playerId)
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
    // It is empty already when a spectator leaves.
    if (room.cancelEmpty) return
    if (this.#draining) this.#abandon(room)
    else this.#emptied(room)
  }

  #kick(roomId: string, playerId: string): void {
    const room = this.#rooms.get(roomId)
    const connection = room?.seats.get(playerId)?.connection
    if (room) this.leave(room, playerId)
    connection?.close(CLOSE.ended, 'kicked')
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

function codeOf(hello: Hello): string | null {
  return typeof hello.code === 'string' ? hello.code.trim().toUpperCase() : null
}

function refuseKicked(): never {
  throw new Refused('kicked', 'You were put out of this room.')
}

/** `known`: somebody who was in it before may enter a locked room. */
function hasPlace({ instance }: OpenRoom, known = false): boolean {
  return (
    (known || !instance.locked) &&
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
