import { t } from '@lingui/core/macro'
import { useSetAtom } from 'jotai'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import { reportError } from '@/analytics/sentry'
import { isCopied } from './copied'
import { type Incoming, receiveAtom } from './copy.atoms'

// Far more than a dashboard can hold.
const MAX_FILE_BYTES = 20_000_000

// Hands over what was pasted on the page, or picked as a file, once it is read and its names are looked up. Without
// `take`, a paste does nothing.
export const useIncoming = (take: ((incoming: Incoming) => void) | undefined) => {
  const receive = useSetAtom(receiveAtom)
  const [reading, setReading] = useState(false)
  const busy = useRef(false)
  // The page can have changed, or be gone, by the time a paste is read.
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
    return () => {
      latest.current = undefined
    }
  }, [take])

  const read = async (text: string, from: Incoming['from']) => {
    if (busy.current) return
    busy.current = true
    setReading(true)
    let incoming: Incoming | 'foreign' | 'unreadable'
    try {
      incoming = await receive(text, from)
    } catch (err) {
      console.error('Failed to look up the names:', err)
      reportError(err)
      // Without the reason's own words, which can ask for a shorter time range. A lookup has none.
      if (latest.current) toast.error(t`Failed to look up this project's events. Try again.`)
      return
    } finally {
      busy.current = false
      setReading(false)
    }
    if (!latest.current) return
    if (incoming === 'foreign') {
      toast.error(t`This file isn't a dashboard from Pug.`)
    } else if (incoming === 'unreadable') {
      const failure = from === 'file' ? t`This file can't be read.` : t`This can't be pasted.`
      toast.error(failure, { description: t`It may come from another version of Pug.` })
    } else {
      latest.current(incoming)
    }
  }

  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    if (!take) return
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (!isCopied(text)) return
    event.preventDefault()
    event.stopPropagation()
    void read(text, 'clipboard')
  })
  // Ahead of any field, where nobody wants this text: a new dashboard opens with its name selected.
  useEffect(() => {
    window.addEventListener('paste', onPaste, true)
    return () => window.removeEventListener('paste', onPaste, true)
  }, [])

  const readFile = async (file: File) => {
    let text = ''
    try {
      if (file.size <= MAX_FILE_BYTES) text = await file.text()
    } catch (err) {
      // Moved or deleted since it was picked.
      console.error('Failed to read the picked file:', err)
      toast.error(t`This file can't be read.`)
      return
    }
    await read(text, 'file')
  }

  return { reading, readFile }
}
