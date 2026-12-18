import { atom, useAtomValue } from 'jotai'
import { StickyNote } from 'lucide-react'
import type { CSSProperties } from 'react'
import { type Annotation, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { cn } from '@/lib/utils'
import { linkedSite } from './annotation-note'
import { CHIP_ICON, CHIP_SIZE } from './rail-layout'
import { siteIconAtom } from './site-icon'

export const CHIP_FACE_CLASS =
  'flex shrink-0 items-center justify-center rounded-full border bg-background dark:border-foreground/15'

const NO_SITE = atom(null)

// A note's mark wherever it shows: the icon of the first site it links to, or a plain one. plain for a note the server
// has yet to take, whose text goes nowhere else until it has.
export function NoteChip({ note, plain, style }: { note: Annotation; plain?: boolean; style?: CSSProperties }) {
  const site = plain ? undefined : linkedSite(note.text)
  const siteIcon = useAtomValue(site ? siteIconAtom(site) : NO_SITE)
  return (
    <span data-chip-face className={CHIP_FACE_CLASS} style={{ width: CHIP_SIZE, height: CHIP_SIZE, ...style }}>
      {siteIcon ? (
        <img
          src={siteIcon}
          alt=""
          draggable={false}
          width={CHIP_ICON}
          height={CHIP_ICON}
          className="rounded-[3px] object-contain"
        />
      ) : (
        <StickyNote aria-hidden size={CHIP_ICON} className={cn(note.origin === Origin.BURST && 'text-warning')} />
      )}
    </span>
  )
}
