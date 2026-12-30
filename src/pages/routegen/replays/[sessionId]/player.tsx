import { t } from '@lingui/core/macro'
import { Replayer } from '@rrweb/replay'
import { useAtom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { Check, Link, Maximize, Minimize, Pause, Play } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { reportError } from '@/analytics/sentry'
import { OptionChip } from '@/components/option-chip'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { replayClock } from '@/lib/duration'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import type { Step } from '../../profiles/[profileId]/sessions/[sessionId]/fold'
import { IconButton } from './icon-button'
import type { ReplayEvent } from './load'
import { usePlayerKeys } from './player-keys'
import { SeekBar } from './seek-bar'
import type { Reached } from './steps'
import '@rrweb/replay/dist/style.css'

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

const NO_STEPS: Step[] = []
const NONE: Reached[] = []

export const Player = ({
  events,
  pageUrl = '',
  steps = NO_STEPS,
  reached = NONE,
  duration,
  jump,
  linkAt,
  onTime,
  onEnd,
  onSkip,
  onBroken,
}: {
  events: ReplayEvent[] | null
  // The page it starts on.
  pageUrl?: string
  // What to mark on the seek bar.
  steps?: Step[]
  reached?: Reached[]
  duration: number
  // Goes there, and again for each new one.
  jump?: { at: number }
  // A link that opens the replay at a moment.
  linkAt?: (at: number) => string
  onTime?: (at: number) => void
  onEnd?: () => void
  // To another replay, by its distance in the list.
  onSkip?: (steps: number) => void
  onBroken: () => void
}) => {
  const stageRef = useRef<HTMLDivElement>(null)
  const sliderRef = useRef<HTMLInputElement>(null)
  const [made, setMade] = useState<{ events: ReplayEvent[]; replayer: Replayer } | null>(null)
  // Never the one of the page load before, which is still there as the next one begins.
  const replayer = made?.events === events ? made.replayer : null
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
  const { copied, copy } = useCopyToClipboard()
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
    setMade({ events, replayer })
    setTime(0)
    return () => {
      window.removeEventListener('blur', keepFocus, true)
      observer.disconnect()
      replayer.destroy()
      setMade(null)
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
      skip: onSkip,
    },
    sliderRef,
  )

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
            <div className="min-w-0 flex-1 pt-2">
              {/* The recording's own length places what is on it, so that waits for it. */}
              <SeekBar
                at={at}
                total={total}
                pageUrl={pageUrl}
                steps={replayer ? steps : NO_STEPS}
                reached={reached}
                sliderRef={sliderRef}
                onSeek={seek}
                onMark={onMark}
                onHold={setHeld}
              />
            </div>
            <span>
              {replayClock(at)} / {replayClock(total)}
            </span>
          </div>
          {/* Where the slider would get short, they take a second line, and full screen the end of the first. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 @max-4xl:order-1 @max-4xl:w-full">
            {/* On a phone it shows the speed alone, or a long language would push the link to a third line. */}
            <span className="flex @max-md:[&_button>:first-child]:sr-only">
              <OptionChip label={t`speed`} options={SPEEDS} value={speed} onChange={setSpeed} stableWidth />
            </span>
            <label className="flex items-center gap-2">
              <Switch size="sm" checked={skipInactive} onCheckedChange={setSkipInactive} />
              {/* In one place, or the slider would shrink whenever a skip begins. */}
              <span className="grid *:[grid-area:1/1]">
                <span className={cn(skipping && 'invisible')}>{t`Skip inactivity`}</span>
                <span className={cn(!skipping && 'invisible')}>{t`Skipping inactivity`}</span>
              </span>
            </label>
            {linkAt && (
              <IconButton
                label={copied ? t`Copied` : t`Copy link to this moment`}
                className="@max-4xl:ml-auto"
                onClick={() => copy(linkAt(at), 'replay:moment')}
              >
                {copied ? <Check className="text-positive" /> : <Link />}
              </IconButton>
            )}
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
