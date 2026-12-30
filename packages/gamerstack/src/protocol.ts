// The wire format, JSON text in both directions.
//
// Shared by the server and the browser: types and constants only.
import type { Text } from './game.ts'
import type { Interpolate } from './interpolation.ts'
import type { Patch } from './patch.ts'

export const PROTOCOL_VERSION = 4

export type Hello = {
  t: 'hello'
  v: number
  /** The guest's signed identity, once the server has issued one. */
  token?: string
  /** From OpenVapor, for somebody signed in there; it comes before `token`. */
  ticket?: string
  name?: string
  room: string
  /** Enter the private room with this code. */
  code?: string
  /** Open a private room. */
  private?: boolean
  /** Enter this public room, one from the list of rooms. */
  id?: string
  /** Only watch: no place in the room, no inputs. */
  watch?: boolean
  /** Return to this room after a lost connection. */
  resume?: string
}

export type ClientMessage =
  | Hello
  /** An input; `n` counts them when the client wants to know they came. */
  | { t: 'i'; d: unknown; n?: number }
  | { t: 'p'; c: number }
  | { t: 'leave' }

/** An achievement as the page hears of it. */
export type AchievementNote = {
  id: string
  title: Text
  description: Text
  icon: string | null
}

export type PlayerInfo = { id: string; name: string; connected: boolean }

export type RefusalCode =
  /** The message is malformed or from another protocol version. */
  | 'bad_request'
  /** No room of this kind, or no private room with this code. */
  | 'no_room'
  /** The room to return to is over. */
  | 'gone'
  | 'full'
  /** This version is being replaced; try again to reach the new one. */
  | 'draining'
  /** The game put this player out of the room. */
  | 'kicked'
  /** The player's saved data could not be read. */
  | 'storage'

export type EndReason =
  /** The game called `room.end()`. */
  | 'ended'
  /** The room kept failing and was closed. */
  | 'error'
  /** The game called `room.kick()` for this player. */
  | 'kicked'
  /** The same player joined this room somewhere else. */
  | 'replaced'
  /** The server stopped. */
  | 'shutdown'
  /** Decided by the client: it could not return in time. */
  | 'lost'
  /** Decided by the client: `match.leave()`. */
  | 'left'

export type ServerMessage =
  | {
      t: 'welcome'
      token: string
      /** Whether the player is the one of the ticket and not a guest. */
      account: boolean
      me: string
      release: string
      room: { id: string; type: string; code: string | null }
      interpolate: Interpolate
      /** Null in a turn-based room. */
      tickRate: number | null
      /** The longest time between two states of a room in motion, ms. */
      stateMs: number | null
    }
  | { t: 'refused'; code: RefusalCode; message: string }
  /** The whole state at game time `g`, ms. */
  | { t: 'f'; g: number; s: object }
  /** What changed since the last state. */
  | { t: 'd'; g: number; p: Patch }
  /** The state at game time `g` has this player's inputs up to `n` in it. */
  | { t: 'a'; g: number; n: number }
  | { t: 'players'; players: PlayerInfo[]; spectators: number }
  | { t: 'e'; n: string; d?: unknown }
  | { t: 'p'; c: number }
  /** Earned for the first time. */
  | { t: 'award'; achievement: AchievementNote }
  /** A new version is live; this match may be played to its end. */
  | { t: 'draining'; ms: number }
  | { t: 'end'; reason: EndReason }

/** Messages of one moment travel together. */
export type ServerFrame = ServerMessage | ServerMessage[]

export const CLOSE = {
  ended: 4000,
  refused: 4001,
  replaced: 4002,
  tooSlow: 4003,
  badMessage: 4004,
  /** The server starts again; the room is saved. */
  restart: 4005,
} as const
