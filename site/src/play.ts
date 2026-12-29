// The page of one game: `data-game` on the body says which.
import '@fontsource-variable/gabarito'
import './play.css'

const pages = {
  durak: () => import('../../examples/arcade/src/durak/page.ts'),
  race: () => import('../../examples/arcade/src/race/page.ts'),
  snakes: () => import('../../examples/arcade/src/snakes/page.ts'),
}
const { play } = await pages[document.body.dataset.game as keyof typeof pages]()
play(document.querySelector<HTMLElement>('#game')!)
