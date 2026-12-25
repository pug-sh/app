import { timestampDate } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { MouseEvent, ReactNode } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { FaviconImg, NoFavicon, useFavicon } from '@/components/domain-favicon'
import SectionHeader from '@/components/section-header'
import { SortHeader } from '@/components/sort-controls'
import { TwemojiText } from '@/components/twemoji-img'
import { formatCount } from '@/lib/intl'
import { cn } from '@/lib/utils'
import type { ChartAnnotations } from '../insights/charts/annotations-context'
import { fmtDay } from '../insights/charts/helpers'
import { publicSite } from '../insights/charts/note-text'
import { PickGoals } from '../settings/project/goals/pick-goals'
import { firstRows, ShowMore } from './show-more'
import { type Done, type GoalVersion, type Surge, type SurgeGoal, shareOf } from './surges'

const HEAD = cn('py-2 text-xs font-medium text-muted-foreground uppercase tracking-wider')
const ROW = cn(
  'cursor-pointer border-b border-border/50 transition-colors hover:bg-muted/40',
  // The keyboard's focus is on the name, and shows around all that a press opens. No ring: a table row can't have one.
  'has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring/50',
)
const COUNT = 'py-2.5 pl-6 whitespace-nowrap tabular-nums'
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

const shareText = (done: Done) => {
  const share = shareOf(done)
  if (share === 'few') return done.running ? t`too few so far` : t`too few`
  return share && done.running ? t`${share} so far` : share
}

const describe = (hasGoals: boolean, steps: boolean | undefined) => {
  if (hasGoals) {
    return t`Sources that sent far more visitors than usual, and how many of those visitors reached each goal within a day.`
  }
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

// The sites that sent far more visitors than usual, by how many of those did what the project wants them to. A surge from
// before it had goals says how many took a next step. Where pug never saw one, or never counted, nothing is said of it.
export function WhatWorked({
  annotations,
  surges,
  goals,
  by,
  onSort,
  steps,
  whole,
  onShowAll,
}: {
  annotations: ChartAnnotations
  surges: Surge[]
  goals: GoalVersion[]
  // The goal they are in the order of.
  by?: string
  onSort: (goal: string) => void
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
  const hasGoals = goals.length > 0
  const reached = shown.flatMap(surge => surge.goals).filter(({ id }) => goals.some(goal => goal.id === id))
  // Columns take room, and a table that has none for them becomes a block for each source.
  const [wide, narrow] = goals.length > 1 ? ['@3xl:table', '@3xl:hidden'] : ['@xl:table', '@xl:hidden']
  return (
    <section aria-label={t`What worked`}>
      <SectionHeader
        title={t`What worked`}
        description={
          <>
            {/* The goals in the notes can be gone from the project by now. */}
            {describe(hasGoals, steps)} <PickGoals holdsRoom={!hasGoals} />
          </>
        }
      />
      <div className="@container">
        <table className={cn('hidden w-full border-collapse text-sm', wide)}>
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
              {goals.map(({ id, name }) => (
                <SortHeader
                  key={id}
                  label={<GoalName name={name} />}
                  direction={id === by ? 'desc' : undefined}
                  onClick={goals.length > 1 ? () => onSort(id) : undefined}
                  className={cn(HEAD, 'pl-6')}
                />
              ))}
              {!hasGoals && steps ? (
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
                {surge.goals.length > 0 ? (
                  goals.map(goal => {
                    const done = goalOf(surge, goal.id)
                    return (
                      <td key={goal.id} className={COUNT}>
                        <Reached done={done} />
                        {done && done.name !== goal.name ? (
                          <p className={FAINT}>
                            <GoalName name={done.name} />
                          </p>
                        ) : null}
                        <ChangedSince done={done} goal={goal} />
                      </td>
                    )
                  })
                ) : hasGoals || steps ? (
                  <td className={COUNT} colSpan={goals.length || 1}>
                    <TookStep surge={surge} />
                    {hasGoals && surge.did !== undefined ? (
                      <span className="pl-3 text-muted-foreground">
                        <Trans>Took a next step</Trans>
                      </span>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
        {/* What a narrow page has for the headings that sort a wide one. */}
        {goals.length > 1 ? (
          <div
            role="group"
            aria-label={t`Sort by`}
            className={cn('flex flex-wrap gap-x-4 border-b border-border', narrow)}
          >
            {goals.map(({ id, name }) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === by}
                onClick={() => onSort(id)}
                className={cn(HEAD, 'cursor-pointer hover:text-foreground', id === by && 'text-foreground')}
              >
                <GoalName name={name} />
                {id === by ? (
                  <span aria-hidden className="ml-1">
                    ↓
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
        <ul data-note-buttons className={narrow}>
          {shown.map(surge => (
            <li key={surge.note.id} className={cn(ROW, 'py-2.5 text-sm')} onClick={openNote(surge)}>
              <Source surge={surge} days={daysOf(surge.note, timeZone)} />
              <dl className="mt-1.5 grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-0.5 pl-6 text-xs tabular-nums">
                <Fact label={<Trans>Visitors</Trans>}>{formatCount(surge.visitors)}</Fact>
                {surge.goals.length > 0
                  ? goals.map(goal => {
                      const done = goalOf(surge, goal.id)
                      return (
                        <Fact
                          key={goal.id}
                          label={
                            <span translate="no">
                              <TwemojiText>{done?.name ?? goal.name}</TwemojiText>
                            </span>
                          }
                        >
                          <Reached done={done} inLine />
                          <ChangedSince done={done} goal={goal} />
                        </Fact>
                      )
                    })
                  : null}
                {surge.goals.length === 0 && steps ? (
                  <Fact label={<Trans>Took a next step</Trans>}>
                    <TookStep surge={surge} inLine />
                  </Fact>
                ) : null}
              </dl>
            </li>
          ))}
        </ul>
      </div>
      <ShowMore hidden={surges.length - shown.length} onShow={onShowAll} />
      {[...shown, ...reached].some(done => shareOf(done) === 'few') ? (
        <p className={cn(FAINT, 'mt-2')}>
          <Trans>Too few: under 100 visitors, and under 10 who did it. The share could be chance.</Trans>
        </p>
      ) : null}
      {reached.some(({ did }) => did === undefined) ? (
        <p className={cn(FAINT, 'mt-2')}>
          <Trans>
            Not seen: Pug saw none of them do it, nor anyone like them in the 28 days before, so it may not be able to.
          </Trans>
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

const goalOf = ({ goals }: Surge, goal: string) => goals.find(({ id }) => id === goal)

const GoalName = ({ name }: { name: string }) => (
  <span translate="no" title={name} className="inline-block max-w-32 truncate align-bottom">
    <TwemojiText>{name}</TwemojiText>
  </span>
)

const Fact = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <>
    <dt className="wrap-anywhere text-muted-foreground">{label}</dt>
    <dd>{children}</dd>
  </>
)

// How many did it and what share that is, one under the other's in a column, or together in a line.
const Count = ({ done, inLine }: { done: Done; inLine?: boolean }) => {
  const count = formatCount(done.did ?? 0)
  const share = shareText(done)
  if (inLine) {
    return (
      <>
        <span>{count}</span> <span className="text-muted-foreground">{`(${share})`}</span>
      </>
    )
  }
  return (
    <>
      <span className="inline-block min-w-7 text-right">{count}</span>
      <span className="pl-3 text-muted-foreground">{share}</span>
    </>
  )
}

const TookStep = ({ surge, inLine }: { surge: Surge; inLine?: boolean }) =>
  surge.did === undefined ? <NotCounted /> : <Count done={surge} inLine={inLine} />

// A goal set after a surge wasn't counted for it.
const Reached = ({ done, inLine }: { done?: SurgeGoal; inLine?: boolean }) => {
  if (!done) return <NotCounted />
  if (done.did !== undefined) return <Count done={done} inLine={inLine} />
  return (
    <span className="text-muted-foreground">
      <Trans>Not seen</Trans>
    </span>
  )
}

// An edited goal keeps its id, and a note whose days are over keeps its count, so a column can hold counts of two
// different events. The old name tells them apart, and where the name is the same, this does.
const ChangedSince = ({ done, goal }: { done?: SurgeGoal; goal: GoalVersion }) => {
  if (!done || done.name !== goal.name || done.etag === goal.etag) return null
  return (
    <p className={FAINT}>
      <Trans>Goal changed since</Trans>
    </p>
  )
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
