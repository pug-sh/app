import { Trans } from '@lingui/react/macro'
import { Sparkle } from 'lucide-react'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activeOf } from '@/lib/passive-events'
import { structFirst } from '@/lib/struct'
import { cn } from '@/lib/utils'

// An assistant says its own name, and these go by another one. Any other shows as it calls itself.
/* oxlint-disable lingui/no-unlocalized-strings -- brands, the same in every language */
const KNOWN_AS = new Map([
  ['claude-ai', 'Claude'],
  ['claude-code', 'Claude Code'],
  ['cursor-vscode', 'Cursor'],
  ['openai-mcp', 'ChatGPT'],
])
/* oxlint-enable lingui/no-unlocalized-strings */

// By the kind as it was sent, as the server goes by it.
export const isAssistantCall = ({ kind, passive }: ActivityEvent) => !passive && kind.startsWith('mcp_')

// The assistant that did all of a session for somebody, for the page that has all of its events, newest first. One thing
// they did themselves makes it a visit. Any other page has it from the server, whose rule this repeats.
export const assistantOf = (events: ActivityEvent[]) => {
  const active = activeOf(events)
  if (active.length === 0 || !active.every(isAssistantCall)) return undefined
  const names = active.map(({ customProperties }) => structFirst(customProperties, ['clientName', 'client_name']))
  return { name: names.find(Boolean) ?? '' }
}

export const AssistantName = ({ name, size = 14, className }: { name: string; size?: number; className?: string }) => (
  <span className={cn('flex min-w-0 items-center gap-1.5', className)}>
    <Sparkle
      aria-hidden
      strokeWidth={1.75}
      className="shrink-0 text-muted-foreground/80"
      style={{ width: size, height: size }}
    />
    {name ? (
      <span translate="no" className="truncate">
        {KNOWN_AS.get(name) ?? name}
      </span>
    ) : (
      <span className="truncate">
        <Trans>AI assistant</Trans>
      </span>
    )}
  </span>
)
