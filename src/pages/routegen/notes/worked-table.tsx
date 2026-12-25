import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { MouseEvent, ReactNode } from 'react'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { SortHeader } from '@/components/sort-controls'
import { TwemojiText } from '@/components/twemoji-img'
import { formatCount } from '@/lib/intl'
import { cn } from '@/lib/utils'
import type { ChartAnnotations } from '../insights/charts/annotations-context'
import { firstRows, ShowMore } from './show-more'
import { type Done, type GoalVersion, type SurgeGoal, shareOf } from './surges'

const HEAD = cn('py-2 text-xs font-medium text-muted-foreground uppercase tracking-wider')
const ROW = cn(
  'cursor-pointer border-b border-border/50 transition-colors hover:bg-muted/40',
  // The keyboard's focus is on the name, and shows around all that a press opens. No ring: a table row can't have one.
  'has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring/50',
)
const COUNT = 'py-2.5 pl-6 whitespace-nowrap tabular-nums'
const FAINT = 'text-xs text-muted-foreground'

const shareText = (done: Done) => {
  const share = shareOf(done)
  if (share === 'few') return done.running ? t`too few so far` : t`too few`
  return share && done.running ? t`${share} so far` : share
}

const isSelectedIn = (row: Element) => {
  const selection = window.getSelection()
  return selection?.isCollapsed === false && selection.getRangeAt(0).intersectsNode(row)
}

// What drew many visitors, from the note pug wrote, and how many of them did what the project wants them to.
export interface WorkedRow extends Done {
  note: Annotation
  // 16px wide.
  icon: ReactNode
  name: ReactNode
  about?: ReactNode
  when: string
  visitors: number
  // What it was counted by in place of a next step, once the project had goals.
  goals: SurgeGoal[]
}

export function WorkedTable({
  annotations,
  rows,
  heads,
  goals,
  by,
  onSort,
  steps,
  notSeen,
  whole,
  onShowAll,
}: {
  annotations: ChartAnnotations
  rows: WorkedRow[]
  heads: { name: ReactNode; when: ReactNode }
  goals: GoalVersion[]
  // The goal they are in the order of.
  by?: string
  onSort: (goal: string) => void
  // Whether pug saw anyone take a next step, which is what a row without goals was counted by.
  steps?: boolean
  // What it means that pug saw nobody reach a goal.
  notSeen: ReactNode
  // Whether it shows every row, and not only the first.
  whole: boolean
  onShowAll: () => void
}) {
  // A press anywhere in a row opens its note, as one on the button for the keyboard does, which ends up here. One that
  // selected some of the row's text doesn't. A press on the button can't select any, and leaves what was selected before.
  const openNote =
    ({ note }: WorkedRow) =>
    ({ currentTarget, target }: MouseEvent<HTMLElement>) => {
      const button = currentTarget.querySelector('button')
      if (!button || (!button.contains(target as Node) && isSelectedIn(currentTarget))) return
      annotations.open([note.id], button)
    }
  const shown = firstRows(rows, whole)
  const hasGoals = goals.length > 0
  const reached = shown.flatMap(row => row.goals).filter(({ id }) => goals.some(goal => goal.id === id))
  // Columns take room, and a table that has none for them becomes a block for each row.
  const [wide, narrow] = goals.length > 1 ? ['@3xl:table', '@3xl:hidden'] : ['@xl:table', '@xl:hidden']
  return (
    <>
      <div className="@container">
        <table className={cn('hidden w-full border-collapse text-sm', wide)}>
          <thead>
            <tr className="border-b border-border text-left">
              <th className={cn(HEAD, 'pr-3')}>{heads.name}</th>
              <th className={cn(HEAD, 'pr-3')}>{heads.when}</th>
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
            {shown.map(row => (
              <tr key={row.note.id} className={cn(ROW, 'align-top')} onClick={openNote(row)}>
                <td className="py-2.5 pr-3">
                  <Name row={row} />
                </td>
                <td className="py-2.5 pr-3 whitespace-nowrap text-muted-foreground">{row.when}</td>
                <td className="py-2.5 text-right tabular-nums">{formatCount(row.visitors)}</td>
                {row.goals.length > 0 ? (
                  goals.map(goal => {
                    const done = goalOf(row, goal.id)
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
                    <TookStep row={row} />
                    {hasGoals && row.did !== undefined ? (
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
          {shown.map(row => (
            <li key={row.note.id} className={cn(ROW, 'py-2.5 text-sm')} onClick={openNote(row)}>
              <Name row={row} when={row.when} />
              <dl className="mt-1.5 grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-0.5 pl-6 text-xs tabular-nums">
                <Fact label={<Trans>Visitors</Trans>}>{formatCount(row.visitors)}</Fact>
                {row.goals.length > 0
                  ? goals.map(goal => {
                      const done = goalOf(row, goal.id)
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
                {row.goals.length === 0 && steps ? (
                  <Fact label={<Trans>Took a next step</Trans>}>
                    <TookStep row={row} inLine />
                  </Fact>
                ) : null}
              </dl>
            </li>
          ))}
        </ul>
      </div>
      <ShowMore hidden={rows.length - shown.length} onShow={onShowAll} />
      {[...shown, ...reached].some(done => shareOf(done) === 'few') ? (
        <p className={cn(FAINT, 'mt-2')}>
          <Trans>Too few: under 100 visitors, and under 10 who did it. The share could be chance.</Trans>
        </p>
      ) : null}
      {reached.some(({ did }) => did === undefined) ? <p className={cn(FAINT, 'mt-2')}>{notSeen}</p> : null}
    </>
  )
}

const goalOf = ({ goals }: WorkedRow, goal: string) => goals.find(({ id }) => id === goal)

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

const TookStep = ({ row, inLine }: { row: WorkedRow; inLine?: boolean }) =>
  row.did === undefined ? <NotCounted /> : <Count done={row} inLine={inLine} />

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

const Name = ({ row: { icon, name, about }, when }: { row: WorkedRow; when?: string }) => (
  <div className="flex gap-2">
    <span className="mt-0.5 flex shrink-0 self-start">{icon}</span>
    <div className="min-w-0">
      <button type="button" className="cursor-pointer text-left wrap-anywhere outline-none">
        {name}
      </button>
      {when ? <p className={FAINT}>{when}</p> : null}
      {about ? <p className={cn(FAINT, 'wrap-anywhere')}>{about}</p> : null}
    </div>
  </div>
)

const NotCounted = () => (
  <span className="text-muted-foreground">
    <Trans>Not counted</Trans>
  </span>
)
