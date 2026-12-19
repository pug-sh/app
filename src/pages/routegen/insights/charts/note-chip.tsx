import { useAtomValue } from 'jotai'
import { Check } from 'lucide-react'
import { type Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { FaviconImg, useFavicon } from '@/components/domain-favicon'
import { TwemojiImg } from '@/components/twemoji-img'
import { Badge } from '@/components/ui/badge'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { fadedColor } from '@/lib/event-colors'
import { categoryColor, categoryLabel, noteEmoji } from '@/lib/note-categories'
import { cn } from '@/lib/utils'
import { iconSite } from './note-text'
import { CHIP_ICON, CHIP_SIZE } from './rail-layout'

// A category's color, drawn again when the theme changes: it is no CSS variable, and the rail's chips are memoized.
export const useCategoryColor = (category: Category, muted = false) => {
  useAtomValue(themeRevisionAtom)
  const color = categoryColor(category)
  return muted ? fadedColor(color) : color
}

type Marked = Pick<Annotation, 'emoji' | 'category' | 'origin'> & { uri?: string }

// A note's icon wherever it shows: the emoji someone picked, or else the icon of the site it links to, or else its
// category's emoji.
export function NoteIcon({ note, size, className }: { note: Marked; size: number; className?: string }) {
  const favicon = useFavicon(note.emoji ? undefined : iconSite(note.uri ?? ''))
  if (favicon) return <FaviconImg src={favicon} size={size} className={className} />
  return <TwemojiImg emoji={noteEmoji(note)} size={size} className={className} />
}

// A note's mark wherever it shows: its icon, fainter when muted.
export function NoteChip({ note, muted }: { note: Marked; muted?: boolean }) {
  return (
    <span
      data-chip-face
      className="flex shrink-0 items-center justify-center"
      style={{ width: CHIP_SIZE, height: CHIP_SIZE }}
    >
      <NoteIcon note={note} size={CHIP_ICON} className={muted ? 'opacity-60' : undefined} />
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

// A note's category, by name and color. Nothing for a note without one.
export function CategoryBadge({ category }: { category: Category }) {
  const label = categoryLabel(category)
  return label ? (
    <Badge variant="outline">
      <CategoryDot category={category} />
      {label}
    </Badge>
  ) : null
}
