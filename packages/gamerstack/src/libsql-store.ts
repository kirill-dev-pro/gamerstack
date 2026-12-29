// Records in SQLite: a local file in development, Turso or a libSQL server
// in production.
import type { Client, InStatement, ResultSet } from '@libsql/client'

import type { Leaderboard } from './game.ts'
import type {
  RoomKey,
  RoomRow,
  ScoreRow,
  Store,
  WriteBatch,
} from './records.ts'
import type { SavedRoom } from './room-instance.ts'

import { isLostConnection } from './lost-connection.ts'
import { KEEP_PERIODS_MS } from './records.ts'

const TABLES = [
  `CREATE TABLE IF NOT EXISTS gamer_players (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    seen_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS gamer_data (
    player_id TEXT NOT NULL,
    name TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, name)
  )`,
  `CREATE TABLE IF NOT EXISTS gamer_scores (
    board TEXT NOT NULL,
    player_id TEXT NOT NULL,
    value REAL NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (board, player_id)
  )`,
  `CREATE INDEX IF NOT EXISTS gamer_scores_rank ON gamer_scores (board, value)`,
  // One row per applied batch: a retry after a lost answer changes nothing.
  `CREATE TABLE IF NOT EXISTS gamer_flushes (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL
  )`,
  // Rooms nobody is in. One that somebody returned to is not here.
  `CREATE TABLE IF NOT EXISTS gamer_rooms (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    code TEXT,
    locked INTEGER NOT NULL,
    at INTEGER NOT NULL,
    room TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS gamer_rooms_find ON gamer_rooms (type, code, at)`,
  `CREATE INDEX IF NOT EXISTS gamer_rooms_age ON gamer_rooms (at)`,
]
const DAY_MS = 24 * 60 * 60_000
const KEEP_FLUSHES_MS = DAY_MS
/** A room nobody came back to. */
const KEEP_ROOMS_MS = 30 * DAY_MS
const TRY_AGAIN_MS = 100

function mergeSql({
  keep,
  order,
}: Pick<Leaderboard, 'keep' | 'order'>): string {
  if (keep === 'latest') return 'excluded.value'
  if (keep === 'total') return 'gamer_scores.value + excluded.value'
  return `${order === 'desc' ? 'max' : 'min'}(gamer_scores.value, excluded.value)`
}

export class LibsqlStore implements Store {
  private constructor(private readonly client: Client) {}

  /** `periodic`: the leaderboards that have periods. */
  static async connect(
    options: { url: string; authToken?: string },
    periodic: string[] = [],
  ): Promise<LibsqlStore> {
    // Loaded here, so a game that saves nothing does not load it at all.
    const { createClient } = await import('@libsql/client')
    const client = createClient(options)
    // A local file is written on the game's own thread. Without this every
    // write waits for the disk, which held up ticks for tens of milliseconds
    // on a VPS. A power cut can lose the last writes; the file stays intact.
    if (options.url.startsWith('file:')) {
      await client.execute('PRAGMA journal_mode = WAL')
      await client.execute('PRAGMA synchronous = NORMAL')
    }
    await client.batch(TABLES, 'write')
    const now = Date.now()
    await client.batch(
      [
        {
          sql: 'DELETE FROM gamer_flushes WHERE at < ?',
          args: [now - KEEP_FLUSHES_MS],
        },
        {
          sql: 'DELETE FROM gamer_rooms WHERE at < ?',
          args: [now - KEEP_ROOMS_MS],
        },
        // From `wins@` up to `winsA`: only the rows of its periods are read.
        ...periodic.map((name) => ({
          sql: `DELETE FROM gamer_scores
            WHERE board > ? AND board < ? AND updated_at < ?`,
          args: [`${name}@`, `${name}A`, now - KEEP_PERIODS_MS],
        })),
      ],
      'write',
    )
    return new LibsqlStore(client)
  }

  async saveRoom({ id, type, code, at, room }: RoomRow): Promise<void> {
    await this.#again({
      sql: `INSERT INTO gamer_rooms (id, type, code, locked, at, room)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE
        SET locked = excluded.locked, at = excluded.at, room = excluded.room`,
      args: [id, type, code, Number(room.locked), at, JSON.stringify(room)],
    })
  }

  async takeRoom({ type, id, code }: RoomKey): Promise<RoomRow | null> {
    const [which, args] =
      id !== undefined
        ? ['id = ?', [id]]
        : code !== undefined
          ? ['code = ?', [code]]
          : ['code IS NULL AND locked = 0', []]
    const { rows } = await this.#again({
      sql: `SELECT id, code, at, room FROM gamer_rooms
        WHERE type = ? AND ${which} ORDER BY at DESC LIMIT 1`,
      args: [type, ...args],
    })
    const row = rows[0]
    if (!row) return null
    const at = Number(row.at)
    const taken = await this.#again({
      sql: 'DELETE FROM gamer_rooms WHERE id = ? AND at = ?',
      args: [String(row.id), at],
    })
    // Another version of the game was faster. Not after a second try: then
    // the first one did it, and only its answer was lost.
    if (taken.rowsAffected === 0 && !taken.repeated) return null
    return {
      id: String(row.id),
      type,
      code: row.code === null ? null : String(row.code),
      at,
      room: JSON.parse(String(row.room)) as SavedRoom,
    }
  }

  async loadData(playerId: string): Promise<Map<string, string>> {
    const { rows } = await this.#again({
      sql: 'SELECT name, value FROM gamer_data WHERE player_id = ?',
      args: [playerId],
    })
    return new Map(rows.map((row) => [String(row.name), String(row.value)]))
  }

  async write(batch: WriteBatch): Promise<void> {
    const { at } = batch
    const statements: InStatement[] = [
      {
        sql: 'INSERT INTO gamer_flushes (id, at) VALUES (?, ?)',
        args: [batch.id, at],
      },
      ...batch.players.map(({ id, name }) => ({
        sql: `INSERT INTO gamer_players (id, name, created_at, seen_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET name = excluded.name, seen_at = excluded.seen_at`,
        args: [id, name, at, at],
      })),
      ...batch.data.map(({ playerId, name, json }) => ({
        sql: `INSERT INTO gamer_data (player_id, name, value, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT (player_id, name) DO UPDATE
          SET value = excluded.value, updated_at = excluded.updated_at`,
        args: [playerId, name, json, at],
      })),
      ...batch.scores.map((row) => ({
        sql: `INSERT INTO gamer_scores (board, player_id, value, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT (board, player_id) DO UPDATE
          SET value = ${mergeSql(row)}, updated_at = excluded.updated_at`,
        args: [row.board, row.playerId, row.value, at],
      })),
    ]
    try {
      await this.client.batch(statements, 'write')
    } catch (error) {
      if (await this.#applied(batch.id).catch(() => false)) return
      throw error
    }
  }

  async top(
    board: string,
    order: Leaderboard['order'],
    limit: number,
  ): Promise<ScoreRow[]> {
    const { rows } = await this.#again({
      sql: `SELECT s.player_id, s.value, p.name FROM gamer_scores s
        JOIN gamer_players p ON p.id = s.player_id
        WHERE s.board = ?
        ORDER BY s.value ${order === 'desc' ? 'DESC' : 'ASC'}, s.updated_at
        LIMIT ?`,
      args: [board, limit],
    })
    return rows.map((row) => ({
      playerId: String(row.player_id),
      name: String(row.name),
      score: Number(row.value),
    }))
  }

  async ping(): Promise<void> {
    await this.#again('SELECT 1')
  }

  async close(): Promise<void> {
    this.client.close()
  }

  /**
   * Once more after a lost connection. Only for statements that may run
   * twice: a write may have arrived although its answer did not.
   */
  async #again(
    statement: InStatement,
  ): Promise<Pick<ResultSet, 'rows' | 'rowsAffected'> & { repeated: boolean }> {
    try {
      const { rows, rowsAffected } = await this.client.execute(statement)
      return { rows, rowsAffected, repeated: false }
    } catch (error) {
      if (!isLostConnection(error)) throw error
      await Bun.sleep(TRY_AGAIN_MS)
      const { rows, rowsAffected } = await this.client.execute(statement)
      return { rows, rowsAffected, repeated: true }
    }
  }

  async #applied(id: string): Promise<boolean> {
    const { rows } = await this.#again({
      sql: 'SELECT 1 FROM gamer_flushes WHERE id = ?',
      args: [id],
    })
    return rows.length > 0
  }
}
