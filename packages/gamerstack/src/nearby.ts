type Place = { x: number; y: number }

/**
 * The things around a place, for `view` in a large world: a player gets what
 * is on their screen instead of everything there is.
 *
 *     view: ({ state, player }) => ({
 *       ...state,
 *       ships: nearby(state.ships, state.ships[player.id], 900),
 *     })
 *
 * `reach` is how far to look to each side, or `{ x, y }` for a wide screen;
 * a little more than the screen shows, so nothing appears in plain sight.
 * Without a place, such as for a player who is out, there is nothing.
 */
export function nearby<T extends Place>(
  things: Record<string, T>,
  at: Place | null | undefined,
  reach: number | Place,
): Record<string, T> {
  const found: Record<string, T> = {}
  if (!at) return found
  const { x, y } = typeof reach === 'number' ? { x: reach, y: reach } : reach
  for (const key of Object.keys(things)) {
    const thing = things[key]!
    if (Math.abs(thing.x - at.x) <= x && Math.abs(thing.y - at.y) <= y)
      found[key] = thing
  }
  return found
}
