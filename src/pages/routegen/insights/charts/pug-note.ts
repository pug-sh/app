import { type DescMessage, isFieldSet, type MessageShape } from '@bufbuild/protobuf'
import { type Timestamp, timestampDate, timestampFromMs, timestampMs } from '@bufbuild/protobuf/wkt'
import { plural, t } from '@lingui/core/macro'
import type { Release } from '@/api/genproto/common/releases/v1/releases_pb'
import {
  type Annotation,
  type AppRelease,
  type AppReleasePlatform,
  type BestDay,
  type BurstDetails,
  BurstDetailsSchema,
  type ContentLaunchDetails,
  ContentLaunchDetailsSchema,
  type CookielessShiftDetails,
  GoalOutcomeSchema,
  type PageLaunchDetails,
  type TrafficGapDetails,
  TrafficGapDetailsSchema,
  type TrafficSourceDetails,
  TrafficSourceDetailsSchema,
  type TrafficSourceOutcome,
  TrafficSourceOutcomeSchema,
  type WebsiteRelease,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { formatList, nameComma, sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { propertyValueLabel } from '@/lib/property-values'
import { fmtDay, fmtInZone } from './helpers'
import { DAY_MS } from './note-ranges'

export interface PugRow {
  label: string
  value: string
  // On what a visitor's browser sent, which no page translator should change.
  translate?: 'no'
  // The id of the goal it counts, whose name the label then is.
  goal?: string
}

interface PugNote {
  title: string
  // The title in three parts, where the second is a name of the customer's, which no page translator should change.
  parts?: string[]
  rows: (timeZone: string) => (Omit<PugRow, 'value'> & { value?: string })[]
  closing?: string
  // The last new version before a fall, to name after closing.
  lastRelease?: Release
}

// A title around a name of the customer's. The name can be the same as one of our words, so its place is where it was put,
// and never looked for.
const titleAround = (name: string, titled: (name: string) => string) => {
  const [before, after] = titled('\0').split('\0')
  return { title: titled(name), parts: [before, name, after] }
}

// A count as the server sent it, zero included. One it never sent would read as zero too, and gets no row.
const sent = <Desc extends DescMessage>(
  desc: Desc,
  message: MessageShape<Desc>,
  name: keyof MessageShape<Desc> & string,
) => (isFieldSet(message, desc.field[name]) ? Number(message[name]) : undefined)

const number = (n: bigint | number) => i18n.number(Number(n))

// Rounded as the server rounds it, half up, so that the app and an email say the same.
export const percent = (part: number, whole: number) =>
  i18n.number(Math.round((100 * part) / whole) / 100, { style: 'percent' })

const visitors = (count: number | undefined) => {
  if (count === undefined) return undefined
  return count === 0 ? t`none` : plural(count, { one: '# visitor', other: '# visitors' })
}

const aDay = (average: number | undefined) => {
  if (average === undefined) return undefined
  if (average <= 0) return t`none`
  const count = number(Math.round(average))
  return Math.round(average) < 1 ? t`under 1 a day` : t`about ${count} a day`
}

const onDay = (count: bigint, day: Timestamp | undefined, timeZone: string) => {
  if (count === 0n) return undefined
  const visitorCount = number(count)
  if (!day) return visitorCount
  const date = fmtDay(timestampDate(day), timeZone)
  return t`${visitorCount} on ${date}`
}

// The start of a half hour, which is as close as the server has it.
const moment = (time: Timestamp | undefined, timeZone: string) => {
  if (!time) return undefined
  const date = timestampDate(time)
  const day = fmtDay(date, timeZone)
  const clock = fmtInZone(date, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return t`${day}, around ${clock}`
}

// These go by the rules of outcomeSentence, goalSentences and onTopOf, in the server's notes/text.go.
const whoDid = (some: number, all: number, mayGrow: boolean) => {
  const [count, total] = [number(some), number(all)]
  if (some === 0) return mayGrow ? t`none of ${total} so far` : t`none of ${total}`
  const share = some / all < 0.005 ? t`under 1%` : percent(some, all)
  return mayGrow ? t`${count} of ${total} (${share}) so far` : t`${count} of ${total} (${share})`
}

// The usual number has no share beside it: it counts the site's visitors from anywhere, not this source's.
const onTopOf = (took: string, average: number | undefined, days: number, short = false) => {
  if (average === undefined) return took
  if (Math.round(average) === 0) return short ? t`${took}, usually none` : t`${took}, usually none in that time`
  const usual = number(Math.round(average))
  if (short) return t`${took}, usually ${usual}`
  return days > 1 ? t`${took}, usually ${usual} over those days` : t`${took}, usually ${usual} in that time`
}

const nextStep = (outcome: TrafficSourceOutcome | undefined, days: number) => {
  // Where nobody ever takes a next step, there is nothing to say.
  if (!outcome?.visitorCount || !(outcome.nextStepVisitorCount || outcome.usualNextStepVisitorCount)) return undefined

  const some = Number(outcome.nextStepVisitorCount)
  const took = whoDid(some, Number(outcome.visitorCount), outcome.pendingVisitorCount > 0n)
  if (some === 0) return took
  return onTopOf(took, sent(TrafficSourceOutcomeSchema, outcome, 'usualNextStepVisitorsInSpan'), days)
}

const goalRows = ({ goals, visitorCount }: Pick<TrafficSourceOutcome, 'goals' | 'visitorCount'>, days: number) => {
  const usual = goals.map(goal =>
    goal.visitorCount > 0n ? sent(GoalOutcomeSchema, goal, 'usualVisitorsInSpan') : undefined,
  )
  // Its row says in how much time, for all of them.
  const first = usual.findIndex(average => average !== undefined)
  return goals.map((goal, i) => {
    // Not sent where pug can't tell whether anyone did.
    const some = sent(GoalOutcomeSchema, goal, 'visitorCount')
    const took = some === undefined ? some : whoDid(some, Number(visitorCount), goal.pendingVisitorCount > 0n)
    return { label: goal.displayName, value: took && onTopOf(took, usual[i], days, i > first), goal: goal.goalId }
  })
}

// Whether it counted next steps, which are pug's guess at what a project without goals wants of its visitors.
const guessed = (outcome: TrafficSourceOutcome | undefined) =>
  !!outcome?.visitorCount && isFieldSet(outcome, TrafficSourceOutcomeSchema.field.nextStepVisitorCount)

export const countsNextSteps = ({ details }: Annotation) =>
  details.case === 'trafficSource' && guessed(details.value.outcome)

const trafficSource = (source: TrafficSourceDetails): PugNote | undefined => {
  const { referrerDomain: domain, dayCount, landingPage, campaign, outcome } = source
  const count = Number(source.visitorCount)
  const counted = !!outcome?.visitorCount
  const hasGoals = counted && outcome.goals.length > 0
  // With visitors and neither goals nor next steps, it counted something that this build has no words for.
  if (count === 0 || (counted && !hasGoals && !guessed(outcome))) return undefined

  const from = [campaign?.utmSource, campaign?.utmMedium].filter(Boolean).join(nameComma())
  return {
    title: plural(count, { one: `# visitor from ${domain}`, other: `# visitors from ${domain}` }),
    rows: () => [
      { label: t`Usual`, value: aDay(sent(TrafficSourceDetailsSchema, source, 'usualDailyVisitors')) },
      {
        label: t`Busiest day`,
        value: dayCount > 1 ? visitors(sent(TrafficSourceDetailsSchema, source, 'peakDayVisitorCount')) : undefined,
      },
      ...(hasGoals ? goalRows(outcome, dayCount) : [{ label: t`Next step`, value: nextStep(outcome, dayCount) }]),
      { label: t`Landing page`, value: landingPage?.path, translate: 'no' },
      {
        label: t`Campaign`,
        value: campaign?.utmCampaign && `${campaign.utmCampaign}${from && ` (${from})`}`,
        translate: 'no',
      },
    ],
  }
}

const burst = (details: BurstDetails): PugNote | undefined => {
  const all = Number(details.newVisitorCount)
  if (all === 0) return undefined

  const usual = () => {
    const peak = sent(BurstDetailsSchema, details, 'setupPeakVisitorCount')
    if (peak === undefined) return undefined
    const most = number(peak)
    // Not "usually": the peak leaves out the setup's other bursts, which may come daily.
    return peak > 0 ? t`at most ${most} in half an hour` : t`no one`
  }
  const referrer = () => {
    const referred = sent(BurstDetailsSchema, details, 'referredVisitorCount')
    if (referred === undefined) return undefined
    if (referred === 0) return t`none`
    const [count, total] = [number(referred), number(all)]
    return referred >= all ? t`all` : t`${count} of ${total}`
  }
  const pages = () => {
    const views = sent(BurstDetailsSchema, details, 'pageViewCount')
    if (views === undefined) return undefined
    const count = number(Math.max(1, Math.round(views / all)))
    return t`about ${count} each`
  }
  const browser = details.browser && [details.browser, details.browserVersion.split('.')[0]].filter(Boolean).join(' ')
  return {
    title: plural(all, { one: '# new visitor, likely automated', other: '# new visitors, likely automated' }),
    rows: () => [
      { label: t`Usual`, value: usual() },
      {
        label: t`Setup`,
        value: [details.os, browser, details.screenSize].filter(Boolean).join(nameComma()),
        translate: 'no',
      },
      { label: t`Site`, value: details.hostname, translate: 'no' },
      { label: t`Referrer`, value: referrer() },
      { label: t`Pages`, value: pages() },
    ],
  }
}

const pageLaunch = (launch: PageLaunchDetails): PugNote | undefined => {
  const { path, visitorCount, peakDayStartTime, firstViewTime } = launch
  if (!path || visitorCount === 0n) return undefined

  const busiest = (timeZone: string) => {
    const count = Number(launch.peakDayVisitorCount)
    if (!peakDayStartTime || count === 0) return undefined
    const date = fmtDay(timestampDate(peakDayStartTime), timeZone)
    return plural(count, { one: `${date}, # visitor`, other: `${date}, # visitors` })
  }
  return {
    title: t`New page ${path}`,
    rows: timeZone => [
      { label: t`Visitors`, value: number(visitorCount) },
      { label: t`Busiest day`, value: busiest(timeZone) },
      { label: t`First view`, value: moment(firstViewTime, timeZone) },
    ],
  }
}

// The server's own text goes by the same rule: nobody can read a UUID, or 12 or more letters and digits in a row with
// both among them.
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const isReadable = (id: string) =>
  !UUID.test(id) && !id.match(/[\p{L}\p{Nd}]{12,}/gu)?.some(run => /\p{Nd}/u.test(run) && /\p{L}/u.test(run))

// What to call new content: its name, or else its id where a person can read that.
export const contentName = ({ displayName, contentId }: ContentLaunchDetails) =>
  displayName || (isReadable(contentId) ? contentId : undefined)

// Whether its busiest day still runs, and with it the numbers of that day. What else was new then is counted once it is
// over.
export const isDayRunning = (launch: ContentLaunchDetails) =>
  !isFieldSet(launch, ContentLaunchDetailsSchema.field.peakDayOtherLaunchCount)

// By the property that holds its id, which an app spells product_id or productId.
const newContent = (idProperty: string, name?: string) => {
  const kind = idProperty.replace(/_?id$/i, '')
  if (kind === 'product') return name ? t`New product ${name}` : t`New product`
  if (kind === 'video') return name ? t`New video ${name}` : t`New video`
  if (kind === 'audio') return name ? t`New audio ${name}` : t`New audio`
  if (kind === 'item') return name ? t`New item ${name}` : t`New item`
  return name ? t`New content ${name}` : t`New content`
}

const HALF_HOUR_MS = 30 * 60_000

const contentLaunch = (launch: ContentLaunchDetails): PugNote | undefined => {
  const { contentId, displayName, firstEventTime, peakDayStartTime, peakDayVisitorCount, goals } = launch
  if (!contentId || !peakDayStartTime || peakDayVisitorCount === 0n) return undefined

  const name = displayName ? t`“${displayName}”` : contentName(launch)
  const titled = (name?: string) => newContent(launch.idProperty, name)
  const running = isDayRunning(launch)
  const visitorsOn = (day: string) => {
    const count = number(peakDayVisitorCount)
    return running ? t`${count} on ${day} so far` : t`${count} on ${day}`
  }
  const shareOfApp = () => {
    const all = Number(launch.peakDayAppVisitorCount)
    if (all === 0) return undefined
    const [share, total] = [percent(Number(peakDayVisitorCount), all), number(all)]
    if (running) return t`${share} of ${total} so far`
    return plural(all, { one: `${share} of # visitor`, other: `${share} of # visitors` })
  }
  const usual = number(launch.usualDailyVisitorCount)
  const others = Number(launch.peakDayOtherLaunchCount)
  // The half hour it was in, where the note starts too.
  const firstSeen =
    firstEventTime && timestampFromMs(Math.floor(timestampMs(firstEventTime) / HALF_HOUR_MS) * HALF_HOUR_MS)
  // One without a count may have been reached all the same, where pug can't see it.
  const isCounted = goals.some(goal => isFieldSet(goal, GoalOutcomeSchema.field.visitorCount))
  return {
    ...(name ? titleAround(name, titled) : { title: titled() }),
    rows: timeZone => [
      { label: t`ID`, value: name ? undefined : contentId, translate: 'no' },
      { label: t`Visitors`, value: visitorsOn(fmtDay(timestampDate(peakDayStartTime), timeZone)) },
      { label: t`Share of app`, value: shareOfApp() },
      { label: t`Usual day`, value: launch.usualDailyVisitorCount > 0n ? t`about ${usual} in the app` : undefined },
      { label: t({ message: 'First seen', context: 'a product or a video' }), value: moment(firstSeen, timeZone) },
      {
        label: t`Also new`,
        value: others
          ? plural(others, { one: '# other with 15+ visitors', other: '# others with 15+ visitors' })
          : undefined,
      },
      ...goalRows({ goals, visitorCount: peakDayVisitorCount }, 1),
    ],
    closing: isCounted ? t`Goals are counted within a day of first opening it.` : undefined,
  }
}

const websiteRelease = ({ hostname, versionCount }: WebsiteRelease): PugNote | undefined => {
  if (!hostname || versionCount === 0n) return undefined
  return {
    ...titleAround(hostname, hostname =>
      plural(Number(versionCount), {
        1: `New version of ${hostname}`,
        other: `# new versions of ${hostname}`,
      }),
    ),
    rows: () => [],
  }
}

const systemOf = ({ platform }: AppReleasePlatform) => propertyValueLabel('$platform', platform)

// How many people on a system had a version in its first day there, and from which day on.
const adoption = ({ visitorCount, platformVisitorCount }: AppReleasePlatform, day: string | undefined) => {
  if (platformVisitorCount === 0n) return undefined
  const [count, all] = [number(visitorCount), Number(platformVisitorCount)]
  if (!day) return plural(all, { one: `${count} of # person`, other: `${count} of # people` })
  return plural(all, { one: `${day}, ${count} of # person`, other: `${day}, ${count} of # people` })
}

const appRelease = ({ version, platforms }: AppRelease): PugNote | undefined => {
  if (!version || platforms.length === 0) return undefined

  const systems = formatList(platforms.map(systemOf))
  const closing = platforms.length > 1 ? t`Counted over its first day on each.` : t`Counted over its first day.`
  return {
    ...titleAround(version, version => t`Version ${version} on ${systems}`),
    rows: timeZone => {
      const days = platforms.map(({ releaseTime }) => releaseTime && fmtDay(timestampDate(releaseTime), timeZone))
      const isOneDay = new Set(days.filter(Boolean)).size < 2
      return platforms.map((platform, i) => ({
        label: systemOf(platform),
        value: adoption(platform, isOneDay ? undefined : days[i]),
      }))
    },
    closing: platforms.some(({ platformVisitorCount }) => platformVisitorCount > 0n) ? closing : undefined,
  }
}

const bestDay = (best: BestDay): PugNote | undefined => {
  if (best.peakDayVisitorCount === 0n) return undefined

  const several = best.dayCount > 1
  const mark = best.markVisitorCount > 0n && !best.historyCut ? number(best.markVisitorCount) : undefined
  const title = () => {
    if (best.historyCut) return several ? t`Best days in over a year` : t`Best day in over a year`
    if (several) return t`Best days yet`
    return mark ? t`First ${mark}-visitor day` : t`Best day yet`
  }
  const closing = [
    several && mark && t`No earlier day reached ${mark}.`,
    best.burstsLeftOut && t`Likely automated visitors aren't counted.`,
  ]
  return {
    title: title(),
    rows: timeZone => [
      { label: t`Visitors`, value: onDay(best.peakDayVisitorCount, best.peakDayStartTime, timeZone) },
      {
        label: t`Previous best`,
        value: onDay(best.previousBestDayVisitorCount, best.previousBestDayStartTime, timeZone),
      },
    ],
    closing: closing.filter(Boolean).join(sentenceGap()) || undefined,
  }
}

const firstAiVisit = (visitorCount: bigint): PugNote | undefined => {
  if (visitorCount === 0n) return undefined
  return {
    title: visitorCount === 1n ? t`First visitor from an AI assistant` : t`First visitors from AI assistants`,
    rows: () => [{ label: t`Visitors`, value: number(visitorCount) }],
  }
}

const trafficGap = (gap: TrafficGapDetails, longer: boolean): PugNote | undefined => {
  if (gap.usualDailyVisitorCount === 0n) return undefined

  // The first two days are counted once, so a longer note has a row for all of its days.
  const overall = () => {
    const [all, average] = [
      sent(TrafficGapDetailsSchema, gap, 'visitorCount'),
      sent(TrafficGapDetailsSchema, gap, 'averageDailyVisitors'),
    ]
    if (all === undefined) return []
    // An older note has no average.
    if (average === undefined) return [{ label: t`Visitors in all`, value: all === 0 ? t`none` : number(all) }]
    const count = number(Math.round(average))
    const each = average < 1 ? t`under 1 a day` : t`${count} a day`
    return [{ label: t`On average`, value: all === 0 ? t`none` : each }]
  }
  return {
    title: t`Visitors fell far below usual`,
    rows: timeZone => [
      { label: t`Usual`, value: aDay(Number(gap.usualDailyVisitorCount)) },
      { label: t`First 24 hours`, value: visitors(sent(TrafficGapDetailsSchema, gap, 'firstWindowVisitorCount')) },
      { label: t`Next 24 hours`, value: visitors(sent(TrafficGapDetailsSchema, gap, 'secondWindowVisitorCount')) },
      ...(longer ? overall() : []),
      { label: t`Last visitor`, value: moment(gap.lastVisitorTime, timeZone) },
    ],
    closing: t`Tracking may have stopped.`,
    lastRelease: gap.lastRelease,
  }
}

const cookielessShift = (shift: CookielessShiftDetails): PugNote | undefined => {
  const [all, cookieless] = [Number(shift.visitorCount), Number(shift.cookielessVisitorCount)]
  const [allBefore, cookielessBefore] = [
    Number(shift.previousVisitorCount),
    Number(shift.previousCookielessVisitorCount),
  ]
  if (!all || !allBefore || !shift.previousDayCount) return undefined

  const [share, shareBefore] = [percent(cookieless, all), percent(cookielessBefore, allBefore)]
  const without = () => {
    // The days since are two, as the server judges them.
    const before = Math.round((allBefore - cookielessBefore) / shift.previousDayCount)
    const [from, to] = [number(before), number(Math.round((all - cookieless) / 2))]
    return before === 0 ? t`0 to about ${to} a day` : t`about ${from} to ${to} a day`
  }
  const withThem = () => {
    const [from, to] = [number(Math.round(allBefore / shift.previousDayCount)), number(Math.round(all / 2))]
    return t`${from} to ${to} a day`
  }
  return {
    title:
      cookieless / all < cookielessBefore / allBefore
        ? t`${share} of visitors are cookieless, down from ${shareBefore}`
        : t`${share} of visitors are cookieless, up from ${shareBefore}`,
    rows: () => [
      { label: t`Without them`, value: without() },
      { label: t`With them`, value: withThem() },
    ],
    closing: t`The consent banner or SDK setup may have changed.`,
    lastRelease: shift.lastRelease,
  }
}

const readNote = ({ details, startTime, endTime }: Annotation): PugNote | undefined => {
  if (details.case === 'trafficSource') return trafficSource(details.value)
  if (details.case === 'burst') return burst(details.value)
  if (details.case === 'pageLaunch') return pageLaunch(details.value)
  if (details.case === 'contentLaunch') return contentLaunch(details.value)
  if (details.case === 'cookielessShift') return cookielessShift(details.value)
  if (details.case === 'trafficGap') {
    const ms = startTime && endTime ? timestampMs(endTime) - timestampMs(startTime) : 0
    return trafficGap(details.value, ms > 2 * DAY_MS)
  }
  if (details.case === 'release') {
    const { target } = details.value
    if (target.case === 'website') return websiteRelease(target.value)
    return target.case === 'app' ? appRelease(target.value) : undefined
  }
  if (details.case !== 'milestone') return undefined
  const { milestone } = details.value
  if (milestone.case === 'bestDay') return bestDay(milestone.value)
  return milestone.case === 'firstAiVisit' ? firstAiVisit(milestone.value.visitorCount) : undefined
}

// These read pug's note from the numbers in its details, since its text is one long sentence, written for an email.
// They have nothing for a person's note, or for one this build can't word, whose text stands.
export const pugTitle = (note: Annotation) => readNote(note)?.title
export const pugTitleParts = (note: Annotation) => readNote(note)?.parts

export const pugBody = (note: Annotation, timeZone: string) => {
  const read = readNote(note)
  if (!read) return undefined
  const rows = read.rows(timeZone).flatMap(({ value, ...row }): PugRow[] => (value ? [{ ...row, value }] : []))
  return { rows, closing: read.closing, lastRelease: read.lastRelease }
}
