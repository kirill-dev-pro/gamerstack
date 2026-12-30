// Guests. The first visit gets a random player id signed by the server; the
// browser keeps it and shows it on the next one. No sign-up, no cookie: a
// cookie would be lost when the game is embedded in another site.
import { createHmac, timingSafeEqual } from 'node:crypto'

const PLAYER_ID = /^p_[0-9a-v]{13}$/

function sign(secret: string, id: string): string {
  return createHmac('sha256', secret).update(`player:${id}`).digest('base64url')
}

/** 65 random bits. Short, because a state often names every player. */
export function newPlayerId(): string {
  let id = 'p_'
  for (const byte of crypto.getRandomValues(new Uint8Array(13)))
    id += (byte & 31).toString(32)
  return id
}

/** The player of an account: the same one in every browser. */
export function accountPlayerId(secret: string, account: string): string {
  const hash = createHmac('sha256', secret).update(`account:${account}`)
  let id = 'p_'
  for (const byte of hash.digest().subarray(0, 13))
    id += (byte & 31).toString(32)
  return id
}

export function issueToken(secret: string, id: string): string {
  return `${id}.${sign(secret, id)}`
}

/** The player id, or null when the token was not issued with this secret. */
export function readToken(secret: string, token: unknown): string | null {
  if (typeof token !== 'string' || token.length > 200) return null
  const [id = '', signature = ''] = token.split('.')
  if (!PLAYER_ID.test(id)) return null
  const expected = Buffer.from(sign(secret, id))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
    ? id
    : null
}

/** A name other players may see: one line, no control characters, short. */
export function cleanName(name: unknown, id: string): string {
  const cleaned =
    typeof name === 'string'
      ? [...name.replace(/[\p{C}\p{Z}\s]+/gu, ' ').trim()].slice(0, 24).join('')
      : ''
  return cleaned || `Guest ${id.slice(-4)}`
}
