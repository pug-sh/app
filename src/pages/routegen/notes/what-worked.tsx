import { timestampDate } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { FaviconImg, NoFavicon, useFavicon } from '@/components/domain-favicon'
import SectionHeader from '@/components/section-header'
import { TwemojiText } from '@/components/twemoji-img'
import { sentenceGap } from '@/lib/intl'
import { PickGoals } from '../goals/pick-goals'
import type { ChartAnnotations } from '../insights/charts/annotations-context'
import { fmtDay } from '../insights/charts/helpers'
import { NoteIcon } from '../insights/charts/note-chip'
import { publicSite } from '../insights/charts/note-text'
import { percent, pugTitle } from '../insights/charts/pug-note'
import type { Launch, launchesOf } from './launches'
import type { surgesOf } from './surges'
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

const describeSources = (hasGoals: boolean, steps: boolean | undefined) => {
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

const describeContent = (hasGoals: boolean) =>
  hasGoals
    ? t`New content that drew many of the app's visitors, and how many of those visitors reached each goal within a day.`
    : t`New content that drew many of the app's visitors.`

const partOfApp = ({ visitors, appVisitors, isDayRunning }: Launch) => {
  if (appVisitors === 0) return undefined
  const share = percent(visitors, appVisitors)
  return isDayRunning ? t`${share} of the app's visitors so far` : t`${share} of the app's visitors`
}

// As a note that links to the site has it.
const SiteIcon = ({ site }: { site: string }) => {
  const icon = useFavicon(publicSite(site) ? site : undefined)
  return icon ? <FaviconImg src={icon} size={16} /> : <NoFavicon size={16} />
}

interface Shown {
  // Whether all of its rows show, and not only the first.
  whole: boolean
  onShowAll: () => void
}

// The sites that sent far more visitors than usual, and the new content that drew many of an app's, each by how many of
// those did what the project wants them to. A surge from before it had goals says how many took a next step. Where pug
// never saw one, or never counted, nothing is said of it.
export function WhatWorked({
  annotations,
  sources: { surges, steps, ...sources },
  content: { launches, ...content },
  onSort,
}: {
  annotations: ChartAnnotations
  sources: ReturnType<typeof surgesOf> & Shown
  content: ReturnType<typeof launchesOf> & Shown
  // Puts both in the order of a goal.
  onSort: (goal: string) => void
}) {
  const { timeZone } = annotations
  const aboutContent = describeContent(content.goals.length > 0)
  return (
    <section aria-label={t`What worked`}>
      <SectionHeader
        title={t`What worked`}
        description={
          <>
            {surges.length > 0 ? describeSources(sources.goals.length > 0, steps) : aboutContent}
            {sentenceGap()}
            {/* The goals in the notes can be gone from the project by now. */}
            <PickGoals holdsRoom={sources.goals.length === 0 && content.goals.length === 0} />
          </>
        }
      />
      {surges.length > 0 ? (
        <WorkedTable
          {...sources}
          annotations={annotations}
          heads={{ name: <Trans>Source</Trans>, when: <Trans>When</Trans> }}
          rows={surges.map(surge => ({
            ...surge,
            icon: <SiteIcon site={surge.site} />,
            name: <span translate="no">{surge.site}</span>,
            about: surge.about ? <span translate="no">{surge.about}</span> : undefined,
            when: daysOf(surge.note, timeZone),
            step: surge,
          }))}
          onSort={onSort}
          steps={steps}
          notSeen={
            <Trans>
              Not seen: Pug saw none of them do it, nor anyone like them in the 28 days before, so it may not be able
              to.
            </Trans>
          }
        />
      ) : null}
      {surges.length > 0 && launches.length > 0 ? (
        <p className="mt-8 mb-4 text-xs text-muted-foreground">{aboutContent}</p>
      ) : null}
      {launches.length > 0 ? (
        <WorkedTable
          {...content}
          annotations={annotations}
          heads={{ name: <Trans>New content</Trans>, when: <Trans>Busiest day</Trans> }}
          rows={launches.map(launch => ({
            ...launch,
            icon: <NoteIcon note={launch.note} size={16} />,
            name: launch.name ? <ContentName name={launch.name} /> : pugTitle(launch.note),
            about: partOfApp(launch),
            when: launch.day ? fmtDay(launch.day, timeZone) : '',
          }))}
          onSort={onSort}
          notSeen={<Trans>Not seen: none of them did it, or Pug couldn't see it.</Trans>}
        />
      ) : null}
    </section>
  )
}

const ContentName = ({ name }: { name: string }) => (
  <span translate="no">
    <TwemojiText>{name}</TwemojiText>
  </span>
)
