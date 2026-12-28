import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { StickyNote } from 'lucide-react'
import { useRef, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { NotesPrefs } from '@/data/notes-prefs.atoms'
import { categoryOptions, NotesFilter, originOptions } from '../insights/charts/notes-control'
import { useKeptFocus } from '../insights/charts/use-kept-focus'

type Picked = Pick<NotesPrefs, 'categories' | 'origins'>
export const NONE_PICKED: Picked = { categories: [], origins: [] }
export const isPicked = ({ categories, origins }: Picked) => categories.length + origins.length > 0

// Which notes the list leaves in. It is the page's own: what someone's charts show is a setting, and stays as it is.
export function NoteListFilter({ picked, onChange }: { picked: Picked; onChange: (picked: Picked) => void }) {
  const { categories, origins } = picked
  const [open, setOpen] = useState(false)
  const popup = useRef<HTMLDivElement>(null)
  const onFocus = useKeptFocus(popup, open)
  const allCategories = categoryOptions()
  const allOrigins = originOptions()
  const labels = [
    ...allCategories.filter(({ value }) => categories.includes(value)),
    ...allOrigins.filter(({ value }) => origins.includes(value)),
  ].map(({ label }) => label)
  const count = labels.length
  const shown = () => {
    if (count === 0) return t({ message: 'All', context: 'notes' })
    return count === 1 ? labels[0] : plural(count, { one: '# filter', other: '# filters' })
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="inline-flex h-7 items-center overflow-hidden rounded-md border border-border text-xs transition-colors hover:bg-muted/40">
        <span className="flex h-full items-center gap-1 bg-muted/50 px-2 text-muted-foreground">
          <StickyNote aria-hidden className="size-3" />
          <Trans>notes</Trans>
        </span>
        <span className="px-2">{shown()}</span>
      </PopoverTrigger>
      <PopoverContent
        ref={popup}
        align="start"
        aria-label={t`Notes to list`}
        // In dark, --input is the popover's own color, and the checkboxes would have no edge.
        className="[--input:var(--border)]"
        onFocus={onFocus}
      >
        <NotesFilter
          name={t`Categories`}
          options={allCategories}
          picked={categories}
          onChange={next => onChange({ ...picked, categories: next })}
        />
        <NotesFilter
          name={t`Written by`}
          options={allOrigins}
          picked={origins}
          onChange={next => onChange({ ...picked, origins: next })}
        />
      </PopoverContent>
    </Popover>
  )
}
