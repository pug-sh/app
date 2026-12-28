import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type ComponentType, type ReactElement, type ReactNode, useEffect, useState } from 'react'
import { reportError } from '@/analytics/sentry'
import type { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { FaviconImg } from '@/components/domain-favicon'
import { TwemojiImg } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { suggestedEmoji } from '@/lib/note-categories'
import { resolvePugEmojiData } from './emoji-data'
import type { EmojiPickerProps } from './emoji-picker'

let loaded: ComponentType<EmojiPickerProps> | undefined

// The picker and its emoji: about 125 KB, which few notes or tiles need. lazyWithRetry would reload the page when the
// file is gone, as after a release, and lose the note being written.
const load = async () => {
  const [module] = await Promise.all([import('./emoji-picker'), resolvePugEmojiData('en', {})])
  loaded = module.default
  return loaded
}
// A load that fails is tried again, and reported, once the picker opens.
const preload = () => {
  load().catch(() => {})
}

type EmojiButtonProps = Omit<EmojiPickerProps, 'suggested'> & { category: Category }

// A note's emoji, or the icon it draws in place of one, and the picker to change it.
export function EmojiButton({ value, category, icon, onSelect }: EmojiButtonProps) {
  return (
    <EmojiPopover
      value={value}
      suggested={suggestedEmoji(category)}
      icon={icon}
      onSelect={onSelect}
      trigger={
        <Button variant="outline" size="icon" aria-label={value ? t`Emoji: ${value}` : t`Emoji: the link's icon`} />
      }
    >
      {icon && !value ? <FaviconImg src={icon} size={20} /> : <TwemojiImg emoji={value} size={20} />}
    </EmojiPopover>
  )
}

type EmojiPopoverProps = EmojiPickerProps & { trigger: ReactElement; children: ReactNode }

// The picker, opened from trigger, which shows children.
export function EmojiPopover({ trigger, children, onSelect, ...props }: EmojiPopoverProps) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} onPointerEnter={preload}>
        {children}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t`Pick an emoji`}
        // In dark, --input is the popover's own color, and the search field would have no edge.
        className="h-104 max-h-(--available-height) [--input:var(--border)]"
        data-pug-no-capture
      >
        <Contents
          {...props}
          onSelect={emoji => {
            setOpen(false)
            onSelect(emoji)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

function Contents(props: EmojiPickerProps) {
  const [Picker, setPicker] = useState(() => loaded)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (Picker) return
    load().then(
      picker => setPicker(() => picker),
      error => {
        console.error('Failed to load the emoji picker', error)
        reportError(error)
        setFailed(true)
      },
    )
  }, [Picker])

  if (Picker) return <Picker {...props} />
  return (
    <div className="flex flex-1 items-center justify-center text-center text-xs text-muted-foreground">
      {failed ? (
        <p role="alert" className="text-balance">
          <Trans>
            Couldn't load the emoji. Close this and try again. If that keeps failing, save your work and reload the
            page.
          </Trans>
        </p>
      ) : (
        <p className="animate-in delay-300 fade-in fill-mode-backwards">
          <Trans>Loading emoji</Trans>
        </p>
      )}
    </div>
  )
}
