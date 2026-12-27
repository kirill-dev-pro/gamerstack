import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as v from 'valibot'

import type { Store } from './records.ts'

import { gamerstack, leaderboard, playerData, room } from './index.ts'
import { LibsqlStore } from './libsql-store.ts'
import { MemoryStore, Records } from './records.ts'

const total = leaderboard({ keep: 'total' })
const best = leaderboard()
const lap = leaderboard({ order: 'asc' })
const last = leaderboard({ keep: 'latest' })
const save = playerData({
  schema: v.object({ level: v.number(), name: v.optional(v.string(), 'none') }),
  initial: () => ({ level: 1, name: 'none' }),
})
const game = gamerstack({
  rooms: { a: room({ maxPlayers: 1, input: v.object({}), state: () => ({}) }) },
  leaderboards: { total, best, lap, last },
  data: { save },
})
const anna = { id: 'p_anna', name: 'Anna' }
const ben = { id: 'p_ben', name: 'Ben' }

const directories: string[] = []
afterEach(async () => {
  for (const path of directories.splice(0)) await rm(path, { recursive: true })
})
async function databaseUrl(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'gamerstack-'))
  directories.push(path)
  return `file:${join(path, 'game.db')}`
}

const stores: [string, () => Promise<Store>][] = [
  ['memory', async () => new MemoryStore()],
  ['libsql', async () => LibsqlStore.connect({ url: await databaseUrl() })],
]

for (const [kind, open] of stores) {
  test(`${kind}: scores follow the rule of their leaderboard`, async () => {
    const records = new Records(game, await open())
    for (const values of [
      [5, 9],
      [3, 4],
    ]) {
      const own = await records.open(anna)
      for (const value of values)
        for (const board of [total, best, lap, last]) own.score(board, value)
      await records.flush()
    }
    ;(await records.open(ben)).score(best, 10)
    await records.flush()
    const row = (score: number, who = anna) => ({
      playerId: who.id,
      name: who.name,
      score,
    })
    expect(await records.top('total', 10)).toEqual([row(21)])
    expect(await records.top('best', 10)).toEqual([row(10, ben), row(9)])
    expect(await records.top('best', 1)).toEqual([row(10, ben)])
    expect(await records.top('lap', 10)).toEqual([row(3)])
    expect(await records.top('last', 10)).toEqual([row(4)])
    await records.close()
  })

  test(`${kind}: a batch sent twice counts once`, async () => {
    const store = await open()
    const batch = {
      id: 'b1',
      at: 1,
      players: [anna],
      data: [],
      scores: [
        {
          board: 'total',
          playerId: anna.id,
          value: 2,
          keep: 'total',
          order: 'desc',
        },
      ],
    } as const
    const copy = () => structuredClone(batch) as never
    await store.write(copy())
    await store.write(copy())
    expect((await store.top('total', 'desc', 1))[0]!.score).toBe(2)
    await store.close()
  })
}

test('data survives a restart, and what no longer fits starts over', async () => {
  const url = await databaseUrl()
  const first = new Records(game, await LibsqlStore.connect({ url }))
  const own = await first.open(anna)
  expect(own.load(save)).toEqual({ level: 1, name: 'none' })
  own.save(save, { level: 4, name: 'A' })
  expect(own.load(save).level).toBe(4)
  await first.close()

  const store = await LibsqlStore.connect({ url })
  const second = new Records(game, store)
  expect((await second.open(anna)).load(save)).toEqual({ level: 4, name: 'A' })
  await store.write({
    id: 'x',
    at: 1,
    players: [],
    data: [{ name: 'save', playerId: anna.id, json: '{"level":"old"}' }],
    scores: [],
  })
  expect((await second.open(anna)).load(save)).toEqual({
    level: 1,
    name: 'none',
  })
  await second.close()
})

test('a player who returns at once finds what was not stored yet', async () => {
  const records = new Records(game, new MemoryStore())
  ;(await records.open(anna)).save(save, { level: 2, name: 'x' })
  expect((await records.open(anna)).load(save).level).toBe(2)
  await records.close()
})

test('a failed write is retried and nothing is lost or counted twice', async () => {
  const store = new MemoryStore()
  const write = store.write.bind(store)
  let attempts = 0
  store.write = async (batch) => {
    attempts++
    if (attempts === 1) throw new Error('offline')
    await write(batch)
    // Stored, but the answer is lost.
    if (attempts === 2) throw new Error('timeout')
  }
  const errors: unknown[] = []
  const records = new Records(game, store, (error) => errors.push(error))
  const own = await records.open(anna)
  own.score(total, 1)
  await records.flush()
  own.score(total, 1)
  await records.flush()
  await records.close()
  expect(errors).toHaveLength(2)
  expect((await store.top('total', 'desc', 1))[0]!.score).toBe(2)
})

test('an unregistered leaderboard is named as the mistake it is', async () => {
  const records = new Records(game, new MemoryStore())
  const own = await records.open(anna)
  expect(() => own.score(leaderboard(), 1)).toThrow(
    'gamerstack({ leaderboards })',
  )
})
