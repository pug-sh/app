import { t } from '@lingui/core/macro'
import { MessageCircle } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { chatEnabled, chatUnread, subscribeChatUnread, toggleChat } from '@/analytics/chatwoot'
import { trackFeature } from '@/analytics/pug'
import { UnreadMark } from '@/components/changelog/whats-new'
import { cn } from '@/lib/utils'

export const SupportChat = ({ className }: { className?: string }) => {
  const unread = useSyncExternalStore(subscribeChatUnread, chatUnread)
  if (!chatEnabled) return null

  const label = unread ? t`Chat with us, new reply` : t`Chat with us`
  const open = () => {
    toggleChat()
    trackFeature({ featureId: 'support.chat_open', featureName: 'Support chat' })
  }

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={open}
      className={cn(
        'flex size-7 items-center justify-center rounded-md text-muted-foreground outline-hidden ring-sidebar-ring transition-colors hover:text-foreground focus-visible:ring-2',
        className,
      )}
    >
      <span className="relative flex">
        <MessageCircle className="size-4" />
        {unread ? <UnreadMark className="absolute -top-1 -right-1" /> : null}
      </span>
    </button>
  )
}
