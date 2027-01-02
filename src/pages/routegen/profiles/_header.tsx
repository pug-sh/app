import { t } from '@lingui/core/macro'
import { atom, useAtomValue } from 'jotai'
import { unwrap } from 'jotai/utils'
import { Copy } from 'lucide-react'
import type { ReactNode } from 'react'
import { reportError } from '@/analytics/sentry'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCount } from '@/lib/intl'
import { cn } from '@/lib/utils'
import type { ProfileIdentity } from './_identity'

// The parts of a header about one person, for their own pages and for a replay of theirs. Ideas has their picture too.

// The router imports the profile's shell eagerly, so a static avatar import puts DiceBear on every route's first load.
// Not React.lazy, which shows its fallback even with the code loaded: React then holds the tab's content for 300ms.
// If it fails to download, the grey block stays.
const avatarAtom = unwrap(atom(() => import('./_avatar').then(module => module.ProfileAvatar).catch(reportError)))

// Without an identity while the person is looked up: a grey block, with the avatar's code loading meanwhile.
export const HeaderAvatar = ({
  identity,
  bot,
  className,
  children,
}: {
  identity?: ProfileIdentity
  bot?: boolean
  // Of the picture, and of the block in its place.
  className?: string
  children?: ReactNode
}) => {
  const ProfileAvatar = useAtomValue(avatarAtom)

  return (
    <div className="relative shrink-0">
      {identity && ProfileAvatar ? (
        <ProfileAvatar identity={identity} bot={bot} className={cn('size-10 rounded-md', className)} />
      ) : (
        <Skeleton className={cn('size-10 bg-muted-foreground/15', className)} />
      )}
      {children && <span className="absolute -bottom-0.5 -right-0.5">{children}</span>}
    </div>
  )
}

// A grey block centred in a line as tall as the text it stands for.
export const TextPlaceholder = ({ line = 'h-4', block }: { line?: string; block: string }) => (
  <div className={cn('flex items-center', line)}>
    <Skeleton className={cn('rounded-sm bg-muted-foreground/15', block)} />
  </div>
)

// Without a value while that is looked up.
export const Stat = ({ label, value }: { label: string; value?: number | string }) => (
  <div className="flex flex-col items-end">
    {value === undefined ? (
      <TextPlaceholder line="h-8" block="h-6 w-12" />
    ) : (
      <p className="text-2xl tabular-nums">{typeof value === 'number' ? formatCount(value) : value}</p>
    )}
    <p className="text-xs text-muted-foreground uppercase tracking-wider">{label}</p>
  </div>
)

export const Meta = ({ label, children }: { label?: string; children: ReactNode }) => (
  <span className="flex min-w-0 items-center gap-1.5">
    {label && <span className="text-faint">{label}</span>}
    {children}
  </span>
)

const CopyButton = ({ value }: { value: string }) => (
  <button
    type="button"
    onClick={() => navigator.clipboard.writeText(value)}
    className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 any-pointer-coarse:opacity-100 print:hidden text-muted-foreground hover:text-foreground"
    aria-label={t`Copy`}
  >
    <Copy className="w-3 h-3" />
  </button>
)

export const IdChip = ({ label, value, children }: { label?: string; value: string; children?: ReactNode }) => (
  <span className="group flex min-w-0 items-center gap-1.5">
    {label && <span className="shrink-0 text-faint">{label}</span>}
    <span translate="no" className="min-w-0 truncate font-mono" title={value}>
      {children ?? value}
    </span>
    <CopyButton value={value} />
  </span>
)
