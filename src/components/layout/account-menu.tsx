import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { ChevronsUpDown, LogOut } from 'lucide-react'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { fetchMeAtom, meAtom, meStatusAtom, signOutAtom } from '@/auth/auth.atoms'
import { isDemoHost, isDemoSessionAtom } from '@/auth/demo'
import { CountryFlag } from '@/components/country-flag'
import { NameChip } from '@/components/name-chip'
import { SOCIAL_LINKS } from '@/components/social-links'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { storageRefused } from '@/data/theme.atoms'
import { i18n } from '@/lib/language'
import { chooseLanguage, LANGUAGE_FLAGS, LANGUAGES, type Language } from '@/lib/languages'

export const AccountMenu = () => {
  const email = useAtomValue(meAtom)?.email
  const meStatus = useAtomValue(meStatusAtom)
  const fetchMe = useSetAtom(fetchMeAtom)
  const signOut = useSetAtom(signOutAtom)
  const isDemo = useAtomValue(isDemoSessionAtom)
  const label = email ?? (meStatus === 'error' ? t`Account` : null)
  const otherLanguages = (Object.keys(LANGUAGES) as Language[]).filter(id => id !== i18n.locale)

  useEffect(() => {
    if (meStatus === 'idle') fetchMe()
  }, [meStatus, fetchMe])

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {/* A failed fetch never returns to idle, so opening the menu is its retry. */}
        <DropdownMenu
          onOpenChange={open => {
            if (open && meStatus === 'error') fetchMe()
          }}
        >
          {/* Outside <main>, so autocapture would otherwise send the address as the click's text. */}
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                tooltip={t`Account`}
                aria-label={email ? t`Account, ${email}` : t`Account`}
              />
            }
            data-pug-no-capture
          >
            {label ? (
              <NameChip name={email} fallback="A" className="size-8 rounded-full text-sm" />
            ) : (
              <Skeleton className="size-8 shrink-0 rounded-full bg-muted-foreground/15" />
            )}
            <span
              translate={email ? 'no' : undefined}
              className="min-w-0 flex-1 truncate text-left group-data-[collapsible=icon]:hidden"
            >
              {label ?? <Skeleton className="h-3 w-28 bg-muted-foreground/15" />}
            </span>
            <ChevronsUpDown className="ml-auto size-3.5 text-muted-foreground group-data-[collapsible=icon]:hidden" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" sideOffset={6} className="min-w-56 p-1.5" data-pug-no-capture>
            {SOCIAL_LINKS.map(({ label, href, Icon }) => (
              <DropdownMenuItem key={label} translate="no" render={<a href={href} target="_blank" rel="noreferrer" />}>
                <Icon />
                {label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            {otherLanguages.map(id => (
              <DropdownMenuItem
                key={id}
                lang={id}
                translate="no"
                onClick={() => {
                  if (!chooseLanguage(id)) toast.error(storageRefused())
                }}
              >
                <CountryFlag code={LANGUAGE_FLAGS[id]} />
                {LANGUAGES[id]}
              </DropdownMenuItem>
            ))}
            {/* Signing the demo viewer out on its own origin would only start the demo again. */}
            {!(isDemoHost() && isDemo) && (
              // Dropping the /p/:projectId URL is App's job, not this item's: it has to happen for a
              // session that expires too, which has no button to hang off. See App.tsx.
              <DropdownMenuItem onClick={() => signOut()}>
                <LogOut />
                <Trans>Sign out</Trans>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
