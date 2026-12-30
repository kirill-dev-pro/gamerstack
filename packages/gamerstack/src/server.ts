// The game on a port: WebSockets, the built client and a few endpoints.
import type { Server, ServerWebSocket } from 'bun'

import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, normalize, resolve } from 'node:path'

import type { Game, Period } from './game.ts'
import type { HostLimits, Session } from './host.ts'
import type { ScoreRow, Store } from './records.ts'
import type { HistogramSnapshot } from './stats.ts'

import { accepts, ENCODINGS } from './compress.ts'
import { GameHost } from './host.ts'
import { LibsqlStore } from './libsql-store.ts'
import { Platform, type PlatformConfig } from './platform.ts'
import { CLOSE } from './protocol.ts'
import { keepsAnything, Records } from './records.ts'
import { startTelemetry, type TelemetryConfig } from './telemetry.ts'
import { startWatchdog } from './watchdog.ts'

export type ServeOptions = {
  port?: number
  hostname?: string
  /** The built client; not served when it does not exist. */
  clientDir?: string
  /** Signs guest identities. Changing it makes every guest a new player. */
  secret?: string
  /** Names the running version in reconnect addresses. */
  release?: string
  /** The commit; /api/readiness tells the host what is running. */
  revision?: string
  /** `file:`, `libsql:` or `http(s):`; used when the game keeps anything. */
  database?: { url: string; authToken?: string } | Store
  /** Required in `Authorization: Bearer` to read /_gamer/status. */
  statusToken?: string
  /** An imitated bad network, for development. */
  network?: { lagMs: number; jitterMs: number }
  limits?: Partial<HostLimits>
  watchdog?: boolean
  /**
   * OpenVapor: its players are known here, and get their achievements. On by
   * default; it is asked for nothing until one of them comes.
   */
  platform?: PlatformConfig | false
  /** Where Bunderhost takes reports. */
  telemetry?: Omit<TelemetryConfig, 'release'>
  onError?: (error: unknown, where: string) => void
}

export type GameStatus = {
  release: string
  draining: boolean
  uptimeMs: number
  rooms: number
  players: number
  tickLate: HistogramSnapshot
  tickDuration: HistogramSnapshot
  ticksDropped: number
  bytesOut: number
  inputs: number
  inputsRejected: number
  reconnects: number
  resyncs: number
  errors: number
  cpuMs: number
  rssBytes: number
}

export type GameServer = {
  readonly url: URL
  readonly port: number
  status(): GameStatus
  /** Logs an error and reports it, as errors in the game's handlers are. */
  report(error: unknown, where: string): void
  /** Takes no new players and stops when the last match ends, or after `ms`. */
  drain(ms: number): Promise<void>
  stop(): Promise<void>
}

type SocketData = {
  session: Session | null
  helloTimer: ReturnType<typeof setTimeout> | null
  deliver: (text: string) => void
  host: string | null
}

const SOCKET_PATH = /^\/_gamer\/(?:[\w-]{1,64}\/)?ws$/
const BOARD_PATH = /^\/_gamer\/leaderboards\/([\w-]{1,40})$/
const ROOMS_PATH = /^\/_gamer\/rooms\/([\w-]{1,40})$/
const MAX_MESSAGE = 16 * 1024
const MAX_BUFFERED = 1024 * 1024
/**
 * States are mostly the same keys again and again, so each connection keeps a
 * compressor that remembers what it sent. `16KB` is its memory; it looks back
 * 2 KB. That sends snakes in a quarter of the bytes
 * for twice the processor time of a send, which is small; a larger one
 * costs more and saves hardly anything. Inputs are too short to compress.
 */
const COMPRESSION = { compress: '16KB', decompress: false } as const
/** Shorter messages, such as the answer to a ping, go as they are. */
const COMPRESS_FROM = 100
const HELLO_MS = 10_000
const BOARD_CACHE_MS = 2_000
const READY_MS = 4_000

export async function serveGame(
  game: Game,
  options: ServeOptions = {},
): Promise<GameServer> {
  const production = process.env.NODE_ENV === 'production'
  const secret = options.secret ?? (await defaultSecret(production))
  const release = options.release ?? 'dev'
  let telemetry: ReturnType<typeof startTelemetry> | null = null
  const report = (error: unknown, where: string) => {
    if (options.onError) options.onError(error, where)
    else console.error(`[gamerstack] error in ${where}:`, error)
    telemetry?.capture(error, where)
  }

  /** Another site may not play in its visitors' names. Programs send no Origin. */
  const mayConnect = (request: Request): boolean => {
    const origin = request.headers.get('origin')
    if (!origin || game.origins.includes(origin)) return true
    if (!URL.canParse(origin)) return false
    const { host: from, hostname } = new URL(origin)
    return (
      from === request.headers.get('host') ||
      (!production && hostname === 'localhost')
    )
  }

  const records = await openRecords(game, options, production, report)
  const platform =
    options.platform === false
      ? null
      : new Platform(secret, game, options.platform, (error) =>
          report(error, 'platform'),
        )
  const host = new GameHost({
    game,
    platform,
    secret,
    release,
    records,
    ...(options.limits ? { limits: options.limits } : {}),
    onError: report,
  })
  if (options.telemetry)
    telemetry = startTelemetry({ ...options.telemetry, release }, host)
  const watchdog =
    (options.watchdog ?? production)
      ? await startWatchdog(Object.keys(game.rooms))
      : null
  if (watchdog) host.onEnter = watchdog.enter

  const clientDir = options.clientDir ? resolve(options.clientDir) : null
  const startedAt = performance.now()
  const boards = new Map<string, { at: number; rows: Promise<ScoreRow[]> }>()

  const status = (): GameStatus => {
    const { stats } = host
    const cpu = process.cpuUsage()
    return {
      release,
      draining: host.draining,
      uptimeMs: performance.now() - startedAt,
      ...host.summary(),
      tickLate: stats.tickLate.snapshot(),
      tickDuration: stats.tickDuration.snapshot(),
      ticksDropped: stats.ticksDropped,
      bytesOut: stats.bytesOut,
      inputs: stats.inputs,
      inputsRejected: stats.inputsRejected,
      reconnects: stats.reconnects,
      resyncs: stats.resyncs,
      errors: stats.errors,
      cpuMs: (cpu.user + cpu.system) / 1_000,
      rssBytes: process.memoryUsage.rss(),
    }
  }

  const leaderboard = async (name: string, url: URL): Promise<Response> => {
    if (!records || !Object.hasOwn(game.leaderboards, name))
      return Response.json({ error: 'no such leaderboard' }, { status: 404 })
    const asked = Number(url.searchParams.get('limit') ?? 10)
    const limit = Math.min(100, Math.max(1, Math.floor(asked) || 10))
    const period = url.searchParams.get('period') as Period | null
    if (period !== null && !game.leaderboards[name]!.periods.includes(period))
      return Response.json(
        { error: 'this leaderboard does not declare such a period' },
        { status: 404 },
      )
    const key = `${name}@${period}`
    let cached = boards.get(key)
    if (!cached || performance.now() - cached.at > BOARD_CACHE_MS) {
      // Read once for everybody: a popular page must not reach the database
      // with every visitor.
      cached = {
        at: performance.now(),
        rows: records.top(name, 100, period ?? undefined),
      }
      cached.rows.catch(() => boards.delete(key))
      boards.set(key, cached)
    }
    try {
      const rows = (await cached.rows).slice(0, limit)
      return Response.json(
        { rows },
        { headers: { 'cache-control': 'no-store' } },
      )
    } catch (error) {
      report(error, 'leaderboard')
      return Response.json({ error: 'unavailable' }, { status: 503 })
    }
  }

  // Public, so it names no reason and asks the database rarely.
  let database: { at: number; ok: Promise<boolean> } | null = null
  const readiness = async (): Promise<Response> => {
    if (records && (!database || performance.now() - database.at > READY_MS))
      database = {
        at: performance.now(),
        ok: Promise.race([
          records.ping().then(() => true),
          Bun.sleep(READY_MS).then(() => false),
        ]).catch((error: unknown) => {
          report(error, 'readiness')
          return false
        }),
      }
    const ok = database ? await database.ok : true
    return Response.json(
      {
        status: ok ? 'ok' : 'error',
        ...(options.revision ? { revision: options.revision } : {}),
        checks: [
          { name: 'game', status: 'ok' },
          ...(database
            ? [
                ok
                  ? { name: 'database', status: 'ok' }
                  : { name: 'database', status: 'error', code: 'unreachable' },
              ]
            : []),
        ],
      },
      { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
    )
  }

  const mayReadStatus = (request: Request) =>
    options.statusToken
      ? request.headers.get('authorization') === `Bearer ${options.statusToken}`
      : !production

  const server: Server<SocketData> = Bun.serve<SocketData>({
    port: options.port ?? 3000,
    hostname: options.hostname ?? '0.0.0.0',
    async fetch(request, bun) {
      const url = new URL(request.url)
      if (SOCKET_PATH.test(url.pathname)) {
        if (!mayConnect(request))
          return new Response('This origin may not connect.', { status: 403 })
        const data: SocketData = {
          session: null,
          helloTimer: null,
          deliver: () => {},
          host: request.headers.get('host'),
        }
        return bun.upgrade(request, { data })
          ? undefined
          : new Response('Expected a WebSocket.', { status: 426 })
      }
      if (request.method !== 'GET' && request.method !== 'HEAD')
        return new Response(null, {
          status: 405,
          headers: { allow: 'GET, HEAD' },
        })
      if (url.pathname === '/api/health') return Response.json({ ok: true })
      if (url.pathname === '/api/readiness') return readiness()
      if (platform && url.pathname === '/_gamer/platform')
        return Response.json(platform.card, {
          headers: { 'cache-control': 'no-store' },
        })
      if (url.pathname === '/_gamer/status')
        return mayReadStatus(request)
          ? Response.json(status())
          : new Response('Not found', { status: 404 })
      const board = BOARD_PATH.exec(url.pathname)
      if (board) {
        const response = await leaderboard(board[1]!, url)
        // Public, so a page elsewhere may show it too.
        response.headers.set('access-control-allow-origin', '*')
        return response
      }
      const kind = ROOMS_PATH.exec(url.pathname)?.[1]
      if (kind && Object.hasOwn(game.rooms, kind))
        return Response.json(
          { rooms: host.list(kind) },
          {
            headers: {
              'access-control-allow-origin': '*',
              'cache-control': 'no-store',
            },
          },
        )
      // A page is no answer to a program that asks for something missing.
      if (/^\/(_gamer|api)\//.test(url.pathname) || !clientDir)
        return new Response('Not found', { status: 404 })
      return staticFile(
        clientDir,
        url.pathname,
        request.headers.get('accept-encoding'),
      )
    },
    error(error) {
      report(error, 'request')
      return new Response('Something went wrong.', { status: 500 })
    },
    websocket: {
      // Bun pings before this runs out, so only a dead connection is closed.
      idleTimeout: 30,
      maxPayloadLength: MAX_MESSAGE,
      backpressureLimit: MAX_BUFFERED,
      perMessageDeflate: COMPRESSION,
      open(ws) {
        const out = lagged(
          options.network,
          (json) => ws.send(json, json.length >= COMPRESS_FROM) > 0,
        )
        const session = host.connect({
          host: ws.data.host,
          send: out,
          close: (code, reason) =>
            lagged(options.network, () => (ws.close(code, reason), true))(''),
        })
        ws.data.session = session
        ws.data.deliver = lagged(options.network, (text) => {
          session.message(text).catch((error: unknown) => {
            report(error, 'connection')
            ws.close(CLOSE.badMessage, 'error')
          })
          return true
        })
        ws.data.helloTimer = setTimeout(() => {
          if (!session.greeted) ws.close(CLOSE.badMessage, 'no hello')
        }, HELLO_MS)
      },
      message(ws, message) {
        if (typeof message === 'string') ws.data.deliver(message)
        else ws.close(CLOSE.badMessage, 'text only')
      },
      drain(ws: ServerWebSocket<SocketData>) {
        ws.data.session?.drained()
      },
      close(ws) {
        if (ws.data.helloTimer) clearTimeout(ws.data.helloTimer)
        ws.data.session?.closed()
      },
    },
  })

  let stopped: Promise<void> | null = null
  const stop = () =>
    (stopped ??= (async () => {
      await host.shutdown()
      await Promise.all([records?.close(), platform?.close()])
      await telemetry?.stop()
      watchdog?.stop()
      await server.stop(true)
    })())

  return {
    url: new URL(`http://localhost:${server.port}`),
    port: server.port!,
    status,
    report,
    async drain(ms) {
      const empty = new Promise<void>((done) => {
        host.onDrained = done
      })
      host.drain(ms)
      await Promise.race([empty, Bun.sleep(ms)])
      await stop()
    },
    stop,
  }
}

/**
 * Passes values on after a delay, in order. Without a network to imitate it
 * is the function itself.
 */
function lagged(
  network: ServeOptions['network'],
  pass: (value: string) => boolean,
): (value: string) => boolean {
  if (!network || network.lagMs + network.jitterMs <= 0) return pass
  let last = 0
  // Timers a fraction of a millisecond apart may fire in the other order, so
  // each one passes on whatever is first in line.
  const line: string[] = []
  return (value) => {
    // Half of the lag each way.
    const delay = (network.lagMs + Math.random() * network.jitterMs) / 2
    last = Math.max(last, performance.now() + delay)
    line.push(value)
    setTimeout(() => pass(line.shift()!), last - performance.now())
    return true
  }
}

async function openRecords(
  game: Game,
  options: ServeOptions,
  production: boolean,
  report: (error: unknown, where: string) => void,
): Promise<Records | null> {
  if (!keepsAnything(game)) return null
  let { database } = options
  if (!database) {
    if (production)
      throw new Error(
        '[gamerstack] this game saves data: set DATABASE_URL to its database',
      )
    await mkdir('.gamerstack', { recursive: true })
    database = { url: 'file:.gamerstack/game.db' }
  }
  const store =
    'write' in database
      ? database
      : await LibsqlStore.connect(
          database,
          Object.keys(game.leaderboards).filter(
            (name) => game.leaderboards[name]!.periods.length > 0,
          ),
        )
  return new Records(game, store, (error) => report(error, 'records.write'))
}

/** In development the secret is kept in a file, so guests survive restarts. */
async function defaultSecret(production: boolean): Promise<string> {
  if (production)
    throw new Error(
      '[gamerstack] set GAMERSTACK_SECRET: it signs guest identities',
    )
  const file = Bun.file('.gamerstack/secret')
  if (await file.exists()) return file.text()
  const secret = randomBytes(32).toString('base64url')
  await Bun.write(file, secret)
  return secret
}

/** The file, or the smaller copy that the build has put beside it. */
async function fileResponse(
  path: string,
  accepted: string | null,
  headers: Record<string, string>,
): Promise<Response | null> {
  const file = Bun.file(path)
  if (!(await file.exists())) return null
  const all = { ...headers, vary: 'accept-encoding' }
  for (const [encoding, ending] of ENCODINGS) {
    if (!accepts(accepted, encoding)) continue
    const copy = Bun.file(path + ending)
    if (await copy.exists())
      return new Response(copy, {
        headers: {
          ...all,
          'content-type': file.type,
          'content-encoding': encoding,
        },
      })
  }
  return new Response(file, { headers: all })
}

async function staticFile(
  root: string,
  pathname: string,
  accepted: string | null,
): Promise<Response> {
  let path: string
  try {
    path = normalize(decodeURIComponent(pathname))
    if (path.includes('\0')) throw new Error('null byte')
    if (path.length > 1_000) throw new Error('too long')
  } catch {
    return new Response('Bad request', { status: 400 })
  }
  // No built file is named like this; scanners looking for holes ask for it,
  // and the file system would answer with an error.
  if (path.split('/').some((part) => Buffer.byteLength(part) > 200))
    return new Response('Not found', { status: 404 })
  const full = join(root, path)
  if (full !== root && !full.startsWith(`${root}/`))
    return new Response('Not found', { status: 404 })
  const headers = { 'x-content-type-options': 'nosniff' }
  if (path !== '/' && !path.endsWith('/')) {
    const file = await fileResponse(full, accepted, {
      ...headers,
      // Vite puts a hash of the content into every name under /assets.
      'cache-control': path.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=0, must-revalidate',
    })
    if (file) return file
    // A missing script must not be answered with a page.
    if (/\.[a-z0-9]+$/i.test(path))
      return new Response('Not found', { status: 404 })
  }
  const page = await fileResponse(join(root, 'index.html'), accepted, {
    ...headers,
    'cache-control': 'no-cache',
  })
  return page ?? new Response('Not found', { status: 404 })
}
