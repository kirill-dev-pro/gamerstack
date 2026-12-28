// The page needs only the shape of what the server runs; the server itself is
// examples/tanks/src/demo.ts.
import { gamerstack } from 'gamerstack'

import { floe } from './game.ts'

export const demo = gamerstack({ rooms: { floe } })
