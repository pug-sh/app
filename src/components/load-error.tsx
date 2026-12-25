import { Trans } from '@lingui/react/macro'
import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = { message: string; retry: () => void; disabled?: boolean; className?: string }

// For a list that keeps its rows when a request fails: above them for the whole list's, under them for Load more's.
const LoadError = ({ message, retry, disabled, className }: Props) => (
  <div className={cn('flex items-center gap-2 text-xs text-muted-foreground', className)}>
    <AlertCircle className="size-3.5 shrink-0" />
    <span>{message}</span>
    <Button
      variant="outline"
      size="sm"
      disabled={disabled}
      focusableWhenDisabled
      className="h-6 text-xs aria-disabled:opacity-50"
      onClick={retry}
    >
      <Trans>Retry</Trans>
    </Button>
  </div>
)

export default LoadError
