import { useCallback, useEffect, useRef, useState } from 'react'
import { wake } from './ask'
import { Career } from './career/Career'
import { Data } from './Data'
import { Hall } from './Hall'
import { HALL, HOUSES } from './houses'
import { Market } from './market/Market'
import { PLACES, Town, type PlaceId } from './town'
import { useFile } from './useFile'

const ALL = [...HOUSES, HALL]
const isNight = () => {
  const hour = new Date().getHours()
  return hour < 7 || hour >= 18
}
const fromHash = (): PlaceId | null => {
  const id = location.hash.slice(1)
  return id === 'hall' ? 'tower' : (HOUSES.find((h) => h.id === id)?.id ?? null)
}

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const bubble = useRef<HTMLDivElement>(null)
  const town = useRef<Town | null>(null)
  const [view, setView] = useState({ scale: 0, x: 0, y: 0 })
  const [night, setNight] = useState(isNight)
  const [door, setDoor] = useState<PlaceId | null>(null)
  const [inside, setInside] = useState<PlaceId | null>(fromHash)
  const [seen, setSeen] = useState<ReadonlySet<PlaceId>>(() => new Set(inside ? [inside] : []))
  const [doing, setDoing] = useState('')
  const [waking, setWaking] = useState(false)
  const [dragging, setDragging] = useState(false)
  const files = useFile()

  // Being in a house is a step in the browser's history, so Back also leaves it.
  const enter = useCallback((id: PlaceId) => {
    const url = `#${id === 'tower' ? 'hall' : id}`
    if (location.hash === url) return
    history[history.state?.inside ? 'replaceState' : 'pushState']({ inside: true }, '', url)
    setInside(id)
  }, [])
  const exit = useCallback(() => {
    if (history.state?.inside) history.back()
    else {
      history.replaceState(null, '', location.pathname + location.search)
      setInside(null)
    }
  }, [])
  useEffect(() => {
    const sync = () => setInside(fromHash())
    addEventListener('popstate', sync)
    return () => removeEventListener('popstate', sync)
  }, [])

  useEffect(() => {
    const t = new Town(
      canvas.current!,
      {
        onLayout: setView,
        onRunner: ({ x, y }) => bubble.current?.style.setProperty('transform', `translate(${Math.round(x)}px, ${Math.round(y)}px)`),
        onDoor: setDoor,
        onEnter: enter,
      },
      isNight(),
    )
    town.current = t
    return () => t.destroy()
  }, [enter])
  useEffect(() => {
    town.current!.night = night
  }, [night])
  const inHouse = inside !== null && inside !== 'tower'
  useEffect(() => {
    town.current!.paused = inHouse
    if (inside) setSeen((s) => new Set(s).add(inside))
    else (document.activeElement as HTMLElement | null)?.blur()
  }, [inside, inHouse])
  useEffect(() => {
    const slow = setTimeout(() => setWaking(true), 2500)
    const done = () => {
      clearTimeout(slow)
      setWaking(false)
    }
    wake().then(done, done)
    return () => clearTimeout(slow)
  }, [])

  const takesFiles = inside !== 'career' && inside !== 'market'
  const at = ALL.find((p) => p.id === door)
  return (
    <main
      className={`app${night ? ' night' : ''}${inside === 'tower' ? ' meeting' : ''}${dragging ? ' dragging' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        if (takesFiles) setDragging(true)
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setDragging(false)}
      onDrop={(e) => {
        const handled = e.defaultPrevented
        e.preventDefault()
        setDragging(false)
        if (handled || !takesFiles || !e.dataTransfer.files.length) return
        files.add(e.dataTransfer.files[0])
        if (!inside) enter('data')
      }}
    >
      <section className="town" aria-label="Town map" inert={inHouse}>
        <header className="bar">
          <div className="title">
            <h1>Fetch Ville</h1>
            <p>Walk in. Get things done.</p>
          </div>
          <button className="sky" onClick={() => setNight(!night)} aria-label={night ? 'Switch to day' : 'Switch to night'}>
            {night ? 'Day' : 'Night'}
          </button>
        </header>
        <div className="map">
          <canvas ref={canvas} aria-hidden="true" />
          {view.scale > 0 &&
            ALL.map((h) => {
              const b = PLACES[h.id]
              return (
                <button
                  key={h.id}
                  className={`sign ${h.id}`}
                  aria-label={`Go into the ${h.name}`}
                  style={{ left: view.x + (b.x + b.w / 2) * view.scale, top: view.y + (b.y - (h.id === 'data' ? 6 : 4)) * view.scale }}
                  onClick={() => town.current?.enter(h.id)}
                >
                  {h.name}
                </button>
              )
            })}
          <div ref={bubble} className="follow">
            {doing ? (
              <span className="bubble" aria-hidden="true">
                {doing}
              </span>
            ) : (
              at && !inside && <span className="bubble">Enter to go in</span>
            )}
          </div>
        </div>
        {!inside && (
          <nav className="dock" aria-label="Places">
            <p>
              {at ? (
                <>
                  <strong>{at.name}.</strong> {at.about}
                </>
              ) : (
                <>
                  <span className="keys">Walk with the arrow keys, or tap a house to go in.</span>
                  <span className="touch">Tap a house to go in.</span>
                </>
              )}
            </p>
            <div className="places">
              {ALL.map((h) => (
                <button key={h.id} className={h.id} onClick={() => town.current?.enter(h.id)}>
                  <strong>{h.name}</strong>
                  <span>{h.about}</span>
                </button>
              ))}
            </div>
          </nav>
        )}
      </section>
      {/* Houses stay as they were left until the page is closed. */}
      {seen.has('career') && <Career hidden={inside !== 'career'} onExit={exit} />}
      {seen.has('market') && <Market hidden={inside !== 'market'} onExit={exit} />}
      {seen.has('data') && <Data hidden={inside !== 'data'} onExit={exit} files={files} />}
      {seen.has('tower') && <Hall hidden={inside !== 'tower'} onExit={exit} town={town} files={files} waking={waking} onDoing={setDoing} />}
      {waking && (
        <p className="waking" role="status">
          The town is waking up. This can take a minute.
        </p>
      )}
    </main>
  )
}
