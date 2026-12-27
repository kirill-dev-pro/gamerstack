// State sync. The server keeps the last state it sent, walks it against the
// live one and sends what changed; the client applies that to its copy.
//
// Shared by the server and the browser: no imports, no Bun APIs.

export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json }

type Dict = Record<string, unknown>

/** Changes to one object: keys set, objects changed inside, keys deleted. */
export type Patch = {
  s?: Record<string, unknown>
  m?: Record<string, Patch>
  d?: string[]
}

// Assigning this key changes an object's prototype instead of adding a key.
const UNSAFE = '__proto__'

function isDict(value: unknown): value is Dict {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function describe(value: unknown): string {
  if (typeof value !== 'object' || value === null) return `a ${typeof value}`
  return `a ${value.constructor?.name ?? 'non-plain object'}`
}

/** A copy that shares nothing. Refuses what JSON would silently lose. */
export function cloneState<T>(value: T, path = 'state'): T {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'bigint')
      throw new TypeError(
        `[gamerstack] ${path} is ${describe(value)}; room state must be plain data`,
      )
    return value
  }
  if (Array.isArray(value))
    return value.map((item, i) => cloneState(item, `${path}[${i}]`)) as T
  if (!isDict(value))
    throw new TypeError(
      `[gamerstack] ${path} is ${describe(value)}; room state must be plain data: objects, arrays, strings, numbers, booleans and null`,
    )
  const copy: Dict = {}
  for (const key of Object.keys(value)) {
    const item = (value as Dict)[key]
    if (item === undefined || key === UNSAFE) continue
    copy[key] = cloneState(item, `${path}.${key}`)
  }
  return copy as T
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number')
    return Number.isNaN(a) && Number.isNaN(b)
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, i) => same(item, b[i]))
  if (isDict(a) && isDict(b)) {
    const keys = Object.keys(b).filter((key) => b[key] !== undefined)
    return (
      Object.keys(a).length === keys.length &&
      keys.every((key) => Object.hasOwn(a, key) && same(a[key], b[key]))
    )
  }
  return false
}

/**
 * Brings `sent` up to date with `live` in place and returns what changed, or
 * null. Arrays are replaced whole: things that come and go belong in an object
 * keyed by id.
 */
export function advance(
  sent: object,
  live: object,
  path = 'state',
): Patch | null {
  const before = sent as Dict
  const now = live as Dict
  let patch: Patch | null = null
  for (const key of Object.keys(now)) {
    if (key === UNSAFE) continue
    const value = now[key]
    if (value === undefined) continue
    const known = Object.hasOwn(before, key)
    const old = known ? before[key] : undefined
    if (known && isDict(old) && isDict(value)) {
      const inner = advance(old, value, `${path}.${key}`)
      if (inner) ((patch ??= {}).m ??= {})[key] = inner
    } else if (!known || !same(old, value)) {
      const copy = cloneState(value, `${path}.${key}`)
      before[key] = copy
      ;((patch ??= {}).s ??= {})[key] = copy
    }
  }
  for (const key of Object.keys(before)) {
    if (Object.hasOwn(now, key) && now[key] !== undefined) continue
    delete before[key]
    ;((patch ??= {}).d ??= []).push(key)
  }
  return patch
}

/**
 * The state after `patch`. Never changes `state`: untouched branches are
 * shared, so keeping the last few states for interpolation costs little.
 */
export function applyPatch<T extends object>(state: T, patch: Patch): T {
  const next: Dict = { ...(state as Dict) }
  for (const key of patch.d ?? []) delete next[key]
  for (const [key, value] of Object.entries(patch.s ?? {}))
    if (key !== UNSAFE) next[key] = value
  for (const [key, inner] of Object.entries(patch.m ?? {})) {
    if (key === UNSAFE) continue
    const child = Object.hasOwn(next, key) ? next[key] : undefined
    next[key] = applyPatch(isDict(child) ? child : {}, inner)
  }
  return next as T
}
