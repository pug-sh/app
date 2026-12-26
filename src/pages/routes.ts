import type { ComponentType } from 'react'
import { matchRoute, type Parser } from 'wouter'
import { lazyWithRetry } from '@/lib/lazy'

type PageModule = { default: ComponentType }

type RouteDef = {
  component: ReturnType<typeof lazyWithRetry>
}

const pages = import.meta.glob<PageModule>('./routegen/**/index.page.tsx')

export const routes: Record<string, RouteDef> = {}

const isDynamicSegment = (segment: string) => segment.startsWith('[') && segment.endsWith(']')

const compareRouteKeys = (a: string, b: string) => {
  const aSegments = a.split('/').slice(2, -1)
  const bSegments = b.split('/').slice(2, -1)
  const sharedLength = Math.min(aSegments.length, bSegments.length)

  for (let i = 0; i < sharedLength; i++) {
    const aDynamic = isDynamicSegment(aSegments[i])
    const bDynamic = isDynamicSegment(bSegments[i])
    if (aDynamic !== bDynamic) return aDynamic ? 1 : -1
  }

  if (aSegments.length !== bSegments.length) return bSegments.length - aSegments.length
  return a.localeCompare(b)
}

// A page that draws more than one view under its own address, as one route, so moving between its views keeps it
// mounted with what it loaded: a session draws its journey at `/journey`.
const VIEW_TAILS: Record<string, string> = {
  '/p/:projectId/profiles/:profileId/sessions/:sessionId': '/:view?',
}

for (const [key, loader] of Object.entries(pages).sort(([a], [b]) => compareRouteKeys(a, b))) {
  const page =
    '/p/:projectId/' +
    key
      .split('/')
      .slice(2, -1)
      .map(s => (isDynamicSegment(s) ? ':' + s.slice(1, -1) : s))
      .join('/')
  const path = page + (VIEW_TAILS[page] ?? '')

  routes[path] = { component: lazyWithRetry(loader) }
}

export const OVERVIEW_ROUTE = '/p/:projectId/overview'
export const LIVE_ROUTE = '/p/:projectId/live'

export const routeOf = (parser: Parser, pathname: string) =>
  Object.keys(routes).find(route => matchRoute(parser, route, pathname)[0])

// Like ProjectRedirect: a path no route claims lands on the overview, and a project-less one keeps its page.
export const landingRoute = (parser: Parser, pathname: string) => {
  if (!pathname.startsWith('/p/')) {
    const kept = `/p/:projectId${pathname}`
    return kept in routes ? kept : OVERVIEW_ROUTE
  }
  return routeOf(parser, pathname) ?? OVERVIEW_ROUTE
}
