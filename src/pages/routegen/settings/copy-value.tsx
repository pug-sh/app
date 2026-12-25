import { t } from '@lingui/core/macro'
import { Check, Copy } from 'lucide-react'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'

// An ID or address of ours, copied by pressing it. `trackAs` names it in our own analytics, as CopyableCode's does.
const CopyValue = ({ label, trackAs, value }: { label: string; trackAs: string; value: string }) => {
  const { copied, copy } = useCopyToClipboard()
  return (
    <button
      type="button"
      onClick={() => copy(value, `identifier:${trackAs}`)}
      aria-label={t`Copy ${label}: ${value}`}
      className="group/copy inline-flex max-w-full items-center gap-2 text-left font-mono text-xs"
    >
      <span translate="no" className="break-all">
        {value}
      </span>
      <span className="shrink-0 text-muted-foreground transition-colors group-hover/copy:text-foreground">
        {copied ? <Check className="size-3 text-positive" /> : <Copy className="size-3" />}
      </span>
    </button>
  )
}

export default CopyValue
