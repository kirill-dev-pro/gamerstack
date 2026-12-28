// Four small loops about what comes with the package.
import type { Ctx } from './draw.ts'
import type { Stage } from './stage.ts'

import { COLOR, iceFloe, igloo, penguin, SCARVES } from './draw.ts'
import { stage } from './stage.ts'

const clamp = (n: number) => Math.min(1, Math.max(0, n))
/** 0 before `from`, 1 after `to`, soft at both ends. */
const ease = (t: number, from: number, to: number) => {
  const n = clamp((t - from) / (to - from))
  return n * n * (3 - 2 * n)
}

/** A picture 560 wide and 320 high, whatever the size of the canvas. */
function scene(
  selector: string,
  loop: number,
  draw: (c: Ctx, t: number) => void,
) {
  stage(selector, ({ ctx, width, height }: Stage, now) => {
    const scale = Math.min(width / 560, height / 320)
    ctx.save()
    ctx.translate((width - 560 * scale) / 2, (height - 320 * scale) / 2)
    ctx.scale(scale, scale)
    draw(ctx, (now / 1000) % loop)
    ctx.restore()
  })
}

function text(ctx: Ctx, value: string, x: number, y: number, size: number) {
  ctx.font = `800 ${size}px 'Gabarito Variable', sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(value, x, y)
}

function pill(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
) {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2)
  ctx.fill()
}

function invite(ctx: Ctx, t: number) {
  iceFloe(ctx, 280, 178, 176, t, 4)
  const friends = [
    { x: 325, y: 172, at: 1.6, scarf: 1 },
    { x: 235, y: 252, at: 2.2, scarf: 2 },
    { x: 385, y: 232, at: 2.8, scarf: 4 },
  ]
  const gone = ease(t, 6.4, 6.9)
  penguin(ctx, 170, 200, 0.95, {
    look: 0.5,
    scarf: SCARVES[0]!,
    cheer: ease(t, 0.3, 0.7) * (1 - ease(t, 1.2, 1.6)),
  })
  for (const friend of friends) {
    const jump = clamp((t - friend.at) / 0.7)
    if (jump === 0) continue
    const from = friend.x > 280 ? 600 : -40
    penguin(ctx, from + (friend.x - from) * jump, friend.y, 0.95, {
      look: friend.x > 280 && jump < 1 ? Math.PI * 0.9 : 0.4 + friend.x / 300,
      scarf: SCARVES[friend.scarf]!,
      lift: Math.sin(jump * Math.PI) * 120,
      cheer: jump === 1 ? 0.5 + Math.sin(t * 10 + friend.x) * 0.4 : 0.8,
      alpha: 1 - gone,
    })
  }
  const sent = ease(t, 0.5, 1.7)
  if (sent > 0 && sent < 1) {
    ctx.save()
    ctx.globalAlpha = Math.min(1, (1 - sent) * 4, sent * 6)
    ctx.translate(190 + sent * 330, 95 - Math.sin(sent * Math.PI) * 45)
    ctx.rotate(-0.12 + sent * 0.3)
    pill(ctx, 0, 0, 176, 46, COLOR.beak)
    ctx.fillStyle = COLOR.ink
    text(ctx, '?room=FISHY', 0, 1, 25)
    ctx.restore()
  }
}

function podium(ctx: Ctx, t: number) {
  const places = [
    { x: 280, tall: 128, score: 214, scarf: 3 },
    { x: 148, tall: 84, score: 176, scarf: 0 },
    { x: 412, tall: 54, score: 121, scarf: 1 },
  ]
  const grow = ease(t, 0.2, 1.8) * (1 - ease(t, 7.2, 7.8))
  for (const [i, place] of places.entries()) {
    const tall = 34 + (place.tall - 34) * grow
    const top = 300 - tall
    ctx.fillStyle = COLOR.iceSide
    ctx.beginPath()
    ctx.roundRect(place.x - 62, top, 124, tall, [0, 0, 14, 14])
    ctx.fill()
    ctx.fillStyle = COLOR.ice
    ctx.beginPath()
    ctx.ellipse(place.x, top, 62, 17, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = COLOR.ink
    if (tall > 45)
      text(
        ctx,
        String(Math.round(place.score * grow)),
        place.x,
        top + tall / 2 + 8,
        34,
      )
    penguin(ctx, place.x, top + 3, 0.98, {
      look: Math.PI / 2,
      scarf: SCARVES[place.scarf]!,
      crown: i === 0 && grow > 0.95,
      cheer: i === 0 ? grow * (0.8 + Math.sin(t * 11) * 0.2) : 0,
    })
  }
}

function referee(ctx: Ctx, t: number) {
  iceFloe(ctx, 280, 174, 180, t, 9)
  const there = ease(t, 0.8, 2)
  const back = ease(t, 2.25, 3.1)
  igloo(ctx, 362, 190, 78, t > 2 && t < 2.6 ? 1 : 0.1)
  penguin(ctx, 166, 222, 1, {
    look: 0.35,
    scarf: SCARVES[6]!,
    cheer: ease(t, 0.4, 0.8) * (1 - ease(t, 2.6, 3)),
    slide: ease(t, 3, 3.25) * (1 - ease(t, 4.6, 5)) * 0.9,
  })
  if (t < 0.6 || t > 5) return
  const x = 160 + (there - back) * 195
  const y = 92 - Math.sin(there * Math.PI) * 40 + back * 74 * back
  ctx.save()
  ctx.globalAlpha = Math.min(1, (t - 0.6) * 6, (5 - t) * 3)
  ctx.translate(x, y)
  ctx.rotate(back * -0.5)
  pill(ctx, 0, 0, 176, 48, t > 2.25 ? '#e5342b' : '#ffc61a')
  ctx.fillStyle = t > 2.25 ? '#fff' : COLOR.ink
  text(ctx, '+999 999', 0, 1, 27)
  ctx.restore()
}

function clock(ctx: Ctx, t: number) {
  const lanes = [
    { y: 128, scarf: 7, speed: 0.8, name: 'Ordinary timer' },
    { y: 292, scarf: 0, speed: 1, name: 'Gamerstack' },
  ]
  for (const lane of lanes) {
    ctx.fillStyle = COLOR.iceSide
    ctx.beginPath()
    ctx.roundRect(20, lane.y - 12, 520, 34, 17)
    ctx.fill()
    ctx.fillStyle = COLOR.ice
    ctx.beginPath()
    ctx.roundRect(20, lane.y - 18, 520, 30, 15)
    ctx.fill()
    ctx.fillStyle = '#c3dcfb'
    for (let i = 0; i <= 8; i++) {
      ctx.beginPath()
      ctx.ellipse(60 + i * 55, lane.y - 3, 6, 4, 0, 0, Math.PI * 2)
      ctx.fill()
    }
    const beat = Math.min(8, t * 1.6 * lane.speed)
    const step = Math.floor(beat) + ease(beat % 1, 0, 0.4)
    penguin(ctx, 60 + Math.min(8, step) * 55, lane.y - 3, 0.72, {
      look: 0.35,
      scarf: SCARVES[lane.scarf]!,
      walk: beat < 8 ? beat / 2 : null,
      cheer: beat >= 8 ? 0.8 : 0,
    })
    ctx.fillStyle = '#fff'
    ctx.font = "700 23px 'Gabarito Variable', sans-serif"
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    if (beat * 55 > 200) ctx.fillText(lane.name, 30, lane.y - 50)
    else {
      ctx.textAlign = 'right'
      ctx.fillText(lane.name, 530, lane.y - 50)
    }
  }
}

function wait(ctx: Ctx, t: number) {
  iceFloe(ctx, 280, 178, 176, t, 2)
  // Looks one way, then the other, then waves at the reader.
  const turn = ease(t, 1, 1.5) - 2 * ease(t, 2.6, 3.2) + ease(t, 4.2, 4.7)
  const wave = ease(t, 4.7, 5) * (1 - ease(t, 7, 7.4))
  penguin(ctx, 280, 214, 1.35, {
    look: Math.PI / 2 - turn * 1.3,
    scarf: SCARVES[0]!,
    cheer: wave * (0.75 + Math.sin(t * 12) * 0.25),
  })
}

export function vignettes() {
  scene('#draw-invite', 7, invite)
  scene('#draw-scores', 8, podium)
  scene('#draw-server', 5.6, referee)
  scene('#draw-clock', 7.4, clock)
  scene('#draw-wait', 8, wait)
}
