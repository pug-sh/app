import { act, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { memo } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { compiledThemeAtom, themeModeAtom } from '@/data/theme.atoms'
import { pugDataPalette, setSeriesPalette } from '@/lib/event-colors'
import { categoryColor } from '@/lib/note-categories'
import { fakeResponse } from '@/test/fake-response'
import { CategoryDot, CategoryToggle, NoteChip } from './note-chip'

const faceIn = (container: HTMLElement) => container.querySelector('[data-chip-face]') as HTMLElement

afterEach(() => setSeriesPalette(pugDataPalette('light')))

it('is fainter when it is muted', () => {
  const { container } = render(
    <NoteChip muted note={{ emoji: '', category: Category.RELEASE, origin: Origin.PERSON }} />,
  )

  expect(faceIn(container).querySelector('img')?.classList.contains('opacity-60')).toBe(true)
})

// The rail's bars are memoized, and a category's color is no CSS variable.
it('takes the color of a theme picked while it shows', () => {
  const store = createStore()
  const Kept = memo(() => <CategoryDot category={Category.RELEASE} />)
  store.set(themeModeAtom, 'light')
  const { container } = render(
    <Provider store={store}>
      <Kept />
    </Provider>,
  )
  const dot = () => (container.firstElementChild as HTMLElement).style.backgroundColor
  const light = dot()

  act(() => {
    store.set(themeModeAtom, 'dark')
    // As App does while it renders.
    setSeriesPalette(store.get(compiledThemeAtom).data)
  })

  expect(dot()).toBe(categoryColor(Category.RELEASE))
  expect(dot()).not.toBe(light)
})

it('a picked category has a check, so more than its color tells', () => {
  render(
    <>
      <CategoryToggle category={Category.RELEASE} picked onClick={() => {}} />
      <CategoryToggle category={Category.INCIDENT} picked={false} onClick={() => {}} />
    </>,
  )

  expect(screen.getByRole('button', { name: 'Release', pressed: true }).querySelector('svg')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Incident', pressed: false }).querySelector('svg')).toBeNull()
})

describe('a note with a link', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  // As the icon service answers: an icon for these sites, and a blank SVG for any other.
  const serveIcons = (...sites: string[]) => {
    const fetcher = vi.fn(async (url: string) =>
      fakeResponse('', {
        headers: { 'content-type': sites.some(site => url.endsWith(`/${site}`)) ? 'image/png' : 'image/svg+xml' },
      }),
    )
    vi.stubGlobal('fetch', fetcher)
    return fetcher
  }
  const linked = (uri: string, emoji = '') => ({ emoji, uri, category: Category.RELEASE, origin: Origin.PERSON })
  const drawn = (container: HTMLElement) =>
    [...container.querySelectorAll('[data-chip-face] img')].map(img => img.getAttribute('src'))

  it("draws its site's icon in place of its category's emoji, but not of one someone picked", async () => {
    serveIcons('github.com')
    const { container } = render(
      <>
        <NoteChip note={linked('https://github.com/pug-sh/pug/releases/1')} />
        <NoteChip note={linked('https://github.com/pug-sh', '\u{1f389}')} />
        <NoteChip note={linked('https://no-icon.dev/launch')} />
      </>,
    )

    await waitFor(() => expect(drawn(container)[0]).toBe('https://favicons.pug.sh/github.com'))
    // The service had no icon for the last one.
    expect(drawn(container)).toEqual(['https://favicons.pug.sh/github.com', '/twemoji/1f389.svg', '/twemoji/1f680.svg'])
  })

  it('asks nothing about a site only a private network knows, nor in an air-gapped build', () => {
    const fetcher = serveIcons('grafana.internal', 'example.org')
    render(<NoteChip note={linked('https://grafana.internal/d/1')} />)
    vi.stubEnv('VITE_AIR_GAP', 'true')
    const { container } = render(<NoteChip note={linked('https://example.org/x')} />)

    expect(fetcher).not.toHaveBeenCalled()
    expect(drawn(container)).toEqual(['/twemoji/1f680.svg'])
  })

  // An app can put what it read of a project in a site's name, and the request for its icon would send that out.
  it('asks nothing about a site an app chose', () => {
    const fetcher = serveIcons('chosen.example.com')
    const { container } = render(
      <NoteChip note={{ ...linked('https://chosen.example.com/launch'), uriSetByClient: true }} />,
    )

    expect(fetcher).not.toHaveBeenCalled()
    expect(drawn(container)).toEqual(['/twemoji/1f680.svg'])
  })
})
