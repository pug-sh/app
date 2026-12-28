import { create } from '@bufbuild/protobuf'
import { createStore } from 'jotai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { jwtAtom } from '@/auth/jwt.atoms'
import { jwtFor } from '@/test/jwt'
import { activeNotesPrefsAtom, filterNotes, type NotesPrefs, notesPrefsAtom } from './notes-prefs.atoms'
import { activeProjectAtom } from './workspace.atoms'

const trackFeature = vi.hoisted(() => vi.fn())
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature,
}))

const ALL: NotesPrefs = { on: true, categories: [], origins: [] }

// One atom a person for the page's life, so each test is another person.
let person = 0
const nextPerson = () => `cust-${person++}`

afterEach(() => {
  vi.restoreAllMocks()
  trackFeature.mockClear()
})

it('the choice is kept per person and project', () => {
  const store = createStore()
  const [ada, grace] = [nextPerson(), nextPerson()]

  store.set(notesPrefsAtom(ada, 'p1'), { categories: [Category.RELEASE] })
  store.set(notesPrefsAtom(ada, 'p1'), { on: false })

  const chosen = { on: false, categories: [Category.RELEASE], origins: [] }
  expect(store.get(notesPrefsAtom(ada, 'p1'))).toEqual(chosen)
  expect(store.get(notesPrefsAtom(ada, 'p2'))).toEqual(ALL)
  expect(store.get(notesPrefsAtom(grace, 'p1'))).toEqual(ALL)
  expect(JSON.parse(localStorage.getItem(`pug:notes:${ada}:p1`) ?? '')).toEqual(chosen)
})

it('is that of the person signed in, in the project on screen', () => {
  const store = createStore()
  const [ada, grace] = [nextPerson(), nextPerson()]
  const go = (customerId: string, projectId: string) => {
    store.set(jwtAtom, jwtFor(customerId))
    store.set(activeProjectAtom, create(ProjectSchema, { id: projectId }))
    return store.get(activeNotesPrefsAtom)
  }

  go(ada, 'p1')
  store.set(activeNotesPrefsAtom, { on: false })

  expect(store.get(notesPrefsAtom(ada, 'p1')).on).toBe(false)
  expect(go(ada, 'p2').on).toBe(true)
  expect(go(grace, 'p1').on).toBe(true)
  expect(go(ada, 'p1').on).toBe(false)
})

it('counts notes being hidden, and no other choice', () => {
  const store = createStore()
  store.set(jwtAtom, jwtFor(nextPerson()))
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1' }))
  const choose = (changed: Partial<NotesPrefs>) => store.set(activeNotesPrefsAtom, changed)

  choose({ categories: [Category.RELEASE] })
  choose({ on: true })
  expect(trackFeature).not.toHaveBeenCalled()

  choose({ on: false })
  choose({ on: false })
  choose({ on: true })
  expect(trackFeature.mock.calls).toEqual([[{ featureId: 'notes.hide', featureName: 'Hide notes' }]])
})

it.each([
  ['nothing it knows', '"off"', ALL],
  [
    'values it does not know',
    JSON.stringify({
      on: 'no',
      categories: [99, 'x', Category.DATA, Category.UNSPECIFIED],
      origins: [7, Origin.BURST],
    }),
    { on: true, categories: [Category.DATA, Category.UNSPECIFIED], origins: [Origin.BURST] },
  ],
  ['lists that are none', JSON.stringify({ on: false, categories: 'all', origins: 2 }), { ...ALL, on: false }],
])('reads %s as unset', (_name, stored, prefs) => {
  const customerId = nextPerson()
  localStorage.setItem(`pug:notes:${customerId}:p1`, stored)

  expect(createStore().get(notesPrefsAtom(customerId, 'p1'))).toEqual(prefs)
})

describe('filterNotes', () => {
  const note = (id: string, category: Category, origin = Origin.PERSON) =>
    create(AnnotationSchema, { id, category, origin })
  const NOTES = [
    note('release', Category.RELEASE),
    note('incident', Category.INCIDENT),
    note('plain', Category.UNSPECIFIED),
    note('newer', 99 as Category),
    note('burst', Category.TRAFFIC, Origin.BURST),
  ]

  it.each<[string, Partial<NotesPrefs>, string[]]>([
    ['every note as it starts', {}, ['release', 'incident', 'plain', 'newer', 'burst']],
    ['none once they are off', { on: false }, []],
    ["one category's", { categories: [Category.RELEASE] }, ['release']],
    ["two categories'", { categories: [Category.RELEASE, Category.TRAFFIC] }, ['release', 'burst']],
    // As the drawer shows it: a category newer than this build has no name there.
    ['those without a category it can name', { categories: [Category.UNSPECIFIED] }, ['plain', 'newer']],
    ["people's", { origins: [Origin.PERSON] }, ['release', 'incident', 'plain', 'newer']],
    ["pug's", { origins: [Origin.BURST] }, ['burst']],
    ['what is in both', { categories: [Category.TRAFFIC], origins: [Origin.PERSON] }, []],
  ])('leaves %s', (_name, prefs, left) => {
    expect(filterNotes(NOTES, { ...ALL, ...prefs }).map(({ id }) => id)).toEqual(left)
  })

  // The "pug" option keeps its stored value, a burst's origin, and stands for every note pug writes.
  it.each<[string, Origin[], string[]]>([
    ["pug's", [Origin.BURST], ['burst', 'source', 'gap', 'later']],
    ["people's", [Origin.PERSON], ['person']],
  ])("counts every origin but a person's as pug's when it leaves %s", (_name, origins, left) => {
    const notes = [
      note('person', Category.RELEASE),
      note('burst', Category.TRAFFIC, Origin.BURST),
      note('source', Category.TRAFFIC, Origin.TRAFFIC_SOURCE),
      note('gap', Category.DATA, Origin.TRAFFIC_GAP),
      note('later', Category.TRAFFIC, 99 as Origin),
    ]
    expect(filterNotes(notes, { ...ALL, origins }).map(({ id }) => id)).toEqual(left)
  })

  // What draws them does so again for another array.
  it('hands back the same array when it leaves nothing out', () => {
    expect(filterNotes(NOTES, ALL)).toBe(NOTES)
  })
})
