// The old computer at the end of the page. Until somebody presses Play it
// plays with itself, in this browser; then it is one more screen of the match
// on the server.
import { connect, JoinError } from 'gamerstack/client'

import type { Dir } from '../../examples/tanks/src/field.ts'
import type { game, State } from '../../examples/tanks/src/game.ts'
import type { ServerFrame } from '../../packages/gamerstack/src/protocol.ts'

import { Battle } from '../../examples/tanks/src/battle.ts'
import { pilot } from '../../examples/tanks/src/computer.ts'
import { Controls } from '../../examples/tanks/src/controls.ts'
import { predict } from '../../examples/tanks/src/drive.ts'
import { arena } from '../../examples/tanks/src/game.ts'
import { FONT, Picture } from '../../examples/tanks/src/picture.ts'
import { mute } from '../../examples/tanks/src/sound.ts'
import { Interpolator } from '../../packages/gamerstack/src/interpolation.ts'
import { RoomInstance } from '../../packages/gamerstack/src/room-instance.ts'
import { Scheduler } from '../../packages/gamerstack/src/scheduler.ts'
import { SERVER } from './live.ts'

/** Who scrolled away gives the place back. */
const LEAVE_MS = 20_000
const PILOTS = ['Ada', 'Linus', 'Grace']

/** A battle of the computer with itself. */
class Demo {
  #smooth = new Interpolator<State>(arena.interpolate)
  #room: RoomInstance
  #stop: (() => void) | null = null
  #clock = new Scheduler()
  #minds = PILOTS.map(() => ({ dir: 0 as Dir, for: 0 }))
  #ticks = 0
  #events: { name: string; data: unknown; at: number }[] = []

  constructor(private readonly picture: Picture) {
    this.#room = new RoomInstance({
      id: 'demo',
      type: 'arena',
      definition: arena,
      seed: Math.ceil(Math.random() * 1e6),
      elapsed: () => performance.now(),
      sink: {
        send: (player, json) => {
          if (player === PILOTS[0]) this.#receive(json)
          return true
        },
        kick() {},
        ended() {},
        error: (error) => console.error(error),
      },
    })
    for (const id of PILOTS)
      this.#room.join(
        { id, name: id },
        { load: (data) => data.initial(), save() {}, score() {} },
      )
    // A battle that is already going on.
    for (let i = 0; i < 400; i++) this.#step()
  }

  run(on: boolean): void {
    if (on === (this.#stop !== null)) return
    this.#stop?.()
    this.#stop = on ? this.#clock.add(30, () => this.#step()) : null
    this.#smooth.reset()
    this.#events = []
  }

  draw(now: number): void {
    for (const { name, data } of this.#events.filter(({ at }) => at <= now))
      this.picture.event(name, data)
    this.#events = this.#events.filter(({ at }) => at > now)
    const state = this.#smooth.sample(now) ?? (this.#room.state as State)
    this.picture.draw(state, null, now)
  }

  #receive(json: string): void {
    const now = performance.now()
    const frame = JSON.parse(json) as ServerFrame
    for (const message of Array.isArray(frame) ? frame : [frame])
      if (message.t === 'e') {
        const at = now + this.#smooth.delay
        this.#events.push({ name: message.n, data: message.d, at })
      } else if (message.t === 'f' || message.t === 'd')
        // The room is in this page: no need to put the changes together.
        this.#smooth.push(
          structuredClone(this.#room.state as State),
          message.g,
          now,
        )
  }

  #step(): void {
    if (this.#ticks++ % 3 === 0)
      for (const [i, id] of PILOTS.entries())
        this.#room.input(
          id,
          pilot(this.#room.state as State, id, this.#minds[i]!, Math.random),
        )
    this.#room.step()
  }
}

export function tanks(): { run(on: boolean, wanted: boolean): void } {
  const find = <T extends HTMLElement>(id: string) =>
    document.querySelector<T>(`#${id}`)!
  const canvas = find<HTMLCanvasElement>('tanks-game')
  const menu = find<HTMLFormElement>('tanks-menu')
  const problem = find('tanks-problem')
  const nameInput = find<HTMLInputElement>('tanks-name')
  const sound = find('tanks-sound')
  const picture = new Picture(canvas)
  const controls = new Controls(find('tanks-cross'), find('tanks-fire'))
  const battle = new Battle(picture, controls)
  let demoBattle: Demo | null = null
  let seen = false
  let running = false
  let leaving = 0

  const show = (playing: boolean) => {
    menu.hidden = playing
    document.body.classList.toggle('fighting', playing)
    for (const id of ['tanks-sound', 'tanks-leave', 'tanks-pad'])
      find(id).hidden = !playing
  }
  const apply = () => {
    // The battle on the server goes on without the one in the page.
    const demonstrates = running && seen && !battle.match
    if (demonstrates) demoBattle ??= new Demo(picture)
    demoBattle?.run(demonstrates)
    clearTimeout(leaving)
    if (battle.match && !(running && seen))
      leaving = window.setTimeout(() => battle.leave(), LEAVE_MS)
  }

  menu.addEventListener('submit', async (event) => {
    event.preventDefault()
    problem.textContent = ''
    const name = nameInput.value.trim()
    const button = menu.querySelector('button')!
    button.disabled = true
    try {
      const match = await connect<typeof game>({
        url: SERVER,
        // Every tab is a tank of its own.
        identity: 'tab',
        ...(name ? { name } : {}),
      }).join('arena', { predict })
      show(true)
      ;(document.activeElement as HTMLElement | null)?.blur()
      battle.enter(match, (reason) => {
        show(false)
        if (reason !== 'left') problem.textContent = 'The battle is over'
        apply()
      })
      find('tanks-set').scrollIntoView({ block: 'center', behavior: 'smooth' })
    } catch (error) {
      problem.textContent =
        error instanceof JoinError && error.code !== 'network'
          ? error.message
          : 'The server does not answer'
    } finally {
      button.disabled = false
      apply()
    }
  })
  find('tanks-leave').addEventListener('click', () => battle.leave())
  let quiet = false
  sound.addEventListener('click', () => {
    mute((quiet = !quiet))
    sound.textContent = quiet ? 'Sound on' : 'Sound off'
    // The space bar shoots and must not press the button again.
    sound.blur()
  })

  const shape = () => picture.fit(canvas.clientWidth < 520)
  new ResizeObserver(shape).observe(canvas)
  shape()
  new IntersectionObserver((entries) => {
    seen = entries.at(-1)!.isIntersecting
    apply()
  }).observe(canvas)

  const draw = (now: number) => {
    requestAnimationFrame(draw)
    if (!seen) return
    if (battle.match) battle.draw(now)
    else if (demoBattle) demoBattle.draw(now)
    else picture.title(now)
  }
  void document.fonts.load(FONT).finally(() => requestAnimationFrame(draw))

  return {
    run(on, wanted) {
      running = on
      if (!wanted) battle.leave()
      apply()
    },
  }
}
