# Gamerstack

A game server package for Bun. README.md shows the shape of a game. The design
and its milestones are in the Bunderhost repository,
`docs/superpowers/specs/2026-12-27-gamerstack-design.md`.

## Layout

`packages/gamerstack/src`:

- `game.ts` — what authors declare. Types here are the public API.
- `room-instance.ts` — one running room, without network, database or clock.
  The server and `testing.ts` run the same class; keep it that way.
- `scheduler.ts` — the tick. No busy waiting: see the comment for what it costs.
- `host.ts` — who joins which room, reconnects, draining. Connections and the
  clock are passed in, so `host.test.ts` moves time by hand.
- `server.ts` — Bun.serve around the host. `cli.ts` around that.
- `patch.ts`, `interpolation.ts`, `prediction.ts`, `protocol.ts`, `client.ts` — run
  in browsers: no Bun or Node APIs, no runtime import of server files.
- `prediction.ts` plays the inputs the server has not heard yet on top of its last
  state. `prediction.test.ts` has a network in it, in time moved by hand.
- `round-trip.ts` — the latency from pings, without those a busy page saw late.
- `compress.ts` — the smaller copies that `build` writes and `server.ts` hands out.
- `blueprint.ts` — the contract the host reads; Bunderhost parses it with its own
  copy of the schema (`src/blueprint/game.ts` there).
- `telemetry.ts` — reports to Bunderhost. Metric names are a closed list there: a
  new one has to be deployed there first.
- `records.ts`, `libsql-store.ts` — saves, leaderboards and rooms that sleep. A
  row in `gamer_rooms` is a room nobody holds: whoever wakes it deletes the row,
  so two versions of a game never run the same room.
- `platform.ts` (server) and `visit.ts` (browser) — OpenVapor: tickets, awards and
  the messages between a framed page and the site around it. Each side reads the
  other's public key at its address. The other half is in the repository `opensteam`,
  `src/server/gameservers.ts` and `src/app/visits.ts`: change both together.
- `publish.ts` — `gamerstack publish`: tells OpenVapor where a game is.
- `create.ts` — `gamerstack new` and `gamerstack skills`.

`packages/gamerstack/skills/gamerstack` is what agents of game authors read, and
`examples/starter` the game they start from; the build copies it to
`packages/gamerstack/template`. A change of the API or of a limit changes both.

`site` is https://gamerstack.kcrz.dev/. It runs the room, the
scheduler and the interpolation from `packages/gamerstack/src` in the browser,
so a change there can change the page. The prompt on it has to match what
`gamerstack new` and the skill do.

Visitors of the page play with each other: `site/src/game.ts` is a room of the
demo server, and carries the cursors and the number of people too. Without the
server the page plays alone.

The gallery below the headline shows the games of `examples/`. Tiles run the
rooms in the browser with only computer players (`site/src/demos.ts`); the pages
`site/snakes`, `site/race` and `site/durak` open `examples/arcade` on the demo
server, and the old computer does the same with `examples/tanks` after Play. So
a change in those examples changes the page too. The text below each game is
there for people and for search engines: keep it true to the rules.

`site/how-to-make-a-multiplayer-browser-game` is an article in the look of the
blog on kcrz.dev. `site/code.ts` prints the files of `site/src/guide` into it, and
its page runs the same room.

One demo server runs all of it: `examples/tanks/src/demo.ts`. Try it with
`bun run server` and `bun run dev` in `site`. A new page needs a line in
`site/vite.config.ts` and in `site/public/sitemap.xml`.

`releases/<version>.md` holds the release notes, for people who make games:
`site/releases.ts` prints them all on `/releases/`, and
`gh release create v<version> --title '<version>: <title>' --notes-file …` puts
the same file on GitHub once the version is on npm. The first line is the date
and the title. Small versions go into the file of the one they follow.
CHANGELOG.md stays the complete list.

A push to main deploys the page (`site.yml`) and publishes the package when its
version is ahead of npm (`publish.yml`, trusted publishing).

`Dockerfile.bunderhost` deploys that demo server on Bunderhost from this
repository: a push to main is a deploy of the demo.

## Rules

- Nothing in a tick may wait: no `await`, no database, no file.
- An error in a game's handler never leaves its room.
- A wire format change raises `PROTOCOL_VERSION`.
- The package is consumed as built `dist`; run `bun run build` after a change
  before trying it in `examples/`.
- Relative imports inside the package carry `.ts`; the build rewrites them.
- README.md is copied to `packages/gamerstack/README.md`; a test compares them.

## Toolchain

Bun lints, formats and tests; `.bun-version` pins it. Before a commit:
`bun run fix`, `bun run typecheck`, `bun run test`. Await every
`expect(...).rejects`.
