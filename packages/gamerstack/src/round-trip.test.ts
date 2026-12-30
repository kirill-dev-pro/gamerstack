import { expect, test } from 'bun:test'

import { RoundTrip } from './round-trip.ts'

test('a page that was busy does not take it for a slow network', () => {
  const trip = new RoundTrip()
  trip.add(790)
  expect(trip.ms).toBeNull()
  // The first answer waits until the page has built its first picture.
  for (const ms of [640, 118, 131, 122]) trip.add(ms)
  expect(trip.ms).toBe(122)
  for (const ms of [119, 900, 125, 121]) trip.add(ms)
  expect(trip.ms).toBeLessThan(125)
})

test('follows a network that has become slower or quicker', () => {
  const trip = new RoundTrip()
  for (let i = 0; i < 20; i++) trip.add(40 + (i % 3))
  for (let i = 0; i < 8; i++) trip.add(200 + (i % 3))
  expect(trip.ms).toBeGreaterThanOrEqual(200)
  for (let i = 0; i < 3; i++) trip.add(60)
  expect(trip.ms).toBe(60)
})

test('asks often at first, and after that rarely', () => {
  const trip = new RoundTrip()
  const pauses = Array.from({ length: 8 }, () => trip.ask())
  expect(pauses.slice(0, 5).every((ms) => ms < 200)).toBe(true)
  expect(pauses.slice(5).every((ms) => ms > 1_000)).toBe(true)
  for (let i = 0; i < 3; i++) trip.add(50)
  trip.reset()
  expect(trip.ms).toBeNull()
  expect(trip.hurries).toBe(true)
})
