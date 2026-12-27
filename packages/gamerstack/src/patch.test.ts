import { expect, test } from 'bun:test'

import { advance, applyPatch, cloneState } from './patch.ts'
import { seededRandom } from './room-instance.ts'

test('a client that applies every patch ends with the state of the server', () => {
  const random = seededRandom(7)
  const pick = (n: number) => Math.floor(random() * n)
  const value = (depth: number): unknown => {
    const kind = pick(depth > 2 ? 4 : 6)
    if (kind === 0) return pick(5)
    if (kind === 1) return `s${pick(5)}`
    if (kind === 2) return random() < 0.5
    if (kind === 3) return null
    if (kind === 4)
      return Array.from({ length: pick(3) }, () => value(depth + 1))
    return Object.fromEntries(
      Array.from({ length: pick(4) }, () => [`k${pick(6)}`, value(depth + 1)]),
    )
  }
  const mutate = (target: Record<string, unknown>) => {
    const key = `k${pick(6)}`
    const child = target[key]
    if (child && typeof child === 'object' && random() < 0.6)
      mutate(child as Record<string, unknown>)
    else if (random() < 0.25) delete target[key]
    else if (random() < 0.1) target[key] = undefined
    else target[key] = value(0)
  }
  const live: Record<string, unknown> = {}
  const sent = {}
  let client = {}
  for (let i = 0; i < 5_000; i++) {
    for (let n = pick(4); n >= 0; n--) mutate(live)
    const before = JSON.stringify(client)
    const old = client
    const patch = advance(sent, live)
    if (patch) client = applyPatch(client, JSON.parse(JSON.stringify(patch)))
    // The state is as JSON sees it: a key set to undefined is not there.
    expect(client).toEqual(JSON.parse(JSON.stringify(live)))
    expect(JSON.stringify(old)).toBe(before)
  }
})

test('nothing changed is nothing to send', () => {
  const state = { a: { b: [1, { c: Number.NaN }] }, d: null }
  const sent = cloneState(state)
  expect(advance(sent, state)).toBeNull()
})

test('what was sent does not follow later changes of the state', () => {
  const state = { list: [{ x: 1 }] }
  const sent = {}
  advance(sent, state)
  state.list[0]!.x = 2
  expect(sent).toEqual({ list: [{ x: 1 }] })
  expect(advance(sent, state)).toEqual({ s: { list: [{ x: 2 }] } })
})

test('state JSON cannot carry is refused with its place', () => {
  expect(() => cloneState({ a: { b: new Map() } })).toThrow(
    'state.a.b is a Map',
  )
  expect(() => advance({}, { at: new Date() })).toThrow('state.at is a Date')
  expect(() => advance({ a: { b: 1 } }, { a: { b: () => {} } })).toThrow(
    'state.a.b is a function',
  )
})

test('a key named __proto__ changes no prototype', () => {
  const state = JSON.parse('{"names":{"__proto__":{"admin":true}}}')
  const sent = {}
  const patch = advance(sent, state)
  expect(patch).toEqual({ s: { names: {} } })
  const applied = applyPatch(
    {},
    JSON.parse('{"m":{"__proto__":{"s":{"x":1}}}}'),
  )
  expect(({} as { x?: number }).x).toBeUndefined()
  expect(Object.getPrototypeOf(applied)).toBe(Object.prototype)
})
