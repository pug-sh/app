import { useAtomValue } from 'jotai'
import type { CSSProperties } from 'react'
import { type Annotation, type Category, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { TwemojiImg } from '@/components/twemoji-img'
import { Badge } from '@/components/ui/badge'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { categoryColor, categoryLabel, noteEmoji } from '@/lib/note-categories'
import { cn } from '@/lib/utils'
import { CHIP_ICON, CHIP_SIZE } from './rail-layout'

export const CHIP_FACE_CLASS =
  'flex shrink-0 items-center justify-center rounded-full border bg-background dark:border-foreground/15'

// A category's color, drawn again when the theme changes: it is no CSS variable, and the rail's chips are memoized.
const useCategoryColor = (category: Category) => {
  useAtomValue(themeRevisionAtom)
  return categoryColor(category)
}

// A note's mark wherever it shows: its emoji, in a ring of its category's color, dashed for one pug wrote.
export function NoteChip({
  note,
  style,
}: {
  note: Pick<Annotation, 'emoji' | 'category' | 'origin'>
  style?: CSSProperties
}) {
  const borderColor = useCategoryColor(note.category)
  return (
    <span
      data-chip-face
      className={cn(CHIP_FACE_CLASS, note.origin === Origin.BURST && 'border-dashed')}
      style={{ width: CHIP_SIZE, height: CHIP_SIZE, borderColor, ...style }}
    >
      <TwemojiImg emoji={noteEmoji(note)} size={CHIP_ICON} />
    </span>
  )
}

// What a chip's color stands for, by name. Nothing for a note without a category.
export function CategoryBadge({ category }: { category: Category }) {
  const backgroundColor = useCategoryColor(category)
  const label = categoryLabel(category)
  return label ? (
    <Badge variant="outline">
      <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor }} />
      {label}
    </Badge>
  ) : null
}
