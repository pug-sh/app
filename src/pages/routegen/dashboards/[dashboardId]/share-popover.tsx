import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check, Copy, Loader2, Share } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Dashboard } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { readsHiddenRow } from '../../insights/formula-state'
import type { ShareChange } from '../dashboard.atoms'
import { sharedPageUrl, shareMark } from '../share-mark'
import { SharePassword } from './share-password'

// View-mode-only sharing control: toggles public access, surfaces the copyable public link, and sets its password.
export const ShareControl = ({
  dashboard,
  onShare,
}: {
  dashboard: Dashboard
  // Answers whether the change was made.
  onShare: (change: ShareChange) => Promise<boolean>
}) => {
  // Empty when the dashboard is private.
  const { shareId, hasSharePassword, tiles } = dashboard
  const isPublic = shareId !== ''
  const { Icon, label } = shareMark(dashboard)
  // The page works its formulas out by itself.
  const sendsHiddenLines = tiles.some(({ content }) => content.case === 'insight' && readsHiddenRow(content.value.spec))
  const shareUrl = isPublic ? sharedPageUrl(shareId) : ''
  const [switching, setSwitching] = useState(false)
  // Whether any change is under way, here or of the password. Of two at once, the older answer could come last and stay.
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyResetRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(copyResetRef.current), [])

  const share = async (change: ShareChange) => {
    setBusy(true)
    const isMade = await onShare(change)
    setBusy(false)
    return isMade
  }

  const handleSwitch = async (next: boolean) => {
    setSwitching(true)
    await share({ isPublic: next })
    setSwitching(false)
  }

  const handleCopy = async () => {
    if (!shareUrl) return
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      toast.success(t`Link copied`)
      clearTimeout(copyResetRef.current)
      copyResetRef.current = setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error(t`Failed to copy link`)
    }
  }

  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant={isPublic ? 'secondary' : 'outline'} />}>
        {isPublic ? <Icon className="size-4 text-link" /> : <Share className="size-3" />}
        <span>{isPublic ? label : t`Share`}</span>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        // In dark, --input is the popover's own color, and the fields would have no edge.
        className="w-80 [--input:var(--border)]"
      >
        <PopoverHeader>
          <PopoverTitle>
            <Trans>Share dashboard</Trans>
          </PopoverTitle>
          <PopoverDescription>
            <Trans>Let people view this dashboard without an account.</Trans>
          </PopoverDescription>
        </PopoverHeader>

        <div className="flex items-center justify-between gap-3 py-1">
          <label htmlFor="share-public-toggle" className="flex items-center gap-2 text-sm font-medium">
            <Trans>Public access</Trans>
            {switching ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
          </label>
          <Switch id="share-public-toggle" checked={isPublic} disabled={busy} onCheckedChange={handleSwitch} />
        </div>

        {isPublic ? (
          <>
            <div className="flex items-center gap-2">
              <Input value={shareUrl} readOnly className="h-8 font-mono text-xs" />
              <Button size="icon-sm" variant="outline" onClick={handleCopy} aria-label={t`Copy link`}>
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              </Button>
            </div>
            <SharePassword dashboard={dashboard} busy={busy} onShare={share} />
            <p className="text-xs text-muted-foreground">
              {hasSharePassword
                ? t`Anyone with the link and the password can view this dashboard.`
                : t`Anyone with the link can view this dashboard.`}
            </p>
            {sendsHiddenLines && (
              <p className="text-xs text-caution">
                <Trans>
                  A formula here uses hidden lines. Their numbers are sent along, though the page doesn't show them.
                </Trans>
              </p>
            )}
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
