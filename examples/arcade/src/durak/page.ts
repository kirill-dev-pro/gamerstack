import { Shell } from '../shell'
import { tone } from '../sound'
import { Table } from './table'

export function play(root: HTMLElement): void {
  const table = new Table(root, (move) => shell.match?.send(move))
  const shell = new Shell(root, 'durak', (match) => {
    const show = () => {
      const { state, me } = match
      table.show(state as Parameters<Table['show']>[0], me)
      shell.headline(
        state.phase !== 'over'
          ? ''
          : state.fool === me
            ? 'You are the durak!'
            : state.news,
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
