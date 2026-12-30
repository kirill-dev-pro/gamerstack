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

Early: the API may change; the
[release notes](https://gamerstack.kcrz.dev/releases/) say how. Without the starter, install `bun add gamerstack` and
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
- **Rooms live in memory.** A crash ends the matches in them. An empty room is
  gone after 30 seconds, unless it [sleeps](#rooms-that-sleep).
- **States travel compressed**, and `sample()` draws as little in the past as the
  connection allows, usually 50 to 100 ms.

## The own player without a delay

`sample()` is a little in the past, and an input needs a round trip, so the own
player answers to a key up to 100 ms and a round trip later. In a game of snakes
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

## Rooms that sleep

A game of chess over days, a farm, a world one comes back to: with `sleep: true`
a room that everybody has left is saved, costs nothing, and goes on when the
next player comes.

```ts
const farm = room({
  sleep: true,
  // …
  onWake({ state, away }) {
    // `away` ms passed with nobody here: what has grown meanwhile?
    for (const plant of Object.values(state.plants)) plant.age += away / 1000
  },
})
```

- A private room is found by its code, for 30 days after the last visit. A
  public one is what `join('farm')` opens when no other has a free place.
- **Nothing runs while it sleeps**, so the server can stop too. What happens over
  time is worked out in `onWake`, not simulated.
- `onLeave` runs before the room sleeps, and `onJoin` when somebody comes back.
  A player has the same `id`: keep in `state` what is theirs.
- When the server stops or a new version replaces it, these rooms are saved with
  players in them, and the page returns to them by itself: `onLeave` and `onJoin`
  run, and the new version goes on where the old one was. A crash still loses what happened since the room last slept.
- `state` and `hidden` must be plain data, and the game needs a database.

## Large worlds

Everybody gets the whole state. When the world is larger than a screen, give each
player what is around them:

```ts
view: ({ state, player }) => ({
  ...state,
  ships: nearby(state.ships, state.ships[player.id], 900),
}),
```

With 2,000 things and 16 players this sent 14 KB a second to each instead of 260,
before compression, for twice the processor time of a tick: 0.6 ms. `match.state`
has the type that `view` returns.

## Who is in a room

- `client.rooms('arena')` lists the public rooms, with their players and whether
  there is a place; `join('arena', { id })` enters one.
- `room.kick(player)` puts somebody out of the room for good. Whose right that is
  the game decides; `room.players[0]` has been there longest.
- `maxSpectators: 20` lets people watch: `join('arena', { watch: true })`, also
  with a `code` or an `id`. A spectator has no place, sends nothing and is not in
  `room.players`; `match.spectators` counts them. In a room with a `view` they
  are its `player`, with an id that is not in the state.

## Saves and leaderboards

```ts
const kills = leaderboard({ keep: 'total' }) // or 'best', 'latest'; order: 'asc' for lap times
const wins = leaderboard({ keep: 'total', periods: ['day', 'week'] })
const profile = playerData({
  schema: v.object({ level: v.number() }),
  initial: () => ({ level: 1 }),
})
export const game = gamerstack({
  rooms,
  leaderboards: { kills, wins },
  data: { profile },
})
```

In a handler: `room.score(kills, player, 1)`, `room.load(profile, player)`,
`room.save(profile, player, { level: 2 })`. None of them waits for the
database: a player's data is read before they join, and writes are sent together
about once a second. A crash can lose the last second. A write that is retried
counts once.

`client.leaderboard('wins', { period: 'week' })` reads the board of this week.
Days and weeks begin at midnight UTC, a week on Monday, and a board has only the
periods it declares: each one is another row to write.

The database is SQLite: `.gamerstack/game.db` in development, `DATABASE_URL` in
production. A game that declares neither, and has no room that sleeps, needs no
database.

## Achievements and friends on OpenVapor

[OpenVapor](https://openvapor.app) is a library of browser games. Its players
have an account, friends and a page with their achievements. A game opened there
knows them:

```ts
const firstWin = achievement({
  icon: '🏆',
  title: { en: 'First win', ru: 'Первая победа' },
  description: { en: 'Win a match', ru: 'Выиграть матч' },
})
export const game = gamerstack({ rooms, achievements: { firstWin } })
```

- `room.award(firstWin, player)` in a handler. Only the server can do it, once is
  enough, and a guest gets nothing.
- The player has the name of the account and the same `id` in every browser, so
  saves and leaderboards follow them.
- `join('arena')` leads into the room of a friend when the player pressed "Join"
  there.
- `client.visit()` tells the page the name, the picture and the language; it is
  null anywhere else.

There is no key to ask for: the server signs with one made from its secret, and
OpenVapor reads the public half at the address of the game, `/_gamer/platform`.
`bunx gamerstack publish https://my.game` brings the game there; what the library
shows is `about` in `gamerstack({ about })`.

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
