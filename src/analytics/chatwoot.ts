import { i18n } from '@/lib/language'

type ChatwootUser = { email?: string; name?: string; company_name?: string }

declare global {
  interface Window {
    chatwootSettings?: Record<string, unknown>
    chatwootSDK?: { run: (options: { websiteToken: string; baseUrl: string }) => void }
    $chatwoot?: {
      isOpen: boolean
      toggle: (state?: 'open' | 'close') => void
      setUser: (identifier: string, user: ChatwootUser) => void
      setCustomAttributes: (attributes: Record<string, string>) => void
      reset: () => void
    }
  }
}

const BASE_URL = 'https://app.chatwoot.com'
const websiteToken = (import.meta.env.VITE_CHATWOOT_WEBSITE_TOKEN ?? '').trim()

export const chatEnabled = websiteToken !== ''

let unread = false
const listeners = new Set<() => void>()
const setUnread = (next: boolean) => {
  unread = next
  for (const listener of listeners) listener()
}

export const chatUnread = () => unread
export const subscribeChatUnread = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Chatwoot's own codes, where they aren't ours. English sends none, so the chat stays in our account's language.
const CHAT_LOCALES = new Map([
  ['pt', 'pt_BR'],
  ['zh', 'zh_CN'],
])

export const initChat = () => {
  if (!chatEnabled || window.chatwootSDK) return
  window.chatwootSettings = {
    hideMessageBubble: true,
    position: 'right',
    type: 'standard',
    darkMode: 'auto',
    ...(i18n.locale !== 'en' && { locale: CHAT_LOCALES.get(i18n.locale) ?? i18n.locale }),
  }
  window.addEventListener('chatwoot:on-message', () => setUnread(true))
  const script = document.createElement('script')
  script.src = `${BASE_URL}/packs/js/sdk.js`
  script.async = true
  script.onload = () => window.chatwootSDK?.run({ websiteToken, baseUrl: BASE_URL })
  document.head.appendChild(script)
}

export const chatOpen = () => window.$chatwoot?.isOpen ?? false

export const toggleChat = () => {
  setUnread(false)
  window.$chatwoot?.toggle()
}

export type ChatIdentity = { customerId: string; email: string; orgName?: string }

export const identifyChat = ({ customerId, email, orgName }: ChatIdentity) => {
  window.$chatwoot?.setUser(customerId, { email, ...(orgName && { company_name: orgName }) })
}

// Drops the previous user's conversation so the next person on this browser can't read it.
export const resetChat = () => window.$chatwoot?.reset()
