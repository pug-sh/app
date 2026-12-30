import { Trans } from '@lingui/react/macro'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'

export const Notice = ({ icon: Icon, text, retry }: { icon: LucideIcon; text: string; retry?: () => void }) => (
  <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
    <Icon className="mb-3 size-8 opacity-20" />
    <p className="text-sm">{text}</p>
    {retry && (
      <Button variant="outline" size="sm" className="mt-3" onClick={retry}>
        <Trans>Retry</Trans>
      </Button>
    )}
  </div>
)
