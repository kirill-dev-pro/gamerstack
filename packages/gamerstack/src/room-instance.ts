// A running room without a network, a database or a clock of its own: whoever
// owns it calls `step()`. The server and `gamerstack/testing` run the same one.
import type { AnyRoom, Leaderboard, Player, PlayerData, Room } from './game.ts'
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
  /** Sees every `room.send()`; the message itself goes through `send`. */
  event?(to: string, event: string, data: unknown): void
  ended(reason: EndReason): void
  error(error: unknown, where: string): void
}

type Entry = {
  player: { id: string; name: string; connected: boolean }
  inputs: unknown[]
  /** `full` waits for a snapshot; `paused` gets nothing until it caught up. */
  sync: 'full' | 'patch' | 'paused'
  /** With `view`: what this player was sent last. */
  sent: object | null
}

const MAX_QUEUED_INPUTS = 240
const MAX_FAILED_TICKS = 3
const DEFAULT_SEND_RATE = 20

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

export class RoomInstance {
  readonly id: string
  readonly type: string
  readonly code: string | null
  readonly definition: AnyRoom
  readonly state: object
  locked = false
  #sink: RoomSink
  #entries = new Map<string, Entry>()
  #records = new WeakMap<Player, PlayerRecords>()
  #sent: object = {}
  #tick = 0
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
  }) {
    this.id = options.id
    this.type = options.type
    this.code = options.code ?? null
    this.definition = options.definition
    this.#sink = options.sink
    this.#elapsed = options.elapsed
    const { tickRate } = options.definition
    this.#sendRate = Math.min(
      options.definition.sendRate ?? DEFAULT_SEND_RATE,
      tickRate ?? Infinity,
    )
    this.state = options.definition.state() as object
    cloneState(this.state)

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
      score: (board, player, value) => {
        if (!Number.isFinite(value))
          throw new TypeError(`[gamerstack] ${value} is not a score`)
        this.#recordsOf(player).score(board, value)
      },
      load: (data, player) => this.#recordsOf(player).load(data),
      save: (data, player, value) => this.#recordsOf(player).save(data, value),
    }
  }

  get players(): readonly Player[] {
    return [...this.#entries.values()].map((entry) => entry.player)
  }

  get size(): number {
    return this.#entries.size
  }

  get ended(): boolean {
    return this.#ended !== null
  }

  get time(): number {
    const { tickRate } = this.definition
    return tickRate ? (this.#tick * 1_000) / tickRate : this.#elapsed()
  }

  has(playerId: string): boolean {
    return this.#entries.has(playerId)
  }

  join(who: { id: string; name: string }, records: PlayerRecords): Player {
    const entry: Entry = {
      player: { id: who.id, name: who.name, connected: true },
      inputs: [],
      sync: 'full',
      sent: null,
    }
    this.#entries.set(who.id, entry)
    this.#records.set(entry.player, records)
    this.#handle('onJoin', { player: entry.player })
    this.#sendPlayers()
    this.#flush()
    this.#settle()
    return entry.player
  }

  leave(playerId: string): void {
    const entry = this.#entries.get(playerId)
    if (!entry) return
    this.#entries.delete(playerId)
    entry.player.connected = false
    this.#handle('onLeave', { player: entry.player })
    this.#sendPlayers()
    if (!this.definition.tickRate) this.#flush()
    this.#settle()
  }

  setConnected(playerId: string, connected: boolean): void {
    const entry = this.#entries.get(playerId)
    if (!entry) return
    entry.player.connected = connected
    entry.sync = connected ? 'full' : 'paused'
    this.#sendPlayers()
    if (connected) this.#flush()
  }

  /** The client read everything it was sent: start again from a snapshot. */
  caughtUp(playerId: string): void {
    const entry = this.#entries.get(playerId)
    if (entry?.sync !== 'paused' || !entry.player.connected) return
    entry.sync = 'full'
    if (!this.definition.tickRate) this.#flush()
  }

  /** False when the input does not match the schema or the queue is full. */
  input(playerId: string, value: unknown): boolean {
    const entry = this.#entries.get(playerId)
    if (!entry || this.ended) return false
    const result = this.definition.input['~standard'].validate(value)
    if (result instanceof Promise)
      throw new Error('[gamerstack] an input schema cannot be asynchronous')
    if (result.issues) return false
    if (this.definition.tickRate) {
      if (entry.inputs.length >= MAX_QUEUED_INPUTS) return false
      entry.inputs.push(result.value)
      return true
    }
    this.#handle('onInput', { player: entry.player, input: result.value })
    this.#flush()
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
      for (const input of inputs)
        this.#handle('onInput', { player: entry.player, input })
    }
    if (tick) ok = this.#handle('tick', { dt: 1 / tickRate })
    const slot = (n: number) => Math.floor((n * this.#sendRate) / tickRate)
    if (slot(this.#tick) > slot(this.#tick - 1)) ok = this.#flush() && ok
    this.#failedTicks = ok ? 0 : this.#failedTicks + 1
    if (this.#failedTicks >= MAX_FAILED_TICKS) this.close('error')
    this.#settle()
  }

  close(reason: EndReason): void {
    if (this.#ended) return
    // The last state, so the client can show the final score.
    if (reason === 'ended') this.#flush()
    this.#ended = reason
    this.#broadcast(
      JSON.stringify({ t: 'end', reason } satisfies ServerMessage),
    )
    this.#sink.ended(reason)
  }

  broadcast(message: ServerMessage): void {
    this.#broadcast(JSON.stringify(message))
  }

  #recordsOf(player: Player): PlayerRecords {
    const records = this.#records.get(player)
    if (!records)
      throw new Error(`[gamerstack] ${player.id} never joined room ${this.id}`)
    return records
  }

  #settle(): void {
    if (this.#ending) this.close('ended')
  }

  /** Runs a handler of the game. An error in it never leaves the room. */
  #handle(
    name: 'onJoin' | 'onLeave' | 'onInput' | 'tick',
    extra: Record<string, unknown>,
  ): boolean {
    this.#depth++
    try {
      this.definition[name]?.({
        state: this.state,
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
        this.#deliver(
          entry,
          (full ??= JSON.stringify({
            t: 'f',
            g,
            s: this.#sent,
          } satisfies ServerMessage)),
        )
      else if (entry.sync === 'patch' && patch)
        this.#deliver(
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
        room: this.#room,
        player: entry.player,
      })
      if (entry.sync === 'full' || !entry.sent) {
        entry.sent = cloneState(view, 'view')
        this.#deliver(
          entry,
          JSON.stringify({ t: 'f', g, s: entry.sent } satisfies ServerMessage),
        )
        continue
      }
      const patch = advance(entry.sent, view, 'view')
      if (patch)
        this.#deliver(
          entry,
          JSON.stringify({ t: 'd', g, p: patch } satisfies ServerMessage),
        )
    }
  }

  #deliver(entry: Entry, json: string): void {
    entry.sync = 'patch'
    if (!this.#sink.send(entry.player.id, json)) entry.sync = 'paused'
  }

  #event(to: Player | 'all', event: string, data: unknown): void {
    this.#sink.event?.(to === 'all' ? to : to.id, event, data)
    const json = JSON.stringify({
      t: 'e',
      n: event,
      ...(data === undefined ? {} : { d: data }),
    } satisfies ServerMessage)
    if (to === 'all') this.#broadcast(json)
    else if (this.#entries.get(to.id)?.player.connected)
      this.#sink.send(to.id, json)
  }

  #sendPlayers(): void {
    if (this.ended) return
    const players: PlayerInfo[] = this.players.map(
      ({ id, name, connected }) => ({ id, name, connected }),
    )
    this.broadcast({ t: 'players', players })
  }

  #broadcast(json: string): void {
    for (const { player } of this.#entries.values())
      if (player.connected) this.#sink.send(player.id, json)
  }
}
