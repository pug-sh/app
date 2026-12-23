import { FileDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { trackFeature } from '@/analytics/pug'
import { Button } from '@/components/ui/button'

// When a PDF was saved, to the minute, in the zone of the browser that saved it: `Saved from Pug on Dec 7, 2026,
// 16:40 GMT+5:30`. Three reads, since one with every option joins the date and the time with " at " in newer ICU data.
export const savedOnText = (at: Date, timeZone?: string) => {
  const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone })
  const clock = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })
  const zone = new Intl.DateTimeFormat('en-US', { timeZoneName: 'shortOffset', timeZone })
    .formatToParts(at)
    .find(part => part.type === 'timeZoneName')?.value
  return [`Saved from Pug on ${date.format(at)}, ${clock.format(at)}`, zone].filter(Boolean).join(' ')
}

// The browser's print dialog, where Save as PDF is a destination.
export const SavePdfButton = ({ disabled }: { disabled: boolean }) => {
  const save = () => {
    trackFeature({ featureId: 'session.pdf', featureName: 'Session PDF' })
    window.print()
  }
  return (
    <Button variant="outline" size="sm" onClick={save} disabled={disabled}>
      <FileDown className="size-4" />
      Save as PDF
    </Button>
  )
}

// The PDF's date line, shown only in print. A print is dated as it starts, from the button, the browser's menu or a
// shortcut, and the date is set at once: the browser lays the print out as soon as the beforeprint listeners return.
export const SavedOn = () => {
  const [at, setAt] = useState<Date | null>(null)

  useEffect(() => {
    const stamp = () => flushSync(() => setAt(new Date()))
    window.addEventListener('beforeprint', stamp)
    return () => window.removeEventListener('beforeprint', stamp)
  }, [])

  if (!at) return null
  return <p className="hidden text-xs text-muted-foreground print:block">{savedOnText(at)}</p>
}
