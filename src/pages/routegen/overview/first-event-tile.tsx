import { Trans } from '@lingui/react/macro'
import { Check, Unplug } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { getSeriesColor, seriesInk } from '@/lib/event-colors'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'

type Props = {
  // What the events come from, and its platform's mark.
  name: ReactNode
  icon: string
  // How often Pug was asked so far.
  checks: number
  failed: boolean
  // The first event's name.
  arrived: string | null
}

// How tall each bar of the signal stands, in percent.
const WAVE = [
  10, 16, 12, 24, 18, 36, 26, 50, 34, 66, 46, 88, 62, 100, 74, 92, 54, 70, 40, 56, 30, 42, 22, 30, 16, 20, 12,
]
// A check hears nothing yet, so it stays lower than the event does.
const CHECK_HEIGHT = 0.5

const ICON = cn('absolute inset-0 rounded-[22%]')
const ICON_EDGE = cn('border border-border dark:border-foreground/15')

const Signal = ({ checks, failed, arrived }: Omit<Props, 'name' | 'icon'>) => (
  <div className="relative flex h-14 min-w-0 flex-1 items-center justify-between @sm:h-18">
    {WAVE.map((height, i) => (
      <span
        // biome-ignore lint/suspicious/noArrayIndexKey: the bars never change places
        key={i}
        className="relative h-full w-0.75 items-center not-nth-[3n]:flex nth-[3n]:hidden @sm:nth-[3n]:flex"
      >
        <span className="absolute size-0.75 rounded-full bg-muted-foreground/35" />
        {!failed && (
          <span
            key={arrived ?? checks}
            className={cn(
              'relative w-full rounded-full bg-(--ink)',
              arrived
                ? 'animate-[signal-bar_500ms_ease-out_both] motion-reduce:animate-none'
                : 'animate-[signal-bar_700ms_ease-in-out_2_alternate_both] motion-reduce:hidden',
            )}
            style={{
              height: `${arrived ? height : height * CHECK_HEIGHT}%`,
              // A check goes out from Pug, and the event comes the other way.
              animationDelay: `${arrived ? i * 30 : (WAVE.length - 1 - i) * 50}ms`,
            }}
          />
        )}
      </span>
    ))}
    {failed && (
      <span className="absolute inset-0 m-auto flex h-5 w-12 items-center justify-center bg-background text-muted-foreground">
        <Unplug className="size-5" />
      </span>
    )}
  </div>
)

const End = ({ name, children }: { name: ReactNode; children: ReactNode }) => (
  <div className="flex w-14 shrink-0 flex-col items-center gap-3 @sm:w-18">
    <div className="relative aspect-square w-full">{children}</div>
    <span className="max-w-23 truncate text-xs text-muted-foreground @sm:max-w-30">{name}</span>
  </div>
)

const Connection = ({ name, icon, ...state }: Props) => {
  const { checks, failed, arrived } = state
  const colors = arrived ? getSeriesColor(arrived) : null
  return (
    <div
      aria-hidden
      className="relative mx-auto flex max-w-lg items-start gap-4 px-7 pt-10 @sm:gap-5 @sm:px-9 @sm:pt-11"
      style={{ '--ink': colors?.line ?? 'var(--primary)' } as CSSProperties}
    >
      <End name={name}>
        <span
          key={icon}
          className={cn(
            ICON,
            ICON_EDGE,
            'flex items-center justify-center bg-background duration-300 motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-90 dark:bg-[color-mix(in_oklab,var(--foreground)_6%,var(--background))]',
          )}
        >
          <img src={icon} alt="" draggable={false} className="size-1/2" />
        </span>
      </End>

      <Signal {...state} />

      {/* oxlint-disable-next-line lingui/no-unlocalized-strings -- a product name */}
      <End name={<span translate="no">Pug</span>}>
        {!failed && (
          <span
            key={arrived ?? checks}
            className={cn(
              ICON,
              'animate-[signal-ring_1300ms_ease-out_both] ring-1 ring-(--ink) motion-reduce:hidden',
              arrived && '[animation-delay:800ms]',
            )}
          />
        )}
        <img
          src="/logo.svg"
          alt=""
          draggable={false}
          className={cn(ICON, 'size-full transition-[filter] duration-500', failed && 'grayscale')}
        />
        <span className={cn(ICON, ICON_EDGE, 'border-black/5 dark:border-transparent')} />
        {arrived && (
          <span className="absolute -right-1.5 -bottom-1.5 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground ring-3 ring-background delay-900 duration-300 fill-mode-both motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-50">
            <Check className="size-3.5" />
          </span>
        )}
      </End>

      {arrived && colors && (
        <div className="absolute inset-x-26 bottom-0 flex justify-center duration-300 motion-safe:animate-in motion-safe:fade-in @sm:inset-x-34">
          <Badge
            translate="no"
            variant="secondary"
            className="max-w-full"
            style={{ backgroundColor: colors.fill, color: seriesInk(colors) }}
          >
            <span className="truncate">{arrived}</span>
          </Badge>
        </div>
      )}
    </div>
  )
}

const Status = ({ failed, arrived }: Pick<Props, 'failed' | 'arrived'>) => {
  let title = <Trans>Pug is listening</Trans>
  let detail = <Trans>Your first event turns this page into your dashboard.</Trans>
  if (arrived) {
    title = <Trans>Your first event is in</Trans>
    detail = <Trans>Opening your dashboard…</Trans>
  } else if (failed) {
    title = <Trans>Pug can't be reached right now</Trans>
    detail = <Trans>Trying again every few seconds.</Trans>
  }
  return (
    <div role="status" className="px-6 pt-7 pb-9 text-center">
      <h2 className="text-xl tracking-[-0.015em]">{title}</h2>
      {arrived && (
        <span translate="no" className="sr-only">
          {arrived}
        </span>
      )}
      <p className="mt-1 min-h-10 text-sm text-pretty text-muted-foreground @sm:min-h-0">{detail}</p>
    </div>
  )
}

// Pug and what it listens to, with a signal between them: one from Pug for each check, and the first event's own.
const FirstEventTile = (props: Props) => (
  <div className={cn('@container rounded-lg', TILE_SURFACE)}>
    <Connection {...props} />
    <Status failed={props.failed} arrived={props.arrived} />
  </div>
)

export default FirstEventTile
