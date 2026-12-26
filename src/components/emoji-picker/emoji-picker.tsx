import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import {
  type EmojiData,
  type EmojiPickerListCategoryHeaderProps,
  type EmojiPickerListEmojiProps,
  EmojiPicker as Frimousse,
  type SkinTone,
  useSkinTone,
} from 'frimousse'
import { useAtom, useAtomValue } from 'jotai'
import { SearchIcon } from 'lucide-react'
import { createContext, type KeyboardEvent, type ReactNode, use, useEffect, useRef, useState } from 'react'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { FaviconImg } from '@/components/domain-favicon'
import { TwemojiImg } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon } from '@/components/ui/input-group'
import { emojiPrefsAtom, withRecent } from '@/data/emoji-prefs.atoms'
import { isComposing } from '@/lib/composing'
import { i18n } from '@/lib/language'
import { twemojiStem } from '@/lib/twemoji'
import { cn } from '@/lib/utils'
import { resolvePugEmojiData, searchEmoji, toWords } from './emoji-data'

export interface EmojiPickerProps {
  // The note's emoji now, or '' while it draws its icon.
  value: string
  suggested?: readonly string[]
  // The icon of the site the note links to, which it draws without an emoji of its own. Picked, it is ''.
  icon?: string
  onSelect: (emoji: string) => void
}

const SIZE = 20
const HEADING_CLASS = 'bg-popover py-1.5 text-xs font-medium text-muted-foreground'
// An eighth of the width, so eight fit beside a scrollbar of any width.
const COLUMNS = 8
const SHORTLIST_CELL_CLASS =
  'hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset'
const CELL_CLASS =
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
  'flex h-8 shrink-0 basis-1/8 cursor-pointer items-center justify-center rounded-md outline-none aria-current:bg-primary/10 aria-current:ring-1 aria-current:ring-primary aria-current:ring-inset'

// The file of the note's emoji now: the same emoji can be spelled in two ways.
const PickedStem = createContext('')

// Module-level, as Frimousse would redraw its whole list for new ones.
const LIST_PARTS = {
  CategoryHeader: ({ category, ...props }: EmojiPickerListCategoryHeaderProps) => (
    <div {...props} className={HEADING_CLASS}>
      {category.label}
    </div>
  ),
  Emoji: ({ emoji: { emoji }, ...props }: EmojiPickerListEmojiProps) => (
    <button
      type="button"
      {...props}
      aria-current={use(PickedStem) === twemojiStem(emoji) || undefined}
      className={cn(CELL_CLASS, 'data-active:bg-foreground/10')}
    >
      <TwemojiImg emoji={emoji} size={SIZE} />
    </button>
  ),
}

// What the list shows for query: what it finds, as one group, or every emoji while there is nothing to look for.
// Frimousse would group what it finds by category, which puts an astronaut before the rocket in a search for "rocket".
// Its own search still runs over these, and sorts by score: 10 for a label with the query, 1 for each tag with it. So
// the tags here give each emoji 10, which keeps them all, in this order.
const dataFor = (data: EmojiData, query: string): EmojiData => {
  const searching = toWords(query) !== ''
  const text = query.trim().toLowerCase()
  return {
    ...data,
    categories: searching ? [{ index: 0, label: t`Results` }] : data.categories,
    emojis: (searching ? searchEmoji(data.emojis, query) : data.emojis).map(emoji => ({
      ...emoji,
      category: searching ? 0 : emoji.category,
      tags: emoji.label.toLowerCase().includes(text) ? [] : Array<string>(10).fill(text),
    })),
  }
}

// Frimousse hears the arrow keys on the document, and a drawer around the picker stops those pressed in it. This ends
// them for React alone, which asks before each component, so the drawer never gets to. A key that an input method takes
// is kept from both: Frimousse would pick an emoji with its Enter.
const routeKeys = (e: KeyboardEvent) => {
  if (isComposing(e)) return e.stopPropagation()
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- the names of keys
  if (e.key.startsWith('Arrow')) e.isPropagationStopped = () => true
}

// Every emoji Twemoji draws. Loaded by EmojiButton once it is opened.
export default function EmojiPicker({ value, suggested = [], icon, onSelect }: EmojiPickerProps) {
  const [{ skinTone, recent }, setPrefs] = useAtom(emojiPrefsAtom(useAtomValue(customerIdAtom) ?? ''))
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  // The popover puts the focus in as it opens, which can be before this has loaded. On a touch screen the focus would
  // bring up the keyboard, over the emoji.
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) search.current?.focus({ preventScroll: true })
  }, [])
  const pick = (emoji: string) => {
    setPrefs({ recent: withRecent(recent, emoji) })
    onSelect(emoji)
  }

  return (
    <PickedStem value={twemojiStem(value)}>
      <Frimousse.Root
        className="flex min-h-0 flex-1 flex-col gap-1"
        columns={COLUMNS}
        // Frimousse resolves its data again when this changes, which is all it does with a resolver of our own.
        emojibaseUrl={query}
        resolveEmojiData={async (locale, options) => dataFor(await resolvePugEmojiData(locale, options), query)}
        skinTone={skinTone}
        onEmojiSelect={({ emoji }) => pick(emoji)}
        onKeyDown={routeKeys}
      >
        <div className="flex shrink-0 items-center gap-1">
          <InputGroup>
            <Frimousse.Search
              ref={search}
              // Not a search box, which Esc empties and Chrome gives a clear button of its own.
              type="text"
              data-slot="input-group-control"
              aria-label={t`Search emoji`}
              placeholder={t`Search emoji`}
              className="w-full min-w-0 self-stretch bg-transparent px-2 text-base outline-none placeholder:text-muted-foreground md:text-sm"
              onChange={e => setQuery(e.target.value)}
            />
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
          </InputGroup>
          <SkinToneButton skinTone={skinTone} onChange={tone => setPrefs({ skinTone: tone })} />
        </div>
        {toWords(query) === '' && (
          <>
            <Shortlist label={t`Recent`} emoji={recent} onPick={pick} />
            <Shortlist label={t`Suggested`} emoji={suggested} onPick={pick}>
              {icon ? (
                <button
                  type="button"
                  aria-label={t`The link's icon`}
                  aria-current={value === '' || undefined}
                  className={cn(CELL_CLASS, SHORTLIST_CELL_CLASS)}
                  onClick={() => onSelect('')}
                >
                  <FaviconImg src={icon} size={SIZE} />
                </button>
              ) : null}
            </Shortlist>
          </>
        )}
        <Frimousse.Viewport className="min-h-0 flex-1 outline-none">
          <Frimousse.Empty className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
            <Trans>No emoji found</Trans>
          </Frimousse.Empty>
          <Frimousse.List components={LIST_PARTS} />
        </Frimousse.Viewport>
      </Frimousse.Root>
    </PickedStem>
  )
}

// Its children come first.
function Shortlist({
  label,
  emoji,
  onPick,
  children,
}: {
  label: string
  emoji: readonly string[]
  onPick: (emoji: string) => void
  children?: ReactNode
}) {
  const picked = use(PickedStem)
  if (emoji.length === 0) return null
  return (
    // As wide as the list beside its scrollbar, so that their columns line up.
    <div role="group" aria-label={label} className="shrink-0 overflow-hidden [scrollbar-gutter:stable]">
      <p aria-hidden className={HEADING_CLASS}>
        {label}
      </p>
      <div className="flex flex-wrap">
        {children}
        {emoji.map(each => (
          <button
            key={each}
            type="button"
            aria-current={twemojiStem(each) === picked || undefined}
            className={cn(CELL_CLASS, SHORTLIST_CELL_CLASS)}
            onClick={() => onPick(each)}
          >
            <TwemojiImg emoji={each} size={SIZE} />
          </button>
        ))}
      </div>
    </div>
  )
}

const SKIN_TONE_LABELS: Record<SkinTone, MessageDescriptor> = {
  none: msg`Skin tone: default`,
  light: msg`Skin tone: light`,
  'medium-light': msg`Skin tone: medium-light`,
  medium: msg`Skin tone: medium`,
  'medium-dark': msg`Skin tone: medium-dark`,
  dark: msg`Skin tone: dark`,
}

// Frimousse's own button draws a native emoji. Each press goes on to the next tone.
function SkinToneButton({ skinTone, onChange }: { skinTone: SkinTone; onChange: (tone: SkinTone) => void }) {
  const [, , hands] = useSkinTone()
  const at = hands.findIndex(hand => hand.skinTone === skinTone)
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={i18n._(SKIN_TONE_LABELS[skinTone])}
      onClick={() => onChange(hands[(at + 1) % hands.length].skinTone)}
    >
      <TwemojiImg emoji={hands[at].emoji} size={SIZE} />
    </Button>
  )
}
