# Gamerstack

Multiplayer browser games on Bun. You write the rules of the game; Gamerstack
runs the rooms, a steady server tick, the network, guests, saves and
leaderboards. [See what it does](https://gamerstack.kcrz.dev/):
the page is a game you can play.

```sh
bunx gamerstack@latest new my-game
cd my-game && bun install && bun run dev
```

This writes a small game that runs, for you or your agent to change. Tell the
agent what to make:

> Make a multiplayer game where penguins push each other off an ice floe, and
> put it online. Start with `bunx gamerstack@latest new penguins` and read the
> skill it installs.

The skill (`.agents/skills/gamerstack`) covers the rules, the page, how to try a
game with two players, and putting it online. In a game that exists already,
`bunx gamerstack skills` installs or updates it.

Early: the API may change. Without the starter, install `bun add gamerstack` and
`bun add -d vite`.

```ts
// src/game.ts
import { gamerstack, leaderboard, room } from 'gamerstack'
import * as v from 'valibot'

const axis = v.pipe(v.number(), v.minValue(-1), v.maxValue(1))
const steps = leaderboard({ keep: 'total' })

const arena = room({
  maxPlayers: 16,
  tickRate: 30,
  input: v.object({ dx: axis, dy: axis }),
  interpolate: { 'players.*.x': 'linear', 'players.*.y': 'linear' },
  state: () => ({
    players: {} as Record<
      string,
      { x: number; y: number; dx: number; dy: number }
    >,
  }),
  onJoin({ state, player }) {
    state.players[player.id] = { x: 0, y: 0, dx: 0, dy: 0 }
  },
  onLeave({ state, player }) {
    delete state.players[player.id]
  },
  onInput({ state, player, input, room }) {
    Object.assign(state.players[player.id]!, input)
    room.score(steps, player, 1)
  },
  tick({ state, dt }) {
    for (const player of Object.values(state.players)) {
      player.x += player.dx * 200 * dt
      player.y += player.dy * 200 * dt
    }
  },
})

export const game = gamerstack({
  rooms: { arena },
  leaderboards: { steps },
})
```

```ts
// src/main.ts
import { connect } from 'gamerstack/client'

import type { game } from './game'

const client = connect<typeof game>({ name: 'Anna' })
const match = await client.join('arena')

match.send({ dx: 1, dy: 0 }) // typed by the room's input schema
match.sample() // the state for this frame, motion made smooth
await client.leaderboard('steps')
```

`examples/starter` is the game that `gamerstack new` writes, and
`examples/tanks` a larger one: up to 8 people protect a disk from the computer.
`examples/arcade` holds three small ones on one server: snakes, a race and a card
game, all [playable in the browser](https://gamerstack.kcrz.dev/).

## Commands

```sh
gamerstack new my-game       # a game to start from
gamerstack skills            # the instructions for agents, in this version
gamerstack dev               # live reload; add --lag 120 --jitter 30 for a bad network
gamerstack build             # the client, into dist/client, and gamerstack.blueprint.yaml
gamerstack start             # serve the built game on PORT
gamerstack bots --rooms 10   # fill a server with src/bots.ts and measure it
```

On localhost every tab is another player, so you can try a multiplayer game
alone. Elsewhere a second tab is the same player, and the match moves there.

## How it behaves

- **The server decides.** Players send inputs; an input that does not match the
  schema never reaches the game.
- **The tick follows the clock.** `dt` is always `1 / tickRate`. A room that is
  late runs up to 5 missed ticks at once and skips the rest. Leave out
  `tickRate` for a turn-based game.
- **State is plain data.** Objects, arrays, strings, numbers, booleans, null.
  Clients receive what changed. An array is sent whole when anything in it
  changes, so keep things that move in an object keyed by id.
- **Everything in `state` reaches every browser.** What only the server needs
  goes into `hidden: () => ({ … })`, next to `state` in every handler. When
  players must see different things, such as cards, add `view({ state, player })`;
  it is compared for each player and costs more.
- **Guests need no sign-up.** The browser keeps a signed identity. A lost
  connection keeps its place for 20 seconds, and the client returns by itself.
- **Rooms live in memory.** A crash ends the matches in them.

## The own player without a delay

`sample()` is a little in the past, and an input needs a round trip, so the own
player answers to a key about 100 ms and a round trip later. In a game of snakes
nobody minds. Where it matters, give `join` the function that moves a player in
`tick`, from a file that the server and the page share:

```ts
const match = await client.join('arena', {
  predict: {
    own: 'players.*', // `*` is the own id
    step: (own, { input, dt }) => input && walk(own, input, dt),
  },
})
```

`sample()` then has the own player where the inputs sent so far will have
brought it, and everybody else as before. The server still decides: each state
from it is the new start, and the inputs it had not heard yet are played again
on top. A difference glides away; with `snap: 50` one of more than 50 units, such
as a new start elsewhere, is shown at once.

- `step` may change only `own`, and what it reads has to be in `state`: a speed
  that lies in `hidden` cannot be predicted.
- `input` is the last one sent, or null. A press that counts once, such as a
  jump, is in `arrived`, the inputs that arrive with this very tick.
- What others do is not known in advance. Shots, hits and scores come from the
  server, and it does not turn back time to where a shooter saw the target.

## Saves and leaderboards

```ts
const kills = leaderboard({ keep: 'total' }) // or 'best', 'latest'; order: 'asc' for lap times
const profile = playerData({
  schema: v.object({ level: v.number() }),
  initial: () => ({ level: 1 }),
})
export const game = gamerstack({
  rooms,
  leaderboards: { kills },
  data: { profile },
})
```

In a handler: `room.score(kills, player, 1)`, `room.load(profile, player)`,
`room.save(profile, player, { level: 2 })`. None of them waits for the
database: a player's data is read before they join, and writes are sent together
about once a second. A crash can lose the last second. A write that is retried
counts once.

The database is SQLite: `.gamerstack/game.db` in development, `DATABASE_URL` in
production. A game that declares neither needs no database.

## A page somewhere else

By default only the page the server itself delivers may play. For a page on
another address, name that address in the game and the server in the page:

```ts
export const game = gamerstack({ rooms, origins: ['https://my.site'] })
const client = connect<typeof game>({ url: 'https://my-game.example' })
```

## Testing

```ts
import { testRoom } from 'gamerstack/testing'

const match = testRoom(arena)
const anna = match.join('Anna')
match.input(anna, { dx: 1, dy: 0 })
match.advanceSeconds(1)
expect(match.state.players[anna.id]!.x).toBeCloseTo(200)
```

No server, network or clock. The same seed and inputs give the same match as
long as the game uses `room.random()` and `room.time` instead of `Math.random()`
and `Date.now()`.

## Production

On [Bunderhost](https://bunderhost.kcrz.dev), commit `gamerstack.blueprint.yaml`
and deploy: the variables below are set for you. Anywhere else, set them
yourself.

| Variable                              |                                                                  |
| ------------------------------------- | ---------------------------------------------------------------- |
| `GAMERSTACK_SECRET`                   | Required. Signs guest identities; a new one makes everyone new.  |
| `DATABASE_URL`, `DATABASE_AUTH_TOKEN` | Required if the game saves anything.                             |
| `PORT`                                | Default 3000.                                                    |
| `GAMERSTACK_RELEASE`                  | Names this version in reconnect addresses.                       |
| `GAMERSTACK_STATUS_TOKEN`             | Opens `/_gamer/status` to `Authorization: Bearer`.               |
| `BUNDERHOST_TELEMETRY_URL`, `_TOKEN`  | Set by Bunderhost. Errors, players and tick timing are reported. |
| `GAMERSTACK_DRAIN_SECONDS`            | How long matches may finish after `SIGTERM`. Default 1800.       |

`GET /api/health` answers when the server is up, and `/api/readiness` says which
version runs and whether its database answers. If a tick never ends, a
watchdog kills the process after 10 seconds, so run it under something that
restarts it.

## Development

```sh
bun install
bun install      # again, once: links the command the first run has built
bun run test
bun run dev      # examples/tanks
```
