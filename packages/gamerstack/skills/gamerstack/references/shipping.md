# Putting it online

On [Bunderhost](https://bunderhost.kcrz.dev) the game gets an address with
HTTPS, a database when it saves something, and its variables,
`GAMERSTACK_SECRET` among them. You write no Dockerfile and no configuration.

Multiplayer games are new there and are switched on per organization.
`list_deployment_targets` says so in `multiplayerGames`; without it, a deployment
fails with "games are not enabled for this organization yet". Nothing in the code
can change that: tell the person that the game is finished and that Bunderhost
has to switch games on for them.

## Which way

- **The Bunderhost tools are connected, or the game is in a GitHub repository:**
  use the tools, see below. Every push is then a new version.
- **Otherwise** `bunx bunderhost@latest deploy`: no GitHub, nothing to set up. For
  somebody who does not program this is the way; offer GitHub later.

Speak of what the person sees: "the game gets a public address", "I need you to
press Approve on this page", "an update ends the matches that are running".
Leave out targets, revisions and blueprints.

## Before

```sh
bun test && bun run typecheck && bun run build
git add -A && git commit -m "First version"
```

`bun.lock` and `gamerstack.blueprint.yaml` are committed. The blueprint is what
Bunderhost reads; `bun run build` rewrites it when rooms or leaderboards change.

## With the Bunderhost tools (MCP)

If they are not connected, add an MCP server `bunderhost` at
`https://bunderhost.kcrz.dev/mcp` (HTTP). The person signs in in the browser.

1. Ask before you create a GitHub repository or push to one.
2. `resolve_repository`. If the project exists already, a push deploys it: skip
   to step 5. If the repository is not connected, `list_repository_connections`
   says where the person connects it.
3. `list_deployment_targets`, then `create_project` with the repository. A
   server of the person's own (`self_hosted`) is the best place for a game:
   there a new version ends no match. On `managed_fly` it ends those that are
   running. `cloudflare` cannot run a game.
4. `deploy_revision` with the full commit SHA that is on GitHub.
5. `get_deployment` with `waitSeconds`, again while it says `timedOut`, and
   `get_deployment_logs` if it fails.

`approval_required` is not an error: give the person the `approvalUrl`, wait
with `get_access_request`, and repeat the same call.

## Without GitHub

In the directory of the game:

```sh
bunx bunderhost@latest deploy
```

It checks the game, opens the browser once for the person's approval, uploads
the directory and prints the address. The same command puts a new version
online. The game runs on managed hosting, where a new version ends the matches
that are running; a server of the person's own needs a repository.

If it says that the project depends on neither Bunderstack nor Workerstack, the
version is older than 0.11 and does not know games.

## Is it live?

`get_environment_health` says `ok`, or `https://<address>/api/readiness` answers
with `"status":"ok"`. Then play it there: join one private room from two
browsers, with the real address and not localhost. There a second tab of the
same browser is the same player, so use a private window for the second one.

Give the person the address, what they can do in the game in one sentence, and
how to bring friends: send the address, or the link of a private room.

## Later

- Every push to the connected branch is a new version. On the person's own
  server, matches that are running finish in the old one.
- `get_performance` shows players and rooms, and under `game` whether ticks
  start on time. `list_issues` shows errors from the server and the browsers.
- An issue named `GameOverloaded` means that the server cannot keep up: make
  `tick` cheaper, send less, or move to a server with dedicated cores.

## Somewhere else

The game is a Bun process: `bun run build`, then `bun run start` with
`GAMERSTACK_SECRET` set, and `DATABASE_URL` if it saves anything. It needs one
process that keeps running and WebSockets; serverless platforms cannot run it.
