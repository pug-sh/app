import { t } from '@lingui/core/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { trackEvent } from '@/analytics/pug'

// Safari lets a page write only while it handles a press, so a text that is still on its way goes in as a promise.
const write = async (text: string | Promise<string>) => {
  if (typeof text === 'string') return navigator.clipboard.writeText(text)
  if (typeof ClipboardItem === 'undefined') return navigator.clipboard.writeText(await text)
  const blob = text.then(value => new Blob([value], { type: 'text/plain' }))
  // A clipboard that refuses at once never looks at it.
  blob.catch(() => {})
  return navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
}

export function useCopyToClipboard() {
  // Counts the copies while "Copied" shows, so that each of them keeps it there for its own two seconds.
  const [copies, setCopies] = useState(0)
  useEffect(() => {
    if (copies === 0) return
    const timer = setTimeout(() => setCopies(0), 2000)
    return () => clearTimeout(timer)
  }, [copies])

  // Answers whether the text was copied.
  //
  // `context` is the analytics opt-in: pass a stable label (e.g. 'api_key:public', 'sdk_snippet')
  // and a `copied` event fires with just that label. Omit it and nothing is tracked, so copies of
  // customer data (an event value, a profile id) and of secrets (the once-shown private key) stay
  // silent by default; only the call sites that name themselves are counted.
  //
  // NEVER add `text` (or anything derived from it) to the event. The copied text is frequently a
  // credential (a public/private API key, a snippet with a key baked in) and the label is the
  // entire signal we want. The value must not leave the device.
  const copy = async (text: string | Promise<string>, context?: string) => {
    let written = true
    try {
      await write(text)
    } catch {
      written = false
    }
    // A text that never came fails here with its own error, which is for whoever asked for it to show.
    await text
    if (!written) {
      toast.error(t`Copy failed. Select and copy the text manually.`)
      return false
    }
    if (context) trackEvent('copied', { context })
    setCopies(count => count + 1)
    return true
  }
  return { copied: copies > 0, copy }
}
