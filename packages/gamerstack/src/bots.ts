import type { Match } from './client.ts'
// Fills a server with players that send inputs and says how it coped.
import type { Game, RoomInput, RoomState } from './game.ts'
import type { GameStatus } from './server.ts'

import { connect } from './client.ts'
import { seededRandom } from './room-instance.ts'
import { Histogram, histogramSince, percentile } from './stats.ts'

/** One input per room kind: `export default { arena: ({ random }) => … }`. */
export type Bots<G extends Game> = {
  [K in keyof G['rooms']]?: (bot: {
    me: string
    state: RoomState<G['rooms'][K]>
    random: () => number
  }) => RoomInput<G['rooms'][K]>
}

export type BotReport = {
  rooms: number
  players: number
  seconds: number
  /** From the server; absent when its status may not be read. */
  server?: {
    tickLateP50: number
    tickLateP99: number
    /** The worst since the server started. */
    tickLateMax: number
    tickDurationP50: number
    tickDurationP99: number
    ticks: number
    ticksDropped: number
    kbPerSecondOut: number
    cpuPercent: number
    rssMb: number
    errors: number
  }
  client: {
    /** The time between two states arriving. */
    stateGapP50: number
    stateGapP99: number
    latencyP50: number
    latencyP99: number
    lost: number
  }
}

export type RunBotsOptions = {
  url: string
  room: string
  /** Inputs of one bot. */
  input: (bot: { me: string; state: never; random: () => number }) => unknown
  rooms: number
  playersPerRoom: number
  seconds: number
  /** Inputs a second from each bot. Default 10. */
  inputRate?: number
  statusToken?: string
  log?: (line: string) => void
}

async function readStatus(options: RunBotsOptions): Promise<GameStatus | null> {
  try {
    const response = await fetch(new URL('/_gamer/status', options.url), {
      headers: options.statusToken
        ? { authorization: `Bearer ${options.statusToken}` }
        : {},
    })
    return response.ok ? ((await response.json()) as GameStatus) : null
  } catch {
    return null
  }
}

export async function runBots(options: RunBotsOptions): Promise<BotReport> {
  const { rooms, playersPerRoom, seconds, inputRate = 10 } = options
  const log = options.log ?? (() => {})
  const total = rooms * playersPerRoom
  const gaps = new Histogram()
  const latencies = new Histogram()
  const matches: Match[] = []
  const timers: ReturnType<typeof setInterval>[] = []
  let lost = 0
  let measuring = false

  // In small groups: everybody at once would measure the joining.
  for (let i = 0; i < total; i += 8) {
    const group = await Promise.all(
      Array.from({ length: Math.min(8, total - i) }, async (_, k) => {
        const client = connect<Game>({
          url: options.url,
          name: `Bot ${i + k + 1}`,
        })
        return (await client.join(options.room)) as Match
      }),
    )
    for (const match of group) {
      const random = seededRandom(matches.push(match))
      let last = 0
      match.on('state', () => {
        const now = performance.now()
        if (last && measuring) gaps.record(now - last)
        last = now
      })
      match.on('disconnected', () => void lost++)
      match.on('end', () => void lost++)
      const act = () =>
        match.send(
          options.input({
            me: match.me,
            state: match.state as never,
            random,
          }),
        )
      // Spread over the interval, as people are.
      setTimeout(
        () => {
          timers.push(setInterval(act, 1_000 / inputRate))
        },
        random() * (1_000 / inputRate),
      )
    }
  }
  log(`${total} bots joined; measuring for ${seconds} s`)
  await Bun.sleep(2_000)

  const before = await readStatus(options)
  measuring = true
  const until = performance.now() + seconds * 1_000
  while (performance.now() < until) {
    await Bun.sleep(Math.min(1_000, Math.max(0, until - performance.now())))
    for (const { latency } of matches)
      if (latency !== null) latencies.record(latency)
  }
  measuring = false
  const after = await readStatus(options)
  for (const timer of timers) clearInterval(timer)
  const lostWhilePlaying = lost
  for (const match of matches) match.leave()

  const g = gaps.snapshot()
  const l = latencies.snapshot()
  const report: BotReport = {
    rooms,
    players: total,
    seconds,
    client: {
      stateGapP50: percentile(g, 0.5),
      stateGapP99: percentile(g, 0.99),
      latencyP50: percentile(l, 0.5),
      latencyP99: percentile(l, 0.99),
      lost: lostWhilePlaying,
    },
  }
  if (before && after) {
    const late = histogramSince(before.tickLate, after.tickLate)
    const duration = histogramSince(before.tickDuration, after.tickDuration)
    const ms = after.uptimeMs - before.uptimeMs
    report.rooms = after.rooms
    report.server = {
      tickLateP50: percentile(late, 0.5),
      tickLateP99: percentile(late, 0.99),
      tickLateMax: late.max,
      tickDurationP50: percentile(duration, 0.5),
      tickDurationP99: percentile(duration, 0.99),
      ticks: late.count,
      ticksDropped: after.ticksDropped - before.ticksDropped,
      kbPerSecondOut: (after.bytesOut - before.bytesOut) / 1.024 / ms,
      cpuPercent: ((after.cpuMs - before.cpuMs) / ms) * 100,
      rssMb: after.rssBytes / 1024 / 1024,
      errors: after.errors - before.errors,
    }
  }
  return report
}
