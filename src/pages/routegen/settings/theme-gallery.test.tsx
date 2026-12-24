import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installedThemesAtom, themeContrastAtom, themeVisionAtom } from '@/data/theme.atoms'
import { themeCatalogAtom } from '@/data/theme-catalog.atoms'
import { serveByUrl } from '@/test/serve'
import { applyTheme, findTile, MOSS, openTheme, panel, themeList, tile, tileNames } from '@/test/theme-gallery'
import { CLAY_LIST, LIST_URL, listOf } from '@/test/theme-repository'
import type { InstalledTheme } from '@/theme/library'
import ThemeGallery from './theme-gallery'
import type { SharedUse } from './theme-url-field'

const light = (name: string) => ({
  slug: name.toLowerCase(),
  releases: ['1.0.0'],
  latest: { version: 1, name, variants: { light: { colors: { background: '#fafafa' } } } },
})
const listing = (...names: string[]) => listOf(...names.map(light))
const EIGHT = listing('Moss', 'Slate', 'Ember', 'Iris', 'Fern', 'Dune', 'Rust', 'Opal')
const OPAL_FILE = 'https://themes.pug.sh/opal/1/theme.json'

type Props = Partial<Parameters<typeof ThemeGallery>[0]>

const mount = (props: Props = {}, themes: InstalledTheme[] = []) => {
  const store = createStore()
  if (themes.length > 0) store.set(installedThemesAtom, themes)
  const onUse = vi.fn()
  const ui = (next: Props) => (
    <Provider store={store}>
      <ThemeGallery
        held={null}
        fileLabel="Use this theme"
        actions={theme => ({ buttons: [{ id: 'use', label: 'Use this theme', onClick: () => onUse(theme) }] })}
        onUseFile={() => {}}
        {...next}
      />
    </Provider>
  )
  const { rerender } = render(ui(props))
  return { store, onUse, rerender: (next: Props) => rerender(ui(next)) }
}

const serve = (list: string) => serveByUrl({ [LIST_URL]: list })
const search = (value: string) => fireEvent.change(screen.getByLabelText('Search themes'), { target: { value } })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('ThemeGallery toolbar', () => {
  it('shows only Add a theme with six themes or fewer', async () => {
    serve(listing('Moss', 'Slate', 'Ember', 'Iris', 'Fern'))
    mount()
    await findTile('Moss, Light only')
    expect(screen.queryByLabelText('Search themes')).toBeNull()
    expect(screen.getByRole('button', { name: 'Add a theme' })).toBeTruthy()
  })

  it('adds search, source and order above six', async () => {
    serve(listing('Moss', 'Slate', 'Ember', 'Iris', 'Fern', 'Dune'))
    mount()
    await findTile('Moss, Light only')
    expect(screen.getByLabelText('Search themes')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Order' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^All sources/ })).toBeTruthy()
  })

  // Review Focus 1: no control that's gone can hide a theme.
  it('drops a filter the toolbar no longer shows', async () => {
    serve(EIGHT)
    const { store } = mount()
    await findTile('Moss, Light only')
    search('moss')
    expect(tileNames()).toEqual(['Moss, Light only'])
    serve(listing('Slate'))
    await act(() => store.set(themeCatalogAtom))
    expect(screen.queryByLabelText('Search themes')).toBeNull()
    expect(tileNames()).toEqual(['Pug', 'Slate, Light only'])
  })
})

describe('ThemeGallery tiles', () => {
  it('draws tiles in the member’s own contrast and colour vision', () => {
    serveByUrl({})
    const { store } = mount()
    const ink = () => tile('Pug').querySelector('rect[x="44"]')?.getAttribute('fill')
    const line = () => tile('Pug').querySelector('path[fill="none"]')?.getAttribute('stroke')
    expect(ink()).toBe('oklch(0.420237 0 0)')
    expect(line()).toBe('#666ed8')
    act(() => {
      store.set(themeContrastAtom, 'high')
    })
    expect(ink()).toBe('oklch(0.313357 0 0)')
    act(() => {
      store.set(themeVisionAtom, 'colourblind')
    })
    expect(line()).toBe('#005181')
  })
})

describe('ThemeGallery groups', () => {
  it('shows every theme list.json names and no other, so a new theme needs no change here', async () => {
    serve(listing('Moss', 'Slate', 'Ember'))
    mount()
    await findTile('Moss, Light only')
    expect(tileNames()).toEqual(['Pug', 'Moss, Light only', 'Slate, Light only', 'Ember, Light only'])
  })

  it('lists them after the built-ins, with who made them and when', async () => {
    serve(CLAY_LIST)
    mount()
    await openTheme('Clay')
    expect(tileNames()).toEqual(['Pug', 'Clay'])
    expect(within(panel()).getByText('· by Pug · created Oct 2026 · themes.pug.sh')).toBeTruthy()
    expect(within(panel()).getByText('Warm linen paper.')).toBeTruthy()
  })

  it('names each group for a screen reader', async () => {
    serve(EIGHT)
    mount()
    await findTile('Moss, Light only')
    expect(screen.getByRole('group', { name: 'Built in' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'themes.pug.sh' })).toBeTruthy()
  })

  it('shows two rows of a long group, and the rest on request', async () => {
    serve(EIGHT)
    mount()
    await findTile('Moss, Light only')
    const group = screen.getByRole('group', { name: 'themes.pug.sh' })
    const tiles = () => within(group).getAllByRole('button', { pressed: false })
    expect(tiles()).toHaveLength(6)
    fireEvent.click(within(group).getByRole('button', { name: 'Show all 8' }))
    expect(tiles()).toHaveLength(8)
    fireEvent.click(within(group).getByRole('button', { name: 'Show less' }))
    expect(tiles()).toHaveLength(6)
  })

  it('has nothing to open when two rows hold the group', async () => {
    serve(listing('Moss', 'Slate', 'Ember', 'Iris', 'Fern', 'Dune'))
    mount()
    await findTile('Moss, Light only')
    const group = screen.getByRole('group', { name: 'themes.pug.sh' })
    expect(within(group).getAllByRole('button', { pressed: false })).toHaveLength(6)
    expect(within(group).queryByRole('button', { name: /^Show/ })).toBeNull()
  })

  it('shows two rows on a phone too, where a row holds two', async () => {
    vi.stubGlobal('innerWidth', 390)
    serve(EIGHT)
    mount()
    await findTile('Moss, Light only')
    const group = screen.getByRole('group', { name: 'themes.pug.sh' })
    expect(within(group).getAllByRole('button', { pressed: false })).toHaveLength(4)
  })

  it('keeps the theme in use in a collapsed group', async () => {
    serve(EIGHT)
    mount({ held: { target: OPAL_FILE, family: null } })
    expect((await findTile('Opal, Light only')).getAttribute('aria-pressed')).toBe('true')
  })

  it('says when the theme repository can’t be read, and keeps what it last listed', async () => {
    serve(listing('Moss'))
    const { store } = mount()
    await findTile('Moss, Light only')
    serveByUrl({})
    await act(() => store.set(themeCatalogAtom))
    expect(screen.getByText('Couldn’t reach themes.pug.sh.')).toBeTruthy()
    expect(tile('Moss, Light only')).toBeTruthy()
  })

  it('says nothing about a repository while its first read loads', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    mount()
    expect(screen.queryByRole('group', { name: 'themes.pug.sh' })).toBeNull()
    expect(screen.queryByText(/Couldn’t reach/)).toBeNull()
  })

  it('reads as complete with no repository at all', () => {
    vi.stubEnv('VITE_AIR_GAP', 'true')
    const fetcher = serveByUrl({})
    mount()
    expect(tileNames()).toEqual(['Pug'])
    expect(screen.queryByLabelText('Search themes')).toBeNull()
    expect(screen.getByText('No theme repositories here yet.')).toBeTruthy()
    expect(screen.queryByText(/Couldn’t reach/)).toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('ThemeGallery flat lists', () => {
  const mounted = async () => {
    serve(EIGHT)
    mount()
    await findTile('Moss, Light only')
  }

  it('flattens a search across groups, and tiles carry their source', async () => {
    await mounted()
    search('o')
    expect(screen.queryByRole('group', { name: 'themes.pug.sh' })).toBeNull()
    expect(tile('Moss, Light only').textContent).toContain('themes.pug.sh')
  })

  it('says when nothing matches', async () => {
    await mounted()
    search('zzz')
    expect(screen.getByText('No theme matches that.')).toBeTruthy()
  })

  it('orders A to Z across every source', async () => {
    await mounted()
    fireEvent.click(screen.getByRole('button', { name: 'A to Z' }))
    expect(tileNames()[0]).toBe('Dune, Light only')
  })

  it('filters by source', async () => {
    await mounted()
    fireEvent.click(screen.getByRole('button', { name: /^All sources/ }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^themes\.pug\.sh/ }))
    expect(within(themeList()).queryByRole('button', { name: 'Pug' })).toBeNull()
    expect(tileNames()).toHaveLength(8)
  })
})

describe('ThemeGallery panel', () => {
  it('opens one theme at a time, straight after its tile, and closes it on a second click', async () => {
    serveByUrl({})
    mount({}, [MOSS])
    await openTheme('Pug')
    expect(tile('Pug').nextElementSibling).toBe(panel())
    await openTheme('Moss')
    expect(screen.getAllByRole('region')).toHaveLength(1)
    fireEvent.click(tile('Moss'))
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('returns focus to the tile when its panel closes', async () => {
    serveByUrl({})
    mount()
    await openTheme('Pug')
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close' }))
    expect(document.activeElement).toBe(tile('Pug'))
  })

  it('writes nothing when a theme opens or closes', async () => {
    serveByUrl({})
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const { onUse } = mount({}, [MOSS])
    await openTheme('Pug')
    await openTheme('Moss')
    fireEvent.click(tile('Moss'))
    expect(setItem).not.toHaveBeenCalled()
    expect(onUse).not.toHaveBeenCalled()
  })

  it('asks its host for the open theme’s buttons, and hands it back from them', async () => {
    serveByUrl({})
    const { onUse } = mount({}, [MOSS])
    await applyTheme('Moss')
    expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ id: MOSS.id }))
  })

  it('names a checked link’s button as its host asks', async () => {
    serveByUrl({ 'https://example.com/moss.json': MOSS.text })
    mount({ fileLabel: 'Use in this project' })
    fireEvent.click(screen.getByRole('button', { name: 'Add a theme' }))
    fireEvent.change(screen.getByLabelText('Theme URL'), { target: { value: 'example.com/moss.json' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    expect(await screen.findByRole('button', { name: 'Use in this project' })).toBeTruthy()
  })
})

describe('ThemeGallery add a theme', () => {
  it('expands Add a theme in place, with a link and a file', () => {
    serveByUrl({})
    mount()
    expect(screen.queryByLabelText('Theme URL')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add a theme' }))
    expect(screen.getByLabelText('Theme URL')).toBeTruthy()
    expect(screen.getByLabelText('Theme file')).toBeTruthy()
  })
})

describe('ThemeGallery shared use', () => {
  const sharedUse = (overrides: Partial<SharedUse> = {}): SharedUse => ({
    label: 'Set as project default',
    heldLabel: 'Project default',
    holds: undefined,
    disabled: false,
    onUse: vi.fn(),
    ...overrides,
  })
  const checkLink = (value: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Add a theme' }))
    fireEvent.change(screen.getByLabelText('Theme URL'), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
  }

  it('offers a checked link a second use, and says whose browsers load the file', async () => {
    serveByUrl({ 'https://example.com/moss.json': MOSS.text })
    const use = sharedUse()
    mount({ sharedUse: use })
    checkLink('example.com/moss.json')
    fireEvent.click(await screen.findByRole('button', { name: 'Set as project default' }))
    expect(screen.getByText('Members’ browsers will load this file from example.com.')).toBeTruthy()
    expect(use.onUse).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://example.com/moss.json' }))
  })

  it('holds the second use once it holds the file, keeping its element, with its note', async () => {
    serveByUrl({ 'https://example.com/moss.json': MOSS.text })
    const { rerender } = mount({ sharedUse: sharedUse() })
    checkLink('example.com/moss.json')
    const button = await screen.findByRole('button', { name: 'Set as project default' })
    rerender({ sharedUse: sharedUse({ holds: 'https://example.com/moss.json', note: <p>under it</p> }) })
    expect(button.textContent).toBe('Project default')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByText('under it')).toBeTruthy()
  })

  it('offers the second use when the file lacks the mode the first one requires', async () => {
    serveByUrl({
      'https://example.com/linen.json': JSON.stringify({
        version: 1,
        name: 'Linen',
        variants: { light: { colors: { background: '#f3eee4' } } },
      }),
    })
    mount({ requires: 'dark', sharedUse: sharedUse() })
    checkLink('example.com/linen.json')
    expect(await screen.findByText('Linen has no dark variant.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Set as project default' })).toBeTruthy()
  })

  it('says nothing about whose browsers load a file without a second use', async () => {
    serveByUrl({ 'https://example.com/moss.json': MOSS.text })
    mount()
    checkLink('example.com/moss.json')
    await screen.findByRole('button', { name: 'Use this theme' })
    expect(screen.queryByText(/Members’ browsers will load/)).toBeNull()
  })
})
