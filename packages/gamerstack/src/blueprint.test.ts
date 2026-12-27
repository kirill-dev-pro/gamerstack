import { expect, test } from 'bun:test'
import * as v from 'valibot'

import { gameBlueprint, renderBlueprint } from './blueprint.ts'
import { gamerstack, leaderboard, room } from './index.ts'

const base = { input: v.object({}), state: () => ({}) }

test('says what the host has to know', () => {
  const game = gamerstack({
    rooms: {
      duel: room({ ...base, maxPlayers: 2 }),
      arena: room({ ...base, maxPlayers: 16, tickRate: 30 }),
    },
    leaderboards: { kills: leaderboard() },
  })
  const blueprint = gameBlueprint(game, '1.2.3')
  expect(blueprint.game).toEqual({
    rooms: [
      { name: 'arena', maxPlayers: 16, tickRate: 30 },
      { name: 'duel', maxPlayers: 2, tickRate: null },
    ],
    leaderboards: ['kills'],
    data: [],
  })
  expect(blueprint.resources.database.required).toBe(true)
  const yaml = renderBlueprint(blueprint)
  expect(Bun.YAML.parse(yaml)).toEqual(blueprint)
  expect(yaml).toStartWith('# Generated')
})

test('a game that saves nothing asks for no database', () => {
  const game = gamerstack({ rooms: { a: room({ ...base, maxPlayers: 1 }) } })
  expect(gameBlueprint(game, '1.0.0').resources.database.required).toBe(false)
})
