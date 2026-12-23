import { Check, Copy } from 'lucide-react'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'

// An ID or address of ours, copied by pressing it. The label names it in analytics, as CopyableCode's does.
const CopyValue = ({ label, value }: { label: string; value: string }) => {
  const { copied, copy } = useCopyToClipboard()
  return (
    <button
      type="button"
      onClick={() => copy(value, `identifier:${label}`)}
      aria-label={`Copy ${label}: ${value}`}
      className="group/copy inline-flex max-w-full items-center gap-2 text-left font-mono text-xs"
    >
      <span className="break-all">{value}</span>
      <span className="shrink-0 text-muted-foreground transition-colors group-hover/copy:text-foreground">
        {copied ? <Check className="size-3 text-positive" /> : <Copy className="size-3" />}
      </span>
    </button>
  )
}

export default CopyValue
