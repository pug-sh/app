import { create } from '@bufbuild/protobuf'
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
import { ThresholdRuleEditor } from '../threshold-rule-editor'
import { tileOptionApplicability } from './option-applicability'
import { Section } from './section'

const VALUE_FORMAT_OPTIONS = [
  { label: 'Plain', value: VisualizationOptions_YAxisFormat.UNSPECIFIED },
  { label: 'Number', value: VisualizationOptions_YAxisFormat.NUMBER },
  { label: 'Compact (27K)', value: VisualizationOptions_YAxisFormat.COMPACT },
  { label: 'Percent (0 to 1)', value: VisualizationOptions_YAxisFormat.PERCENT },
  { label: 'Percent (0 to 100)', value: VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED },
  { label: 'Duration (ms)', value: VisualizationOptions_YAxisFormat.DURATION_MS },
  { label: 'Duration (s)', value: VisualizationOptions_YAxisFormat.DURATION_SECONDS },
  { label: 'Duration (min)', value: VisualizationOptions_YAxisFormat.DURATION_MINUTES },
  { label: 'Duration (h)', value: VisualizationOptions_YAxisFormat.DURATION_HOURS },
  { label: 'Size (bytes)', value: VisualizationOptions_YAxisFormat.SIZE_BYTES },
  { label: 'Currency ($)', value: VisualizationOptions_YAxisFormat.CURRENCY_USD },
  { label: 'Currency (€)', value: VisualizationOptions_YAxisFormat.CURRENCY_EUR },
  { label: 'Currency (£)', value: VisualizationOptions_YAxisFormat.CURRENCY_GBP },
  { label: 'Currency (₹)', value: VisualizationOptions_YAxisFormat.CURRENCY_INR },
  { label: 'Currency (¥)', value: VisualizationOptions_YAxisFormat.CURRENCY_JPY },
]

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

  return (
    <div className="space-y-4">
      {showKpiOptions ? (
        <Section label="Thresholds">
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
              Add rule
            </Button>
          </div>
        </Section>
      ) : null}

      {showValueFormat ? (
        <Section label="Number format">
          <OptionChip
            label="format"
            options={VALUE_FORMAT_OPTIONS}
            value={viz?.yAxisFormat ?? VisualizationOptions_YAxisFormat.UNSPECIFIED}
            onChange={fmt => setViz({ yAxisFormat: fmt })}
          />
        </Section>
      ) : null}
    </div>
  )
}
