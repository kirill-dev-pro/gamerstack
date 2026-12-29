import { expect, test } from 'bun:test'
import * as v from 'valibot'

import type { ServerMessage } from './protocol.ts'
import type { Clock } from './scheduler.ts'

import { GameHost, type HostLimits } from './host.ts'
import { gamerstack, room } from './index.ts'
import { PROTOCOL_VERSION } from './protocol.ts'

const counter = room({
  maxPlayers: 2,
  tickRate: 10,
  sendRate: 10,
  input: v.object({ add: v.number() }),
  state: () => ({ sum: 0, ticks: 0, left: [] as string[] }),
  onInput: ({ state, input }) => void (state.sum += input.add),
  onLeave: ({ state, player }) => void state.left.push(player.name),
  tick: ({ state }) => void state.ticks++,
})
const broken = room({
  maxPlayers: 2,
  tickRate: 10,
  input: v.object({}),
  state: () => ({}),
  tick() {
    throw new Error('bug')
  },
})
const game = gamerstack({ rooms: { counter, broken } })

const lastAck = (messages: ServerMessage[]) =>
  messages.findLast((message) => message.t === 'a')

function world(limits: Partial<HostLimits> = {}) {
  let now = 0
  let timers: { at: number; fn: () => void }[] = []
  const clock: Clock = {
    now: () => now,
    after(ms, fn) {
      const timer = { at: now + ms, fn }
      timers.push(timer)
      return () => void (timers = timers.filter((other) => other !== timer))
    },
  }
  const errors: string[] = []
  const host = new GameHost({
    game,
    secret: 'test',
    release: 'one',
    clock,
    limits,
    onError: (_, where) => void errors.push(where),
  })
  return {
    host,
    errors,
    advance(ms: number) {
      const end = now + ms
      for (;;) {
        const next = timers.toSorted((a, b) => a.at - b.at)[0]
        if (!next || next.at > end) break
        timers = timers.filter((timer) => timer !== next)
        now = Math.max(now, next.at)
        next.fn()
      }
      now = end
    },
    async client(hello: Record<string, unknown> = {}) {
      const received: ServerMessage[] = []
      const client = {
        received,
        reads: true,
        closed: null as string | null,
        take: () => received.splice(0),
        find: <T extends ServerMessage['t']>(t: T) =>
          received.findLast((m) => m.t === t) as
            | Extract<ServerMessage, { t: T }>
            | undefined,
        session: host.connect({
          send(json): boolean {
            received.push(...([JSON.parse(json)].flat() as ServerMessage[]))
            return client.reads
          },
          close(_, reason) {
            client.closed ??= reason
            queueMicrotask(() => client.session.closed())
          },
        }),
      }
      await client.session.message(
        JSON.stringify({
          t: 'hello',
          v: PROTOCOL_VERSION,
          room: 'counter',
          ...hello,
        }),
      )
      return client
    },
  }
}

test('players share a room until it is full', async () => {
  const { client, host } = world()
  const rooms = []
  for (let i = 0; i < 3; i++)
    rooms.push((await client()).find('welcome')!.room.id)
  expect(rooms[1]).toBe(rooms[0]!)
  expect(rooms[2]).not.toBe(rooms[0]!)
  expect(host.summary()).toEqual({ rooms: 2, players: 3 })
})

test('a lost player returns to the same place', async () => {
  const { client, advance } = world()
  const anna = await client({ name: 'Anna' })
  const ben = await client({ name: 'Ben' })
  const {
    token,
    room: { id },
  } = anna.find('welcome')!
  anna.session.closed()
  expect(ben.find('players')!.players.map((p) => p.connected)).toEqual([
    false,
    true,
  ])
  advance(19_000)
  const again = await client({ token, resume: id })
  expect(again.find('welcome')!.me).toBe(anna.find('welcome')!.me)
  expect(again.find('f')!.s).toMatchObject({ left: [] })
  advance(60_000)
  expect(ben.find('players')!.players).toHaveLength(2)
})

test('a place is given away after 20 seconds and cannot be taken by another', async () => {
  const { client, advance } = world()
  const anna = await client({ name: 'Anna' })
  const ben = await client()
  const {
    token,
    room: { id },
  } = anna.find('welcome')!
  expect((await client({ resume: id })).find('refused')!.code).toBe('gone')
  const forged = token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))
  expect(
    (await client({ token: forged, resume: id })).find('refused')!.code,
  ).toBe('gone')
  anna.session.closed()
  advance(20_100)
  expect(ben.find('d')!.p.s).toMatchObject({ ticks: expect.any(Number) })
  expect(ben.find('players')!.players).toHaveLength(1)
  expect((await client({ token, resume: id })).find('refused')!.code).toBe(
    'gone',
  )
})

test('a second tab takes over and the first one closing changes nothing', async () => {
  const { client, advance } = world()
  const first = await client()
  const { token } = first.find('welcome')!
  const second = await client({ token })
  expect(first.find('end')!.reason).toBe('replaced')
  expect(first.closed).toBe('replaced')
  await Promise.resolve()
  advance(30_000)
  expect(second.find('players')!.players).toEqual([
    expect.objectContaining({ connected: true }),
  ])
})

test('private rooms are entered with their code only', async () => {
  const { client } = world()
  const host = await client({ private: true })
  const { code, id } = host.find('welcome')!.room
  expect(code).toMatch(/^[A-Z]{5}$/)
  expect((await client()).find('welcome')!.room.id).not.toBe(id)
  expect(
    (await client({ code: ` ${code!.toLowerCase()} ` })).find('welcome')!.room
      .id,
  ).toBe(id)
  expect((await client({ code })).find('refused')!.code).toBe('full')
  expect((await client({ code: 'NOPES' })).find('refused')!.code).toBe(
    'no_room',
  )
})

test('an empty room closes and the server stops ticking', async () => {
  const { client, advance, host } = world()
  const anna = await client()
  await anna.session.message('{"t":"leave"}')
  expect(host.summary()).toEqual({ rooms: 1, players: 0 })
  advance(30_100)
  expect(host.summary().rooms).toBe(0)
  const ticks = host.stats.tickLate.snapshot().count
  advance(60_000)
  expect(host.stats.tickLate.snapshot().count).toBe(ticks)
})

test('a client that does not read gets a snapshot later, not a queue', async () => {
  const { client, advance } = world()
  const anna = await client()
  await client()
  anna.reads = false
  advance(1_000)
  anna.take()
  advance(2_000)
  expect(anna.take()).toEqual([])
  anna.reads = true
  anna.session.drained()
  advance(500)
  const [first, ...rest] = anna.take()
  expect(first!.t).toBe('f')
  expect(rest.map((m) => m.t)).toContain('d')
  expect(anna.closed).toBeNull()
  anna.reads = false
  advance(11_000)
  expect(anna.closed).toBe('too slow')
})

test('inputs that are wrong or too many are dropped', async () => {
  const { client, advance, host } = world()
  const anna = await client()
  await anna.session.message('{"t":"i","d":{"add":"x"}}')
  for (let i = 0; i < 100; i++)
    await anna.session.message('{"t":"i","d":{"add":1}}')
  advance(200)
  const sums = anna.received.flatMap((m) => (m.t === 'd' ? [m.p.s?.sum] : []))
  expect(sums.find((sum) => sum !== undefined)).toBe(59)
  expect(host.stats.inputsRejected).toBe(42)
})

test('malformed messages close the connection and nothing else', async () => {
  const { client, host } = world()
  await client()
  for (const text of ['nope', 'null', '[]', '{"t":"what"}', '{"t":"hello"}']) {
    const bad = await client()
    await bad.session.message(text)
    expect([text, bad.closed]).toEqual([text, 'bad message'])
  }
  for (const hello of [{ room: '__proto__' }, { room: 7 }, { room: 'other' }])
    expect((await client(hello)).find('refused')!.code).toBe('no_room')
  expect((await client({ v: 99 })).find('refused')!.code).toBe('bad_request')
  expect(host.summary().rooms).toBeGreaterThan(0)
})

test('a room that keeps failing is closed, the others go on', async () => {
  const { client, advance, errors, host } = world()
  const good = await client()
  const bad = await client({ room: 'broken' })
  advance(1_000)
  expect(bad.find('end')!.reason).toBe('error')
  expect(errors).toEqual(['broken.tick', 'broken.tick', 'broken.tick'])
  expect(good.closed).toBeNull()
  expect(host.summary().rooms).toBe(1)
})

test('a draining server finishes its matches and takes nobody new', async () => {
  const { client, advance, host } = world()
  const anna = await client()
  const {
    token,
    room: { id },
  } = anna.find('welcome')!
  let drained = false
  host.onDrained = () => void (drained = true)
  host.drain(60_000)
  expect(anna.find('draining')!.ms).toBe(60_000)
  expect((await client()).find('refused')!.code).toBe('draining')
  anna.session.closed()
  const again = await client({ token, resume: id })
  expect(again.find('f')).toBeDefined()
  advance(5_000)
  expect(drained).toBe(false)
  await again.session.message('{"t":"leave"}')
  expect(drained).toBe(true)
})

test('the number of rooms is limited', async () => {
  const { client } = world({ maxRooms: 1 })
  await client({ private: true })
  expect((await client()).find('refused')!.code).toBe('full')
})

test('names are one short line', async () => {
  const { client } = world()
  const anna = await client({ name: `  A\n\u202e\u0000nna ${'x'.repeat(50)}` })
  const [player] = anna.find('players')!.players
  expect(player!.name).toMatch(/^A nna x+$/)
  expect(player!.name.length).toBeLessThanOrEqual(24)
  const other = await client({ name: ' \u200b ' })
  expect(other.find('players')!.players[1]!.name).toMatch(/^Guest /)
})

test('the events of a tick travel with its state in one message', async () => {
  const noisy = room({
    maxPlayers: 1,
    tickRate: 30,
    sendRate: 10,
    input: v.object({}),
    state: () => ({ n: 0 }),
    tick({ state, room }) {
      state.n++
      room.send('all', 'tick', state.n)
    },
  })
  const frames: ServerMessage[][] = []
  const { RoomInstance } = await import('./room-instance.ts')
  const instance = new RoomInstance({
    id: 'r',
    type: 'noisy',
    definition: noisy,
    seed: 1,
    elapsed: () => 0,
    sink: {
      send: (_, json) => frames.push([JSON.parse(json)].flat()) > 0,
      kick() {},
      ended() {},
      error() {},
    },
  })
  instance.join({ id: 'a', name: 'A' }, null as never)
  frames.length = 0
  for (let i = 0; i < 6; i++) instance.step()
  expect(frames.map((frame) => frame.map((m) => m.t))).toEqual([
    ['e', 'e', 'e', 'd'],
    ['e', 'e', 'e', 'd'],
  ])
})

test('a client that counts its inputs hears which the state knows', async () => {
  const { client, advance } = world()
  const anna = await client()
  const ben = await client()
  const { token } = anna.find('welcome')!
  expect(anna.find('welcome')!.tickRate).toBe(10)
  const say = (who: typeof anna, n?: unknown) =>
    who.session.message(JSON.stringify({ t: 'i', d: { add: 1 }, n }))
  await say(anna, 6)
  await say(anna, 7)
  for (const n of [undefined, 'x', 1.5, null]) await say(ben, n)
  advance(300)
  expect(lastAck(anna.take())).toMatchObject({ n: 7 })
  expect(lastAck(ben.take())).toBeUndefined()
  // Told once, not with every state.
  advance(300)
  expect(anna.find('d')).toBeDefined()
  expect(lastAck(anna.take())).toBeUndefined()

  // The same person in a new page, which begins to count again.
  await say(anna, 8)
  const again = await client({ token })
  advance(300)
  expect(lastAck(again.take())).toBeUndefined()
  await say(again, 1)
  advance(300)
  expect(lastAck(again.take())).toMatchObject({ n: 1 })
})
