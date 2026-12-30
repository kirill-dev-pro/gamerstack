import { Shell } from '../shell'
import { tone } from '../sound'
import { say } from '../words'
import { nameIn, Table } from './table'

export function play(root: HTMLElement): void {
  const table = new Table(root, (move) => shell.match?.send(move))
  const shell = new Shell(root, 'durak', (match) => {
    const show = () => {
      const { state, me } = match
      table.show(state, me)
      shell.headline(
        state.phase !== 'over'
          ? ''
          : state.fool === me
            ? say().youAreDurak
            : say().news[state.news.what](nameIn(state, state.news.who)),
      )
    }
    match.on('state', show)
    match.onEvent('card', () => tone(380, 180, 90))
    match.onEvent('over', (data) => {
      if ((data as { fool: string }).fool === match.me) tone(300, 90, 700, 0.12)
      else tone(500, 1_000, 450)
    })
    // The first state came before these listeners.
    show()
  })
}
