import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Braces, Check, Copy } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { Button } from '@/components/ui/button'
import { PropChip } from '@/components/ui/prop-chip'
import { Toggle } from '@/components/ui/toggle'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { structToEntries } from '@/lib/struct'
import { tsToDate } from '@/lib/timestamp'
import { partitionEventProps } from '@/lib/well-known-events'

// `actions` stand beside the raw data's buttons: links to what goes on with the event. `listed` is the event without what
// its row says already, which the raw data still has.
export const EventDetails = ({
  event,
  listed = event,
  actions,
}: {
  event: ActivityEvent
  listed?: ActivityEvent
  actions?: ReactNode
}) => {
  const [jsonMode, setJsonMode] = useState(false)
  const { copied, copy } = useCopyToClipboard()
  const d = tsToDate(event.occurTime)
  const autoProps = structToEntries(listed.autoProperties)
  const { schemaProps, extraProps } = partitionEventProps(event.kind, event.customProperties)

  const json = JSON.stringify(
    {
      event_id: event.eventId,
      kind: event.kind,
      distinct_id: event.distinctId,
      session_id: event.sessionId || undefined,
      occur_time: d?.toISOString(),
      auto_properties: event.autoProperties,
      custom_properties: event.customProperties,
    },
    null,
    2,
  )

  return (
    <div className="space-y-2" onClick={e => e.stopPropagation()}>
      <div className="flex flex-wrap items-start gap-x-1 print:hidden">
        <Toggle size="sm" pressed={jsonMode} onPressedChange={setJsonMode}>
          <Braces className="w-3.5 h-3.5" />
        </Toggle>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => copy(json)}
          aria-label={t`Copy raw JSON`}
          title={t`Copy raw JSON`}
        >
          {copied ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
        </Button>
        {/* Level with the buttons, and below them where the longest link wouldn't fit beside them. */}
        {actions && <div className="mt-0.5 ml-2 flex grow basis-32 flex-wrap gap-x-4">{actions}</div>}
      </div>
      {jsonMode ? (
        <pre
          translate="no"
          className="text-xs font-mono bg-muted/50 rounded-md p-3 overflow-x-auto whitespace-pre-wrap break-all"
        >
          {json}
        </pre>
      ) : (
        <>
          {autoProps.length > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground font-medium mb-1">
                <Trans>System</Trans>
              </p>
              <div translate="no" className="flex flex-wrap gap-1">
                {autoProps.map(([k, v]) => (
                  <PropChip key={k} label={k} value={v} />
                ))}
              </div>
            </div>
          )}
          {schemaProps.length > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground font-medium mb-1">
                <Trans>Properties</Trans>
              </p>
              <div translate="no" className="flex flex-wrap gap-1">
                {schemaProps.map(([k, v]) => (
                  <PropChip key={k} label={k} value={v} />
                ))}
              </div>
            </div>
          )}
          {extraProps.length > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground font-medium mb-1">
                <Trans>Custom</Trans>
              </p>
              <div translate="no" className="flex flex-wrap gap-1">
                {extraProps.map(([k, v]) => (
                  <PropChip key={k} label={k} value={v} />
                ))}
              </div>
            </div>
          )}
          <p translate="no" className="text-xs text-faint font-mono">
            {event.eventId}
          </p>
        </>
      )}
    </div>
  )
}
