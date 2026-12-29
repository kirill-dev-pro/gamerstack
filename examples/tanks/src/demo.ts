// What runs on the demo server: the tanks, and the penguins that visitors of
// https://kirill-dev-pro.github.io/gamerstack/ play with each other.
import { gamerstack } from 'gamerstack'

import { floe } from '../../../site/src/game.ts'
import { game as tanks } from './game'

export const game = gamerstack({
  rooms: { ...tanks.rooms, floe },
  leaderboards: tanks.leaderboards,
  data: tanks.data,
  origins: ['https://gamerstack.kcrz.dev', 'https://kirill-dev-pro.github.io'],
})
