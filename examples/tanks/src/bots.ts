import type { Bots } from 'gamerstack/bots'

import type { game } from './game'

// Drives in one direction for a while and shoots at whoever is nearest.
const headings = new Map<string, number>()

export default {
  arena({ me, state, random }) {
    let heading = headings.get(me)
    if (heading === undefined || random() < 0.08) {
      heading = random() * Math.PI * 2
      headings.set(me, heading)
    }
    const own = state.tanks[me]
    let aim = heading
    let nearest = Infinity
    for (const [id, tank] of Object.entries(state.tanks)) {
      if (!own || id === me || tank.respawn > 0) continue
      const distance = Math.hypot(tank.x - own.x, tank.y - own.y)
      if (distance >= nearest) continue
      nearest = distance
      aim = Math.atan2(tank.y - own.y, tank.x - own.x)
    }
    return {
      dx: Math.cos(heading),
      dy: Math.sin(heading),
      aim,
      fire: nearest < 700,
    }
  },
} satisfies Bots<typeof game>
