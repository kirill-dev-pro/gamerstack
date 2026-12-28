import type { Bots } from 'gamerstack/bots'

import type { game } from './game'

// Players for `bun run bots`, which fills a server to measure it.
export default {
  field({ me, state, random }) {
    const own = state.runners[me]
    const [coin] = Object.values(state.coins)
    if (!own || !coin || random() < 0.1)
      return { dx: random() * 2 - 1, dy: random() * 2 - 1 }
    const distance = Math.hypot(coin.x - own.x, coin.y - own.y) || 1
    return { dx: (coin.x - own.x) / distance, dy: (coin.y - own.y) / distance }
  },
} satisfies Bots<typeof game>
