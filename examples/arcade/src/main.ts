// The page of this example; the site has a page of its own for each game.
import { play as durak } from './durak/page'
import { play as race } from './race/page'
import { play as snakes } from './snakes/page'

const games = { snakes, race, durak }
const wanted = new URLSearchParams(location.search).get('game') ?? 'snakes'
const play = Object.hasOwn(games, wanted)
  ? games[wanted as keyof typeof games]
  : snakes
play(document.querySelector<HTMLElement>('#game')!)
