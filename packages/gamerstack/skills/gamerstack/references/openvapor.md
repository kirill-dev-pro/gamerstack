# In the library of OpenVapor

[OpenVapor](https://openvapor.app) is a library of browser games with accounts,
friends, hours played and achievements. It opens a game in a window over its
page. A game made with this package can know who plays, follow a player into a
friend's room and hand out achievements that stay on the player's page there.

All of it is optional. The game goes on working by itself, with guests.

## Achievements

```ts
import { achievement, gamerstack, room } from 'gamerstack'

const firstWin = achievement({
  icon: '🏆',
  title: { en: 'First win', ru: 'Первая победа' },
  description: { en: 'Win a match', ru: 'Выиграть матч' },
})

const arena = room({
  // …
  tick({ state, room }) {
    const winner = room.players.find((player) => state.winner === player.id)
    if (winner) room.award(firstWin, winner)
  },
})
export const game = gamerstack({
  rooms: { arena },
  achievements: { firstWin },
})
```

- Awarding twice is fine; the player gets it once. For a guest nothing happens.
- Award from the rules only. The page has no say, so nobody can cheat.
- The name in `achievements` (`firstWin`) is what OpenVapor remembers. Texts and
  icon may change later, the name must not.
- `hidden: true` keeps the description secret until it is earned.
- For something counted over many matches, keep the count in `playerData`.
- In tests: `match.awardsOf(player)`.

Six to ten are enough: one that everybody gets in the first minutes, a few that
come with practice, one or two that friends will envy, one that is funny.

## The page

`client.join('arena')` does the rest: inside OpenVapor the player has the name of
their account and lands in their friend's room. To adapt the page:

```ts
const visit = await client.visit() // null when the page is not in OpenVapor
if (visit) {
  // visit.player: { name, image }, or null for somebody not signed in
  // visit.language: 'ru'; visit.url: the game's page there
}
```

- With `visit.player`, leave out the field for a name.
- A link for friends: `${visit.url}?room=arena:${match.id}`.
- With a menu before the game, skip it when `visit.room` is set: the player has
  pressed "Join" at a friend already.
- In a frame there is no room for a header and an article: show only the game.
- `match.on('award', ({ title }) => …)` if the game wants to celebrate too;
  OpenVapor shows a note of its own.

## The key

The person adds the game on https://openvapor.app/add. Its admin connects the
server and gives them a key. It goes into the environment of the game's server
as `OPENVAPOR_KEY`, and never into the code or the page. Without the key everybody
is a guest.
