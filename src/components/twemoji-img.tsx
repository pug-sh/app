import { twemojiSrc } from '@/lib/twemoji'
import { twemojiInText } from '@/lib/twemoji-text'
import { cn } from '@/lib/utils'

// An emoji someone wrote or picked, size px square, or else a little larger than the text it is in. Unlike
// TwemojiIcon's it says something: a screen reader reads it, and a copy of the text around it keeps it.
export const TwemojiImg = ({ emoji, size, className }: { emoji: string; size?: number; className?: string }) => (
  <img
    src={twemojiSrc(emoji)}
    alt={emoji}
    draggable={false}
    className={cn(
      'inline-block shrink-0',
      size === undefined && 'mx-[0.05em] size-[1.25em] align-[-0.25em]',
      className,
    )}
    style={{ width: size, height: size }}
  />
)

// Text with its emoji drawn with Twemoji.
export const TwemojiText = ({ children }: { children: string }) =>
  twemojiInText(children).map((part, i) =>
    typeof part === 'string' ? part : <TwemojiImg key={i} emoji={part.emoji} />,
  )
