# The rules of the game

Everything here runs on the server. The types in
`node_modules/gamerstack/dist/game.d.ts` are the complete reference.

## A room

```ts
export const arena = room({
  maxPlayers: 8,
  tickRate: 30, // leave out for a turn-based game
  input: v.object({ dx: axis, dy: axis }), // Valibot, Zod, any Standard Schema
  interpolate: { 'cars.*.x': 'linear', 'cars.*.angle': 'angle' },
  state: () => ({ cars: {} as Record<string, Car> }), // sent to everybody
  hidden: () => ({ speeds: {} as Record<string, number> }), // never sent
  onJoin({ state, hidden, player, room }) {},
  onLeave({ state, hidden, player, room }) {},
  onInput({ state, hidden, player, input, room }) {},
  tick({ state, hidden, room, dt }) {}, // dt is always 1 / tickRate seconds
})

export const game = gamerstack({ rooms: { arena }, leaderboards, data })
```

What happens when:

- `client.join('arena')` finds a public room with a free place or opens one.
  With `private: true` it opens a room with a code; `{ code }` enters it.
- **A lost connection is not a leave.** The player stays for 20 seconds with
  `player.connected === false`; make them stand still or skip their turn.
  When they return, `onJoin` does not run again. `onLeave` runs when they left
  or did not return; `room.players` is already without them.
- With a `tickRate`, inputs that arrive between two ticks are handled in order
  just before the next tick. Without one, `onInput` runs at once.
- **The page gets the state right after `onJoin`, before the first tick.** What
  `state()` returns must be a picture that makes sense, not "nobody is alive, so
  the round is over".
- An input that does not match the schema never arrives. Bound every number:
  `v.pipe(v.number(), v.minValue(-1), v.maxValue(1))`, `v.picklist([...])`,
  `v.pipe(v.string(), v.maxLength(80))`.
- An error in a handler is reported and does not stop the room. When three
  ticks in a row fail, the room is closed.
- An empty room is closed. Nothing in it is kept, except scores and player data.

`room` offers `players`, `time` (ms of game time), `tick`, `random()`,
`code`, `send(to, event, data)` for one-off effects such as an explosion,
`lock()` and `unlock()` (nobody new joins), `end()` (closes the room for
everybody), `score`, `load` and `save`.

## Traps

- **State is plain data:** objects, arrays, strings, finite numbers, booleans,
  null. No `Map`, `Set`, `Date`, class or `undefined`.
- **What moves lives in an object keyed by id**, not in an array. An array is
  sent whole whenever anything in it changes.
- **Round what you send:** `Math.round(x * 10) / 10`. Speeds, timers and reload
  times that nobody draws belong into `hidden`, unless the page
  [predicts](page.md#your-own-player-feels-slow) with them.
- **Count down in `hidden` and send whole seconds.** A number that changes every
  tick is sent every time.
- **Remember the input, act in `tick`.** `onInput` stores the direction, `tick`
  moves. Movement in `onInput` lets a player who sends more go faster.
- **A press that counts once**, such as a dash or a jump, is a field like
  `dash: v.boolean()` that the page sends as true one time. Remember it in
  `hidden` until `tick` has used it: the next input may arrive in the same tick
  and would overwrite it.
- **Normalise a direction:** divide by `Math.max(1, Math.hypot(dx, dy))`, or
  diagonals are faster.
- **Fast things pass through thin ones.** At 30 ticks a second a bullet of
  900 px/s moves 30 px in one tick. Check the segment it travelled, or take two
  half steps.
- **Somebody joins in the middle.** Decide what they get: play at once, or watch
  until the next round. Do not `lock()` a public room for a whole match, or
  strangers never meet.
- **Somebody leaves in the middle.** If it was their turn, their king or their
  ball, the game must go on.
- **Every pair checks every pair.** 16 players and 100 bullets are nothing; with
  thousands of things use a grid.

## Nobody else is online

Most of the time a new game has one visitor. An empty arena sends them away, so
give them somebody to play against: computer players in `state` that `tick`
steers and that leave as people come, as in Coin Rush, or waves of enemies, or
their own best result to beat.
Make computer players beatable: slower, a delay before they react, some error
in the aim. Name them so that nobody mistakes them for people.

## Rounds

Keep a `phase` in the state (`waiting`, `countdown`, `play`, `results`) and the
time left in `hidden`, and change both in one place in `tick`. Start the next
round in the same room without a click. A game that needs two people says what
it waits for and offers the link to invite somebody.

## Turn-based games

Leave out `tickRate` and `tick`; everything happens in `onInput`. Check there
that it is this player's turn and that the move is legal, and ignore the input
otherwise. Keep whose turn it is as a player id.

**Without ticks no time passes**, so nothing can end a turn when somebody walks
away. If a turn has a time limit, or a computer plays, use `tickRate: 4` and
count down in `tick`.

Two people who want to play each other need a private room and a link. Chess
with strangers works with `maxPlayers: 2`: the next free room is found for them.

## Cards and other secrets

What nobody may see, such as the deck, goes into `hidden`. What only one player
may see goes through `view`, which replaces `state` for each of them:

```ts
hidden: () => ({ deck: [] as Card[], hands: {} as Record<string, Card[]> }),
view({ state, hidden, player }) {
  return {
    ...state,
    hand: hidden.hands[player.id] ?? [],
    counts: Object.fromEntries(
      Object.entries(hidden.hands).map(([id, hand]) => [id, hand.length]),
    ),
  }
},
```

`match.state` has the type of `state` in the page, not of `view`: write a type
for the view and cast once. Test it: `match.viewOf(ben)` must not contain
Anna's cards.

`view` is compared for every player, so do not use it for a fast game that has
no secrets.

## Scores and saves

```ts
export const wins = leaderboard({ keep: 'total' }) // or 'best', 'latest'
export const lap = leaderboard({ keep: 'best', order: 'asc' }) // less is better
export const profile = playerData({
  schema: v.object({ level: v.number(), skin: v.optional(v.string(), 'red') }),
  initial: () => ({ level: 1, skin: 'red' }),
})
```

Register them in `gamerstack({ leaderboards: { wins, lap }, data: { profile } })`.
In a handler `room.score(wins, player, 1)`, `room.load(profile, player)` and
`room.save(profile, player, value)` never wait for the database. There are no
migrations: give a new field in the schema a default. Score only real players;
a computer player has no `Player`.

A player is a guest that one browser remembers. There is no sign-in and no way
to move a guest to another device, so do not promise one.

## Tests

```ts
const match = testRoom(arena, { seed: 1 })
const anna = match.join('Anna')
match.input(anna, { dx: 1, dy: 0 })
match.advance() // one tick; advanceSeconds(2) for more
match.state // change it directly to set up a situation
match.leave(anna)
expect(match.scoreOf(wins, anna)).toBe(1)
expect(match.events).toContainEqual({ to: 'all', event: 'boom', data: {} })
```

In a room with a `tickRate`, an input takes effect with the next `advance()`,
as on the server. `testRoom` throws an error of a handler instead of surviving
it. Test how a
round is won, that it goes on when somebody leaves, that a computer player
steps aside, and what `viewOf` shows.
