import { t } from '@lingui/core/macro'
import { Replayer } from '@rrweb/replay'
import { useAtom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { reportError } from '@/analytics/sentry'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { replayClock } from '@/lib/duration'
import { cn } from '@/lib/utils'
import type { ReplayEvent } from './load'
import '@rrweb/replay/dist/style.css'

// What an arrow key moves the slider by. A browser's own step for so fine a scale can be a millisecond.
const KEY_STEPS: Record<string, number> = { ArrowLeft: -5000, ArrowDown: -5000, ArrowRight: 5000, ArrowUp: 5000 }

const SPEEDS = [1, 2, 4, 8].map(value => ({ value, label: `${value}×` }))

const speedAtom = atomWithStorage('pug:replaySpeed', 1)
const skipInactiveAtom = atomWithStorage('pug:replaySkipInactive', true)

const subscribeVisibility = (update: () => void) => {
  document.addEventListener('visibilitychange', update)
  return () => document.removeEventListener('visibilitychange', update)
}

// Private to rrweb, which calls both from timers of its own, where an error would stop the replay without a word.
type Drawing = { rebuildFullSnapshot: (...args: unknown[]) => void; timer: { rafCheck: () => void } }

// rrweb looks for something to skip only when an event happens, so each play starts with one that changes nothing.
const playFrom = (replayer: Replayer, at: number) => {
  replayer.play(at)
  replayer.addEvent({ type: 3, data: { source: 16 }, timestamp: replayer.getMetaData().startTime + at })
}

export const Player = ({
  events,
  duration,
  onEnd,
  onBroken,
}: {
  events: ReplayEvent[] | null
  duration: number
  onEnd?: () => void
  onBroken: () => void
}) => {
  const stageRef = useRef<HTMLDivElement>(null)
  const [replayer, setReplayer] = useState<Replayer | null>(null)
  const [playing, setPlaying] = useState(true)
  const [held, setHeld] = useState(false)
  // A hidden tab draws no frames, and the replay would jump ahead once the tab is shown again.
  const hidden = useSyncExternalStore(subscribeVisibility, () => document.hidden)
  const [skipping, setSkipping] = useState(false)
  const [time, setTime] = useState(0)
  const [speed, setSpeed] = useAtom(speedAtom)
  const [skipInactive, setSkipInactive] = useAtom(skipInactiveAtom)
  const total = replayer?.getMetaData().totalTime ?? duration
  const at = replayer ? Math.min(time, total) : 0
  const running = playing && !held && !hidden

  const attempt = <T,>(run: () => T) => {
    try {
      return run()
    } catch (err) {
      reportError(err)
      onBroken()
    }
  }

  useEffect(() => {
    const stage = stageRef.current
    if (!events || !stage) return
    // Anyone can upload a recording, so never set UNSAFE_replayCanvas: it lets the recorded page run scripts.
    const config = {
      root: stage,
      mouseTail: false,
      triggerFocus: false,
      // Its warnings print what was recorded.
      showWarning: false,
    }
    const replayer = attempt(() => new Replayer(events, config))
    if (!replayer) return
    const drawing = replayer as unknown as Drawing
    const { rebuildFullSnapshot, timer } = drawing
    const { rafCheck } = timer
    drawing.rebuildFullSnapshot = (...args) => attempt(() => rebuildFullSnapshot.apply(replayer, args))
    timer.rafCheck = () => attempt(() => rafCheck.call(timer))
    const fit = () => {
      const { width, height } = replayer.iframe
      const scale = Math.min(1, stage.clientWidth / Number(width), stage.clientHeight / Number(height))
      replayer.wrapper.style.transform = `scale(${scale})`
    }
    const observer = new ResizeObserver(fit)
    observer.observe(stage)
    replayer.on('resize', fit)
    replayer.speedService.subscribe(state => setSkipping(state.matches('skipping')))
    replayer.on('finish', () => {
      setTime(replayer.getMetaData().totalTime)
      if (onEnd) onEnd()
      else setPlaying(false)
    })
    // A dialog that opens in the recording takes the focus from the controls, so give it back.
    const keepFocus = ({ target }: FocusEvent) =>
      queueMicrotask(() => {
        const { activeElement } = document
        if (!(activeElement instanceof HTMLElement) || !stage.contains(activeElement)) return
        activeElement.blur()
        if (target instanceof HTMLElement) target.focus({ preventScroll: true })
      })
    window.addEventListener('blur', keepFocus, true)
    setReplayer(replayer)
    setTime(0)
    return () => {
      window.removeEventListener('blur', keepFocus, true)
      observer.disconnect()
      replayer.destroy()
      setReplayer(null)
      setSkipping(false)
      setPlaying(true)
    }
  }, [events])

  // A new speed ends a skip, so it waits until the skip is over.
  useEffect(() => {
    if (!skipping || !skipInactive) replayer?.setConfig({ speed, skipInactive })
  }, [replayer, speed, skipInactive, skipping])

  useEffect(() => {
    if (!replayer || !running) return
    // Its clock is far below zero until it has played once.
    attempt(() => playFrom(replayer, Math.max(0, replayer.getCurrentTime())))
    let frame = requestAnimationFrame(function tick() {
      setTime(replayer.getCurrentTime())
      frame = requestAnimationFrame(tick)
    })
    return () => {
      cancelAnimationFrame(frame)
      replayer.pause()
    }
  }, [replayer, running])

  const seek = (to: number) => {
    if (!replayer) return
    // Ends a skip, or it would go on at full speed from beyond the place it was skipping to.
    replayer.setConfig({ skipInactive: false })
    replayer.setConfig({ skipInactive })
    attempt(() => (running ? playFrom(replayer, to) : replayer.pause(to)))
    setTime(to)
  }

  const toggle = () => {
    if (!playing && at >= total) seek(0)
    setPlaying(!playing)
  }

  const [clock, length] = [replayClock(at), replayClock(total)]

  return (
    <div>
      <div className="relative aspect-square max-h-[70dvh] w-full overflow-hidden rounded-lg bg-muted sm:aspect-video">
        {/* Light, or a page with a dark mode would follow that of whoever watches. */}
        <div
          ref={stageRef}
          inert
          className="flex size-full items-center justify-center scheme-light *:shrink-0 [&_iframe]:bg-white"
        />
        {!events && (
          <Skeleton
            role="status"
            aria-label={t`Loading replay`}
            className="absolute inset-0 rounded-none bg-muted-foreground/8"
          />
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground print:hidden">
        <div className="flex min-w-64 flex-1 items-center gap-3">
          <Button variant="ghost" size="icon" aria-label={playing ? t`Pause` : t`Play`} onClick={toggle}>
            {playing ? <Pause /> : <Play />}
          </Button>
          <input
            type="range"
            aria-label={t`Position in the replay`}
            aria-valuetext={t`${clock} of ${length}`}
            className="min-w-0 flex-1 accent-link dark:scheme-dark"
            min={0}
            max={total}
            step="any"
            value={at}
            onPointerDown={event => setHeld(event.button === 0 && !event.ctrlKey)}
            onPointerUp={() => setHeld(false)}
            onPointerCancel={() => setHeld(false)}
            onKeyDown={event => {
              const step = KEY_STEPS[event.key]
              if (!step) return
              event.preventDefault()
              seek(Math.max(0, Math.min(total, at + step)))
            }}
            onChange={event => seek(event.currentTarget.valueAsNumber)}
          />
          <span className="tabular-nums">
            {clock} / {length}
          </span>
        </div>
        <Select items={SPEEDS} value={speed} onValueChange={value => value && setSpeed(value)}>
          <SelectTrigger size="sm" aria-label={t`Speed`} className="text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {SPEEDS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label className="flex items-center gap-2">
          <Switch size="sm" checked={skipInactive} onCheckedChange={setSkipInactive} />
          {/* In one place, or the slider would shrink whenever a skip begins. */}
          <span className="grid *:[grid-area:1/1]">
            <span className={cn(skipping && 'invisible')}>{t`Skip inactivity`}</span>
            <span className={cn(!skipping && 'invisible')}>{t`Skipping inactivity`}</span>
          </span>
        </label>
      </div>
    </div>
  )
}
