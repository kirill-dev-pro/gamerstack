import { afterEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as v from 'valibot'

import type { GameServer, ServeOptions } from './server.ts'

import { runBots } from './bots.ts'
import { connect } from './client.ts'
import { gamerstack, leaderboard, playerData, room } from './index.ts'
import { PROTOCOL_VERSION } from './protocol.ts'
import { MemoryStore, periodBoard } from './records.ts'
import { serveGame } from './server.ts'

const clicks = leaderboard({ keep: 'total' })
const visits = playerData({ schema: v.number(), initial: () => 0 })
const field = room({
  maxPlayers: 4,
  tickRate: 30,
  input: v.object({ x: v.number() }),
  state: () => ({
    players: {} as Record<string, { x: number; visits: number }>,
  }),
  onJoin({ state, player, room }) {
    const count = room.load(visits, player) + 1
    room.save(visits, player, count)
    state.players[player.id] = { x: 0, visits: count }
  },
  onLeave: ({ state, player }) => void delete state.players[player.id],
  onInput({ state, player, input, room }) {
    state.players[player.id]!.x = input.x
    room.score(clicks, player, 1)
    room.send('all', 'moved', { by: player.id })
  },
})
const game = gamerstack({
  rooms: { field },
  leaderboards: { clicks },
  data: { visits },
  origins: ['https://my.site'],
})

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
    ...options,
  })
  servers.push(server)
  return server
}
async function until<T>(
  read: () => T | Promise<T>,
  what: string,
): Promise<NonNullable<T>> {
  const end = Date.now() + 8_000
  for (;;) {
    const value = await read()
    if (value) return value as NonNullable<T>
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(5)
  }
}

test('two browsers see each other move, score and leave', async () => {
  const { url } = await serve()
  const client = (name: string) => connect<typeof game>({ url: url.href, name })
  const anna = await client('Anna').join('field')
  const ben = await client('Ben').join('field')
  expect(ben.id).toBe(anna.id)
  const moved: unknown[] = []
  ben.onEvent('moved', (data) => moved.push(data))
  anna.send({ x: 5 })
  await until(() => ben.state.players[anna.me]?.x === 5, 'the move')
  expect(moved).toEqual([{ by: anna.me }])
  expect(ben.sample().players[anna.me]!.x).toBe(5)
  expect(ben.players.map(({ name }) => name)).toEqual(['Anna', 'Ben'])
  await until(() => anna.latency !== null, 'the latency')
  const rows = await until(async () => {
    const top = await client('x').leaderboard('clicks')
    return top.length ? top : null
  }, 'the leaderboard')
  expect(rows).toEqual([{ playerId: anna.me, name: 'Anna', score: 1 }])
  anna.leave()
  await until(() => !ben.state.players[anna.me], 'the leave')
})

test('an event comes with the picture it belongs to', async () => {
  const range = room({
    maxPlayers: 1,
    input: v.object({ last: v.boolean() }),
    interpolate: { 'shots.*.x': 'linear' },
    state: () => ({ shots: {} as Record<string, { x: number }> }),
    onInput({ state, input, room }) {
      const id = String(Object.keys(state.shots).length)
      state.shots[id] = { x: 0 }
      room.send('all', 'shot', id)
      if (input.last) room.end()
    },
  })
  const shooting = gamerstack({ rooms: { range } })
  const server = await serveGame(shooting, { port: 0, secret: 'test' })
  servers.push(server)
  const match = await connect<typeof shooting>({ url: server.url.href }).join(
    'range',
  )
  const heard: unknown[] = []
  match.onEvent('shot', (id) => heard.push(id))
  match.on('end', () => heard.push('end'))
  match.send({ last: false })
  await until(() => match.state.shots['0'], 'the shot')
  expect(heard).toEqual([])
  expect(match.sample().shots).toEqual({})
  await until(() => heard.length > 0 && match.sample().shots['0'], 'both')
  // Nothing is lost when the match ends first.
  match.send({ last: true })
  await until(() => heard.includes('end'), 'the end')
  expect(heard).toEqual(['0', '1', 'end'])
})

test('a match survives a lost connection', async () => {
  const sockets: WebSocket[] = []
  const Real = globalThis.WebSocket
  globalThis.WebSocket = class extends Real {
    constructor(url: string | URL) {
      super(url)
      sockets.push(this)
    }
  } as typeof WebSocket
  try {
    const { url, status } = await serve()
    const match = await connect<typeof game>({ url: url.href }).join('field')
    match.send({ x: 9 })
    await until(() => match.state.players[match.me]?.x === 9, 'the move')
    const seen: string[] = []
    match.on('disconnected', () => seen.push('disconnected'))
    match.on('reconnected', () => seen.push('reconnected'))
    sockets[0]!.close()
    await until(() => seen.length === 2, 'the return')
    expect(seen).toEqual(['disconnected', 'reconnected'])
    expect(sockets[1]!.url).toEndWith('/_gamer/dev/ws')
    expect(match.state.players[match.me]!.x).toBe(9)
    match.send({ x: 10 })
    await until(() => match.state.players[match.me]?.x === 10, 'the next move')
    expect(status().reconnects).toBe(1)
  } finally {
    globalThis.WebSocket = Real
  }
})

test('a guest is remembered by the next version of the server', async () => {
  const path = await mkdtemp(join(tmpdir(), 'gamerstack-'))
  directories.push(path)
  const database = { url: `file:${join(path, 'game.db')}` }
  const first = await serve({ database })
  const client = connect<typeof game>({ url: first.url.href })
  const before = await client.join('field')
  expect(before.state.players[before.me]!.visits).toBe(1)
  const ended = new Promise((done) => before.on('end', done))
  const { port } = first
  await first.stop()
  expect(await ended).toBe('shutdown')
  await serve({ database, port })
  const after = await client.join('field')
  expect(after.me).toBe(before.me)
  expect(after.state.players[after.me]!.visits).toBe(2)
})

test('draining waits for the match and then stops', async () => {
  const server = await serve()
  const match = await connect<typeof game>({ url: server.url.href }).join(
    'field',
  )
  let stopped = false
  const drained = server.drain(10_000).then(() => (stopped = true))
  await Bun.sleep(100)
  expect(stopped).toBe(false)
  match.leave()
  await drained
  await expect(fetch(server.url)).rejects.toThrow()
})

test('other sites, other people and other files stay out', async () => {
  const path = await mkdtemp(join(tmpdir(), 'gamerstack-'))
  directories.push(path)
  const clientDir = join(path, 'client')
  await mkdir(join(clientDir, 'assets'), { recursive: true })
  await writeFile(join(clientDir, 'index.html'), '<title>Game</title>')
  await writeFile(join(clientDir, 'assets/a.js'), 'x')
  await writeFile(join(path, 'secret.txt'), 'secret')
  const errors: string[] = []
  const { url } = await serve({
    clientDir,
    statusToken: 'right',
    onError: (_, where) => void errors.push(where),
  })
  const get = (to: string, headers: Record<string, string> = {}) =>
    fetch(new URL(to, url), { headers })

  const upgrade = {
    upgrade: 'websocket',
    connection: 'upgrade',
    'sec-websocket-version': '13',
    'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
  }
  expect(
    (await get('/_gamer/ws', { ...upgrade, origin: 'https://evil.test' }))
      .status,
  ).toBe(403)
  // One that is allowed gets as far as the protocol.
  const elsewhere = new WebSocket(new URL('/_gamer/ws', url), {
    headers: { origin: 'https://my.site' },
  } as never)
  await new Promise((done, fail) => {
    elsewhere.onopen = done
    elsewhere.onerror = fail
  })
  elsewhere.close()
  expect((await get('/_gamer/ws')).status).toBe(426)
  expect((await get('/_gamer/status')).status).toBe(404)
  expect(
    (await get('/_gamer/status', { authorization: 'Bearer right' })).status,
  ).toBe(200)
  expect(await (await get('/api/health')).json()).toEqual({ ok: true })
  expect(await (await get('/')).text()).toContain('Game')
  expect(await (await get('/rooms/ABCDE')).text()).toContain('Game')
  expect((await get('/assets/a.js')).headers.get('cache-control')).toContain(
    'immutable',
  )
  expect((await get('/assets/missing.js')).status).toBe(404)
  expect((await get('/api/nothing')).status).toBe(404)
  for (const escape of [
    '/..%2fsecret.txt',
    '/%2e%2e/secret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/%00',
    '/%',
  ])
    expect(await (await get(escape)).text()).not.toContain('secret')
  expect((await get('/_gamer/leaderboards/constructor')).status).toBe(404)
  expect((await get(`/@id/${'x'.repeat(400)}`)).status).toBe(404)
  expect((await get(`/${'я/'.repeat(900)}`)).status).toBe(400)
  expect(errors).toEqual([])
})

test('says what runs and whether its database answers', async () => {
  const store = new MemoryStore()
  const { url } = await serve({ database: store, revision: 'abc123' })
  const read = () => fetch(new URL('/api/readiness', url))
  const ready = await read()
  expect(ready.status).toBe(200)
  expect(await ready.json()).toEqual({
    status: 'ok',
    revision: 'abc123',
    checks: [
      { name: 'game', status: 'ok' },
      { name: 'database', status: 'ok' },
    ],
  })
  const broken = new MemoryStore()
  broken.ping = () => Promise.reject(new Error('secret-host refused'))
  const other = await serve({ database: broken, onError: () => {} })
  const failed = await fetch(new URL('/api/readiness', other.url))
  expect(failed.status).toBe(503)
  const text = await failed.text()
  expect(text).toContain('unreachable')
  expect(text).not.toContain('secret-host')
})

test('an imitated bad network delays both ways and keeps the order', async () => {
  const { url } = await serve({ network: { lagMs: 80, jitterMs: 40 } })
  const match = await connect<typeof game>({ url: url.href }).join('field')
  for (let x = 1; x <= 30; x++) match.send({ x })
  await until(() => match.state.players[match.me]?.x === 30, 'the last input')
  await until(() => match.latency !== null, 'the latency')
  expect(match.latency!).toBeGreaterThan(75)
})

test('a page moves its own player before the server has heard of it', async () => {
  const run = (own: { x: number }, dx: number, dt: number) =>
    void (own.x += dx * 100 * dt)
  const track = room({
    maxPlayers: 2,
    tickRate: 30,
    input: v.object({ dx: v.number() }),
    interpolate: { 'runners.*.x': 'linear' },
    state: () => ({ runners: {} as Record<string, { x: number }> }),
    hidden: () => ({ dx: 0 }),
    onJoin: ({ state, player }) => void (state.runners[player.id] = { x: 0 }),
    onInput: ({ hidden, input }) => void (hidden.dx = input.dx),
    tick({ state, hidden, dt }) {
      for (const runner of Object.values(state.runners))
        run(runner, hidden.dx, dt)
    },
  })
  const duel = room({
    maxPlayers: 2,
    input: v.object({ dx: v.number() }),
    state: () => ({ runners: {} as Record<string, { x: number }> }),
  })
  const racing = gamerstack({ rooms: { track, duel } })
  const server = await serveGame(racing, {
    port: 0,
    secret: 'test',
    network: { lagMs: 200, jitterMs: 0 },
  })
  servers.push(server)
  const client = connect<typeof racing>({ url: server.url.href })
  const predict = {
    own: 'runners.*',
    step: (
      own: { x: number },
      { input, dt }: { input: { dx: number } | null; dt: number },
    ) => run(own, input?.dx ?? 0, dt),
  } as const
  const match = await client.join('track', { predict })
  await until(() => match.latency !== null, 'the latency')
  const x = () => match.sample().runners[match.me]!.x
  match.send({ dx: 1 })
  await Bun.sleep(100)
  expect(match.state.runners[match.me]!.x).toBe(0)
  expect(x()).toBeGreaterThan(5)
  await until(() => match.state.runners[match.me]!.x > 20, 'the server')
  expect(x()).toBeGreaterThan(match.state.runners[match.me]!.x)
  match.send({ dx: 0 })
  await Bun.sleep(1_000)
  expect(x()).toBeCloseTo(match.state.runners[match.me]!.x, 1)
  match.leave()
  await expect(client.join('duel', { predict })).rejects.toThrow('tickRate')
})

test('bots fill the rooms and report on the server', async () => {
  const { url } = await serve()
  const report = await runBots({
    url: url.href,
    room: 'field',
    rooms: 3,
    playersPerRoom: 4,
    seconds: 1,
    input: ({ random }) => ({ x: Math.round(random() * 100) }),
  })
  expect(report).toMatchObject({ rooms: 3, players: 12, client: { lost: 0 } })
  expect(report.server!.ticks).toBeGreaterThan(60)
  expect(report.server!.errors).toBe(0)
})

test('production refuses to start without what it needs', async () => {
  const run = (env: Record<string, string>) => {
    const child = Bun.spawnSync(
      [
        process.execPath,
        '-e',
        `
        import { serveGame } from ${JSON.stringify(join(import.meta.dir, 'server.ts'))}
        import { gamerstack, leaderboard, room } from ${JSON.stringify(join(import.meta.dir, 'index.ts'))}
        import * as v from 'valibot'
        const a = room({ maxPlayers: 1, input: v.object({}), state: () => ({}) })
        await serveGame(gamerstack({ rooms: { a }, leaderboards: { b: leaderboard() } }), { port: 0, secret: process.env.SECRET })
      `,
      ],
      {
        cwd: import.meta.dir,
        env: { ...process.env, NODE_ENV: 'production', ...env },
      },
    )
    return child.stderr.toString()
  }
  expect(run({})).toContain('GAMERSTACK_SECRET')
  expect(run({ SECRET: 'x' })).toContain('DATABASE_URL')
})

test('a tick that never ends takes the process down with a reason', async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      '-e',
      `
      import { startWatchdog } from ${JSON.stringify(join(import.meta.dir, 'watchdog.ts'))}
      const dog = await startWatchdog(['arena', 'duel'], 2)
      await Bun.sleep(3500)
      console.log('alive')
      dog.enter('duel')
      while (true) {}
    `,
    ],
    { stdout: 'pipe', stderr: 'pipe' },
  )
  await child.exited
  expect(await new Response(child.stdout).text()).toBe('alive\n')
  expect(await new Response(child.stderr).text()).toContain(
    'last in room "duel"',
  )
  expect(child.signalCode).toBe('SIGKILL')
}, 20_000)

test('states travel compressed', async () => {
  const { port } = await serve()
  const sent = async (extensions: string) => {
    let bytes = 0
    const socket = await Bun.connect({
      hostname: '127.0.0.1',
      port,
      socket: { data: (_, data) => void (bytes += data.length) },
    })
    const hello = JSON.stringify({
      t: 'hello',
      v: PROTOCOL_VERSION,
      room: 'field',
    })
    socket.write(
      `GET /_gamer/ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n${extensions}\r\n`,
    )
    await until(() => bytes, 'the upgrade')
    bytes = 0
    // A masked text frame; a mask of zeros leaves the text as it is.
    socket.write(
      Buffer.concat([
        Buffer.from([0x81, 0x80 | hello.length, 0, 0, 0, 0]),
        Buffer.from(hello),
      ]),
    )
    await until(() => bytes > 200, 'the state')
    await Bun.sleep(100)
    socket.end()
    return bytes
  }
  const plain = await sent('')
  const packed = await sent('Sec-WebSocket-Extensions: permessage-deflate\r\n')
  expect(packed).toBeLessThan(plain * 0.85)
})

test('a leaderboard of the day and of the week', async () => {
  const board = leaderboard({ keep: 'total', periods: ['day', 'week'] })
  const store = new MemoryStore()
  const scoring = gamerstack({
    rooms: {
      field: room({
        maxPlayers: 4,
        input: v.object({}),
        state: () => ({}),
        onInput: ({ player, room }) => room.score(board, player, 2),
      }),
    },
    leaderboards: { board },
  })
  // Of a day long gone; it counts for all time only.
  await store.write({
    id: 'old',
    at: 0,
    players: [{ id: 'p_old', name: 'Old' }],
    data: [],
    scores: ['board', periodBoard('board', 'day', 0)].map((name) => ({
      board: name,
      playerId: 'p_old',
      value: 9,
      keep: 'total',
      order: 'desc',
    })),
  })
  const server = await serveGame(scoring, {
    port: 0,
    secret: 'test',
    database: store,
  })
  servers.push(server)
  const client = connect<typeof scoring>({ url: server.url.href, name: 'Anna' })
  ;(await client.join('field')).send({})
  const names = async (period?: 'day' | 'week') =>
    (await client.leaderboard('board', period ? { period } : {})).map(
      ({ name, score }) => [name, score],
    )
  await until(async () => (await names()).length === 2, 'the score')
  expect(await names()).toEqual([
    ['Old', 9],
    ['Anna', 2],
  ])
  await Bun.sleep(0)
  await until(async () => (await names('day')).length, 'the day')
  expect(await names('day')).toEqual([['Anna', 2]])
  expect(await names('week')).toEqual([['Anna', 2]])
  const wrong = await fetch(
    new URL('/_gamer/leaderboards/board?period=year', server.url),
  )
  expect(wrong.status).toBe(404)
})

test('a week begins on Monday', () => {
  const week = (day: string) => periodBoard('b', 'week', Date.parse(day))
  expect(week('2026-12-27T23:59:59Z')).toBe('b@week:2026-12-21')
  expect(week('2026-12-28T00:00:00Z')).toBe('b@week:2026-12-28')
  expect(week('2027-01-03T12:00:00Z')).toBe('b@week:2026-12-28')
  expect(periodBoard('b', 'day', Date.parse('2026-12-29T22:00:00Z'))).toBe(
    'b@day:2026-12-29',
  )
})
