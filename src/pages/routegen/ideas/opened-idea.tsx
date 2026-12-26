import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { type ReactNode, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Idea, MonthComparison } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { Can } from '@/auth/can'
import BusyLabel from '@/components/busy-label'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useTakeBack } from '@/hooks/use-take-back'
import { isComposing } from '@/lib/composing'
import { startOfDay } from '@/lib/date-presets'
import { capitalized, dateFormat, sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { cleanName, cutName } from '../goals/goal-event'
import { IdeaLinks } from './idea-links'
import { deleteIdeaAtom, renameIdeaAtom, type TestRun, testIdeaAtom } from './ideas.atoms'
import { Sentences } from './sentences'
import { DAY_MS, monthsOf, obstacleTo } from './verdicts'

const QUIET = 'font-normal text-muted-foreground'

const monthName = (month: string, now: Date) => {
  const first = new Date(`${month}-01T00:00:00Z`)
  const isThisYear = first.getUTCFullYear() === now.getUTCFullYear()
  const format = dateFormat({
    timeZone: 'UTC',
    // The long month of Chinese is in digits beside a year, and in words without one.
    month: i18n.locale === 'zh' ? 'short' : 'long',
    ...(!isThisYear && { year: 'numeric' }),
  })
  return capitalized(format.format(first))
}

// Each month right under the two numbers that it is a part of.
const Months = ({
  months,
  format,
  now,
}: {
  months: MonthComparison[]
  format: (share: number) => string
  now: Date
}) => (
  <table aria-label={t`Month by month`} className="w-full table-fixed tabular-nums @max-2xl:w-auto">
    <colgroup className="@max-2xl:hidden">
      <col style={{ width: `${(26 / 56) * 100}%` }} />
      <col style={{ width: `${(10 / 56) * 100}%` }} />
      <col style={{ width: `${(20 / 56) * 100}%` }} />
    </colgroup>
    <tbody className="text-muted-foreground">
      {months.map(({ month, reachedShare, othersReachedShare }) => {
        const did = format(reachedShare)
        const others = format(othersReachedShare)
        return (
          <tr key={month}>
            <th scope="row" className="py-1 pl-9 text-left font-normal @max-2xl:pr-6 @max-2xl:pl-0">
              {monthName(month, now)}
            </th>
            <td className="py-1 text-right @max-2xl:hidden">{did}</td>
            <td className="py-1 text-right @max-2xl:hidden">{others}</td>
            <td className="hidden py-1 @max-2xl:table-cell">{t`${did}, against ${others}`}</td>
          </tr>
        )
      })}
    </tbody>
  </table>
)

const Rename = ({ idea, onClose }: { idea: Idea; onClose: () => void }) => {
  const rename = useSetAtom(renameIdeaAtom)
  const [name, setName] = useState(idea.displayName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const save = async () => {
    if (saving) return
    const displayName = cleanName(name)
    if (displayName === idea.displayName) {
      onClose()
      return
    }
    setSaving(true)
    setError(undefined)
    try {
      await rename(idea, displayName)
      onClose()
    } catch (err) {
      setSaving(false)
      const failed = t`Couldn't rename the idea`
      // An idea that is gone takes its row away, and an error in it as well.
      if (errorReason(err) === 'IDEA_NOT_FOUND') toastRPCError(err, failed)
      else setError(rpcErrorMessage(err, failed))
    }
  }

  return (
    <form
      noValidate
      aria-label={t`Rename the idea`}
      onSubmit={e => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={e => {
        // An input method has an Escape of its own, which only drops what it was composing.
        if (e.key === 'Escape' && !saving && !isComposing(e)) onClose()
      }}
      className="space-y-2"
    >
      <div className="flex items-center gap-2">
        <Input
          aria-label={t`Name`}
          placeholder={t`Give it a name`}
          value={name}
          // Cutting what is still being composed would end the composing.
          onChange={e => setName((e.nativeEvent as InputEvent).isComposing ? e.target.value : cutName(e.target.value))}
          onCompositionEnd={e => setName(cutName(e.currentTarget.value))}
          autoFocus
          // Not disabled, which would take the focus away from a name that is refused.
          readOnly={saving}
          className="h-7 flex-1"
        />
        <Button type="submit" size="sm" disabled={saving} focusableWhenDisabled>
          <BusyLabel busy={saving}>
            <Trans>Save</Trans>
          </BusyLabel>
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
      <FieldError>{error}</FieldError>
    </form>
  )
}

const Delete = ({ idea, onDeleted }: { idea: Idea; onDeleted: () => void }) => {
  const remove = useSetAtom(deleteIdeaAtom)
  const [asked, setAsked] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const button = useTakeBack(asked, () => setAsked(false))

  const press = async () => {
    if (!asked) {
      setAsked(true)
      return
    }
    setDeleting(true)
    try {
      await remove(idea)
      onDeleted()
    } catch (err) {
      setDeleting(false)
      setAsked(false)
      toastRPCError(err, t`Couldn't delete the idea`)
    }
  }

  return (
    <Button
      ref={button}
      variant="ghost"
      size="sm"
      disabled={deleting}
      focusableWhenDisabled
      onClick={press}
      onBlur={() => setAsked(false)}
      onMouseLeave={() => setAsked(false)}
      className={asked ? 'text-negative hover:text-negative' : QUIET}
    >
      {/* Not a <Trans>, of which a page translator would keep the first one, and never show the question. */}
      <BusyLabel busy={deleting}>{asked ? t`Delete?` : t`Delete`}</BusyLabel>
    </Button>
  )
}

// How old a test gets where pug tests every night.
const FRESH_MS = 2 * DAY_MS

// A new test for an idea that has one: where pug doesn't test at night, after one that failed, and where pug is new,
// from the day on that the note over all the ideas names.
const TestAgain = ({ idea, run, nightly, now }: { idea: Idea; run?: TestRun; nightly: boolean; now: Date }) => {
  const test = useSetAtom(testIdeaAtom)
  // It stays after a press, with the focus on it, though the test isn't old any more.
  const [pressed, setPressed] = useState(false)
  const tested = tsToDate(idea.test?.testTime)
  const isOld = !!tested && now.getTime() - tested.getTime() > FRESH_MS
  const obstacle = obstacleTo(idea)
  const hasEnded = obstacle?.is === 'new' && startOfDay(obstacle.answers) <= now
  if (!tested || !(isOld || hasEnded || pressed || run)) return null
  const running = run === 'running'
  const failed = !!run && !running
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Button
        variant="outline"
        size="sm"
        disabled={running}
        focusableWhenDisabled
        onClick={() => {
          setPressed(true)
          void test(idea)
        }}
        className="print:hidden"
      >
        <BusyLabel busy={running}>{failed ? t`Try again` : t`Test again`}</BusyLabel>
      </Button>
      <p role="status" className="text-xs text-muted-foreground">
        {failed && (
          <span>
            <Trans>Couldn't be tested again.</Trans>
            {sentenceGap()}
            {nightly && <Trans>Pug tries again tonight.</Trans>}
          </span>
        )}
        {pressed && !run && (
          <span>
            <Trans>Tested just now.</Trans>
          </span>
        )}
      </p>
    </div>
  )
}

export const OpenedIdea = ({
  idea,
  run,
  result,
  format,
  besideShares,
  nightly,
  now,
  onDeleted,
}: {
  idea: Idea
  run?: TestRun
  result?: ReactNode
  format: (share: number) => string
  // Whether its section has columns for the shares, which move what the row says to the right.
  besideShares: boolean
  nightly: boolean
  now: Date
  onDeleted: () => void
}) => {
  const { event, test } = idea
  const [renaming, setRenaming] = useState(false)
  const rename = useRef<HTMLButtonElement>(null)
  const months = monthsOf(idea)

  const closeRename = () => {
    flushSync(() => setRenaming(false))
    rename.current?.focus()
  }

  return (
    <div className="flex items-start @max-2xl:flex-col-reverse @max-2xl:gap-3">
      <div className={cn('shrink-0 @max-2xl:w-full @max-2xl:empty:hidden', besideShares ? 'w-[56%]' : 'w-[26%]')}>
        {months.length > 0 && <Months months={months} format={format} now={now} />}
      </div>
      <div className={cn('min-w-0 flex-1 space-y-2.5 pt-1 pr-4 @max-2xl:pl-0', besideShares && 'pl-10')}>
        {/* Keyed by the test, since a page translator keeps the numbers of the one before. */}
        <div key={String(test?.testTime?.seconds)} className="max-w-prose space-y-2.5 empty:hidden">
          <Sentences idea={idea} result={result} format={format} now={now} />
        </div>
        <Can action="update" resource="idea">
          <TestAgain idea={idea} run={run} nightly={nightly} now={now} />
        </Can>
        {event && (
          <div className="flex flex-wrap gap-x-4 print:hidden">
            <IdeaLinks event={event} idea={idea} />
          </div>
        )}
        {renaming ? (
          <Rename idea={idea} onClose={closeRename} />
        ) : (
          <div className="-ml-2.5 flex items-center gap-1 empty:hidden print:hidden">
            <Can action="update" resource="idea">
              <Button ref={rename} variant="ghost" size="sm" className={QUIET} onClick={() => setRenaming(true)}>
                <Trans>Rename</Trans>
              </Button>
            </Can>
            <Can action="delete" resource="idea">
              <Delete idea={idea} onDeleted={onDeleted} />
            </Can>
          </div>
        )}
      </div>
    </div>
  )
}
