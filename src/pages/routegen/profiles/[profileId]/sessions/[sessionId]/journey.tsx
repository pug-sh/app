import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Globe } from 'lucide-react'
import { type CSSProperties, type ReactNode, useState } from 'react'
import { Hero } from '@/components/event-cards/hero-views'
import type { CardHero } from '@/components/event-cards/heroes'
import { EventPeek } from '@/components/event-cards/peek'
import { propertiesCard } from '@/components/event-cards/sections'
import { InlineEventProps } from '@/components/inline-event-props'
import { PassiveWord } from '@/components/passive-word'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDuration, replayClock } from '@/lib/duration'
import { getSeriesColor, seriesInk } from '@/lib/event-colors'
import { withoutPassiveMark } from '@/lib/passive-events'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import { resolveInlineProps } from '@/lib/well-known-events'
import { AssistantName } from '../../_assistant'
import type { Step } from './fold'
import type { Chapter, Row, WayIn } from './story'

// A long chapter shows this many steps before "Show N more".
const STEPS_SHOWN = 24

// The drawings were made for the hover cards, and paint the popover colour into their holes, rings and cut-outs. The
// token mapping is `@theme inline`, so pointing `--popover` at the page's ground on a wrapper reaches every one of them.
const ON_PAGE = { '--popover': 'var(--background)' } as CSSProperties

const Drawing = ({ hero, accent }: { hero: CardHero; accent: string }) => (
  <div style={ON_PAGE}>
    <Hero hero={hero} accent={accent} />
  </div>
)

const Clock = ({ at }: { at: number }) => <span className="tabular-nums">{replayClock(at)}</span>

// ── Rows ──

// Every row is a marker column on the rail, then its body. A body's lead (a chapter's header, a marker's drawing, a
// break's line) is one width in every row, so the clocks after it line up.
const Lead = ({ children }: { children: ReactNode }) => <div className="w-full max-w-md">{children}</div>

const Meta = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">{children}</div>
)

const WayInLines = ({ wayIn: { channel, source, campaign } }: { wayIn: WayIn }) => (
  <>
    {channel && <span>{channel}</span>}
    {(source || campaign) && (
      <span>
        {source && t`from ${source}`}
        {source && campaign && ' · '}
        {campaign && <span translate="no">{campaign}</span>}
      </span>
    )}
  </>
)

type Assistant = { name: string }

const ChapterRow = ({ number, chapter, assistant }: { number: number; chapter: Chapter; assistant?: Assistant }) => {
  const [showAll, setShowAll] = useState(false)
  const { from } = chapter
  const duration = chapter.duration !== undefined && formatDuration(chapter.duration)
  const openedAt = chapter.openedAt !== undefined && replayClock(chapter.openedAt)
  const accent = getSeriesColor(chapter.kind).dot
  return (
    <li className="relative flex gap-3">
      <div className="flex w-6 shrink-0 justify-center">
        <span className="flex size-6 items-center justify-center rounded-full border border-border bg-background text-xs tabular-nums text-muted-foreground dark:border-foreground/15">
          {number}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-2 print:break-inside-avoid print:break-after-avoid">
          <Lead>
            {chapter.back && (
              <p className="mb-1.5 text-xs text-muted-foreground">
                <Trans>Back on</Trans>
              </p>
            )}
            {chapter.hero ? (
              <Drawing hero={chapter.hero} accent={accent} />
            ) : assistant ? (
              <AssistantName name={assistant.name} className="pt-0.5 text-sm" />
            ) : (
              <p className="pt-0.5 text-sm text-muted-foreground">
                <Trans>No page or screen recorded</Trans>
              </p>
            )}
          </Lead>
          <Meta>
            <Clock at={chapter.start} />
            {duration && <span>{t`${duration} here`}</span>}
            {chapter.views > 1 && (
              <span>{plural(chapter.views, { one: 'viewed # time', other: 'viewed # times' })}</span>
            )}
            {openedAt && <span>{t`opened in a new tab at ${openedAt}`}</span>}
            {chapter.wayIn && <WayInLines wayIn={chapter.wayIn} />}
            {from && <span>{t`from ${from}`}</span>}
          </Meta>
        </div>
        <StepTiles
          steps={chapter.steps}
          firstStep={chapter.firstStep}
          showAll={showAll}
          onShowAll={() => setShowAll(true)}
        />
      </div>
    </li>
  )
}

// A point on the rail between chapters: an install, the first open, a notification tapped to come in, a passive event
// with no page open, or a session that ends with the app away.
const MarkerRow = ({
  at,
  kind,
  hero,
  passive,
  children,
}: {
  at: number
  kind: string
  hero?: CardHero
  passive?: boolean
  children?: ReactNode
}) => {
  const accent = getSeriesColor(kind).dot
  return (
    <li className="relative flex gap-3 print:break-inside-avoid">
      <div className="flex w-6 shrink-0 justify-center pt-2">
        <span className="size-2.5 rounded-full ring-4 ring-background" style={{ backgroundColor: accent }} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
          <Lead>{hero ? <Drawing hero={hero} accent={accent} /> : <KindBadge kind={kind} />}</Lead>
          <Meta>
            <Clock at={at} />
            {passive && <PassiveWord />}
          </Meta>
        </div>
        {children}
      </div>
    </li>
  )
}

type Away = Extract<Row, { type: 'away' }>

// A trip out of the app: a dashed stretch of rail, holding what arrived meanwhile. One that never came back ends the
// session as a marker.
const AwayRow = ({ row }: { row: Away }) => {
  const [showAll, setShowAll] = useState(false)
  const tiles = (
    <StepTiles steps={row.steps} firstStep={row.firstStep} showAll={showAll} onShowAll={() => setShowAll(true)} />
  )
  if (row.duration === undefined)
    return (
      <MarkerRow at={row.at} kind={row.kind} hero={row.hero}>
        {tiles}
      </MarkerRow>
    )
  const duration = formatDuration(row.duration)
  return (
    <li className="group/away relative flex gap-3">
      {/* Over the rail from the row before to the row after, through the gaps between them. */}
      <div aria-hidden className="relative w-6 shrink-0">
        <span className="absolute -top-6 -bottom-6 left-2.5 w-[3px] bg-background group-first/away:top-0 group-last/away:bottom-0" />
        <span className="absolute -top-6 -bottom-6 left-2.75 w-px border-l border-dashed border-border group-first/away:top-0 group-last/away:bottom-0 dark:border-foreground/15" />
      </div>
      <div className="min-w-0 flex-1 py-1">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-1 print:break-inside-avoid print:break-after-avoid">
          <Lead>
            <p className="text-xs text-muted-foreground">{t`Away from the app for ${duration}`}</p>
          </Lead>
          <Meta>
            <Clock at={row.at} />
          </Meta>
        </div>
        {tiles}
      </div>
    </li>
  )
}

// A change of site, in a session that crosses several (drawn as SectionHeader is).
const SiteRow = ({ host }: { host: string }) => (
  <li className="relative flex items-center gap-3 print:break-after-avoid">
    <div className="flex w-6 shrink-0 justify-center">
      <span className="bg-background py-1">
        <Globe className="size-3.5 text-muted-foreground" />
      </span>
    </div>
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span translate="no" className="truncate text-xs font-medium text-muted-foreground">
        {host}
      </span>
      <div className="h-px flex-1 bg-border" />
    </div>
  </li>
)

// ── Steps ──

const KindBadge = ({ kind }: { kind: string }) => {
  const colors = getSeriesColor(kind)
  return (
    <Badge
      variant="secondary"
      className="min-w-0 shrink"
      style={{ backgroundColor: colors.fill, color: seriesInk(colors) }}
    >
      <span translate="no" className="truncate">
        {kind}
      </span>
    </Badge>
  )
}

const StepTile = ({ step, number }: { step: Step; number: number }) => {
  const { event } = step
  const accent = getSeriesColor(event.kind).dot
  const hero = propertiesCard(event.kind, event.customProperties, event.autoProperties).hero
  const inline = hero ? undefined : resolveInlineProps(event.kind, event.customProperties, event.autoProperties)
  const valued = inline && (inline.headline || inline.headlinePairs.length > 0 || inline.props.length > 0)
  return (
    <div className={cn('group relative w-60 max-w-full rounded-lg p-3 print:break-inside-avoid', TILE_SURFACE)}>
      <div className="flex items-center gap-2">
        <span className="text-xs tabular-nums text-faint">{number}</span>
        <KindBadge kind={event.kind} />
        {step.count > 1 && <span className="text-xs tabular-nums text-muted-foreground">×{step.count}</span>}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          <Clock at={step.at} />
        </span>
      </div>
      {step.newTab && (
        <p className="mt-1 text-xs text-muted-foreground">
          <Trans>Opened in a new tab</Trans>
        </p>
      )}
      {event.passive && (
        <p className="mt-1">
          <PassiveWord />
        </p>
      )}
      {hero && (
        <div className="mt-2.5">
          <Drawing hero={hero} accent={accent} />
        </div>
      )}
      {inline && valued && (
        <div className="mt-2 min-w-0">
          <InlineEventProps {...inline} />
        </div>
      )}
      <span className="absolute right-1.5 bottom-1.5 print:hidden">
        <EventPeek event={withoutPassiveMark(event)} />
      </span>
    </div>
  )
}

const StepTiles = ({
  steps,
  firstStep,
  showAll,
  onShowAll,
}: {
  steps: Step[]
  firstStep: number
  showAll: boolean
  onShowAll: () => void
}) => {
  if (steps.length === 0) return null
  const shown = showAll ? steps : steps.slice(0, STEPS_SHOWN)
  const hidden = steps.length - shown.length
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {shown.map((step, i) => (
        <StepTile key={step.key} step={step} number={firstStep + i} />
      ))}
      {hidden > 0 && (
        <>
          <button
            type="button"
            className="self-center px-2 text-xs text-link hover:underline underline-offset-4 print:hidden"
            onClick={onShowAll}
          >
            {t`Show ${hidden} more`}
          </button>
          <p className="hidden self-center px-2 text-xs text-muted-foreground print:block">
            {plural(hidden, { one: '# more step not shown', other: '# more steps not shown' })}
          </p>
        </>
      )}
    </div>
  )
}

// ── View ──

// A long session is drawn in batches of about this many steps, so a slow machine never lays out thousands of drawings in
// one go: on a CPU four times slower than a current laptop's, 5,000 took four seconds, and 1,000 under one, as long as
// the page took to draw the 1,000 events it showed before Journey.
const STEPS_PER_BATCH = 1000

// What a row costs to draw: the steps it shows before its own "Show N more", and its own line.
const weightOf = (row: Row) => {
  if (row.type === 'chapter') return Math.min(row.chapter.steps.length, STEPS_SHOWN) + 1
  if (row.type === 'away') return Math.min(row.steps.length, STEPS_SHOWN) + 1
  return 1
}

// Where the first `batches` batches end. Each takes rows while they fit, and at least one, and leaves a change of site
// for the next, with the chapter it heads.
const batchesEnd = (rows: Row[], batches: number) => {
  let end = 0
  for (let batch = 0; batch < batches && end < rows.length; batch++) {
    const from = end
    let weight = 0
    while (end < rows.length && (end === from || weight + weightOf(rows[end]) <= STEPS_PER_BATCH)) {
      weight += weightOf(rows[end])
      end += 1
    }
    while (end > from + 1 && rows[end - 1].type === 'site') end -= 1
  }
  return end
}

const RAIL =
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
  'relative space-y-6 before:absolute before:top-3 before:bottom-0 before:left-2.75 before:w-px before:bg-border dark:before:bg-foreground/15'

// A few chapters in grey, while the session's own are on the way.
export const JourneySkeleton = () => (
  <div role="status" aria-label={t`Loading session`} className={RAIL}>
    {[2, 3, 1].map((steps, chapter) => (
      <div key={chapter} className="relative flex gap-3">
        <div className="size-6 shrink-0 rounded-full border border-border bg-background dark:border-foreground/15" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
            <Lead>
              <div className="flex items-center gap-3">
                <Skeleton className="h-9 w-14 bg-muted-foreground/15" />
                <Skeleton className="h-3 w-32 bg-muted-foreground/15" />
              </div>
              <Skeleton className="mt-2 h-6 bg-muted-foreground/15" />
            </Lead>
            <Skeleton className="my-0.5 h-3 w-9 bg-muted-foreground/15" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {Array.from({ length: steps }, (_, step) => (
              <div key={step} className={cn('h-24 w-60 max-w-full rounded-lg p-3', TILE_SURFACE)}>
                <Skeleton className="h-5 w-28 rounded-full bg-muted-foreground/15" />
              </div>
            ))}
          </div>
        </div>
      </div>
    ))}
  </div>
)

// A session read as chapters on a rail, oldest first: each page or screen with what happened there as steps, and the
// app's comings and goings and changes of site between them.
export const JourneyView = ({ rows, assistant }: { rows: Row[]; assistant?: Assistant }) => {
  const [batches, setBatches] = useState(1)
  const end = batchesEnd(rows, batches)
  return (
    <>
      <ol className={RAIL}>
        {rows.slice(0, end).map(row => {
          switch (row.type) {
            case 'chapter':
              return <ChapterRow key={row.key} number={row.number} chapter={row.chapter} assistant={assistant} />
            case 'site':
              return <SiteRow key={row.key} host={row.host} />
            case 'marker':
              return <MarkerRow key={row.key} at={row.at} kind={row.kind} hero={row.hero} passive={row.event.passive} />
            case 'away':
              return <AwayRow key={row.key} row={row} />
          }
        })}
      </ol>
      {end < rows.length && (
        <>
          <div className="my-4 print:hidden">
            <Button variant="outline" size="sm" className="w-full" onClick={() => setBatches(count => count + 1)}>
              <Trans>Show more steps</Trans>
            </Button>
          </div>
          <p className="my-4 hidden text-xs text-muted-foreground print:block">
            <Trans>The rest of this session isn't shown</Trans>
          </p>
        </>
      )}
    </>
  )
}
