// A running room without a network, a database or a clock of its own: whoever
// owns it calls `step()`. The server and `gamerstack/testing` run the same one.
import type {
  Achievement,
  AnyRoom,
  Leaderboard,
  Player,
  PlayerData,
  Room,
} from './game.ts'
import type { EndReason, PlayerInfo, ServerMessage } from './protocol.ts'

import { advance, cloneState } from './patch.ts'

/** What a room remembers about a player, loaded before they join. */
export type PlayerRecords = {
  load<T>(data: PlayerData<T>): T
  save<T>(data: PlayerData<T>, value: T): void
  score(board: Leaderboard, value: number): void
}

export type RoomSink = {
  /** False when the client reads slower than it is sent to. */
  send(playerId: string, json: string): boolean
  /** `room.kick()`: whoever owns the room lets the player leave. */
  kick(playerId: string): void
  /** Sees every `room.send()`; the message itself goes through `send`. */
  event?(to: string, event: string, data: unknown): void
  /** `room.award()`. Throws for one the game does not register. */
  award?(playerId: string, achievement: Achievement): void
  ended(reason: EndReason): void
  error(error: unknown, where: string): void
}

/** A room nobody is in, as plain data. */
export type SavedRoom = {
  state: object
  hidden?: unknown
  tick: number
  time: number
  locked: boolean
  /** Who was in it: they may return to a locked room. */
  known: string[]
  banned: string[]
}

type Entry = {
  /** Sees everything and is nobody: no handler hears of a spectator. */
  watching: boolean
  player: { id: string; name: string; connected: boolean }
  inputs: { value: unknown; n: number }[]
  /** The number of the last input handled, and the one the client knows of. */
  heard: number
  told: number
  /** `full` waits for a snapshot; `paused` gets nothing until it caught up. */
  sync: 'full' | 'patch' | 'paused'
  /** With `view`: what this player was sent last. */
  sent: object | null
  /** Messages waiting to leave together in one frame. */
  outbox: string[]
}

const MAX_QUEUED_INPUTS = 240
const MAX_FAILED_TICKS = 3
/** Events kept for a client that is not reading. */
const MAX_WAITING = 20
const DEFAULT_SEND_RATE = 20
/** Players a sleeping room remembers; a world may have had thousands. */
const MAX_KNOWN = 500

/** mulberry32: small, fast and the same everywhere. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What an older version saved; fields it did not have start as new. */
function restored<T>(fresh: T, saved: unknown): T {
  if (saved === undefined) return fresh
  return isRecord(fresh) && isRecord(saved)
    ? ({ ...fresh, ...saved } as T)
    : (saved as T)
}

export class RoomInstance {
  readonly id: string
  readonly type: string
  readonly code: string | null
  readonly definition: AnyRoom
  readonly state: object
  readonly hidden: unknown
  locked = false
  #sink: RoomSink
  #entries = new Map<string, Entry>()
  #records = new WeakMap<Player, PlayerRecords>()
  #sent: object = {}
  #tick = 0
  #known: Set<string>
  #banned: Set<string>
  #kicked: string[] = []
  #elapsed: () => number
  #sendRate: number
  #failedTicks = 0
  #ended: EndReason | null = null
  /** `end()` called by a handler takes effect when the handler is done. */
  #ending = false
  #depth = 0
  #room: Room

  constructor(options: {
    id: string
    type: string
    code?: string | null
    definition: AnyRoom
    seed: number
    sink: RoomSink
    /** Time since the room opened, for turn-based rooms. */
    elapsed: () => number
    /** The room as it fell asleep. */
    saved?: SavedRoom
  }) {
    this.id = options.id
    this.type = options.type
    this.code = options.code ?? null
    this.definition = options.definition
    this.#sink = options.sink
    const { saved } = options
    this.#elapsed = saved
      ? () => saved.time + options.elapsed()
      : options.elapsed
    this.#tick = saved?.tick ?? 0
    this.locked = saved?.locked ?? false
    this.#known = new Set(saved?.known)
    this.#banned = new Set(saved?.banned)
    const { tickRate } = options.definition
    this.#sendRate = Math.min(
      options.definition.sendRate ?? DEFAULT_SEND_RATE,
      tickRate ?? Infinity,
    )
    this.state = restored(options.definition.state() as object, saved?.state)
    cloneState(this.state)
    this.hidden = restored(
      options.definition.hidden?.() as unknown,
      saved?.hidden,
    )
    // Told when the room opens, not when it is to be saved.
    if (options.definition.sleep) cloneState(this.hidden, 'hidden')

    const players = () => this.players
    const tick = () => this.#tick
    const time = () => this.time
    const random = seededRandom(options.seed)
    this.#room = {
      id: this.id,
      code: this.code,
      get players() {
        return players()
      },
      get tick() {
        return tick()
      },
      get time() {
        return time()
      },
      random,
      send: (to, event, data) => this.#event(to, event, data),
      lock: () => void (this.locked = true),
      unlock: () => void (this.locked = false),
      end: () => {
        this.#ending = true
        if (this.#depth === 0) this.close('ended')
      },
      kick: ({ id }) => {
        this.#banned.add(id)
        this.#kicked.push(id)
        if (this.#depth === 0) this.#settle()
      },
      score: (board, player, value) => {
        if (!Number.isFinite(value))
          throw new TypeError(`[gamerstack] ${value} is not a score`)
        this.#recordsOf(player).score(board, value)
      },
      award: (achievement, player) => {
        // Of somebody who has been here, as with a score.
        this.#recordsOf(player)
        this.#sink.award?.(player.id, achievement)
      },
      load: (data, player) => this.#recordsOf(player).load(data),
      save: (data, player, value) => this.#recordsOf(player).save(data, value),
    }
  }

  get players(): readonly Player[] {
    const players: Player[] = []
    for (const { watching, player } of this.#entries.values())
      if (!watching) players.push(player)
    return players
  }

  get size(): number {
    return this.#entries.size - this.spectators
  }

  get spectators(): number {
    let count = 0
    for (const { watching } of this.#entries.values()) if (watching) count++
    return count
  }

  get ended(): boolean {
    return this.#ended !== null
  }

  get time(): number {
    const { tickRate } = this.definition
    return tickRate ? (this.#tick * 1_000) / tickRate : this.#elapsed()
  }

  /** The longest time between two states while something moves, ms. */
  get stateMs(): number | null {
    const { tickRate } = this.definition
    if (!tickRate) return null
    return (Math.ceil(tickRate / this.#sendRate) * 1_000) / tickRate
  }

  has(playerId: string): boolean {
    return this.#entries.has(playerId)
  }

  /** Was in this room before; a locked one lets them in. */
  knows(playerId: string): boolean {
    return this.#known.has(playerId)
  }

  isBanned(playerId: string): boolean {
    return this.#banned.has(playerId)
  }

  /** What `saved` takes. Throws when the game keeps more than plain data. */
  snapshot(): SavedRoom {
    return {
      state: cloneState(this.state),
      hidden: cloneState(this.hidden, 'hidden'),
      tick: this.#tick,
      time: this.time,
      locked: this.locked,
      known: [...this.#known],
      banned: [...this.#banned],
    }
  }

  /** Once, before anybody joins a room that was saved. */
  wake(away: number): void {
    this.#handle('onWake', { away })
    this.#settle()
  }

  /** It is saved and goes on elsewhere: nothing happens here any more. */
  retire(): void {
    // For whoever still watches.
    this.broadcast({ t: 'end', reason: 'ended' })
    this.#ended ??= 'shutdown'
  }

  /** Shows the room to somebody who has no part in it. */
  watch(id: string): void {
    this.#enter({ id, name: '' }, true)
    this.#sendPlayers()
    this.#flush()
    this.#deliver()
  }

  join(who: { id: string; name: string }, records: PlayerRecords): Player {
    const entry = this.#enter(who, false)
    this.#records.set(entry.player, records)
    if (this.definition.sleep) {
      this.#known.delete(who.id)
      this.#known.add(who.id)
      for (const id of this.#known) {
        if (this.#known.size <= MAX_KNOWN) break
        this.#known.delete(id)
      }
    }
    this.#handle('onJoin', { player: entry.player })
    this.#sendPlayers()
    this.#flush()
    this.#deliver()
    this.#settle()
    return entry.player
  }

  #enter(who: { id: string; name: string }, watching: boolean): Entry {
    const entry: Entry = {
      watching,
      player: { id: who.id, name: who.name, connected: true },
      inputs: [],
      heard: 0,
      told: 0,
      sync: 'full',
      sent: null,
      outbox: [],
    }
    this.#entries.set(who.id, entry)
    return entry
  }

  leave(playerId: string): void {
    const entry = this.#entries.get(playerId)
    if (!entry) return
    this.#entries.delete(playerId)
    entry.player.connected = false
    if (!entry.watching) this.#handle('onLeave', { player: entry.player })
    this.#sendPlayers()
    if (!this.definition.tickRate) this.#flush()
    this.#deliver()
    this.#settle()
  }

  setConnected(playerId: string, connected: boolean): void {
    const entry = this.#entries.get(playerId)
    if (!entry) return
    entry.player.connected = connected
    entry.sync = connected ? 'full' : 'paused'
    entry.outbox = []
    // Another page of the same player counts its inputs from the start.
    entry.heard = entry.told = 0
    for (const input of entry.inputs) input.n = 0
    this.#sendPlayers()
    if (connected) this.#flush()
    this.#deliver()
  }

  /** The client read everything it was sent: start again from a snapshot. */
  caughtUp(playerId: string): void {
    const entry = this.#entries.get(playerId)
    if (entry?.sync !== 'paused' || !entry.player.connected) return
    entry.sync = 'full'
    if (this.definition.tickRate) return
    this.#flush()
    this.#deliver()
  }

  /**
   * False when the input does not match the schema or the queue is full. `n` is
   * the client's number of it, which goes back with the state it is in.
   */
  input(playerId: string, value: unknown, n = 0): boolean {
    const entry = this.#entries.get(playerId)
    if (!entry || entry.watching || this.ended) return false
    const result = this.definition.input['~standard'].validate(value)
    if (result instanceof Promise)
      throw new Error('[gamerstack] an input schema cannot be asynchronous')
    if (result.issues) return false
    if (this.definition.tickRate) {
      if (entry.inputs.length >= MAX_QUEUED_INPUTS) return false
      entry.inputs.push({ value: result.value, n })
      return true
    }
    this.#handle('onInput', { player: entry.player, input: result.value })
    this.#flush()
    this.#deliver()
    this.#settle()
    return true
  }

  /** One tick of a room with a `tickRate`. */
  step(): void {
    const { tickRate, tick } = this.definition
    if (!tickRate || this.ended) return
    this.#tick++
    let ok = true
    for (const entry of this.#entries.values()) {
      if (entry.inputs.length === 0) continue
      const inputs = entry.inputs
      entry.inputs = []
      for (const { value, n } of inputs) {
        this.#handle('onInput', { player: entry.player, input: value })
        entry.heard = Math.max(entry.heard, n)
      }
    }
    if (tick) ok = this.#handle('tick', { dt: 1 / tickRate })
    const slot = (n: number) => Math.floor((n * this.#sendRate) / tickRate)
    // Events wait for the state they belong to: one frame instead of many.
    if (slot(this.#tick) > slot(this.#tick - 1)) {
      ok = this.#flush() && ok
      this.#deliver()
    }
    this.#failedTicks = ok ? 0 : this.#failedTicks + 1
    if (this.#failedTicks >= MAX_FAILED_TICKS) this.close('error')
    this.#settle()
  }

  close(reason: EndReason): void {
    if (this.#ended) return
    // The last state, so the client can show the final score.
    if (reason === 'ended') this.#flush()
    this.#ended = reason
    this.broadcast({ t: 'end', reason })
    this.#sink.ended(reason)
  }

  broadcast(message: ServerMessage): void {
    this.#broadcast(JSON.stringify(message))
    this.#deliver()
  }

  #recordsOf(player: Player): PlayerRecords {
    const records = this.#records.get(player)
    if (!records)
      throw new Error(`[gamerstack] ${player.id} never joined room ${this.id}`)
    return records
  }

  #settle(): void {
    while (this.#kicked.length > 0 && !this.ended) {
      const id = this.#kicked.shift()!
      const entry = this.#entries.get(id)
      if (!entry) continue
      this.#queue(entry, JSON.stringify({ t: 'end', reason: 'kicked' }))
      this.#deliver()
      this.#sink.kick(id)
    }
    if (this.#ending) this.close('ended')
  }

  /** Runs a handler of the game. An error in it never leaves the room. */
  #handle(
    name: 'onJoin' | 'onLeave' | 'onInput' | 'onWake' | 'tick',
    extra: Record<string, unknown>,
  ): boolean {
    this.#depth++
    try {
      this.definition[name]?.({
        state: this.state,
        hidden: this.hidden,
        room: this.#room,
        ...extra,
      } as never)
      return true
    } catch (error) {
      this.#sink.error(error, `${this.type}.${name}`)
      return false
    } finally {
      this.#depth--
    }
  }

  #flush(): boolean {
    if (this.ended) return true
    try {
      if (this.definition.view) this.#flushViews()
      else this.#flushShared()
      this.#acknowledge()
      return true
    } catch (error) {
      // `sent` may be half updated; everyone starts again from a snapshot.
      for (const entry of this.#entries.values())
        if (entry.sync === 'patch') entry.sync = 'full'
      this.#sink.error(error, `${this.type}.state`)
      return false
    }
  }

  #flushShared(): void {
    const patch = advance(this.#sent, this.state)
    const g = this.time
    let full: string | undefined
    let changes: string | undefined
    for (const entry of this.#entries.values()) {
      if (entry.sync === 'full')
        this.#sync(
          entry,
          (full ??= JSON.stringify({
            t: 'f',
            g,
            s: this.#sent,
          } satisfies ServerMessage)),
        )
      else if (entry.sync === 'patch' && patch)
        this.#sync(
          entry,
          (changes ??= JSON.stringify({
            t: 'd',
            g,
            p: patch,
          } satisfies ServerMessage)),
        )
    }
  }

  #flushViews(): void {
    const g = this.time
    for (const entry of this.#entries.values()) {
      if (entry.sync === 'paused') continue
      const view = this.definition.view!({
        state: this.state,
        hidden: this.hidden,
        room: this.#room,
        player: entry.player,
      })
      if (entry.sync === 'full' || !entry.sent) {
        const s = (entry.sent = cloneState(view as object, 'view'))
        this.#sync(
          entry,
          JSON.stringify({ t: 'f', g, s } satisfies ServerMessage),
        )
        continue
      }
      const patch = advance(entry.sent, view as object, 'view')
      if (patch)
        this.#sync(
          entry,
          JSON.stringify({ t: 'd', g, p: patch } satisfies ServerMessage),
        )
    }
  }

  /** Tells who counts their inputs which of them this state knows. */
  #acknowledge(): void {
    for (const entry of this.#entries.values()) {
      if (entry.sync !== 'patch' || entry.told === entry.heard) continue
      entry.told = entry.heard
      entry.outbox.push(
        JSON.stringify({
          t: 'a',
          g: this.time,
          n: entry.heard,
        } satisfies ServerMessage),
      )
    }
  }

  #sync(entry: Entry, json: string): void {
    entry.sync = 'patch'
    entry.outbox.push(json)
  }

  /** Sends what has gathered: one message as it is, several as an array. */
  #deliver(): void {
    for (const entry of this.#entries.values()) {
      const { outbox, player } = entry
      if (outbox.length === 0) continue
      // Waits until the client has read what it has, unless this is the end.
      if (entry.sync === 'paused' && player.connected && !this.ended) continue
      entry.outbox = []
      if (!player.connected) continue
      const json = outbox.length === 1 ? outbox[0]! : `[${outbox.join(',')}]`
      if (!this.#sink.send(player.id, json)) entry.sync = 'paused'
    }
  }

  #event(to: Player | 'all', event: string, data: unknown): void {
    this.#sink.event?.(to === 'all' ? to : to.id, event, data)
    const json = JSON.stringify({
      t: 'e',
      n: event,
      ...(data === undefined ? {} : { d: data }),
    } satisfies ServerMessage)
    if (to === 'all') this.#broadcast(json)
    else this.#queue(this.#entries.get(to.id), json)
  }

  #sendPlayers(): void {
    if (this.ended) return
    const players: PlayerInfo[] = this.players.map(
      ({ id, name, connected }) => ({ id, name, connected }),
    )
    this.#broadcast(
      JSON.stringify({
        t: 'players',
        players,
        spectators: this.spectators,
      } satisfies ServerMessage),
    )
  }

  #queue(entry: Entry | undefined, json: string): void {
    if (!entry?.player.connected) return
    // A client that does not read misses events; its state comes later whole.
    if (entry.sync === 'paused' && entry.outbox.length >= MAX_WAITING) return
    entry.outbox.push(json)
  }

  #broadcast(json: string): void {
    for (const entry of this.#entries.values()) this.#queue(entry, json)
  }
}
