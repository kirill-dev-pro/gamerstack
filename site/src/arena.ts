// A Gamerstack server and its players in one page. The room, the clock, the
// messages and the smoothing are the ones of the package; only the wire between
// them is replaced, by a queue that is as slow as we want it to be.
import type { ServerFrame } from '../../packages/gamerstack/src/protocol.ts'
import type { State } from './game.ts'
import type { Move } from './live.ts'

import { Interpolator } from '../../packages/gamerstack/src/interpolation.ts'
import { applyPatch } from '../../packages/gamerstack/src/patch.ts'
import { RoomInstance } from '../../packages/gamerstack/src/room-instance.ts'
import { Scheduler } from '../../packages/gamerstack/src/scheduler.ts'
import { jog, steer } from './bots.ts'
import { floe } from './game.ts'

export type { State }
export type GameEvent = { name: string; data: unknown }

export const YOU = 'you'
export const RUNNER = 'runner'
const PLAYERS = [YOU, 'phone', 'tablet', RUNNER]

export type Wire = { delay: number; jitter: number }

/** One browser that watches the match as one of the players. */
export class Screen {
  state: State = { penguins: {}, people: {} }
  active = false
  /** For the drawing of the wires. */
  onSent: ((arrives: number) => void) | null = null
  #events: (GameEvent & { at: number })[] = []
  #queue: { at: number; json: string }[] = []
  #last = 0
  #smooth: Interpolator<State>

  constructor(
    readonly player: string,
    readonly wire: Wire,
    smoothing = 100,
  ) {
    this.#smooth = new Interpolator(floe.interpolate, smoothing)
  }

  begin(state: State): void {
    this.active = true
    this.state = structuredClone(state)
    this.#queue = []
    this.#events = []
    this.#last = 0
    this.#smooth.reset()
  }

  receive(json: string): void {
    if (!this.active) return
    const now = performance.now()
    // Messages stay in order, as they do in a WebSocket.
    this.#last = Math.max(
      this.#last,
      now + this.wire.delay + Math.random() * this.wire.jitter,
    )
    this.#queue.push({ at: this.#last, json })
    this.onSent?.(this.#last)
  }

  /** The state to draw now, and the last one that came. */
  frame(now: number): { smooth: State; raw: State; events: GameEvent[] } {
    while (this.#queue[0] && this.#queue[0].at <= now) {
      const { at, json } = this.#queue.shift()!
      const frame = JSON.parse(json) as ServerFrame
      for (const message of Array.isArray(frame) ? frame : [frame]) {
        if (message.t === 'f') this.state = message.s as State
        else if (message.t === 'd')
          this.state = applyPatch(this.state, message.p)
        else if (message.t === 'e')
          this.#events.push({
            name: message.n,
            data: message.d,
            at: at + this.#smooth.delay,
          })
        if (message.t === 'f' || message.t === 'd')
          this.#smooth.push(this.state, message.g, at)
      }
    }
    // An event waits for the picture it belongs to, as in the client.
    const events = this.#events.filter((event) => event.at <= now)
    this.#events = this.#events.filter((event) => event.at > now)
    return {
      smooth: this.#smooth.sample(now) ?? this.state,
      raw: this.state,
      events,
    }
  }
}

export class Arena {
  /** What the visitor wants to do; null when they do nothing. */
  control: () => Move | null = () => null
  onMove: ((player: string, arrives: number) => void) | null = null
  onTick: (() => void) | null = null
  /** How long a move of this player travels. */
  uplink = new Map<string, number>()
  #screens = new Set<Screen>()
  #moves: { at: number; player: string; move: Move }[] = []
  #unplugged = new Set<string>()
  #clock = new Scheduler()
  #stop: (() => void) | null = null
  #ticks = 0
  #room: RoomInstance

  constructor() {
    this.#room = new RoomInstance({
      id: 'page',
      type: 'floe',
      definition: floe,
      seed: 7,
      elapsed: () => performance.now(),
      sink: {
        send: (player, json) => {
          for (const screen of this.#screens)
            if (screen.player === player) screen.receive(json)
          return true
        },
        kick() {},
        ended() {},
        error: (error) => console.error(error),
      },
    })
    for (const id of PLAYERS)
      this.#room.join(
        { id, name: id },
        { load: (d) => d.initial(), save() {}, score() {} },
      )
    // A match that is already going on when the page opens.
    for (let i = 0; i < 90; i++) this.#step(0)
  }

  get state(): State {
    return this.#room.state as State
  }

  get running(): boolean {
    return this.#stop !== null
  }

  start(): void {
    if (this.#stop) return
    for (const screen of this.#screens)
      if (screen.active) screen.begin(this.state)
    this.#stop = this.#clock.add(30, () => this.#step(performance.now()))
  }

  stop(): void {
    this.#stop?.()
    this.#stop = null
  }

  show(screen: Screen): void {
    if (screen.active) return
    this.#screens.add(screen)
    screen.begin(this.state)
  }

  hide(screen: Screen): void {
    screen.active = false
    this.#screens.delete(screen)
  }

  unplugged(player: string): boolean {
    return this.#unplugged.has(player)
  }

  plug(player: string, connected: boolean): void {
    if (connected === !this.#unplugged.has(player)) return
    if (connected) this.#unplugged.delete(player)
    else this.#unplugged.add(player)
    this.#room.setConnected(player, connected)
  }

  #step(now: number): void {
    // Everybody sends ten moves a second.
    for (const [i, player] of PLAYERS.entries()) {
      if ((this.#ticks + i) % 3 !== 0 || this.#unplugged.has(player)) continue
      const move =
        player === RUNNER
          ? jog(this.state, player)
          : player === YOU
            ? this.control()
            : steer(this.state, player, this.#ticks / 30 + i * 2)
      // Without moves the room itself plays for them.
      if (!move) continue
      const at = now + (this.uplink.get(player) ?? 0)
      this.#moves.push({ at, player, move })
      if (now > 0) this.onMove?.(player, at)
    }
    this.#moves = this.#moves.filter(({ at, player, move }) => {
      if (at > now) return true
      if (!this.#unplugged.has(player)) this.#room.input(player, { move })
      return false
    })
    this.#ticks++
    this.#room.step()
    this.onTick?.()
  }
}
