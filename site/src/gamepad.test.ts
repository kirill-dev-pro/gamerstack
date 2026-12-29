import { expect, test } from 'bun:test'

import { thumbOn } from './thumb.ts'

test('the cross knows eight directions and rests in the middle', () => {
  const near = (x: number, y: number) => {
    const to = thumbOn(x, y, 120)!
    return [Math.round(to.x * 100) / 100, Math.round(to.y * 100) / 100 + 0]
  }
  expect(thumbOn(4, -5, 120)).toBeNull()
  expect(near(50, 6)).toEqual([1, 0])
  expect(near(-6, -50)).toEqual([0, -1])
  expect(near(-40, 38)).toEqual([-0.71, 0.71])
})
