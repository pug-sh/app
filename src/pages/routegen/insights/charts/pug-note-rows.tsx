import { Fragment } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { LastRelease } from '@/components/last-release'
import { TwemojiText } from '@/components/twemoji-img'
import { sentenceGap } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { pugBody } from './pug-note'

// What pug counted for a note it wrote, to go under the note's title. Nothing for a person's note, or for one this
// build can't word. lines draws each row as a line of text: the chart's hover box cuts its notes by counting lines, and
// the browser counts none inside a grid.
export function PugNoteRows({
  note,
  timeZone,
  lines = false,
  className,
}: {
  note: Annotation
  timeZone: string
  lines?: boolean
  className?: string
}) {
  const { rows = [], closing, lastRelease } = pugBody(note, timeZone) ?? {}
  if (rows.length === 0 && !closing) return null

  const end = closing ? (
    <p className="wrap-anywhere">
      {closing}
      {lastRelease ? (
        <>
          {sentenceGap()}
          <LastRelease release={lastRelease} timeZone={timeZone} />
        </>
      ) : null}
    </p>
  ) : null
  if (lines) {
    return (
      <div className={cn('wrap-anywhere', className)}>
        {rows.map(({ label, value, translate, goal }) => (
          <p key={goal ?? label}>
            <span translate={goal ? 'no' : undefined} className="text-muted-foreground">
              <TwemojiText>{`${label}: `}</TwemojiText>
            </span>
            <span translate={translate}>
              <TwemojiText>{value}</TwemojiText>
            </span>
          </p>
        ))}
        {end}
      </div>
    )
  }
  return (
    <div className={cn('space-y-2', className)}>
      {/* A goal's name can be long, and leaves half of the room to what is said of it. */}
      <dl className="grid grid-cols-[fit-content(50%)_minmax(0,1fr)] gap-x-3 gap-y-1">
        {rows.map(({ label, value, translate, goal }) => (
          // A goal can have the name of another row.
          <Fragment key={goal ?? label}>
            <dt translate={goal ? 'no' : undefined} className="wrap-anywhere text-muted-foreground">
              <TwemojiText>{label}</TwemojiText>
            </dt>
            <dd translate={translate} className="wrap-anywhere">
              <TwemojiText>{value}</TwemojiText>
            </dd>
          </Fragment>
        ))}
      </dl>
      {end}
    </div>
  )
}
