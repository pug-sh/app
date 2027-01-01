import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { formatCount, formatWholeSpan, sentenceGap } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { showsEnds } from './charts/path-marks'
import { SankeyChart } from './charts/sankey-chart'
import { StillCountingLine } from './charts/still-counting-line'
import { type PathFigures, partOf, type SankeyGraph, sankeyIncompleteReason } from './user-flow'

/** What of the chart can be changed right there: which of the two sides it shows, and the steps it leaves out. */
export type PathEdits = {
  didNotArrive: boolean
  onSideChange: (didNotArrive: boolean) => void
  // Not there when there are as many as a chart can leave out.
  onLeaveOut?: (name: string) => void
}

// Those who got to the second event and those who didn't. One answer has the number of both.
const Sides = ({ path: { total, arrived = 0 }, edits }: { path: PathFigures; edits: PathEdits }) => {
  const sides = [
    { didNotArrive: false, name: t`Got there`, people: arrived },
    { didNotArrive: true, name: t`Didn't`, people: total - arrived },
  ]
  return (
    <div role="group" aria-label={t`Whose paths`} className="mb-3 inline-flex rounded-lg border border-border p-0.5">
      {sides.map(({ didNotArrive, name, people }) => {
        const isShown = didNotArrive === edits.didNotArrive
        return (
          <button
            key={name}
            type="button"
            aria-pressed={isShown}
            onClick={() => !isShown && edits.onSideChange(didNotArrive)}
            className={cn(
              'rounded-md px-3 py-1 text-xs font-medium transition-colors',
              isShown ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {name} {/* Keyed by its numbers, since a page translator keeps those of the answer before. */}
            <span key={`${people} ${total}`} className="font-normal tabular-nums">
              {formatCount(people)} · {partOf(people, total)}
            </span>
          </button>
        )
      })}
    </div>
  )
}

// A tile has no switch, so it says which side it shows.
const SideLine = ({ path: { didNotArrive, drawn, total } }: { path: PathFigures }) => {
  const share = <span className="text-foreground">{partOf(drawn, total)}</span>
  const people = formatCount(drawn)
  const all = formatCount(total)
  return (
    // Keyed as the numbers above.
    <p key={[didNotArrive, people, all].join()} className="mb-1 shrink-0 text-xs text-muted-foreground tabular-nums">
      {didNotArrive ? (
        <Trans>
          {share} didn't get there: {people} of {all}
        </Trans>
      ) : (
        <Trans>
          {share} got there: {people} of {all}
        </Trans>
      )}
    </p>
  )
}

const greyMeans = ({ form, within }: PathFigures) => {
  if (form === 'start') return t`Grey: the visit ended there.`
  if (within === undefined) {
    return form === 'before' ? t`Grey: nothing before it in that visit.` : t`Grey: nothing after it in that visit.`
  }
  const span = formatWholeSpan(within)
  return form === 'before' ? t`Grey: nothing before it within ${span}.` : t`Grey: nothing after it within ${span}.`
}

const WhoCounts = ({ path: { form, didNotArrive, total, ...path } }: { path: PathFigures }) => {
  if (form === 'start') {
    return plural(total, { one: 'The first steps of # visit.', other: 'The first steps of # visits.' })
  }
  const from = <span translate="no">{path.from ?? path.to}</span>
  if (form !== 'between' || didNotArrive) {
    return <Trans>Each person counts once, with the first {from} in these dates.</Trans>
  }
  const to = <span translate="no">{path.to}</span>
  return (
    <Trans>
      Each person counts once, with the first {from} in these dates that led to {to}.
    </Trans>
  )
}

// Who counts, what grey means, and who can still change it.
const Caption = ({ path, hasEnds, hasSkippers }: { path: PathFigures; hasEnds: boolean; hasSkippers: boolean }) => {
  const { form, didNotArrive, pending } = path
  const areThere = form === 'between' && !didNotArrive
  const grey = hasEnds && greyMeans(path)
  const stillOpen =
    pending > 0 &&
    !areThere &&
    plural(pending, { one: '# of them still has time.', other: '# of them still have time.' })
  return (
    // Keyed by what can change in it, as the numbers above.
    <p key={[path.total, areThere, hasSkippers, grey, stillOpen].join()} className="mt-2 text-xs text-muted-foreground">
      <WhoCounts path={path} />
      {hasSkippers ? (
        <>
          {sentenceGap()}
          {t`This also counts people who skipped the funnel's earlier steps.`}
        </>
      ) : null}
      {grey ? (
        <>
          {sentenceGap()}
          {grey}
        </>
      ) : null}
      {stillOpen ? (
        <>
          {sentenceGap()}
          {stillOpen}
        </>
      ) : null}
    </p>
  )
}

/**
 * What people did after an event, before one, between two or from the start of a visit: the chart, whose paths it shows
 * and what it counts.
 */
export const PathContent = ({
  flow,
  path,
  compact,
  timeZone,
  edits,
  hasSkippers = false,
  pending,
}: {
  flow: SankeyGraph
  path: PathFigures
  compact: boolean
  timeZone: string
  // Without it, a line says which side this is.
  edits?: PathEdits
  // Whether the funnel that led here doesn't count all of these people.
  hasSkippers?: boolean
  // In place of the words of an empty answer that is an earlier question's. A chart stays up until the next one.
  pending?: ReactNode
}) => {
  const { form, didNotArrive, drawn, finalTime } = path
  // What was asked for is still on its way.
  const isOther = edits !== undefined && form === 'between' && edits.didNotArrive !== didNotArrive
  const degraded = sankeyIncompleteReason(flow)

  const chart = () => {
    if (drawn === 0) {
      if (pending) return pending
      return (
        <p
          className={cn(
            'flex items-center justify-center text-sm text-muted-foreground',
            compact ? 'min-h-32 flex-1' : 'h-48',
          )}
        >
          {didNotArrive ? t`Everybody got there` : t`Nobody got there`}
        </p>
      )
    }
    return (
      <>
        <SankeyChart
          data={flow}
          className={compact ? 'min-h-[120px] w-full flex-1' : undefined}
          onLeaveOut={edits?.onLeaveOut}
        />
        {degraded ? <p className="mt-2 text-xs text-muted-foreground">{degraded}</p> : null}
        {compact ? null : <Caption path={path} hasEnds={showsEnds(flow.nodes, path)} hasSkippers={hasSkippers} />}
      </>
    )
  }

  return (
    <div className={compact ? 'flex h-full min-h-0 flex-col' : undefined}>
      {finalTime ? <StillCountingLine until={finalTime} timeZone={timeZone} /> : null}
      {form === 'between' && edits ? <Sides path={path} edits={edits} /> : null}
      {form === 'between' && !edits ? <SideLine path={path} /> : null}
      <div
        aria-busy={isOther}
        className={cn('transition-opacity', isOther && 'opacity-50', compact && 'flex min-h-0 flex-1 flex-col')}
      >
        {chart()}
      </div>
    </div>
  )
}
