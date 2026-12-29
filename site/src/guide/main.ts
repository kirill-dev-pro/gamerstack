import { connect } from 'gamerstack/client'

import type { game } from './game'

const canvas = document.querySelector('canvas')!
const ctx = canvas.getContext('2d')!
const match = await connect<typeof game>().join('tag')

canvas.addEventListener('pointermove', ({ offsetX, offsetY }) => {
  const me = match.state.runners[match.me]
  if (!me) return
  const [dx, dy] = [offsetX - me.x, offsetY - me.y]
  const far = Math.max(40, Math.hypot(dx, dy))
  match.send({ dx: dx / far, dy: dy / far })
})

requestAnimationFrame(function frame() {
  ctx.clearRect(0, 0, 600, 400)
  for (const [id, runner] of Object.entries(match.sample().runners)) {
    ctx.fillStyle = runner.it ? 'crimson' : 'royalblue'
    ctx.beginPath()
    ctx.arc(runner.x, runner.y, id === match.me ? 18 : 14, 0, 7)
    ctx.fill()
  }
  requestAnimationFrame(frame)
})
