import { t } from '@lingui/core/macro'
import type { EmojiData } from 'frimousse'
import { useAtomValue } from 'jotai'
import { type ComponentProps, type KeyboardEvent, type RefObject, useEffect, useId, useState } from 'react'
import { reportError } from '@/analytics/sentry'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { type PickerEmoji, resolvePugEmojiData } from '@/components/emoji-picker/emoji-data'
import { TwemojiImg } from '@/components/twemoji-img'
import { Textarea } from '@/components/ui/textarea'
import { emojiPrefsAtom } from '@/data/emoji-prefs.atoms'
import { isComposing } from '@/lib/composing'
import { NOTE_CATEGORIES } from '@/lib/note-categories'
import { twemojiStem } from '@/lib/twemoji'

// A shortcode as far as it is typed. A colon after a letter or a digit is in an address or a time, and starts none.
const SHORTCODE = /(?<![\p{L}\p{N}:]):([a-z0-9_+-]*)$/iu
// What it takes for a suggestion.
const MIN_LENGTH = 2

const SUGGESTED = new Set(NOTE_CATEGORIES.flatMap(({ emoji }) => emoji.map(twemojiStem)))

// An emoji's first shortcode that starts with query, in its colons.
const shortcodeFor = ({ tags }: PickerEmoji, query: string) => tags.find(tag => tag.startsWith(`:${query}`))

// The emoji with a shortcode that starts with query, the shortest first. Those Pug suggests for notes come before the
// rest: a note's :roc is more often a rocket than a rock.
export const shortcodeMatches = (query: string, { emojis }: EmojiData, limit = 6) =>
  emojis
    .flatMap(emoji => {
      const shortcode = shortcodeFor(emoji, query)
      if (!shortcode) return []
      return [{ emoji, rank: shortcode.length + (SUGGESTED.has(twemojiStem(emoji.emoji)) ? 0 : 100) }]
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ emoji }) => emoji)

// A Textarea that suggests emoji for a shortcode while it is typed.
export function ShortcodeTextarea({
  ref,
  value,
  readOnly,
  onChange,
  ...props
}: Pick<
  ComponentProps<typeof Textarea>,
  'aria-label' | 'aria-describedby' | 'placeholder' | 'rows' | 'maxLength' | 'readOnly'
> & {
  ref: RefObject<HTMLTextAreaElement | null>
  value: string
  onChange: (text: string) => void
}) {
  const { skinTone } = useAtomValue(emojiPrefsAtom(useAtomValue(customerIdAtom) ?? ''))
  const listId = useId()
  const [data, setData] = useState<EmojiData>()
  // Where typing left the caret. 0 once it has moved away, or the list was closed.
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  const query = SHORTCODE.exec(value.slice(0, caret))?.[1].toLowerCase()
  const isNamed = !readOnly && query !== undefined && query.length >= MIN_LENGTH
  const matches = isNamed && data ? shortcodeMatches(query, data) : []
  const isOpen = matches.length > 0

  // From the colon on, so that the emoji are there by the time there is something to suggest.
  const isWanted = query !== undefined && !data
  useEffect(() => {
    if (!isWanted) return
    const load = async () => {
      try {
        setData(await resolvePugEmojiData('en', {}))
      } catch (error) {
        console.error('Failed to load the emoji shortcodes', error)
        reportError(error)
      }
    }
    void load()
  }, [isWanted])

  const insert = ({ emoji, skins }: PickerEmoji) => {
    ref.current?.setSelectionRange(caret - `:${query}`.length, caret)
    // As typing would, so undo takes it back: setting the value empties the browser's history.
    document.execCommand('insertText', false, (skinTone !== 'none' && skins?.[skinTone]) || emoji)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (!isOpen || isComposing(e) || e.metaKey || e.ctrlKey || e.altKey) return
    // A colon can take Shift.
    const key = e.shiftKey && e.key !== ':' ? '' : e.key
    const whole = matches.find(({ tags }) => tags.includes(`:${query}:`))
    if (key === 'ArrowDown') setActive((active + 1) % matches.length)
    else if (key === 'ArrowUp') setActive((active + matches.length - 1) % matches.length)
    else if (key === 'Enter' || key === 'Tab') insert(matches[active])
    else if (key === ':' && whole) insert(whole)
    else if (key === 'Escape') {
      // It would close the drawer too.
      e.stopPropagation()
      setCaret(0)
    } else return
    e.preventDefault()
  }

  return (
    <div className="relative min-w-0 flex-1">
      <Textarea
        {...props}
        ref={ref}
        value={value}
        readOnly={readOnly}
        aria-autocomplete="list"
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={isOpen ? `${listId}-${active}` : undefined}
        onChange={e => {
          onChange(e.target.value)
          setCaret(e.target.selectionStart)
          setActive(0)
        }}
        onSelect={e => {
          if (e.currentTarget.selectionStart !== caret) setCaret(0)
        }}
        onBlur={() => setCaret(0)}
        onKeyDown={onKeyDown}
      />
      {isOpen ? (
        <div
          role="listbox"
          id={listId}
          aria-label={t`Emoji`}
          className="absolute inset-x-0 top-full z-10 mt-1 rounded-lg bg-popover p-1 shadow-md ring-1 ring-foreground/10"
        >
          {matches.map((match, i) => (
            <div
              key={match.emoji}
              role="option"
              id={`${listId}-${i}`}
              aria-selected={i === active}
              className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 aria-selected:bg-foreground/10"
              // A press would take the focus from the text, and with it the list.
              onMouseDown={e => e.preventDefault()}
              // Not on entering it: the list can open under a pointer that is at rest.
              onMouseMove={() => setActive(i)}
              onClick={() => insert(match)}
            >
              <TwemojiImg emoji={match.emoji} size={18} />
              <span className="truncate">{shortcodeFor(match, query ?? '')}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
