import { isFieldSet } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { TrendingUpDown } from 'lucide-react'
import { Fragment } from 'react'
import { type Annotation, ComparisonSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { annotationsRPCAtom } from '@/api/rpc'
import { TwemojiText } from '@/components/twemoji-img'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { filterNotes, type NotesPrefs } from '@/data/notes-prefs.atoms'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { formatList, sentenceGap } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { explainableEvents } from '../explain/explain-request'
import { spanOf } from '../explain/explain-words'
import { chartFigure, type GivenFigure } from './chart-figure'
import { fmtDay } from './helpers'
import { comparisonWords, hasOneFigure, isCount, isOneBucket, mayCompare } from './note-comparison'
import { noteTitle } from './note-text'
import type { Compared } from './notes-drawer-state'

// From a server too old to compare, and for a note that someone has just deleted. Neither is worth a word.
const NO_ANSWER = [Code.Unimplemented, Code.NotFound]

// How many of the other notes in the same days are named, before the rest are counted.
const NAMED = 2

interface Asked {
  note: Annotation
  chart: InsightQuerySpec
  // What the page calls the chart's figure, and how it prints it.
  figure?: GivenFigure
  // Which of the other notes in the same days it may name.
  prefs: NotesPrefs
  timeZone: string
  now: Date
  // Asks why the figure moved, on "Why did this move?". Only a count that isn't the usual one has that.
  onExplain: (compared: Compared) => void
}

// What the chart a note is open on had after it, beside the week before. Without a chart around it, that is the one the
// note was written on. Nothing where the two can't be compared, as on a chart of several events.
export function NoteComparisonRows({
  note,
  chart = note.chartQuery,
  now,
  ...rest
}: Omit<Asked, 'chart'> & { chart?: InsightQuerySpec }) {
  if (!chart || !hasOneFigure(chart) || !mayCompare(note, now)) return null
  return <Rows note={note} chart={chart} now={now} {...rest} />
}

function Rows({ note, chart, figure, prefs, timeZone, now, onExplain }: Asked) {
  const rpc = useAtomValue(annotationsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const { id, etag } = note
  const key = stringifyQueryKey({ headers, id, etag, chart })
  const { data, dataKey, error, retry } = useDebouncedQuery(
    key,
    async signal => {
      try {
        const { comparison } = await rpc.compare({ id, chartQuery: chart }, { headers, signal })
        return comparison ?? null
      } catch (err) {
        if (err instanceof ConnectError && NO_ANSWER.includes(err.code)) return null
        throw err
      }
    },
    { enabled: headers !== undefined, debounceMs: 0 },
  )
  // The last answer outlives a change of the note, which it isn't about.
  const comparison = dataKey === key ? data : undefined
  if (comparison === null) return null

  const { name, translate, format } = chartFigure(chart, figure)
  const words = comparison && comparisonWords(comparison, note, timeZone, format)
  const others = filterNotes(comparison?.annotations ?? [], prefs)
  const waits = !comparison && !error
  // The days after the note, where they have more or fewer than usual: the server says neither with no weeks to go by.
  const isJudged = comparison && isFieldSet(comparison, ComparisonSchema.field.usual)
  const moved = isJudged && !comparison.usual ? comparison.after : undefined
  return (
    <div aria-live="polite" aria-busy={waits} className="flex flex-col gap-1">
      <h3 className="font-medium wrap-anywhere">
        {words?.soFar ? (
          <Trans>
            <span translate={translate}>{name}</span> so far
          </Trans>
        ) : (
          <span translate={translate}>{name}</span>
        )}
      </h3>
      {waits ? <Waiting hasVerdict={isCount(chart)} isShort={isOneBucket(note, timeZone, now)} /> : null}
      {error ? (
        <>
          <p className="text-muted-foreground">
            <Trans>Couldn’t compare it with earlier weeks.</Trans>
          </p>
          <Button variant="outline" size="xs" className="self-start" onClick={retry}>
            <Trans>Try again</Trans>
          </Button>
        </>
      ) : null}
      {words ? (
        <>
          <dl className="grid w-fit grid-cols-[auto_auto] gap-x-3 gap-y-1">
            {words.rows.map(({ label, value }) => (
              <Fragment key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right tabular-nums">{value}</dd>
              </Fragment>
            ))}
          </dl>
          {words.closing.length > 0 ? <p>{words.closing.join(sentenceGap())}</p> : null}
        </>
      ) : null}
      {others.length > 0 ? <OtherNotes notes={others} timeZone={timeZone} /> : null}
      {moved && explainableEvents(chart).length > 0 ? (
        <Button
          variant="outline"
          size="xs"
          className="mt-1 self-start"
          onClick={() => onExplain({ chart, span: spanOf(moved) })}
        >
          <TrendingUpDown aria-hidden />
          <Trans>Why did this move?</Trans>
        </Button>
      ) : null}
    </div>
  )
}

// The lines most answers take: two rows, and for a count a sentence that wraps once, or a short one.
function Waiting({ hasVerdict, isShort }: { hasVerdict: boolean; isShort: boolean }) {
  return (
    <div aria-hidden className="flex flex-col gap-1">
      <WaitingLine className="w-36" />
      <WaitingLine className="w-32" />
      {hasVerdict ? (
        <div>
          <WaitingLine className="w-72" />
          {isShort ? null : <WaitingLine className="w-24" />}
        </div>
      ) : null}
    </div>
  )
}

function WaitingLine({ className }: { className: string }) {
  return (
    <div className="flex h-[1lh] items-center">
      <Skeleton className={cn('h-3 bg-muted-foreground/15', className)} />
    </div>
  )
}

// What else may have moved the figure.
function OtherNotes({ notes, timeZone }: { notes: Annotation[]; timeZone: string }) {
  const named = notes.slice(0, NAMED).map(note => {
    const title = noteTitle(note)
    const day = fmtDay(note.startTime ? timestampDate(note.startTime) : new Date(0), timeZone)
    return t`${title} (${day})`
  })
  const more = notes.length - named.length
  const list = formatList(more > 0 ? [...named, plural(more, { one: '# more', other: '# more' })] : named)
  return (
    <p className="line-clamp-3 text-muted-foreground">
      <Trans>
        Also in these days:{' '}
        <span translate="no">
          <TwemojiText>{list}</TwemojiText>
        </span>
        .
      </Trans>
    </p>
  )
}
