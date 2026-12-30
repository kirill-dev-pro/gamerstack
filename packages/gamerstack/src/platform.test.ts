import { afterEach, expect, test } from 'bun:test'
import * as v from 'valibot'

import type { GameServer } from './server.ts'
import type { ToPlatform } from './visit.ts'

import { connect } from './client.ts'
import { achievement, gamerstack, room } from './index.ts'
import {
  privateKeyOf,
  publicKeyOf,
  readTicket,
  unseal,
  writeTicket,
} from './platform.ts'
import { publish } from './publish.ts'
import { serveGame } from './server.ts'
import { testRoom } from './testing.ts'

const KEY = privateKeyOf('the secret of the library', 'ticket')
const STRANGER = privateKeyOf('another secret', 'ticket')
const PAGE = 'https://library.example/game/field'
const anna = { id: 'user_anna', name: 'Anna', game: 'field' }
/** A ticket for Anna and the game at this address. */
const ticketFor = (address: string, key = KEY) =>
  writeTicket(key, { ...anna, server: address }, Date.now() + 60_000)

const first = achievement({
  title: { en: 'First step', ru: 'Первый шаг' },
  description: 'Move once',
  icon: '👣',
})
const stranger = achievement({ title: 'Lost', description: 'Not registered' })
const field = room({
  maxPlayers: 4,
  tickRate: 30,
  input: v.object({ which: v.picklist(['first', 'stranger']) }),
  state: () => ({ names: {} as Record<string, string> }),
  onJoin: ({ state, player }) => void (state.names[player.id] = player.name),
  onLeave: ({ state, player }) => void delete state.names[player.id],
  onInput: ({ room, player, input }) =>
    room.award(input.which === 'first' ? first : stranger, player),
})
const game = gamerstack({ rooms: { field }, achievements: { first } })

const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

async function until<T>(read: () => T): Promise<NonNullable<T>> {
  const end = Date.now() + 4_000
  for (;;) {
    const value = read()
    if (value) return value
    if (Date.now() > end) throw new Error('waited too long')
    await Bun.sleep(5)
  }
}

/**
 * OpenVapor's side: reads the key of the game at its address and keeps who has
 * what. `down`: how often it fails first.
 */
function library(down = 0) {
  const calls: { path: string; body: any }[] = []
  const owned = new Set<string>()
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname
      if (path === '/api/platform/key')
        return Response.json({ key: publicKeyOf(KEY) })
      if (down-- > 0) return new Response('restarting', { status: 503 })
      const { token } = (await request.json()) as { token: string }
      const { iss } = JSON.parse(
        Buffer.from(token.split('.')[1]!, 'base64url').toString(),
      )
      const card: any = await (
        await fetch(new URL('/_gamer/platform', iss))
      ).json()
      const body: any = unseal(card.key, 'awards1', token)
      if (!body) return new Response('not yours', { status: 401 })
      calls.push({ path, body })
      const fresh: number[] = []
      for (const [i, award] of body.awards.entries()) {
        const key = JSON.stringify(award)
        if (!owned.has(key)) fresh.push(i)
        owned.add(key)
      }
      return Response.json({ fresh })
    },
  })
  cleanups.push(() => server.stop(true))
  return { url: server.url.href, calls }
}

async function serve(platformUrl: string, onError?: (error: unknown) => void) {
  const server: GameServer = await serveGame(game, {
    port: 0,
    secret: 'test',
    platform: { url: platformUrl },
    onError: onError ?? (() => {}),
  })
  cleanups.push(() => server.stop())
  return server
}

/** This test is a page in a frame of the library. */
function framed(answer: object) {
  const told: ToPlatform[] = []
  const page = new EventTarget() as unknown as Record<string, unknown>
  const parent = {
    postMessage(message: ToPlatform, origin: string) {
      expect(origin).toBe('https://library.example')
      told.push(message)
      if (message.t !== 'hello') return
      const say = (from: string, data: object) => {
        const event = new Event('message')
        Object.assign(event, { origin: from, source: parent, data })
        ;(page as unknown as EventTarget).dispatchEvent(event)
      }
      // Another site may talk too, and is not heard.
      say('https://evil.example', { openvapor: 1, url: 'x', ticket: 'evil' })
      say('https://library.example', { openvapor: 1, url: PAGE, ...answer })
    },
  }
  Object.assign(page, { parent, location: {} })
  Object.assign(globalThis, { window: page })
  cleanups.push(() => delete (globalThis as { window?: unknown }).window)
  return told
}

test('a ticket is good for its key, its time, its game and nothing else', () => {
  const soon = Date.now() + 60_000
  const account = { ...anna, server: 'https://field.example' }
  const ticket = writeTicket(KEY, account, soon)
  const mine = publicKeyOf(KEY)
  const read = (ticket: unknown, host: string | null = 'field.example') =>
    readTicket(mine, ticket, host)
  expect(read(ticket)).toEqual(account)
  expect(readTicket(publicKeyOf(STRANGER), ticket, 'field.example')).toBeNull()
  expect(readTicket(mine, ticket, 'field.example', soon + 1_000)).toBeNull()
  // Another game that got it cannot use it here, and the other way round.
  expect(read(ticket, 'other.example')).toBeNull()
  expect(read(ticket, null)).toBeNull()
  const [version, , signature] = ticket.split('.')
  const payload = Buffer.from(
    '{"sub":"user_boris","game":"field","aud":"https://field.example","exp":9e9}',
  )
  const forged = [version, payload.toString('base64url'), signature].join('.')
  for (const bad of [forged, `${ticket}x`, '', 'ticket2..', null, 7, 'a.b.c'])
    expect(read(bad)).toBeNull()
  // The key of awards is another one, and stays when the version changes.
  const key = () => publicKeyOf(privateKeyOf('test', 'openvapor'))
  expect(key()).toBe(key())
  expect(key()).not.toBe(publicKeyOf(privateKeyOf('test', 'ticket')))
})

test('somebody from OpenVapor plays under their name and earns once', async () => {
  const { url, calls } = library()
  const server = await serve(url)
  const ticket = ticketFor(server.url.origin)
  const told = framed({ ticket, player: { name: 'Anna', image: null } })
  const client = connect<typeof game>({
    url: server.url.href,
    name: 'Somebody else',
    platform: PAGE,
  })
  const match = await client.join('field')
  expect(Object.values(match.state.names)).toEqual(['Anna'])
  expect(told).toContainEqual({
    openvapor: 1,
    t: 'room',
    room: `field:${match.id}`,
  })

  const heard: string[] = []
  match.on('award', ({ id }) => heard.push(id))
  match.send({ which: 'first' })
  match.send({ which: 'first' })
  await until(() => heard.length)
  expect(told.at(-1)).toEqual({ openvapor: 1, t: 'award', id: 'first' })
  // The list is at the address of the game, with every language of it.
  const card = await fetch(new URL('/_gamer/platform', server.url))
  expect(await card.json()).toMatchObject({
    gamerstack: 1,
    achievements: [{ id: 'first', title: { ru: 'Первый шаг' } }],
    about: null,
  })
  expect(calls).toHaveLength(1)
  expect(calls[0]!.body.awards).toEqual([
    { player: 'user_anna', game: 'field', achievement: 'first' },
  ])

  // The same person from another browser is the same player.
  const { me } = match
  match.leave()
  expect(told.at(-1)).toEqual({ openvapor: 1, t: 'room', room: null })
  const again = await connect<typeof game>({
    url: server.url.href,
    platform: PAGE,
  }).join('field')
  expect(again.me).toBe(me)
  again.leave()
})

test('a friend is followed into their room, once', async () => {
  const server = await serve(library().url)
  const url = server.url.href
  const friend = await connect<typeof game>({ url }).join('field', {
    private: true,
  })
  framed({ room: { type: 'field', id: friend.id } })
  const client = connect<typeof game>({ url, platform: PAGE })
  expect(await client.visit()).toEqual({
    player: null,
    language: 'en',
    url: PAGE,
    room: { type: 'field', id: friend.id },
  })
  const match = await client.join('field')
  expect(match.id).toBe(friend.id)
  match.leave()
  const own = await client.join('field')
  expect(own.id).not.toBe(friend.id)
  own.leave()
  friend.leave()
})

test('a guest and a forged ticket earn nothing', async () => {
  const { url, calls } = library()
  const errors: unknown[] = []
  const server = await serve(url, (error) => errors.push(error))
  framed({ ticket: ticketFor(server.url.origin, STRANGER) })
  const client = connect<typeof game>({
    url: server.url.href,
    platform: PAGE,
    name: 'Guest',
  })
  const match = await client.join('field')
  expect(Object.values(match.state.names)).toEqual(['Guest'])
  match.send({ which: 'first' })
  // One that the game does not register is a mistake, for anybody.
  match.send({ which: 'stranger' })
  await until(() => errors.length)
  expect(String(errors[0])).toContain('achievements')
  await Bun.sleep(300)
  expect(calls).toEqual([])
  match.leave()
})

test('what OpenVapor did not hear is told again', async () => {
  const { url, calls } = library(1)
  const errors: unknown[] = []
  const server = await serve(url, (error) => errors.push(error))
  const ticket = ticketFor(server.url.origin)
  framed({ ticket })
  const client = connect<typeof game>({ url: server.url.href, platform: PAGE })
  const match = await client.join('field')
  match.send({ which: 'first' })
  // It stops before the next try: what is waiting still goes out.
  await until(() => errors.length)
  match.leave()
  await server.stop()
  expect(calls.at(-1)?.body.awards).toHaveLength(1)
})

test('awards in a test of the rules', () => {
  const match = testRoom(field)
  const player = match.join('Anna')
  match.input(player, { which: 'first' })
  match.input(player, { which: 'first' })
  match.advance()
  expect(match.awardsOf(player)).toEqual([first])
})

test('an achievement needs words and a room that exists', () => {
  expect(() => achievement({ title: '', description: 'x' })).toThrow('title')
  const lost = achievement({ title: 'a', description: 'b', room: 'nowhere' })
  expect(() =>
    gamerstack({ rooms: { field }, achievements: { lost } }),
  ).toThrow('nowhere')
})

test('nobody from OpenVapor: it is never asked for anything', async () => {
  let asked = 0
  const quiet = Bun.serve({ port: 0, fetch: () => (asked++, new Response()) })
  cleanups.push(() => quiet.stop(true))
  const server = await serve(quiet.url.href)
  const match = await connect<typeof game>({ url: server.url.href }).join(
    'field',
  )
  match.send({ which: 'first' })
  await Bun.sleep(300)
  match.leave()
  expect(asked).toBe(0)
})

test('OpenVapor is away: the player joins as a guest', async () => {
  const server = await serve('http://localhost:1')
  framed({ ticket: ticketFor(server.url.origin) })
  const client = connect<typeof game>({
    url: server.url.href,
    platform: PAGE,
    name: 'Guest',
  })
  const match = await client.join('field')
  expect(Object.values(match.state.names)).toEqual(['Guest'])
  match.leave()
})

test('publish tells what is missing, and then where the game is', async () => {
  const about = {
    title: 'Field',
    tagline: 'A field to walk on',
    description: 'You walk on a field.',
    genres: ['Arcade'],
    developer: 'Me',
    pictures: ['/cover.png'],
  }
  let answer = Response.json({ state: 'waiting', url: null, reason: null })
  const sent: unknown[] = []
  const shelf = Bun.serve({
    port: 0,
    async fetch(request) {
      sent.push(await request.json())
      return answer
    },
  })
  cleanups.push(() => shelf.stop(true))
  const tell = (address: string) => publish(address, shelf.url.href)
  await expect(tell('')).rejects.toThrow('where the game is')
  await expect(tell('http://localhost:1')).rejects.toThrow('does not answer')
  const plain = await serve(shelf.url.href)
  await expect(tell(plain.url.href)).rejects.toThrow('about:')
  const told = await serveGame(
    gamerstack({ rooms: { field }, achievements: { first }, about }),
    { port: 0, secret: 'test' },
  )
  cleanups.push(() => told.stop())
  expect(await tell(told.url.href)).toContain('look at it')
  expect(sent).toEqual([{ url: told.url.href }])
  answer = Response.json({ state: 'published', url: PAGE, reason: null })
  expect(await tell(told.url.href)).toContain(PAGE)
  answer = Response.json({ state: 'rejected', url: null, reason: 'Too small' })
  expect(await tell(told.url.href)).toContain('Too small')
  answer = Response.json({ error: 'Too many wait' }, { status: 429 })
  await expect(tell(told.url.href)).rejects.toThrow('Too many wait')
  expect(() =>
    gamerstack({ rooms: { field }, about: { ...about, genres: [] } }),
  ).toThrow('genres')
})
