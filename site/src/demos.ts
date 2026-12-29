// The games in the gallery play themselves until somebody opens one: the room
// of each runs in this page, with nobody but the computer in it.
import type { View } from '../../examples/arcade/src/durak/game.ts'
import type { AnyRoom } from '../../packages/gamerstack/src/game.ts'

import { durak } from '../../examples/arcade/src/durak/game.ts'
import { Table } from '../../examples/arcade/src/durak/table.ts'
import { Kitchen } from '../../examples/arcade/src/race/draw.ts'
import {
  race,
  type State as Race,
} from '../../examples/arcade/src/race/game.ts'
import { Garden } from '../../examples/arcade/src/snakes/draw.ts'
import {
  snakes,
  type State as Garten,
} from '../../examples/arcade/src/snakes/game.ts'
import { Interpolator } from '../../packages/gamerstack/src/interpolation.ts'
import { RoomInstance } from '../../packages/gamerstack/src/room-instance.ts'
import { Scheduler } from '../../packages/gamerstack/src/scheduler.ts'
import { stage } from './stage.ts'

const clock = new Scheduler()

class Demo<S extends object> {
  readonly #smooth: Interpolator<S>
  #room: RoomInstance | null = null
  #stop: (() => void) | null = null
  #seen = false
  #running = false

  constructor(
    private readonly definition: AnyRoom,
    /** Seconds played before anybody looks. */
    private readonly before: number,
    private readonly stepped?: (room: RoomInstance) => void,
  ) {
    this.#smooth = new Interpolator<S>(definition.interpolate)
  }

  see(seen: boolean): void {
    this.#seen = seen
    this.#apply()
  }

  run(on: boolean): void {
    this.#running = on
    this.#apply()
  }

  frame(now: number): S | null {
    return this.#smooth.sample(now) ?? (this.#room?.state as S) ?? null
  }

  #apply(): void {
    const on = this.#seen && this.#running
    // Paused from the start: one still picture.
    if (this.#seen) this.#room ??= this.#open()
    if (on === (this.#stop !== null)) return
    this.#stop?.()
    this.#smooth.reset()
    const rate = this.definition.tickRate!
    this.#stop = on ? clock.add(rate, () => this.#step(rate)) : null
  }

  #open(): RoomInstance {
    const room = new RoomInstance({
      id: 'demo',
      type: 'demo',
      definition: this.definition,
      seed: Math.ceil(Math.random() * 1e6),
      elapsed: () => performance.now(),
      sink: {
        send: () => true,
        kick() {},
        ended() {},
        error: (error) => console.error(error),
      },
    })
    for (let i = 0; i < this.before * this.definition.tickRate!; i++)
      room.step()
    this.stepped?.(room)
    return room
  }

  #step(rate: number): void {
    const room = this.#room!
    room.step()
    if (this.stepped) return this.stepped(room)
    const every = Math.round(rate / 15)
    if (Math.round((room.time * rate) / 1_000) % every !== 0) return
    const state = structuredClone(room.state) as S
    this.#smooth.push(state, room.time, performance.now())
  }
}

export function demos(): { run(on: boolean): void } {
  const garden = new Garden()
  const garten = new Demo<Garten>(snakes, 12)
  stage(
    '#demo-snakes',
    ({ ctx, width, height }, now) => {
      const state = garten.frame(now)
      if (state) garden.draw(ctx, width, height, state, '', now, 0.85)
    },
    (visible) => garten.see(visible),
  )

  const kitchen = new Kitchen()
  const cars = new Demo<Race>(race, 7)
  stage(
    '#demo-race',
    ({ ctx, width, height }, now) => {
      const state = cars.frame(now)
      if (state) kitchen.draw(ctx, width, height, state, '', now)
    },
    (visible) => cars.see(visible),
  )

  const tile = document.querySelector<HTMLElement>('#demo-durak')!
  const table = new Table(tile)
  const cards = new Demo(durak, 9, (room) => {
    const state = room.state as View
    const { hands } = room.hidden as { hands: Record<string, string[]> }
    const me = state.seats[0]!.id
    table.show({ ...state, hand: hands[me] ?? [] }, me)
  })
  new IntersectionObserver((entries) =>
    cards.see(entries.at(-1)!.isIntersecting),
  ).observe(tile)

  const all = [garten, cars, cards]
  return {
    run(on) {
      for (const demo of all) demo.run(on)
    },
  }
}
