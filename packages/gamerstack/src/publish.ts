// `gamerstack publish`: brings a game that is online into the library of
// OpenVapor. The game says everything about itself at its own address, so
// OpenVapor only has to hear where to look: no account and no key.
import type { PlatformCard } from './platform.ts'

import { PLATFORM_URL } from './platform.ts'

const REQUEST_MS = 20_000

type Answer = {
  state: 'waiting' | 'published' | 'rejected'
  /** Its page there, once it is published. */
  url: string | null
  /** Why it was turned down. */
  reason: string | null
}

const ABOUT = `gamerstack({
    // …
    about: {
      title: 'My game',
      tagline: { en: 'One line about it', ru: 'Одна строка о ней' },
      description: { en: 'What one does in it.', ru: 'Что в ней делают.' },
      genres: [{ en: 'Arcade', ru: 'Аркады' }],
      developer: 'You',
      pictures: ['/cover.png'], // from public/, 16:9, the first is the cover
    },
  })`

/** Throws an `Error` whose message says what to do. */
export async function publish(
  address: string,
  platform = PLATFORM_URL,
  request: typeof fetch = fetch,
): Promise<string> {
  if (!URL.canParse(address) || !/^https?:/.test(address))
    throw new Error('say where the game is: gamerstack publish https://my.game')
  const game = new URL(address)
  const at = new URL('/_gamer/platform', game)
  const card = await request(at, { signal: AbortSignal.timeout(REQUEST_MS) })
    .then(async (response) =>
      response.ok ? ((await response.json()) as PlatformCard) : null,
    )
    .catch(() => null)
  if (card?.gamerstack !== 1)
    throw new Error(
      `${at.href} does not answer. Is the game online, with gamerstack 0.6 or newer?`,
    )
  if (!card.about)
    throw new Error(
      `the game does not say what it is. Add this and put it online again:\n\n  ${ABOUT}`,
    )
  const response = await request(new URL('/api/platform/games', platform), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: game.href }),
    signal: AbortSignal.timeout(REQUEST_MS),
  })
  const body = (await response.json().catch(() => ({}))) as Partial<Answer> & {
    error?: string
  }
  if (!response.ok)
    throw new Error(
      `OpenVapor says: ${body.error ?? `error ${response.status}`}`,
    )
  if (body.state === 'published')
    return `The game is in the library: ${body.url}`
  if (body.state === 'rejected')
    return `The game was turned down: ${body.reason ?? 'no reason given'}`
  return 'OpenVapor has the game and will look at it. Run this again to hear the answer.'
}
