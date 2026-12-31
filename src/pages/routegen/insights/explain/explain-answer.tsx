import { create } from '@bufbuild/protobuf'
import { msg } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { Exclusion, type Finding } from '@/api/genproto/shared/findings/v1/findings_pb'
import {
  BreakdownSchema,
  type EventQuery,
  type Granularity,
  type InsightQuerySpec,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import ProjectLink from '@/components/project-link'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import type { NoteDraft } from '@/data/annotations.atoms'
import { BREAKDOWN_RESPONSE_LIMIT } from '@/hooks/use-filter-query-params'
import { chartEntry, chartHref } from '@/lib/insights-link'
import { formatCount } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { LINK } from '../charts/annotation-note'
import type { ChartAnnotations } from '../charts/annotations-context'
import { noteTitle } from '../charts/note-text'
import { explainNote } from './explain-note'
import { NearbyNotes } from './explain-notes'
import { explainRequest, type Span } from './explain-request'
import { explainRows, type PropertyRows } from './explain-rows'
import {
  columnHeads,
  comparison,
  comparisonLines,
  formatAverage,
  hasMoved,
  headline,
  usualLine,
  weeksLeftOut,
} from './explain-words'
import { useExplain } from './use-explain'

const HEADINGS = {
  sources: msg`Where they came from`,
  pages: msg`Which pages they saw`,
  people: msg`Who they are`,
}

// A heading with its rows, or without any while they are on their way.
interface Group {
  key: string
  heading: string
  rows?: PropertyRows
}

const WAITING = Object.entries(HEADINGS).map(([key, heading]) => ({ key, heading }))

interface Asked {
  spec: InsightQuerySpec
  event: EventQuery
  granularity: Granularity
  span: Span
  // range is what a value's chart opens over.
  chart: Pick<ChartAnnotations, 'timeZone' | 'range' | 'notes' | 'prefs'>
  onOpenNote: (id: string) => void
  // Left out where the answer can't become a note.
  onSaveNote?: (note: NoteDraft) => void
}

// Asks about part of a chart of one event.
export function ExplainAnswer(asked: Asked) {
  const { spec, event, granularity, span } = asked
  return <FoundAnswer {...asked} found={useExplain(explainRequest(spec, event, granularity, span))} />
}

// What the server found about part of a chart of one event, or about the days of a note on it: how it compares with
// earlier weeks, and what changed.
export function FoundAnswer({
  spec,
  event,
  granularity,
  span,
  found: { answer, retry },
  annotationId,
  chart: { timeZone, range, notes, prefs },
  onOpenNote,
  onSaveNote,
}: Asked & { found: ReturnType<typeof useExplain>; annotationId?: string }) {
  const [expanded, setExpanded] = useState(false)
  const finding = answer && 'finding' in answer ? answer.finding : undefined
  const refusal = answer && 'refused' in answer ? answer : undefined
  const rows = useMemo(() => finding && explainRows(finding), [finding])

  // Insights with the chart split by a property, where it has all of the chart's controls.
  const splitBy = (property: string) => {
    const split = {
      ...spec,
      events: [event],
      formulas: [],
      breakdowns: [create(BreakdownSchema, { property })],
      breakdownLimit: BREAKDOWN_RESPONSE_LIMIT,
    }
    return chartHref(split, range, granularity)
  }

  const groups = (): Group[] => {
    if (!rows) return refusal ? [] : WAITING.map(({ key, heading }) => ({ key, heading: i18n._(heading) }))
    if (expanded) return rows.all.map(each => ({ key: each.property, heading: each.name, rows: each }))
    // Nothing to point at, so no heading asks for a look.
    if (finding?.observed?.usual || rows.same) return []
    return rows.groups.map(({ heading, rows }) => ({ key: heading, heading: i18n._(HEADINGS[heading]), rows }))
  }

  const lines = comparisonLines(span, granularity, timeZone)
  return (
    <>
      {/* No lower than while it waited, also with a line fewer, so that the rows under it stay. A refusal has none. */}
      <div aria-live="polite" className={cn('flex flex-col gap-1', !refusal && (lines > 1 ? 'min-h-22' : 'min-h-17'))}>
        {finding ? <Summary finding={finding} same={rows?.same === true} timeZone={timeZone} /> : null}
        {refusal ? <p>{refusal.refused}</p> : null}
        {answer ? null : <WaitingSummary lines={lines} />}
      </div>
      {refusal && !refusal.final ? (
        <Button variant="outline" size="sm" className="self-start" onClick={retry}>
          <Trans>Try again</Trans>
        </Button>
      ) : null}
      <Changes heads={finding ? columnHeads(finding, timeZone) : []} groups={groups()} hrefOf={splitBy} />
      {finding ? <SmallPrint finding={finding} notes={notes} timeZone={timeZone} /> : null}
      {rows && rows.all.length > 0 ? (
        <Button
          variant="ghost"
          size="xs"
          className="-mt-2 -ml-2 self-start text-muted-foreground hover:bg-foreground/5 dark:hover:bg-foreground/5"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Trans>Show less</Trans> : <Trans>Show more</Trans>}
        </Button>
      ) : null}
      {finding ? (
        <NearbyNotes
          finding={finding}
          notes={notes}
          prefs={prefs}
          // Without any rows there is no "Show more" to press.
          all={expanded || rows?.all.length === 0}
          timeZone={timeZone}
          askedOn={annotationId}
          onOpen={onOpenNote}
        />
      ) : null}
      {finding && onSaveNote && hasMoved(finding) ? (
        // In sight however long the answer is, over the padding of what scrolls it.
        <div className="sticky -bottom-4 -mx-4 mt-auto -mb-4 rounded-b-lg border-t bg-popover px-2 py-2">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:bg-foreground/5 dark:hover:bg-foreground/5"
            onClick={() => onSaveNote(explainNote(finding, { spec, event, timeZone }))}
          >
            <Trans>Save as note</Trans>
          </Button>
        </div>
      ) : null}
    </>
  )
}

function Summary({ finding, same, timeZone }: { finding: Finding; same: boolean; timeZone: string }) {
  const under = [usualLine(finding), comparison(finding, timeZone)].filter(line => line !== undefined)
  return (
    <>
      <p className="leading-5">{headline(finding)}</p>
      {under.map(line => (
        <p key={line} className="text-[13px] leading-5 text-muted-foreground">
          {line}
        </p>
      ))}
      {same && !finding.observed?.usual ? (
        <p className="text-[13px] leading-5 text-muted-foreground">
          <Trans>About the same everywhere: no source, page or group of people stands out.</Trans>
        </p>
      ) : null}
    </>
  )
}

// As tall as what it stands in for, so that the rows under it stay where they are.
const WaitingSummary = ({ lines }: { lines: number }) => (
  <>
    <WaitingLine width="w-52" />
    <WaitingLine width="w-32" />
    <span className="flex flex-col">
      <WaitingLine width="w-72" />
      {lines > 1 ? <WaitingLine width="w-36" /> : null}
    </span>
  </>
)

const WaitingLine = ({ width }: { width: string }) => (
  <span className="flex h-5 items-center">
    <Skeleton className={cn('h-3.5', width)} />
  </span>
)

// What else to know about the count. Only some findings have any, so it goes under the rows, which it would push down.
function SmallPrint({
  finding,
  notes,
  timeZone,
}: {
  finding: Finding
  notes: ChartAnnotations['notes']
  timeZone: string
}) {
  const weeks = weeksLeftOut(finding, timeZone)
  if (weeks.length === 0 && !finding.filling) return null
  return (
    <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
      {finding.filling ? (
        <li>
          <Trans>Events can still come in late, so this may rise.</Trans>
        </li>
      ) : null}
      {weeks.map(({ when, why, count, annotationId }) => {
        const note = notes.find(({ id }) => id === annotationId)
        const title = note && noteTitle(note)
        const howMany = formatCount(count)
        return (
          <li key={when}>
            {why === Exclusion.NO_DATA_YET ? <Trans>{when} and before: not tracked yet.</Trans> : null}
            {why === Exclusion.UNUSUAL ? (
              <Trans>
                {when} doesn’t count: {howMany} is far from the other weeks.
              </Trans>
            ) : null}
            {why === Exclusion.NOTE && title ? (
              <Trans>
                {when} doesn’t count: the note “<span translate="no">{title}</span>” marks it as unusual.
              </Trans>
            ) : null}
            {why === Exclusion.NOTE && !title ? <Trans>{when} doesn’t count: a note marks it as unusual.</Trans> : null}
          </li>
        )
      })}
    </ul>
  )
}

const ROW = 'border-b border-border/50'
const NUMBER = 'py-1.5 pl-4 text-right whitespace-nowrap tabular-nums'

// How many each value has, beside how many the weeks before had. The rows of people overlap, so nothing adds them up.
function Changes({
  heads,
  groups,
  hrefOf,
}: {
  heads: string[]
  groups: Group[]
  hrefOf: (property: string) => string | undefined
}) {
  if (groups.length === 0) return null
  return (
    <table className="w-full text-[13px] leading-5">
      <thead>
        {/* Room for two lines of heads, before they are here too. */}
        <tr className="h-8 text-xs leading-4 text-muted-foreground">
          <th scope="col" className="w-full">
            <span className="sr-only">
              <Trans>Value</Trans>
            </span>
          </th>
          {heads.map(head => (
            <th key={head} scope="col" className="min-w-22 pl-4 text-right align-bottom font-medium">
              {head}
            </th>
          ))}
        </tr>
      </thead>
      {groups.map(({ key, heading, rows }) => (
        <tbody key={key}>
          <tr>
            <th
              scope="rowgroup"
              colSpan={heads.length + 1}
              className="pt-3 pb-1 text-left text-xs font-medium tracking-wider text-muted-foreground uppercase"
            >
              {heading}
            </th>
          </tr>
          {rows ? <Rows rows={rows} href={hrefOf(rows.property)} /> : <WaitingRows />}
        </tbody>
      ))}
    </table>
  )
}

function Rows({ rows: { name, values }, href }: { rows: PropertyRows; href: string | undefined }) {
  return values.map(({ value, label, count, baseline }) => {
    // The empty value's name is ours.
    const named = { title: `${name}: ${label}`, translate: value ? ('no' as const) : undefined, children: label }
    return (
      <tr key={value} className={cn(ROW, 'transition-colors hover:bg-muted/40')}>
        <th scope="row" className="max-w-0 py-1.5 text-left font-normal">
          {href ? (
            <ProjectLink href={href} state={chartEntry()} className={cn(LINK, 'block truncate')} {...named} />
          ) : (
            <span className="block truncate" {...named} />
          )}
        </th>
        <td className={NUMBER}>{formatCount(count)}</td>
        {baseline === undefined ? null : (
          <td className={cn(NUMBER, 'text-muted-foreground')}>{formatAverage(baseline)}</td>
        )}
      </tr>
    )
  })
}

const WaitingRows = () =>
  ['w-24', 'w-16', 'w-20'].map(width => (
    <tr key={width} aria-hidden className={ROW}>
      <td className="py-1.5">
        <span className="flex h-5 items-center">
          <Skeleton className={cn('h-3.5', width)} />
        </span>
      </td>
    </tr>
  ))
