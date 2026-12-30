import { t } from '@lingui/core/macro'
import { Cookie } from 'lucide-react'
import { chipActiveClass, chipIdleClass, chipTriggerClass } from '@/lib/chip-styles'
import { cn } from '@/lib/utils'

// Off is the default and the quiet state, so it wears the other optional filters' dashed outline.
// `personBased`, `addsUp` and `byTry` pick the consequence: a rotating id inflates a count, but a funnel can only drop
// off, a retention that adds up loses what such a person does later, and a funnel by a property the try they are in.
const IncludeCookielessToggle = ({
  includeCookieless,
  personBased,
  addsUp,
  byTry,
  onChange,
  className,
}: {
  includeCookieless: boolean
  personBased: boolean
  addsUp: boolean
  byTry: boolean
  onChange: (includeCookieless: boolean) => void
  className?: string
}) => {
  const countedTitle = () => {
    if (addsUp) {
      return t`Counting visitors who declined cookies. Their id never recurs after the day it was issued, so what they do later is missing: the numbers fall.`
    }
    if (byTry) {
      return t`Counting visitors who declined cookies. Their id changes every day, so a try that runs past midnight counts as not finished.`
    }
    if (personBased) {
      return t`Counting visitors who declined cookies. Their id never recurs after the day it was issued, so they can only read as drop-off: retention and funnel rates fall.`
    }
    return t`Counting visitors who declined cookies. Their id rotates daily, so one person counts once per day.`
  }
  return (
    <button
      type="button"
      onClick={() => onChange(!includeCookieless)}
      aria-pressed={includeCookieless}
      title={includeCookieless ? countedTitle() : t`Visitors who declined cookies are excluded from user counts`}
      className={cn(chipTriggerClass, includeCookieless ? chipActiveClass : chipIdleClass, className)}
    >
      <Cookie className="size-3" />
      <span>{includeCookieless ? t`Cookieless counted` : t`Cookieless excluded`}</span>
    </button>
  )
}

export default IncludeCookielessToggle
