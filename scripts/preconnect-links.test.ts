// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { preconnectLinks } from './preconnect-links'

const PUG = '<link rel="preconnect" href="https://pug.sh" />'
const DOCS = '<link rel="preconnect" href="https://docs.pug.sh" />'
const own = (origin: string) => `<link rel="preconnect" href="${origin}" crossorigin />`

describe('preconnectLinks', () => {
  it.each([
    [{}, [PUG, DOCS]],
    [{ VITE_AIR_GAP: 'false' }, [PUG, DOCS]],
    [{ VITE_AIR_GAP: ' true ' }, []],
    [{ VITE_AIR_GAP: 'true', VITE_MAP_ASSETS_URL: 'https://maps.internal/assets/' }, [own('https://maps.internal')]],
    [{ VITE_AIR_GAP: 'true', VITE_MAP_ASSETS_URL: 'not a url' }, []],
    // A host:port with no scheme parses as a scheme of its own, whose origin is the string 'null'.
    [{ VITE_AIR_GAP: 'true', VITE_MAP_ASSETS_URL: 'maps.internal:8443/assets' }, []],
    [{ VITE_MAP_ASSETS_URL: 'https://maps.pug.sh' }, [PUG, DOCS, own('https://maps.pug.sh')]],
    [{ VITE_API_BASE_URL: 'https://api.pug.sh/' }, [own('https://api.pug.sh'), PUG, DOCS]],
    [{ VITE_AIR_GAP: 'true', VITE_API_BASE_URL: 'http://pug.internal:3000' }, [own('http://pug.internal:3000')]],
    // The page's own origin, whose connection is open already.
    [{ VITE_AIR_GAP: 'true', VITE_API_BASE_URL: '/api' }, []],
  ])('for %j', (env, expected) => {
    expect(preconnectLinks(env)).toEqual(expected)
  })
})
