import { timestampDate } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { FaviconImg, NoFavicon, useFavicon } from '@/components/domain-favicon'
import SectionHeader from '@/components/section-header'
import type { ChartAnnotations } from '../insights/charts/annotations-context'
import { fmtDay } from '../insights/charts/helpers'
import { publicSite } from '../insights/charts/note-text'
import { PickGoals } from '../settings/project/goals/pick-goals'
import type { GoalVersion, Surge } from './surges'
import { WorkedTable } from './worked-table'

// The days a surge ran on. Its end is the first moment after it.
const daysOf = ({ startTime, endTime }: Annotation, timeZone: string) => {
  if (!startTime) return ''
  const start = timestampDate(startTime)
  const end = endTime ? timestampDate(endTime).getTime() - 1 : 0
  const first = fmtDay(start, timeZone)
  const last = fmtDay(new Date(Math.max(start.getTime(), end)), timeZone)
  return first === last ? first : t`${first} to ${last}`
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

// As a note that links to the site has it.
const SiteIcon = ({ site }: { site: string }) => {
  const icon = useFavicon(publicSite(site) ? site : undefined)
  return icon ? <FaviconImg src={icon} size={16} /> : <NoFavicon size={16} />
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
  const hasGoals = goals.length > 0
  const rows = surges.map(surge => ({
    ...surge,
    icon: <SiteIcon site={surge.site} />,
    name: <span translate="no">{surge.site}</span>,
    about: surge.about ? <span translate="no">{surge.about}</span> : undefined,
    when: daysOf(surge.note, annotations.timeZone),
  }))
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
      <WorkedTable
        annotations={annotations}
        rows={rows}
        heads={{ name: <Trans>Source</Trans>, when: <Trans>When</Trans> }}
        goals={goals}
        by={by}
        onSort={onSort}
        steps={steps}
        notSeen={
          <Trans>
            Not seen: Pug saw none of them do it, nor anyone like them in the 28 days before, so it may not be able to.
          </Trans>
        }
        whole={whole}
        onShowAll={onShowAll}
      />
    </section>
  )
}
