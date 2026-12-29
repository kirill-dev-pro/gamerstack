import { expect, test } from 'bun:test'
import * as v from 'valibot'

import type { MatchOf } from './client.ts'

import { gamerstack, nearby, room } from './index.ts'
import { testRoom } from './testing.ts'

const world = room({
  maxPlayers: 2,
  input: v.object({ x: v.number() }),
  state: () => ({
    stage: 1,
    ships: {} as Record<string, { x: number; y: number }>,
  }),
  onJoin({ state, player }) {
    state.ships[player.id] = { x: 0, y: 0 }
  },
  onInput({ state, player, input }) {
    state.ships[player.id]!.x = input.x
  },
  view: ({ state, player }) => ({
    ships: nearby(state.ships, state.ships[player.id], { x: 100, y: 50 }),
    own: player.id,
  }),
})

test('a player gets what is around them', () => {
  const match = testRoom(world)
  const anna = match.join('Anna')
  const ben = match.join('Ben')
  const seen = () => Object.keys(match.viewOf(anna).ships)
  match.input(ben, { x: 100 })
  expect(seen()).toEqual([anna.id, ben.id])
  match.input(ben, { x: 101 })
  expect(seen()).toEqual([anna.id])
  expect(nearby(match.state.ships, undefined, 1_000)).toEqual({})
})

test('the page has the type of the view', () => {
  const game = gamerstack({ rooms: { world } })
  type State = MatchOf<typeof game, 'world'>['state']
  const state: State = { ships: {}, own: 'p' }
  // @ts-expect-error the view leaves this out
  expect(state.stage).toBeUndefined()
})
