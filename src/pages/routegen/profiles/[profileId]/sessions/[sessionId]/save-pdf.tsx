import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { FileDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { trackFeature } from '@/analytics/pug'
import { Button } from '@/components/ui/button'
import { dateFormat } from '@/lib/intl'
import { browserTimezone, knownZone } from '@/lib/timezone'

// When a PDF was saved, to the minute, in the zone of the browser that saved it: `Saved from Pug on Dec 7, 2026,
// 16:40 GMT+5:30`. Three reads, since one with every option joins the date and the time with " at " in newer ICU data.
export const savedOnText = (at: Date, timeZone: string) => {
  const date = dateFormat({ month: 'short', day: 'numeric', year: 'numeric', timeZone }).format(at)
  const clock = dateFormat({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(at)
  const zone = dateFormat({ timeZoneName: 'shortOffset', timeZone })
    .formatToParts(at)
    .find(part => part.type === 'timeZoneName')?.value
  return zone ? t`Saved from Pug on ${date}, ${clock} ${zone}` : t`Saved from Pug on ${date}, ${clock}`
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
      <Trans>Save as PDF</Trans>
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
  const zone = knownZone(browserTimezone())
  return <p className="hidden text-xs text-muted-foreground print:block">{savedOnText(at, zone)}</p>
}
