import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import {
  type Comparison,
  type Idea,
  type IdeaTest,
  type SystemComparison,
  Verdict,
} from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { formatOsName } from '@/lib/brand-icons'
import { fmtDate } from '@/lib/date-presets'
import { formatCount, listParts, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { LikeThem, whyOnlyActive } from './like-them'
import { DAY_MS, isReturn, obstacleTo, type Shares, sharesOf } from './verdicts'

// What an opened idea says about its numbers. Each sentence is there twice: about people where they come back, and
// about visits where they reach something on the same day, with its name.

interface Told {
  shares: Shares
  format: (share: number) => string
  // The name of what visits reach, or nothing where people come back.
  result?: ReactNode
}

// It has a share of its own for who did it, since some of them have nobody like them.
const AtFirstSight = ({ shares, format, result }: Told) => {
  const did = format(shares.allDid)
  const rest = format(shares.rest)
  const alike = format(shares.did)
  const others = format(shares.others)
  return (
    <>
      {result ? (
        <Trans>
          At first it looks good: {did} of the visits with this reached {result} afterwards, against {rest} of all
          others. But whoever does this does more of everything.
        </Trans>
      ) : (
        <Trans>
          At first it looks good: {did} came back, against {rest} of everybody else. But whoever does this does more of
          everything.
        </Trans>
      )}
      {sentenceGap()}
      <Trans>
        Compared with others like them, it was {alike} against {others}.
      </Trans>
    </>
  )
}

const Compared = ({ shares, format, result }: Told) => {
  const did = format(shares.did)
  const others = format(shares.others)
  if (!result) {
    return (
      <Trans>
        Of those who did this, {did} came back. Of others like them, {others} did.
      </Trans>
    )
  }
  return (
    <Trans>
      Of the visits in which people did this, {did} reached {result} afterwards. Of others like them, {others} did.
    </Trans>
  )
}

const dayOf = (time?: Timestamp) => {
  const date = tsToDate(time)
  return date ? fmtDate(date) : ''
}

const notThroughout = ({ thirds }: Comparison) => {
  const [first, second] = thirds
    .filter(({ reachedShare, othersReachedShare }) => reachedShare <= othersReachedShare)
    .map(({ startTime, endTime }) => ({ from: dayOf(startTime), to: dayOf(endTime) }))
  if (!first) return undefined
  const { from, to } = first
  if (!second) return t`They were ahead over the whole time, but not from ${from} to ${to}.`
  const { from: again, to: until } = second
  return t`They were ahead over the whole time, but not from ${from} to ${to}, nor from ${again} to ${until}.`
}

const Names = ({ names }: { names: string[] }) =>
  listParts(names).map(({ type, value }) =>
    type === 'element' ? (
      <span key={value} translate="no">
        {value}
      </span>
    ) : (
      value
    ),
  )

// More than these are the small ones, of which nobody needs a list.
const MAX_NAMES = 3

const Systems = ({ systems }: { systems: SystemComparison[] }) => {
  // An app and a website can each send a system in a spelling of its own. It goes by the one on which most did it, which
  // comes first.
  const found = new Map<string, Verdict>()
  for (const { system, verdict } of systems) {
    const name = formatOsName(system)
    if (name && !found.has(name)) found.set(name, verdict)
  }
  const on = (...verdicts: Verdict[]) =>
    [...found].flatMap(([name, verdict]) => (verdicts.includes(verdict) ? name : []))
  const holds = on(Verdict.HOLDS_UP)
  const fails = on(Verdict.NO_DIFFERENCE, Verdict.OTHER_WAY)
  const unclear = on(Verdict.CANNOT_TELL)
  const tooFew = on(Verdict.NEEDS_MORE_PEOPLE)
  const answered = holds.length + fails.length
  // A single one is nearly the whole: pug leaves out those on which hardly anybody did it. And none with an answer of
  // its own says nothing.
  if (answered === 0 || answered + unclear.length + tooFew.length < 2) return null

  const holding = <Names names={holds} />
  const failing = <Names names={fails} />
  const undecided = <Names names={unclear} />
  const waiting = <Names names={tooFew} />
  return (
    <p>
      {holds.length > 0 && <Trans>It holds on {holding}.</Trans>}
      {sentenceGap()}
      {fails.length > 0 && <Trans>It doesn't hold on {failing}.</Trans>}
      {sentenceGap()}
      {unclear.length > 0 && <Trans>On {undecided}, Pug can't tell.</Trans>}
      {sentenceGap()}
      {tooFew.length > MAX_NAMES && <Trans>On all others, too few did it to tell.</Trans>}
      {tooFew.length > 0 && tooFew.length <= MAX_NAMES && <Trans>On {waiting}, too few did it to tell.</Trans>}
    </p>
  )
}

// How it goes with those who came after the idea was written down, whom nobody can have looked at before. Once they are
// enough for an answer, the row's numbers are theirs.
const Since = ({ idea, format }: { idea: Idea; format: Told['format'] }) => {
  const { laterComparison: later } = idea.test ?? {}
  const { before } = sharesOf(idea)
  const day = dayOf(idea.createTime)
  if (before) {
    const did = format(before.did)
    const others = format(before.others)
    return (
      <p>
        {isReturn(idea)
          ? t`These are the people who came since the idea was written down on ${day}.`
          : t`These are the visits since the idea was written down on ${day}.`}
        {sentenceGap()}
        {t`Before that, it was ${did} against ${others}.`}
      </p>
    )
  }
  if (!later?.didCount) return null

  const did = Number(later.didCount)
  const needed = later.neededCount > 0n && formatCount(Number(later.neededCount))
  return (
    <p>
      {isReturn(idea)
        ? plural(did, {
            one: `# person did this since the idea was written down on ${day}.`,
            other: `# people did this since the idea was written down on ${day}.`,
          })
        : plural(did, {
            one: `This was done in # visit since the idea was written down on ${day}.`,
            other: `This was done in # visits since the idea was written down on ${day}.`,
          })}
      {sentenceGap()}
      {needed
        ? t`Once there are about ${needed} of them, the numbers here will be theirs.`
        : t`Once there are enough of them, the numbers here will be theirs.`}
    </p>
  )
}

// What the comparison can't tell, where there is a difference to explain.
const limitOf = ({ verdict }: IdeaTest, isAboutReturn: boolean) => {
  switch (verdict) {
    case Verdict.HOLDS_UP:
    case Verdict.NOT_THROUGHOUT:
      return isAboutReturn
        ? t`This can't tell whether it's what brought them back. They may have had another reason for both.`
        : t`This can't tell whether it's what led them there. They may have had another reason for both.`
    case Verdict.OTHER_WAY:
      return isAboutReturn
        ? t`This can't tell whether it's what kept them away. They may have had another reason for both.`
        : t`This can't tell whether it's what kept them from it. They may have had another reason for both.`
    default:
      return undefined
  }
}

// The numbers stay while newer tests aren't clear. Once they are this old, the row says when they are from.
const OLD_MS = 7 * DAY_MS

const ageOf = ({ comparisonTime }: IdeaTest, now: Date) => {
  const from = tsToDate(comparisonTime)
  if (!from || now.getTime() - from.getTime() <= OLD_MS) return undefined
  const day = fmtDate(from)
  return t`These numbers are from ${day}.`
}

const FAINT = 'text-muted-foreground'

export const Sentences = ({
  idea,
  result,
  format,
  now = new Date(),
}: { idea: Idea; now?: Date } & Omit<Told, 'shares'>) => {
  const { event, test } = idea
  // Then the row and the note over all the ideas have said it.
  if (!test || obstacleTo(idea, now)) return null

  const { verdict, comparison } = test
  const age = ageOf(test, now)
  const step = test.usualStep && (
    <p>
      <Trans>At least 8 in 10 of those who reached {result} had done this before. It's a step on the way there.</Trans>
    </p>
  )
  if (verdict === Verdict.NEEDS_MORE_PEOPLE) {
    if (!comparison?.didCount) return null
    return (
      <>
        <p className={FAINT}>
          <Trans>With so few, any difference could be chance.</Trans>
        </p>
        {step}
        {age && <p>{age}</p>}
      </>
    )
  }

  const sameKind = !!comparison?.othersSameKind
  // More people wouldn't help, and there is no number whose age matters.
  if (verdict === Verdict.CANNOT_TELL) {
    return (
      <>
        <p>
          <Trans>
            Those who did this came back no more often than others like them, but clearly more often than others who
            were just as active over the whole first day. What people do last in a visit can look like this whether it
            brings them back or not.
          </Trans>
        </p>
        <p className={FAINT}>
          <LikeThem event={event} sameKind={sameKind} />
        </p>
      </>
    )
  }

  const { now: shares } = sharesOf(idea)
  const told = shares && { shares, format, result }
  // Keen people can only make an idea look better than it is.
  const looksGood = verdict === Verdict.HOLDS_UP || verdict === Verdict.NOT_THROUGHOUT
  const onlyActive = looksGood && !sameKind && whyOnlyActive(event)
  const times = verdict === Verdict.NOT_THROUGHOUT && comparison && notThroughout(comparison)
  const limit = limitOf(test, isReturn(idea))
  return (
    <>
      {verdict === Verdict.ALMOST_EVERYBODY && (
        <p>
          <Trans>Too few others are left to compare them with.</Trans>
        </p>
      )}
      {told && (
        <>
          <p>{verdict === Verdict.ONLY_KEEN ? <AtFirstSight {...told} /> : <Compared {...told} />}</p>
          <p className={FAINT}>
            <LikeThem event={event} sameKind={sameKind} />
          </p>
        </>
      )}
      {onlyActive && (
        <p>
          {onlyActive}
          {sentenceGap()}
          <Trans>Part of the difference may just show who is keen.</Trans>
        </p>
      )}
      {times && <p>{times}</p>}
      {verdict === Verdict.HOLDS_UP && comparison && <Systems systems={comparison.systems} />}
      <Since idea={idea} format={format} />
      {step}
      {age && <p>{age}</p>}
      {result && test.cookielessCount > 0n && (
        <p className={FAINT}>
          <Trans>Some came without cookies. Pug can't tell whether those had reached {result} on an earlier day.</Trans>
        </p>
      )}
      {limit && <p className={FAINT}>{limit}</p>}
    </>
  )
}
