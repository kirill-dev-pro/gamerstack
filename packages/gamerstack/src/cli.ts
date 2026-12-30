#!/usr/bin/env bun
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import type { Game } from './game.ts'

import { BLUEPRINT_FILE, gameBlueprint, renderBlueprint } from './blueprint.ts'
import { runBots } from './bots.ts'
import { compressFiles } from './compress.ts'
import { createGame, installSkills } from './create.ts'
import { publish } from './publish.ts'
import { serveGame } from './server.ts'

const HELP = `gamerstack <command>

  new <directory>      Write a small game that runs, with instructions for agents
  skills [--check]     Bring those instructions in .agents/skills to this version
  dev      Run the game with live reload: --port 5173, --lag 120, --jitter 30 (ms)
  build    Build the client into dist/client and write gamerstack.blueprint.yaml
  blueprint [--check]  Write the file the host reads, or say whether it is current
  start    Serve the built game on PORT (default 3000)
  publish <address>    Bring the game that is online there into the library openvapor.app
  bots     Fill a server with bots: --url, --room, --rooms 10, --players 16, --seconds 30

The game is src/game.ts and exports \`game\`; bots are src/bots.ts, its default export.
`
const DEV_SERVER_PORT = 3710

async function load(file: string): Promise<Record<string, unknown>> {
  const path = resolve(file)
  if (!existsSync(path)) fail(`${file} does not exist`)
  return (await import(pathToFileURL(path).href)) as Record<string, unknown>
}

function fail(message: string): never {
  console.error(`[gamerstack] ${message}`)
  process.exit(1)
}

async function loadGame(file: string): Promise<Game> {
  const { game } = await load(file)
  if (typeof game !== 'object' || game === null || !('rooms' in game))
    fail(`${file} must export \`game\`, made with gamerstack({ rooms })`)
  return game as Game
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    game: { type: 'string', default: 'src/game.ts' },
    bots: { type: 'string', default: 'src/bots.ts' },
    port: { type: 'string' },
    lag: { type: 'string', default: '0' },
    jitter: { type: 'string', default: '0' },
    url: { type: 'string', default: `http://localhost:${DEV_SERVER_PORT}` },
    room: { type: 'string' },
    rooms: { type: 'string', default: '10' },
    players: { type: 'string', default: '16' },
    seconds: { type: 'string', default: '30' },
    json: { type: 'boolean', default: false },
    check: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

function number(
  name: 'port' | 'lag' | 'jitter' | 'rooms' | 'players' | 'seconds',
) {
  const value = Number(values[name])
  if (!Number.isFinite(value) || value < 0) fail(`--${name} must be a number`)
  return value
}

async function packageVersion(): Promise<string> {
  const manifest = Bun.file(new URL('../package.json', import.meta.url))
  return ((await manifest.json()) as { version: string }).version
}

async function blueprint(check: boolean): Promise<void> {
  const text = renderBlueprint(
    gameBlueprint(await loadGame(values.game), await packageVersion()),
  )
  const file = Bun.file(BLUEPRINT_FILE)
  const current = (await file.exists()) ? await file.text() : null
  if (current === text) return
  if (check) fail(`${BLUEPRINT_FILE} is out of date: run gamerstack blueprint`)
  await Bun.write(file, text)
  console.log(`[gamerstack] wrote ${BLUEPRINT_FILE}: commit it`)
}

/** The game server alone: production, or the child process of `dev`. */
async function serve(development: boolean): Promise<void> {
  const game = await loadGame(values.game)
  const { env } = process
  const server = await serveGame(game, {
    port: development ? DEV_SERVER_PORT : Number(env.PORT ?? 3000),
    ...(development
      ? { network: { lagMs: number('lag'), jitterMs: number('jitter') } }
      : { clientDir: 'dist/client' }),
    ...(env.GAMERSTACK_SECRET ? { secret: env.GAMERSTACK_SECRET } : {}),
    ...(env.GAMERSTACK_RELEASE ? { release: env.GAMERSTACK_RELEASE } : {}),
    ...(env.GAMERSTACK_REVISION ? { revision: env.GAMERSTACK_REVISION } : {}),
    ...(env.GAMERSTACK_STATUS_TOKEN
      ? { statusToken: env.GAMERSTACK_STATUS_TOKEN }
      : {}),
    ...(env.OPENVAPOR_URL ? { platform: { url: env.OPENVAPOR_URL } } : {}),
    ...(env.DATABASE_URL
      ? {
          database: {
            url: env.DATABASE_URL,
            ...(env.DATABASE_AUTH_TOKEN
              ? { authToken: env.DATABASE_AUTH_TOKEN }
              : {}),
          },
        }
      : {}),
    ...(env.BUNDERHOST_TELEMETRY_URL && env.BUNDERHOST_TELEMETRY_TOKEN
      ? {
          telemetry: {
            url: env.BUNDERHOST_TELEMETRY_URL,
            token: env.BUNDERHOST_TELEMETRY_TOKEN,
            version: await packageVersion(),
            ...(env.GAMERSTACK_REVISION
              ? { revision: env.GAMERSTACK_REVISION }
              : {}),
          },
        }
      : {}),
  })
  // A mistake in a timer or a promise of the game must not end every match.
  for (const event of ['uncaughtException', 'unhandledRejection'] as const)
    process.on(event, (error) => server.report(error, event))
  const drainMs = development
    ? 0
    : Number(env.GAMERSTACK_DRAIN_SECONDS ?? 1_800) * 1_000
  let stopping = false
  process.on('SIGTERM', () => {
    if (stopping) return
    stopping = true
    console.log('[gamerstack] draining: running matches may finish')
    void server.drain(drainMs).then(() => process.exit(0))
  })
  process.on('SIGINT', () => void server.stop().then(() => process.exit(0)))
  if (!development) console.log(`[gamerstack] listening on ${server.port}`)
}

/** Another game on this port would answer in place of this one. */
function assertPortFree(): void {
  try {
    // The address the game server listens on; another one could be free.
    const probe = Bun.serve({
      port: DEV_SERVER_PORT,
      hostname: '0.0.0.0',
      fetch: () => new Response(),
    })
    void probe.stop(true)
  } catch {
    fail(
      `port ${DEV_SERVER_PORT} is taken: stop the other \`gamerstack dev\` first`,
    )
  }
}

/** A page that opens before the game server is up cannot join. */
async function gameServerUp(): Promise<void> {
  const until = Date.now() + 10_000
  while (Date.now() < until) {
    try {
      await fetch(`http://127.0.0.1:${DEV_SERVER_PORT}/api/health`)
      return
    } catch {
      await Bun.sleep(25)
    }
  }
  // A mistake in the game; it is printed above, and saving a fix starts it.
}

async function dev(): Promise<void> {
  assertPortFree()
  const { createServer } = await import('vite')
  // A process of its own, so a change to the game starts it from scratch.
  const child = Bun.spawn(
    [
      process.execPath,
      '--watch',
      '--no-clear-screen',
      import.meta.path,
      'serve-dev',
      `--game=${values.game}`,
      `--lag=${values.lag}`,
      `--jitter=${values.jitter}`,
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  )
  const vite = await createServer({
    server: {
      ...(values.port ? { port: number('port') } : {}),
      proxy: {
        '/_gamer': { target: `http://127.0.0.1:${DEV_SERVER_PORT}`, ws: true },
      },
    },
  })
  await gameServerUp()
  await vite.listen()
  vite.printUrls()
  const stop = () => {
    child.kill()
    void vite.close().then(() => process.exit(0))
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

async function build(): Promise<void> {
  // Also reports a broken game now, not when it starts on the server.
  await blueprint(false)
  const vite = await import('vite')
  await vite.build({ build: { outDir: 'dist/client', emptyOutDir: true } })
  const { before, after } = await compressFiles('dist/client')
  const kB = (bytes: number) => `${Math.round(bytes / 1_000)} kB`
  console.log(`[gamerstack] compressed ${kB(before)} of text to ${kB(after)}`)
}

async function bots(): Promise<void> {
  const module = await load(values.bots)
  const all = module.default as Record<string, unknown> | undefined
  const room = values.room ?? Object.keys(all ?? {})[0]
  const input = room ? all?.[room] : undefined
  if (!room || typeof input !== 'function')
    fail(`${values.bots} must export default { <room>: ({ random }) => input }`)
  const statusToken = process.env.GAMERSTACK_STATUS_TOKEN
  const report = await runBots({
    url: values.url,
    room,
    input: input as never,
    rooms: number('rooms'),
    playersPerRoom: number('players'),
    seconds: number('seconds'),
    ...(statusToken ? { statusToken } : {}),
    log: values.json ? () => {} : console.log,
  })
  if (values.json) console.log(JSON.stringify(report))
  else console.dir(report, { depth: 4 })
  process.exit(0)
}

async function create(): Promise<void> {
  const target = positionals[1]
  if (!target) fail('say where: gamerstack new my-game')
  try {
    const directory = await createGame(target, await packageVersion())
    console.log(`[gamerstack] wrote a game into ${directory}

  cd ${target}
  bun install
  bun run dev

Agents: read .agents/skills/gamerstack/SKILL.md there first.`)
  } catch (error) {
    fail((error as Error).message)
  }
}

async function skills(): Promise<void> {
  const changed = await installSkills(process.cwd(), { check: values.check })
  if (values.check && changed.length > 0)
    fail(`run gamerstack skills, these are out of date: ${changed.join(', ')}`)
  console.log(
    changed.length > 0
      ? `[gamerstack] wrote ${changed.join(', ')}`
      : '[gamerstack] the instructions for agents are current',
  )
}

async function toLibrary(): Promise<void> {
  try {
    const url = process.env.OPENVAPOR_URL
    const said = await publish(positionals[1] ?? '', url || undefined)
    console.log(`[gamerstack] ${said}`)
  } catch (error) {
    fail((error as Error).message)
  }
}

const command = positionals[0]
if (values.help || !command) console.log(HELP)
else if (command === 'new') await create()
else if (command === 'skills') await skills()
else if (command === 'dev') await dev()
else if (command === 'serve-dev') await serve(true)
else if (command === 'start') await serve(false)
else if (command === 'build') {
  await build()
  process.exit(0)
} else if (command === 'blueprint') {
  await blueprint(values.check)
  process.exit(0)
} else if (command === 'publish') await toLibrary()
else if (command === 'bots') await bots()
else fail(`unknown command "${command}"\n\n${HELP}`)
