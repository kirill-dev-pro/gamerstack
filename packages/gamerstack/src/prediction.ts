// Shows the own player where the server will have it once it has heard
// everything sent so far, so a press is seen at once and not a round trip
// later. The server still decides: every state it sends is a new start, from
// which the inputs it had not heard yet are played again.
//
// Browser code: no Bun APIs.
import type { Interpolate, InterpolationMode } from './interpolation.ts'

import { mix } from './interpolation.ts'
import { cloneState } from './patch.ts'

type Dict = Record<string, unknown>

type Child<S, K> = K extends '*' ? S[keyof S] : K extends keyof S ? S[K] : never
/** What is at a path such as `players.*`. */
export type At<S, P extends string> = P extends `${infer K}.${infer Rest}`
  ? At<Child<S, K>, Rest>
  : Child<S, P>

export type PredictContext<S, I> = {
  /** The input that holds in this tick: the last one sent. Null before it. */
  input: I | null
  /** Those that arrive just before this tick: for a press that counts once. */
  arrived: readonly I[]
  /** Always 1 / tickRate seconds. */
  dt: number
  /** The newest state, with `own` in it. Only `own` may be changed. */
  state: S
  me: string
}

export type Predict<S = unknown, I = unknown, P extends string = string> = {
  /** Where the own player is in the state; `*` is the own id: `players.*`. */
  own: P
  /**
   * One tick of the own player, as in the room's `tick`: call the function
   * that `tick` calls. It changes `own`, and runs many times for one tick.
   */
  step(own: At<S, P>, context: PredictContext<S, I>): void
  /**
   * A correction glides, unless a number is off by more than this: somebody
   * who starts again elsewhere is there at once. In the units of the game.
   */
  snap?: number
}

type Sent = { n: number; tick: number; input: unknown }
/** What the server has told; replaced and never changed. */
type Known = {
  state: object
  tick: number
  held: unknown
  /** Sent, and not heard by the server when it made `state`. */
  waiting: readonly Sent[]
}
type Moment = { before: Dict; after: Dict; t: number }
type Rule = { path: string[]; mode: InterpolationMode }

/** How long after the news is due the own player goes on without it. */
const PATIENCE_MS = 250
/** An input that should have been heard this long ago was refused. */
const REFUSED_MS = 1_000
/** A correction is down to a third after this. */
const GLIDE_MS = 80

const isDict = (value: unknown): value is Dict =>
  typeof value === 'object' && value !== null

/** `state` with `value` at `path`; everything beside the path is shared. */
function put(state: Dict, path: string[], value: unknown, depth = 0): Dict {
  const key = path[depth]!
  const last = depth === path.length - 1
  const child = state[key]
  // Its parent is not there in the moment being drawn.
  if (!last && !isDict(child)) return state
  const copy = (Array.isArray(state) ? [...state] : { ...state }) as Dict
  copy[key] = last ? value : put(child as Dict, path, value, depth + 1)
  return copy
}

/** `value` with every number that has a rule passed through `change`. */
function mapNumbers(
  value: Dict,
  rules: Rule[],
  change: (value: number, key: string, mode: InterpolationMode) => number,
  prefix = '',
): Dict {
  if (rules.length === 0) return value
  const copy = (Array.isArray(value) ? [...value] : { ...value }) as Dict
  for (const key of Object.keys(value)) {
    const item = value[key]
    const inside = rules.filter(
      ({ path }) => path[0] === '*' || path[0] === key,
    )
    const leaf = inside.find(({ path }) => path.length === 1)
    if (leaf && typeof item === 'number')
      copy[key] = change(item, prefix + key, leaf.mode)
    else if (!leaf && inside.length > 0 && isDict(item))
      copy[key] = mapNumbers(
        item,
        inside.map(({ path, mode }) => ({ path: path.slice(1), mode })),
        change,
        `${prefix}${key}.`,
      )
  }
  return copy
}

export class Predictor {
  #path: string[]
  #rules: Rule[]
  #period: number
  #known: Known | null = null
  /** What the last picture was made from. */
  #shown: Known | null = null
  /** How far the picture still is from the prediction, by number. */
  #errors = new Map<string, number>()
  #lead: number | null = null
  #at = 0
  #toldAt = 0
  /** The moment of the last picture, in the room's time. */
  #drawnAt = -Infinity
  #count = 0

  constructor(
    private readonly options: Predict,
    private readonly me: string,
    tickRate: number,
    interpolate: Interpolate,
  ) {
    this.#period = 1_000 / tickRate
    this.#path = options.own
      .split('.')
      .map((part) => (part === '*' ? me : part))
    this.#rules = Object.entries(interpolate)
      .map(([path, mode]) => ({ path: path.split('.'), mode }))
      .filter(
        ({ path }) =>
          path.length > this.#path.length &&
          this.#path.every((key, i) => path[i] === '*' || path[i] === key),
      )
      .map(({ path, mode }) => ({ path: path.slice(this.#path.length), mode }))
  }

  /** A new state of the server. */
  push(state: object, at: number): void {
    const { held = null, waiting = [] } = this.#known ?? {}
    this.#known = { state, tick: this.#tickOf(at), held, waiting }
  }

  /** At the room's time `at` the server had heard the inputs up to `n`. */
  heard(n: number, at: number): void {
    const known = this.#known
    if (!known) return
    const last = known.waiting.findLast((sent) => sent.n <= n)
    this.#known = {
      state: known.state,
      tick: Math.max(known.tick, this.#tickOf(at)),
      held: last ? last.input : known.held,
      waiting: known.waiting.filter((sent) => sent.n > n),
    }
  }

  /** Notes an input that is being sent; returns its number for the server. */
  send(input: unknown): number {
    const n = ++this.#count
    const known = this.#known
    if (known) {
      const sent = { n, tick: Math.floor(this.#at / this.#period) + 1, input }
      this.#known = { ...known, waiting: [...known.waiting, sent] }
    }
    return n
  }

  /** The connection is a new one: what was on its way is lost. */
  reconnected(): void {
    if (this.#known) this.#known = { ...this.#known, waiting: [] }
  }

  /**
   * Moves the clock. `server` is the room's time as the newest messages show
   * it, a way down ago; an input sent now arrives a round trip after that.
   * `latency` is null while nobody can tell.
   */
  tell(now: number, server: number, latency: number | null): void {
    const elapsed = Math.max(0, now - this.#toldAt)
    this.#toldAt = now
    if (latency !== null) {
      const off = latency - (this.#lead ?? latency)
      // Slowly, so the own player does not leap when one answer was late.
      this.#lead =
        this.#lead === null || Math.abs(off) > PATIENCE_MS
          ? latency
          : this.#lead + Math.sign(off) * Math.min(Math.abs(off), elapsed * 0.1)
    }
    this.#at = server + (this.#lead ?? 0)
    const fade = Math.exp(-elapsed / GLIDE_MS)
    for (const [key, error] of this.#errors) this.#errors.set(key, error * fade)
  }

  /** `state`, what is drawn of everybody else, with the own player in it. */
  sample(state: object): object {
    const known = this.#known
    const next = known && this.#play(known)
    if (!next) {
      this.#shown = null
      this.#errors.clear()
      return state
    }
    if (this.#shown !== known) {
      // After a while in the background there is nothing to glide from.
      const seen = this.#at - this.#drawnAt < PATIENCE_MS
      const previous = seen && this.#shown && this.#play(this.#shown)
      if (previous) this.#glide(previous, next)
      else this.#errors.clear()
      this.#shown = known
    }
    this.#drawnAt = this.#at
    const own = this.#draw(next, this.#errors)
    return put(state as Dict, this.#path, own)
  }

  #tickOf(at: number): number {
    return Math.round(at / this.#period)
  }

  /** Keeps the picture where it was; the difference fades from there. */
  #glide(previous: Moment, next: Moment): void {
    const { snap = Infinity } = this.options
    const from = new Map<string, number>()
    const collect = (value: number, key: string) => (
      from.set(key, value),
      value
    )
    mapNumbers(this.#draw(previous, this.#errors), this.#rules, collect)
    const errors = new Map<string, number>()
    let far = false
    mapNumbers(this.#draw(next), this.#rules, (value, key, mode) => {
      // For an angle the short way round.
      const error = mix(0, (from.get(key) ?? value) - value, 1, mode)
      if (mode === 'linear' && Math.abs(error) > snap) far = true
      if (Number.isFinite(error)) errors.set(key, error)
      return value
    })
    this.#errors = far ? new Map() : errors
  }

  #draw({ before, after, t }: Moment, errors?: Map<string, number>): Dict {
    const from = new Map<string, number>()
    mapNumbers(
      before,
      this.#rules,
      (value, key) => (from.set(key, value), value),
    )
    // What has no rule, such as a direction, is already that of `after`.
    return mapNumbers(
      after,
      this.#rules,
      (value, key, mode) =>
        mix(from.get(key) ?? value, value, t, mode) + (errors?.get(key) ?? 0),
    )
  }

  /** The own player at this moment: between two ticks, both played here. */
  #play({ state, tick, held, waiting }: Known): Moment | null {
    let own: unknown = state
    for (const key of this.#path)
      own = isDict(own) && Object.hasOwn(own, key) ? own[key] : undefined
    if (!isDict(own)) return null
    const period = this.#period
    const at = this.#at / period
    const to = Math.max(tick + 1, Math.ceil(at))
    const inputs = waiting
      .filter((sent) => sent.tick > tick - REFUSED_MS / period)
      .map((sent) => ({ ...sent, tick: Math.max(sent.tick, tick + 1) }))
    const copy = cloneState(own)
    const context = {
      input: held,
      arrived: [] as unknown[],
      dt: period / 1_000,
      state: put(state as Dict, this.#path, copy),
      me: this.me,
    }
    // Only for a while after the last state and after each input: a state that
    // is old because nothing changes is still true, and a silent server is not
    // a reason to run away.
    const patience = Math.ceil(((this.#lead ?? 0) + PATIENCE_MS) / period)
    let before: Dict | null = null
    let n = tick
    for (const start of [tick, ...inputs.map((sent) => sent.tick - 1)]) {
      n = Math.max(n, start)
      while (n < Math.min(to, start + patience)) {
        if (++n === to) before = cloneState(copy)
        context.arrived = inputs
          .filter((sent) => sent.tick === n)
          .map((sent) => sent.input)
        if (context.arrived.length > 0) context.input = context.arrived.at(-1)
        this.options.step(copy as never, context)
      }
    }
    if (!before) return { before: copy, after: copy, t: 1 }
    return { before, after: copy, t: Math.min(1, Math.max(0, at - to + 1)) }
  }
}
