import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { createValidator } from '@bufbuild/protovalidate'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import {
  CreateRequestSchema,
  type ListResponse,
  ListResponseSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import IdentityAvatar from '@/components/identity-avatar'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { NOTE_CATEGORIES } from '@/lib/note-categories'
import { rpc, size } from '@/test/annotations-rpc'
import {
  burstNote,
  chipsDrawn,
  clickWith,
  findChips,
  keepFading,
  lineChart,
  marker,
  may,
  openComposer,
  openNotes,
  personNote,
  RISING,
  renderChart,
  renderPage,
  settle,
  startingOn,
  withNotes,
} from '@/test/note-charts'
import { refusedBecause } from '@/test/rpc-errors'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

// The vendored charts size themselves off the DOM, which happy-dom reports as 0x0.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

const [ROCKET, PARTY, FIRE, PUSHPIN, WARNING] = [0x1f680, 0x1f389, 0x1f525, 0x1f4cc, 0x26a0].map(codePoint =>
  String.fromCodePoint(codePoint),
)
const LAUNCH = personNote('Launch', '2026-05-02T09:00:00Z')
// Close enough in time to share a chip.
const STACK = [
  burstNote('Bots', '2026-05-02T10:40:00Z'),
  personNote('Ship', '2026-05-02T10:00:00Z'),
  personNote('Fix', '2026-05-02T10:20:00Z'),
]

const drawer = () => screen.getByRole('dialog')
const overlay = () => document.querySelector('[data-slot="sheet-overlay"]') as HTMLElement
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' })
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const press = (name: string | RegExp) => fireEvent.click(within(drawer()).getByRole('button', { name }))
const write = (text: string) => fireEvent.change(box(), { target: { value: text } })
const link = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Link' })
const writeLink = (uri: string) => fireEvent.change(link(), { target: { value: uri } })
const emojiButton = () => screen.getByRole('button', { name: /^Emoji: / })
// The emoji a note being written has, by name.
const emoji = () => emojiButton().getAttribute('aria-label')?.replace('Emoji: ', '')
const category = (name: string) => screen.getByRole('button', { name })
const pickEmoji = async (name: string) => {
  fireEvent.click(emojiButton())
  const suggested = await screen.findByRole('group', { name: 'Suggested' })
  fireEvent.click(within(suggested).getByRole('button', { name }))
  await waitFor(() => expect(suggested.isConnected).toBe(false))
}
const escape = () => fireEvent.keyDown(drawer(), { key: 'Escape' })
const pressOutside = () => {
  fireEvent.pointerDown(overlay())
  fireEvent.click(overlay())
}
const deleteNote = () => {
  press('Delete')
  press('Delete?')
}

// The toast saying message. The chart's hover box, which fades out slowly, can hold a note's text too.
const toasted = async (message: string) =>
  within((await screen.findByText(message)).closest('[data-sonner-toast]') as HTMLElement)

// Holds a write's answer back until the test gives it.
const hold = (write: typeof rpc.create) => {
  let land = () => {}
  let refuse = () => {}
  const held = new Promise<void>((resolve, reject) => {
    land = resolve
    refuse = () => reject(new Error('unavailable'))
  })
  write.mockImplementationOnce(async (...request) => {
    await held
    return write.getMockImplementation()?.(...request)
  })
  return { land: () => act(async () => land()), refuse: () => act(async () => refuse()) }
}

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
})

afterEach(() => {
  vi.unstubAllGlobals()
  toast.dismiss()
})

describe('reading', () => {
  it('a click opens the drawer with the note in full', async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('**Launch** [v2](https://x.dev)\nOn *every* plan', '2026-05-02T09:00:00Z'),
    ])

    const note = within(await openNotes(/^Launch v2/))

    expect(screen.getByRole('dialog', { name: 'Launch v2' }).dataset.side).toBe('right')
    expect(note.getByRole('link', { name: 'v2' }).getAttribute('href')).toBe('https://x.dev')
    expect(note.getByText('every').localName).toBe('em')
    expect(note.getByText(/^May 2, (2026, )?09:00 UTC$/)).toBeTruthy()
    expect(note.getByText('Ada')).toBeTruthy()
  })

  it('Enter on a focused chip opens it, and Esc closes it and refocuses the chip', async () => {
    await renderChart(OrgRole.VIEWER, [LAUNCH])
    const chip = await marker(/^Launch/)
    act(() => chip.focus())

    // What a browser sends for Enter: a click that names no pointer.
    clickWith(chip, '')
    await screen.findByRole('dialog', { name: 'Launch' })
    await waitFor(() => expect(document.activeElement).not.toBe(chip))

    escape()
    await closed()
    expect(document.activeElement).toBe(chip)
  })

  // Held down, Enter presses whatever has the focus again and again: on Dismiss it would ask, then dismiss.
  it('starts with the focus on none of its actions', async () => {
    await renderChart(OrgRole.MEMBER, [burstNote('Bots', '2026-05-02T09:00:00Z')])

    const note = await openNotes(/^Bots/)

    await waitFor(() => expect(document.activeElement).toBe(note))
  })

  it("a stack lists its notes, people's latest first, and each opens in place", async () => {
    await renderChart(OrgRole.VIEWER, STACK)

    const list = within(await openNotes(/^3 notes/))
    expect(screen.getByRole('dialog', { name: '3 notes' })).toBeTruthy()
    expect(list.getByText(/^May 2(, 2026)?$/)).toBeTruthy()
    const rows = list.getAllByRole('listitem').map(row => row.textContent)
    expect(rows).toEqual([
      expect.stringMatching(/^Fix/),
      expect.stringMatching(/^Ship/),
      expect.stringMatching(/^Bots/),
    ])

    press(/Ship/)
    expect(screen.getByRole('dialog', { name: 'Ship' })).toBeTruthy()
    expect(within(drawer()).queryByText(/Fix/)).toBeNull()

    press('Back to 3 notes')
    expect(screen.getByRole('dialog', { name: '3 notes' })).toBeTruthy()
  })

  it("draws a person's avatar from their name, and pug's own mark", async () => {
    const { container } = render(<IdentityAvatar id="Ada" />)
    const avatar = container.querySelector('img')?.getAttribute('src')
    await renderChart(OrgRole.VIEWER, [LAUNCH, burstNote('Bots', '2026-05-03T09:00:00Z')])

    const note = await openNotes(/^Launch/)
    await waitFor(() => expect(note.querySelector(`img[src="${avatar}"]`)).not.toBeNull())
    escape()
    await closed()

    expect((await openNotes(/^Bots/)).querySelector('img[src="/logo.svg"]')).not.toBeNull()
  })

  it("draws the note's emoji, and leaves those in its title in its name", async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote(`Launch ${PARTY}`, '2026-05-02T09:00:00Z', { category: Category.RELEASE }),
    ])

    const note = await openNotes(/^Launch/)

    const drawn = [...note.querySelectorAll('img[src^="/twemoji/"]')].map(img => img.getAttribute('alt'))
    expect(drawn).toEqual([ROCKET, PARTY])
    expect(screen.getByRole('dialog', { name: `Launch ${PARTY}` })).toBeTruthy()
  })

  it("says a note's category, when it has one", async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('v2', '2026-05-02T09:00:00Z', { category: Category.RELEASE }),
      personNote('Plain', '2026-05-03T09:00:00Z'),
    ])

    expect(within(await openNotes(/^v2/)).getByText('Release')).toBeTruthy()
    escape()
    await closed()

    const labels = NOTE_CATEGORIES.map(({ label }) => label)
    expect(within(await openNotes(/^Plain/)).queryByText(text => labels.includes(text))).toBeNull()
  })

  it("the drawer shows the link's site", async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('v2', '2026-05-02T09:00:00Z', { uri: 'https://www.x.dev/blog/v2' }),
      // The server takes such a link from an API key.
      personNote('Plain', '2026-05-03T09:00:00Z', { uri: 'https://' }),
    ])

    const site = within(await openNotes(/^v2/)).getByRole('link', { name: 'x.dev' })
    expect(site.getAttribute('href')).toBe('https://www.x.dev/blog/v2')
    expect([site.getAttribute('target'), site.getAttribute('rel')]).toEqual(['_blank', 'noreferrer'])
    expect(site.querySelector('img')?.getAttribute('src')).toBe('https://favicons.pug.sh/x.dev')
    escape()
    await closed()

    expect(within(await openNotes(/^Plain/)).queryByRole('link')).toBeNull()
  })

  // The icon service is outside the reader's network, so a private host's name stays in the browser.
  it.each([
    ['https://localhost:3000/a', 'localhost'],
    ['https://10.0.0.5/a', '10.0.0.5'],
    ['https://[::1]/a', '[::1]'],
    ['https://grafana.internal/d', 'grafana.internal'],
  ])('the drawer asks for no icon for %s', async (uri, site) => {
    await renderChart(OrgRole.VIEWER, [personNote('Ops', '2026-05-02T09:00:00Z', { uri })])

    const link = within(await openNotes(/^Ops/)).getByRole('link', { name: site })

    expect(link.getAttribute('href')).toBe(uri)
    expect(document.querySelector('img[src*="favicons.pug.sh"]')).toBeNull()
  })

  it('says how many visitors a burst usually has from its setup', async () => {
    await renderChart(OrgRole.VIEWER, [burstNote('Bots', '2026-05-02T09:00:00Z')])

    const note = within(await openNotes(/^Bots/))

    expect(note.getByText('usually at most 3 from this setup in a half hour')).toBeTruthy()
  })

  // Its first item names it, but would be missing from the list if it were taken out as the title.
  it('keeps a list whole under its title', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('- Tweet\n- Mail', '2026-05-02T09:00:00Z')])

    const note = within(await openNotes(/^Tweet/))

    expect(note.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Tweet', 'Mail'])
  })

  it('one drawer a page', async () => {
    const charts = (
      <>
        {withNotes(lineChart(RISING))}
        {withNotes(lineChart(RISING))}
      </>
    )
    await renderPage(OrgRole.VIEWER, [LAUNCH], charts)
    const [first, second] = await findChips()

    fireEvent.click(first)
    await screen.findByRole('dialog')
    fireEvent.click(second)

    await waitFor(() => expect(document.querySelectorAll('[data-slot="sheet-content"]')).toHaveLength(1))
    escape()
    await closed()
    expect(document.activeElement).toBe(second)
  })

  // Each of these goes once it is pressed, and the focus with it. Chrome says so, and Firefox and happy-dom don't.
  it('keeps the keyboard in it as it shows something else', async () => {
    await renderChart(OrgRole.MEMBER, STACK)
    await openNotes(/^3 notes/)

    for (const name of [/Ship/, /^Back/, /Fix/, 'Edit', 'Cancel']) {
      const button = within(drawer()).getByRole('button', { name })
      button.focus()
      fireEvent.click(button)
      expect(button.isConnected).toBe(false)
      expect(document.activeElement).toBe(name === 'Edit' ? box() : drawer())
    }
  })

  it('a phone gets a bottom sheet', async () => {
    vi.stubGlobal('innerWidth', 400)
    await renderChart(OrgRole.VIEWER, [LAUNCH])

    expect((await openNotes(/^Launch/)).dataset.side).toBe('bottom')
  })

  // It is portaled out of <main>, which carries the app's own marker.
  it('keeps its text out of click capture', async () => {
    await renderChart(OrgRole.VIEWER, [LAUNCH])

    const note = await openNotes(/^Launch/)

    expect(note.closest('main')).toBeNull()
    expect(note.closest('[data-pug-no-capture]')).not.toBeNull()
  })

  // React bubbles a portal's events to what its parent sits in, and a press on a dashboard tile selects it.
  it('keeps its presses from the tile its chart is in', async () => {
    const pressed = vi.fn()
    await renderPage(OrgRole.VIEWER, [LAUNCH], <div onMouseDown={pressed}>{withNotes(lineChart(RISING))}</div>)

    fireEvent.mouseDown(await openNotes(/^Launch/))
    fireEvent.mouseDown(overlay())

    expect(pressed).not.toHaveBeenCalled()
  })

  it("stays on its note when the chart's buckets change under it", async () => {
    const { redraw } = await renderChart(OrgRole.VIEWER, [LAUNCH])
    await openNotes(/^Launch/)

    await redraw(lineChart(startingOn(10, 11, 12)))
    await settle()

    expect(screen.getByRole('dialog', { name: 'Launch' })).toBeTruthy()
  })

  it('goes with its page, and stays away when the page comes back', async () => {
    const charts = withNotes(lineChart(RISING))
    const { redraw } = await renderPage(OrgRole.VIEWER, [LAUNCH], charts)
    await openNotes(/^Launch/)

    await redraw(<p>Another page</p>)
    expect(screen.queryByRole('dialog')).toBeNull()

    await redraw(charts)
    await marker(/^Launch/)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('acting on a note', () => {
  const actions = () =>
    within(drawer())
      .queryAllByRole('button')
      .map(button => button.textContent)

  it('a viewer sees no Edit, Delete or Dismiss', async () => {
    await renderChart(OrgRole.VIEWER, [LAUNCH, burstNote('Bots', '2026-05-03T09:00:00Z')])

    await openNotes(/^Launch/)
    expect(actions()).toEqual(['Copy link', 'Close'])
    escape()
    await closed()

    await openNotes(/^Bots/)
    expect(actions()).toEqual(['Copy link', 'Close'])
  })

  it("a burst offers Dismiss, a person's note Delete", async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH, burstNote('Bots', '2026-05-03T09:00:00Z')])

    await openNotes(/^Launch/)
    expect(actions()).toEqual(['Edit', 'Copy link', 'Delete', 'Add note', 'Close'])
    escape()
    await closed()

    await openNotes(/^Bots/)
    expect(actions()).toEqual(['Copy link', 'Dismiss', 'Add note', 'Close'])
  })

  it.each([
    ['the pointer', fireEvent.mouseLeave],
    ['the focus', fireEvent.blur],
  ])('asks before it deletes, until %s leaves', async (_name, leave) => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    const note = within(await openNotes(/^Launch/))

    press('Delete')
    leave(note.getByRole('button', { name: 'Delete?' }))

    expect(note.getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(rpc.delete).not.toHaveBeenCalled()
  })

  it('closes with its last note, whose chip goes', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)

    deleteNote()

    await closed()
    expect(chipsDrawn()).toHaveLength(0)
    expect(rpc.delete).toHaveBeenCalledExactlyOnceWith({ id: 'id-Launch' }, { headers: { 'x-project-id': 'p1' } })
  })

  it('shows the note it closes on until it has faded out', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    keepFading()
    const note = await openNotes(/^Launch/)

    deleteNote()

    await waitFor(() => expect(note.hasAttribute('data-closed')).toBe(true))
    expect(within(note).getByRole('heading').textContent).toBe('Launch')
  })

  it('goes back to what is left of a stack, and shows the last one in full', async () => {
    await renderChart(OrgRole.MEMBER, STACK)
    await openNotes(/^3 notes/)

    press(/Ship/)
    deleteNote()
    await screen.findByRole('dialog', { name: '2 notes' })

    press(/Bots/)
    press('Dismiss')
    press('Dismiss?')
    expect(await screen.findByRole('dialog', { name: 'Fix' })).toBeTruthy()
    expect(within(drawer()).queryByRole('button', { name: /^Back/ })).toBeNull()
  })

  it('says when a note could not be deleted, and lets it be tried again', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    rpc.delete.mockRejectedValueOnce(new Error('unavailable'))
    await openNotes(/^Launch/)

    deleteNote()
    expect((await within(drawer()).findByRole('alert')).textContent).toBe("Couldn't delete the note.")

    press('Delete?')
    await closed()
    expect(rpc.delete).toHaveBeenCalledTimes(2)
  })

  it('says when a note could not be deleted after the drawer closed', async () => {
    render(<Toaster />)
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    const deletion = hold(rpc.delete)
    await openNotes(/^Launch/)
    deleteNote()
    escape()
    await closed()

    await deletion.refuse()

    expect(await screen.findByText("Couldn't delete the note.")).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('takes an edit, and keeps the time the note had', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)

    press('Edit')
    expect(screen.getByRole('dialog', { name: 'Edit note' })).toBeTruthy()
    expect(box().value).toBe('Launch')
    expect(document.activeElement).toBe(box())
    write(' Relaunch ')
    press('Save')

    expect(await screen.findByRole('dialog', { name: 'Relaunch' })).toBeTruthy()
    const [{ id, text, startTime }, options] = rpc.update.mock.calls[0]
    expect({ id, text, startTime }).toEqual({ id: 'id-Launch', text: 'Relaunch', startTime: LAUNCH.startTime })
    expect(options).toEqual({ headers: { 'x-project-id': 'p1' } })
  })

  it("Edit sends the form's fields in the mask", async () => {
    await renderChart(OrgRole.MEMBER, [
      personNote('Launch', '2026-05-02T09:00:00Z', { emoji: PARTY, category: Category.RELEASE, uri: 'https://x.dev' }),
    ])
    await openNotes(/^Launch/)

    press('Edit')
    expect([emoji(), category('Release').getAttribute('aria-pressed'), link().value]).toEqual([
      PARTY,
      'true',
      'https://x.dev',
    ])
    press('Incident')
    writeLink('')
    press('Save')

    await waitFor(() => expect(within(drawer()).queryByText('Incident')).not.toBeNull())
    expect(within(drawer()).queryByRole('link')).toBeNull()
    expect(rpc.update.mock.calls[0][0]).toEqual({
      id: 'id-Launch',
      text: 'Launch',
      startTime: LAUNCH.startTime,
      emoji: PARTY,
      category: Category.INCIDENT,
      uri: '',
      updateMask: { paths: ['text', 'start_time', 'emoji', 'category', 'uri'] },
    })
  })

  // A browser leaves it at the start, and happy-dom at the end, so only the call tells them apart.
  it('puts the caret after the text', async () => {
    const select = vi.spyOn(HTMLTextAreaElement.prototype, 'setSelectionRange')
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)

    press('Edit')

    expect(select).toHaveBeenLastCalledWith('Launch'.length, 'Launch'.length)
  })

  // The charts then draw none of their notes, and neither can the drawer.
  it('closes when the notes fail to load after an edit', async () => {
    render(<Toaster />)
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    await openNotes(/^Launch/)
    press('Edit')
    write('Relaunch')
    rpc.list.mockRejectedValueOnce(new Error('unavailable'))

    press('Save')

    await toasted("Couldn't load the chart's notes.")
    await closed()
  })

  it('keeps the form while an edit is on its way, and says when it fails', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    const edit = hold(rpc.update)
    await openNotes(/^Launch/)
    press('Edit')
    write('Relaunch')

    press('Save')
    expect(box().readOnly).toBe(true)
    expect(link().readOnly).toBe(true)
    press('Release')
    expect(category('Release').getAttribute('aria-pressed')).toBe('false')
    press('Save')
    expect(rpc.update).toHaveBeenCalledOnce()

    await edit.refuse()
    expect(within(drawer()).getByRole('alert').textContent).toBe("Couldn't save the note.")
    expect(box().value).toBe('Relaunch')
    expect(box().readOnly).toBe(false)
  })

  it('says so when the server refuses an edited emoji', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    rpc.update.mockRejectedValueOnce(refusedBecause('ANNOTATION_EMOJI_UNSUPPORTED'))
    await openNotes(/^Launch/)
    press('Edit')
    await pickEmoji(PUSHPIN)

    press('Save')

    const refusal = await within(drawer()).findByRole('alert')
    expect(refusal.textContent).toBe("pug can't draw that emoji yet. Pick another one.")
  })

  it('gives the text back when an edit fails after the drawer closed', async () => {
    render(<Toaster />)
    await renderChart(OrgRole.MEMBER, [LAUNCH])
    const edit = hold(rpc.update)
    await openNotes(/^Launch/)
    press('Edit')
    write('Relaunch')
    press('Save')
    press('Close')
    await closed()

    await edit.refuse()

    const failure = await toasted("Couldn't save the note.")
    expect(failure.getByText('Relaunch').closest('[data-pug-no-capture]')).not.toBeNull()
  })

  it('leaves the drawer on another note when an edit lands', async () => {
    await renderChart(OrgRole.MEMBER, [LAUNCH, personNote('Sale', '2026-05-03T09:00:00Z')])
    const edit = hold(rpc.update)
    await openNotes(/^Launch/)
    press('Edit')
    write('Relaunch')
    press('Save')
    press('Close')
    await closed()
    await openNotes(/^Sale/)

    await edit.land()
    await settle()

    expect(screen.getByRole('dialog', { name: 'Sale' })).toBeTruthy()
  })
})

describe('writing a note', () => {
  it('opens on the text box, named, with the time it will have', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])

    const text = await openComposer(container)

    expect(
      within(screen.getByRole('dialog', { name: 'Add note' })).getByText(/^May 2, (2026, )?00:00 UTC$/),
    ).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(text))
  })

  it("saves at its bucket's start", async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)

    write('  Launch  ')
    press('Save')

    await marker(/^Launch, May\s2/)
    const [{ text, startTime }, options] = rpc.create.mock.calls[0]
    expect({ text, at: timestampDate(startTime) }).toEqual({ text: 'Launch', at: new Date('2026-05-02T00:00:00Z') })
    expect(options).toEqual({ headers: { 'x-project-id': 'p1' } })
  })

  it('a new note shows at once', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    rpc.create.mockReturnValue(new Promise(() => {}))
    await openComposer(container)

    write('**Launch** v2')
    press('Save')

    await closed()
    expect(await marker(/^Launch v2, May\s2/)).toBeTruthy()
  })

  it('a new note has its emoji, category and link from the start', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Launch https://x.dev/v2')
    press('Release')
    await pickEmoji(PARTY)
    const save = hold(rpc.create)

    press('Save')
    await closed()

    const chip = await marker(/^Launch/)
    expect(chip.querySelector('img')?.alt).toBe(PARTY)
    await save.land()
    await openNotes(/^Launch/)
    expect(within(drawer()).getByText('Release')).toBeTruthy()
    expect(within(drawer()).getByRole('link', { name: 'x.dev' }).getAttribute('href')).toBe('https://x.dev/v2')
    expect(rpc.create.mock.calls[0][0]).toMatchObject({
      emoji: PARTY,
      category: Category.RELEASE,
      uri: 'https://x.dev/v2',
    })
  })

  it('a category switches a default emoji, and keeps a chosen one', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    expect(emoji()).toBe(PUSHPIN)

    press('Release')
    expect(emoji()).toBe(ROCKET)
    // Picking the default changes nothing.
    await pickEmoji(ROCKET)
    press('Incident')
    expect(emoji()).toBe(FIRE)
    // A second press takes the category off again.
    press('Incident')
    expect(category('Incident').getAttribute('aria-pressed')).toBe('false')
    expect(emoji()).toBe(PUSHPIN)

    press('Release')
    await pickEmoji(PARTY)
    press('Incident')
    expect(emoji()).toBe(PARTY)
  })

  // The same emoji can be spelled with U+FE0F after it, as the default is, or without.
  it('switches a default emoji in its other spelling too', async () => {
    await renderChart(OrgRole.MEMBER, [
      personNote('Gap', '2026-05-02T09:00:00Z', { emoji: WARNING, category: Category.DATA }),
    ])
    await openNotes(/^Gap/)
    press('Edit')

    press('Release')

    expect(emoji()).toBe(ROCKET)
  })

  it('the link fills from the first https URL, until edited', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)

    write('Live at http://x.dev, https://x.dev/a and https://x.dev/b')
    expect(link().value).toBe('https://x.dev/a')
    write('Live')
    expect(link().value).toBe('')

    write('Live at https://x.dev/a')
    writeLink('https://pug.sh')
    write('Live at https://x.dev/b')
    expect(link().value).toBe('https://pug.sh')
    writeLink('')
    write('Live at https://x.dev/b!')
    expect(link().value).toBe('')
    // Text without a link has the same empty one, which is no reason to follow it again.
    write('Live')
    write('Live at https://x.dev/c')
    expect(link().value).toBe('')
  })

  it.each([
    ['an http link', 'http://x.dev'],
    // The browser would refuse it too, in words of its own.
    ['a link without https', 'x.dev'],
  ])('%s is refused before saving', async (_name, address) => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Launch')
    writeLink(address)
    expect(within(drawer()).queryByRole('alert')).toBeNull()

    press('Save')

    const problem = within(drawer()).getByRole('alert')
    expect(problem.textContent).toBe('Links must start with https://')
    expect(document.activeElement).toBe(link())
    expect(link().getAttribute('aria-invalid')).toBe('true')
    expect(link().getAttribute('aria-describedby')).toBe(problem.id)
    expect(rpc.create).not.toHaveBeenCalled()

    writeLink(' https://x.dev/?filter[plan]=pro ')
    expect(within(drawer()).queryByRole('alert')).toBeNull()
    press('Save')
    await closed()
    expect(rpc.create.mock.calls[0][0].uri).toBe('https://x.dev/?filter%5Bplan%5D=pro')
  })

  it('a refused emoji says so and keeps the draft', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    rpc.create.mockRejectedValueOnce(refusedBecause('ANNOTATION_EMOJI_UNSUPPORTED'))
    await openComposer(container)
    write('Launch')
    press('Release')
    await pickEmoji(PARTY)
    writeLink('https://x.dev')

    press('Save')

    expect((await screen.findByRole('alert')).textContent).toBe("pug can't draw that emoji yet. Pick another one.")
    expect(chipsDrawn()).toHaveLength(0)
    expect([box().value, emoji(), link().value]).toEqual(['Launch', PARTY, 'https://x.dev'])
    expect(category('Release').getAttribute('aria-pressed')).toBe('true')
  })

  it('a save that fails takes the chip away and brings the composer back with the text', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const save = hold(rpc.create)
    await openComposer(container)
    write('Launch')
    press('Save')
    await closed()
    expect(chipsDrawn()).toHaveLength(1)

    await save.refuse()

    expect((await within(await screen.findByRole('dialog')).findByRole('alert')).textContent).toBe(
      "Couldn't save the note.",
    )
    expect(box().value).toBe('Launch')
    expect(chipsDrawn()).toHaveLength(0)

    press('Save')
    await closed()
    expect(await marker(/^Launch, May\s2/)).toBeTruthy()
    expect(rpc.create.mock.calls[1]).toEqual(rpc.create.mock.calls[0])
  })

  it('comes back from a failed save on the notes it was opened on', async () => {
    await renderChart(OrgRole.MEMBER, STACK)
    rpc.create.mockRejectedValueOnce(new Error('unavailable'))
    await openNotes(/^3 notes/)
    press('Add note')
    write('Second')
    press('Save')
    await screen.findByRole('alert')

    press('Cancel')

    expect(screen.getByRole('dialog', { name: '3 notes' })).toBeTruthy()
  })

  // The note being read, or written, has the drawer now.
  it('gives the text back when a save fails while the drawer is on another note', async () => {
    render(<Toaster />)
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-03T09:00:00Z')])
    const save = hold(rpc.create)
    await openComposer(container)
    write('Launch')
    writeLink('https://x.dev')
    press('Save')
    await closed()
    await openNotes(/^Sale/)

    await save.refuse()

    const failure = await toasted("Couldn't save the note.")
    const text = failure.getByText(/^Launch/)
    expect(text.textContent).toBe('Launch\nhttps://x.dev')
    expect(text.closest('[data-pug-no-capture]')).not.toBeNull()
    expect(screen.getByRole('dialog', { name: 'Sale' })).toBeTruthy()
  })

  // The reader has moved on, though the other note's drawer has closed since.
  it('gives the text back when a save fails after another note was opened and closed', async () => {
    render(<Toaster />)
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-03T09:00:00Z')])
    const save = hold(rpc.create)
    await openComposer(container)
    write('Launch')
    press('Save')
    await closed()
    await openNotes(/^Sale/)
    escape()
    await closed()

    await save.refuse()

    expect(screen.queryByRole('dialog')).toBeNull()
    expect((await toasted("Couldn't save the note.")).getByText('Launch')).toBeTruthy()
  })

  // Reopened there, the composer would save the text to the other project.
  it.each<[string, (page: Awaited<ReturnType<typeof renderPage>>) => Promise<void>]>([
    ['leaving the page', page => page.redraw(<p>Another page</p>)],
    [
      'a switch to another project',
      page => act(async () => page.store.set(activeProjectAtom, create(ProjectSchema, { id: 'p2' }))),
    ],
  ])('gives the text back when a save fails after %s', async (_name, leave) => {
    render(<Toaster />)
    const page = await renderPage(OrgRole.MEMBER, [], withNotes(lineChart(RISING)))
    const save = hold(rpc.create)
    await openComposer(page.container)
    // The link field has its link too, which the text gives back already.
    write('Launch, see https://x.dev')
    press('Save')
    await closed()

    await leave(page)
    expect(chipsDrawn()).toHaveLength(0)
    await save.refuse()

    expect((await toasted("Couldn't save the note.")).getByText('Launch, see https://x.dev')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
  ])('saves once on %s+Enter, and not on Enter alone', async (_name, modifier) => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    keepFading()
    const text = await openComposer(container)
    write('Launch')

    fireEvent.keyDown(text, { key: 'Enter' })
    expect(rpc.create).not.toHaveBeenCalled()

    // The form takes keys until it has faded out.
    fireEvent.keyDown(text, { key: 'Enter', ...modifier })
    await act(async () => {})
    fireEvent.keyDown(text, { key: 'Enter', ...modifier })
    await act(async () => {})
    expect(rpc.create).toHaveBeenCalledOnce()
  })

  it('saves on Ctrl+Enter anywhere in the form, but not in the emoji picker', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write('Launch')
    fireEvent.click(emojiButton())
    fireEvent.keyDown(await screen.findByRole('textbox', { name: 'Search emoji' }), { key: 'Enter', ctrlKey: true })
    expect(rpc.create).not.toHaveBeenCalled()

    fireEvent.keyDown(category('Release'), { key: 'Enter', ctrlKey: true })

    await closed()
    expect(rpc.create).toHaveBeenCalledOnce()
  })

  it('takes as long a note as the server does, and no empty one', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const { maxLength } = await openComposer(container)
    const check = (length: number) =>
      createValidator().validate(
        CreateRequestSchema,
        create(CreateRequestSchema, { text: 'a'.repeat(length), startTime: timestampFromDate(new Date()) }),
      ).kind
    expect([check(0), check(maxLength), check(maxLength + 1)]).toEqual(['invalid', 'valid', 'invalid'])

    write('  ')
    press('Save')
    expect(rpc.create).not.toHaveBeenCalled()
  })

  // At its bucket's start it would get a chip of its own, beside the one it was added from.
  it("adds to a chip's notes at the chip's own time", async () => {
    await renderChart(OrgRole.MEMBER, STACK)
    await openNotes(/^3 notes/)

    press('Add note')
    write('Second')
    press('Save')

    expect(await marker(/^4 notes/)).toBeTruthy()
    expect(timestampDate(rpc.create.mock.calls[0][0].startTime)).toEqual(new Date('2026-05-02T10:00:00Z'))
  })

  describe('leaves a form the notes it was opened from', () => {
    it.each([
      ['Cancel', () => press('Cancel')],
      ['Esc', escape],
    ])('on %s', async (_name, leave) => {
      await renderChart(OrgRole.MEMBER, STACK)
      await openNotes(/^3 notes/)

      press('Add note')
      write('Second')
      leave()
      await settle()
      expect(screen.getByRole('dialog', { name: '3 notes' })).toBeTruthy()

      press(/Ship/)
      press('Edit')
      leave()
      await settle()
      expect(screen.getByRole('dialog', { name: 'Ship' })).toBeTruthy()

      press('Edit')
      expect(box().value).toBe('Ship')
    })
  })

  it.each([
    ['Cancel', () => press('Cancel')],
    ['Esc', escape],
    ['Close', () => press('Close')],
  ])('closes on %s when it was opened from the chart', async (_name, leave) => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)

    leave()

    await closed()
    expect(rpc.create).not.toHaveBeenCalled()
  })

  it('closes on a press outside, unless that would lose what was typed', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    pressOutside()
    await closed()

    await openComposer(container)
    write('Launch')
    pressOutside()
    await settle()
    expect(box().value).toBe('Launch')
  })

  it.each<[string, () => unknown]>([
    ['a category', () => press('Release')],
    ['an emoji', () => pickEmoji(PUSHPIN)],
    ['a link', () => writeLink('https://x.dev')],
  ])('keeps %s on a press outside', async (_name, change) => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    await change()
    await settle()

    pressOutside()
    await settle()

    expect(box()).toBeTruthy()
  })

  // A press on a dashboard tile selects it, and React bubbles one in the picker up to it.
  it("keeps the emoji picker's presses from the tile its chart is in", async () => {
    const pressed = vi.fn()
    const tile = <div onMouseDown={pressed}>{withNotes(lineChart(RISING))}</div>
    const { container } = await renderPage(OrgRole.MEMBER, [], tile)
    await openComposer(container)
    fireEvent.click(emojiButton())

    fireEvent.mouseDown(await screen.findByRole('group', { name: 'Suggested' }))

    expect(pressed).not.toHaveBeenCalled()
  })

  it('closes the emoji suggestions on Esc, and not the composer', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await openComposer(container)
    write(':roc')
    await screen.findByRole('listbox')

    fireEvent.keyDown(box(), { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(box().value).toBe(':roc')

    fireEvent.keyDown(box(), { key: 'Escape' })
    await closed()
  })

  // The server gives a note its id, so until then there is nothing to edit or delete.
  it('opens no note the server has yet to answer for', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-02T01:00:00Z')])
    const save = hold(rpc.create)
    await openNotes(/^Sale/)
    press('Add note')
    write('Launch')
    press('Save')
    await closed()

    fireEvent.click(await marker(/^2 notes/))
    expect(await screen.findByRole('dialog', { name: 'Sale' })).toBeTruthy()
    escape()
    await closed()
    await save.land()
    await openNotes(/^2 notes/)
    expect(within(drawer()).getAllByRole('listitem')).toHaveLength(2)
    escape()
    await closed()

    hold(rpc.create)
    await openComposer(container, 3)
    write('Ship')
    press('Save')
    await closed()
    const chip = await marker(/^Ship/)
    expect(chip.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(chip)
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // A window past 1,000 notes still draws the one just saved, so its writer sees it land.
  it('draws a saved note in a window holding more notes than a read takes', async () => {
    const page = (day: number, nextPageToken: string) =>
      create(ListResponseSchema, {
        annotations: Array.from({ length: 500 }, (_, i) => personNote(`Note ${day}.${i}`, `2026-05-0${day}T09:00:00Z`)),
        nextPageToken,
      })
    rpc.list.mockResolvedValueOnce(page(1, 'p2')).mockResolvedValueOnce(page(2, 'p3'))
    const { container } = await renderChart(OrgRole.MEMBER, [])
    await screen.findByText(/^Showing the earliest 1,000 notes/)

    hold(rpc.list)
    await openComposer(container, 3)
    write('Launch')
    press('Save')
    await closed()

    expect(await marker(/^Launch, May\s3/)).toBeTruthy()
  })

  // The second save has the notes read again before the first one's read has landed.
  it('keeps a saved note on the chart while another is saved', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const save = async (text: string, day: number) => {
      const read = hold(rpc.list)
      await openComposer(container, day)
      write(text)
      press('Save')
      await closed()
      return read
    }
    const first = await save('Launch', 1)
    const second = await save('Ship', 3)

    await first.land()
    expect(chipsDrawn()).toHaveLength(2)
    await second.land()
    expect(chipsDrawn()).toHaveLength(2)
  })

  // The server had stored it, but not answered yet, when the sale's note was deleted and the notes read again.
  it('draws a saved note once when a read has it before its save is done', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-01T09:00:00Z')])
    const store = rpc.create.getMockImplementation()
    let answer = () => {}
    rpc.create.mockImplementationOnce(async (...request) => {
      const response = await store?.(...request)
      await new Promise<void>(resolve => {
        answer = resolve
      })
      return response
    })
    await openComposer(container, 3)
    write('Launch')
    press('Save')
    await closed()
    await openNotes(/^Sale/)
    deleteNote()
    await closed()

    hold(rpc.list)
    await act(async () => answer())

    expect(await marker(/^Launch, May\s3/)).toBeTruthy()
    expect(chipsDrawn()).toHaveLength(1)
  })

  it("keeps the note's chip in place as the server's note takes over", async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const save = hold(rpc.create)
    await openComposer(container)
    write('Launch')
    press('Save')
    await closed()
    const chip = await marker(/^Launch/)
    const read = hold(rpc.list)

    await save.land()
    expect(chipsDrawn()).toEqual([chip])
    expect(chip.getAttribute('aria-disabled')).toBeNull()

    await read.land()
    expect(chipsDrawn()).toEqual([chip])
    expect(screen.getByRole('button', { name: /^Launch/ })).toBe(chip)
  })

  // The read after its save can land after the one after its delete.
  it('takes a saved note off the chart once it is deleted, though its save is still being read', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const read = hold(rpc.list)
    await openComposer(container, 3)
    write('Launch')
    press('Save')
    await closed()
    await openNotes(/^Launch/)
    deleteNote()

    await waitFor(() => expect(chipsDrawn()).toHaveLength(0))
    await closed()
    await read.land()
    expect(chipsDrawn()).toHaveLength(0)
  })
})

describe('closing', () => {
  // The rail's buttons sit where their styles put them, which happy-dom lays nothing out by.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return Number.parseFloat(this.style.left) || 0
    })
  })

  it('puts the focus on the note it just saved', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Sale', '2026-05-01T00:00:00Z')])
    await openComposer(container)
    write('Launch')
    press('Save')
    await closed()

    expect(document.activeElement).toBe(await marker(/^Launch/))
  })

  it('puts the focus on the nearest note when the one it was on is gone', async () => {
    await renderChart(OrgRole.MEMBER, [
      personNote('Sale', '2026-05-01T00:00:00Z'),
      personNote('Launch', '2026-05-02T12:00:00Z'),
      personNote('Ship', '2026-05-02T20:00:00Z'),
    ])
    await openNotes(/^Launch/)
    deleteNote()
    await closed()

    expect(document.activeElement).toBe(await marker(/^Ship/))
  })
})

describe('a link to a note', () => {
  const LINKED = { ...LAUNCH, id: 'a'.repeat(20) }
  const GONE = 'This note was deleted or moved.'
  const follow = () => window.history.replaceState(null, '', `/p/p1/overview?gr=2&note=${LINKED.id}`)
  // Two charts over windows of their own, the first of which has the note's day.
  const charts = (
    <>
      {withNotes(lineChart(RISING))}
      {withNotes(lineChart(startingOn(10, 11, 12)), may(10, 13))}
    </>
  )

  beforeEach(() => {
    render(<Toaster />)
    follow()
  })
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('opens its note once the notes load', async () => {
    const read = hold(rpc.list)
    await renderChart(OrgRole.VIEWER, [LINKED])
    expect(screen.queryByRole('dialog')).toBeNull()

    await read.land()

    expect(screen.getByRole('dialog', { name: 'Launch' })).toBeTruthy()
    // Reloading the page opens it again.
    expect(window.location.search).toBe(`?gr=2&note=${LINKED.id}`)
  })

  it('goes from the URL as its note closes', async () => {
    await renderChart(OrgRole.VIEWER, [LINKED])
    await screen.findByRole('dialog', { name: 'Launch' })

    escape()

    await closed()
    expect(window.location.search).toBe('?gr=2')
  })

  it('opens one drawer when two charts hold its note', async () => {
    const both = (
      <>
        {withNotes(lineChart(RISING))}
        {withNotes(lineChart(RISING), may(1, 5))}
      </>
    )
    await renderPage(OrgRole.VIEWER, [LINKED], both)
    expect(await screen.findAllByRole('dialog')).toHaveLength(1)

    escape()

    await closed()
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says once that its note is gone, when no chart has it', async () => {
    await renderPage(OrgRole.VIEWER, [LAUNCH], charts)

    await toasted(GONE)
    await settle()
    expect(screen.getAllByText(GONE)).toHaveLength(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.location.search).toBe('?gr=2')
  })

  it('waits for every chart before it says so', async () => {
    const read = hold(rpc.list)
    await renderPage(OrgRole.VIEWER, [LINKED], charts)
    await settle()
    expect(screen.queryByText(GONE)).toBeNull()

    await read.land()

    expect(screen.getByRole('dialog', { name: 'Launch' })).toBeTruthy()
    expect(screen.queryByText(GONE)).toBeNull()
  })

  // The note may well be in it, and each of these has said why the chart shows none.
  it.each<[string, () => Promise<ListResponse>]>([
    ['fails to load', () => Promise.reject(new Error('unavailable'))],
    ['holds too many notes', async () => create(ListResponseSchema, { nextPageToken: 'more' })],
  ])("doesn't say its note is gone when a chart's window %s", async (_name, read) => {
    rpc.list.mockImplementation(read)
    await renderPage(OrgRole.VIEWER, undefined, charts)
    await settle()

    expect(screen.queryByText(GONE)).toBeNull()
    // Reloading the page tries again.
    expect(window.location.search).toBe(`?gr=2&note=${LINKED.id}`)
  })

  it("doesn't say its note is gone when the reader picks a range without it", async () => {
    rpc.list.mockResolvedValueOnce(create(ListResponseSchema, { nextPageToken: 'more' }))
    rpc.list.mockResolvedValueOnce(create(ListResponseSchema, { nextPageToken: 'more' }))
    const { redraw } = await renderPage(OrgRole.VIEWER, [LINKED], withNotes(lineChart(RISING)))
    await screen.findByText(/^Showing the earliest 1,000 notes/)

    await redraw(withNotes(lineChart(startingOn(10, 11, 12)), may(10, 13)))
    await settle()

    expect(screen.queryByText(/^Showing the earliest 1,000 notes/)).toBeNull()
    expect(screen.queryByText(GONE)).toBeNull()
  })

  it('leaves the drawer on what was opened while its note loaded', async () => {
    const read = hold(rpc.list)
    await renderPage(OrgRole.VIEWER, [LINKED, personNote('Sale', '2026-05-11T09:00:00Z')], charts)
    await openNotes(/^Sale/)

    await read.land()

    expect(chipsDrawn()).toHaveLength(2)
    expect(screen.getByRole('dialog', { name: 'Sale' })).toBeTruthy()
  })

  // Done with another note, the reader still followed the link to this one.
  it('opens its note once the notes load, though another was opened and closed meanwhile', async () => {
    const read = hold(rpc.list)
    await renderPage(OrgRole.VIEWER, [LINKED, personNote('Sale', '2026-05-11T09:00:00Z')], charts)
    await openNotes(/^Sale/)
    escape()
    await closed()

    await read.land()

    expect(screen.getByRole('dialog', { name: 'Launch' })).toBeTruthy()
  })

  it('says nothing when the reader deletes its note', async () => {
    await renderChart(OrgRole.MEMBER, [LINKED])
    await screen.findByRole('dialog', { name: 'Launch' })

    deleteNote()

    await closed()
    await settle()
    expect(screen.queryByText(GONE)).toBeNull()
    expect(window.location.search).toBe('?gr=2')
  })

  // The Overview's rolling window starts inside a bucket, and its notes are read from the bucket's start. A link with
  // that start would be over a day long, and its page would draw days instead of hours. With the buckets the chart
  // drew, the page reads the notes from the same start, though the URL named others.
  it('is copied with the page, the range its chart was given, and the buckets it drew', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    window.history.replaceState(null, '', '/p/p1/overview?gr=2')
    const range = { from: new Date(Date.UTC(2026, 4, 1, 13, 30)), to: may(1, 4).to }
    await renderChart(OrgRole.VIEWER, [LINKED], lineChart(RISING), range)
    await openNotes(/^Launch/)

    press('Copy link')

    expect(await within(drawer()).findByRole('button', { name: 'Copied' })).toBeTruthy()
    const { pathname, searchParams } = new URL(writeText.mock.calls[0][0])
    expect(pathname).toBe('/p/p1/overview')
    expect(Object.fromEntries(searchParams)).toEqual({
      gr: String(Granularity.DAY),
      tf: String(range.from.getTime()),
      tt: String(range.to.getTime()),
      note: LINKED.id,
    })
  })
})
