import type { Duration } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type ComponentProps, useState } from 'react'
import { OptionChip } from '@/components/option-chip'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isComposing } from '@/lib/composing'
import { formatSpan } from '@/lib/intl'
import { CountOncePerChip } from './count-once-per-chip'
import { conversionWindowFromSeconds, type FunnelOptions } from './funnel-options'

const HOUR = 3_600
const DAY = 24 * HOUR
const PRESETS = [HOUR, DAY, 7 * DAY, 30 * DAY]
const units = () => [
  { name: t`Days`, unit: 'day', seconds: DAY },
  { name: t`Hours`, unit: 'hour', seconds: HOUR },
  { name: t`Minutes`, unit: 'minute', seconds: 60 },
  { name: t`Seconds`, unit: 'second', seconds: 1 },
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
  ...steps
}: {
  options: FunnelOptions
  onChange: (options: FunnelOptions) => void
  showStepTiming?: boolean
} & Pick<ComponentProps<typeof CountOncePerChip>, 'kindSchemas' | 'kindError'>) => {
  const value = Number(options.conversionWindow?.seconds ?? 0n)
  const label = (seconds: number) => {
    const unit = units().find(unit => seconds % unit.seconds === 0)
    return unit ? formatSpan(seconds / unit.seconds, unit.unit) : formatSpan(seconds, 'second')
  }
  const presets = value > 0 && !PRESETS.includes(value) ? [...PRESETS, value].sort((a, b) => a - b) : PRESETS
  const setWindow = (conversionWindow: Duration | undefined) => onChange({ ...options, conversionWindow })

  return (
    <div className="flex flex-wrap items-center gap-2">
      <OptionChip
        label={t`Conversion window`}
        options={[{ label: t`Full date range`, value: 0 }, ...presets.map(value => ({ label: label(value), value }))]}
        value={value}
        onChange={value => setWindow(conversionWindowFromSeconds(BigInt(value)))}
        footer={close => (
          <CustomWindow
            onPick={window => {
              setWindow(window)
              close()
            }}
          />
        )}
      />
      {showStepTiming && (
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
