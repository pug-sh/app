import { create } from '@bufbuild/protobuf'
import { DurationSchema } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { UserFlowQuery_NodeKind } from '@/api/genproto/shared/insights/v1/insights_pb'
import { OptionChip } from '@/components/option-chip'
import { getSeriesColor } from '@/lib/event-colors'
import { formatWholeSpan } from '@/lib/intl'
import { propertyValueLabel } from '@/lib/property-values'
import { InsightPropertyChip } from './property-chip'
import { type PathForm, type UserFlowConfig, userFlowNodeKinds, userFlowSteps, withForm } from './user-flow'
import { type FlowEvents, UserFlowEvent } from './user-flow-event'

const forms = (): { value: PathForm; label: string; hint: string }[] => [
  {
    value: 'start',
    label: t`from the start of a visit`,
    hint: t`The first steps of every visit`,
  },
  {
    value: 'after',
    label: t({ message: 'after', context: 'What people did after an event' }),
    hint: t`What they did next`,
  },
  {
    value: 'before',
    label: t({ message: 'before', context: 'What people did before an event' }),
    hint: t`What led to an event`,
  },
  {
    value: 'between',
    label: t({ message: 'between', context: 'What people did between two events' }),
    hint: t`On the way from one event to another, or instead of it`,
  },
]

const DAY = 86_400
const SAME_VISIT = 0
const reaches = (current: number) => {
  // A funnel's window can be any, and a flow that comes from one has it too.
  const spans = new Set([DAY, 7 * DAY, 30 * DAY, current || DAY])
  return [
    { value: SAME_VISIT, label: t`the same visit`, hint: t`Until 30 minutes pass without an event` },
    ...[...spans].sort((a, b) => a - b).map(value => ({ value, label: formatWholeSpan(value) })),
  ]
}

// What a flow is about, in one sentence whose words are chips. Each form is a whole one, since languages order words
// differently.
const Sentence = ({
  config,
  onChange,
  ...has
}: { config: UserFlowConfig; onChange: (next: UserFlowConfig) => void } & FlowEvents) => {
  const seconds = Number(config.within?.seconds ?? SAME_VISIT)
  const event = (end: 'from' | 'to') => (
    <UserFlowEvent {...has} label={null} value={config[end]} onChange={next => onChange({ ...config, [end]: next })} />
  )
  const form = <OptionChip options={forms()} value={config.form} onChange={next => onChange(withForm(config, next))} />
  const from = event('from')
  const to = event('to')
  const reach = (
    <OptionChip
      options={reaches(seconds)}
      value={seconds}
      onChange={next =>
        onChange({
          ...config,
          within: next === SAME_VISIT ? undefined : create(DurationSchema, { seconds: BigInt(next) }),
        })
      }
    />
  )

  let sentence = <Trans>What people did {form}</Trans>
  if (config.form === 'after') {
    sentence = (
      <Trans>
        What people did {form} {from} within {reach}
      </Trans>
    )
  }
  if (config.form === 'before') {
    sentence = (
      <Trans>
        What people did {form} {to} within {reach}
      </Trans>
    )
  }
  if (config.form === 'between') {
    sentence = (
      <Trans>
        What people did {form} {from} and {to} within {reach}
      </Trans>
    )
  }
  return <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm">{sentence}</div>
}

const LeftOutChip = ({ name, onRemove }: { name: string; onRemove: () => void }) => (
  <span className="inline-flex h-7 items-center overflow-hidden rounded-md border border-border text-xs">
    <span className="flex h-full shrink-0 items-center bg-muted/50 px-2 text-muted-foreground">
      <Trans context="a flow without this event">without</Trans>
    </span>
    <span translate="no" className="flex h-full min-w-0 items-center gap-1.5 px-2">
      <span className="size-1 shrink-0 rounded-full" style={{ backgroundColor: getSeriesColor(name).dot }} />
      <span className="truncate" title={name}>
        {name}
      </span>
    </span>
    <button
      type="button"
      aria-label={t`Show ${name} again`}
      onClick={onRemove}
      className="flex h-full items-center px-1.5 text-faint transition-colors hover:bg-muted/40 hover:text-foreground"
    >
      <X className="size-3" />
    </button>
  </span>
)

export const UserFlowControls = ({
  config,
  onChange,
  asksWho = false,
  ...has
}: {
  config: UserFlowConfig
  onChange: (next: UserFlowConfig) => void
  // Whether it asks here whose paths they are, between two events. A page has a switch for that above the chart.
  asksWho?: boolean
} & FlowEvents) => {
  const { form, nodeKind, nodeProperty, leaveOut } = config
  const isProperty = nodeKind === UserFlowQuery_NodeKind.PROPERTY
  // What was left out is the name of an event or a value of the property, so other steps start with all of theirs.
  const setSteps = (next: Partial<UserFlowConfig>) => onChange({ ...config, leaveOut: [], ...next })

  return (
    <div className="space-y-2">
      <Sentence config={config} onChange={onChange} {...has} />
      <div className="flex flex-wrap items-center gap-2">
        {asksWho && form === 'between' ? (
          <OptionChip
            label={t({ message: 'people', context: 'whose paths a flow shows' })}
            options={[
              { label: t`who got there`, value: 'arrived' },
              { label: t`who didn't get there`, value: 'others' },
            ]}
            value={config.didNotArrive ? 'others' : 'arrived'}
            onChange={who => onChange({ ...config, didNotArrive: who === 'others' })}
          />
        ) : null}
        <OptionChip
          label={t`steps`}
          options={userFlowSteps(form)}
          value={config.steps}
          onChange={steps => onChange({ ...config, steps })}
        />
        <OptionChip
          label={t`nodes`}
          options={userFlowNodeKinds()}
          value={nodeKind}
          onChange={next => next !== nodeKind && setSteps({ nodeKind: next })}
        />
        {isProperty ? (
          <InsightPropertyChip
            label={t`property`}
            value={nodeProperty}
            placeholder={t`Select property`}
            schema={has.schema}
            schemaError={has.schemaError}
            onSelect={next => next !== nodeProperty && setSteps({ nodeProperty: next })}
          />
        ) : null}
        <UserFlowEvent
          {...has}
          label={t`show`}
          anyLabel={t`every event`}
          value={config.scope}
          onChange={scope => onChange({ ...config, scope })}
        />
        {form === 'start'
          ? null
          : leaveOut.map(name => (
              <LeftOutChip
                key={name}
                name={isProperty ? propertyValueLabel(nodeProperty, name) : name}
                onRemove={() => onChange({ ...config, leaveOut: leaveOut.filter(other => other !== name) })}
              />
            ))}
      </div>
    </div>
  )
}
