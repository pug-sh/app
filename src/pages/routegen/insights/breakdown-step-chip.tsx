import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { trackFeature } from '@/analytics/pug'
import { OptionChip } from '@/components/option-chip'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { nameComma } from '@/lib/intl'
import type { NameOf } from '@/lib/saved-events'
import { lacking, type SchemaOf } from './breakdown-step'

const HasNo = ({ properties }: { properties: string[] }) => {
  const names = properties.join(nameComma())
  return (
    <Trans>
      Has no <span translate="no">{names}</span>
    </Trans>
  )
}

/** Which of a funnel's steps its split takes the values from. */
export const BreakdownStepChip = ({
  rows,
  breakdowns,
  schemaOf,
  nameOf,
  value,
  onChange,
}: {
  // The funnel's steps.
  rows: readonly EventFilterEntry[]
  breakdowns: readonly string[]
  schemaOf: SchemaOf
  nameOf: NameOf
  // None for step 1.
  value: number | undefined
  onChange: (step: number) => void
}) => {
  const options = rows.map(({ kind }, index) => {
    const missing = lacking(schemaOf(kind), breakdowns) ?? []
    return {
      label: `${index + 1}. ${nameOf(kind)}`,
      value: index + 1,
      hint: missing.length > 0 ? <HasNo properties={missing} /> : undefined,
    }
  })
  const change = (step: number) => {
    trackFeature({ featureId: 'insights.breakdown_step', featureName: "Pick the step of a funnel's breakdown" })
    onChange(step)
  }
  return (
    <OptionChip
      label={t({ message: 'value from step', context: "the number and name of a funnel's step follow" })}
      options={options}
      value={value ?? 1}
      onChange={change}
      isOptionDisabled={step =>
        step === rows.length ? t`Nothing comes after it to compare. Trends can break it down.` : null
      }
      reasonsInList
      translate="no"
    />
  )
}
