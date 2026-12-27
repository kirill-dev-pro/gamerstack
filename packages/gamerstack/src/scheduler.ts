// One clock for every room in the process.
//
// Tick n of a room is due at start + n × period, so an error in one tick is
// never carried into the next; `setInterval` drifted 318 ms in 20 seconds in
// the measurement behind this. There is no busy waiting: ten rooms cost a
// third of a core with a 2 ms spin and under 1% without, for ticks that start
// within a millisecond of their time either way.

export type Clock = {
  now(): number
  /** Runs `fn` after about `ms`; returns a cancel function. */
  after(ms: number, fn: () => void): () => void
}

export const systemClock: Clock = {
  now: () => performance.now(),
  after(ms, fn) {
    const timer = setTimeout(fn, ms)
    return () => clearTimeout(timer)
  },
}

export type SchedulerHooks = {
  onTick?(lateMs: number): void
  onDropped?(ticks: number): void
}

type Task = { period: number; start: number; next: number; run: () => void }

/** A tick this close is run now rather than slept for again. */
const EARLY_MS = 0.5
/** Missed ticks run at once; beyond this the time is skipped. */
export const MAX_CATCH_UP = 5
/** The golden ratio spreads any number of rooms evenly over a period. */
const SPREAD = 0.618_033_988_75

export class Scheduler {
  #tasks = new Set<Task>()
  #cancel: (() => void) | null = null
  #wakeAt = Infinity
  #running = false
  #added = 0

  constructor(
    private readonly clock: Clock = systemClock,
    private readonly hooks: SchedulerHooks = {},
  ) {}

  get size(): number {
    return this.#tasks.size
  }

  /** Calls `run` `rate` times a second until the returned function is called. */
  add(rate: number, run: () => void): () => void {
    const period = 1_000 / rate
    const start =
      this.clock.now() + period * (0.5 + 0.5 * ((this.#added++ * SPREAD) % 1))
    const task: Task = { period, start, next: 0, run }
    this.#tasks.add(task)
    if (!this.#running) this.#sleep()
    return () => {
      this.#tasks.delete(task)
      if (this.#tasks.size === 0) this.stop()
    }
  }

  stop(): void {
    this.#cancel?.()
    this.#cancel = null
    this.#wakeAt = Infinity
  }

  #due(task: Task): number {
    return task.start + task.next * task.period
  }

  #sleep(): void {
    let next = Infinity
    for (const task of this.#tasks) next = Math.min(next, this.#due(task))
    if (next === Infinity) return this.stop()
    if (this.#cancel && this.#wakeAt <= next) return
    this.#cancel?.()
    this.#wakeAt = next
    this.#cancel = this.clock.after(
      Math.max(0, Math.round(next - this.clock.now())),
      () => {
        this.#cancel = null
        this.#wakeAt = Infinity
        this.#pass()
      },
    )
  }

  #pass(): void {
    this.#running = true
    try {
      for (const task of this.#tasks) {
        const behind = Math.floor(
          (this.clock.now() - this.#due(task)) / task.period,
        )
        if (behind > MAX_CATCH_UP) {
          const dropped = behind - MAX_CATCH_UP
          task.next += dropped
          this.hooks.onDropped?.(dropped)
        }
        // Bounded by what was due when the pass began: a room too slow for
        // its own rate must not keep the others from running.
        for (let i = 0; i <= MAX_CATCH_UP && this.#tasks.has(task); i++) {
          const late = this.clock.now() - this.#due(task)
          if (late < -EARLY_MS) break
          task.next++
          this.hooks.onTick?.(Math.max(0, late))
          task.run()
        }
      }
    } finally {
      this.#running = false
      // Always through a timer, so the network is served between passes.
      this.#sleep()
    }
  }
}
