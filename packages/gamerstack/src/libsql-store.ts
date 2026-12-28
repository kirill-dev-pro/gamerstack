// Records in SQLite: a local file in development, Turso or a libSQL server
// in production.
import type { Client, InStatement, Row } from '@libsql/client'

import type { Leaderboard } from './game.ts'
import type { ScoreRow, Store, WriteBatch } from './records.ts'

import { isLostConnection } from './lost-connection.ts'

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
]
const KEEP_FLUSHES_MS = 24 * 60 * 60_000
const READ_AGAIN_MS = 100

function mergeSql({ keep, order }: Leaderboard): string {
  if (keep === 'latest') return 'excluded.value'
  if (keep === 'total') return 'gamer_scores.value + excluded.value'
  return `${order === 'desc' ? 'max' : 'min'}(gamer_scores.value, excluded.value)`
}

export class LibsqlStore implements Store {
  private constructor(private readonly client: Client) {}

  static async connect(options: {
    url: string
    authToken?: string
  }): Promise<LibsqlStore> {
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
    await client.execute({
      sql: 'DELETE FROM gamer_flushes WHERE at < ?',
      args: [Date.now() - KEEP_FLUSHES_MS],
    })
    return new LibsqlStore(client)
  }

  async loadData(playerId: string): Promise<Map<string, string>> {
    const rows = await this.#read({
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
    const rows = await this.#read({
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
    await this.#read('SELECT 1')
  }

  async close(): Promise<void> {
    this.client.close()
  }

  /**
   * Once more after a lost connection. Only for statements that change
   * nothing: a write may have arrived although its answer did not.
   */
  async #read(statement: InStatement): Promise<Row[]> {
    try {
      return (await this.client.execute(statement)).rows
    } catch (error) {
      if (!isLostConnection(error)) throw error
      await Bun.sleep(READ_AGAIN_MS)
      return (await this.client.execute(statement)).rows
    }
  }

  async #applied(id: string): Promise<boolean> {
    const rows = await this.#read({
      sql: 'SELECT 1 FROM gamer_flushes WHERE id = ?',
      args: [id],
    })
    return rows.length > 0
  }
}
