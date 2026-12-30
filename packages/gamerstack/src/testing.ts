// A room without a network, a clock or a database: the test advances it.
import type { StandardSchemaV1 } from '@standard-schema/spec'

import type {
  Achievement,
  Leaderboard,
  Player,
  PlayerData,
  RoomDefinition,
} from './game.ts'
import type { EndReason, ServerFrame } from './protocol.ts'

import { mergeScore } from './records.ts'
import { RoomInstance, type SavedRoom } from './room-instance.ts'

export type TestRoom<
  S extends object,
  I extends StandardSchemaV1,
  H,
  V extends object = S,
> = {
  readonly state: S
  readonly hidden: H
  readonly players: readonly Player[]
  /** Set once the match is over. */
  readonly ended: EndReason | null
  /** Everything sent with `room.send()`; `to` is a player id or `all`. */
  readonly events: { to: string; event: string; data: unknown }[]
  join(name?: string): Player
  leave(player: Player): void
  /** Throws when the input does not match the room's schema. */
  input(player: Player, input: StandardSchemaV1.InferInput<I>): void
  /** Runs `ticks` ticks. */
  advance(ticks?: number): void
  /** Runs as many ticks as fit into `seconds` of game time. */
  advanceSeconds(seconds: number): void
  /**
   * Everybody leaves, the room is saved, and it goes on `awayMs` later. For a
   * room with `sleep`. `state` and `hidden` are other objects after it.
   */
  sleep(awayMs?: number): void
  /** What the player sees: the whole state, or `view()`. */
  viewOf(player: Player): V
  scoreOf(board: Leaderboard, player: Player): number | undefined
  dataOf<T>(data: PlayerData<T>, player: Player): T
  /** What the player was given with `room.award()`, in this order. */
  awardsOf(player: Player): Achievement[]
}

/** Errors in handlers are thrown here, not reported and survived. */
export function testRoom<
  S extends object,
  I extends StandardSchemaV1,
  H = undefined,
  V extends object = S,
>(
  definition: RoomDefinition<S, I, H, V>,
  options: { seed?: number } = {},
): TestRoom<S, I, H, V> {
  const events: TestRoom<S, I, H, V>['events'] = []
  const scores = new Map<Leaderboard, Map<string, number>>()
  const saved = new Map<PlayerData, Map<string, string>>()
  const awards = new Map<string, Set<Achievement>>()
  const states = new Map<string, object>()
  let ended: EndReason | null = null
  let failure: { error: unknown } | null = null
  let joined = 0
  let elapsed = 0

  const open = (saved?: SavedRoom): RoomInstance =>
    new RoomInstance({
      id: 'r_test',
      type: 'test',
      definition,
      seed: options.seed ?? 1,
      elapsed: () => elapsed,
      ...(saved ? { saved } : {}),
      sink: {
        kick: (id) => instance.leave(id),
        send(playerId, json) {
          const frame = JSON.parse(json) as ServerFrame
          for (const message of Array.isArray(frame) ? frame : [frame])
            if (message.t === 'f') states.set(playerId, message.s)
          return true
        },
        award(playerId, achievement) {
          const own = awards.get(playerId) ?? new Set()
          awards.set(playerId, own.add(achievement))
        },
        event: (to, event, data) => void events.push({ to, event, data }),
        ended: (reason) => void (ended = reason),
        error: (error) => void (failure ??= { error }),
      },
    })
  let instance = open()
  const checked = <T>(run: () => T): T => {
    const result = run()
    if (failure) {
      const { error } = failure
      failure = null
      throw error
    }
    return result
  }
  const dataOf = <T>(data: PlayerData<T>, id: string): T => {
    const json = saved.get(data as PlayerData)?.get(id)
    return json === undefined ? data.initial() : (JSON.parse(json) as T)
  }
  const advance = (ticks = 1) => {
    if (!definition.tickRate)
      throw new Error('[gamerstack] a turn-based room has no ticks')
    for (let i = 0; i < ticks && !instance.ended; i++)
      checked(() => instance.step())
  }
  return {
    get state() {
      return instance.state as S
    },
    get hidden() {
      return instance.hidden as H
    },
    get players() {
      return instance.players
    },
    get ended() {
      return ended
    },
    events,
    join(name) {
      const n = ++joined
      const id = `p_${String(n).padStart(13, '0')}`
      return checked(() =>
        instance.join(
          { id, name: name ?? `Player ${n}` },
          {
            load: (data) => dataOf(data, id),
            save(data, value) {
              const values = saved.get(data as PlayerData) ?? new Map()
              saved.set(
                data as PlayerData,
                values.set(id, JSON.stringify(value)),
              )
            },
            score(board, value) {
              const values = scores.get(board) ?? new Map<string, number>()
              values.set(id, mergeScore(board, values.get(id), value))
              scores.set(board, values)
            },
          },
        ),
      )
    },
    leave: (player) => checked(() => instance.leave(player.id)),
    input(player, input) {
      const accepted = checked(() => instance.input(player.id, input))
      if (!accepted)
        throw new Error(
          `[gamerstack] input refused: ${JSON.stringify(input)} does not match the schema, or ${player.name} is not in the room`,
        )
    },
    advance,
    advanceSeconds(seconds) {
      if (definition.tickRate)
        advance(Math.round(seconds * definition.tickRate))
      else elapsed += seconds * 1_000
    },
    sleep(awayMs = 0) {
      if (!definition.sleep)
        throw new Error('[gamerstack] this room does not have `sleep: true`')
      for (const player of instance.players)
        checked(() => instance.leave(player.id))
      if (ended) throw new Error('[gamerstack] the room is over')
      // Through text, as in the database.
      const saved = JSON.parse(JSON.stringify(instance.snapshot())) as SavedRoom
      elapsed = 0
      instance = open(saved)
      checked(() => instance.wake(awayMs))
    },
    viewOf(player) {
      instance.setConnected(player.id, true)
      checked(() => undefined)
      return (states.get(player.id) ?? {}) as V
    },
    scoreOf: (board, player) => scores.get(board)?.get(player.id),
    dataOf: (data, player) => dataOf(data, player.id),
    awardsOf: (player) => [...(awards.get(player.id) ?? [])],
  }
}
