// Counters behind /_gamer/status and `gamerstack bots`.

/** Tenths of a millisecond up to 200 ms; the last bucket is everything above. */
const BUCKETS = 2_001

export type HistogramSnapshot = {
  count: number
  max: number
  buckets: [number, number][]
}

export class Histogram {
  #counts = new Float64Array(BUCKETS)
  #count = 0
  #max = 0

  record(ms: number): void {
    const value = Math.max(0, ms)
    this.#counts[Math.min(BUCKETS - 1, Math.floor(value * 10))]!++
    this.#count++
    if (value > this.#max) this.#max = value
  }

  snapshot(): HistogramSnapshot {
    const buckets: [number, number][] = []
    this.#counts.forEach((count, i) => {
      if (count) buckets.push([i, count])
    })
    return { count: this.#count, max: this.#max, buckets }
  }
}

/** What was recorded between two snapshots. `max` stays that of the process. */
export function histogramSince(
  before: HistogramSnapshot,
  after: HistogramSnapshot,
): HistogramSnapshot {
  const old = new Map(before.buckets)
  return {
    count: after.count - before.count,
    max: after.max,
    buckets: after.buckets
      .map(([i, n]): [number, number] => [i, n - (old.get(i) ?? 0)])
      .filter(([, n]) => n > 0),
  }
}

/** The upper edge of the bucket holding the percentile, in ms. */
export function percentile(h: HistogramSnapshot, p: number): number {
  let left = Math.ceil(h.count * p)
  for (const [i, n] of h.buckets) {
    left -= n
    if (left <= 0) return i >= BUCKETS - 1 ? h.max : (i + 1) / 10
  }
  return 0
}

export class GameStats {
  /** How long after its due time a tick started. */
  readonly tickLate = new Histogram()
  /** How long a tick took, its state sync included. */
  readonly tickDuration = new Histogram()
  ticksDropped = 0
  bytesOut = 0
  inputs = 0
  inputsRejected = 0
  reconnects = 0
  resyncs = 0
  errors = 0
}
