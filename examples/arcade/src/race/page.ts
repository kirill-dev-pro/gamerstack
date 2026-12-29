import type { State } from './game'

import { colorOf, picture, Shell, Steering, type Match } from '../shell'
import { tone } from '../sound'
import { Kitchen } from './draw'
import { LAPS } from './world'

const PLACES = ['', '1st', '2nd', '3rd', '4th', '5th', '6th']
const nobody: State = { phase: 'ready', left: 0, cars: {} }

export function play(root: HTMLElement): void {
  const kitchen = new Kitchen()
  let match: Match<'race'> | null = null
  const shell = new Shell(root, 'race', (entered) => {
    match = entered
    entered.onEvent('go', () => tone(880, 890, 420))
    entered.onEvent('lap', () => tone(600, 1_000, 160))
    entered.onEvent('fall', (data) => {
      if ((data as { id: string }).id === entered.me) tone(500, 60, 600, 0.1)
    })
    entered.onEvent('finish', (data) => {
      if ((data as { id: string }).id === entered.me) tone(500, 1_300, 500, 0.1)
    })
  })

  const canvas = picture(root, (ctx, width, height, now) => {
    match = shell.match
    kitchen.draw(
      ctx,
      width,
      height,
      match?.sample() ?? nobody,
      match?.me ?? '',
      now,
    )
    steering.draw(ctx)
  })
  const steering = new Steering(canvas)

  let sent = { dx: 0, dy: 0 }
  setInterval(() => {
    if (!match?.connected) return
    const next = steering.direction()
    if (Math.hypot(next.dx - sent.dx, next.dy - sent.dy) < 0.02) return
    match.send((sent = next))
  }, 33)

  let counted = 0
  setInterval(() => {
    if (!match) return shell.board([])
    const { phase, left, cars } = match.state
    const own = cars[match.me]
    shell.board(
      Object.entries(cars)
        .sort(([, a], [, b]) => a.place - b.place)
        .map(([id, car]) => ({
          name: car.name,
          value: car.finished ? '🏁' : `${Math.max(1, car.lap)}/${LAPS}`,
          color: colorOf(car.color),
          me: id === match!.me,
        })),
    )
    if (phase === 'ready' && left !== counted) tone(440, 445, 140)
    counted = phase === 'ready' ? left : 0
    const winner = Object.values(cars).find((car) => car.place === 1)
    shell.headline(
      phase === 'ready'
        ? String(left || '')
        : phase === 'done'
          ? own?.place === 1
            ? 'You win!'
            : `${winner?.name} wins, you are ${PLACES[own?.place ?? 6]}`
          : own?.finished
            ? `${PLACES[own.place]}!`
            : '',
    )
  }, 100)
}
