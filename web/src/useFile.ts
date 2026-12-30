import { useState } from 'react'
import { HubError, forget, upload, type Upload } from './ask'

/** The visitor's data file, shared by the Data house and the Town hall. */
export function useFile() {
  const [file, setFile] = useState<Upload | null>(null)
  const [note, setNote] = useState('')
  const [reading, setReading] = useState(false)
  async function add(chosen?: File): Promise<boolean> {
    if (!chosen || reading) return false
    setReading(true)
    setNote(`Reading ${chosen.name}`)
    try {
      const added = await upload(chosen)
      if (file) forget(file.id)
      setFile(added)
      setNote('')
      return true
    } catch (error) {
      setNote(error instanceof HubError ? error.message : 'The upload did not go through. Try again.')
      return false
    } finally {
      setReading(false)
    }
  }
  function remove() {
    setNote('')
    if (file) forget(file.id)
    setFile(null)
  }
  return { file, note, reading, add, remove, expired: () => setFile(null), clearNote: () => setNote('') }
}
export type FileDesk = ReturnType<typeof useFile>
export const DATA_FILES = '.csv,.tsv,.txt,.db,.sqlite,.sqlite3'
