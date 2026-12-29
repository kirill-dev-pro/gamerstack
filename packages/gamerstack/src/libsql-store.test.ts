// A database reached over HTTP that breaks the way a remote one does.
import { afterEach, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:http'
import * as v from 'valibot'

import type { GameServer } from './server.ts'

import { gamerstack, leaderboard, room } from './index.ts'
import { LibsqlStore } from './libsql-store.ts'
import { isLostConnection } from './lost-connection.ts'
import { serveGame } from './server.ts'

type Statement = { sql?: string }
type Request = {
  type: string
  /** The driver may send the text apart, as `store_sql`. */
  sql?: string
  stmt?: Statement
  batch?: { steps: { stmt: Statement }[] }
}
type Failure = 'reset' | 502 | 500

const servers: Server[] = []
const games: GameServer[] = []
afterEach(async () => {
  for (const game of games.splice(0)) await game.stop()
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    server.close()
  }
})

/** Answers every statement with one score; `failures` go to those matching. */
async function remoteDatabase(matching: RegExp, failures: Failure[]) {
  const seen: string[] = []
  const server = createServer(async (request, response) => {
    // The driver asks which protocol there is; only JSON is spoken here.
    if (request.method === 'GET') {
      response.statusCode = request.url === '/v3' ? 200 : 404
      return void response.end()
    }
    let body = ''
    for await (const chunk of request) body += chunk
    const { requests } = JSON.parse(body) as { requests: Request[] }
    const sql = requests
      .flatMap(({ sql, stmt, batch }) => [
        sql,
        stmt?.sql,
        ...(batch?.steps ?? []).map((step) => step.stmt.sql),
      ])
      .join(';')
    if (matching.test(sql)) {
      seen.push(sql)
      const failure = failures.shift()
      if (failure === 'reset') return void request.socket.destroy()
      if (failure) {
        response.statusCode = failure
        return void response.end()
      }
    }
    const text = (value: string) => ({ type: 'text', value })
    const result = {
      cols: ['player_id', 'value', 'name', 'id', 'code', 'at', 'room'].map(
        (name) => ({ name }),
      ),
      rows: [
        [
          text('p_anna'),
          { type: 'float', value: 7 },
          text('Anna'),
          text('r_1'),
          text('CODE'),
          { type: 'integer', value: '5' },
          text('{"state":{"n":1}}'),
        ],
      ],
      affected_row_count: 0,
      last_insert_rowid: null,
    }
    response.setHeader('content-type', 'application/json')
    response.end(
      JSON.stringify({
        baton: null,
        base_url: null,
        results: requests.map(({ type, batch }) => ({
          type: 'ok',
          response: {
            type,
            result: batch
              ? {
                  step_results: batch.steps.map(() => result),
                  step_errors: batch.steps.map(() => null),
                }
              : result,
          },
        })),
      }),
    )
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as { port: number }
  return { url: `http://127.0.0.1:${port}`, seen }
}

const field = room({ maxPlayers: 1, input: v.object({}), state: () => ({}) })

async function readBoard(failures: Failure[]) {
  const { url, seen } = await remoteDatabase(/FROM gamer_scores/, failures)
  const errors: string[] = []
  const server = await serveGame(
    gamerstack({ rooms: { field }, leaderboards: { best: leaderboard() } }),
    {
      port: 0,
      secret: 'test',
      database: { url },
      onError: (_, where) => void errors.push(where),
    },
  )
  games.push(server)
  const response = await fetch(new URL('/_gamer/leaderboards/best', server.url))
  return { response, errors, reads: seen.length }
}

for (const failure of ['reset', 502] as const)
  test(`a leaderboard survives one lost connection (${failure})`, async () => {
    const { response, errors, reads } = await readBoard([failure])
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      rows: [{ playerId: 'p_anna', name: 'Anna', score: 7 }],
    })
    expect(errors).toEqual([])
    expect(reads).toBe(2)
  })

test('a database that stays away is reported once', async () => {
  const { response, errors, reads } = await readBoard(['reset', 'reset'])
  expect(response.status).toBe(503)
  expect(errors).toEqual(['leaderboard'])
  expect(reads).toBe(2)
})

test('an answer that is an error is not asked for again', async () => {
  const { response, reads } = await readBoard([500])
  expect(response.status).toBe(503)
  expect(reads).toBe(1)
})

test('a write is never sent twice by the store', async () => {
  const { url, seen } = await remoteDatabase(/INSERT INTO gamer_flushes/, [
    'reset',
  ])
  const store = await LibsqlStore.connect({ url })
  // The answer was lost, but the batch is found among the applied ones.
  await store.write({ id: 'b1', at: 1, players: [], data: [], scores: [] })
  expect(seen).toHaveLength(1)
  await store.close()
})

test('a room is not lost with the answer that gives it away', async () => {
  const { url, seen } = await remoteDatabase(
    /DELETE FROM gamer_rooms WHERE id/,
    ['reset'],
  )
  const store = await LibsqlStore.connect({ url })
  const room = await store.takeRoom({ type: 'table', code: 'CODE' })
  expect(room).toEqual({
    id: 'r_1',
    type: 'table',
    code: 'CODE',
    at: 5,
    room: { state: { n: 1 } } as never,
  })
  expect(seen).toHaveLength(2)
  // This database deletes nothing: somebody else was faster.
  expect(await store.takeRoom({ type: 'table', code: 'CODE' })).toBeNull()
  await store.close()
})

test('only a lost connection counts as one', () => {
  const reset = Object.assign(new Error('read'), { code: 'ECONNRESET' })
  expect(isLostConnection(reset)).toBe(true)
  expect(isLostConnection(new Error('query', { cause: reset }))).toBe(true)
  expect(isLostConnection(new TypeError('fetch failed'))).toBe(true)
  expect(isLostConnection({ status: 503 })).toBe(true)
  expect(isLostConnection({ status: 400 })).toBe(false)
  expect(isLostConnection(new Error('no such table: x'))).toBe(false)
  expect(isLostConnection(null)).toBe(false)
})
