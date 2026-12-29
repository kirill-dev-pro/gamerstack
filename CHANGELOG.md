# Changelog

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
