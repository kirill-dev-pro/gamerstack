import type { Bots } from 'gamerstack/bots'

import type { Dir } from './field'
import type { game } from './game'

import { pilot } from './computer'

const minds = new Map<string, { dir: Dir; for: number }>()

export default {
  arena({ me, state, random }) {
    let mind = minds.get(me)
    if (!mind) minds.set(me, (mind = { dir: 0, for: 0 }))
    return pilot(state, me, mind, random)
  },
} satisfies Bots<typeof game>
