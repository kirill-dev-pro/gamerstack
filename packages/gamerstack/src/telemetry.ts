// Reports to Bunderhost: errors, and how the game runs. On when the platform
// supplies BUNDERHOST_TELEMETRY_URL and BUNDERHOST_TELEMETRY_TOKEN; without
// them nothing is collected and nothing is sent.
//
// Metrics are what happened since the last report, as the platform expects;
// players and rooms are how many there are now. Nothing here may throw into
// the game or hold up a tick.
import type { GameHost } from './host.ts'
import type { HistogramSnapshot } from './stats.ts'

import { histogramSince, percentile } from './stats.ts'

export type TelemetryConfig = {
  url: string
  token: string
  version: string
  /** The commit, for the platform's release column. */
  revision?: string
  /** The running deployment: two of them overlap while matches finish. */
  release: string
}

export type Telemetry = {
  capture(error: unknown, where: string): void
  flush(): Promise<void>
  stop(): Promise<void>
}

const FLUSH_MS = 15_000
const MAX_ERRORS = 50
const LATE_BUCKETS = [1, 2, 5, 10, 20, 33, 50, 100, 200]
/** Below this a few lost ticks are a hiccup, not an overloaded server. */
const OVERLOAD_TICKS = 30
const OVERLOAD_SHARE = 0.01

type Metric = { name: string; labels: Record<string, string>; value: number }
type QueuedError = {
  source: 'process'
  name: string
  message: string
  stack?: string
  occurredAt: string
  count: number
  context: Record<string, string | number>
}

/** Cumulative `le` buckets, as Prometheus histograms have them. */
function buckets(name: string, h: HistogramSnapshot, instance: string) {
  const metrics: Metric[] = LATE_BUCKETS.map((le) => ({
    name,
    labels: { instance, le: String(le) },
    value: h.buckets.reduce((sum, [i, n]) => (i < le * 10 ? sum + n : sum), 0),
  }))
  return [
    ...metrics,
    { name, labels: { instance, le: '+Inf' }, value: h.count },
  ]
}

export function startTelemetry(
  config: TelemetryConfig,
  host: GameHost,
  send: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Telemetry {
  const { stats } = host
  const instance = config.release
  let errors: QueuedError[] = []
  let failures = 0
  let warnedAt = -Infinity
  const read = () => ({
    late: stats.tickLate.snapshot(),
    duration: stats.tickDuration.snapshot(),
    dropped: stats.ticksDropped,
    bytes: stats.bytesOut,
    reconnects: stats.reconnects,
  })
  let last = read()

  const queue = (
    described: Pick<QueuedError, 'name' | 'message' | 'stack'>,
    context: QueuedError['context'],
  ) => {
    failures++
    const known = errors.find(
      (error) =>
        error.name === described.name &&
        error.message === described.message &&
        error.stack === described.stack,
    )
    if (known) return void known.count++
    if (errors.length >= MAX_ERRORS) return
    errors.push({
      source: 'process',
      ...described,
      occurredAt: new Date().toISOString(),
      count: 1,
      context,
    })
  }

  const capture: Telemetry['capture'] = (error, where) => {
    const known = error instanceof Error
    const stack = known ? error.stack?.slice(0, 16_000) : undefined
    queue(
      {
        name: ((known && error.name) || 'Error').slice(0, 120),
        message: (known ? error.message : String(error)).slice(0, 2_000),
        ...(stack ? { stack } : {}),
      },
      { where: where.slice(0, 200) },
    )
  }

  const metrics = (): Metric[] => {
    const now = read()
    const late = histogramSince(last.late, now.late)
    const duration = histogramSince(last.duration, now.duration)
    const dropped = now.dropped - last.dropped
    const bytes = now.bytes - last.bytes
    const reconnects = now.reconnects - last.reconnects
    last = now
    const census = [...host.census()]
    if (
      dropped >= OVERLOAD_TICKS &&
      dropped > (dropped + late.count) * OVERLOAD_SHARE
    )
      queue(
        {
          name: 'GameOverloaded',
          message:
            'The server cannot keep up with the game: ticks are being dropped',
        },
        {
          ticksDropped: dropped,
          ticksRun: late.count,
          tickDurationP99Ms: percentile(duration, 0.99),
          rooms: census.reduce((sum, [, { rooms }]) => sum + rooms, 0),
          players: census.reduce((sum, [, { players }]) => sum + players, 0),
        },
      )
    const one = (name: string, value: number): Metric[] =>
      value > 0 ? [{ name, labels: { instance }, value }] : []
    return [
      ...census.flatMap(([room, { rooms, players }]) => [
        { name: 'bh_game_rooms', labels: { instance, room }, value: rooms },
        { name: 'bh_game_players', labels: { instance, room }, value: players },
      ]),
      ...(late.count > 0
        ? [
            ...buckets('bh_game_tick_late_ms_bucket', late, instance),
            ...buckets('bh_game_tick_duration_ms_bucket', duration, instance),
          ]
        : []),
      ...one('bh_game_ticks_dropped', dropped),
      ...one('bh_game_bytes_sent', bytes),
      ...one('bh_game_reconnects', reconnects),
      ...(failures > 0
        ? [
            {
              name: 'bh_app_errors',
              labels: { source: 'process' },
              value: failures,
            },
          ]
        : []),
    ]
  }

  const flush = async () => {
    // Read first: an overloaded server adds an error of its own.
    const measured = metrics()
    const batch = {
      runtime: 'gamerstack',
      version: config.version,
      ...(config.revision ? { release: config.revision } : {}),
      sentAt: new Date().toISOString(),
      errors,
      metrics: measured,
    }
    errors = []
    failures = 0
    try {
      const response = await send(`${config.url.replace(/\/+$/, '')}/events`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok)
        throw new Error(`Bunderhost answered ${response.status}`)
    } catch (error) {
      // This window is lost; a retry would count its errors twice.
      if (performance.now() - warnedAt < 5 * 60_000) return
      warnedAt = performance.now()
      console.warn(
        `[gamerstack] report not delivered: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  const timer = setInterval(() => void flush(), FLUSH_MS)
  timer.unref()
  return {
    capture,
    flush,
    async stop() {
      clearInterval(timer)
      await flush()
    },
  }
}
