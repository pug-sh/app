import { t } from '@lingui/core/macro'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'

// A labeled identifier: the monospace value plus a copy control. Used for the overview setup
// screen's project ID and public key, and for a domain's DNS record and an SSO connection's redirect URL. There is no
// reveal control because nothing it renders is a secret. The fixed label width keeps the values aligned when several
// are stacked. A null value is on its way. `trackAs` names it in our own analytics, in English whatever the label says.
const CopyableCode = ({ label, trackAs, value }: { label: string; trackAs: string; value: string | null }) => {
  const { copied, copy } = useCopyToClipboard()

  return (
    <div className="flex items-center gap-4 border-b border-border/50 py-2.5">
      <span className="w-24 shrink-0 text-xs text-muted-foreground">{label}</span>
      {value === null ? (
        <span className="flex-1">
          <Skeleton className="h-3 w-64 bg-muted-foreground/15" />
        </span>
      ) : (
        <code translate="no" className="flex-1 break-all font-mono text-xs">
          {value}
        </code>
      )}
      <Button
        variant="ghost"
        size="icon-xs"
        className="shrink-0"
        disabled={value === null}
        onClick={() => copy(value ?? '', `identifier:${trackAs}`)}
        aria-label={t`Copy ${label}`}
      >
        {copied ? <Check className="h-3 w-3 text-positive" /> : <Copy className="h-3 w-3" />}
      </Button>
    </div>
  )
}

export default CopyableCode
