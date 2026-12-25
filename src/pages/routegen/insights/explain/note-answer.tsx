import { Trans } from '@lingui/react/macro'
import { ArrowLeft } from 'lucide-react'
import { Granularity, type InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Button } from '@/components/ui/button'
import { showsNote } from '@/data/notes-prefs.atoms'
import { withWeekBefore } from '@/lib/insights-link'
import type { ChartAnnotations } from '../charts/annotations-context'
import { chartFigure } from '../charts/chart-figure'
import { ExplainAnswer } from './explain-answer'
import { explainableEvents, type Span } from './explain-request'
import { spanTitle } from './explain-words'

// Says what changed in the days after a note, on a chart of one event. It takes the note's place in the drawer, which
// goes on by the note's name: so its own heading is no title of a popup.
export function NoteAnswer({
  annotationId,
  chart,
  span,
  annotations: { figure, notes, prefs, timeZone },
  onBack,
  onOpenNote,
}: {
  annotationId: string
  chart: InsightQuerySpec
  span: Span
  annotations: Pick<ChartAnnotations, 'figure' | 'notes' | 'prefs' | 'timeZone'>
  onBack: () => void
  onOpenNote: (id: string) => void
}) {
  const { name, translate } = chartFigure(chart, figure)
  // The drawer has every note, those that the charts leave out too. A link can open one of these, whose answer is about it.
  const shown = notes.filter(note => note.id === annotationId || showsNote(note, prefs))
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        className="-ml-2 self-start text-muted-foreground hover:bg-foreground/5 dark:hover:bg-foreground/5"
        onClick={onBack}
      >
        <ArrowLeft aria-hidden />
        <Trans>Back to the note</Trans>
      </Button>
      <div className="pr-8">
        <h3 className="font-heading text-sm">{spanTitle(span, Granularity.DAY, timeZone)}</h3>
        <p translate={translate} className="truncate text-xs text-muted-foreground" title={name}>
          {name}
        </p>
      </div>
      <ExplainAnswer
        spec={chart}
        event={explainableEvents(chart)[0]}
        granularity={Granularity.DAY}
        span={span}
        annotationId={annotationId}
        chart={{ timeZone, notes: shown, prefs, range: withWeekBefore(span, timeZone) }}
        onOpenNote={onOpenNote}
      />
    </>
  )
}
