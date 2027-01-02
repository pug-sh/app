import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { type ReactNode, useEffectEvent, useLayoutEffect, useState } from 'react'
import { TryResult } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import BusyLabel from '@/components/busy-label'
import { Button } from '@/components/ui/button'
import { useTakeBack } from '@/hooks/use-take-back'
import { fmtDate } from '@/lib/date-presets'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { tsToDate } from '@/lib/timestamp'
import type { Thing } from './piles'
import { ThingName } from './thing-name'
import { isBusy, type Press, startTryAtom, stopTryAtom } from './tries.atoms'
import { useIsHere } from './use-is-here'

type Action = 'start' | 'again' | 'instead' | 'stop' | 'finish'

/** What can be done about trying something. To begin takes a server that knows of it, and pug's job at night to answer. */
export const actionFor = ({ trying, tried, pile }: Thing<Goal>, hasRival: boolean, canTry: boolean) => {
  if (trying) return trying.result === TryResult.UNSPECIFIED ? 'stop' : 'finish'
  if (!canTry || !(tried || pile === 'worth')) return undefined
  if (hasRival) return 'instead'
  return tried ? 'again' : 'start'
}

// What was counted for weeks is over with either of them.
const asksFirst = (action: Action) => action === 'stop' || action === 'instead'

const labelFor = (action: Action, isAsking: boolean) => {
  switch (action) {
    case 'start':
      return t`I'm trying this`
    case 'again':
      return t`Try this again`
    case 'instead':
      return isAsking ? t`Try this instead?` : t`Try this instead`
    case 'stop':
      return isAsking ? t`Stop trying this?` : t`Stop trying this`
    case 'finish':
      return t`Done, show me the next one`
  }
}

const startFailed = () => t`Couldn't start this. Try again in a while.`
const stopFailed = () => t`Couldn't stop this. Try again.`

/** Begins to try what stands large, or ends that. It is one button all along, so that the focus stays on it. */
export const TryButton = ({
  thing,
  action,
  running,
  press,
  isHeld,
  onPress,
  onFinished,
  onGone,
}: {
  thing: Thing<Goal>
  action: Action
  // The id of the try that runs for the same, if there is one.
  running?: string
  press?: Press
  // Whether something else is being begun for the same. Each ends the other, and nobody could say which comes last.
  isHeld: boolean
  // Holds the page where it is until there is an answer.
  onPress: () => void
  // Goes on to what there is next.
  onFinished: () => void
  // Takes the focus, where the button goes with it.
  onGone: () => void
}) => {
  const { idea, trying } = thing
  const start = useSetAtom(startTryAtom)
  const stop = useSetAtom(stopTryAtom)
  // The question belongs to what it was about, which can change under it: what to do, and the try that it would end.
  const question = `${action} ${running}`
  const [asked, setAsked] = useState<string>()
  const isAsking = asked === question
  const takeBack = () => setAsked(undefined)
  const button = useTakeBack(isAsking, takeBack)
  const isHere = useIsHere()

  // What somebody has stopped may not be worth trying any more, and then there is nothing left to press.
  const leave = useEffectEvent(() => {
    if (button.current === document.activeElement) onGone()
  })
  useLayoutEffect(() => () => leave(), [])

  const act = async () => {
    if (asksFirst(action) && !isAsking) {
      setAsked(question)
      return
    }
    onPress()
    try {
      if (!trying) await start(idea, running)
      else if ((await stop(idea, trying)) && action === 'finish' && isHere()) onFinished()
    } catch (err) {
      toastRPCError(err, trying ? stopFailed() : startFailed())
    }
    takeBack()
  }

  return (
    <Button
      ref={button}
      variant={action === 'start' ? 'default' : 'outline'}
      size="sm"
      disabled={isBusy(press) || isHeld}
      focusableWhenDisabled={isBusy(press)}
      onClick={act}
      onBlur={takeBack}
      onMouseLeave={takeBack}
      className={isAsking ? 'text-negative hover:text-negative' : undefined}
    >
      {/* Not a <Trans>, of which a page translator would keep the first one, and never show the question. */}
      <BusyLabel busy={isBusy(press)}>{labelFor(action, isAsking)}</BusyLabel>
    </Button>
  )
}

// What the first ones say to do is about a chart. The last one is left where the page can't show what runs instead.
const UNSAID = ['QUERY_TOO_SLOW', 'QUERY_TOO_MUCH_MEMORY', 'QUERY_OUT_OF_TIME', 'TOO_MANY_QUERIES', 'IDEA_TRY_RUNNING']

const whyFailed = (err: unknown, failed: string) =>
  UNSAID.includes(errorReason(err) ?? '') ? failed : rpcErrorMessage(err, failed)

/** What the last press came to, where nothing else on the page says it. */
export const TryNote = ({ press, thing, rival }: { press?: Press; thing: Thing<Goal>; rival?: Thing<Goal> }) => {
  const { trying } = thing
  let said: ReactNode
  switch (press?.is) {
    case 'starting':
      said = t`This can take up to a minute.`
      break
    case 'failed':
      said = whyFailed(press.error, trying ? stopFailed() : startFailed())
      break
    case 'late': {
      const start = tsToDate((trying ?? rival?.trying)?.startTime)
      const day = start && fmtDate(start)
      if (day && trying) said = t`Somebody began this anew on ${day}, so it's still running.`
      else if (day && rival) {
        const name = <ThingName idea={rival.idea} goal={rival.goal} />
        said = (
          <Trans>
            Somebody has been trying “{name}” since {day}.
          </Trans>
        )
      }
    }
  }
  return (
    <p role="status" className="text-sm text-muted-foreground text-pretty">
      {said && <span key={press?.is}>{said}</span>}
    </p>
  )
}
