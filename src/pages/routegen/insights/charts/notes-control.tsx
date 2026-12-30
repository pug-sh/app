import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { GanttChartSquare, StickyNote, StickyNoteOff } from 'lucide-react'
import { type ReactNode, useId, useRef, useState } from 'react'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import ProjectLink from '@/components/project-link'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { notesLoadFailedAtom, rereadNotesAtom } from '@/data/annotations.atoms'
import { activeNotesPrefsAtom } from '@/data/notes-prefs.atoms'
import { categoryLabel, NOTE_CATEGORIES } from '@/lib/note-categories'
import { cn } from '@/lib/utils'
import { LINK } from './annotation-note'
import { CategoryDot } from './note-chip'
import { useKeptFocus } from './use-kept-focus'

interface Option<T> {
  label: string
  value: T
  mark?: ReactNode
}

export const categoryOptions = (): Option<Category>[] =>
  [...NOTE_CATEGORIES.map(({ category }) => category), Category.UNSPECIFIED].map(category => ({
    label: categoryLabel(category) ?? t`No category`,
    value: category,
    mark: <CategoryDot category={category} />,
  }))
export const originOptions = (): Option<Origin>[] => [
  { label: t`People`, value: Origin.PERSON },
  { label: 'pug', value: Origin.BURST },
]

// What a page's toolbar has for the notes on its charts: whether they show, and which of them. The choice is one for
// every chart of the project, and the person's own.
export function NotesControl({ timeline }: { timeline?: { id: string; open: boolean; toggle: () => void } }) {
  const [{ on, categories, origins }, setPrefs] = useAtom(activeNotesPrefsAtom)
  const failed = useAtomValue(notesLoadFailedAtom)
  const reread = useSetAtom(rereadNotesAtom)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const popup = useRef<HTMLDivElement>(null)
  const focusTimeline = useRef(false)
  const onFocus = useKeptFocus(popup, open)
  const switchId = useId()

  const allCategories = categoryOptions()
  const allOrigins = originOptions()
  const picked = [
    ...allCategories.filter(({ value }) => categories.includes(value)),
    ...allOrigins.filter(({ value }) => origins.includes(value)),
  ]
  const unavailable = on && failed
  const shown = () => {
    if (!on) return t`Off`
    if (failed) return t`Unavailable`
    if (picked.length === 0) return t`On`
    return picked.length === 1 ? picked[0].label : plural(picked.length, { one: '# filter', other: '# filters' })
  }

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={next => {
        if (next || !timeline || !focusTimeline.current) return
        focusTimeline.current = false
        document.getElementById(timeline.id)?.focus()
      }}
    >
      <PopoverTrigger
        id={timeline && `${timeline.id}-trigger`}
        className="inline-flex items-center text-xs border border-border rounded-md overflow-hidden h-7 hover:bg-muted/40 transition-colors"
      >
        <span className="px-2 text-muted-foreground bg-muted/50 h-full flex items-center text-xs gap-1">
          <StickyNote className="w-3 h-3" />
          <Trans>notes</Trans>
        </span>
        <span className={cn('px-2 h-full flex items-center', unavailable && 'text-negative')}>{shown()}</span>
      </PopoverTrigger>
      <PopoverContent
        ref={popup}
        align="start"
        aria-label={t`Notes`}
        // In dark, --input is the popover's own color, and the checkboxes would have no edge.
        className="[--input:var(--border)]"
        onFocus={onFocus}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <label htmlFor={switchId} className="cursor-pointer font-medium select-none">
              <Trans>Show notes</Trans>
            </label>
            <p id={`${switchId}-hint`} className="text-xs text-muted-foreground">
              <Trans>Only for you, across this project.</Trans>
            </p>
          </div>
          <Switch
            id={switchId}
            aria-describedby={`${switchId}-hint`}
            checked={on}
            onCheckedChange={next => setPrefs({ on: next })}
          />
        </div>
        {unavailable ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-negative">
              <Trans>Notes unavailable</Trans>
            </p>
            <Button
              variant="outline"
              size="xs"
              disabled={busy}
              focusableWhenDisabled
              className="aria-disabled:opacity-50"
              onClick={async () => {
                setBusy(true)
                await reread()
                setBusy(false)
              }}
            >
              <Trans>Try again</Trans>
            </Button>
          </div>
        ) : null}
        <NotesFilter
          name={t`Categories`}
          options={allCategories}
          picked={categories}
          disabled={!on}
          onChange={next => setPrefs({ categories: next })}
        />
        <NotesFilter
          name={t`Written by`}
          options={allOrigins}
          picked={origins}
          disabled={!on}
          onChange={next => setPrefs({ origins: next })}
        />
        {timeline ? (
          <Button
            variant="outline"
            size="sm"
            className="justify-start"
            aria-expanded={timeline.open}
            aria-controls={timeline.open ? timeline.id : undefined}
            onClick={() => {
              focusTimeline.current = !timeline.open
              setOpen(false)
              timeline.toggle()
            }}
          >
            <GanttChartSquare aria-hidden />
            <Trans>Timeline</Trans>
          </Button>
        ) : null}
        <ProjectLink href="/notes" className={cn(LINK, 'flex h-6 w-fit items-center text-xs')}>
          <Trans>See all notes</Trans>
        </ProjectLink>
      </PopoverContent>
    </Popover>
  )
}

// The notes to leave in: those of the options picked, or all of them while none is.
export function NotesFilter<T extends Category | Origin>({
  name,
  options,
  picked,
  disabled,
  onChange,
}: {
  name: string
  options: Option<T>[]
  picked: T[]
  disabled?: boolean
  onChange: (picked: T[]) => void
}) {
  const id = useId()
  const isAll = picked.length === 0
  return (
    <div role="group" aria-labelledby={id} aria-describedby={isAll ? `${id}-all` : undefined}>
      <div className={cn('flex h-6 items-center justify-between text-xs', disabled && 'opacity-50')}>
        <span id={id} className="font-medium">
          {name}
        </span>
        {isAll ? (
          <span id={`${id}-all`} className="text-muted-foreground">
            <Trans context="notes">All</Trans>
          </span>
        ) : disabled ? null : (
          <Button variant="link" size="xs" className="-mr-2" onClick={() => onChange([])}>
            <Trans>Show all</Trans>
          </Button>
        )}
      </div>
      <div className={cn('grid grid-cols-2 gap-x-3', disabled && 'opacity-50')}>
        {options.map(({ label, value, mark }) => (
          <div key={value} className="flex h-6 items-center gap-2">
            <Checkbox
              id={`${id}-${value}`}
              // It takes presses as far as its row goes, or the one below would take those between the two.
              className="after:-inset-y-1.25"
              checked={picked.includes(value)}
              disabled={disabled}
              onCheckedChange={checked =>
                onChange(checked ? [...picked, value] : picked.filter(other => other !== value))
              }
            />
            <label
              htmlFor={`${id}-${value}`}
              className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-xs select-none"
            >
              {mark}
              {label}
            </label>
          </div>
        ))}
      </div>
    </div>
  )
}

// What a chart's own menu has for the same choice.
export function NotesMenuItem() {
  const [{ on }, setPrefs] = useAtom(activeNotesPrefsAtom)
  // As the menu opened, or it would turn into the other while the menu fades out.
  const [hides] = useState(on)
  const Icon = hides ? StickyNoteOff : StickyNote
  return (
    <DropdownMenuItem onClick={() => setPrefs({ on: !hides })}>
      <Icon className="size-4" />
      {hides ? t`Hide notes` : t({ message: 'Show notes', context: 'one press, not a setting' })}
    </DropdownMenuItem>
  )
}
