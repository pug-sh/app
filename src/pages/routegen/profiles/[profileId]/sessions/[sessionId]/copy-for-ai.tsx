import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check, Copy, Sparkles } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { formatCount } from '@/lib/intl'
import { sessionForAI } from './ai-json'
import type { Row } from './story'

// About 50,000 tokens: past it, a copy may be more than an AI chat takes in one message.
const LARGE_COPY_CHARS = 200_000

// The session as JSON, for someone asking an AI chat about it without a connection to Pug.
export const CopyForAI = ({
  sessionId,
  profileId,
  events,
  rows,
  truncated,
  disabled,
}: {
  sessionId: string
  profileId: string
  events: ActivityEvent[]
  rows: Row[]
  truncated: boolean
  disabled: boolean
}) => {
  const [open, setOpen] = useState(false)
  // Ticked again on every open, so an earlier choice to include everything can't carry into a later copy unnoticed.
  const [leaveOut, setLeaveOut] = useState(true)
  const { copied, copy } = useCopyToClipboard()
  const boxId = useId()

  const json = useMemo(() => {
    if (!open) return ''
    const value = sessionForAI({ sessionId, profileId, events, rows, truncated, identifying: !leaveOut })
    return JSON.stringify(value, null, 2)
  }, [open, leaveOut, sessionId, profileId, events, rows, truncated])
  const kilobytes = json.length > LARGE_COPY_CHARS ? Math.round(new TextEncoder().encode(json).length / 1000) : 0
  const size = formatCount(kilobytes)

  const onOpenChange = (next: boolean) => {
    if (next) setLeaveOut(true)
    setOpen(next)
  }

  const onCopy = () => {
    trackFeature({ featureId: 'session.copy_for_ai', featureName: 'Session copy for AI' })
    copy(json)
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button variant="outline" size="sm" disabled={disabled}>
            <Sparkles className="size-4" />
            <Trans>Copy for AI</Trans>
          </Button>
        }
      />
      <PopoverContent align="end" className="w-80">
        <PopoverHeader>
          <PopoverTitle>
            <Trans>Copy for AI</Trans>
          </PopoverTitle>
          <PopoverDescription>
            <Trans>Paste it into ChatGPT, Claude or any AI chat to ask about this session.</Trans>
          </PopoverDescription>
        </PopoverHeader>

        <div className="flex items-start gap-2">
          <Checkbox
            id={boxId}
            aria-describedby={`${boxId}-what`}
            className="mt-0.5"
            checked={leaveOut}
            onCheckedChange={value => setLeaveOut(value === true)}
          />
          <div className="space-y-0.5">
            <label htmlFor={boxId} className="block cursor-pointer select-none text-xs font-medium">
              <Trans>Leave out details that could identify the visitor</Trans>
            </label>
            <p id={`${boxId}-what`} className="text-xs text-muted-foreground">
              <Trans>
                The profile id, IP address, location finer than the city, ad-click ids and URL query strings
              </Trans>
            </p>
          </div>
        </div>

        <Button size="sm" className="w-full" onClick={onCopy}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          <span>{copied ? t`Copied` : t`Copy JSON`}</span>
        </Button>
        {kilobytes > 0 && (
          <p className="text-xs text-muted-foreground">
            {t`${size} KB. That may be more than your AI chat takes in one message.`}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
