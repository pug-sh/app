import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { useAtom, useAtomValue } from 'jotai'
import { type LucideIcon, Monitor, Moon, Sun } from 'lucide-react'
import { toast } from 'sonner'
import { LanguageSelect } from '@/components/language-select'
import SectionHeader from '@/components/section-header'
import { storageRefused, themeChoiceAtom, themeContrastAtom, themeModeAtom, themeVisionAtom } from '@/data/theme.atoms'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import SettingRow from '../setting-row'

const MODES = [
  { value: 'light', label: msg`Light`, icon: Sun },
  { value: 'dark', label: msg`Dark`, icon: Moon },
  { value: 'system', label: msg({ message: 'System', context: 'light or dark' }), icon: Monitor },
] as const

const CONTRASTS = [
  { value: 'standard', label: msg({ message: 'Standard', context: 'contrast' }) },
  { value: 'high', label: msg({ message: 'High', context: 'contrast' }) },
  { value: 'system', label: msg`Match system` },
] as const

const VISIONS = [
  { value: 'standard', label: msg({ message: 'Standard', context: 'colour vision' }) },
  { value: 'colourblind', label: msg`Colourblind-safe` },
] as const

// Labelled as groups, since "Standard" means something different in two of them.
const Segments = <T extends string>({
  label,
  description,
  options,
  value,
  onChange,
}: {
  label: string
  description?: string
  options: readonly { value: T; label: MessageDescriptor; icon?: LucideIcon }[]
  value: T
  onChange: (value: T) => void
}) => (
  <SettingRow
    label={label}
    description={description}
    field
    control={
      <div role="group" aria-label={label} className="inline-flex rounded-lg border border-border p-0.5">
        {options.map(({ value: option, label: text, icon: Icon }) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
            className={cn(
              'flex items-center gap-1.5 rounded-md px-3 py-1 text-sm font-medium transition-colors',
              value === option ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon className="size-3.5" />}
            {/* The row lines up with the first baseline, which would be the icon's. */}
            <span className="self-baseline">{i18n._(text)}</span>
          </button>
        ))}
      </div>
    }
  />
)

// What's personal about how a theme looks: these apply to whichever theme is showing, a project's included.
const HowYouSeeIt = () => {
  const [mode, setMode] = useAtom(themeModeAtom)
  const [contrast, setContrast] = useAtom(themeContrastAtom)
  const [vision, setVision] = useAtom(themeVisionAtom)
  const choice = useAtomValue(themeChoiceAtom)

  let pinned: string | undefined
  if (choice.pin) pinned = choice.pin === 'light' ? t`This project is always light.` : t`This project is always dark.`

  // A write the browser refused changed nothing: say so, or the click looks like it did nothing.
  const saved = (ok: boolean) => {
    if (!ok) toast.error(storageRefused())
  }

  return (
    <section>
      <SectionHeader title={t`How you see it`} />
      <Segments
        label={t`Mode`}
        description={pinned}
        options={MODES}
        value={mode}
        onChange={next => saved(setMode(next))}
      />
      <Segments label={t`Contrast`} options={CONTRASTS} value={contrast} onChange={next => saved(setContrast(next))} />
      <Segments label={t`Colour vision`} options={VISIONS} value={vision} onChange={next => saved(setVision(next))} />
      <SettingRow
        label={t`Language`}
        description={t`Your data, the docs, support and alert emails stay as they are.`}
        field
        control={<LanguageSelect />}
      />
    </section>
  )
}

export default HowYouSeeIt
