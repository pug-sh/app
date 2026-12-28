import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { storageRefused } from '@/data/theme.atoms'
import { i18n } from '@/lib/language'
import { chooseLanguage, LANGUAGES, type Language } from '@/lib/languages'

// Shows the language the page is in, not the one chosen: where its file didn't load, choosing it again tries again.
export const LanguageSelect = ({ className, contentClassName }: { className?: string; contentClassName?: string }) => (
  <Select
    items={LANGUAGES}
    value={i18n.locale as Language}
    onValueChange={language => {
      if (language && !chooseLanguage(language)) toast.error(storageRefused())
    }}
  >
    <SelectTrigger size="sm" aria-label={t`Language`} className={className}>
      <SelectValue translate="no" />
    </SelectTrigger>
    <SelectContent alignItemWithTrigger={false} className={contentClassName}>
      {Object.entries(LANGUAGES).map(([id, name]) => (
        <SelectItem key={id} value={id} lang={id} translate="no">
          {name}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
)
