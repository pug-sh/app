import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Fragment, type ReactNode } from 'react'
import {
  type Comparison,
  type Idea,
  type IdeaTest,
  type SystemComparison,
  type Try,
  Verdict,
} from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { formatOsName } from '@/lib/brand-icons'
import { fmtDate } from '@/lib/date-presets'
import { formatCount, listParts, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { LikeThem, onlyAsActive } from './like-them'
import { type Found, isReturn, limitOf, OLD_MS, type Shares, sharesOf, sharesShown } from './verdicts'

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

const FAINT = 'text-muted-foreground'

// Whether it says anything of others like them.
const isCompared = (found: Found) => !!sharesShown(found) || found.verdict === Verdict.CANNOT_TELL

// What to admit where the others were only as active. Keen people can only make an idea look better than it is.
const admittedOf = ({ event }: Idea, { verdict, comparison }: Found) => {
  const looksGood = verdict === Verdict.HOLDS_UP || verdict === Verdict.NOT_THROUGHOUT
  return looksGood && !comparison?.othersSameKind ? onlyAsActive(event) : undefined
}

// What lies between those who did it and others like them, and who these are. What another one says above it about the
// others isn't said again.
const Beside = ({
  idea,
  found,
  above,
  ...told
}: {
  idea: Idea
  found: Found
  above?: Found
} & Omit<Told, 'shares'>) => {
  if (!isCompared(found)) return null
  const { verdict, comparison } = found
  const shares = sharesShown(found)
  const sameKind = !!comparison?.othersSameKind
  const isSaid = !!above && !!above.comparison?.othersSameKind === sameKind
  const admitted = above && admittedOf(idea, above) ? undefined : admittedOf(idea, found)
  return (
    // Keyed by all that can be another one tomorrow, since a page translator would keep what it says today. The shares
    // count as they are written, which other shares have a part in.
    <Fragment key={[verdict, sameKind, ...Object.values(shares ?? {}).map(told.format)].join()}>
      <p>
        {!shares && (
          <Trans>
            Those who did this came back no more often than others like them, but clearly more often than others who
            were just as active over the whole first day. What people do last in a visit can look like this whether it
            brings them back or not.
          </Trans>
        )}
        {shares && verdict === Verdict.ONLY_KEEN && <AtFirstSight shares={shares} {...told} />}
        {shares && verdict !== Verdict.ONLY_KEEN && <Compared shares={shares} {...told} />}
      </p>
      {!isSaid && (
        <p className={FAINT}>
          <LikeThem event={idea.event} sameKind={sameKind} />
        </p>
      )}
      {admitted && (
        <p>
          {admitted}
          {sentenceGap()}
          <Trans>Part of the difference may just show who is keen.</Trans>
        </p>
      )}
    </Fragment>
  )
}

/** The same of those who came since somebody began to try it, and what that can't tell. */
export const SinceTried = ({ idea, attempt, ...told }: { idea: Idea; attempt: Try } & Omit<Told, 'shares'>) => {
  const limit = limitOf(idea, attempt)
  return (
    <>
      <Beside idea={idea} found={attempt} {...told} />
      {limit && <p className={FAINT}>{limit}</p>}
    </>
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

// How it goes with those who came after somebody wrote it down, or after pug tried it by itself, whom nobody can have
// looked at before. Once they are enough for an answer, the numbers are theirs.
const Since = ({ idea, format, isTried }: { idea: Idea; format: Told['format']; isTried: boolean }) => {
  const { laterComparison: later } = idea.test ?? {}
  const { before } = sharesOf(idea)
  const day = dayOf(idea.createTime)
  if (before) {
    const did = format(before.did)
    const others = format(before.others)
    return (
      <p>
        {isReturn(idea) ? t`These are the people who came since ${day}.` : t`These are the visits since ${day}.`}
        {sentenceGap()}
        {t`Before that, it was ${did} against ${others}.`}
      </p>
    )
  }
  // What came of the try stands above, and that is about those who came since too.
  if (!later?.didCount || isTried) return null

  const did = Number(later.didCount)
  const needed = later.neededCount > 0n && formatCount(Number(later.neededCount))
  return (
    <p>
      {isReturn(idea)
        ? plural(did, {
            one: `# person did this since ${day}.`,
            other: `# people did this since ${day}.`,
          })
        : plural(did, {
            one: `This was done in # visit since ${day}.`,
            other: `This was done in # visits since ${day}.`,
          })}
      {sentenceGap()}
      {needed
        ? t`Once there are about ${needed} of them, the numbers here will be theirs.`
        : t`Once there are enough of them, the numbers here will be theirs.`}
    </p>
  )
}

const ageOf = ({ comparisonTime }: IdeaTest, now: Date) => {
  const from = tsToDate(comparisonTime)
  if (!from || now.getTime() - from.getTime() <= OLD_MS) return undefined
  const day = fmtDate(from)
  return t`These numbers are from ${day}.`
}

export const Sentences = ({
  idea,
  attempt,
  result,
  format,
  now = new Date(),
}: {
  idea: Idea
  // The try whose own numbers stand above these.
  attempt?: Try
  now?: Date
} & Omit<Told, 'shares'>) => {
  const { test } = idea
  if (!test) return null

  const { verdict, comparison } = test
  const age = ageOf(test, now)
  const step = test.usualStep && (
    <p>
      <Trans>At least 8 in 10 of those who reached {result} had done this before. It's a step on the way there.</Trans>
    </p>
  )
  if (verdict === Verdict.NEEDS_MORE_PEOPLE) {
    // Then that is what stands large, and nothing of it does beside a try.
    if (!comparison?.didCount || attempt) return null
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

  const above = attempt && isCompared(attempt) ? attempt : undefined
  const beside = (
    <>
      {attempt && !sharesOf(idea).before && <p>{t`Over all the months so far, also before you tried it:`}</p>}
      <Beside idea={idea} found={test} above={above} format={format} result={result} />
    </>
  )
  // More people wouldn't help, and there is no number whose age matters. A try that came to the same has said it above.
  if (verdict === Verdict.CANNOT_TELL) return attempt?.verdict === verdict ? null : beside

  const times = verdict === Verdict.NOT_THROUGHOUT && comparison && notThroughout(comparison)
  const limit = limitOf(idea)
  return (
    <>
      {beside}
      {times && <p>{times}</p>}
      {verdict === Verdict.HOLDS_UP && comparison && <Systems systems={comparison.systems} />}
      <Since idea={idea} format={format} isTried={!!attempt} />
      {step}
      {age && <p>{age}</p>}
      {result && test.cookielessCount > 0n && (
        <p className={FAINT}>
          <Trans>Some came without cookies. Pug can't tell whether those had reached {result} on an earlier day.</Trans>
        </p>
      )}
      {limit && limit !== (above && limitOf(idea, above)) && <p className={FAINT}>{limit}</p>}
    </>
  )
}
