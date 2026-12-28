import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Plus } from 'lucide-react'
import {
  type DashboardTile,
  type ThresholdRule,
  ThresholdRule_Operator,
  ThresholdRule_Tone,
  ThresholdRuleSchema,
  type VisualizationOptions,
  VisualizationOptions_YAxisFormat,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OptionChip } from '@/components/option-chip'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { sessionFormat } from '../../insights/sessions'
import { takesDecimals, tileDecimals } from '../../insights/value-format'
import { ThresholdRuleEditor } from '../threshold-rule-editor'
import { tileOptionApplicability } from './option-applicability'
import { Section } from './section'

const F = VisualizationOptions_YAxisFormat

/* oxlint-disable lingui/no-unlocalized-strings -- currency codes */
const CURRENCIES = [
  { label: '$ USD', value: F.CURRENCY_USD },
  { label: '€ EUR', value: F.CURRENCY_EUR },
  { label: '£ GBP', value: F.CURRENCY_GBP },
  { label: '₹ INR', value: F.CURRENCY_INR },
  { label: '¥ JPY', value: F.CURRENCY_JPY },
]
/* oxlint-enable lingui/no-unlocalized-strings */

// A kind's chip value is its default format, so the chip can stay a plain enum picker.
const formatKinds = (hasOwnUnit: boolean) => [
  { label: hasOwnUnit ? t`Auto` : t`Plain`, value: F.UNSPECIFIED, units: [] },
  { label: t`Number`, value: F.NUMBER, units: [] },
  { label: t`Compact (27K)`, value: F.COMPACT, units: [] },
  {
    label: t`Percent`,
    value: F.PERCENT_OF_HUNDRED,
    unitLabel: t`scale`,
    units: [
      { label: t`0 to 1`, value: F.PERCENT },
      { label: t`0 to 100`, value: F.PERCENT_OF_HUNDRED },
    ],
  },
  {
    label: t`Duration`,
    value: F.DURATION_SECONDS,
    unitLabel: t`unit`,
    units: [
      { label: t`Milliseconds`, value: F.DURATION_MS },
      { label: t`Seconds`, value: F.DURATION_SECONDS },
      { label: t`Minutes`, value: F.DURATION_MINUTES },
      { label: t`Hours`, value: F.DURATION_HOURS },
    ],
  },
  { label: t`Size (bytes)`, value: F.SIZE_BYTES, units: [] },
  {
    label: t`Currency`,
    value: F.CURRENCY_USD,
    unitLabel: t`currency`,
    units: CURRENCIES,
  },
]

// -1 stands for Auto, the chip's unset value.
const decimalOptions = () => [
  { label: t`Auto`, value: -1 },
  ...Array.from({ length: 9 }, (_, n) => ({ label: String(n), value: n })),
]

const AFFIX_MAX = 12

const kindOf = (kinds: ReturnType<typeof formatKinds>, format: VisualizationOptions_YAxisFormat) =>
  kinds.find(kind => kind.value === format || kind.units.some(unit => unit.value === format))

type FormatTabProps = {
  tile: DashboardTile
  onPatch: (patch: Partial<DashboardTile>) => void
}

export const FormatTab = ({ tile, onPatch }: FormatTabProps) => {
  const viz = tile.visualization

  // Spread the existing options so a patch from this tab can't drop a field set
  // elsewhere (e.g. hideSparkline from the Display tab). create() clones-or-defaults
  // so the base is always a complete message.
  const setViz = (next: Partial<VisualizationOptions>) =>
    onPatch({ visualization: { ...create(VisualizationOptionsSchema, viz), ...next } })

  const addRule = () => {
    if (tile.thresholds.length >= 5) return
    const next: ThresholdRule = create(ThresholdRuleSchema, {
      operator: ThresholdRule_Operator.GTE,
      value: 0,
      tone: ThresholdRule_Tone.GOOD,
    })
    onPatch({ thresholds: [...tile.thresholds, next] })
  }

  const updateRule = (index: number, rule: ThresholdRule) => {
    const next = [...tile.thresholds]
    next[index] = rule
    onPatch({ thresholds: next })
  }

  const removeRule = (index: number) => {
    onPatch({ thresholds: tile.thresholds.filter((_, i) => i !== index) })
  }

  const { showKpiOptions, showValueFormat } = tileOptionApplicability(tile)
  const format = viz?.yAxisFormat ?? F.UNSPECIFIED
  const spec = tile.content.case === 'insight' ? tile.content.value.spec : undefined
  // Until a format is picked, a session rate or duration prints in its own unit. Number is for one without it.
  const kinds = formatKinds(!!sessionFormat(spec))
  const kind = kindOf(kinds, format)

  return (
    <div className="space-y-4">
      {showKpiOptions ? (
        <Section label={t`Thresholds`}>
          <div className="space-y-2">
            {tile.thresholds.map((rule, idx) => (
              <ThresholdRuleEditor
                key={idx}
                rule={rule}
                onChange={next => updateRule(idx, next)}
                onRemove={() => removeRule(idx)}
              />
            ))}
            <Button size="sm" variant="ghost" onClick={addRule} disabled={tile.thresholds.length >= 5}>
              <Plus className="size-3.5" />
              <Trans>Add rule</Trans>
            </Button>
          </div>
        </Section>
      ) : null}

      {showValueFormat ? (
        <Section label={t`Number format`}>
          <div className="flex flex-wrap gap-2">
            <OptionChip
              label={t`format`}
              options={kinds}
              value={kind?.value ?? format}
              onChange={next => {
                if (kindOf(kinds, next) !== kind) setViz({ yAxisFormat: next })
              }}
            />
            {kind?.unitLabel ? (
              <OptionChip
                label={kind.unitLabel}
                options={kind.units}
                value={format}
                onChange={next => setViz({ yAxisFormat: next })}
              />
            ) : null}
            {takesDecimals(format) ? (
              <OptionChip
                label={t`decimals`}
                options={decimalOptions()}
                value={tileDecimals(viz) ?? -1}
                onChange={next => setViz({ decimals: next === -1 ? undefined : next })}
              />
            ) : null}
          </div>
          <div className="mt-2 flex gap-2">
            <Input
              aria-label={t`Prefix`}
              placeholder={t`Prefix`}
              maxLength={AFFIX_MAX}
              value={viz?.prefix ?? ''}
              onChange={event => setViz({ prefix: event.target.value || undefined })}
            />
            <Input
              aria-label={t`Suffix`}
              placeholder={t`Suffix`}
              maxLength={AFFIX_MAX}
              value={viz?.suffix ?? ''}
              onChange={event => setViz({ suffix: event.target.value || undefined })}
            />
          </div>
        </Section>
      ) : null}
    </div>
  )
}
