import { expect, test } from 'bun:test'

import { distTag, shouldPublish } from './publish.ts'

test('only a version ahead of npm is published', () => {
  expect(shouldPublish('0.2.0', '0.1.0')).toBe(true)
  expect(shouldPublish('0.10.0', '0.9.9')).toBe(true)
  expect(shouldPublish('1.0.0-beta.2', '1.0.0-beta.1')).toBe(true)
  expect(shouldPublish('0.2.0', '0.2.0')).toBe(false)
  expect(shouldPublish('0.1.0', '0.2.0')).toBe(false)
})

test('a prerelease never becomes latest', () => {
  expect(distTag('1.0.0')).toBe('latest')
  expect(distTag('1.0.0-beta.1')).toBe('beta')
})
