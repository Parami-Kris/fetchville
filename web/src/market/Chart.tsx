import { useEffect, useRef, useState } from 'react'

export interface Bar {
  t: number
  c: number
}
const H = 210
const PAD = { top: 12, right: 54, bottom: 26, left: 4 }
const money = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: v < 1000 ? 2 : 0 })

/** One price line, with a crosshair that follows the pointer or the arrow keys. */
export function Chart({ bars, range, name }: { bars: Bar[]; range: string; name: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  const [at, setAt] = useState<number | null>(null)
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const day = range === '1D'
  const when = (t: number, long = false) =>
    new Date(t * 1000).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      ...(day ? { hour: 'numeric', minute: '2-digit' } : long ? { day: 'numeric', month: 'short', year: 'numeric' } : range === '1M' ? { day: 'numeric', month: 'short' } : { month: 'short', year: '2-digit' }),
    })
  if (bars.length < 2) return <p>No price history for this period.</p>
  const prices = bars.map((b) => b.c)
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  const room = (high - low) * 0.08 || high * 0.01
  const x = (i: number) => PAD.left + (i / (bars.length - 1)) * (w - PAD.left - PAD.right)
  const y = (v: number) => PAD.top + ((high + room - v) / (high - low + room * 2)) * (H - PAD.top - PAD.bottom)
  const change = (prices.at(-1)! / prices[0] - 1) * 100
  const ticks = [0, 1, 2, 3].map((i) => low + ((high - low) * i) / 3)
  const marks = [0, 1, 2, 3].map((i) => Math.round((i * (bars.length - 1)) / 3))
  const pick = (clientX: number) => {
    const left = box.current!.getBoundingClientRect().left
    setAt(Math.max(0, Math.min(bars.length - 1, Math.round(((clientX - left - PAD.left) / (w - PAD.left - PAD.right)) * (bars.length - 1)))))
  }
  const step = Math.ceil(bars.length / 24)
  const shown = at !== null && at < bars.length ? at : null
  return (
    <figure className="chart">
      <figcaption>
        {change >= 0 ? 'Up' : 'Down'} {Math.abs(change).toFixed(1)}% over this period, between ₹{money(low)} and ₹{money(high)}
      </figcaption>
      <div
        ref={box}
        className="plot"
        tabIndex={0}
        data-scroll
        role="img"
        aria-label={`${name} price line. Use the left and right arrow keys to read values.`}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const move = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
          if (!move) return
          e.preventDefault()
          setAt(Math.max(0, Math.min(bars.length - 1, (at ?? bars.length - 1) + move * Math.ceil(bars.length / 60))))
        }}
      >
        {w > 0 && (
          <svg width={w} height={H} aria-hidden="true">
            {ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.left} x2={w - PAD.right} y1={y(v)} y2={y(v)} className="gridline" />
                <text x={w - PAD.right + 8} y={y(v) + 4}>
                  {money(v)}
                </text>
              </g>
            ))}
            {marks.map((i, n) => (
              <text key={n} x={x(i)} y={H - 6} textAnchor={n === 0 ? 'start' : n === 3 ? 'end' : 'middle'}>
                {when(bars[i].t)}
              </text>
            ))}
            <path d={bars.map((b, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(b.c).toFixed(1)}`).join('')} className="line" />
            {shown !== null && (
              <>
                <line x1={x(shown)} x2={x(shown)} y1={PAD.top} y2={H - PAD.bottom} className="cross" />
                <circle cx={x(shown)} cy={y(prices[shown])} r={5} className="dot" />
              </>
            )}
          </svg>
        )}
        {shown !== null && (
          <p className="tip" role="status" style={{ left: Math.max(70, Math.min(w - 70, x(shown))) }}>
            <strong>₹{money(prices[shown])}</strong> {when(bars[shown].t, true)}
          </p>
        )}
      </div>
      <details>
        <summary>Show as a table</summary>
        <div className="grid" tabIndex={0} data-scroll role="region" aria-label="Prices">
          <table>
            <tbody>
              {bars
                .filter((_, i) => i % step === 0 || i === bars.length - 1)
                .map((b) => (
                  <tr key={b.t}>
                    <td>{when(b.t, true)}</td>
                    <td className="num">₹{money(b.c)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  )
}
