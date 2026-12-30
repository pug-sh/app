import { t } from '@lingui/core/macro'
import { Replayer } from '@rrweb/replay'
import { useAtom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { Maximize, Minimize, Pause, Play } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { reportError } from '@/analytics/sentry'
import { OptionChip } from '@/components/option-chip'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { replayClock } from '@/lib/duration'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import type { Step } from '../../profiles/[profileId]/sessions/[sessionId]/fold'
import type { ReplayEvent } from './load'
import { Marks } from './marks'
import { usePlayerKeys } from './player-keys'
import { marksOf, type Reached } from './steps'
import '@rrweb/replay/dist/style.css'

const SPEEDS = [1, 2, 4, 8].map(value => ({ value, label: `${value}×` }))

const speedAtom = atomWithStorage('pug:replaySpeed', 1)
const skipInactiveAtom = atomWithStorage('pug:replaySkipInactive', true)

// Its own look, since a browser draws a thick bar in a blue of its own. The bar is drawn behind it.
const SLIDER = cn(
  'relative block h-4 w-full cursor-pointer appearance-none bg-transparent outline-none',
  '[&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full',
  '[&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:ring-ring/50',
  'focus-visible:[&::-webkit-slider-thumb]:ring-3',
  '[&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0',
  '[&::-moz-range-thumb]:bg-primary [&::-moz-range-thumb]:ring-ring/50 focus-visible:[&::-moz-range-thumb]:ring-3',
)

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

const NONE: Reached[] = []

const IconButton = ({
  label,
  shortcut,
  className,
  onClick,
  children,
}: {
  label: string
  shortcut: string
  className?: string
  onClick: () => void
  children: ReactNode
}) => (
  <Tooltip>
    <TooltipTrigger
      aria-label={label}
      aria-keyshortcuts={shortcut}
      onClick={onClick}
      render={<Button variant="ghost" size="icon-sm" className={className} />}
    >
      {children}
    </TooltipTrigger>
    <TooltipContent>
      {label}
      <kbd data-slot="kbd" translate="no" className="border border-border bg-muted/60 px-1.5 font-sans">
        {shortcut}
      </kbd>
    </TooltipContent>
  </Tooltip>
)

export const Player = ({
  events,
  steps,
  reached = NONE,
  duration,
  jump,
  onTime,
  onEnd,
  onBroken,
}: {
  events: ReplayEvent[] | null
  // What to mark on the seek bar.
  steps?: Step[]
  reached?: Reached[]
  duration: number
  // Goes there, and again for each new one.
  jump?: { at: number }
  onTime?: (at: number) => void
  onEnd?: () => void
  onBroken: () => void
}) => {
  const stageRef = useRef<HTMLDivElement>(null)
  const sliderRef = useRef<HTMLInputElement>(null)
  const [replayer, setReplayer] = useState<Replayer | null>(null)
  const [playing, setPlaying] = useState(true)
  const [held, setHeld] = useState(false)
  // A hidden tab draws no frames, and the replay would jump ahead once the tab is shown again.
  const hidden = useSyncExternalStore(subscribeVisibility, () => document.hidden)
  const [skipping, setSkipping] = useState(false)
  const [time, setTime] = useState(0)
  const [speed, setSpeed] = useAtom(speedAtom)
  const [skipInactive, setSkipInactive] = useAtom(skipInactiveAtom)
  // How often a click on the page or a key has stopped or started it, to show each one.
  const [toggled, setToggled] = useState(0)
  const [full, setFull] = useState(false)
  const fullRef = useRef(full)
  fullRef.current = full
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
    // Going back draws the snapshot again. By then rrweb has written later styles into it, and left others in the frame.
    drawing.rebuildFullSnapshot = (event, ...rest) =>
      attempt(() => {
        const page = replayer.iframe.contentDocument
        if (page) page.adoptedStyleSheets = []
        return rebuildFullSnapshot.call(replayer, structuredClone(event), ...rest)
      })
    timer.rafCheck = () => attempt(() => rafCheck.call(timer))
    const fit = () => {
      const { width, height } = replayer.iframe
      const room = Math.min(stage.clientWidth / Number(width), stage.clientHeight / Number(height))
      // Only a full screen shows a page larger than it was.
      replayer.wrapper.style.transform = `scale(${fullRef.current ? room : Math.min(1, room)})`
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

  // A little before it while the replay runs, to see it happen.
  const seekBefore = (moment: number) => seek(running ? Math.max(0, moment - 1000) : moment)
  const seekBeforeRef = useRef(seekBefore)
  seekBeforeRef.current = seekBefore
  const onMark = useCallback((mark: number) => {
    seekBeforeRef.current(mark)
    sliderRef.current?.focus()
  }, [])
  const marks = useMemo(
    () => (replayer && steps ? marksOf(steps, total, reached) : []),
    [replayer, steps, total, reached],
  )

  useEffect(() => {
    if (replayer && jump) seekBeforeRef.current(jump.at)
  }, [replayer, jump])

  useEffect(() => onTime?.(at), [onTime, at])

  const toggle = () => {
    if (!playing && at >= total) seek(0)
    setPlaying(!playing)
  }
  const toggleInView = () => {
    toggle()
    setToggled(count => count + 1)
  }

  useEffect(() => {
    const follow = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', follow)
    return () => {
      document.removeEventListener('fullscreenchange', follow)
      if (document.fullscreenElement) void document.exitFullscreen()
    }
  }, [])

  // The whole page goes full screen, under the player: menus and tooltips are drawn outside the player, and one that
  // went by itself would hide them. Where a browser won't, as on an iPhone, the player still fills the window.
  const toggleFull = () => {
    setFull(!full)
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (!full) document.documentElement.requestFullscreen?.().catch(() => {})
  }

  const changeSpeed = (steps: number) => {
    const next = SPEEDS[SPEEDS.findIndex(({ value }) => value === speed) + steps]
    if (next) setSpeed(next.value)
  }

  usePlayerKeys(
    {
      toggle: toggleInView,
      moveBy: time => seek(Math.max(0, Math.min(total, at + time))),
      moveTo: part => seek(part * total),
      changeSpeed,
      toggleFull,
      leaveFull: full ? toggleFull : undefined,
    },
    sliderRef,
  )

  const [clock, length] = [replayClock(at), replayClock(total)]

  return (
    <div
      // Hides the app under it (App.tsx), or Tab would go on to what can't be seen.
      data-fills-screen={full || undefined}
      className={cn(
        'group/player',
        full ? 'visible fixed inset-0 z-40 flex flex-col bg-background' : ['overflow-hidden rounded-lg', TILE_SURFACE],
      )}
    >
      {/* While the speed's menu is open, a click here only closes it. */}
      <div
        className={cn(
          'relative w-full cursor-pointer overflow-hidden bg-muted/50 group-has-aria-expanded/player:pointer-events-none',
          full ? 'min-h-0 flex-1' : 'aspect-square max-h-[60dvh] sm:aspect-video sm:max-h-none',
        )}
        onClick={toggleInView}
        onDoubleClick={toggleFull}
      >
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
        {toggled > 0 && (
          <span
            key={toggled}
            aria-hidden
            className="pointer-events-none absolute inset-0 m-auto flex size-14 animate-out items-center justify-center rounded-full bg-black/60 text-white duration-500 ease-out fade-out fill-mode-forwards zoom-out-150 motion-reduce:hidden *:size-6 *:fill-current"
            onAnimationEnd={() => setToggled(0)}
          >
            {playing ? <Play /> : <Pause />}
          </span>
        )}
      </div>
      <div className="@container border-t border-border px-3 py-2 text-xs text-muted-foreground tabular-nums print:hidden">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex min-w-52 flex-1 items-center gap-3">
            <IconButton label={playing ? t`Pause` : t`Play`} shortcut="K" onClick={toggle}>
              {playing ? <Pause /> : <Play />}
            </IconButton>
            <div className="relative min-w-0 flex-1 pt-2">
              <div className="relative">
                <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-muted-foreground/20">
                  <div className="h-full bg-primary" style={{ width: `${(100 * at) / (total || 1)}%` }} />
                </div>
                <input
                  ref={sliderRef}
                  type="range"
                  aria-label={t`Position in the replay`}
                  aria-valuetext={t`${clock} of ${length}`}
                  className={SLIDER}
                  min={0}
                  max={total}
                  step="any"
                  value={at}
                  onPointerDown={event => setHeld(event.button === 0 && !event.ctrlKey)}
                  onPointerUp={() => setHeld(false)}
                  onPointerCancel={() => setHeld(false)}
                  onChange={event => seek(event.currentTarget.valueAsNumber)}
                />
                <Marks marks={marks} reached={reached} total={total} onSeek={onMark} />
              </div>
            </div>
            <span>
              {clock} / {length}
            </span>
          </div>
          {/* Where the slider would get short, they take a second line, and full screen the end of the first. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 @max-4xl:order-1 @max-4xl:w-full">
            <OptionChip label={t`speed`} options={SPEEDS} value={speed} onChange={setSpeed} stableWidth />
            <label className="flex items-center gap-2">
              <Switch size="sm" checked={skipInactive} onCheckedChange={setSkipInactive} />
              {/* In one place, or the slider would shrink whenever a skip begins. */}
              <span className="grid *:[grid-area:1/1]">
                <span className={cn(skipping && 'invisible')}>{t`Skip inactivity`}</span>
                <span className={cn(!skipping && 'invisible')}>{t`Skipping inactivity`}</span>
              </span>
            </label>
          </div>
          <IconButton
            label={full ? t`Exit full screen` : t`Full screen`}
            shortcut="F"
            className="ml-auto"
            onClick={toggleFull}
          >
            {full ? <Minimize /> : <Maximize />}
          </IconButton>
        </div>
      </div>
    </div>
  )
}
