import { t } from '@lingui/core/macro'
import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { PLATFORM_ORDER, PLATFORMS, type PlatformId, platformLabel } from './setup-platforms'

// The chosen one's mark has its maker's colours, and so has the one under the pointer. The rest are drawn in one ink, or
// nine brands shout at once.
export const PlatformPicker = ({ value, onChange }: { value: PlatformId; onChange: (id: PlatformId) => void }) => (
  <div role="group" aria-label={t`What you build with`} className="grid grid-cols-3 gap-1 @[34rem]:flex">
    {PLATFORM_ORDER.map(id => {
      const chosen = id === value
      return (
        <button
          key={id}
          type="button"
          aria-pressed={chosen}
          translate={typeof PLATFORMS[id].label === 'string' ? 'no' : undefined}
          onClick={() => onChange(id)}
          className={cn(
            'group flex flex-auto items-center gap-2 rounded-lg px-2 py-2 text-xs font-medium whitespace-nowrap transition-colors @[34rem]:flex-col @[34rem]:py-3',
            chosen
              ? 'border border-border bg-muted text-foreground dark:border-foreground/15'
              : 'border border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          <img
            src={PLATFORMS[id].icon}
            alt=""
            aria-hidden
            draggable={false}
            className={cn(
              'size-4 transition-[filter,opacity] duration-200 @[34rem]:size-5',
              !chosen &&
                'opacity-45 brightness-0 group-hover:opacity-100 group-hover:filter-none dark:invert dark:group-hover:filter-none',
            )}
          />
          {platformLabel(id)}
        </button>
      )
    })}
  </div>
)

export type SetupStep = { id: string; title: string; content: ReactNode }

const Marker = ({ at, done, now }: { at: number; done: boolean; now: boolean }) => (
  <span
    aria-hidden
    className={cn(
      'flex size-7 shrink-0 items-center justify-center rounded-full text-xs tabular-nums ring-1 transition-colors duration-300 ring-inset',
      done && 'bg-primary text-primary-foreground ring-primary',
      now && 'bg-primary/10 text-link ring-primary/40',
      !done && !now && 'text-muted-foreground ring-border',
    )}
    style={{ transitionDelay: done ? `${at * 90}ms` : undefined }}
  >
    {done ? <Check className="size-3.5 duration-300 motion-safe:animate-in motion-safe:zoom-in-50" /> : at}
  </span>
)

// `taken` counts the steps that are behind whoever is setting up, which the line between them follows.
export const SetupSteps = ({ steps, taken }: { steps: SetupStep[]; taken: number }) => (
  <ol>
    {steps.map(({ id, title, content }, i) => (
      <li key={id} className="group/step relative flex gap-4 pb-9 last:pb-0">
        <span
          aria-hidden
          className="absolute top-9 bottom-2 left-3.5 w-px -translate-x-1/2 bg-border group-last/step:hidden"
        >
          <span
            className={cn(
              'absolute inset-0 origin-top bg-primary transition-transform duration-500 ease-out motion-reduce:transition-none',
              i >= taken && 'scale-y-0',
            )}
          />
        </span>
        <Marker at={i + 1} done={i < taken} now={i === taken} />
        <div className="min-w-0 flex-1">
          <h2 className="text-base leading-7 tracking-[-0.01em]">{title}</h2>
          <div className="mt-2.5 space-y-3">{content}</div>
        </div>
      </li>
    ))}
  </ol>
)
