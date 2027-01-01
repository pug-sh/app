import { Trans } from '@lingui/react/macro'
import { Check, ChevronDown, Copy, SquareTerminal } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'

const Links = ({ text }: { text: string }) =>
  text.split(/(https:\S+)/).map((part, i) => {
    if (i % 2 === 0) return part
    return (
      <a
        key={part}
        href={part}
        target="_blank"
        rel="noreferrer"
        className="text-link underline-offset-4 hover:underline"
      >
        {part}
      </a>
    )
  })

// The prompt letter for letter, with its lists set as lists: what starts a line stands in a column of its own.
const PromptText = ({ prompt }: { prompt: string }) =>
  prompt.split('\n').map((line, i) => {
    const [marker = ''] = line.match(/^(\d\. |- | {3})/) ?? []
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the lines never change places
      <p key={i} className={cn('min-h-[1lh] whitespace-pre-wrap wrap-anywhere', marker && 'pl-5')}>
        {marker && <span className="-ml-5 inline-block w-5">{marker}</span>}
        <Links text={line.slice(marker.length)} />
      </p>
    )
  })

// For whoever would rather have a coding agent take the steps. What it will do is there to read first. `copyable` is off
// while the prompt still lacks the project's key.
const AgentPrompt = ({
  prompt,
  copyable,
  context,
  onCopy,
}: {
  prompt: string
  copyable: boolean
  context: string
  onCopy: () => void
}) => {
  const { copied, copy } = useCopyToClipboard()
  const [open, setOpen] = useState(false)
  const textId = useId()
  const press = async () => {
    if (await copy(prompt, context)) onCopy()
  }
  return (
    <div className={cn('rounded-lg', TILE_SURFACE)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 pr-3 pl-4">
        <div className="flex min-w-56 flex-1 items-center gap-3">
          <SquareTerminal className="size-4 shrink-0 text-muted-foreground" />
          <p className="text-sm text-pretty">
            <Trans>Claude Code, Codex or Cursor can do this for you.</Trans>
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls={open ? textId : undefined}
            onClick={() => setOpen(!open)}
            className="text-muted-foreground"
          >
            <Trans>Read prompt</Trans>
            <ChevronDown className={cn('size-3 transition-transform', open && 'rotate-180')} />
          </Button>
          <Button variant="outline" size="sm" disabled={!copyable} onClick={press} className="dark:bg-muted">
            {copied ? <Check className="size-3 text-positive" /> : <Copy className="size-3" />}
            <Trans>Copy prompt</Trans>
          </Button>
        </div>
      </div>
      {open && (
        <div
          id={textId}
          lang="en"
          className="border-t border-border/50 p-4 text-[0.8125rem] leading-relaxed text-muted-foreground duration-300 motion-safe:animate-in motion-safe:fade-in"
        >
          <PromptText prompt={prompt} />
        </div>
      )}
    </div>
  )
}

export default AgentPrompt
