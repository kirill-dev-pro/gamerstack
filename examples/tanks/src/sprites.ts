// Pixel art, drawn with letters. The colours are the sixteen of an old PC.
export const INK = {
  black: '#000000',
  blue: '#0000aa',
  green: '#00aa00',
  cyan: '#00aaaa',
  red: '#aa0000',
  magenta: '#aa00aa',
  brown: '#aa5500',
  light: '#aaaaaa',
  dark: '#555555',
  brightBlue: '#5555ff',
  brightGreen: '#55ff55',
  brightCyan: '#55ffff',
  brightRed: '#ff5555',
  brightMagenta: '#ff55ff',
  yellow: '#ffff55',
  white: '#ffffff',
}

type Paint = Record<string, string>
export type Sprite = HTMLCanvasElement

function sprite(art: string, paint: Paint, turns = 0): Sprite {
  const rows = art.trim().split('\n')
  const canvas = document.createElement('canvas')
  const size = rows.length
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  for (const [y, row] of rows.entries())
    for (const [x, letter] of [...row.trim()].entries()) {
      const color = paint[letter]
      if (!color) continue
      ctx.fillStyle = color
      // Turned pixel by pixel, so the edges stay sharp.
      let [px, py] = [x, y]
      for (let i = 0; i < turns; i++) [px, py] = [size - 1 - py, px]
      ctx.fillRect(px, py, 1, 1)
    }
  return canvas
}

const PERSON = `
.......GG.......
.......GG.......
TTT....GG....TTT
ttt....GG....ttt
TTT.HHHGGHHH.TTT
tttHHHHGGHHHdttt
TTTHHhhGGhHHdTTT
tttHhHHGGHHhdttt
TTTHhHddddHhdTTT
tttHhHdHHdHhdttt
TTTHhHddddHhdTTT
tttHHhHHHHhHdttt
TTTHHHhhhhHHdTTT
ttt.HHHHHHHd.ttt
TTT..dddddd..TTT
ttt..........ttt`

const PLAIN = `
................
.......GG.......
.TTT...GG...TTT.
.ttt...GG...ttt.
.TTTHHHGGHHHTTT.
.tttHddGGddHttt.
.TTTHdHGGHdHTTT.
.tttHdHHHHdHttt.
.TTTHdHhhHdHTTT.
.tttHdHhhHdHttt.
.TTTHdHHHHdHTTT.
.tttHddddddHttt.
.TTTHHHHHHHHTTT.
.ttt.dHHHHd.ttt.
.TTT.dddddd.TTT.
................`

const FAST = `
.......GG.......
.......GG.......
.TT....GG....TT.
.tt....GG....tt.
.TT...HGGH...TT.
.tt..HHGGHH..tt.
.TTHHHhGGhHHHTT.
.ttHHhHGGHhHHtt.
.TT.HhHddHhH.TT.
.tt.HhHddHhH.tt.
.TT.HHhhhhHH.TT.
.tt..HHHHHH..tt.
.TT..dHHHHd..TT.
.tt...dHHd...tt.
.TT....dd....TT.
.tt..........tt.`

const HEAVY = `
......GGGG......
......GddG......
TTTT..GddG..TTTT
tttt..GddG..tttt
TTTTHHGddGHHTTTT
ttttHhGddGhHtttt
TTTTHhhhhhhHTTTT
ttthHHHHHHHHhttt
TTThHddddddHhTTT
ttthHdHHHHdHhttt
TTThHdHhhHdHhTTT
ttthHdHHHHdHhttt
TTTTHddddddHTTTT
ttttHHHHHHHHtttt
TTTTddhhhhddTTTT
tttt.dddddd.tttt`

const TILES = {
  brick: `
rrrrrrrm
rRRRRRRm
rRRRRRRm
mmmmmmmm
rrrmrrrr
RRRmrRRR
RRRmrRRR
mmmmmmmm`,
  steel: `
wwwwwwwl
wwwwwwld
wwllllld
wwllllld
wwllllld
wwllllld
wldddddd
lddddddd`,
  bush: `
.gG.gg..
gGgggGg.
ggg.gggG
.gGg.gg.
gggGg.gg
Gg.gggGg
.ggGg.gg
..g.ggg.`,
}
const WATER = [
  `
bbbbbbbb
bBBbbbbb
BbbBbbBB
bbbbBBbb
bbbbbbbb
bbbbbBBb
BbbBBbbB
bBBbbbbb`,
  `
bbbbbbbb
bbbbBBbb
bBBBbbBB
Bbbbbbbb
bbbbbbbb
bBBbbbbb
BbbBbbBB
bbbbBBbb`,
]

const DISK = `
bbbbbbbbbbbbbbb.
bBblllllllddbBbb
bBbllllll.ldbBbb
bBbllllll.ldbBbb
bBbllllll.ldbBbb
bBblllllllldbBbb
bBbbbbbbbbbbbBbb
bBBBBBBBBBBBBBbb
bBwwwwwwwwwwwBbb
bBwrrrrrrrrrwBbb
bBwwwwwwwwwwwBbb
bBwkkkkkkkwwwBbb
bBwwwwwwwwwwwBbb
bBwkkkkkkkkkwBbb
bBwwwwwwwwwwwBbb
bbbbbbbbbbbbbbbb`
const BROKEN = `
................
.dd.........d...
.ddd...r........
..d...rr...dd...
......r....ddd..
.k........k.d...
.kk..dddd.......
..k.ddkkdd..r...
...ddk..kdd.rr..
..ddk.rr.kdd....
.ddkk.rrr.kddd..
.dkk..r.r..kkdd.
ddk.kk...kk.kkd.
dkkkkkkkkkkkkkdd
ddddddddddddddd.
................`

/** Main colour, light and shade of a tank. */
type Coat = [string, string, string]
export const COATS: Coat[] = [
  [INK.yellow, INK.white, INK.brown],
  [INK.brightGreen, INK.white, INK.green],
  [INK.brightCyan, INK.white, INK.cyan],
  [INK.brightMagenta, INK.white, INK.magenta],
  [INK.brightBlue, INK.white, INK.blue],
  [INK.white, INK.yellow, INK.light],
  [INK.brown, INK.yellow, INK.red],
  [INK.green, INK.brightGreen, INK.brown],
]
const ENEMIES = {
  plain: { art: PLAIN, coat: [INK.light, INK.white, INK.black] as Coat },
  fast: { art: FAST, coat: [INK.brightRed, INK.white, INK.red] as Coat },
  heavy: { art: HEAVY, coat: [INK.cyan, INK.brightCyan, INK.black] as Coat },
}

/** [direction][frame of the tracks] */
type Turning = [Sprite, Sprite][]
function tank(art: string, [H, h, d]: Coat): Turning {
  return [0, 1, 2, 3].map((turns) => {
    // Dark links between the bright ones of the tracks.
    const frame = (T: string, t: string) =>
      sprite(art, { H, h, d, G: h, T, t }, turns)
    const link = d === INK.black ? INK.light : d
    return [frame(link, INK.dark), frame(INK.dark, link)]
  })
}

const small = (color: string) =>
  sprite(
    `
...cc...
c..cc..c
c.cccc.c
cccccccc
cccccccc
c.cccc.c
c.cccc.c
c......c`,
    { c: color },
  )

export function makeSprites() {
  const { black: k, dark: d, light: l, white: w } = INK
  const blue = { b: INK.blue, B: INK.brightBlue }
  return {
    people: COATS.map((coat) => tank(PERSON, coat)),
    enemies: {
      plain: tank(ENEMIES.plain.art, ENEMIES.plain.coat),
      fast: tank(ENEMIES.fast.art, ENEMIES.fast.coat),
      heavy: tank(ENEMIES.heavy.art, ENEMIES.heavy.coat),
    },
    brick: sprite(TILES.brick, { r: INK.brightRed, R: INK.red, m: INK.dark }),
    steel: sprite(TILES.steel, { w, l, d }),
    bush: sprite(TILES.bush, { g: INK.green, G: INK.brightGreen }),
    water: WATER.map((art) => sprite(art, blue)),
    disk: sprite(DISK, { ...blue, l, d, w, k, r: INK.brightRed }),
    broken: sprite(BROKEN, { d, k: INK.red, r: INK.yellow }),
    enemy: small(k),
    person: COATS.map(([color]) => small(color)),
  }
}
