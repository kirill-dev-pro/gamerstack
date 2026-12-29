import type { Bots } from 'gamerstack/bots'

import type { game } from './game'

// Players for `bun run bots`, which fills a server to measure it.
export default {
  snakes({ random }) {
    return { to: random() * 6 - 3 }
  },
  race({ random }) {
    return { dx: random() * 2 - 1, dy: random() * 2 - 1 }
  },
  durak({ me, state }) {
    if (state.phase === 'over') return { type: 'start' as const }
    return state.defender === me
      ? { type: 'take' as const }
      : { type: 'pass' as const }
  },
} satisfies Bots<typeof game>
