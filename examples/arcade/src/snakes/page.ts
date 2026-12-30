import { colorOf, picture, Shell, Steering, type Match } from '../shell'
import { tone } from '../sound'
import { nameOf, say } from '../words'
import { Garden } from './draw'
import { shown } from './world'

export function play(root: HTMLElement): void {
  const garden = new Garden()
  let match: Match<'snakes'> | null = null
  const shell = new Shell(root, 'snakes', (entered) => {
    match = entered
    entered.onEvent('apple', () => tone(620, 900, 80, 0.05))
    entered.onEvent('crash', (data) => {
      const { id, by, x, y } = data as Record<'id' | 'by', string> &
        Record<'x' | 'y', number>
      const { color = 0 } = entered.state.snakes[id] ?? {}
      garden.crash(x, y, color, performance.now())
      if (id === entered.me) tone(300, 70, 500, 0.12)
      else if (by === entered.me) tone(500, 1_100, 260)
    })
  })

  const canvas = picture(root, (ctx, width, height, now) => {
    match = shell.match
    const state = match?.sample() ?? { snakes: {}, apples: {} }
    garden.draw(ctx, width, height, state, match?.me ?? '', now)
    steering.draw(ctx)
  })
  const steering = new Steering(canvas)

  let sent = 0
  setInterval(() => {
    if (!match?.connected) return
    const { dx, dy } = steering.direction()
    const { mouse } = steering
    let to = sent
    if (Math.hypot(dx, dy) > 0.3) to = Math.atan2(dy, dx)
    else if (mouse && Math.hypot(mouse.x, mouse.y) > 20)
      to = Math.atan2(mouse.y, mouse.x)
    if (Math.abs(to - sent) > 0.03) match.send({ to: (sent = to) })
  }, 50)

  setInterval(() => {
    if (!match) return shell.board([])
    const { snakes } = match.state
    shell.board(
      Object.entries(snakes)
        .filter(([, snake]) => snake.alive)
        .sort(([, a], [, b]) => b.length - a.length)
        .map(([id, snake]) => ({
          name: nameOf(snake),
          value: String(shown(snake.length)),
          color: colorOf(snake.color),
          me: id === match!.me,
        }))
        .filter((row, i) => i < 5 || row.me),
    )
    const own = snakes[match.me]
    shell.headline(own && !own.alive ? say().length(shown(own.length)) : '')
  }, 200)
}
