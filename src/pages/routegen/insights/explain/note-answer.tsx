import { Trans } from '@lingui/react/macro'
import { ArrowLeft } from 'lucide-react'
import { Granularity, type InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Button } from '@/components/ui/button'
import { showsNote } from '@/data/notes-prefs.atoms'
import { withWeekBefore } from '@/lib/insights-link'
import type { ChartAnnotations } from '../charts/annotations-context'
import { chartFigure } from '../charts/chart-figure'
import { FoundAnswer } from './explain-answer'
import { explainableEvents, explainRequest, type Span } from './explain-request'
import { spanOf, spanTitle } from './explain-words'
import { useExplain } from './use-explain'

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
  const [event] = explainableEvents(chart)
  const found = useExplain(explainRequest(chart, event, Granularity.DAY, span, annotationId))
  // The server picks the days when it is asked. In the first week after a note there are more of them by then than the
  // numbers under it had, whose days span has.
  const { answer } = found
  const days = answer && 'finding' in answer ? spanOf(answer.finding) : span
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
        <h3 className="font-heading text-sm">{spanTitle(days, Granularity.DAY, timeZone)}</h3>
        <p translate={translate} className="truncate text-xs text-muted-foreground" title={name}>
          {name}
        </p>
      </div>
      <FoundAnswer
        spec={chart}
        event={event}
        granularity={Granularity.DAY}
        span={span}
        found={found}
        annotationId={annotationId}
        chart={{ timeZone, notes: shown, prefs, range: withWeekBefore(days, timeZone) }}
        onOpenNote={onOpenNote}
      />
    </>
  )
}
