import { type ComponentType, lazy, useState } from 'react'
import { reportError } from '@/analytics/sentry'
import { changesAnswered } from '@/network/transport'
import { cn } from './utils'

type Module = { default: ComponentType }

declare global {
  // Both in index.html, since the app's first files can go missing too. A Content-Security-Policy can refuse its scripts.
  interface Window {
    // Settles only when no reload is coming.
    reloadWhenFilesArrive?: (mayReload?: () => Promise<boolean>) => Promise<void>
    stylesheetReady?: Promise<void>
  }
}

const isChunkLoadError = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false
  return /dynamically imported module|module script|Loading chunk|Failed to fetch|load failed|preload CSS/i.test(
    error.message,
  )
}

const Missing = ({ className }: { className?: string }) => (
  <div className={cn('min-h-screen flex items-center justify-center px-4', className)}>
    <div className="text-center">
      <p className="text-sm font-medium mb-1">Failed to load page. Please refresh.</p>
      <button
        onClick={() => window.location.reload()}
        className="mt-3 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-muted transition-colors"
      >
        Refresh
      </button>
    </div>
  </div>
)

// How often someone did something, or left the page with Back. A double click on a link counts once, or its second click
// would call off the reload for the page that the first one opened.
let uses = 0
const count = (event: Event) => {
  if (!(event instanceof UIEvent && event.detail > 1)) uses++
}
for (const type of ['click', 'input', 'popstate']) window.addEventListener(type, count, true)

const loadWithRetry = async (loader: () => Promise<Module>, messageClass?: string) => {
  const usesBefore = uses
  try {
    return await loader()
  } catch (error) {
    if (!isChunkLoadError(error)) throw error

    console.error('[lazyWithRetry] Chunk load failed:', error)
    // Whatever someone has done since it opened, a reload would lose, or come on the page they went on to.
    const untouched = () => uses === usesBefore
    const mayReload = async () => {
      await changesAnswered()
      // Offline it would leave the browser's own error page in place of the app.
      return untouched() && navigator.onLine
    }
    // The dev server says what is wrong with a page it can't compile, and a reload would clear that.
    const recovery = import.meta.env.PROD ? window.reloadWhenFilesArrive?.(mayReload) : undefined
    void Promise.resolve(recovery).then(() => untouched() && reportError(error))
    // The message comes after two seconds, whether or not a reload still can.
    await Promise.race([recovery, new Promise(resolve => setTimeout(resolve, 2000))])
    return { default: () => <Missing className={messageClass} /> }
  }
}

export const lazyWithRetry = (loader: () => Promise<Module>, messageClass?: string) => {
  let fetching: Promise<Module> | undefined
  let loaded: Module | undefined
  const fetchOnce = () => (fetching ??= loader().then(module => (loaded = module)))
  // Ahead of time, so one that fails says nothing and doesn't reload the tab until it is drawn. It isn't fetched again
  // then: a script that failed to load keeps failing until the tab reloads.
  const prefetch = () =>
    fetchOnce().then(
      () => {},
      () => {},
    )
  const Lazy = lazy(() => loadWithRetry(fetchOnce, messageClass))
  // React.lazy suspends on first render even with its chunk loaded, and React holds a shown fallback 300ms.
  // Chosen once per mount: a concurrent render can commit <Lazy> resolved, and swapping the type would remount.
  const LazyComponent = (props: object) => {
    const [Component] = useState(() => loaded?.default ?? Lazy)
    return <Component {...props} />
  }
  return Object.assign(LazyComponent, { prefetch })
}
