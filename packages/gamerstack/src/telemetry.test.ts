import { expect, test } from 'bun:test'
import * as v from 'valibot'

import { GameHost } from './host.ts'
import { gamerstack, room } from './index.ts'
import { startTelemetry } from './telemetry.ts'

function setup(
  answer: () => Response | Promise<Response> = () =>
    new Response(null, { status: 204 }),
) {
  const host = new GameHost({
    game: gamerstack({
      rooms: {
        a: room({ maxPlayers: 2, input: v.object({}), state: () => ({}) }),
      },
    }),
    secret: 's',
    release: 'r1',
  })
  const sent: { url: string; auth: string; body: any }[] = []
  const telemetry = startTelemetry(
    {
      url: 'https://host.test/api/telemetry/v1/',
      token: 't',
      version: '1.0.0',
      revision: 'abc',
      release: 'r1',
    },
    host,
    async (url, init) => {
      sent.push({
        url,
        auth: new Headers(init.headers).get('authorization')!,
        body: JSON.parse(String(init.body)),
      })
      return answer()
    },
  )
  const value = (
    batch: number,
    name: string,
    labels: Record<string, string> = {},
  ) =>
    sent[batch]!.body.metrics.find(
      (m: any) =>
        m.name === name &&
        Object.entries(labels).every(([k, x]) => m.labels[k] === x),
    )?.value
  return { host, telemetry, sent, value }
}

test('sends what happened since the last report', async () => {
  const { host, telemetry, sent, value } = setup()
  for (const late of [0.4, 3, 300]) host.stats.tickLate.record(late)
  host.stats.bytesOut = 500
  await telemetry.flush()
  expect(sent[0]).toMatchObject({
    url: 'https://host.test/api/telemetry/v1/events',
    auth: 'Bearer t',
    body: {
      runtime: 'gamerstack',
      version: '1.0.0',
      release: 'abc',
      errors: [],
    },
  })
  const late = 'bh_game_tick_late_ms_bucket'
  expect(['1', '5', '200', '+Inf'].map((le) => value(0, late, { le }))).toEqual(
    [1, 2, 2, 3],
  )
  expect(value(0, 'bh_game_bytes_sent')).toBe(500)
  expect(value(0, 'bh_game_players', { room: 'a' })).toBe(0)
  host.stats.bytesOut = 700
  await telemetry.flush()
  expect(value(1, 'bh_game_bytes_sent')).toBe(200)
  expect(value(1, late)).toBeUndefined()
  await telemetry.stop()
})

test('the same error is sent once with its count', async () => {
  const { telemetry, sent, value } = setup()
  const error = new TypeError('no tank')
  telemetry.capture(error, 'arena.tick')
  telemetry.capture(error, 'arena.tick')
  telemetry.capture('text', 'arena.tick')
  await telemetry.stop()
  expect(sent[0]!.body.errors).toMatchObject([
    {
      source: 'process',
      name: 'TypeError',
      message: 'no tank',
      count: 2,
      context: { where: 'arena.tick' },
    },
    { name: 'Error', message: 'text', count: 1 },
  ])
  expect(value(0, 'bh_app_errors')).toBe(3)
})

test('a server that cannot keep up says so', async () => {
  const { host, telemetry, sent } = setup()
  for (let i = 0; i < 1_000; i++) host.stats.tickLate.record(1)
  host.stats.ticksDropped = 5
  await telemetry.flush()
  host.stats.ticksDropped = 105
  for (let i = 0; i < 1_000; i++) host.stats.tickLate.record(1)
  await telemetry.stop()
  expect(sent[0]!.body.errors).toEqual([])
  expect(sent[1]!.body.errors).toMatchObject([
    { name: 'GameOverloaded', context: { ticksDropped: 100, ticksRun: 1_000 } },
  ])
})

test('a platform that does not answer does not disturb the game', async () => {
  const { telemetry } = setup(() => Promise.reject(new Error('offline')))
  telemetry.capture(new Error('x'), 'y')
  await telemetry.stop()
})
