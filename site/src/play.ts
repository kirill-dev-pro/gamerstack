// The page of one game: `data-game` on the body says which.
import '@fontsource-variable/gabarito'
import './play.css'

// In a frame, as in OpenVapor, only the game is there.
if (window.parent !== window) document.documentElement.classList.add('framed')

const pages = {
  durak: () => import('../../examples/arcade/src/durak/page.ts'),
  race: () => import('../../examples/arcade/src/race/page.ts'),
  snakes: () => import('../../examples/arcade/src/snakes/page.ts'),
}
const { play } = await pages[document.body.dataset.game as keyof typeof pages]()
play(document.querySelector<HTMLElement>('#game')!)
