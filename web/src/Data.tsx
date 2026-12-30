import { useState } from 'react'
import { HubError, dataQuestion, dataRows, describeData, type Grid, type Upload } from './ask'
import { Drop, GridTable, useLoad, useTask } from './parts'
import { Room, type Desk } from './Room'
import { DATA_FILES, type FileDesk } from './useFile'

interface Asked {
  question: string
  answer: string
  sql?: string
  grid?: Grid
}

export function Data({ hidden, onExit, files }: { hidden: boolean; onExit: () => void; files: FileDesk }) {
  const [desk, setDesk] = useState<string | null>(null)
  const sample = useLoad('sample', () => describeData('sample'))
  const data = files.file ?? sample.value
  const [log, setLog] = useState<{ of: string; items: Asked[] }>({ of: '', items: [] })
  const asked = log.of === data?.id ? log.items : []
  const task = useTask()

  async function question(text: string) {
    if (!data) throw new Error('The sample is still loading. Try again in a moment.')
    try {
      const r = await dataQuestion(data.id, text)
      const item: Asked = {
        question: text,
        answer: r.answer,
        sql: r.sql,
        grid: r.columns && r.rows ? { columns: r.columns, rows: r.rows, more_rows_not_shown: !!r.more_rows_not_shown } : undefined,
      }
      setLog((l) => ({ of: data.id, items: [item, ...(l.of === data.id ? l.items : [])] }))
      setDesk('ask')
    } catch (error) {
      if (error instanceof HubError && error.status === 410) files.expired()
      throw error
    }
  }

  const desks: Desk[] = [
    {
      id: 'files',
      name: 'File desk',
      kind: 'cabinet',
      about: files.file ? `${files.file.name} is open. Swap or remove it.` : 'Hand in your own CSV or SQLite file.',
      content: (
        <div className="stack">
          <Drop
            label={files.file ? 'Use a different file' : 'Upload a file'}
            accept={DATA_FILES}
            disabled={files.reading}
            onFiles={async ([f]) => {
              if (await files.add(f as File)) setDesk('table')
            }}
          >
            {files.file && (
              <button className="plain" onClick={files.remove}>
                Remove it
              </button>
            )}
          </Drop>
          {files.note && <p role="status">{files.note}</p>}
          <p className="care">
            CSV or SQLite, up to 5 MB. Files are kept in memory and forgotten after an idle hour or sooner. Column names, example values and results are
            sent to Groq and Cloudflare AI, so don't upload anything private.
          </p>
          {data && (
            <article className="sheet">
              <h3>{data.name}</h3>
              {!files.file && <p className="where">Made-up data to try things with.</p>}
              {data.tables.map((t) => (
                <p key={t.name}>
                  <strong>
                    {t.name}, {t.rows.toLocaleString()} rows
                  </strong>
                  <br />
                  {t.columns.slice(0, 20).join(', ')}
                </p>
              ))}
            </article>
          )}
        </div>
      ),
    },
    {
      id: 'table',
      name: 'Reading table',
      kind: 'table',
      about: 'Look through the rows yourself.',
      content: data && desk === 'table' ? <Rows key={data.id} data={data} /> : sample.status,
    },
    {
      id: 'ask',
      name: 'Question desk',
      kind: 'desk',
      about: 'Ask in plain English. You see the answer, the rows and the query behind it.',
      content: (
        <div className="stack">
          <p className="where">Asking about {data?.name ?? 'the sample'}. Type your question below, or try one:</p>
          <div className="examples">
            {data?.ask.map((q) => (
              <button key={q} disabled={task.busy} onClick={() => task.run('Writing the query and running it', () => question(q))}>
                {q}
              </button>
            ))}
          </div>
          {task.status}
          {asked.map((a, i) => (
            <article className="sheet" key={asked.length - i}>
              <p className="where">{a.question}</p>
              <p className="lead">{a.answer}</p>
              {a.grid && a.grid.rows.length > 0 && <GridTable grid={a.grid} />}
              {a.grid?.more_rows_not_shown && <p className="where">Only the first rows are shown.</p>}
              {a.sql && (
                <details>
                  <summary>How I got this</summary>
                  <pre>{a.sql}</pre>
                </details>
              )}
            </article>
          ))}
        </div>
      ),
    },
  ]
  return (
    <Room
      house="data"
      name="Data house"
      hidden={hidden}
      onExit={onExit}
      desk={desk}
      onDesk={setDesk}
      desks={desks}
      welcome={
        <div className="stack">
          <p className="lead">
            {files.file ? `${files.file.name} is open. Look through it, or ask me about it.` : 'Bring me a spreadsheet or database and ask about it. No file? Use the made-up guest list.'}
          </p>
          {!data && sample.status}
        </div>
      }
      clerk={{
        hint: files.file ? `Ask about ${files.file.name}` : 'Ask about the guest list',
        examples: data?.ask.slice(0, 3) ?? [],
        ask: async (text) => {
          await question(text)
          return ''
        },
      }}
    />
  )
}

function Rows({ data }: { data: Upload }) {
  const [table, setTable] = useState(data.tables[0]?.name ?? '')
  const [pages, setPages] = useState([0]) // where each page so far starts; a page holds as many rows as fit
  const offset = pages.at(-1)!
  const rows = useLoad(table && `${data.id}/${table}/${offset}`, () => dataRows(data.id, table, offset))
  const total = data.tables.find((t) => t.name === table)?.rows ?? 0
  return (
    <div className="stack">
      {data.tables.length > 1 && (
        <label className="fields">
          Table
          <select
            value={table}
            onChange={(e) => {
              setTable(e.target.value)
              setPages([0])
            }}
          >
            {data.tables.map((t) => (
              <option key={t.name}>{t.name}</option>
            ))}
          </select>
        </label>
      )}
      {rows.status}
      {rows.value && (
        <>
          <GridTable grid={rows.value} start={offset} />
          <div className="row">
            <button className="plain" disabled={!offset} onClick={() => setPages(pages.slice(0, -1))}>
              Back
            </button>
            <span className="where">
              Rows {offset + 1} to {offset + rows.value.rows.length} of {total.toLocaleString()}
            </span>
            <button className="plain" disabled={!rows.value.more_rows_not_shown} onClick={() => setPages([...pages, offset + rows.value!.rows.length])}>
              Next
            </button>
          </div>
        </>
      )}
    </div>
  )
}
