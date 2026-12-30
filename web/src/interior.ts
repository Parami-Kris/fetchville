/** Inside a house: the same pixel art, on a 240 x 220 floor plan with up to four desks. */
import type { HouseId } from './houses'
import { INK, disc, drawPerson, rect, type Ctx, type Facing } from './town'

export const ROOM = { w: 240, h: 220 }
export type Furniture = 'desk' | 'board' | 'mirror' | 'cabinet' | 'trays' | 'podium' | 'screen' | 'movers' | 'safe' | 'shelf' | 'table'
/** Where each desk stands: two at the back, two in front. (x, y) is the middle of its foot. */
export const SPOTS = [
  { x: 48, y: 104 }, { x: 192, y: 104 }, { x: 48, y: 176 }, { x: 192, y: 176 },
]
const MAT = { x: 120, y: 206 }
const START = { x: 120, y: 190 }
const LOOKS: Record<HouseId, { wall: string; stripe: string; skirting: string; floor: string; plank: string; rug: string; clerk: Record<string, string> }> = {
  career: { wall: '#dbe6f7', stripe: '#cbd9ef', skirting: '#345a9e', floor: '#c99a66', plank: '#b98a57', rug: '#4977c9', clerk: { j: '#345a9e', J: '#27457c', h: '#8a4f2a', w: '#fff', s: '#e8b48c' } },
  market: { wall: '#fbeccb', stripe: '#f3dfb2', skirting: '#1f7a5c', floor: '#a9795a', plank: '#98694c', rug: '#36a27e', clerk: { j: '#1f7a5c', J: '#155641', h: '#20242f', s: '#a86f4a' } },
  data: { wall: '#cfe9e6', stripe: '#bfdedb', skirting: '#22716e', floor: '#8d93a8', plank: '#7f859b', rug: '#3fa7a3', clerk: { j: '#6a4c93', J: '#4d3670', h: '#d9a441', s: '#f0c7a3' } },
}

const box = (c: Ctx, colour: string, x: number, y: number, w: number, h: number) => {
  rect(c, INK, x - 1, y - 1, w + 2, h + 2)
  rect(c, colour, x, y, w, h)
}
const paper = (c: Ctx, x: number, y: number, w = 9, h = 11, mark = '#9aa7c2') => {
  box(c, '#fff', x, y, w, h)
  for (let i = 2; i < h - 1; i += 3) rect(c, mark, x + 1, y + i, w - (i % 2 ? 2 : 4), 1)
}
const table = (c: Ctx, x: number, y: number, w: number, h: number, top = '#b06b3b', front = '#8a4f2a') => {
  box(c, front, x - w / 2, y - h, w, h)
  box(c, top, x - w / 2 - 2, y - h - 4, w + 4, 6)
}

/** Each piece stands on (x, y) and is about 60 wide and 50 tall. */
const DRAW: Record<Furniture, (c: Ctx, x: number, y: number, t: number) => void> = {
  desk(c, x, y) {
    table(c, x, y, 52, 18)
    rect(c, '#6f3d1f', x + 8, y - 12, 14, 4)
    paper(c, x - 20, y - 30)
    paper(c, x - 9, y - 32, 10, 12)
    box(c, '#ffc44d', x + 13, y - 38, 12, 6)
    rect(c, INK, x + 18, y - 32, 2, 10)
  },
  board(c, x, y) {
    rect(c, INK, x - 22, y - 12, 3, 12)
    rect(c, INK, x + 19, y - 12, 3, 12)
    box(c, '#8a4f2a', x - 28, y - 48, 56, 38)
    rect(c, '#d9a86c', x - 25, y - 45, 50, 32)
    for (const [dx, dy, pin] of [[-21, -42, '#d9532c'], [-7, -41, '#36a27e'], [8, -43, '#4977c9'], [-15, -27, '#ffc44d'], [2, -26, '#d9532c']] as const) {
      paper(c, x + dx, y + dy, 10, 11)
      rect(c, pin, x + dx + 4, y + dy - 1, 2, 2)
    }
  },
  mirror(c, x, y, t) {
    table(c, x + 16, y, 20, 14)
    rect(c, '#d9532c', x + 9, y - 21, 6, 3)
    rect(c, '#ffc44d', x + 18, y - 22, 5, 4)
    box(c, '#ffc44d', x - 24, y - 50, 28, 50)
    rect(c, '#a7dbe9', x - 21, y - 47, 22, 42)
    const shine = Math.floor(t * 3) % 14
    for (let i = 0; i < 14; i++) rect(c, '#e2f8fb', x - 19 + i, y - 20 - i + (shine < 2 ? 1 : 0), 2, 2)
  },
  cabinet(c, x, y) {
    box(c, '#7b89a8', x - 22, y - 46, 44, 46)
    for (let i = 0; i < 3; i++) {
      box(c, '#96a4c2', x - 19, y - 43 + i * 15, 38, 11)
      rect(c, INK, x - 5, y - 39 + i * 15, 10, 2)
      rect(c, '#fff', x - 15, y - 40 + i * 15, 7, 4)
    }
  },
  trays(c, x, y) {
    table(c, x, y, 54, 16)
    for (const [dx, n] of [[-22, 4], [2, 3]] as const) {
      box(c, '#4977c9', x + dx, y - 25, 20, 4)
      for (let i = 0; i < n; i++) paper(c, x + dx + 3 + (i % 2), y - 36 - i * 2, 12, 11)
    }
  },
  podium(c, x, y) {
    box(c, '#c3cddd', x - 28, y - 14, 18, 14)
    box(c, '#ffc44d', x - 9, y - 24, 18, 24)
    box(c, '#e0975f', x + 10, y - 10, 18, 10)
    rect(c, INK, x - 1, y - 18, 2, 8)
    disc(c, INK, x, y - 36, 8, 7)
    disc(c, '#ffd97a', x, y - 36, 7, 6)
    rect(c, INK, x - 1, y - 29, 2, 5)
  },
  screen(c, x, y, t) {
    table(c, x, y, 54, 16)
    box(c, '#24324f', x - 25, y - 52, 50, 30)
    let last = 0
    for (let i = 0; i < 11; i++) {
      const v = Math.round(11 + Math.sin(i * 1.3 + Math.floor(t)) * 5 - i * 0.5)
      rect(c, '#5fe0a0', x - 22 + i * 4, y - 49 + v, 4, 2)
      if (i) rect(c, '#5fe0a0', x - 22 + i * 4, y - 49 + Math.min(v, last), 1, Math.abs(v - last) + 2)
      last = v
    }
    rect(c, INK, x - 3, y - 21, 6, 3)
  },
  movers(c, x, y) {
    rect(c, INK, x - 22, y - 12, 3, 12)
    rect(c, INK, x + 19, y - 12, 3, 12)
    box(c, '#24324f', x - 28, y - 50, 56, 40)
    for (let i = 0; i < 4; i++) {
      rect(c, '#dfe7f5', x - 24, y - 45 + i * 9, 14 - (i % 2) * 3, 3)
      rect(c, i % 3 ? '#ff7a6b' : '#5fe0a0', x - 5, y - 46 + i * 9, 26 - i * 5, 5)
    }
  },
  safe(c, x, y) {
    box(c, '#56627f', x - 24, y - 44, 48, 42)
    box(c, '#7483a5', x - 19, y - 39, 38, 32)
    disc(c, INK, x, y - 23, 9)
    disc(c, '#ffc44d', x, y - 23, 7)
    rect(c, INK, x - 1, y - 30, 2, 14)
    rect(c, INK, x - 7, y - 24, 14, 2)
    rect(c, INK, x - 20, y - 2, 6, 2)
    rect(c, INK, x + 14, y - 2, 6, 2)
  },
  shelf(c, x, y) {
    box(c, '#8a4f2a', x - 27, y - 52, 54, 52)
    const books = ['#d9532c', '#4977c9', '#ffc44d', '#36a27e', '#eef3fa', '#6a4c93']
    for (let row = 0; row < 3; row++) {
      rect(c, '#5d3319', x - 24, y - 49 + row * 17, 48, 14)
      for (let i = 0, bx = 0; bx < 42; i++) {
        const w = 4 + ((i * 7 + row * 3) % 3)
        const h = 9 + ((i * 5 + row) % 4)
        rect(c, books[(i + row * 2) % 6], x - 23 + bx, y - 35 + row * 17 - h, w, h)
        bx += w + 1
      }
    }
  },
  table(c, x, y) {
    table(c, x, y, 56, 12)
    box(c, '#fff', x - 25, y - 42, 50, 27)
    rect(c, '#3fa7a3', x - 25, y - 42, 50, 6)
    for (let i = 1; i < 4; i++) rect(c, '#b6c4dc', x - 25, y - 36 + i * 6 - 1, 50, 1)
    for (let i = 1; i < 4; i++) rect(c, '#b6c4dc', x - 25 + i * 12, y - 42, 1, 27)
  },
}

export interface RoomHooks {
  onLayout: (view: { scale: number; x: number; y: number }) => void
  /** What the visitor is standing by: a desk number, the door, or nothing. */
  onNear: (at: number | 'door' | null) => void
  onUse: (at: number | 'door') => void
}

export class Interior {
  private c: Ctx
  private view = { scale: 1, x: 0, y: 0, w: 0, h: 0 }
  private me = { ...START }
  private route: { x: number; y: number }[] = []
  private facing: Facing = 'up'
  private moving = false
  private keys = new Set<string>()
  private near: number | 'door' | null = null
  private last = 0
  private frame = 0
  private observer: ResizeObserver
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  desks: Furniture[] = []
  active: number | null = null
  busy = false
  paused = false

  constructor(private canvas: HTMLCanvasElement, private house: HouseId, private hooks: RoomHooks) {
    this.c = canvas.getContext('2d')!
    this.observer = new ResizeObserver(() => this.layout())
    this.observer.observe(canvas)
    addEventListener('keydown', this.onKey)
    addEventListener('keyup', this.onKey)
    canvas.addEventListener('pointerdown', this.onTap)
    this.frame = requestAnimationFrame(this.tick)
  }
  destroy() {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    removeEventListener('keydown', this.onKey)
    removeEventListener('keyup', this.onKey)
    this.canvas.removeEventListener('pointerdown', this.onTap)
  }
  /** Back at the front door, as if just arrived. */
  arrive() {
    this.me = { x: START.x, y: this.calm ? START.y : MAT.y + 6 }
    this.route = [{ ...START }]
  }
  walkTo(desk: number | null) {
    const goal = desk === null ? START : beside(desk)
    this.route = [{ x: 120, y: this.me.y }, { x: 120, y: goal.y }, goal]
    if (this.calm) this.me = { ...goal }
  }

  private layout() {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    const ratio = Math.min(devicePixelRatio || 1, 3)
    this.canvas.width = w * ratio
    this.canvas.height = h * ratio
    const scale = Math.min(w / ROOM.w, h / ROOM.h)
    this.view = { scale, x: (w - ROOM.w * scale) / 2, y: (h - ROOM.h * scale) / 2, w, h }
    this.hooks.onLayout(this.view)
  }
  private onKey = (e: KeyboardEvent) => {
    if (this.paused) return
    if (e.type === 'keyup') return void this.keys.delete(e.key)
    if ((e.target as HTMLElement).closest('input, textarea, select, button, a, [data-scroll]')) return
    if (e.key === 'Enter' && this.near !== null) {
      e.preventDefault()
      this.hooks.onUse(this.near)
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault()
      this.keys.add(e.key)
    }
  }
  private onTap = (e: PointerEvent) => {
    const r = this.canvas.getBoundingClientRect()
    const x = (e.clientX - r.left - this.view.x) / this.view.scale
    const y = (e.clientY - r.top - this.view.y) / this.view.scale
    const desk = SPOTS.findIndex((s, i) => i < this.desks.length && Math.abs(x - s.x) < 34 && y > s.y - 62 && y < s.y + 6)
    if (desk >= 0) this.hooks.onUse(desk)
    else if (Math.abs(x - MAT.x) < 26 && y > MAT.y - 8) this.hooks.onUse('door')
  }
  private blocked(x: number, y: number) {
    if (x < 14 || x > ROOM.w - 14 || y < 102 || y > ROOM.h - 6) return true
    return SPOTS.some((s, i) => i < this.desks.length && Math.abs(x - s.x) < 36 && y > s.y - 14 && y < s.y + 5)
  }
  private step(dt: number) {
    const before = { ...this.me }
    const dx = Number(this.keys.has('ArrowRight')) - Number(this.keys.has('ArrowLeft'))
    const dy = Number(this.keys.has('ArrowDown')) - Number(this.keys.has('ArrowUp'))
    if (dx || dy) {
      this.route = []
      const d = (80 * dt) / Math.hypot(dx, dy)
      if (!this.blocked(this.me.x + dx * d, this.me.y)) this.me.x += dx * d
      if (!this.blocked(this.me.x, this.me.y + dy * d)) this.me.y += dy * d
    } else {
      let left = 170 * dt
      while (left > 0 && this.route.length) {
        const goal = this.route[0]
        const d = Math.hypot(goal.x - this.me.x, goal.y - this.me.y)
        if (d <= left) {
          this.me = { ...goal }
          this.route.shift()
          left -= d
        } else {
          this.me.x += ((goal.x - this.me.x) / d) * left
          this.me.y += ((goal.y - this.me.y) / d) * left
          left = 0
        }
      }
    }
    const mx = this.me.x - before.x
    const my = this.me.y - before.y
    this.moving = !!(mx || my)
    if (this.moving) this.facing = Math.abs(mx) > Math.abs(my) ? (mx > 0 ? 'right' : 'left') : my > 0 ? 'down' : 'up'
    else if (!this.route.length && this.active !== null) this.facing = SPOTS[this.active].x < 120 ? 'left' : 'right'
    const desk = SPOTS.findIndex((s, i) => i < this.desks.length && Math.abs(this.me.x - s.x) < 52 && Math.abs(this.me.y - s.y) < 24)
    const at = desk >= 0 ? desk : this.me.y > MAT.y - 5 && Math.abs(this.me.x - MAT.x) < 18 ? ('door' as const) : null
    if (at !== this.near) this.hooks.onNear((this.near = at))
  }
  private tick = (now: number) => {
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000)
    this.last = now
    if (this.paused) this.keys.clear()
    else if (this.view.w) {
      this.step(dt)
      this.draw(this.calm ? 0 : now / 1000)
    }
    this.frame = requestAnimationFrame(this.tick)
  }
  private draw(t: number) {
    const { c, view } = this
    const look = LOOKS[this.house]
    const k = (this.canvas.width / view.w) * view.scale
    c.setTransform(k, 0, 0, k, (this.canvas.width / view.w) * view.x, (this.canvas.width / view.w) * view.y)
    const x0 = -Math.ceil(view.x / view.scale) - 1
    const y0 = -Math.ceil(view.y / view.scale) - 1
    const w = ROOM.w - x0 * 2
    const h = ROOM.h - y0 * 2
    // Wall, skirting and floor run on past the plan to fill any screen
    rect(c, look.wall, x0, y0, w, 74 - y0)
    for (let x = Math.floor(x0 / 12) * 12; x < x0 + w; x += 12) rect(c, look.stripe, x, y0, 5, 74 - y0)
    rect(c, look.skirting, x0, 68, w, 6)
    rect(c, INK, x0, 74, w, 1)
    rect(c, look.floor, x0, 75, w, h)
    for (let y = 75, row = 0; y < y0 + h; y += 10, row++) {
      rect(c, look.plank, x0, y + 9, w, 1)
      for (let x = Math.floor(x0 / 44) * 44 + (row % 2) * 22; x < x0 + w; x += 44) rect(c, look.plank, x, y, 1, 9)
    }
    rect(c, INK, 91, 111, 58, 78)
    rect(c, look.rug, 92, 112, 56, 76)
    rect(c, 'rgba(255,255,255,.35)', 96, 116, 48, 2)
    rect(c, 'rgba(255,255,255,.35)', 96, 182, 48, 2)
    // Windows
    for (const x of [16, 206, -64, 286]) {
      box(c, '#9fdcee', x, 16, 20, 26)
      rect(c, '#e2f8fb', x + 2, 18, 6, 6)
      rect(c, INK, x + 9, 16, 1, 26)
      rect(c, INK, x, 28, 20, 1)
    }
    // Counter with the clerk behind it
    drawPerson(c, 120, 88, 'down', false, this.busy ? t * 3 : t + 1.3, look.clerk)
    box(c, '#8a4f2a', 94, 86, 52, 16)
    box(c, '#c98d62', 91, 82, 58, 6)
    box(c, '#ffc44d', 139, 78, 5, 4)
    if (this.busy) for (let i = 0; i < 3; i++) rect(c, Math.floor(t * 4) % 3 === i ? INK : '#fff', 113 + i * 6, 61, 3, 3)
    // Mat
    rect(c, INK, MAT.x - 21, MAT.y - 1, 42, 14)
    rect(c, '#d9532c', MAT.x - 20, MAT.y, 40, 12)
    rect(c, '#ffc44d', MAT.x - 17, MAT.y + 2, 34, 1)
    const things = this.desks.map((kind, i) => ({ y: SPOTS[i].y, paint: () => this.piece(kind, i, t) }))
    things.push({ y: this.me.y, paint: () => drawPerson(c, this.me.x, this.me.y, this.facing, this.moving, t) })
    for (const thing of things.sort((a, b) => a.y - b.y)) thing.paint()
  }
  private piece(kind: Furniture, i: number, t: number) {
    const { x, y } = SPOTS[i]
    if (this.active === i || this.near === i) {
      this.c.globalAlpha = 0.5
      disc(this.c, '#ffe28a', x, y, 38, 9)
      this.c.globalAlpha = 1
    } else disc(this.c, 'rgba(28,35,64,.18)', x, y, 34, 5)
    DRAW[kind](this.c, x, y, t)
  }
}

const beside = (desk: number) => ({ x: SPOTS[desk].x < 120 ? 90 : 150, y: SPOTS[desk].y + 1 })
