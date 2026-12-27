import { connect, JoinError, type MatchOf } from 'gamerstack/client'

import type { game } from './game'

import { ARENA, SHOT, TANK, WALLS } from './arena'

const byId = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T
const canvas = byId<HTMLCanvasElement>('field')
const context = canvas.getContext('2d')!
const form = byId<HTMLFormElement>('start')

const client = (name?: string) => connect<typeof game>(name ? { name } : {})
type Arena = MatchOf<typeof game, 'arena'>
let match: Arena | null = null
let input: Parameters<Arena['send']>[0] = { dx: 0, dy: 0, aim: 0, fire: false }

const bursts: { x: number; y: number; at: number; killed: boolean }[] = []
const keys = new Set<string>()
const pointer = { x: 0, y: 0, down: false }
const color = (index: number) => `hsl(${(index * 137.5) % 360} 75% 60%)`

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.submitter as HTMLButtonElement | null
  const code = byId<HTMLInputElement>('code').value.trim()
  byId('problem').textContent = ''
  try {
    await play(byId<HTMLInputElement>('name').value, {
      ...(code ? { code } : {}),
      ...(button?.value === 'private' ? { private: true } : {}),
    })
    form.hidden = true
    ;(document.activeElement as HTMLElement | null)?.blur()
  } catch (error) {
    byId('problem').textContent =
      error instanceof JoinError ? error.message : 'Could not start the game.'
  }
})

async function play(
  name: string,
  options: { code?: string; private?: boolean },
) {
  const joined = await client(name).join('arena', options)
  match = joined
  const notice = (text: string) => (byId('notice').textContent = text)
  notice('')
  byId('invite').textContent = joined.code ? `Room code: ${joined.code}` : ''
  joined.onEvent('hit', (data) => {
    const { x, y, killed } = data as { x: number; y: number; killed: boolean }
    bursts.push({ x, y, killed, at: performance.now() })
  })
  joined.on('disconnected', () => notice('Connection lost, returning…'))
  joined.on('reconnected', () => notice(''))
  joined.on('end', (reason) => {
    match = null
    form.hidden = false
    notice('')
    byId('problem').textContent =
      reason === 'replaced'
        ? 'You are playing in another tab.'
        : 'The match is over.'
  })
  void showRecords()
}

async function showRecords() {
  const rows = await client()
    .leaderboard('kills', { limit: 5 })
    .catch(() => [])
  fill(
    'records',
    rows.map((row) => [row.name, row.score]),
  )
}
setInterval(() => match && void showRecords(), 5_000)

function fill(id: string, rows: [string, number][]) {
  byId(id).replaceChildren(
    ...rows.map((cells) => {
      const item = document.createElement('li')
      for (const cell of cells) {
        const span = document.createElement('span')
        // Names come from other players: text, never markup.
        span.textContent = String(cell)
        item.append(span)
      }
      return item
    }),
  )
}

window.addEventListener('keydown', (event) => {
  if (form.hidden) keys.add(event.code)
})
window.addEventListener('keyup', (event) => keys.delete(event.code))
window.addEventListener('blur', () => {
  keys.clear()
  pointer.down = false
})
canvas.addEventListener('pointermove', (event) => {
  pointer.x = event.clientX
  pointer.y = event.clientY
})
canvas.addEventListener('pointerdown', () => (pointer.down = true))
window.addEventListener('pointerup', () => (pointer.down = false))

const pressed = (...codes: string[]) => (codes.some((c) => keys.has(c)) ? 1 : 0)

/** The scores sit beside the field where there is room for both. */
const PANEL = 256

function view() {
  const width = innerWidth > 900 ? innerWidth - PANEL : innerWidth
  const scale = Math.min(width / ARENA.width, innerHeight / ARENA.height)
  return {
    scale,
    left: (width - ARENA.width * scale) / 2,
    top: (innerHeight - ARENA.height * scale) / 2,
  }
}

function sendInput() {
  const tank = match?.state.tanks[match.me]
  if (!match || !tank) return
  const { scale, left, top } = view()
  const next = {
    dx: pressed('KeyD', 'ArrowRight') - pressed('KeyA', 'ArrowLeft'),
    dy: pressed('KeyS', 'ArrowDown') - pressed('KeyW', 'ArrowUp'),
    aim: Math.atan2(
      (pointer.y - top) / scale - tank.y,
      (pointer.x - left) / scale - tank.x,
    ),
    fire: pointer.down || keys.has('Space'),
  }
  const changed =
    next.dx !== input.dx ||
    next.dy !== input.dy ||
    next.fire !== input.fire ||
    Math.abs(next.aim - input.aim) > 0.01
  if (changed) match.send((input = next))
}
setInterval(sendInput, 1_000 / 30)

function draw(now: number) {
  requestAnimationFrame(draw)
  const ratio = devicePixelRatio
  canvas.width = innerWidth * ratio
  canvas.height = innerHeight * ratio
  const { scale, left, top } = view()
  context.setTransform(
    scale * ratio,
    0,
    0,
    scale * ratio,
    left * ratio,
    top * ratio,
  )
  context.fillStyle = '#1b222c'
  context.fillRect(0, 0, ARENA.width, ARENA.height)
  context.fillStyle = '#3a4656'
  for (const wall of WALLS)
    context.fillRect(wall.x, wall.y, wall.width, wall.height)
  if (!match) return
  const state = match.sample()

  for (const [id, tank] of Object.entries(state.tanks)) {
    if (tank.respawn > 0) continue
    context.save()
    context.translate(tank.x, tank.y)
    context.save()
    context.rotate(tank.body)
    context.fillStyle = color(tank.color)
    context.fillRect(
      -TANK.radius,
      -TANK.radius * 0.8,
      TANK.radius * 2,
      TANK.radius * 1.6,
    )
    context.restore()
    context.rotate(tank.aim)
    context.fillStyle = '#e8ecf1'
    context.fillRect(0, -4, TANK.radius + 10, 8)
    context.beginPath()
    context.arc(0, 0, TANK.radius * 0.5, 0, Math.PI * 2)
    context.fill()
    context.rotate(-tank.aim)
    context.textAlign = 'center'
    context.font = `${id === match.me ? 'bold ' : ''}16px system-ui`
    context.fillText(tank.name, 0, -TANK.radius - 16)
    context.fillStyle = '#ffc857'
    context.fillRect(
      -TANK.radius,
      -TANK.radius - 10,
      (TANK.radius * 2 * tank.hp) / TANK.hp,
      4,
    )
    context.restore()
  }
  context.fillStyle = '#ffc857'
  for (const shot of Object.values(state.shots)) {
    context.beginPath()
    context.arc(shot.x, shot.y, SHOT.radius, 0, Math.PI * 2)
    context.fill()
  }
  while (bursts[0] && now - bursts[0].at > 400) bursts.shift()
  context.strokeStyle = '#ffc857'
  context.lineWidth = 4
  for (const burst of bursts) {
    const age = Math.max(0, (now - burst.at) / 400)
    context.globalAlpha = 1 - age
    context.beginPath()
    context.arc(burst.x, burst.y, 10 + age * (burst.killed ? 70 : 25), 0, 7)
    context.stroke()
  }
  context.globalAlpha = 1
}
requestAnimationFrame(draw)

setInterval(() => {
  if (!match) return
  const rows = Object.values(match.state.tanks)
    .sort((a, b) => b.score - a.score)
    .map((tank): [string, number] => [tank.name, tank.score])
  fill('scores', rows.slice(0, 16))
}, 500)
