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
  /** Boards that start over, kept beside the one of all time. */
  readonly periods: readonly Period[]
}

/** A day, or a week from Monday; both begin at midnight UTC. */
export type Period = 'day' | 'week'

/** Declares a leaderboard. Register it in `gamerstack({ leaderboards })`. */
export function leaderboard(options: Partial<Leaderboard> = {}): Leaderboard {
  return Object.freeze({
    keep: options.keep ?? 'best',
    order: options.order ?? 'desc',
    periods: Object.freeze([...(options.periods ?? [])]),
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

/** One text, or one for each language: `{ en: 'First bite', ru: '…' }`. */
export type Text = string | Readonly<Record<string, string>>

export type Achievement = {
  readonly title: Text
  readonly description: Text
  /** One emoji. */
  readonly icon: string | null
  /** Shown without its description until it is earned. */
  readonly hidden: boolean
  /** The room it belongs to, on a server that holds several games. */
  readonly room: string | null
}

/**
 * Declares an achievement. Register it in `gamerstack({ achievements })`, and
 * hand it out with `room.award()`. OpenVapor keeps them for its players.
 */
export function achievement(options: {
  title: Text
  description: Text
  icon?: string
  hidden?: boolean
  room?: string
}): Achievement {
  for (const text of [options.title, options.description])
    if (!text || (typeof text === 'object' && !Object.keys(text).length))
      throw new Error(
        '[gamerstack] an achievement needs a title and a description',
      )
  return Object.freeze({
    title: options.title,
    description: options.description,
    icon: options.icon ?? null,
    hidden: options.hidden ?? false,
    room: options.room ?? null,
  })
}

/** What OpenVapor shows of the game, for `gamerstack publish`. */
export type About = {
  readonly title: Text
  /** One line below the title. */
  readonly tagline: Text
  /** What one does in it; two to five sentences. */
  readonly description: Text
  /** One to three, such as `['RPG', 'Multiplayer']`. */
  readonly genres: readonly Text[]
  /** Who made it. */
  readonly developer: string
  /** Pictures in `public/`, 16:9; the first is the cover: `/cover.png`. */
  readonly pictures: readonly string[]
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
  /** Puts a player out of the room for good. `onLeave` runs after the handler. */
  kick(player: Player): void
  /** Counts a result on a leaderboard. Never waits for the database. */
  score(board: Leaderboard, player: Player, value: number): void
  /**
   * Gives a player an achievement. Again and again is fine: they get it once.
   * For a guest nothing happens. Never waits for anything.
   */
  award(achievement: Achievement, player: Player): void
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
  V extends object = S,
> = {
  /** Places in one room. */
  maxPlayers: number
  /** Places for people who only watch. Default 0. */
  maxSpectators?: number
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
  /**
   * Keeps the room when nobody is in it: `state` and `hidden` are saved, the
   * room stops costing anything, and the next player finds it as it was. Both
   * must be plain data. Without it an empty room is gone after 30 seconds.
   */
  sleep?: boolean
  /**
   * The room goes on after `away` ms with nobody in it: work out here what
   * would have happened meanwhile. Nobody has joined yet.
   */
  onWake?(context: Context<S, H> & { away: number }): void
  /** One step of the game. `dt` is always 1 / tickRate seconds. */
  tick?(context: Context<S, H> & { dt: number }): void
  /**
   * What one player sees, when players see different things: their own cards,
   * or what is `nearby`. Compared and written for each player, so prefer
   * `hidden` for what nobody may see. A spectator is a `player` too, one that
   * never joined.
   */
  view?(context: Context<S, H> & { player: Player }): V
}

export function room<
  S extends object,
  I extends StandardSchemaV1,
  H = undefined,
  V extends object = S,
>(definition: RoomDefinition<S, I, H, V>): RoomDefinition<S, I, H, V> {
  const { maxPlayers, maxSpectators, tickRate, sendRate, tick } = definition
  if (!Number.isInteger(maxPlayers) || maxPlayers < 1)
    throw new Error('[gamerstack] maxPlayers must be a whole number from 1')
  if (
    maxSpectators !== undefined &&
    !(Number.isInteger(maxSpectators) && maxSpectators >= 0)
  )
    throw new Error('[gamerstack] maxSpectators must be a whole number from 0')
  if (definition.onWake && !definition.sleep)
    throw new Error('[gamerstack] onWake() needs `sleep: true`')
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
export type AnyRoom = RoomDefinition<any, any, any, any>

export type Game<
  R extends Record<string, AnyRoom> = Record<string, AnyRoom>,
  L extends Record<string, Leaderboard> = Record<string, Leaderboard>,
> = {
  readonly rooms: R
  readonly leaderboards: L
  // oxlint-disable-next-line typescript/no-explicit-any
  readonly data: Record<string, PlayerData<any>>
  readonly achievements: Readonly<Record<string, Achievement>>
  readonly about: About | null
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
  achievements?: Record<string, Achievement>
  /** For the library of OpenVapor; see `gamerstack publish`. */
  about?: About
  /** Pages on other addresses that may play: `['https://my.site']`. */
  origins?: string[]
}): Game<R, L> {
  const { rooms, leaderboards = {} as L, data = {}, origins = [] } = options
  const { achievements = {}, about = null } = options
  if (Object.keys(rooms).length === 0)
    throw new Error('[gamerstack] a game needs at least one room')
  for (const name of [rooms, leaderboards, data, achievements].flatMap(
    Object.keys,
  ))
    if (!NAME.test(name))
      throw new Error(
        `[gamerstack] "${name}" is not a valid name: use letters, digits, - and _`,
      )
  for (const [name, { room }] of Object.entries(achievements))
    if (room !== null && !Object.hasOwn(rooms, room))
      throw new Error(
        `[gamerstack] the achievement "${name}" is of a room "${room}" that does not exist`,
      )
  for (const origin of origins)
    if (!URL.canParse(origin) || new URL(origin).origin !== origin)
      throw new Error(
        `[gamerstack] "${origin}" is not an origin: write https://my.site, without a path`,
      )
  if (about) {
    if (about.genres.length < 1 || about.genres.length > 3)
      throw new Error('[gamerstack] `about` needs one to three genres')
    for (const picture of about.pictures)
      if (!picture.startsWith('/'))
        throw new Error(
          `[gamerstack] "${picture}" in \`about\` is not a path like /cover.png`,
        )
  }
  return { rooms, leaderboards, data, achievements, about, origins }
}

export type RoomState<D> =
  D extends RoomDefinition<infer S, infer _I, infer _H, infer _V> ? S : never
/** What a page gets of the room: what `view` returns, or the whole state. */
export type RoomView<D> =
  D extends RoomDefinition<infer _S, infer _I, infer _H, infer V> ? V : never
export type RoomInput<D> =
  D extends RoomDefinition<infer _S, infer I, infer _H, infer _V>
    ? StandardSchemaV1.InferInput<I>
    : never
