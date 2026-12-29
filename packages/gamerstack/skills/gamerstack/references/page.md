# The page

## Joining and drawing

```ts
const client = connect<typeof game>({ name })
const match = await client.join('arena', { private: true }) // or { code }, or {}
match.me // own player id
match.code // for the link to invite friends; null in a public room
match.state // newest state, for scores and texts
match.sample() // the state for this frame, motion made smooth: draw this
match.send(input)
match.onEvent('boom', (data) => {}) // room.send(...) from the server
match.on('state', (state) => {}) // a newer state arrived
match.on('end', (reason) => {}) // 'ended', 'lost', 'kicked', 'replaced', …
await client.leaderboard('wins', { limit: 10 }) // [{ name, score, … }]
await client.leaderboard('today', { period: 'day' }) // needs `periods`
await client.rooms('arena') // [{ id, players, maxPlayers, open, … }], public ones
await client.join('arena', { id }) // one of them
await client.join('arena', { code, watch: true }) // needs `maxSpectators`
```

`join` resolves when the first state is there, so `on('state')` reports only the
later ones: draw once yourself after joining.

Import the game in the page only as a type (`import type { game }`). A value
import brings the rules and the server package into the browser.

`main.ts` of Coin Rush already joins, invites, returns after a lost connection
or a reload, and shows errors. Keep that part and change the rest.
`JoinError` has an English `message`; in another language choose the text by
`error.code`: `no_room`, `full`, `kicked`, `network`, or anything else. Ask for a name, or
give one: without it a player is called "Guest 1a2b".

For a game in motion:

- Draw with `requestAnimationFrame` from `sample()`. Every number that moves on
  screen needs a line in `interpolate`, or it jogs 20 times a second.
  `'linear'` is for numbers, `'angle'` for radians.
- `sample()` is the whole state as it was a moment ago, 50 to 100 ms on a good
  connection and more on a bad one, and `onEvent` waits for the
  same moment, so a shot leaves the gun and the burst comes when it lands. Take
  everything on the field from `sample()`; mixed with `match.state` it falls
  apart.
- Something that jumps, such as a player who comes back to life, slides across
  the field when it is interpolated. Keep a flag like `alive` in the state, set
  it in the same tick as the new place, and do not draw who is not alive.
- Send the input when it changes, at most 30 times a second.
- Draw in the units of the game and scale the canvas once, so everybody sees the
  same field. A field wider than a phone needs a camera that follows the player.
- HTML is better than canvas for menus, scores and texts.

A board, card or word game needs no canvas and no frames: build it from HTML
buttons and update them on `state`. Change the elements that are there instead
of rebuilding all of them, or a tap is lost when its button is replaced between
press and release; let CSS transitions show what moved.

A page on another address than the server, such as a part of an existing site,
needs `origins: ['https://my.site']` in `gamerstack({ … })` and
`connect({ url: 'https://<server>' })`.

## Your own player feels slow

`sample()` draws up to 100 ms in the past, and an input needs a round trip. For most
games this is fine. If steering feels heavy:

1. show what a press does at once, before the server answers: a turn, a flash
   at the muzzle, a sound;
2. predict it. Move what `tick` does to one player into a function in
   `world.ts`, call it in `tick`, and give it to `join` as well:

```ts
// world.ts, for the server and the page
export function run(own: Runner, input: Input, dt: number) {}

// main.ts
const match = await client.join('arena', {
  predict: {
    own: 'runners.*', // `*` is the own id
    step(own, { input, arrived, state, dt }) {
      if (state.phase === 'play' && input) run(own, input, dt)
    },
    snap: 100, // a new start further away than this does not glide
  },
})
```

`sample()` then has the own player in the present and everybody else a
moment in the past. To keep the two apart:

- `step` does for the own player all that `tick` does, with the same conditions:
  the phase, `alive`, walls. It changes only `own`. Where it differs from `tick`,
  the player glides back all the time.
- What it reads is in `state`. Move a speed or the time of a dash there from
  `hidden`, and round the same way in both.
- A press that counts once is in `arrived`, the inputs that arrive with this
  tick: `arrived.some((one) => one.dash)`. `input` holds until the next one.
- The own player touches a coin before the server says so. Hide it in the page at
  once, and count it when the server does.
- A shot is not predicted: show the flash and the sound with the press.
- Test it: play the same inputs in `testRoom` and with `step`, and compare.

Judge it with `bun run dev --lag 120 --jitter 30`, not on a bare localhost.

## Phones

Half of the people who open the link hold a phone.

- Controls work by touch: a drag anywhere to steer, big buttons (48 px or more)
  for the rest, at the bottom corners where the thumbs are.
- `touch-action: none` on the game, inputs of 16 px or more (iOS zooms in on
  smaller ones), `100dvh` instead of `100vh`, `env(safe-area-inset-*)`.
- It works upright, or says plainly to turn the phone.

## What makes it feel good

Cheap, and most of the difference between a demo and a game:

- every event answers with something seen and something heard: a burst, a short
  shake, a number that jumps, a tone from `sound.ts`;
- the own player is unmistakable among the others;
- the winner is announced in large type, with a moment to enjoy it;
- colours follow one idea; the background is quiet and what matters is bright;
- the menu says in one sentence what to do and shows the controls.

Draw with code: shapes, emoji, gradients. Use pictures, music and fonts only
when they are free to use, and put them into `public/`. Do not copy characters,
names or art of an existing game.

## 3D

`bun add three` and `bun add -d @types/three`. The rules do not change: the
server keeps `x`, `y`, `z` and angles as numbers, and does its collisions with
circles and boxes. In the page keep a `Map` from id to mesh; in every frame add
the new ones, move the known ones from `sample()`, and remove and dispose of
those that are gone. Limit the pixel ratio to 2.

## Another framework

React, Solid or Phaser work: add the Vite plugin to `vite.config.ts`. Keep
`match` outside the component tree and draw moving things on a canvas, not
through component state at 60 frames a second.
