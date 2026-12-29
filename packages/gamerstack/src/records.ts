// What the game remembers between matches: player data and leaderboards.
//
// A tick never waits for the database. Data is read once, before the player
// joins; writes are collected and sent together about once a second.
import type { Game, Leaderboard, Period, PlayerData } from './game.ts'
import type { PlayerRecords, SavedRoom } from './room-instance.ts'

export type ScoreRow = { playerId: string; name: string; score: number }

export type WriteBatch = {
  /** Applied at most once, however often the batch is retried. */
  id: string
  at: number
  players: { id: string; name: string }[]
  data: { name: string; playerId: string; json: string }[]
  scores: {
    board: string
    playerId: string
    value: number
    keep: Leaderboard['keep']
    order: Leaderboard['order']
  }[]
}

/** A room asleep. */
export type RoomRow = {
  id: string
  type: string
  code: string | null
  /** When it fell asleep, by the wall clock. */
  at: number
  room: SavedRoom
}
/** `id` or `code` name one room; without them it is the last public one. */
export type RoomKey = { type: string; id?: string; code?: string }

export type Store = {
  saveRoom(row: RoomRow): Promise<void>
  /** Gives the room to whoever asks first and forgets it. */
  takeRoom(key: RoomKey): Promise<RoomRow | null>
  loadData(playerId: string): Promise<Map<string, string>>
  write(batch: WriteBatch): Promise<void>
  top(
    board: string,
    order: Leaderboard['order'],
    limit: number,
  ): Promise<ScoreRow[]>
  /** Rejects when the database does not answer. */
  ping(): Promise<void>
  close(): Promise<void>
}

const DAY_MS = 24 * 60 * 60_000
/** Longer than the longest period, so a board is whole while it is asked for. */
export const KEEP_PERIODS_MS = 8 * DAY_MS

/**
 * The name scores of a period are stored under: `wins@day:2026-12-29`,
 * `wins@week:2026-12-28` for the week that began on that Monday. No board of
 * a game can have an `@` in its name.
 */
export function periodBoard(name: string, period: Period, at: number): string {
  const days = Math.floor(at / DAY_MS)
  // 1 January 1970 was a Thursday.
  const first = period === 'day' ? days : days - ((days + 3) % 7)
  return `${name}@${period}:${new Date(first * DAY_MS).toISOString().slice(0, 10)}`
}

export function mergeScore(
  { keep, order }: Pick<Leaderboard, 'keep' | 'order'>,
  old: number | undefined,
  value: number,
): number {
  if (old === undefined || keep === 'latest') return value
  if (keep === 'total') return old + value
  return order === 'desc' ? Math.max(old, value) : Math.min(old, value)
}

/** Whether the game needs a database at all. */
export function keepsAnything(game: Game): boolean {
  return (
    Object.keys(game.leaderboards).length > 0 ||
    Object.keys(game.data).length > 0 ||
    Object.values(game.rooms).some((room) => room.sleep)
  )
}

const FLUSH_MS = 1_000
const MAX_RETRY_MS = 30_000

type Pending = {
  players: Map<string, string>
  /** Player id → data name → JSON. */
  data: Map<string, Map<string, string>>
  /** Board name → player id → value. */
  scores: Map<string, Map<string, number>>
}

const nothing = (): Pending => ({
  players: new Map(),
  data: new Map(),
  scores: new Map(),
})

export class Records {
  #boards = new Map<Leaderboard, string>()
  #data = new Map<PlayerData, string>()
  #pending = nothing()
  /** Sent and not confirmed; retried unchanged under the same id. */
  #inFlight: { batch: WriteBatch; source: Pending } | null = null
  #timer: ReturnType<typeof setTimeout> | null = null
  #flushing: Promise<void> | null = null
  #retryMs = FLUSH_MS

  constructor(
    private readonly game: Game,
    private readonly store: Store,
    private readonly onError: (error: unknown) => void = () => {},
  ) {
    for (const [name, board] of Object.entries(game.leaderboards))
      this.#boards.set(board, name)
    for (const [name, data] of Object.entries(game.data))
      this.#data.set(data, name)
  }

  /** Reads everything saved for the player. */
  async open(player: { id: string; name: string }): Promise<PlayerRecords> {
    const stored = this.#data.size
      ? await this.store.loadData(player.id)
      : new Map<string, string>()
    // Writes still on their way are newer than what was just read.
    for (const source of [this.#inFlight?.source, this.#pending])
      for (const [name, json] of source?.data.get(player.id) ?? [])
        stored.set(name, json)

    const nameOf = <K>(names: Map<K, string>, key: K, option: string) => {
      const name = names.get(key)
      if (!name)
        throw new Error(
          `[gamerstack] register it in gamerstack({ ${option} }) first`,
        )
      return name
    }
    return {
      load: <T>(data: PlayerData<T>): T => {
        const json = stored.get(nameOf(this.#data, data as PlayerData, 'data'))
        if (json === undefined) return data.initial()
        const result = data.schema['~standard'].validate(JSON.parse(json))
        if (result instanceof Promise)
          throw new Error('[gamerstack] a data schema cannot be asynchronous')
        return result.issues ? data.initial() : result.value
      },
      save: (data, value) => {
        const name = nameOf(this.#data, data as PlayerData, 'data')
        const json = JSON.stringify(value)
        if (json === undefined)
          throw new TypeError(`[gamerstack] ${name} cannot be saved as JSON`)
        stored.set(name, json)
        const own = this.#pending.data.get(player.id) ?? new Map()
        this.#pending.data.set(player.id, own.set(name, json))
        this.#touch(player)
      },
      score: (board, value) => {
        const name = nameOf(this.#boards, board, 'leaderboards')
        const now = Date.now()
        for (const key of [
          name,
          ...board.periods.map((period) => periodBoard(name, period, now)),
        ]) {
          const own = this.#pending.scores.get(key) ?? new Map()
          this.#pending.scores.set(
            key,
            own.set(player.id, mergeScore(board, own.get(player.id), value)),
          )
        }
        this.#touch(player)
      },
    }
  }

  top(name: string, limit: number, period?: Period): Promise<ScoreRow[]> {
    const board = this.game.leaderboards[name]!
    return this.store.top(
      period ? periodBoard(name, period, Date.now()) : name,
      board.order,
      limit,
    )
  }

  saveRoom(row: RoomRow): Promise<void> {
    return this.store.saveRoom(row)
  }

  takeRoom(key: RoomKey): Promise<RoomRow | null> {
    return this.store.takeRoom(key)
  }

  ping(): Promise<void> {
    return this.store.ping()
  }

  /** Sends what is waiting; resolves when it is stored or has failed once. */
  flush(): Promise<void> {
    return (this.#flushing ??= this.#flush().finally(() => {
      this.#flushing = null
      if (this.#inFlight || this.#pending.players.size) this.#schedule()
    }))
  }

  /** Stores everything, trying for `ms` at most. */
  async close(ms = 5_000): Promise<void> {
    const until = Date.now() + ms
    while (this.#inFlight || this.#pending.players.size) {
      await this.flush()
      if (Date.now() >= until) break
      if (this.#inFlight) await Bun.sleep(250)
    }
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    await this.store.close()
  }

  #touch(player: { id: string; name: string }): void {
    this.#pending.players.set(player.id, player.name)
    this.#schedule()
  }

  #schedule(): void {
    if (this.#timer || this.#flushing) return
    this.#timer = setTimeout(() => {
      this.#timer = null
      void this.flush()
    }, this.#retryMs)
  }

  async #flush(): Promise<void> {
    if (!this.#inFlight) {
      if (this.#pending.players.size === 0) return
      const source = this.#pending
      this.#pending = nothing()
      this.#inFlight = { source, batch: this.#batch(source) }
    }
    try {
      await this.store.write(this.#inFlight.batch)
      this.#inFlight = null
      this.#retryMs = FLUSH_MS
    } catch (error) {
      this.#retryMs = Math.min(MAX_RETRY_MS, this.#retryMs * 2)
      this.onError(error)
    }
  }

  #batch(source: Pending): WriteBatch {
    return {
      id: crypto.randomUUID(),
      at: Date.now(),
      players: [...source.players].map(([id, name]) => ({ id, name })),
      data: [...source.data].flatMap(([playerId, values]) =>
        [...values].map(([name, json]) => ({ name, playerId, json })),
      ),
      scores: [...source.scores].flatMap(([board, values]) => {
        const { keep, order } = this.game.leaderboards[board.split('@')[0]!]!
        return [...values].map(([playerId, value]) => ({
          board,
          playerId,
          value,
          keep,
          order,
        }))
      }),
    }
  }
}

/** Keeps everything in memory, for tests. */
export class MemoryStore implements Store {
  #names = new Map<string, string>()
  #data = new Map<string, Map<string, string>>()
  #scores = new Map<string, Map<string, number>>()
  #applied = new Set<string>()
  #rooms = new Map<string, string>()

  async saveRoom(row: RoomRow): Promise<void> {
    this.#rooms.set(row.id, JSON.stringify(row))
  }

  async takeRoom({ type, id, code }: RoomKey): Promise<RoomRow | null> {
    const row = [...this.#rooms.values()]
      .map((json) => JSON.parse(json) as RoomRow)
      .filter(
        (one) =>
          one.type === type &&
          (id !== undefined
            ? one.id === id
            : code !== undefined
              ? one.code === code
              : one.code === null && !one.room.locked),
      )
      .sort((a, b) => b.at - a.at)[0]
    if (!row) return null
    this.#rooms.delete(row.id)
    return row
  }

  async loadData(playerId: string): Promise<Map<string, string>> {
    return new Map(this.#data.get(playerId))
  }

  async write(batch: WriteBatch): Promise<void> {
    if (this.#applied.has(batch.id)) return
    this.#applied.add(batch.id)
    for (const { id, name } of batch.players) this.#names.set(id, name)
    for (const { playerId, name, json } of batch.data) {
      const own = this.#data.get(playerId) ?? new Map()
      this.#data.set(playerId, own.set(name, json))
    }
    for (const row of batch.scores) {
      const board = this.#scores.get(row.board) ?? new Map<string, number>()
      board.set(
        row.playerId,
        mergeScore(row, board.get(row.playerId), row.value),
      )
      this.#scores.set(row.board, board)
    }
  }

  async top(
    board: string,
    order: Leaderboard['order'],
    limit: number,
  ): Promise<ScoreRow[]> {
    return [...(this.#scores.get(board) ?? [])]
      .map(([playerId, score]) => ({
        playerId,
        name: this.#names.get(playerId) ?? '',
        score,
      }))
      .sort((a, b) =>
        order === 'desc' ? b.score - a.score : a.score - b.score,
      )
      .slice(0, limit)
  }

  async ping(): Promise<void> {}

  async close(): Promise<void> {}
}
