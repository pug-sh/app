import { type ComponentType, lazy, useState } from 'react'
import { reportError } from '@/analytics/sentry'

type Module = { default: ComponentType }

declare global {
  interface Window {
    // In index.html, since the app's first script can go missing too. Settles only when no reload is coming.
    reloadWhenFilesArrive: () => Promise<void>
  }
}

const isChunkLoadError = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false
  return /dynamically imported module|module script|Loading chunk|Failed to fetch|load failed|preload CSS/i.test(
    error.message,
  )
}

const loadWithRetry = async (loader: () => Promise<Module>) => {
  try {
    return await loader()
  } catch (error) {
    if (!isChunkLoadError(error)) throw error

    console.error('[lazyWithRetry] Chunk load failed:', error)
    // The dev server says what is wrong with a page it can't compile, and a reload would clear that.
    const recovery = import.meta.env.PROD ? window.reloadWhenFilesArrive() : Promise.resolve()
    void recovery.then(() => reportError(error))
    // Say so while the reload can still come: a late one waits up to sixteen seconds. Most pages are back before two.
    await Promise.race([recovery, new Promise(resolve => setTimeout(resolve, 2000))])
    return {
      default: () => (
        <div className="min-h-screen flex items-center justify-center">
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
      ),
    }
  }
}

export const lazyWithRetry = (loader: () => Promise<Module>) => {
  let fetching: Promise<Module> | undefined
  let loading: Promise<Module> | undefined
  let loaded: Module | undefined
  const fetchOnce = () => (fetching ??= loader())
  const keep = (module: Module) => (loaded = module)
  const preload = () => {
    if (loading) return loading
    loading = loadWithRetry(fetchOnce).then(keep)
    // Rejections reach the error boundary through React.lazy; a preload nothing renders stays quiet.
    loading.catch(() => {})
    return loading
  }
  // For a page nobody has opened yet, so one that fails to load doesn't reload the tab until it is. It isn't fetched again
  // then: a script that failed to load keeps failing until the tab reloads.
  const prefetch = () => fetchOnce().then(keep, () => {})
  const Lazy = lazy(preload)
  // React.lazy suspends on first render even with its chunk loaded, and React holds a shown fallback 300ms.
  // Chosen once per mount: a concurrent render can commit <Lazy> resolved, and swapping the type would remount.
  const LazyComponent = (props: object) => {
    const [Component] = useState(() => loaded?.default ?? Lazy)
    return <Component {...props} />
  }
  return Object.assign(LazyComponent, { preload, prefetch })
}
