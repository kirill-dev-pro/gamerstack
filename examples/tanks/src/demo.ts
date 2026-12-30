// What runs on the demo server: the tanks, the games of examples/arcade, and the
// penguins that visitors of https://gamerstack.kcrz.dev/ play with each other.
import { gamerstack } from 'gamerstack'

import { floe } from '../../../site/src/game.ts'
import { game as arcade } from '../../arcade/src/game'
import { game as tanks } from './game'

export const game = gamerstack({
  rooms: { ...tanks.rooms, ...arcade.rooms, floe },
  leaderboards: { ...tanks.leaderboards, ...arcade.leaderboards },
  achievements: arcade.achievements,
  data: { ...tanks.data, ...arcade.data },
  origins: ['https://gamerstack.kcrz.dev', 'https://kirill-dev-pro.github.io'],
})
