import { useAtomValue } from 'jotai'
import { Check } from 'lucide-react'
import type { CSSProperties } from 'react'
import { type Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { TwemojiImg } from '@/components/twemoji-img'
import { Badge } from '@/components/ui/badge'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { fadedColor } from '@/lib/event-colors'
import { categoryColor, categoryLabel, noteEmoji } from '@/lib/note-categories'
import { cn } from '@/lib/utils'
import { CHIP_ICON, CHIP_SIZE } from './rail-layout'

export const CHIP_FACE_CLASS =
  'flex shrink-0 items-center justify-center rounded-full border bg-background dark:border-foreground/15'

// A category's color, drawn again when the theme changes: it is no CSS variable, and the rail's chips are memoized.
export const useCategoryColor = (category: Category, muted = false) => {
  useAtomValue(themeRevisionAtom)
  const color = categoryColor(category)
  return muted ? fadedColor(color) : color
}

// A note's mark wherever it shows: its emoji, in a ring of its category's color, dashed for one pug wrote. Muted, both
// are fainter, and not the whole of it, which would let through what it covers.
export function NoteChip({
  note,
  muted,
  style,
}: {
  note: Pick<Annotation, 'emoji' | 'category' | 'origin'>
  muted?: boolean
  style?: CSSProperties
}) {
  const borderColor = useCategoryColor(note.category, muted)
  return (
    <span
      data-chip-face
      className={cn(CHIP_FACE_CLASS, note.origin === Origin.BURST && 'border-dashed')}
      style={{ width: CHIP_SIZE, height: CHIP_SIZE, borderColor, ...style }}
    >
      <TwemojiImg emoji={noteEmoji(note)} size={CHIP_ICON} className={muted ? 'opacity-60' : undefined} />
    </span>
  )
}

// A category to pick for a note, with its color, and a check once picked.
export function CategoryToggle({
  category,
  picked,
  onClick,
}: {
  category: Category
  picked: boolean
  onClick: () => void
}) {
  const color = useCategoryColor(category)
  return (
    <button
      type="button"
      aria-pressed={picked}
      className={cn(
        'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border pr-2.5 pl-2 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        picked
          ? 'bg-foreground/10 text-foreground'
          : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
      )}
      style={{ borderColor: picked ? color : undefined }}
      onClick={onClick}
    >
      <span aria-hidden className="flex size-3.5 items-center justify-center" style={{ color }}>
        {picked ? <Check size={14} strokeWidth={3} /> : <span className="size-2 rounded-full bg-current" />}
      </span>
      {categoryLabel(category)}
    </button>
  )
}

export function CategoryDot({ category }: { category: Category }) {
  const backgroundColor = useCategoryColor(category)
  return <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor }} />
}

// What a chip's color stands for, by name. Nothing for a note without a category.
export function CategoryBadge({ category }: { category: Category }) {
  const label = categoryLabel(category)
  return label ? (
    <Badge variant="outline">
      <CategoryDot category={category} />
      {label}
    </Badge>
  ) : null
}
