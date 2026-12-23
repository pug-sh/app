import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// For a list that keeps its rows when a request fails: above them for the whole list's, under them for Load more's.
const LoadError = ({ message, retry, className }: { message: string; retry: () => void; className?: string }) => (
  <div className={cn('flex items-center gap-2 text-xs text-muted-foreground', className)}>
    <AlertCircle className="size-3.5 shrink-0" />
    <span>{message}</span>
    <Button variant="outline" size="sm" className="h-6 text-xs" onClick={retry}>
      Retry
    </Button>
  </div>
)

export default LoadError
