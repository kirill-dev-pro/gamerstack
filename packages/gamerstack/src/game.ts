import type { StandardSchemaV1 } from '@standard-schema/spec'

import type { Interpolate } from './interpolation.ts'

/** Someone in a room. The object stays the same for the whole match. */
export type Player = {
  /** Stable for one browser: the same guest returns with the same id. */
  readonly id: string
  readonly name: string
  /** False while the connection is lost and the place is kept. */
  readonly connected: boolean
}

export type Leaderboard = {
  /** `best` keeps the best result, `total` adds up, `latest` replaces. */
  readonly keep: 'best' | 'total' | 'latest'
  /** `desc`: more is better. `asc`: less is better, such as a lap time. */
  readonly order: 'desc' | 'asc'
}

/** Declares a leaderboard. Register it in `gamerstack({ leaderboards })`. */
export function leaderboard(options: Partial<Leaderboard> = {}): Leaderboard {
  return Object.freeze({
    keep: options.keep ?? 'best',
    order: options.order ?? 'desc',
  })
}

export type PlayerData<T = unknown> = {
  readonly schema: StandardSchemaV1<unknown, T>
  readonly initial: () => T
}

/**
 * Declares data kept for each player between matches. Register it in
 * `gamerstack({ data })`. A saved value the schema no longer accepts is
 * replaced by `initial()`, so give new fields a default in the schema.
 */
export function playerData<T>(options: {
  schema: StandardSchemaV1<unknown, T>
  initial: () => T
}): PlayerData<T> {
  return Object.freeze({ schema: options.schema, initial: options.initial })
}

/** What handlers use besides the state. */
export type Room = {
  readonly id: string
  /** The code friends enter to join a private room; null in a public one. */
  readonly code: string | null
  readonly players: readonly Player[]
  /** Ticks since the room opened; 0 in a turn-based room. */
  readonly tick: number
  /** Game time in ms. Use it instead of `Date.now()`. */
  readonly time: number
  /** 0 ≤ n < 1, repeatable in tests. Use it instead of `Math.random()`. */
  random(): number
  /** A one-off message: a sound, an explosion. It is not part of the state. */
  send(to: Player | 'all', event: string, data?: unknown): void
  /** Stops new players from joining. Those inside can still reconnect. */
  lock(): void
  unlock(): void
  /** Ends the match for everyone. */
  end(): void
  /** Counts a result on a leaderboard. Never waits for the database. */
  score(board: Leaderboard, player: Player, value: number): void
  /** The player's saved data, already loaded when they joined. */
  load<T>(data: PlayerData<T>, player: Player): T
  /** Saves the player's data. Never waits for the database. */
  save<T>(data: PlayerData<T>, player: Player, value: T): void
}

type Context<S, H> = { state: S; hidden: H; room: Room }

export type RoomDefinition<
  S extends object = object,
  I extends StandardSchemaV1 = StandardSchemaV1,
  H = undefined,
> = {
  /** Places in one room. */
  maxPlayers: number
  /** Ticks a second. Leave out for a turn-based game. */
  tickRate?: number
  /** State messages a second; at most `tickRate`. Default 20. */
  sendRate?: number
  /** Schema of one player input, such as Valibot or Zod. */
  input: I
  /** The state of a new room, sent to every player: plain data only. */
  state: () => S
  /** What only the server knows: timers, velocities, a deck. Never sent. */
  hidden?: () => H
  /** Numbers the client draws smoothly between two states. */
  interpolate?: Interpolate
  onJoin?(context: Context<S, H> & { player: Player }): void
  onLeave?(context: Context<S, H> & { player: Player }): void
  onInput?(
    context: Context<S, H> & {
      player: Player
      input: StandardSchemaV1.InferOutput<I>
    },
  ): void
  /** One step of the game. `dt` is always 1 / tickRate seconds. */
  tick?(context: Context<S, H> & { dt: number }): void
  /**
   * What one player may see, when players must see different things. Compared
   * and written for each player, so prefer `hidden` for what nobody may see.
   */
  view?(context: Context<S, H> & { player: Player }): object
}

export function room<
  S extends object,
  I extends StandardSchemaV1,
  H = undefined,
>(definition: RoomDefinition<S, I, H>): RoomDefinition<S, I, H> {
  const { maxPlayers, tickRate, sendRate, tick } = definition
  if (!Number.isInteger(maxPlayers) || maxPlayers < 1)
    throw new Error('[gamerstack] maxPlayers must be a whole number from 1')
  if (tickRate !== undefined && !(tickRate >= 1 && tickRate <= 120))
    throw new Error('[gamerstack] tickRate must be between 1 and 120')
  if (sendRate !== undefined && !(sendRate >= 1))
    throw new Error('[gamerstack] sendRate must be at least 1')
  if (tick && tickRate === undefined)
    throw new Error('[gamerstack] a room with tick() needs a tickRate')
  return definition
}

// `any` on purpose: a record of rooms with different states has no other type.
// oxlint-disable-next-line typescript/no-explicit-any
export type AnyRoom = RoomDefinition<any, any, any>

export type Game<
  R extends Record<string, AnyRoom> = Record<string, AnyRoom>,
  L extends Record<string, Leaderboard> = Record<string, Leaderboard>,
> = {
  readonly rooms: R
  readonly leaderboards: L
  // oxlint-disable-next-line typescript/no-explicit-any
  readonly data: Record<string, PlayerData<any>>
  readonly origins: readonly string[]
}

const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/

/** The game: its rooms and what is remembered between matches. */
export function gamerstack<
  R extends Record<string, AnyRoom>,
  L extends Record<string, Leaderboard> = Record<never, Leaderboard>,
>(options: {
  rooms: R
  leaderboards?: L
  // oxlint-disable-next-line typescript/no-explicit-any
  data?: Record<string, PlayerData<any>>
  /** Pages on other addresses that may play: `['https://my.site']`. */
  origins?: string[]
}): Game<R, L> {
  const { rooms, leaderboards = {} as L, data = {}, origins = [] } = options
  if (Object.keys(rooms).length === 0)
    throw new Error('[gamerstack] a game needs at least one room')
  for (const name of [rooms, leaderboards, data].flatMap(Object.keys))
    if (!NAME.test(name))
      throw new Error(
        `[gamerstack] "${name}" is not a valid name: use letters, digits, - and _`,
      )
  for (const origin of origins)
    if (!URL.canParse(origin) || new URL(origin).origin !== origin)
      throw new Error(
        `[gamerstack] "${origin}" is not an origin: write https://my.site, without a path`,
      )
  return { rooms, leaderboards, data, origins }
}

export type RoomState<D> =
  D extends RoomDefinition<infer S, infer _I, infer _H> ? S : never
export type RoomInput<D> =
  D extends RoomDefinition<infer _S, infer I, infer _H>
    ? StandardSchemaV1.InferInput<I>
    : never
