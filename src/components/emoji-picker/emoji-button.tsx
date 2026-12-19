import { type ComponentType, useEffect, useState } from 'react'
import { reportError } from '@/analytics/sentry'
import { FaviconImg } from '@/components/domain-favicon'
import { TwemojiImg } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { resolvePugEmojiData } from './emoji-data'
import type { EmojiPickerProps } from './emoji-picker'

let loaded: ComponentType<EmojiPickerProps> | undefined

// The picker and its emoji: about 125 KB, which few notes need. lazyWithRetry would reload the page when the file is
// gone, as after a release, and lose the note being written.
const load = async () => {
  const [module] = await Promise.all([import('./emoji-picker'), resolvePugEmojiData('en', {})])
  loaded = module.default
  return loaded
}
// A load that fails is tried again, and reported, once the picker opens.
const preload = () => {
  load().catch(() => {})
}

// A note's emoji, or the icon it draws in place of one, and the picker to change it.
export function EmojiButton({ value, category, icon, onSelect }: EmojiPickerProps) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="icon"
            aria-label={`Emoji: ${value || "the link's icon"}`}
            onPointerEnter={preload}
          />
        }
      >
        {icon && !value ? <FaviconImg src={icon} size={20} /> : <TwemojiImg emoji={value} size={20} />}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="Pick an emoji"
        // In dark, --input is the popover's own color, and the search field would have no edge.
        className="h-104 max-h-(--available-height) [--input:var(--border)]"
        data-pug-no-capture
      >
        <Contents
          value={value}
          category={category}
          icon={icon}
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
          Couldn't load the emoji. Close this and try again. If that keeps failing, save the note and reload the page.
        </p>
      ) : (
        <p className="animate-in delay-300 fade-in fill-mode-backwards">Loading emoji</p>
      )}
    </div>
  )
}
