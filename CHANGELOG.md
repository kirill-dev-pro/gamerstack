# Changelog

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
