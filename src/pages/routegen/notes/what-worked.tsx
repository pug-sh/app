import { timestampDate } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { MouseEvent } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { FaviconImg, NoFavicon, useFavicon } from '@/components/domain-favicon'
import SectionHeader from '@/components/section-header'
import { formatCount } from '@/lib/intl'
import { cn } from '@/lib/utils'
import type { ChartAnnotations } from '../insights/charts/annotations-context'
import { fmtDay } from '../insights/charts/helpers'
import { publicSite } from '../insights/charts/note-text'
import { firstRows, ShowMore } from './show-more'
import { type Surge, shareOf } from './surges'

const HEAD = cn('py-2 text-xs font-medium text-muted-foreground uppercase tracking-wider')
const ROW = cn(
  'cursor-pointer border-b border-border/50 transition-colors hover:bg-muted/40',
  // The keyboard's focus is on the name, and shows around all that a press opens. No ring: a table row can't have one.
  'has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring/50',
)
const FAINT = 'text-xs text-muted-foreground'

// The days a surge ran on. Its end is the first moment after it.
const daysOf = ({ startTime, endTime }: Annotation, timeZone: string) => {
  if (!startTime) return ''
  const start = timestampDate(startTime)
  const end = endTime ? timestampDate(endTime).getTime() - 1 : 0
  const first = fmtDay(start, timeZone)
  const last = fmtDay(new Date(Math.max(start.getTime(), end)), timeZone)
  return first === last ? first : t`${first} to ${last}`
}

const shareText = (surge: Surge) => {
  const share = shareOf(surge)
  if (share === 'few') return surge.running ? t`too few so far` : t`too few`
  return share && surge.running ? t`${share} so far` : share
}

const describe = (steps: boolean | undefined) => {
  if (steps) {
    return t`Sources that sent far more visitors than usual, and how many of those visitors took a next step within a day, such as signing up or sending a form.`
  }
  if (steps === false) {
    return t`Sources that sent far more visitors than usual. Pug saw nobody take a next step on this site, such as signing up or sending a form, so it can't tell which of them worked.`
  }
  return t`Sources that sent far more visitors than usual.`
}

const isSelectedIn = (row: Element) => {
  const selection = window.getSelection()
  return selection?.isCollapsed === false && selection.getRangeAt(0).intersectsNode(row)
}

// The sites that sent far more visitors than usual, by how many of those did something next. Where pug never saw a next
// step, or never counted, nothing is said of one.
export function WhatWorked({
  annotations,
  surges,
  steps,
  whole,
  onShowAll,
}: {
  annotations: ChartAnnotations
  surges: Surge[]
  steps?: boolean
  // Whether it shows every source, and not only the first.
  whole: boolean
  onShowAll: () => void
}) {
  // A press anywhere in a source's row opens its note, as one on the button for the keyboard does, which ends up here.
  // One that selected some of the row's text doesn't. A press on the button can't select any, and leaves what was
  // selected before.
  const openNote =
    ({ note }: Surge) =>
    ({ currentTarget, target }: MouseEvent<HTMLElement>) => {
      const button = currentTarget.querySelector('button')
      if (!button || (!button.contains(target as Node) && isSelectedIn(currentTarget))) return
      annotations.open([note.id], button)
    }
  const { timeZone } = annotations
  const shown = firstRows(surges, whole)
  return (
    <section aria-label={t`What worked`}>
      <SectionHeader title={t`What worked`} description={describe(steps)} />
      {/* A table where it has the room, and else a block for each source. */}
      <div className="@container">
        <table className="hidden w-full border-collapse text-sm @xl:table">
          <thead>
            <tr className="border-b border-border text-left">
              <th className={cn(HEAD, 'pr-3')}>
                <Trans>Source</Trans>
              </th>
              <th className={cn(HEAD, 'pr-3')}>
                <Trans>When</Trans>
              </th>
              <th className={cn(HEAD, 'text-right')}>
                <Trans>Visitors</Trans>
              </th>
              {steps ? (
                <th className={cn(HEAD, 'pl-6')}>
                  <Trans>Took a next step</Trans>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody data-note-buttons>
            {shown.map(surge => (
              <tr key={surge.note.id} className={cn(ROW, 'align-top')} onClick={openNote(surge)}>
                <td className="py-2.5 pr-3">
                  <Source surge={surge} />
                </td>
                <td className="py-2.5 pr-3 whitespace-nowrap text-muted-foreground">{daysOf(surge.note, timeZone)}</td>
                <td className="py-2.5 text-right tabular-nums">{formatCount(surge.visitors)}</td>
                {steps ? (
                  <td className="py-2.5 pl-6 whitespace-nowrap tabular-nums">
                    {surge.did === undefined ? (
                      <NotCounted />
                    ) : (
                      <>
                        <span className="inline-block min-w-7 text-right">{formatCount(surge.did)}</span>
                        <span className="pl-3 text-muted-foreground">{shareText(surge)}</span>
                      </>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
        <ul data-note-buttons className="@xl:hidden">
          {shown.map(surge => (
            <li key={surge.note.id} className={cn(ROW, 'py-2.5 text-sm')} onClick={openNote(surge)}>
              <Source surge={surge} days={daysOf(surge.note, timeZone)} />
              <dl className="mt-1.5 grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-0.5 pl-6 text-xs tabular-nums">
                <dt className="text-muted-foreground">
                  <Trans>Visitors</Trans>
                </dt>
                <dd>{formatCount(surge.visitors)}</dd>
                {steps ? (
                  <>
                    <dt className="text-muted-foreground">
                      <Trans>Took a next step</Trans>
                    </dt>
                    <dd>
                      {surge.did === undefined ? (
                        <NotCounted />
                      ) : (
                        <>
                          <span>{formatCount(surge.did)}</span>{' '}
                          <span className="text-muted-foreground">{`(${shareText(surge)})`}</span>
                        </>
                      )}
                    </dd>
                  </>
                ) : null}
              </dl>
            </li>
          ))}
        </ul>
      </div>
      <ShowMore hidden={surges.length - shown.length} onShow={onShowAll} />
      {steps && shown.some(surge => shareOf(surge) === 'few') ? (
        <p className={cn(FAINT, 'mt-2')}>
          <Trans>Too few: under 100 visitors, and under 10 who did it. The share could be chance.</Trans>
        </p>
      ) : null}
    </section>
  )
}

// As a note that links to the site has it.
const SiteIcon = ({ site }: { site: string }) => {
  const icon = useFavicon(publicSite(site) ? site : undefined)
  return icon ? <FaviconImg src={icon} size={16} /> : <NoFavicon size={16} />
}

const Source = ({ surge: { site, about }, days }: { surge: Surge; days?: string }) => (
  <div className="flex gap-2">
    <span className="mt-0.5 flex shrink-0 self-start">
      <SiteIcon site={site} />
    </span>
    <div className="min-w-0">
      <button type="button" translate="no" className="cursor-pointer text-left wrap-anywhere outline-none">
        {site}
      </button>
      {days ? <p className={FAINT}>{days}</p> : null}
      {about ? (
        <p translate="no" className={cn(FAINT, 'wrap-anywhere')}>
          {about}
        </p>
      ) : null}
    </div>
  </div>
)

const NotCounted = () => (
  <span className="text-muted-foreground">
    <Trans>Not counted</Trans>
  </span>
)
