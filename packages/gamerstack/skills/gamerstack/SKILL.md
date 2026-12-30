---
name: gamerstack
description: Makes multiplayer browser games and puts them online. Use when someone asks for a game that people play together - an .io game, a shooter, a race, a card, board, word or quiz game, a party game with a room code - for a game with a shared leaderboard, or to add multiplayer to a game; and for any change in a project that depends on gamerstack.
---

# Make a multiplayer game

The person describes a game. You give them a link where they and their friends
play it. Gamerstack runs the rooms, a steady tick on the server, the network,
guests, reconnects, saves and leaderboards. You write the rules and the page.

## Does it need a server?

Yes, when people play together, or share a leaderboard that nobody can fake.

No, for a game one person plays alone in the browser. Then leave this package
out: write a plain page (Vite, canvas or three.js) and host it as a static
site. Say so in one sentence and go on.

## Start

```sh
bunx gamerstack@latest new my-game   # an empty directory works too: new .
cd my-game && git init && bun install
bun run dev
```

This writes **Coin Rush**, a small complete game. It is there to be replaced,
and to save you what every such game needs: a menu with a name, playing with
strangers, playing with friends by a link, keyboard and touch, computer
players, rounds, sounds, a leaderboard, notices about a lost connection.

| File               | What it holds                                                  |
| ------------------ | -------------------------------------------------------------- |
| `src/game.ts`      | The rules. Runs on the server only.                            |
| `src/world.ts`     | Numbers and pure functions that the server and the page share. |
| `src/main.ts`      | The menu, joining, invites, scores.                            |
| `src/draw.ts`      | One frame of the picture.                                      |
| `src/controls.ts`  | Keys and touch turned into an input.                           |
| `src/game.test.ts` | The rules, tested without a server or a browser.               |
| `src/bots.ts`      | Players for the load test `bun run bots`.                      |

## Work in this order

1. **Choose the smallest version that is fun.** One thing to do, one way to
   win, rounds of one to three minutes. A clear request needs no questions. If
   the answer would change what you build, ask once, briefly, and offer your own
   suggestion. Tell the person in two or three sentences what you are making.
2. **Write the rules and their tests** in `src/game.ts`. Read
   [rules](references/rules.md) first: it has the traps, and patterns for
   action, turn-based and card games. Go on when `bun test` passes.
3. **Write the page.** Read [the page](references/page.md) for drawing,
   controls, 3D and what makes a game feel good. Replace everything that says
   Coin Rush: the title, the description, the texts, the look.
4. **Play it.** See below. This is the step that finds the real problems.
5. **Put it online.** Read [putting it online](references/shipping.md). Somebody
   who wants to play with friends or on their phone wants this, so do not ask
   whether. Creating a GitHub repository and every approval stay theirs.

Commit after each step that works. Write the texts of the game in the language
the person writes in.

## Play it before you call it done

On localhost every tab is another player. With a browser you can control, open
two pages, join the same private room from both, and look at pictures of them:

- both see each other move, and the score is right on both;
- the first ten seconds explain themselves to somebody who has never seen it;
- a phone-sized window works, by touch, with no text cut off;
- a full round ends, says who won, and the next one starts;
- reloading one page brings that player back into the match;
- alone in a room there is something to play against or to do;
- the console has no errors;
- `bun run dev --lag 120 --jitter 30` still plays well, for an action game.

Without a browser, say that you have not seen the game and ask the person to
try it, and still run what checks the rest:

```sh
bun test && bun run typecheck && bun run build
bun run bots --rooms 3 --players 8 --seconds 15   # while `bun run dev` runs
```

In the report of the bots, `errors`, `ticksDropped` and `lost` are 0, and
`tickDurationP99` is a small part of a tick (a tick is 33 ms at 30 a second).
`stateGap` is long where nothing changes, such as between rounds; that is fine.
Bots join public rooms.

`bun run dev` uses port 5173 (`--port`) and always 3710, so one game at a time.
To try the built game, run
`GAMERSTACK_SECRET=local PORT=3000 bun run start` and point the bots at it with
`--url http://localhost:3000`; if it saves anything, add
`DATABASE_URL=file:.gamerstack/built.db`. Stop it with Ctrl+C or `kill -INT`. A
plain `kill` lets running matches finish first and keeps the port for up to 30
minutes, and a second start then fails with `EADDRINUSE`.

## Accounts and achievements

To put the game into the library of OpenVapor, where players have friends and
collect achievements, read [OpenVapor](references/openvapor.md).

## Rules that hold everywhere

- The page sends what the player **wants** (a direction, a card to play). The
  server decides what happens. Never accept a position, a score or a hit from
  the page.
- Everything in `state` reaches every browser. Secrets go into `hidden`, and a
  hand of cards through `view`.
- No `await`, `fetch`, `setTimeout`, `Date.now()` or `Math.random()` in the
  rules. Use `dt`, `room.time` and `room.random()`.
- Names come from other people. Show them with `textContent`, never with
  `innerHTML`.
- `gamerstack.blueprint.yaml` is written by `bun run build`. Commit it, and do
  not edit it.
- After updating the package, run `bunx gamerstack skills` so that these
  instructions match it.
