# Changelog

## [0.6.1] - 2026-12-30

- With `predict`, the own player no longer leaps about on a phone at the start of a
  match. The first ping was answered while the page built its first picture, and
  the wait was taken for a slow network for many seconds. The latency is now what
  most of the last pings needed, and the first ones come quickly.
- `gamerstack build` puts brotli and gzip copies beside scripts, styles and other
  text, and the server sends the one the browser reads: about a third of the bytes.

## [0.6.0] - 2026-12-30

- `OPENVAPOR_KEY` is gone, nobody hands out keys any more. The server signs what it
  tells OpenVapor with a key made from its secret, and shows the public half and
  the list of achievements at `/_gamer/platform`. A ticket of a player names the
  address of the game it is for, and is good at no other.
- `gamerstack publish <address>` and `gamerstack({ about })`: a game that is online
  goes into the library of OpenVapor, once somebody there has looked at it.
- The server asks OpenVapor for nothing until one of its players comes.

## [0.5.0] - 2026-12-30

- Accounts and achievements of [OpenVapor](https://openvapor.app), a library of
  browser games. `achievement({ title, description, icon })`,
  `gamerstack({ achievements })` and `room.award(achievement, player)`; in tests
  `match.awardsOf(player)`. The server needs `OPENVAPOR_KEY`; without it, and for
  guests, nothing changes.
- A player from OpenVapor has the name of their account and the same `id` in every
  browser. `join` follows them into a friend's room.
- `client.visit()`: who plays, the language and the friend's room, or null when
  the page is not in OpenVapor. `connect({ platform })` names another address.
- `match.on('award')`.
- The protocol is now version 4: a page from before this version says to reload.

## [0.4.0] - 2026-12-29

- `sleep: true` on a room: when nobody is in it, `state` and `hidden` are saved
  and the room stops. The next player wakes it, and
  `onWake({ state, hidden, room, away })` works out what happened meanwhile. When
  the server stops or is replaced by a new version, such rooms are saved with
  players in them, and the page returns to them by itself. A game with such a room
  needs a database; the package creates the table `gamer_rooms`.
- States travel compressed. In a game of snakes a player gets 3 KB a second
  instead of 11. It takes about 80 KB of memory for each player, and a send
  about twice the processor time.
- `nearby(things, at, reach)` for `view`: in a world larger than a screen each
  player gets what is around them.
- `match.state` has the type that `view` returns, and so does `viewOf` in tests.
  A cast to a type of your own can go.
- `sample()` measures how late states come and draws as little in the past as
  that allows: about 60 ms on a good connection with 20 states a second evenly
  spaced, up to 300 on a bad one. It was always 100; `connect({ delayMs })` still
  fixes it.
- `client.rooms('arena')` lists public rooms, `join('arena', { id })` enters one,
  `room.kick(player)` puts somebody out, and `maxSpectators` lets people watch
  with `join('arena', { watch: true })`.
- `leaderboard({ periods: ['day', 'week'] })` and
  `client.leaderboard('wins', { period: 'week' })`.
- The protocol is now version 3: a page from before this version says to reload.

## [0.3.0] - 2026-12-29

- `join('arena', { predict: { own: 'players.*', step } })`: the own player moves
  at once instead of after a round trip. `step` is the function the room's `tick`
  uses; the client plays it for the inputs the server has not heard yet, on top
  of each state from the server. In the tanks, with a lag of 120 ms, a key press
  shows after 18 ms instead of 225.
- The protocol is now version 2: a page and a server from before and after this
  version do not play together. The page says to reload.

## [0.2.2] - 2026-12-28

- Things that appear or go no longer jump. `sample()` mixed the newest state
  with positions from 100 ms ago, so a new shot ran ahead, went back to the gun
  and only then flew, and it was gone before it reached the wall. Now all of
  `sample()` is one moment, and `match.state` is still the newest state.
- In a room with `interpolate`, `onEvent` waits for the same moment, so bursts
  and sounds match the picture.

## [0.2.1] - 2026-12-28

- A read from the database is sent once more when the connection is lost
  (`ECONNRESET`, 502 and the like): leaderboards, a player's saved data,
  readiness. A leaderboard used to answer 503 at once. Writes were already safe
  to repeat.
- `gamerstack dev --lag` keeps the order of messages: now and then one overtook
  the one before it, and the server ended on an older input.

## [0.2.0] - 2026-12-28

- `gamerstack new <directory>` writes a small complete game: rounds, computer
  players, touch and keyboard, invites by a link, a leaderboard and tests
  (`examples/starter`).
- A skill for coding agents, from an idea to a link friends can play at. `new`
  installs it, `gamerstack skills` updates it and `--check` compares.
- `gamerstack({ origins: ['https://my.site'] })`: a page on another address may
  play. It replaces the option of `serveGame`, and any site may read the
  leaderboards. In development every page on localhost may connect.

## [0.1.1] - 2026-12-28

- `/api/readiness`: the running commit and whether the database answers. Unknown
  `/api/` addresses answer 404 instead of the page.
- A request for a very long file name answers 404 instead of failing with an
  error, which scanners caused on every public game.

## [0.1.0] - 2026-12-27

- First version: rooms with a drift-free tick, state patches, interpolation,
  guests, reconnects, private rooms, saves and leaderboards, draining, a
  watchdog, `gamerstack/testing`, load-testing bots, and the tanks example.
- `gamerstack.blueprint.yaml` and reports to Bunderhost: errors, players, rooms,
  tick timing, and an error when the server cannot keep up.
