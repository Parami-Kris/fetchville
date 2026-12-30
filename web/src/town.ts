/** The pixel town: original art drawn in code on a 480 x 320 map. */
import type { HouseId } from './houses'

export const MAP = { w: 480, h: 320 }
export const INK = '#1c2340'
const GRASS = '#79b867'
const PATH = '#ecd2a0'
export type PlaceId = HouseId | 'tower'
export type Facing = 'up' | 'down' | 'left' | 'right'
export type Ctx = CanvasRenderingContext2D
interface Point {
  x: number
  y: number
}
interface Box extends Point {
  w: number
  h: number
}

export const PLACES: Record<PlaceId, Box & { door: Point }> = {
  market: { x: 40, y: 62, w: 90, h: 70, door: { x: 85, y: 141 } },
  tower: { x: 212, y: 26, w: 56, h: 106, door: { x: 240, y: 141 } },
  career: { x: 350, y: 62, w: 90, h: 70, door: { x: 395, y: 141 } },
  data: { x: 64, y: 194, w: 72, h: 72, door: { x: 100, y: 275 } },
}
const POND = { x: 388, y: 238, rx: 46, ry: 24 }
const FOUNTAIN = { x: 240, y: 204 }
const HOME: Point = { x: 240, y: 178 }

// Places the runner can walk between, and which are joined by a path.
const NODES: Record<string, Point> = {
  market: PLACES.market.door, career: PLACES.career.door, tower: PLACES.tower.door, data: PLACES.data.door,
  west: { x: 85, y: 154 }, mid: { x: 240, y: 154 }, east: { x: 395, y: 154 }, home: HOME,
  bend: { x: 172, y: 154 }, low: { x: 172, y: 286 }, lowWest: { x: 100, y: 286 },
}
const LINKS = [
  ['market', 'west'], ['west', 'bend'], ['bend', 'mid'], ['mid', 'east'], ['east', 'career'],
  ['tower', 'mid'], ['mid', 'home'], ['bend', 'low'], ['low', 'lowWest'], ['lowWest', 'data'],
]
const TREES: Point[] = [
  { x: 24, y: 172 }, { x: 160, y: 96 }, { x: 178, y: 64 }, { x: 306, y: 70 }, { x: 324, y: 104 }, { x: 456, y: 180 },
  { x: 310, y: 262 }, { x: 330, y: 214 }, { x: 452, y: 262 }, { x: 346, y: 292 }, { x: 28, y: 232 }, { x: 424, y: 290 },
  { x: 22, y: 60 }, { x: 460, y: 62 }, { x: 240, y: 286 },
]

// The runner, 12 pixels wide. The outline is added when drawing.
const FRONT = [
  '...hhhhhh...', '..hhhhhhhh..', '.hhhhhhhhhh.', '.hhhsshhhhh.', '.hssssssssh.', '.hskssssksh.', '.hskssssksh.', '..cssssssc..',
  '...ssmmss...', '..jjjjjjjj..', '.jjjJwwJjjj.', '.jjjjjjjjjj.', '.sjJJJJJJjs.', '..jjjjjjjj..', '..tttttttt..',
]
const BACK = [
  '...hhhhhh...', '..hhhhhhhh..', '.hhhhhhhhhh.', '.hhhhhhhhhh.', '.hhhhhhhhhh.', '.hhhhhhhhhh.', '.hhhhhhhhhh.', '..hhhhhhhh..',
  '...hsssshh..', '..jbbbbbbj..', '.jjbBBBBbjj.', '.jjbbbbbbjj.', '.sjbBBBBbjs.', '..jbbbbbbj..', '..tttttttt..',
]
const SIDE = [
  '...hhhhhh...', '..hhhhhhhh..', '.hhhhhhhhhh.', '.hhhhhhsshh.', '.hhhhsssss..', '.hhhssskss..', '.hhhssskss..', '..hhssssc...',
  '...ssssss...', '.bbjjjjjj...', '.bbjjjjjj...', '.bBjjssjj...', '.bBjjssjj...', '.bbjjjjjj...', '...tttttt...',
]
const COLOURS: Record<string, string> = {
  h: '#3b2a2a', s: '#c98d62', k: INK, c: '#e58a6f', m: '#8f4a38', j: '#ffc44d', J: '#e09f2c', w: '#ffffff', t: '#37508a', b: '#d9532c', B: '#a93b1c',
}

export const rect = (c: Ctx, colour: string, x: number, y: number, w: number, h: number) => {
  c.fillStyle = colour
  c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h))
}
export const disc = (c: Ctx, colour: string, x: number, y: number, rx: number, ry = rx) => {
  for (let i = -ry; i <= ry; i++) {
    const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (i * i) / (ry * ry + ry * 0.6))))
    if (half > 0) rect(c, colour, x - half, y + i, half * 2, 1)
  }
}
/** Repeatable "random" number from 0 to 1 for a map position. */
const noise = (x: number, y: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}

function tree(c: Ctx, x: number, y: number) {
  disc(c, 'rgba(28,35,64,.22)', x, y, 13, 4)
  rect(c, INK, x - 4, y - 12, 8, 13)
  rect(c, '#85583a', x - 3, y - 12, 6, 12)
  disc(c, INK, x, y - 21, 14, 13)
  disc(c, '#3c8350', x, y - 21, 13, 12)
  disc(c, '#56a45e', x - 2, y - 24, 10, 8)
  disc(c, '#7cc472', x - 4, y - 27, 5, 3)
  for (const [dx, dy] of [[-7, -17], [5, -14], [7, -24], [-1, -21]]) {
    rect(c, '#2f6b43', x + dx, y + dy, 3, 1)
  }
}

function roof(c: Ctx, x: number, y: number, w: number, h: number, main: string, dark: string, light: string) {
  for (let i = 0; i < h; i++) {
    const inset = Math.max(0, Math.round((h - i) * 0.45) - 4)
    rect(c, INK, x - 5 + inset, y + i, w + 10 - inset * 2, 1)
    rect(c, i % 6 === 5 ? dark : i < 3 ? light : main, x - 4 + inset, y + i, w + 8 - inset * 2, 1)
    if (i % 6 < 5) for (let t = x + ((Math.floor(i / 6) % 2) * 5); t < x + w - inset; t += 10) if (t > x + inset) rect(c, dark, t, y + i, 1, 1)
  }
  rect(c, INK, x - 5, y + h, w + 10, 2)
}

function windowAt(c: Ctx, x: number, y: number, w = 14, h = 14) {
  rect(c, INK, x - 1, y - 1, w + 2, h + 2)
  rect(c, '#9fdcee', x, y, w, h)
  rect(c, '#e2f8fb', x + 1, y + 1, 4, 4)
  rect(c, INK, x + w / 2 - 0.5, y, 1, h)
  rect(c, '#fff4dc', x - 2, y + h + 1, w + 4, 2)
}

function door(c: Ctx, x: number, bottom: number, colour: string) {
  rect(c, INK, x - 8, bottom - 23, 16, 23)
  rect(c, colour, x - 7, bottom - 22, 14, 22)
  rect(c, 'rgba(255,255,255,.22)', x - 5, bottom - 20, 10, 7)
  rect(c, '#ffc44d', x + 3, bottom - 10, 2, 2)
  rect(c, '#c8ab86', x - 10, bottom, 20, 3)
}

function walls(c: Ctx, b: Box, top: number, colour: string, shade: string) {
  rect(c, INK, b.x - 1, b.y + top, b.w + 2, b.h - top + 1)
  rect(c, colour, b.x, b.y + top, b.w, b.h - top)
  rect(c, shade, b.x, b.y + b.h - 6, b.w, 6)
  rect(c, shade, b.x, b.y + top + 2, b.w, 3)
}

function flowers(c: Ctx, x: number, y: number, w: number) {
  rect(c, '#3c8350', x, y, w, 4)
  for (let i = 1; i < w - 1; i += 4) rect(c, ['#ffd15c', '#ff8fa8', '#ffffff'][(i >> 2) % 3], x + i, y - 1, 2, 2)
}

function marketHouse(c: Ctx) {
  const b = PLACES.market
  walls(c, b, 28, '#ffe3a8', '#ecc37e')
  roof(c, b.x, b.y, b.w, 28, '#e0634a', '#b84535', '#f58c6b')
  windowAt(c, b.x + 10, b.y + 47)
  windowAt(c, b.x + b.w - 24, b.y + 47)
  for (const side of [b.x + 4, b.x + b.w - 30])
    for (let i = 0; i < 26; i += 1) rect(c, Math.floor(i / 5) % 2 ? '#ffffff' : '#36a27e', side + i, b.y + 37, 1, i % 5 === 2 ? 8 : 7)
  door(c, b.door.x, b.y + b.h, '#36a27e')
  rect(c, INK, b.door.x - 15, b.y + 5, 30, 20)
  rect(c, '#24324f', b.door.x - 14, b.y + 6, 28, 18)
  const bars: [number, number, string][] = [[8, 5, '#ff7a6b'], [6, 8, '#5fe0a0'], [9, 5, '#ff7a6b'], [4, 9, '#5fe0a0'], [2, 8, '#5fe0a0']]
  bars.forEach(([y, h, colour], i) => {
    rect(c, colour, b.door.x - 11 + i * 5, b.y + 7 + y, 3, h)
    rect(c, colour, b.door.x - 10 + i * 5, b.y + 6 + y, 1, h + 2)
  })
  flowers(c, b.x + 8, b.y + b.h - 2, 22)
  flowers(c, b.x + b.w - 28, b.y + b.h - 2, 22)
}

function careerHouse(c: Ctx) {
  const b = PLACES.career
  walls(c, b, 28, '#f2f6fc', '#c5d2e6')
  roof(c, b.x, b.y, b.w, 28, '#4977c9', '#345a9e', '#76a0ea')
  windowAt(c, b.x + 10, b.y + 43, 16, 17)
  windowAt(c, b.x + b.w - 26, b.y + 43, 16, 17)
  door(c, b.door.x, b.y + b.h, '#d98032')
  rect(c, INK, b.door.x - 6, b.y + 5, 12, 6)
  rect(c, '#4977c9', b.door.x - 4, b.y + 7, 8, 4)
  rect(c, INK, b.door.x - 13, b.y + 9, 26, 16)
  rect(c, '#b06b3b', b.door.x - 12, b.y + 10, 24, 14)
  rect(c, '#8a4f2a', b.door.x - 12, b.y + 16, 24, 2)
  rect(c, '#ffc44d', b.door.x - 2, b.y + 15, 4, 4)
  flowers(c, b.x + 6, b.y + b.h - 2, 24)
  flowers(c, b.x + b.w - 30, b.y + b.h - 2, 24)
}

function dataHouse(c: Ctx) {
  const b = PLACES.data
  const cx = b.x + b.w / 2
  for (let k = 2; k >= 0; k--) {
    const top = b.y + 8 + k * 21
    rect(c, INK, b.x - 1, top, b.w + 2, 22)
    disc(c, INK, cx, top + 21, b.w / 2 + 1, 8)
    rect(c, '#3fa7a3', b.x, top, b.w, 21)
    disc(c, '#3fa7a3', cx, top + 20, b.w / 2, 7)
    rect(c, '#2d827f', b.x + b.w - 12, top + 4, 12, 17)
    rect(c, '#8be0d2', b.x + 5, top + 8, 4, 10)
    disc(c, INK, cx, top, b.w / 2 + 1, 8)
    disc(c, k ? '#2d827f' : '#7fd8cb', cx, top, b.w / 2, 7)
    if (k < 2) for (const i of [0, 1, 2]) rect(c, i ? '#d9fff5' : '#ffc44d', b.x + 15 + i * 6, top + 13, 3, 3)
  }
  disc(c, '#a9eee0', cx - 6, b.y + 7, 18, 3)
  windowAt(c, b.x + b.w - 27, b.y + 36, 12, 9)
  door(c, b.door.x, b.y + b.h + 2, '#d98032')
}

function tower(c: Ctx) {
  const b = PLACES.tower
  walls(c, b, 40, '#f6ecd6', '#d2bf98')
  for (let y = b.y + 50; y < b.y + b.h - 8; y += 9)
    for (let x = b.x + ((y / 9) % 2 > 1 ? 3 : 11); x < b.x + b.w - 8; x += 17) rect(c, '#dfcfab', x, y, 7, 2)
  rect(c, INK, b.x - 7, b.y + 16, b.w + 14, 27)
  rect(c, '#8fdcef', b.x - 6, b.y + 17, b.w + 12, 20)
  rect(c, '#d6f6fb', b.x - 4, b.y + 18, 12, 4)
  for (let x = b.x + 8; x < b.x + b.w; x += 14) rect(c, INK, x, b.y + 17, 2, 20)
  rect(c, '#c47c1c', b.x - 6, b.y + 37, b.w + 12, 5)
  roof(c, b.x - 2, b.y, b.w + 4, 16, '#f0a63a', '#c47c1c', '#ffd07a')
  rect(c, INK, b.door.x - 1, b.y - 14, 2, 14)
  disc(c, INK, b.door.x, b.y + 63, 11)
  disc(c, '#fffaf0', b.door.x, b.y + 63, 10)
  rect(c, INK, b.door.x - 1, b.y + 56, 2, 8)
  rect(c, INK, b.door.x, b.y + 62, 6, 2)
  door(c, b.door.x, b.y + b.h, '#d9532c')
}

function drawGround(c: Ctx, x0: number, y0: number, w: number, h: number) {
  rect(c, GRASS, x0, y0, w, h)
  for (let y = Math.floor(y0 / 8) * 8; y < y0 + h; y += 8)
    for (let x = Math.floor(x0 / 8) * 8; x < x0 + w; x += 8) {
      const n = noise(x, y)
      if (n < 0.16) {
        rect(c, '#66a757', x + 2, y + 3, 1, 3)
        rect(c, '#66a757', x + 4, y + 2, 1, 4)
      } else if (n > 0.965) {
        rect(c, n > 0.985 ? '#ffffff' : '#ffd97a', x + 3, y + 3, 2, 2)
      } else if (n > 0.86) rect(c, '#88c676', x, y, 8, 8)
    }
  const strips: Box[] = [
    { x: 77, y: 132, w: 16, h: 30 }, { x: 77, y: 146, w: 326, h: 16 }, { x: 387, y: 132, w: 16, h: 30 }, { x: 232, y: 132, w: 16, h: 60 },
    { x: 164, y: 146, w: 16, h: 148 }, { x: 92, y: 278, w: 88, h: 16 }, { x: 92, y: 266, w: 16, h: 20 },
  ]
  for (const s of strips) rect(c, '#c9a873', s.x - 1, s.y - 1, s.w + 2, s.h + 3)
  disc(c, '#c9a873', FOUNTAIN.x, FOUNTAIN.y + 1, 47, 35)
  for (const s of strips) rect(c, PATH, s.x, s.y, s.w, s.h)
  disc(c, PATH, FOUNTAIN.x, FOUNTAIN.y, 45, 33)
  for (const s of strips)
    for (let y = s.y + 3; y < s.y + s.h - 2; y += 6)
      for (let x = s.x + 3; x < s.x + s.w - 3; x += 7) if (noise(x, y) > 0.72) rect(c, '#dcbd86', x, y, 3, 2)
  disc(c, '#c9a873', POND.x, POND.y, POND.rx + 3, POND.ry + 3)
  disc(c, '#4fa9d6', POND.x, POND.y, POND.rx, POND.ry)
  disc(c, '#6cc3e6', POND.x - 4, POND.y - 3, POND.rx - 10, POND.ry - 8)
  disc(c, '#4f9d5d', POND.x + 22, POND.y + 9, 6, 3)
  rect(c, '#ff9fc0', POND.x + 21, POND.y + 6, 3, 3)
}

export interface TownHooks {
  onLayout: (view: { scale: number; x: number; y: number }) => void
  onRunner: (screen: Point) => void
  onDoor: (id: PlaceId | null) => void
  onEnter: (id: PlaceId) => void
}

/** One person, standing on (px, py). Colours can be swapped to dress somebody else. */
export function drawPerson(c: Ctx, px: number, py: number, facing: Facing, moving: boolean, t: number, dress: Record<string, string> = {}) {
  const colours = { ...COLOURS, ...dress }
  const x = Math.round(px) - 6
  const beat = moving ? Math.floor(t * 9) % 2 : 0
  const bob = moving ? beat : Math.sin(t * 2.4) > 0.6 ? 1 : 0
  const y = Math.round(py) - 19 + (moving ? -bob : bob)
  const blink = !moving && t % 3.6 > 3.45
  const rows = facing === 'up' ? BACK : facing === 'down' ? FRONT : SIDE
  disc(c, 'rgba(28,35,64,.28)', x + 6, Math.round(py), 7, 2)
  for (const [leg, lifted] of [[3, moving && beat], [7, moving && !beat]] as const) {
    const foot = Math.round(py) - (lifted ? 2 : 0)
    rect(c, INK, x + leg - 1, y + 14, 4, foot - y - 13)
    rect(c, colours.t, x + leg, y + 14, 2, foot - y - 16)
    rect(c, '#ffffff', x + leg, foot - 2, 2, 1)
  }
  for (const outline of [true, false])
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        let key = row[facing === 'left' ? row.length - 1 - i : i]
        if (key === '.') continue
        if (outline) rect(c, INK, x + i - 1, y + j - 1, 3, 3)
        else {
          if (blink && key === 'k') key = 's'
          rect(c, colours[key], x + i, y + j, 1, 1)
        }
      }
    })
}

export class Town {
  private c: Ctx
  private ground = document.createElement('canvas')
  private view = { scale: 1, x: 0, y: 0, w: 0, h: 0 }
  private runner: Point = { ...HOME }
  private route: Point[] = []
  private errands: (PlaceId | 'home')[] = []
  private pause = 0
  private keys = new Set<string>()
  private busy = new Map<HouseId, number>()
  private last = 0
  private frame = 0
  private moving = false
  private facing: Facing = 'down'
  private door: PlaceId | null = null
  private entering: PlaceId | null = null
  /** True while somebody is inside a house: the town stands still. */
  paused = false
  private observer: ResizeObserver
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  night: boolean

  constructor(private canvas: HTMLCanvasElement, private hooks: TownHooks, night: boolean) {
    this.c = canvas.getContext('2d')!
    this.night = night
    this.observer = new ResizeObserver(() => this.layout())
    this.observer.observe(canvas)
    this.layout()
    addEventListener('keydown', this.onKey)
    addEventListener('keyup', this.onKey)
    addEventListener('blur', this.clearKeys)
    canvas.addEventListener('pointerdown', this.onTap)
    this.frame = requestAnimationFrame(this.tick)
  }

  destroy() {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    removeEventListener('keydown', this.onKey)
    removeEventListener('keyup', this.onKey)
    removeEventListener('blur', this.clearKeys)
    this.canvas.removeEventListener('pointerdown', this.onTap)
  }

  /** Walk to a house, after any errands already queued. */
  visit(id: HouseId) {
    if (this.errands.at(-1) === 'home') this.errands.pop()
    if (this.errands.at(-1) !== id) this.errands.push(id)
  }
  /** Walk to a door and go in. */
  enter(id: PlaceId) {
    this.errands = [id]
    this.route = []
    this.pause = 0
    this.entering = id
  }
  goHome() {
    this.errands.push('home')
  }
  setBusy(id: HouseId, on: boolean) {
    this.busy.set(id, Math.max(0, (this.busy.get(id) ?? 0) + (on ? 1 : -1)))
  }

  private layout() {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    const ratio = Math.min(devicePixelRatio || 1, 3)
    this.canvas.width = w * ratio
    this.canvas.height = h * ratio
    const scale = Math.min(w / MAP.w, h / MAP.h)
    this.view = { scale, x: (w - MAP.w * scale) / 2, y: (h - MAP.h * scale) / 2, w, h }
    const x0 = -Math.ceil(this.view.x / scale) - 1
    const y0 = -Math.ceil(this.view.y / scale) - 1
    this.ground.width = MAP.w - x0 * 2
    this.ground.height = MAP.h - y0 * 2
    const g = this.ground.getContext('2d')!
    g.translate(-x0, -y0)
    drawGround(g, x0, y0, this.ground.width, this.ground.height)
    // Woods fill whatever space the screen has beyond the map.
    for (let y = y0; y < MAP.h - y0 + 30; y += 26)
      for (let x = x0; x < MAP.w - x0 + 20; x += 32) {
        const tx = Math.round(x + noise(x, y) * 14)
        const ty = Math.round(y + noise(y, x) * 8)
        if (tx < -6 || tx > MAP.w + 6 || ty < 4 || ty > MAP.h + 30) tree(g, tx, ty)
      }
    tower(g)
    marketHouse(g)
    careerHouse(g)
    dataHouse(g)
    for (const t of [...TREES].sort((a, b) => a.y - b.y)) tree(g, t.x, t.y)
    this.hooks.onLayout(this.view)
  }

  private onKey = (e: KeyboardEvent) => {
    if (this.paused) return
    const target = e.target as HTMLElement
    if (e.key === 'Enter' && e.type === 'keydown' && this.door && !target.closest('input, textarea, button, a, [data-scroll]')) {
      e.preventDefault()
      return this.hooks.onEnter(this.door)
    }
    if (!e.key.startsWith('Arrow')) return
    if (e.type === 'keydown' && target.closest('input, textarea, [data-scroll]')) return
    if (e.type === 'keyup') this.keys.delete(e.key)
    else {
      e.preventDefault()
      this.keys.add(e.key)
    }
  }
  private clearKeys = () => this.keys.clear()

  private onTap = (e: PointerEvent) => {
    const box = this.canvas.getBoundingClientRect()
    const p = { x: (e.clientX - box.left - this.view.x) / this.view.scale, y: (e.clientY - box.top - this.view.y) / this.view.scale }
    for (const [id, b] of Object.entries(PLACES))
      if (p.x > b.x - 6 && p.x < b.x + b.w + 6 && p.y > b.y - 6 && p.y < b.y + b.h + 8) return this.enter(id as PlaceId)
    if (this.errands.length) return
    const near = Object.keys(NODES).reduce((a, k) => (dist(NODES[k], p) < dist(NODES[a], p) ? k : a))
    this.route = this.pathTo(near)
  }

  private pathTo(goal: string): Point[] {
    const start = Object.keys(NODES).reduce((a, k) => (dist(NODES[k], this.runner) < dist(NODES[a], this.runner) ? k : a))
    const from = new Map<string, string | null>([[start, null]])
    const queue = [start]
    while (queue.length) {
      const at = queue.shift()!
      for (const [a, b] of LINKS)
        for (const [here, next] of [[a, b], [b, a]])
          if (here === at && !from.has(next)) {
            from.set(next, at)
            queue.push(next)
          }
    }
    const path: Point[] = []
    for (let at: string | null | undefined = goal; at; at = from.get(at)) path.unshift(NODES[at])
    return path
  }

  private blocked(x: number, y: number) {
    if (x < 8 || x > MAP.w - 8 || y < 16 || y > MAP.h - 4) return true
    if (Object.values(PLACES).some((b) => x > b.x - 6 && x < b.x + b.w + 6 && y > b.y + 10 && y < b.y + b.h + 4)) return true
    if (((x - POND.x) / (POND.rx + 5)) ** 2 + ((y - POND.y) / (POND.ry + 3)) ** 2 < 1) return true
    if (((x - FOUNTAIN.x) / 19) ** 2 + ((y - FOUNTAIN.y - 2) / 11) ** 2 < 1) return true
    return TREES.some((t) => Math.abs(x - t.x) < 8 && y > t.y - 8 && y < t.y + 4)
  }

  private step(dt: number) {
    this.moving = false
    const before = { ...this.runner }
    this.advance(dt)
    const dx = this.runner.x - before.x
    const dy = this.runner.y - before.y
    if (dx || dy) this.facing = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up'
    else if (!this.errands.length && !this.route.length && !this.pause) this.facing = 'down'
  }

  private advance(dt: number) {
    const dx = Number(this.keys.has('ArrowRight')) - Number(this.keys.has('ArrowLeft'))
    const dy = Number(this.keys.has('ArrowDown')) - Number(this.keys.has('ArrowUp'))
    if ((dx || dy) && !this.errands.length) {
      this.route = []
      const d = (85 * dt) / Math.hypot(dx, dy)
      if (!this.blocked(this.runner.x + dx * d, this.runner.y)) this.runner.x += dx * d
      if (!this.blocked(this.runner.x, this.runner.y + dy * d)) this.runner.y += dy * d
      this.moving = true
      return
    }
    if (this.pause > 0) {
      this.pause = Math.max(0, this.pause - dt)
      return
    }
    if (!this.route.length && this.errands.length) {
      this.route = this.pathTo(this.errands[0])
      if (this.calm) this.runner = { ...this.route.at(-1)! }
    }
    let left = (this.errands.length ? 175 : 95) * dt
    while (left > 0 && this.route.length) {
      const goal = this.route[0]
      const d = dist(goal, this.runner)
      if (d <= left) {
        this.runner = { ...goal }
        this.route.shift()
        left -= d
        if (!this.route.length && this.errands.length) {
          const done = this.errands.shift()
          this.pause = done === 'home' ? 0 : 0.45
          if (done === this.entering) {
            this.pause = 0
            this.entering = null
            this.hooks.onEnter(done as PlaceId)
          }
          break
        }
      } else {
        this.runner.x += ((goal.x - this.runner.x) / d) * left
        this.runner.y += ((goal.y - this.runner.y) / d) * left
        left = 0
      }
      this.moving = true
    }
  }

  private tick = (now: number) => {
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000)
    this.last = now
    if (this.paused) {
      this.keys.clear()
      this.frame = requestAnimationFrame(this.tick)
      return
    }
    this.step(dt)
    const at = (Object.keys(PLACES) as PlaceId[]).find((id) => dist(PLACES[id].door, this.runner) < 11) ?? null
    if (at !== this.door) this.hooks.onDoor((this.door = at))
    this.draw(this.calm ? 0 : now / 1000)
    this.hooks.onRunner({ x: this.view.x + this.runner.x * this.view.scale, y: this.view.y + (this.runner.y - 20) * this.view.scale })
    this.frame = requestAnimationFrame(this.tick)
  }

  private draw(t: number) {
    const { c, view } = this
    const k = (this.canvas.width / view.w) * view.scale
    c.setTransform(k, 0, 0, k, (this.canvas.width / view.w) * view.x, (this.canvas.width / view.w) * view.y)
    c.imageSmoothingEnabled = false
    c.drawImage(this.ground, -(this.ground.width - MAP.w) / 2, -(this.ground.height - MAP.h) / 2)

    // Pond ripples
    for (let i = 0; i < 4; i++) {
      const x = POND.x - 26 + i * 14 + Math.sin(t * 1.3 + i * 2) * 3
      rect(c, '#c9f0fb', x, POND.y - 8 + i * 5, 8, 1)
    }
    const behind = this.runner.y < FOUNTAIN.y
    if (behind) this.drawRunner(t)
    this.drawFountain(t)
    if (!behind) this.drawRunner(t)

    // Chimney smoke while a house is working
    for (const id of ['market', 'career', 'data'] as HouseId[]) {
      if (!this.busy.get(id)) continue
      const b = PLACES[id]
      for (let i = 0; i < 4; i++) {
        const p = (t * 0.7 + i / 4) % 1
        c.globalAlpha = 0.85 * (1 - p)
        disc(c, '#ffffff', b.x + b.w - 18 + Math.sin(p * 6 + i) * 3, b.y - 2 - p * 24, 2 + Math.round(p * 4))
      }
      c.globalAlpha = 1
    }
    if (this.night) {
      c.globalCompositeOperation = 'multiply'
      rect(c, '#5468ac', -view.x / view.scale - 2, -view.y / view.scale - 2, view.w / view.scale + 4, view.h / view.scale + 4)
      c.globalCompositeOperation = 'source-over'
    }
    this.drawLights(t)
  }

  private drawFountain(t: number) {
    const { c } = this
    const { x, y } = FOUNTAIN
    disc(c, INK, x, y + 3, 17, 10)
    disc(c, '#c3cddd', x, y + 2, 16, 9)
    disc(c, '#4fa9d6', x, y + 1, 13, 6)
    rect(c, INK, x - 3, y - 12, 6, 14)
    rect(c, '#e8edf5', x - 2, y - 11, 4, 12)
    disc(c, INK, x, y - 12, 7, 3)
    disc(c, '#6cc3e6', x, y - 13, 6, 2)
    for (let i = 0; i < 8; i++) {
      const p = (t * 0.9 + i / 8) % 1
      const side = i % 2 ? 1 : -1
      rect(c, '#dff7fd', x + side * (2 + p * 9), y - 15 - Math.sin(p * Math.PI) * 5 + p * 15, 1.5, 2)
    }
  }

  private drawRunner(t: number) {
    drawPerson(this.c, this.runner.x, this.runner.y, this.facing, this.moving, t)
  }

  private drawLights(t: number) {
    const { c } = this
    const glow = (x: number, y: number, r: number, strength: number) => {
      const g = c.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, `rgba(255,205,105,${strength})`)
      g.addColorStop(1, 'rgba(255,180,80,0)')
      c.fillStyle = g
      c.fillRect(x - r, y - r, r * 2, r * 2)
    }
    const lit: Record<HouseId, Box[]> = {
      market: [{ x: 50, y: 109, w: 14, h: 14 }, { x: 106, y: 109, w: 14, h: 14 }],
      career: [{ x: 360, y: 105, w: 16, h: 17 }, { x: 414, y: 105, w: 16, h: 17 }],
      data: [{ x: 109, y: 230, w: 12, h: 9 }],
    }
    for (const id of Object.keys(lit) as HouseId[]) {
      const working = !!this.busy.get(id)
      if (!this.night && !working) continue
      for (const b of lit[id]) {
        rect(c, working && t % 0.5 < 0.25 ? '#fff0b0' : '#ffd15c', b.x, b.y, b.w, b.h)
        rect(c, INK, b.x + b.w / 2 - 0.5, b.y, 1, b.h)
        glow(b.x + b.w / 2, b.y + b.h / 2, working ? 34 : 24, working ? 0.55 : 0.38)
      }
    }
    if (this.night) {
      glow(240, 54, 50, 0.4)
      for (let x = 206; x < 274; x += 14) rect(c, '#ffd15c', x + 2, 46, 9, 14)
      glow(this.runner.x, this.runner.y - 8, 34, 0.3)
    }
    const working = [...this.busy.values()].some(Boolean)
    const on = working ? t % 0.6 < 0.3 : t % 2 < 1
    disc(c, on ? '#ffe28a' : '#d9532c', 240, 11, 3)
    if (on) glow(240, 11, working ? 26 : 16, 0.6)
  }
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
