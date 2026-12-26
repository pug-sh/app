import { Popover } from '@base-ui/react/popover'
import { plural } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ArrowLeft, X } from 'lucide-react'
import { type ComponentProps, memo, type RefObject, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetClose, SheetContent } from '@/components/ui/sheet'
import type { NoteDraft } from '@/data/annotations.atoms'
import { useIsMobile } from '@/hooks/use-mobile'
import { type Bucket, cutToChart } from '../charts/annotation-buckets'
import type { ChartAnnotations } from '../charts/annotations-context'
import { NoteTitle } from '../charts/note-heading'
import { useKeptFocus } from '../charts/use-kept-focus'
import { ExplainAnswer } from './explain-answer'
import { namedEvents } from './explain-request'
import { spanTitle } from './explain-words'

type ExplainedChart = Pick<ChartAnnotations, 'chartQuery' | 'granularity' | 'timeZone' | 'range' | 'notes' | 'prefs'>

// Says what changed in part of a chart, beside it, or from the bottom of a phone. Rendered while closed too, or the sheet
// would open without its transition, with the last span until it has faded out.
export const ExplainPanel = memo(function ExplainPanel({
  chart,
  span,
  open,
  anchor,
  popup,
  returnFocus,
  onOpenNote,
  onSaveNote,
  onClose,
}: {
  chart: ExplainedChart
  span: Bucket | undefined
  open: boolean
  anchor: ComponentProps<typeof Popover.Positioner>['anchor']
  popup: RefObject<HTMLDivElement | null>
  // What gets the keyboard's focus once it closes, if anything does.
  returnFocus: () => HTMLElement | undefined
  onOpenNote: (id: string) => void
  // For whoever may write a note.
  onSaveNote?: (note: NoteDraft) => void
  onClose: () => void
}) {
  const onFocus = useKeptFocus(popup, open)
  // It keeps the shape it opened in, or it would ask again.
  const isMobile = useIsMobile()
  const [mobile, setMobile] = useState(isMobile)
  if (!open && mobile !== isMobile) setMobile(isMobile)

  const popupProps: Pick<ComponentProps<typeof Popover.Popup>, 'initialFocus' | 'finalFocus' | 'onFocus'> & {
    'data-pug-no-capture': true
  } = {
    'data-pug-no-capture': true,
    initialFocus: () => popup.current,
    // A mouse or a finger goes on from where it is.
    finalFocus: closedBy => (closedBy === 'keyboard' && returnFocus()) || false,
    onFocus,
  }
  const body = span ? (
    <Explained
      key={`${span.start.getTime()} ${span.end.getTime()}`}
      sheet={mobile}
      chart={chart}
      span={span}
      onOpenNote={onOpenNote}
      onSaveNote={onSaveNote}
    />
  ) : null

  if (mobile) {
    return (
      <Sheet open={open} onOpenChange={onClose}>
        <SheetContent
          ref={popup}
          side="bottom"
          // As tall as it gets from the start, so that it stays put as the answer lands. The two tokens are the notes
          // drawer's: a page's are fainter on a sheet than its own.
          className="outline-none data-[side=bottom]:h-[85dvh] [--foreground:var(--popover-foreground)] [--input:var(--border)]"
          // Its own says "Close" in every language.
          showCloseButton={false}
          {...popupProps}
        >
          {body}
          <SheetClose render={<Button variant="ghost" className="absolute top-3 right-3" size="icon-sm" />}>
            <X aria-hidden />
            <span className="sr-only">
              <Trans>Close</Trans>
            </span>
          </SheetClose>
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <Popover.Root open={open} onOpenChange={onClose}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'end' }}
          // The room a full answer takes, with the popup at its top. Sized by the popup itself, it would move up the
          // window as the answer lands.
          className="pointer-events-none isolate z-50 h-[min(48rem,var(--available-height))] print:hidden"
        >
          <Popover.Popup
            ref={popup}
            className="pointer-events-auto relative flex max-h-full w-104 origin-(--transform-origin) flex-col rounded-lg bg-popover text-sm text-popover-foreground shadow-md ring-1 ring-foreground/14 outline-none duration-100 [--foreground:var(--popover-foreground)] [--input:var(--border)] data-closed:pointer-events-none data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95"
            {...popupProps}
          >
            {body}
            <Popover.Close
              render={
                <Button variant="ghost" className="absolute top-3 right-3 dark:hover:bg-foreground/5" size="icon-sm" />
              }
            >
              <X aria-hidden />
              <span className="sr-only">
                <Trans>Close</Trans>
              </span>
            </Popover.Close>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
})

// One span of a chart, by the event it draws. Of several, the reader picks the one to ask about.
function Explained({
  sheet,
  chart,
  span,
  onOpenNote,
  onSaveNote,
}: {
  sheet: boolean
  chart: ExplainedChart
  span: Bucket
  onOpenNote: (id: string) => void
  onSaveNote?: (note: NoteDraft) => void
}) {
  const { chartQuery, granularity, timeZone, range } = chart
  const [picked, setPicked] = useState<string>()
  if (!chartQuery || granularity === undefined) return null

  const events = namedEvents(chartQuery)
  const several = events.length > 1
  const choice = several ? events.find(({ name }) => name === picked) : events[0]
  const asked = cutToChart(span, range)
  const count = events.length
  return (
    // A row that the keyboard moves on to scrolls clear of what stays at the bottom.
    <div className="flex min-h-0 flex-1 scroll-pb-14 flex-col gap-4 overflow-y-auto p-4">
      {several && choice ? (
        <Button
          variant="ghost"
          size="xs"
          className="-ml-2 self-start text-muted-foreground hover:bg-foreground/5 dark:hover:bg-foreground/5"
          onClick={() => setPicked(undefined)}
        >
          <ArrowLeft aria-hidden />
          <span>{plural(count, { other: 'Back to # events' })}</span>
        </Button>
      ) : null}
      <div className="pr-8">
        <NoteTitle sheet={sheet} className="font-normal">
          {spanTitle(asked, granularity, timeZone)}
        </NoteTitle>
        {several && choice ? (
          <p translate="no" className="truncate text-xs text-muted-foreground" title={choice.name}>
            {choice.name}
          </p>
        ) : null}
      </div>
      {choice ? (
        <ExplainAnswer
          spec={chartQuery}
          event={choice.event}
          granularity={granularity}
          span={asked}
          chart={chart}
          onOpenNote={onOpenNote}
          onSaveNote={onSaveNote}
        />
      ) : (
        <div className="flex flex-col gap-1">
          <p>
            <Trans>Which one?</Trans>
          </p>
          <ul className="-mx-2 flex flex-col">
            {events.map(({ name }) => (
              <li key={name}>
                <button
                  type="button"
                  translate="no"
                  className="w-full cursor-pointer truncate rounded-md px-2 py-1.5 text-left text-[13px] outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50"
                  title={name}
                  onClick={() => setPicked(name)}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
