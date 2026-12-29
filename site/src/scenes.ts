import type { State } from './arena.ts'
import type { Ctx, View } from './draw.ts'
import type { Move } from './live.ts'
import type { Stage } from './stage.ts'

import { Arena, RUNNER, Screen, YOU } from './arena.ts'
import { drawCursors, ownCursor } from './cursors.ts'
import {
  COLOR,
  Effects,
  igloo,
  leader,
  match,
  onFloe,
  SCARVES,
  waves,
} from './draw.ts'
import { BODY, FLOE } from './game.ts'
import { Gamepad } from './gamepad.ts'
import { Live } from './live.ts'
import { stage } from './stage.ts'

export const arena = new Arena()
export const live = new Live()
live.cursor = ownCursor
const seconds = (now: number) => now / 1000

// ---------- the match behind the headline ----------

/** `wake` starts a paused page: who presses the controller wants to play. */
export function hero(wake: () => void) {
  const screen = new Screen(YOU, { delay: 0, jitter: 0 }, 60)
  const effects = new Effects()
  const canvas = document.querySelector<HTMLCanvasElement>('#hero-game')!
  const place = document.querySelector<HTMLElement>('#floe')!
  const words = [...document.querySelectorAll('.hero__text, .hero__hint')]
  let view: View = { x: 0, y: 0, scale: 1 }
  let seen = false
  const openedAt = performance.now()
  const nobody: State = { penguins: {}, people: {} }

  /** Without anything new from the person the computer takes over again. */
  const HANDS_MS = 4_000
  let touchedAt = -Infinity
  let target: { x: number; y: number } | null = null
  let dash = false
  const keys = new Set<string>()
  const DIRECTIONS: Record<string, [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    KeyW: [0, -1],
    KeyS: [0, 1],
    KeyA: [-1, 0],
    KeyD: [1, 0],
  }
  const pad = new Gamepad((what) => {
    touchedAt = performance.now()
    target = null
    if (what === 'charge') dash = true
    wake()
  })
  const plug = document.querySelector<HTMLElement>('#gamepad')!
  let doing: Move | null = null
  const control = (): Move | null => (doing = decide())
  const decide = (): Move | null => {
    if (keys.size > 0 || pad.thumb || pad.held) touchedAt = performance.now()
    if (performance.now() - touchedAt > HANDS_MS) return null
    const { match } = live
    const me = match
      ? (match.state as State).penguins[match.me]
      : arena.state.penguins[YOU]
    if (!me) return null
    const shove = dash || pad.held
    dash = false
    let dx = pad.thumb?.x ?? 0
    let dy = pad.thumb?.y ?? 0
    for (const key of keys) {
      dx += DIRECTIONS[key]![0]
      dy += DIRECTIONS[key]![1]
    }
    if (keys.size === 0 && !pad.thumb && target) {
      dx = target.x - me.x - me.vx * 0.25
      dy = target.y - me.y - me.vy * 0.25
      const near = Math.hypot(dx, dy)
      if (near < BODY * 0.6 && !shove) dx = dy = 0
      else {
        const force = Math.min(1, near / 70) / (near || 1)
        dx *= force
        dy *= force
      }
    }
    const length = Math.max(1, Math.hypot(dx, dy))
    return { dx: dx / length, dy: dy / length, dash: shove }
  }

  const aim = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect()
    const point = onFloe(
      view,
      event.clientX - box.left,
      event.clientY - box.top,
    )
    const far = Math.hypot(point.x, point.y)
    // The rest of the sea belongs to the page, not to the game.
    if (far > FLOE * 1.35) return false
    const keep = Math.min(1, (FLOE * 0.9) / (far || 1))
    target = { x: point.x * keep, y: point.y * keep }
    touchedAt = performance.now()
    return true
  }
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse') aim(event)
  })
  // On a phone a tap goes there, and scrolling stays scrolling.
  canvas.addEventListener('click', (event) => {
    if (aim(event as PointerEvent)) dash = true
  })
  window.addEventListener('keydown', (event) => {
    if (!seen || !arena.running) return
    const element = event.target as HTMLElement
    if (
      element.closest('input, textarea, button, a, [contenteditable]') &&
      !element.closest('#gamepad')
    )
      return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    // Arrows scroll the page until the game has been touched.
    const arrows = event.code.startsWith('Arrow') || event.code === 'Space'
    if (arrows && touchedAt < 0) return
    if (event.code === 'Space') dash = true
    else if (event.code in DIRECTIONS) keys.add(event.code)
    else return
    if (arrows && scrollY < innerHeight / 2) event.preventDefault()
    touchedAt = performance.now()
  })
  live.move = control
  // One pair of hands: here only while there is no match with others.
  arena.control = () => (live.match ? null : control())
  window.addEventListener('keyup', (event) => keys.delete(event.code))
  window.addEventListener('blur', () => keys.clear())
  showKeys()

  stage(
    '#hero-game',
    ({ ctx, width, height }, now) => {
      const box = place.getBoundingClientRect()
      const own = canvas.getBoundingClientRect()
      const scale = Math.min(
        box.width / (FLOE * 2.4),
        box.height / (FLOE * 1.75),
      )
      view = {
        x: box.left - own.left + box.width / 2,
        y: box.top - own.top + box.height * 0.55,
        scale,
      }
      const t = seconds(now)
      const mine = screen.frame(now)
      const shared = live.frame()
      // The ice is empty for a moment rather than full of others who vanish.
      const alone = live.settled || now - openedAt > 2_000
      const { state, events, me } = shared ?? {
        state: alone ? mine.smooth : nobody,
        events: alone ? mine.events : [],
        me: YOU,
      }
      effects.add(events, t)
      const calm = words.map((element) => {
        const said = element.getBoundingClientRect()
        return {
          left: said.left - own.left,
          right: said.right - own.left,
          top: said.top - own.top - 10,
          bottom: said.bottom - own.top + 10,
        }
      })
      waves(ctx, width, height, t, calm)
      cable(ctx, view, own, plug.getBoundingClientRect())
      match(ctx, view, state, t, { me, marker: true, effects })
      pad.show(state.penguins[me], leader(state) === me, doing)
    },
    (visible) => {
      seen = visible
      if (visible) arena.show(screen)
      else arena.hide(screen)
    },
  )
}

/** The keys in the hint go down together with the real ones. */
function showKeys() {
  const caps = [...document.querySelectorAll<HTMLElement>('[data-keys]')]
  const press = (code: string, down: boolean) => {
    for (const cap of caps)
      if (cap.dataset.keys!.split(' ').includes(code))
        cap.classList.toggle('down', down)
  }
  window.addEventListener('keydown', ({ code }) => press(code, true))
  window.addEventListener('keyup', ({ code }) => press(code, false))
  window.addEventListener('blur', () => {
    for (const cap of caps) cap.classList.remove('down')
  })
}

/** The controller is plugged into the ice. */
function cable(ctx: Ctx, view: View, own: DOMRect, plug: DOMRect) {
  // Only a touch screen has one.
  if (plug.width === 0) return
  const x = plug.left - own.left + plug.width * 0.5
  const y = plug.top - own.top + 6
  ctx.strokeStyle = COLOR.ink
  ctx.lineWidth = 9
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.bezierCurveTo(x, y - 60, x + 90, y - 20, view.x + 60, view.y)
  ctx.stroke()
}

/** Runs with every frame, wherever on the page the reader is. */
export function cursors() {
  const { match } = live
  drawCursors(match ? (match.sample() as State) : null, match?.me ?? '')
}

// ---------- one server, three screens ----------

type Device = {
  player: string
  screen: Screen
  effects: Effects
  frozen: State | null
  button: HTMLButtonElement
  down: Dot[]
  up: Dot[]
}
type Dot = { from: number; to: number }
type Box = { x: number; y: number; w: number; h: number }

export function devices() {
  let pulse = 0
  arena.onTick = () => (pulse = performance.now())

  const all: Device[] = [
    { player: YOU, delay: 260 },
    { player: 'phone', delay: 520 },
    { player: 'tablet', delay: 380 },
  ].map(({ player, delay }) => {
    const screen = new Screen(player, { delay, jitter: 60 })
    const device: Device = {
      player,
      screen,
      effects: new Effects(),
      frozen: null,
      button: document.querySelector<HTMLButtonElement>(`#plug-${player}`)!,
      down: [],
      up: [],
    }
    screen.onSent = (to) => device.down.push({ from: performance.now(), to })
    device.button.addEventListener('click', () =>
      plug(device, arena.unplugged(player)),
    )
    return device
  })
  arena.onMove = (player) => {
    const from = performance.now()
    const device = all.find((d) => d.player === player)
    if (device?.screen.active)
      device.up.push({ from, to: from + device.screen.wire.delay })
  }

  function plug(device: Device, connected: boolean) {
    device.frozen = connected ? null : device.screen.state
    device.down = []
    device.up = []
    arena.plug(device.player, connected)
    device.button.setAttribute('aria-pressed', String(!connected))
  }

  stage(
    '#devices-game',
    ({ ctx, width, height }, now) => {
      const layout = arrange(width, height)
      const beat = Math.max(0, 1 - (now - pulse) / 130)
      for (const [i, device] of all.entries())
        wire(ctx, layout.server, layout.screens[i]!, device, now)
      igloo(ctx, layout.server.x, layout.server.y, layout.server.size, beat)
      for (const [i, device] of all.entries()) {
        const box = layout.screens[i]!
        paintDevice(ctx, box, device, now)
        Object.assign(device.button.style, {
          left: `${box.x}px`,
          top: `${box.y}px`,
          width: `${box.w}px`,
          height: `${box.h}px`,
        })
      }
    },
    (visible) => {
      for (const device of all) {
        if (visible) {
          arena.show(device.screen)
          // Their moves take as long as the dots show.
          arena.uplink.set(device.player, device.screen.wire.delay)
        } else {
          plug(device, true)
          arena.hide(device.screen)
          arena.uplink.delete(device.player)
        }
      }
    },
  )
}

function arrange(width: number, height: number) {
  if (width < 720) {
    const w = width
    return {
      server: { x: w / 2, y: height * 0.42, size: 62 },
      screens: [
        { x: w * 0.06, y: 6, w: w * 0.88, h: height * 0.27 },
        { x: w * 0.04, y: height * 0.56, w: w * 0.36, h: height * 0.43 },
        { x: w * 0.47, y: height * 0.6, w: w * 0.5, h: height * 0.32 },
      ],
    }
  }
  const unit = Math.min(width / 1280, height / 640)
  const left = (width - 1280 * unit) / 2
  const box = (x: number, y: number, w: number, h: number): Box => ({
    x: left + x * unit,
    y: y * unit,
    w: w * unit,
    h: h * unit,
  })
  return {
    server: { x: left + 715 * unit, y: 350 * unit, size: 104 * unit },
    screens: [
      box(30, 130, 480, 320),
      box(1010, 300, 180, 330),
      box(860, 6, 400, 252),
    ],
  }
}

function path(server: { x: number; y: number; size: number }, box: Box) {
  const to = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
  const from = { x: server.x, y: server.y - server.size * 0.25 }
  const sag = {
    x: (from.x + to.x) / 2,
    y: Math.max(from.y, to.y) + server.size * 0.7,
  }
  return (t: number) => {
    const s = 1 - t
    return [
      s * s * from.x + 2 * s * t * sag.x + t * t * to.x,
      s * s * from.y + 2 * s * t * sag.y + t * t * to.y,
    ] as const
  }
}

function wire(
  ctx: Ctx,
  server: { x: number; y: number; size: number },
  box: Box,
  device: Device,
  now: number,
) {
  const at = path(server, box)
  const cut = arena.unplugged(device.player)
  ctx.lineCap = 'round'
  ctx.lineWidth = 5
  ctx.strokeStyle = cut ? '#c4cfe2' : '#b7d2fb'
  ctx.setLineDash(cut ? [2, 14] : [])
  ctx.beginPath()
  for (let i = 0; i <= 24; i++) ctx.lineTo(...at(i / 24))
  ctx.stroke()
  ctx.setLineDash([])
  device.down = device.down.filter((dot) => dot.to > now)
  device.up = device.up.filter((dot) => dot.to > now)
  const dots = (list: Dot[], color: string, back: boolean) => {
    ctx.fillStyle = color
    for (const { from, to } of list) {
      const t = (now - from) / (to - from)
      const [x, y] = at(back ? 1 - t : t)
      ctx.beginPath()
      ctx.arc(x, y, back ? 8 : 6, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  dots(device.down, COLOR.sea, false)
  dots(device.up, SCARVES[arena.state.people[device.player]!.color]!, true)
}

function camera({ x, y, w, h }: Box, state: State, player: string): View {
  const me = state.penguins[player]
  // A narrow screen shows the part around its own penguin.
  if (h > w && me) {
    const scale = h / 760
    return {
      x: x + w / 2 - me.x * 0.85 * scale,
      y: y + h * 0.55 - me.y * 0.5 * scale,
      scale,
    }
  }
  return {
    x: x + w / 2,
    y: y + h * 0.54,
    scale: Math.min(w / 760, h / 520),
  }
}

function paintDevice(ctx: Ctx, box: Box, device: Device, now: number) {
  const { x, y, w, h } = box
  const edge = Math.max(7, Math.min(w, h) * 0.04)
  const laptop = device.player === YOU
  const t = seconds(now)
  if (laptop) {
    ctx.fillStyle = '#9fb3d6'
    ctx.beginPath()
    ctx.roundRect(x - w * 0.07, y + h - 2, w * 1.14, h * 0.055, [0, 0, 14, 14])
    ctx.fill()
  }
  ctx.fillStyle = COLOR.ink
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, laptop ? [18, 18, 0, 0] : 26)
  ctx.fill()

  const { smooth, events } = device.screen.frame(now)
  device.effects.add(events, t)
  const cut = arena.unplugged(device.player)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(
    x + edge,
    y + edge,
    w - edge * 2,
    h - edge * 2,
    laptop ? 8 : 26 - edge,
  )
  ctx.clip()
  ctx.fillStyle = cut ? '#8593ad' : COLOR.sea
  ctx.fillRect(x, y, w, h)
  if (cut) ctx.filter = 'grayscale(1)'
  match(
    ctx,
    camera(box, device.frozen ?? smooth, device.player),
    device.frozen ?? smooth,
    cut ? 0 : t,
    { me: device.player, marker: true, effects: device.effects },
  )
  ctx.filter = 'none'
  if (cut) {
    const size = Math.min(w, h) * 0.13
    ctx.translate(x + w / 2, y + h / 2)
    ctx.fillStyle = COLOR.ink
    ctx.beginPath()
    ctx.arc(0, 0, size * 1.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = size * 0.2
    for (const r of [0.35, 0.72]) {
      ctx.beginPath()
      ctx.arc(0, size * 0.45, size * r * 1.25, -Math.PI * 0.76, -Math.PI * 0.24)
      ctx.stroke()
    }
    ctx.strokeStyle = COLOR.beak
    ctx.beginPath()
    ctx.moveTo(-size * 0.75, -size * 0.75)
    ctx.lineTo(size * 0.75, size * 0.75)
    ctx.stroke()
  }
  ctx.restore()
}

// ---------- the same messages, drawn twice ----------

export function compare() {
  const screen = new Screen(RUNNER, { delay: 120, jitter: 60 })
  const slider = document.querySelector<HTMLInputElement>('#internet')!
  const set = () => {
    const bad = Number(slider.value) / 100
    screen.wire.delay = 20 + bad * 160
    // The package smooths over 100 ms; more than that shows on both sides.
    screen.wire.jitter = bad * 85
  }
  slider.addEventListener('input', set)
  set()

  let frame: ReturnType<Screen['frame']> | null = null
  let drawnAt = -1
  const once = (now: number) => {
    // Both pictures of one moment come from the same messages.
    if (!frame || Math.abs(now - drawnAt) > 4) {
      frame = screen.frame(now)
      drawnAt = now
    }
    return frame
  }

  const LONG = 2.2
  type Trail = { x: number; y: number; at: number }[]
  const side = (id: string, kind: 'raw' | 'smooth') => {
    const trail: Trail = []
    const paint = ({ ctx, width, height }: Stage, now: number) => {
      const state = once(now)[kind]
      const me = state.penguins[RUNNER]
      if (!me) return
      const t = seconds(now)
      const view = {
        x: width / 2,
        y: height * 0.55,
        scale: Math.min(width / 680, height / 460),
      }
      waves(ctx, width, height, t)
      // One mark for every place it was drawn at: a line is smooth motion.
      const marks = () => {
        for (const step of trail) {
          const age = (t - step.at) / LONG
          ctx.fillStyle = `rgb(255 122 26 / ${1 - age * age})`
          ctx.beginPath()
          ctx.ellipse(
            view.x + step.x * view.scale,
            view.y + step.y * view.scale * 0.62,
            4,
            3,
            0,
            0,
            Math.PI * 2,
          )
          ctx.fill()
        }
      }
      const last = trail.at(-1)
      if (me.wet > 0) trail.length = 0
      else if (me.x !== last?.x || me.y !== last.y)
        trail.push({ x: me.x, y: me.y, at: t })
      while (trail[0] && t - trail[0].at > LONG) trail.shift()
      match(ctx, view, state, t, { me: RUNNER, marker: true, marks })
    }
    stage(id, paint, (visible) => {
      trail.length = 0
      if (kind !== 'raw') return
      if (visible) arena.show(screen)
      else arena.hide(screen)
    })
  }
  side('#raw-game', 'raw')
  side('#smooth-game', 'smooth')
}
