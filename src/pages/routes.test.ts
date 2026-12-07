import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { matchRoute, useRouter } from 'wouter'
import { routes } from './routes'

// public/ never enters the module graph, so a renamed page leaves llms.txt naming its old path.
describe('llms.txt', () => {
  it('names only pages that exist', () => {
    const { parser } = renderHook(() => useRouter()).result.current
    const text = readFileSync(join(process.cwd(), 'public', 'llms.txt'), 'utf8')
    const paths = [...text.matchAll(/`(\/p\/<projectId>\/[^`]*)`/g)].map(([, path]) => path.replace(/<[^>]+>/g, 'x1'))

    expect(paths.length).toBeGreaterThan(10)
    expect(paths.filter(path => !Object.keys(routes).some(route => matchRoute(parser, route, path)[0]))).toEqual([])
  })
})

// One route serves both views of a session, so switching between them keeps the page, and the session it loaded.
describe('a session', () => {
  it('draws its journey on the route that draws the session', () => {
    const { parser } = renderHook(() => useRouter()).result.current
    const routeOf = (path: string) => Object.keys(routes).filter(route => matchRoute(parser, route, path)[0])
    const session = routeOf('/p/p1/profiles/u1/sessions/s1')
    expect(session).toHaveLength(1)
    expect(routeOf('/p/p1/profiles/u1/sessions/s1/journey')).toEqual(session)
  })
})
