import type { ReactNode } from 'react'

/** Bold text and safe links only; everything else stays plain text. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s)]+)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/)
    const url = link?.[2] ?? (/^https?:\/\//.test(part) ? part : null)
    if (url)
      return (
        <a key={i} href={url} target="_blank" rel="noreferrer nofollow">
          {link?.[1] ?? new URL(url).hostname.replace(/^www\./, '')}
        </a>
      )
    return part
  })
}

export function Answer({ text }: { text: string }) {
  const blocks: { list: boolean; head: boolean; lines: string[] }[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const list = /^\s*(?:[-*]|\d+[.)])\s+/.test(line)
    const clean = line.replace(/^\s*(?:[-*]|\d+[.)])\s+|^#+\s+/, '')
    const last = blocks.at(-1)
    if (list && last?.list) last.lines.push(clean)
    else blocks.push({ list, head: /^#+\s/.test(line), lines: [clean] })
  }
  return (
    <>
      {blocks.map((b, i) =>
        b.list ? (
          <ul key={i}>
            {b.lines.map((l, j) => (
              <li key={j}>{inline(l)}</li>
            ))}
          </ul>
        ) : b.head ? (
          <h4 key={i}>{inline(b.lines[0])}</h4>
        ) : (
          <p key={i}>{inline(b.lines[0])}</p>
        ),
      )}
    </>
  )
}
