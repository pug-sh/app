import { t } from '@lingui/core/macro'
import { Replayer } from '@rrweb/replay'
import { useAtom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { Check, Link, Maximize, Minimize, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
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
import { usePlayerKeys } from './player-keys'
import { SeekBar } from './seek-bar'
import { chaptersOf, type Page, type Reached } from './steps'
import { eventsOf, type Turn } from './turns'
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

// How long before a moment the replay starts, to show it happen.
const LEAD_IN_MS = 1000

const NO_STEPS: Step[] = []
const NONE: Reached[] = []

// A moment to go to, or to start just before.
export type Jump = { at: number; before?: boolean }

// Every time is in ms from the start of the visit.
export const Player = ({
  turn,
  pages,
  steps = NO_STEPS,
  reached = NONE,
  total,
  jump,
  linkAt,
  onTime,
  onSeek,
  onEnd,
  onSkip,
  onBroken,
}: {
  // What to play now, undefined while it loads.
  turn: Turn | undefined
  pages: Page[]
  // What to mark on the seek bar.
  steps?: Step[]
  reached?: Reached[]
  total: number
  // Goes there, and again for each new one.
  jump: Jump
  // A link that opens the replay at a moment.
  linkAt?: (at: number) => string
  onTime?: (at: number) => void
  onSeek: (jump: Jump) => void
  // To the next turn, if there is one.
  onEnd?: () => void
  // To another replay, by its distance in the list.
  onSkip?: (steps: number) => void
  onBroken: (streamId: string) => void
}) => {
  const stageRef = useRef<HTMLDivElement>(null)
  const sliderRef = useRef<HTMLInputElement>(null)
  // The last one stays in sight while the next one loads.
  const shownRef = useRef(turn)
  shownRef.current = turn ?? shownRef.current
  const shown = shownRef.current
  const [made, setMade] = useState<{ turn: Turn; replayer: Replayer } | null>(null)
  const replayer = turn && made?.turn === turn ? made.replayer : null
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
  const onEndRef = useRef(onEnd)
  onEndRef.current = onEnd
  const at = replayer ? time : jump.at
  const running = playing && !held && !hidden
  const chapters = useMemo(() => chaptersOf(pages, total || 1), [pages, total])
  const page = Math.max(
    0,
    pages.findLastIndex(({ from }) => from <= at),
  )
  const [previous, next] = [pages[page - 1], pages[page + 1]]

  const attempt = <T,>(run: () => T) => {
    try {
      return run()
    } catch (err) {
      reportError(err)
      if (shown) onBroken(shown.load.streamId)
    }
  }

  // Before the browser paints, or an empty frame would flash between two pages.
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!shown || !stage) return
    // Anyone can upload a recording, so never set UNSAFE_replayCanvas: it lets the recorded page run scripts.
    const config = {
      root: stage,
      mouseTail: false,
      triggerFocus: false,
      // Its warnings print what was recorded.
      showWarning: false,
    }
    const replayer = attempt(() => new Replayer(eventsOf(shown), config))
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
      if (onEndRef.current) return onEndRef.current()
      setTime(total)
      setPlaying(false)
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
    setMade({ turn: shown, replayer })
    setTime(shown.from)
    return () => {
      window.removeEventListener('blur', keepFocus, true)
      observer.disconnect()
      replayer.destroy()
      setMade(null)
      setSkipping(false)
    }
  }, [shown])

  // A new speed ends a skip, so it waits until the skip is over.
  useEffect(() => {
    if (!skipping || !skipInactive) replayer?.setConfig({ speed, skipInactive })
  }, [replayer, speed, skipInactive, skipping])

  useEffect(() => {
    if (!replayer || !turn || !running) return
    const { start, to } = turn
    const place = replayer.getCurrentTime()
    // Far below zero until it has played once. The effect below starts a new one.
    if (place >= 0) attempt(() => playFrom(replayer, place))
    let frame = requestAnimationFrame(function tick() {
      const now = start + replayer.getCurrentTime()
      if (now < to) setTime(now)
      frame = requestAnimationFrame(tick)
    })
    return () => {
      cancelAnimationFrame(frame)
      replayer.pause()
    }
  }, [replayer, running])

  useEffect(() => {
    if (!replayer || !turn) return
    const moment = jump.before && running ? jump.at - LEAD_IN_MS : jump.at
    // Nothing was recorded between two turns.
    const to = Math.max(turn.from, Math.min(turn.to, moment))
    const place = to - turn.start
    // Ends a skip, or it would go on at full speed from beyond the place it was skipping to.
    replayer.setConfig({ skipInactive: false })
    replayer.setConfig({ skipInactive })
    attempt(() => (running ? playFrom(replayer, place) : replayer.pause(place)))
    setTime(Math.max(turn.from, moment))
  }, [replayer, jump])

  const seek = (at: number) => onSeek({ at })
  const onMark = useCallback(
    (mark: number) => {
      onSeek({ at: mark, before: true })
      sliderRef.current?.focus()
    },
    [onSeek],
  )

  useEffect(() => {
    if (replayer) onTime?.(at)
  }, [onTime, replayer, at])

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
        {!turn && (
          // Most page loads come quickly, so it is a while before it covers the last one.
          <div
            role="status"
            aria-label={t`Loading replay`}
            className={cn('absolute inset-0', shown && 'animate-in delay-300 fade-in fill-mode-backwards')}
          >
            <Skeleton className="size-full rounded-none bg-muted-foreground/8" />
          </div>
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
            <div className="flex">
              <IconButton label={t`Previous page`} disabled={!previous} onClick={() => seek(previous.from)}>
                <SkipBack />
              </IconButton>
              <IconButton label={playing ? t`Pause` : t`Play`} shortcut="K" onClick={toggle}>
                {playing ? <Pause /> : <Play />}
              </IconButton>
              <IconButton label={t`Next page`} disabled={!next} onClick={() => seek(next.from)}>
                <SkipForward />
              </IconButton>
            </div>
            <div className="min-w-0 flex-1 pt-2">
              <SeekBar
                at={at}
                total={total}
                chapters={chapters}
                steps={steps}
                reached={reached}
                sliderRef={sliderRef}
                onSeek={seek}
                onMark={onMark}
                onHold={setHeld}
              />
            </div>
            <span>
              {replayClock(at)}
              {/* On a phone the seek bar needs the room, and the header says how long it is. */}
              <span className="@max-md:hidden"> / {replayClock(total)}</span>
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
