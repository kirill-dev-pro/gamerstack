// Three games on one server. Whoever opens one is in it at once: a person
// takes the place of a computer player, and gives it back when they leave.
import { gamerstack } from 'gamerstack'

import { career, durakAwards, raceAwards, snakeAwards } from './awards'
import { durak } from './durak/game'
import { bestLap, race } from './race/game'
import { longestSnake, snakes } from './snakes/game'

export const game = gamerstack({
  rooms: { snakes, race, durak },
  leaderboards: { longestSnake, bestLap },
  achievements: { ...snakeAwards, ...raceAwards, ...durakAwards },
  data: { career },
})
