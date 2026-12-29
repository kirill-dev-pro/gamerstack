import '@fontsource/press-start-2p'
import { connect, JoinError } from 'gamerstack/client'

import type { game } from './game'

import { Battle } from './battle'
import { Controls } from './controls'
import { predict } from './drive'
import { FONT, Picture } from './picture'
import { mute } from './sound'

const byId = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T
const canvas = byId<HTMLCanvasElement>('field')
const menu = byId<HTMLFormElement>('menu')
const nameInput = byId<HTMLInputElement>('name')
const picture = new Picture(canvas)
const battle = new Battle(picture, new Controls(byId('cross'), byId('fire')))
const client = (name?: string) => connect<typeof game>(name ? { name } : {})
const notice = (text: string) => (byId('notice').textContent = text)

// Somebody sent the address of their battle.
const code = new URLSearchParams(location.search).get('room')
if (code) {
  menu.querySelector('[value=play]')!.textContent = 'Join your friends'
  menu.querySelector<HTMLElement>('[value=private]')!.hidden = true
}
nameInput.value = localStorage.getItem('tanks.name') ?? ''

function show(playing: boolean): void {
  menu.hidden = playing
  byId('bar').hidden = !playing
  byId('pad').hidden = !playing
  document.body.classList.toggle('playing', playing)
}

menu.addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.submitter as HTMLButtonElement | null
  const name = nameInput.value.trim()
  localStorage.setItem('tanks.name', name)
  byId('problem').textContent = ''
  try {
    const match = await client(name).join('arena', {
      predict,
      ...(code ? { code } : {}),
      ...(button?.value === 'private' ? { private: true } : {}),
    })
    show(true)
    ;(document.activeElement as HTMLElement | null)?.blur()
    if (match.code)
      history.replaceState(null, '', `?room=${encodeURIComponent(match.code)}`)
    match.on('disconnected', () => notice('Connection lost, returning'))
    match.on('reconnected', () => notice(''))
    battle.enter(match, (reason) => {
      show(false)
      notice('')
      if (reason === 'replaced')
        byId('problem').textContent = 'You play in another tab'
      else if (reason !== 'left')
        byId('problem').textContent = 'The battle is over'
      void showRecords()
    })
  } catch (error) {
    byId('problem').textContent =
      error instanceof JoinError ? error.message : 'Could not start the game'
  }
})
byId('leave').addEventListener('click', () => battle.leave())

byId('invite').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(location.href)
    notice('Link copied')
  } catch {
    notice(location.href)
  }
  setTimeout(() => notice(''), 2_500)
})

let quiet = false
byId('sound').addEventListener('click', () => {
  mute((quiet = !quiet))
  byId('sound').textContent = quiet ? 'Sound on' : 'Sound off'
  byId('sound').blur()
})

async function showRecords() {
  const rows = await client()
    .leaderboard('kills', { limit: 5 })
    .catch(() => [])
  byId('records').replaceChildren(
    ...rows.map((row) => {
      const item = document.createElement('li')
      for (const cell of [row.name.slice(0, 14), row.score]) {
        const span = document.createElement('span')
        // Names come from other players: text, never markup.
        span.textContent = String(cell)
        item.append(span)
      }
      return item
    }),
  )
}
void showRecords()

const fit = () => picture.fit(innerWidth < innerHeight)
window.addEventListener('resize', fit)
fit()

function draw(now: number) {
  requestAnimationFrame(draw)
  if (battle.match) battle.draw(now)
  else picture.title(now)
}
void document.fonts.load(FONT).finally(() => requestAnimationFrame(draw))
