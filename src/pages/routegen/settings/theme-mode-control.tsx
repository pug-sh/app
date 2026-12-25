import { t } from '@lingui/core/macro'
import { cn } from '@/lib/utils'
import type { ModeChoice } from '@/pages/routegen/settings/theme-target'
import type { ThemeFamily } from '@/theme/format'

// How a saved theme takes its mode: each member's own, or pinned. A pin the file lacks is disabled.
const ThemeModeControl = ({
  value,
  family,
  followLabel,
  label = t`Mode for this theme`,
  disabled = false,
  onChange,
}: {
  value: ModeChoice
  family: ThemeFamily | null
  followLabel: string
  label?: string
  disabled?: boolean
  onChange: (mode: ModeChoice) => void
}) => {
  const choices: [ModeChoice, string][] = [
    ['follow', followLabel],
    ['light', t`Always light`],
    ['dark', t`Always dark`],
  ]

  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-border p-0.5">
      {choices.map(([choice, text]) => (
        <button
          key={choice}
          type="button"
          aria-pressed={value === choice}
          disabled={disabled || (choice !== 'follow' && !family?.variants[choice])}
          onClick={() => onChange(choice)}
          className={cn(
            'rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-40',
            value === choice ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

export default ThemeModeControl
