import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import type { EventNameMeta, GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { UserFlowQuery_NodeKind } from '@/api/genproto/shared/insights/v1/insights_pb'
import { PropertyPickerList } from '@/components/event-filters'
import { OptionChip } from '@/components/option-chip'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { type UserFlowConfig, type UserFlowScope, userFlowNodeKinds, userFlowSteps } from './user-flow'
import { UserFlowScopeControls } from './user-flow-scope'

export const UserFlowControls = ({
  config,
  onChange,
  schema,
  schemaError,
  events,
  unseen,
}: {
  config: UserFlowConfig
  onChange: (next: UserFlowConfig) => void
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  events: EventNameMeta[] | undefined
  unseen: readonly string[]
}) => {
  const [propertyOpen, setPropertyOpen] = useState(false)
  const isProperty = config.nodeKind === UserFlowQuery_NodeKind.PROPERTY

  const setScope = (scope: UserFlowScope) => onChange({ ...config, scope })

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <OptionChip
          label={t`nodes`}
          options={userFlowNodeKinds()}
          value={config.nodeKind}
          onChange={nodeKind => onChange({ ...config, nodeKind })}
        />
        {isProperty ? (
          <Popover open={propertyOpen} onOpenChange={setPropertyOpen}>
            <PopoverTrigger className="inline-flex h-7 cursor-pointer items-center overflow-hidden rounded-md border border-border text-xs transition-colors hover:bg-muted/40">
              <span className="flex h-full items-center bg-muted/50 px-2 text-xs text-muted-foreground">
                <Trans>property</Trans>
              </span>
              <span
                translate={config.nodeProperty ? 'no' : undefined}
                className={cn('flex h-full items-center px-2', !config.nodeProperty && 'text-muted-foreground')}
              >
                {config.nodeProperty || t`Select property`}
              </span>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-0">
              <PropertyPickerList
                schema={schema}
                schemaError={schemaError}
                placeholder={t`Node property...`}
                mode={{ kind: 'pick' }}
                onSelect={name => {
                  onChange({ ...config, nodeProperty: name })
                  setPropertyOpen(false)
                }}
              />
            </PopoverContent>
          </Popover>
        ) : null}
        <OptionChip
          label={t`steps`}
          options={userFlowSteps()}
          value={config.steps}
          onChange={steps => onChange({ ...config, steps })}
        />
      </div>
      <UserFlowScopeControls
        scope={config.scope}
        onChange={setScope}
        events={events}
        schemaError={schemaError}
        unseen={unseen}
      />
    </div>
  )
}
