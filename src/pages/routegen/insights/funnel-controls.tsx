import type { Duration } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type ComponentProps, useState } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { OptionChip } from '@/components/option-chip'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isComposing } from '@/lib/composing'
import { formatWholeSpan } from '@/lib/intl'
import { CountOncePerChip } from './count-once-per-chip'
import { conversionWindowFromSeconds, type FunnelOptions } from './funnel-options'
import { sameTimeText } from './over-time-words'

const HOUR = 3_600
const DAY = 24 * HOUR
const PRESETS = [HOUR, DAY, 7 * DAY, 30 * DAY]
// What the chip has for no limit, where there has to be one. 0 is for one that nobody picked.
const NO_LIMIT = -1
const units = () => [
  { name: t`Days`, seconds: DAY },
  { name: t`Hours`, seconds: HOUR },
  { name: t`Minutes`, seconds: 60 },
  { name: t`Seconds`, seconds: 1 },
]

const CustomWindow = ({ onPick }: { onPick: (window: Duration) => void }) => {
  const [draft, setDraft] = useState('')
  const [unit, setUnit] = useState(HOUR)
  const amount = draft.trim()
  const window = /^\d{1,12}$/.test(amount) ? conversionWindowFromSeconds(BigInt(amount) * BigInt(unit)) : undefined
  const apply = () => {
    if (window) onPick(window)
  }

  return (
    <div className="flex items-center gap-1 border-t border-border px-2 py-2">
      <Input
        aria-label={t`Custom window`}
        placeholder={t`Duration`}
        inputMode="numeric"
        aria-invalid={amount !== '' && !window}
        className="h-7 w-24 px-2 text-xs tabular-nums md:text-xs"
        value={draft}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || isComposing(event)) return
          event.preventDefault()
          apply()
        }}
      />
      <select
        aria-label={t`Time unit`}
        className="h-7 rounded-md border border-border bg-background px-1 text-xs"
        value={unit}
        onChange={event => setUnit(Number(event.target.value))}
      >
        {units().map(({ name, seconds }) => (
          <option key={seconds} value={seconds}>
            {name}
          </option>
        ))}
      </select>
      <Button type="button" size="sm" variant="ghost" disabled={!window} onClick={apply}>
        <Trans>Apply</Trans>
      </Button>
    </div>
  )
}

export const FunnelControls = ({
  options,
  onChange,
  showStepTiming = true,
  overTime,
  ...steps
}: {
  options: FunnelOptions
  onChange: (options: FunnelOptions) => void
  showStepTiming?: boolean
  // Set while the funnel is drawn over time: by what, and the limit that goes without a pick, in seconds, once it's known.
  overTime?: { granularity: Granularity; autoLimit?: number }
} & Pick<ComponentProps<typeof CountOncePerChip>, 'kindSchemas' | 'kindError'>) => {
  const value = Number(options.conversionWindow?.seconds ?? 0n)
  const presets = value > 0 && !PRESETS.includes(value) ? [...PRESETS, value].sort((a, b) => a - b) : PRESETS
  const setWindow = (conversionWindow: Duration | undefined) => onChange({ ...options, conversionWindow })
  const autoText = overTime?.autoLimit && formatWholeSpan(overTime.autoLimit)
  const auto = { label: autoText ? t`Auto (${autoText})` : t`Auto`, value: 0 }
  const unlimited = { label: t`Full date range`, value: overTime ? NO_LIMIT : 0 }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <OptionChip
        label={t`Conversion window`}
        options={[
          ...(overTime ? [auto] : []),
          unlimited,
          ...presets.map(value => ({ label: formatWholeSpan(value), value })),
        ]}
        value={value}
        onChange={value => setWindow(conversionWindowFromSeconds(BigInt(value)))}
        isOptionDisabled={value => (overTime && value === NO_LIMIT ? sameTimeText(overTime.granularity) : null)}
        footer={close => (
          <CustomWindow
            onPick={window => {
              setWindow(window)
              close()
            }}
          />
        )}
      />
      {showStepTiming && !overTime && (
        <OptionChip
          label={t`Step timing`}
          options={[
            { label: t`Off`, value: 'off' },
            { label: t`On`, value: 'on' },
          ]}
          value={options.includeStepTiming ? 'on' : 'off'}
          onChange={value => onChange({ ...options, includeStepTiming: value === 'on' })}
        />
      )}
      <CountOncePerChip
        value={options.sameProperties[0]}
        onChange={property => onChange({ ...options, sameProperties: property ? [property] : [] })}
        {...steps}
      />
    </div>
  )
}
