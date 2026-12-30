import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Component, type ReactNode, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { initChat } from './analytics/chatwoot'
import { initAnalytics } from './analytics/pug'
import { initSentry } from './analytics/sentry'
import { demoHandoffUrl } from './auth/demo'
import { TooltipProvider } from './components/ui/tooltip'
import { keepTabFresh } from './lib/fresh-tab'
import { i18n } from './lib/language'
import { loadLanguage } from './lib/languages'
import { noteNeededWidths } from './lib/print-width'
import { tolerateTranslatedText } from './lib/translated-text'
import './index.css'

const checkBrowserStorage = () => {
  try {
    const k = '__storage_test__'
    localStorage.setItem(k, '1')
    localStorage.removeItem(k)
    sessionStorage.setItem(k, '1')
    sessionStorage.removeItem(k)
    return true
  } catch {
    return false
  }
}

const explainNoStorage = () => {
  const root = document.getElementById('root')!
  const container = document.createElement('div')
  container.style.cssText =
    'min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif'
  const inner = document.createElement('div')
  inner.style.cssText = 'text-align:center;max-width:24rem'
  const title = document.createElement('p')
  title.style.cssText = 'font-size:14px;font-weight:500;margin-bottom:4px'
  title.textContent = t`Unsupported browser environment`
  const desc = document.createElement('p')
  desc.style.cssText = 'font-size:12px;color:#888'
  desc.textContent = t`This app requires localStorage and sessionStorage. Please disable private browsing restrictions or try a different browser.`
  inner.append(title, desc)
  container.append(inner)
  root.append(container)
}

if (!checkBrowserStorage()) {
  explainNoStorage()
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  throw new Error('Browser storage unavailable')
}

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('Uncaught error:', error, info)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center">
          <div className="text-center">
            <p className="text-sm text-muted-foreground mb-4">
              <Trans>Something went wrong.</Trans>
            </p>
            <button
              className="text-sm text-link hover:underline underline-offset-4"
              onClick={() => window.location.reload()}
            >
              <Trans>Reload</Trans>
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

// Sentry first, so the root's handlers below exist before first render.
const rootOptions = initSentry()

const demoHandoff = window.location.pathname === '/demo' ? demoHandoffUrl() : null

const start = () => {
  document.documentElement.lang = i18n.locale
  // Outside React on purpose. init() fires the first page_view, so it wants one run in a fixed order:
  // after the storage guard above (the SDK persists identity in localStorage), and before render so
  // that page_view carries the entry URL. init() is idempotent (it no-ops on a second call), so this
  // is about ordering, not guarding a StrictMode double-init: an effect would run after first paint,
  // and only stays single-fire as long as it has no destroy() cleanup for StrictMode's remount to trip.
  initAnalytics()
  initChat()

  // Before React mounts: a session's first requests can refresh its token, and leaving mid-refresh strands the old one,
  // which the backend then reads as reuse and revokes the whole session.
  if (demoHandoff) {
    window.location.replace(demoHandoff)
    return
  }
  tolerateTranslatedText()
  // Not in App, so that it also gets a newer version to a tab whose app has crashed.
  keepTabFresh()
  window.addEventListener('beforeprint', noteNeededWidths)
  createRoot(document.getElementById('root')!, rootOptions).render(
    <StrictMode>
      <ErrorBoundary>
        <TooltipProvider>
          <App />
        </TooltipProvider>
      </ErrorBoundary>
    </StrictMode>,
  )
}

// While the stylesheet is missing the page still reloads (index.html), and nothing may be under way then. Nor is
// anything drawn before its language is here. The way to the demo needs neither.
if (demoHandoff) start()
else void Promise.all([window.stylesheetReady, loadLanguage()]).then(start)
