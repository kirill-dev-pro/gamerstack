import {
  connect,
  JoinError,
  type JoinOptions,
  type MatchOf,
} from 'gamerstack/client'

import type { game } from './game'

import { direction, listenTo } from './controls'
import { colorOf, draw, sparkAt } from './draw'
import { tone } from './sound'
import './style.css'

const byId = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T
const canvas = byId<HTMLCanvasElement>('field')
const menu = byId<HTMLFormElement>('menu')
const nameInput = byId<HTMLInputElement>('name')
const notice = (text: string) => (byId('notice').textContent = text)

let match: MatchOf<typeof game, 'field'> | null = null

// The menu. A link with ?room=CODE leads straight to a friend's room.
const invitedTo = () => new URLSearchParams(location.search).get('room')

function showMenu(problem = '') {
  match = null
  sessionStorage.removeItem('playing')
  menu.hidden = false
  byId('hud').hidden = true
  notice('')
  byId('problem').textContent = problem
  byId('play').textContent = invitedTo() ? 'Join your friends' : 'Play'
  byId('private').hidden = Boolean(invitedTo())
  void showRecords()
}

menu.addEventListener('submit', (event) => {
  event.preventDefault()
  const button = event.submitter as HTMLButtonElement | null
  localStorage.setItem('name', nameInput.value)
  void enter(button?.value === 'private')
})

async function enter(isPrivate: boolean) {
  const code = invitedTo()
  byId('problem').textContent = ''
  try {
    await play({
      ...(code ? { code } : {}),
      ...(isPrivate ? { private: true } : {}),
    })
  } catch (error) {
    // That room is over; without the code the menu offers a new game.
    if (error instanceof JoinError && error.code === 'no_room')
      history.replaceState(null, '', location.pathname)
    showMenu(
      error instanceof JoinError ? error.message : 'Could not start the game.',
    )
  }
}

async function play(options: JoinOptions) {
  const name = nameInput.value.trim()
  const client = connect<typeof game>(name ? { name } : {})
  const joined = await client.join('field', options)
  match = joined
  sessionStorage.setItem('playing', 'yes')
  menu.hidden = true
  byId('hud').hidden = false
  ;(document.activeElement as HTMLElement | null)?.blur()
  if (joined.code)
    history.replaceState(null, '', `?room=${encodeURIComponent(joined.code)}`)

  joined.onEvent('coin', (data) => {
    const { by, x, y } = data as { by: string; x: number; y: number }
    sparkAt(x, y)
    if (by === joined.me) tone(700, 1_100, 110)
  })
  joined.onEvent('round-over', () => tone(500, 250, 400))
  joined.on('disconnected', () => notice('Connection lost, returning…'))
  joined.on('reconnected', () => notice(''))
  joined.on('draining', () => notice('A new version is out. Reload to get it.'))
  joined.on('end', (reason) =>
    showMenu(
      reason === 'replaced'
        ? 'You are playing in another tab.'
        : 'The match is over.',
    ),
  )
}

// Friends follow a link; nobody has to type a code.
byId('invite').addEventListener('click', async () => {
  const button = byId('invite')
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches)
      await navigator.share({ title: document.title, url: location.href })
    else {
      await navigator.clipboard.writeText(location.href)
      button.textContent = 'Link copied'
      setTimeout(() => (button.textContent = 'Invite friends'), 2_000)
    }
  } catch {
    // The person closed the share sheet, or the browser keeps the clipboard.
  }
})

function fill(list: HTMLElement, rows: [string, number, string?][]) {
  list.replaceChildren(
    ...rows.map(([name, score, color]) => {
      const item = document.createElement('li')
      const label = document.createElement('span')
      // Names come from other people: always textContent, never innerHTML.
      label.textContent = name
      if (color) label.style.color = color
      item.append(label, String(score))
      return item
    }),
  )
}

async function showRecords() {
  const rows = await connect<typeof game>()
    .leaderboard('mostCoins', { limit: 5, period: 'day' })
    .catch(() => [])
  byId('best').hidden = rows.length === 0
  fill(
    byId('records'),
    rows.map(({ name, score }) => [name, score]),
  )
}

setInterval(() => {
  if (!match) return
  const { phase, left, runners } = match.state
  const rows = Object.values(runners).sort((a, b) => b.coins - a.coins)
  byId('clock').textContent =
    phase === 'play'
      ? String(left)
      : `${rows[0]?.name ?? 'Nobody'} wins! Next round in ${left}`
  byId('clock').classList.toggle('results', phase === 'results')
  fill(
    byId('scores'),
    rows.map(({ name, coins, color }) => [name, coins, colorOf(color)]),
  )
}, 100)

// Inputs are sent when they change; the server remembers the last one.
listenTo(canvas)
let sent = { dx: 0, dy: 0 }
setInterval(() => {
  if (!match?.connected) return
  const next = direction()
  if (Math.hypot(next.dx - sent.dx, next.dy - sent.dy) < 0.02) return
  match.send((sent = next))
}, 1_000 / 30)

requestAnimationFrame(function frame() {
  draw(canvas, match?.sample() ?? null, match?.me ?? '')
  requestAnimationFrame(frame)
})

nameInput.value = localStorage.getItem('name') ?? ''
// A reloaded page goes back to its match: the server keeps the place.
const wasPlaying = sessionStorage.getItem('playing') !== null
showMenu()
if (wasPlaying) void enter(false)
