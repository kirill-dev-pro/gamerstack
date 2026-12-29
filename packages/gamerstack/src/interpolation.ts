// Draws a moment slightly in the past, between two received states, so motion
// is smooth although states arrive 20 times a second and not evenly.
//
// Browser code: no Bun APIs.

export type InterpolationMode = 'linear' | 'angle'
/** `{ 'tanks.*.x': 'linear', 'tanks.*.aim': 'angle' }`; `*` is any key. */
export type Interpolate = Record<string, InterpolationMode>

type Dict = Record<string, unknown>
type Rule = { path: string[]; mode: InterpolationMode }
type Frame = { at: number; state: object }

const TURN = Math.PI * 2
const isObject = (value: unknown): value is Dict =>
  typeof value === 'object' && value !== null

export function mix(
  a: number,
  b: number,
  t: number,
  mode: InterpolationMode,
): number {
  if (mode === 'linear') return a + (b - a) * t
  // The short way round: from 350° to 10° is 20°, not 340° back.
  const turn = ((((b - a) % TURN) + TURN * 1.5) % TURN) - Math.PI
  return a + turn * t
}

/**
 * `a` on its way to `b`. What there is comes from `a`, and so do the values
 * without a rule: a shot that is only in a newer state has not been fired yet
 * at the moment being drawn, and one that is gone there is still flying.
 */
function blend(
  a: unknown,
  b: unknown,
  t: number,
  rules: Rule[],
  depth: number,
): unknown {
  if (!isObject(a) || !isObject(b)) return a
  let out: Dict | null = null
  const set = (key: string, value: unknown) => {
    if (value === a[key]) return
    out ??= (Array.isArray(a) ? [...a] : { ...a }) as Dict
    out[key] = value
  }
  const byKey = new Map<string, Rule[]>()
  for (const rule of rules) {
    const part = rule.path[depth]!
    for (const key of part === '*' ? Object.keys(a) : [part]) {
      const list = byKey.get(key)
      if (list) list.push(rule)
      else byKey.set(key, [rule])
    }
  }
  for (const [key, matching] of byKey) {
    if (!Object.hasOwn(a, key) || !Object.hasOwn(b, key)) continue
    const leaf = matching.find((rule) => rule.path.length === depth + 1)
    if (leaf) {
      const from = a[key]
      const to = b[key]
      if (typeof from === 'number' && typeof to === 'number')
        set(key, mix(from, to, t, leaf.mode))
    } else set(key, blend(a[key], b[key], t, matching, depth + 1))
  }
  return out ?? a
}

/** How many recent states set the estimate of the server's clock. */
const CLOCK_SAMPLES = 40
/** The delay until enough states have come to measure one. */
const FIRST_DELAY_MS = 100
/** How many recent states say how uneven the network is: 5 s at 20 a second. */
const LATE_SAMPLES = 100
const LATE_ENOUGH = 20
/** One in twenty may come too late; waiting for the worst would delay all. */
const LATE_SHARE = 0.95
/** Beyond this a picture without a stop costs more than it is worth. */
const MAX_DELAY_MS = 300
/** Room for a frame that is drawn a little early. */
const MARGIN_MS = 8
/** The picture runs this much slower or faster while the delay changes. */
const DELAY_SPEED = 0.1

export class Interpolator<S extends object> {
  #rules: Rule[]
  #frames: Frame[] = []
  #offsets: number[] = []
  #offset: number | null = null
  #late: number[] = []
  #delay: number
  #wanted: number
  #drawnAt: number | null = null

  /**
   * With `delayMs` the delay is that. Without it, it follows the network:
   * `stateMs`, the time between two states, and how late they come.
   */
  constructor(
    interpolate: Interpolate = {},
    private readonly delayMs?: number,
    private readonly stateMs: number | null = null,
  ) {
    this.#delay = this.#wanted = delayMs ?? FIRST_DELAY_MS
    this.#rules = Object.entries(interpolate).map(([path, mode]) => ({
      path: path.split('.'),
      mode,
    }))
  }

  /** How far behind the newest state it draws, ms. */
  get delay(): number {
    return this.#rules.length === 0 ? 0 : this.#delay
  }

  /** `at` is the room's time the state belongs to, `now` the local clock. */
  push(state: S, at: number, now: number): void {
    const last = this.#frames.at(-1)
    if (last && at < last.at) this.reset()
    if (last && at === last.at) this.#frames.pop()
    this.#frames.push({ at, state })
    while (this.#frames.length > 2 && this.#frames[1]!.at < at - 1_000)
      this.#frames.shift()
    // The least delayed message is the best look at the server's clock.
    this.#offsets.push(at - now)
    if (this.#offsets.length > CLOCK_SAMPLES) this.#offsets.shift()
    const target = Math.max(...this.#offsets)
    // Move toward it in small steps, so the picture never jumps in time.
    if (this.#offset === null || Math.abs(target - this.#offset) > 250)
      this.#offset = target
    else this.#offset += (target - this.#offset) * 0.1
    this.#measure(this.#offset - (at - now))
  }

  /** `late`: how long after the quickest ones this state came. */
  #measure(late: number): void {
    if (this.delayMs !== undefined || this.stateMs === null) return
    this.#late.push(Math.max(0, late))
    if (this.#late.length > LATE_SAMPLES) this.#late.shift()
    if (this.#late.length < LATE_ENOUGH) return
    const sorted = this.#late.toSorted((a, b) => a - b)
    const usual = sorted[Math.floor((sorted.length - 1) * LATE_SHARE)]!
    this.#wanted = Math.min(MAX_DELAY_MS, this.stateMs + usual + MARGIN_MS)
  }

  /** Toward the wanted delay so slowly that the picture never steps back. */
  #settle(now: number): void {
    const most = Math.max(0, now - (this.#drawnAt ?? now)) * DELAY_SPEED
    this.#drawnAt = now
    const change = this.#wanted - this.#delay
    this.#delay += Math.min(most, Math.max(-most, change))
  }

  reset(): void {
    this.#frames = []
    this.#offsets = []
    this.#offset = null
  }

  /** The room's time as the messages show it; null before the first state. */
  clock(now: number): number | null {
    return this.#offset === null ? null : now + this.#offset
  }

  sample(now: number): S | null {
    const latest = this.#frames.at(-1)
    if (!latest || this.#offset === null) return null
    if (this.#rules.length === 0) return latest.state as S
    this.#settle(now)
    const at = now + this.#offset - this.#delay
    let i = this.#frames.length - 1
    while (i > 0 && this.#frames[i]!.at > at) i--
    const a = this.#frames[i]!
    const b = this.#frames[i + 1] ?? a
    const t =
      b.at > a.at ? Math.min(1, Math.max(0, (at - a.at) / (b.at - a.at))) : 0
    return blend(a.state, b.state, t, this.#rules, 0) as S
  }
}
