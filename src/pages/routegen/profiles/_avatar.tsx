import { t } from '@lingui/core/macro'
import { Bot } from 'lucide-react'

import IdentityAvatar from '@/components/identity-avatar'
import { cn } from '@/lib/utils'
import type { ProfileIdentity } from './_identity'

type Props = { identity: ProfileIdentity; bot?: boolean; className?: string }

// A bot person's generated face read as a real visitor, so the glyph replaces it rather than badging it.
export const ProfileAvatar = ({ identity, bot, className }: Props) => {
  const { name } = identity
  if (!bot) return <IdentityAvatar id={identity.avatarSeed} src={identity.avatarUrl} alt={name} className={className} />

  return (
    <span
      className={cn('flex shrink-0 items-center justify-center bg-muted text-muted-foreground', className)}
      role="img"
      aria-label={t`${name}, automated traffic`}
      title={t`Automated traffic`}
    >
      <Bot className="size-[62%]" aria-hidden />
    </span>
  )
}
