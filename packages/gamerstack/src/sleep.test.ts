// Rooms that fall asleep with nobody in them, and who may enter which room.
import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as v from 'valibot'

import type { RoomKey, Store } from './records.ts'
import type { GameServer, ServeOptions } from './server.ts'

import { gameBlueprint } from './blueprint.ts'
import { connect, JoinError } from './client.ts'
import { gamerstack, room } from './index.ts'
import { LibsqlStore } from './libsql-store.ts'
import { MemoryStore, periodBoard } from './records.ts'
import { serveGame } from './server.ts'
import { testRoom } from './testing.ts'

/** Remembers its players; the deck is known to the server only. */
const table = room({
  maxPlayers: 2,
  maxSpectators: 1,
  sleep: true,
  input: v.variant('do', [
    v.object({ do: v.literal('draw') }),
    v.object({ do: v.literal('lock') }),
    v.object({ do: v.literal('end') }),
    v.object({ do: v.literal('kick'), id: v.string() }),
  ]),
  state: () => ({
    drawn: [] as string[],
    seen: {} as Record<string, number>,
    grown: 0,
  }),
  hidden: () => ({ deck: ['a', 'b', 'c', 'd'] }),
  onJoin({ state, player }) {
    state.seen[player.id] = (state.seen[player.id] ?? 0) + 1
  },
  onInput({ state, hidden, input, room }) {
    if (input.do === 'draw') state.drawn.push(hidden.deck.shift()!)
    else if (input.do === 'lock') room.lock()
    else if (input.do === 'end') room.end()
    else {
      const player = room.players.find(({ id }) => id === input.id)
      if (player) room.kick(player)
    }
  },
  onWake({ state, away }) {
    state.grown += Math.floor(away / 1_000)
  },
})
const game = gamerstack({ rooms: { table } })

const servers: GameServer[] = []
const directories: string[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop()
  for (const path of directories.splice(0)) await rm(path, { recursive: true })
})
async function serve(options: ServeOptions = {}) {
  const server = await serveGame(game, {
    port: 0,
    secret: 'test',
    database: new MemoryStore(),
    limits: { emptyMs: 20, reconnectMs: 50 },
    ...options,
  })
  servers.push(server)
  return server
}
async function databaseFile() {
  const directory = await mkdtemp(join(tmpdir(), 'gamerstack-'))
  directories.push(directory)
  return `file:${join(directory, 'game.db')}`
}
async function until(read: () => unknown, what: string) {
  const end = Date.now() + 8_000
  while (!read()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(5)
  }
}
/** Every client is another person who comes back as the same one. */
const person = (server: { url: URL }, name = 'Anna') =>
  connect<typeof game>({ url: server.url.href, name })
const asleep = (server: GameServer) =>
  until(() => server.status().rooms === 0, 'the room to fall asleep')
const refusal = (joining: Promise<unknown>) =>
  joining.then(
    () => 'joined',
    (error: JoinError) => error.code,
  )

test('an empty room sleeps, and goes on with its code', async () => {
  const server = await serve()
  const anna = person(server)
  const match = await anna.join('table', { private: true })
  match.send({ do: 'draw' })
  await until(() => match.state.drawn.length === 1, 'the card')
  match.leave()
  await asleep(server)

  const again = await anna.join('table', { code: match.code! })
  expect(again.id).toBe(match.id)
  expect(again.me).toBe(match.me)
  expect(again.state).toMatchObject({ drawn: ['a'], seen: { [match.me]: 2 } })
  // The deck is not dealt anew.
  again.send({ do: 'draw' })
  await until(() => again.state.drawn.length === 2, 'the next card')
  expect(again.state.drawn).toEqual(['a', 'b'])
})

test('friends who come at once wake one room', async () => {
  const server = await serve()
  const first = await person(server).join('table', { private: true })
  first.leave()
  await asleep(server)
  const code = first.code!
  const [anna, ben] = await Promise.all([
    person(server, 'Anna').join('table', { code }),
    person(server, 'Ben').join('table', { code }),
  ])
  expect(anna.id).toBe(ben.id)
  expect(server.status()).toMatchObject({ rooms: 1, players: 2 })
})

test('a public room is found again, a locked one only by who was in it', async () => {
  const server = await serve()
  const anna = person(server)
  const match = await anna.join('table')
  match.leave()
  await asleep(server)
  const back = await person(server, 'Ben').join('table')
  expect(back.id).toBe(match.id)
  back.send({ do: 'lock' })
  await until(async () => !(await anna.rooms('table'))[0]?.open, 'the lock')
  await Bun.sleep(20)
  back.leave()
  await asleep(server)

  const stranger = person(server, 'Carl')
  const other = await stranger.join('table')
  expect(other.id).not.toBe(match.id)
  expect(await refusal(stranger.join('table', { id: match.id }))).toBe('full')
  expect((await anna.join('table', { id: match.id })).id).toBe(match.id)
})

test('a room that ended does not come back', async () => {
  const server = await serve()
  const anna = person(server)
  const match = await anna.join('table', { private: true })
  const over: string[] = []
  match.on('end', (reason) => over.push(reason))
  match.send({ do: 'end' })
  await until(() => over.length, 'the end')
  const again = anna.join('table', { code: match.code! })
  expect(await refusal(again)).toBe('no_room')
})

test('a room that cannot be saved stays awake until it can', async () => {
  const store = new MemoryStore()
  const save = store.saveRoom.bind(store)
  let failures = 2
  store.saveRoom = async (row) => {
    if (failures-- > 0) throw new Error('offline')
    await save(row)
  }
  const errors: string[] = []
  const server = await serve({
    database: store,
    onError: (_, where) => errors.push(where),
  })
  const anna = person(server)
  const match = await anna.join('table', { private: true })
  match.leave()
  await asleep(server)
  expect(errors).toEqual(['rooms.sleep', 'rooms.sleep'])
  expect((await anna.join('table', { code: match.code! })).id).toBe(match.id)
})

test('somebody who comes while it is written keeps the room awake', async () => {
  const store = new MemoryStore()
  const save = store.saveRoom.bind(store)
  let written = () => {}
  let writing = false
  store.saveRoom = async (row) => {
    writing = true
    await new Promise<void>((done) => (written = done))
    await save(row)
  }
  const server = await serve({ database: store })
  const anna = person(server)
  const match = await anna.join('table', { private: true })
  match.leave()
  await until(() => writing, 'the write')
  const back = await anna.join('table', { code: match.code! })
  back.send({ do: 'draw' })
  written()
  await until(() => back.state.drawn.length === 1, 'the card')
  await Bun.sleep(30)
  expect(server.status()).toMatchObject({ rooms: 1, players: 1 })
  // The copy is gone: it would wake up as a second room.
  expect(await store.takeRoom({ type: 'table', id: match.id })).toBeNull()
  store.saveRoom = save
})

// `drain` is what a new version does to the old one, with half an hour to wait.
for (const [how, stop] of [
  ['stops', (server: GameServer) => server.stop()],
  ['is replaced', (server: GameServer) => server.drain(1_800_000)],
] as const)
  test(`the server ${how}, and the page plays on by itself`, async () => {
    const url = await databaseFile()
    const first = await serve({ database: { url } })
    const match = await person(first).join('table', { private: true })
    const heard: string[] = []
    match.on('disconnected', () => heard.push('disconnected'))
    match.on('reconnected', () => heard.push('reconnected'))
    match.on('end', (reason) => heard.push(reason))
    match.send({ do: 'draw' })
    await until(() => match.state.drawn.length === 1, 'the card')
    await stop(first)
    const second = await serve({ database: { url }, port: first.port })
    await until(() => heard.includes('reconnected'), 'the return')
    expect(heard).toEqual(['disconnected', 'reconnected'])
    expect(match.state).toMatchObject({ drawn: ['a'], seen: { [match.me]: 2 } })
    match.send({ do: 'draw' })
    await until(() => match.state.drawn.length === 2, 'the next card')
    expect(second.status().errors).toBe(0)
  })

for (const [name, open] of [
  ['memory', async (): Promise<Store> => new MemoryStore()],
  ['SQLite', async () => LibsqlStore.connect({ url: await databaseFile() })],
] as const)
  test(`${name} gives a room away once`, async () => {
    const store = await open()
    const saved = (at: number, locked = false) => ({
      room: {
        state: { at },
        tick: at,
        time: 0,
        locked,
        known: [],
        banned: [],
      },
      at,
      type: 'table',
    })
    await store.saveRoom({ id: 'old', code: null, ...saved(1) })
    await store.saveRoom({ id: 'new', code: null, ...saved(2) })
    await store.saveRoom({ id: 'locked', code: null, ...saved(3, true) })
    await store.saveRoom({ id: 'private', code: 'ABC', ...saved(4) })
    const take = async (key: Omit<RoomKey, 'type'>) =>
      (await store.takeRoom({ type: 'table', ...key }))?.id
    expect(await store.takeRoom({ type: 'other' })).toBeNull()
    expect(await take({ code: 'ABC' })).toBe('private')
    expect(await take({ code: 'ABC' })).toBeUndefined()
    expect([await take({}), await take({}), await take({})]).toEqual([
      'new',
      'old',
      undefined,
    ])
    expect(await take({ id: 'locked' })).toBe('locked')
    await store.close()
  })

test('old rooms and old periods are cleared away', async () => {
  const url = await databaseFile()
  const day = 24 * 60 * 60_000
  const old = Date.now() - 31 * day
  const store = await LibsqlStore.connect({ url })
  const room = {
    state: {},
    tick: 0,
    time: 0,
    locked: false,
    known: [],
    banned: [],
  }
  await store.saveRoom({ id: 'r', type: 'table', code: null, at: old, room })
  const boards = ['wins', periodBoard('wins', 'day', old), 'winsAll']
  await store.write({
    id: 'batch',
    at: old,
    players: [{ id: 'p', name: 'Anna' }],
    data: [],
    scores: boards.map((board) => ({
      board,
      playerId: 'p',
      value: 1,
      keep: 'total',
      order: 'desc',
    })),
  })
  await store.close()
  const again = await LibsqlStore.connect({ url }, ['wins'])
  expect(await again.takeRoom({ type: 'table' })).toBeNull()
  const left = await Promise.all(
    boards.map(async (board) => (await again.top(board, 'desc', 5)).length),
  )
  expect(left).toEqual([1, 0, 1])
  await again.close()
})

test('the game works out what happened while it slept', () => {
  const match = testRoom(table)
  const anna = match.join('Anna')
  match.input(anna, { do: 'draw' })
  match.sleep(90_000)
  expect(match.players).toEqual([])
  expect(match.state).toMatchObject({ drawn: ['a'], grown: 90 })
  expect(match.hidden.deck).toEqual(['b', 'c', 'd'])
})

test('a field added after the room was saved starts as new', () => {
  const versions = [{ n: 0 }, { n: 0, lives: 3 }]
  const growing = room({
    maxPlayers: 1,
    sleep: true,
    input: v.object({}),
    state: () => versions.shift()!,
    onJoin: ({ state }) => void (state.n = 7),
  })
  const match = testRoom(growing)
  match.join()
  match.sleep()
  expect(match.state).toEqual({ n: 7, lives: 3 } as never)
})

test('what cannot be saved is refused when the room opens', () => {
  const classy = room({
    maxPlayers: 1,
    sleep: true,
    input: v.object({}),
    state: () => ({}),
    hidden: () => ({ minds: new Map() }),
  })
  expect(() => testRoom(classy)).toThrow('hidden.minds is a Map')
  expect(() =>
    room({
      maxPlayers: 1,
      input: v.object({}),
      state: () => ({}),
      onWake() {},
    }),
  ).toThrow('sleep: true')
})

test('a game with a room that sleeps asks for a database', () => {
  expect(gameBlueprint(game, '1.0.0').resources.database.required).toBe(true)
})

test('who is kicked is told, leaves and stays out', async () => {
  const server = await serve()
  const anna = await person(server, 'Anna').join('table')
  const guest = person(server, 'Ben')
  const ben = await guest.join('table')
  expect(ben.id).toBe(anna.id)
  const heard: string[] = []
  ben.on('disconnected', () => heard.push('disconnected'))
  ben.on('end', (reason) => heard.push(reason))
  anna.send({ do: 'kick', id: ben.me })
  await until(() => heard.length, 'the end')
  expect(heard).toEqual(['kicked'])
  await until(() => anna.players.length === 1, 'the place')
  expect(await refusal(guest.join('table', { id: anna.id }))).toBe('kicked')
  // Another public room is open to him.
  expect((await guest.join('table')).id).not.toBe(anna.id)
})

test('a spectator sees the match and takes no part in it', async () => {
  const server = await serve()
  const guest = person(server, 'Ben')
  expect(await refusal(guest.join('table', { watch: true }))).toBe('no_room')
  const anna = await person(server).join('table')
  const watching = await guest.join('table', { watch: true })
  await until(() => anna.spectators === 1, 'the spectator')
  expect(anna.players.map(({ name }) => name)).toEqual(['Anna'])
  expect(await guest.rooms('table')).toEqual([
    { id: anna.id, players: 1, maxPlayers: 2, spectators: 1, open: true },
  ])
  expect(await refusal(guest.join('table', { watch: true }))).toBe('full')

  watching.send({ do: 'draw' })
  anna.send({ do: 'draw' })
  await until(() => watching.state.drawn.length === 1, 'the card')
  expect(Object.keys(anna.state.seen)).toEqual([anna.me])
  // The same person may play beside the page that watches.
  const ben = await guest.join('table')
  expect(anna.players).toHaveLength(2)
  ben.leave()

  const ended: string[] = []
  watching.on('end', (reason) => ended.push(reason))
  anna.leave()
  await asleep(server)
  await until(() => ended.length, 'the end')
  expect(ended).toEqual(['ended'])
})
