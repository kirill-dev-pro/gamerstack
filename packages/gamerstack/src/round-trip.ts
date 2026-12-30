// How long an input takes to come back in a state, from pings. A busy page sees
// an answer late, and most of all while it builds its first picture: such a
// ping says how busy the page was, and nothing about the network.
//
// Browser code: no Bun APIs.

/** At first pings come quickly, so the wrong ones are soon outvoted. */
const FIRST = 6
const FIRST_MS = 100
const USUAL_MS = 2_000
/** The first answer alone is often a wrong one. */
const ENOUGH = 3
/** How many recent pings count: 16 s of them. */
const SAMPLES = 8
/** What is quicker than three in four is what the network needs. */
const SHARE = 0.25

export class RoundTrip {
  #samples: number[] = []
  #asked = 0

  add(ms: number): void {
    this.#samples.push(ms)
    if (this.#samples.length > SAMPLES) this.#samples.shift()
  }

  /** Null until there are enough answers to tell. */
  get ms(): number | null {
    if (this.#samples.length < ENOUGH) return null
    const sorted = this.#samples.toSorted((a, b) => a - b)
    return sorted[Math.floor((sorted.length - 1) * SHARE)]!
  }

  /** The first pings do not wait for the answer to the one before. */
  get hurries(): boolean {
    return this.#asked < FIRST
  }

  /** A ping is being sent, or it is time for one; returns when to come again. */
  ask(): number {
    this.#asked++
    return this.hurries ? FIRST_MS : USUAL_MS
  }

  /** Another connection, maybe through another network. */
  reset(): void {
    this.#samples = []
    this.#asked = 0
  }
}
