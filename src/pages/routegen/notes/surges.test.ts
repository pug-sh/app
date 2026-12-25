import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { goalSurgeNote, surgeNote } from '@/test/pug-notes'
import { speak } from '@/test/speak'
import { surgesOf } from './surges'
import { shareOf } from './worked'

const sites = (...args: Parameters<typeof surgesOf>) => surgesOf(...args).surges.map(({ site }) => site)
const only = (note: Parameters<typeof surgesOf>[0][number]) => surgesOf([note]).surges[0]

describe('what worked', () => {
  it('puts the one that brought the most people to a next step first, whatever its share', () => {
    const notes = [surgeNote('small.example', 60, { did: 15 }), surgeNote('big.example', 900, { did: 45 })]
    expect(sites(notes)).toEqual(['big.example', 'small.example'])
  })

  it('puts the one with more visitors first where as many people did something', () => {
    const notes = [surgeNote('few.example', 150, { did: 0 }), surgeNote('many.example', 800, { did: 0 })]
    expect(sites(notes)).toEqual(['many.example', 'few.example'])
  })

  it('puts one pug never counted last, however many visitors it brought', () => {
    const notes = [surgeNote('old.example', 5000), surgeNote('counted.example', 150, { did: 0 })]
    expect(sites(notes)).toEqual(['counted.example', 'old.example'])
  })

  it('has the surges among the notes, and nothing else', () => {
    const written = create(AnnotationSchema, { id: 'a', text: 'Launch', origin: Origin.PERSON })
    expect(sites([written, surgeNote('one.example', 100, { did: 3 })])).toEqual(['one.example'])
  })

  // The server leaves the surge's own counts at 0 when it fails to count them, and still sends the usual ones.
  it('takes a count that failed for no count, not for nobody', () => {
    const surge = only(surgeNote('one.example', 300, { did: 0, counted: 0 }))
    expect(surge.did).toBeUndefined()
    expect(shareOf(surge)).toBeUndefined()
  })

  it('takes a count the note leaves out for no count, too', () => {
    const note = surgeNote('one.example', 300, undefined, { details: { outcome: { visitorCount: 300n } } })
    const { surges, steps } = surgesOf([note])
    expect(surges[0].did).toBeUndefined()
    expect(steps).toBeUndefined()
  })

  it('says so while some still have time to take a step', () => {
    expect(only(surgeNote('one.example', 300, { did: 12, pending: 40 })).running).toBe(true)
    expect(only(surgeNote('one.example', 300, { did: 12 })).running).toBe(false)
  })

  it.each([
    ['its campaign', { utmCampaign: 'spring', utmSource: 'ads', utmMedium: 'cpc' }, '/pricing', 'spring (ads, cpc)'],
    ['a campaign that only has a name', { utmCampaign: 'spring' }, '/pricing', 'spring'],
    ['the page they landed on without one', undefined, '/pricing', '/pricing'],
    ['nothing of the home page', undefined, '/', ''],
    ['nothing where pug saw no main page', undefined, undefined, ''],
  ])('tells of %s', (_name, campaign, path, about) => {
    const details = { campaign, landingPage: path === undefined ? undefined : { path } }
    expect(only(surgeNote('one.example', 300, { did: 12 }, { details })).about).toBe(about)
  })
})

describe('whether pug saw any next step on the site', () => {
  it.each([
    ['in a surge', surgeNote('one.example', 300, { did: 2, usualDid: 0 }), true],
    ['before one', surgeNote('one.example', 300, { did: 0, usualDid: 4 }), true],
    ['never', surgeNote('one.example', 300, { did: 0, usualDid: 0 }), false],
    ['unknown, as it counted none', surgeNote('one.example', 300), undefined],
  ])('%s', (_name, note, steps) => {
    expect(surgesOf([note]).steps).toBe(steps)
  })
})

describe('the share who took a next step', () => {
  it.each([
    [99, 9, 'few'],
    [100, 9, '9%'],
    [99, 10, '10%'],
    [900, 0, '0%'],
    [900, 2, '<1%'],
  ])('of %s visitors, %s of whom did, reads %s', (visitors, did, share) => {
    expect(shareOf(only(surgeNote('one.example', visitors, { did })))).toBe(share)
  })

  it('is written as the language writes a percentage', () => {
    speak('ru')
    expect(shareOf(only(surgeNote('one.example', 900, { did: 180 })))).toBe('20\u00a0%')
  })
})

const autumn = { start: '2026-10-20T00:00:00Z' }
const winter = { start: '2026-12-02T00:00:00Z' }

describe('the goals', () => {
  const names = (...all: string[]) => all.map(name => ({ name, did: 1 }))

  it('are those the surges were counted by, each by its newest name', () => {
    const older = goalSurgeNote('one.example', 300, [{ id: 'g1', name: 'Contact', did: 4 }], autumn)
    const newer = goalSurgeNote('two.example', 300, [
      { id: 'g1', name: 'Contact us', etag: '2', did: 9 },
      { id: 'g2', name: 'Pricing', did: 30 },
    ])
    expect(surgesOf([older, newer]).goals).toEqual([
      { id: 'g1', name: 'Contact us', etag: '2' },
      { id: 'g2', name: 'Pricing', etag: '1' },
    ])
  })

  // Pug counts a surge again for as long as it goes on, so a long one can know a goal's change that a later one missed.
  it('are as the surge that ended last has them', () => {
    const short = goalSurgeNote('short.example', 300, [{ id: 'g1', name: 'Contact', did: 4 }])
    const long = goalSurgeNote('long.example', 300, [{ id: 'g1', name: 'Contact us', etag: '2', did: 9 }], {
      start: '2026-11-01T00:00:00Z',
      endTime: timestampFromDate(new Date('2026-11-11T00:00:00Z')),
    })
    expect(surgesOf([short, long]).goals).toEqual([{ id: 'g1', name: 'Contact us', etag: '2' }])
  })

  it("are three at most, the newest surge's first", () => {
    const older = goalSurgeNote('one.example', 300, names('Contact', 'Demo', 'Docs'), autumn)
    const newer = goalSurgeNote('two.example', 300, names('Signup', 'Pricing'), winter)
    expect(surgesOf([older, newer]).goals.map(({ name }) => name)).toEqual(['Signup', 'Pricing', 'Contact'])
  })

  // The address can ask for any goal, however many were counted since.
  it('have the one asked for among them, in place of the last', () => {
    const older = goalSurgeNote('one.example', 300, names('Contact', 'Demo'), autumn)
    const newer = goalSurgeNote('two.example', 300, names('Signup', 'Pricing', 'Docs'), winter)
    const { goals, by } = surgesOf([older, newer], 'Demo')
    expect(goals.map(({ name }) => name)).toEqual(['Signup', 'Pricing', 'Demo'])
    expect(by).toBe('Demo')
  })

  // Pug leaves the count out where it can't tell, and a 0 there would say that nobody did.
  it("have no count where pug can't tell", () => {
    const { goals } = only(goalSurgeNote('one.example', 300, [{ name: 'Contact', did: 0 }, { name: 'Signup' }]))
    expect(goals.map(({ did }) => did)).toEqual([0, undefined])
  })

  it('have none where counting the surge failed', () => {
    const outcome = { visitorCount: 0n, goals: [{ goalId: 'g1', displayName: 'Contact', visitorCount: 0n }] }
    expect(only(goalSurgeNote('one.example', 300, [], { details: { outcome } })).goals).toEqual([])
  })

  it('take the place of a next step', () => {
    const { surges, steps } = surgesOf([goalSurgeNote('one.example', 300, [{ name: 'Contact', did: 12 }])])
    expect(surges[0].did).toBeUndefined()
    expect(steps).toBeUndefined()
  })
})

describe('the order', () => {
  const notes = [
    goalSurgeNote('contacts.example', 200, [
      { name: 'Contact', did: 14 },
      { name: 'Pricing', did: 2 },
    ]),
    goalSurgeNote('prices.example', 300, [{ name: 'Contact' }, { name: 'Pricing', did: 24 }]),
    surgeNote('steps.example', 250, { did: 34 }),
  ]

  // A next step can be any of many things, so 34 of them are no more than 2 who reached the goal.
  it('goes by one goal, with the surges counted by next steps after it, and last those without a count', () => {
    expect(sites(notes, 'Contact')).toEqual(['contacts.example', 'steps.example', 'prices.example'])
    expect(sites(notes, 'Pricing')).toEqual(['prices.example', 'contacts.example', 'steps.example'])
  })

  // A goal keeps its id, and 30 who did one thing are no more than 14 who did another.
  it('has those that counted the goal before it changed after the ones that count it as it is now', () => {
    const contact = (site: string, did: number, etag: string, when = winter) =>
      goalSurgeNote(site, 300, [{ name: 'Contact', did, etag }], when)
    const changed = [
      surgeNote('steps.example', 250, { did: 34 }, autumn),
      contact('before.example', 24, '1', autumn),
      contact('most.example', 30, '1', autumn),
      contact('nobody.example', 0, '2'),
      contact('now.example', 14, '2'),
    ]
    expect(sites(changed)).toEqual(['now.example', 'nobody.example', 'most.example', 'before.example', 'steps.example'])
  })

  it('goes by the first goal until one is picked, and again once that one is gone', () => {
    expect([undefined, 'Pricing', 'Gone'].map(goal => surgesOf(notes, goal).by)).toEqual([
      'Contact',
      'Pricing',
      'Contact',
    ])
    expect(sites(notes)).toEqual(sites(notes, 'Contact'))
  })

  // Nobody ever took one there, so 0 of them says nothing, as an old surge without a count does.
  it('takes no notice of next steps on a site where pug never saw one', () => {
    const unseen = surgeNote('unseen.example', 100, { did: 0, usualDid: 0 })
    expect(sites([unseen, goalSurgeNote('one.example', 300, [{ name: 'Contact' }])])).toEqual([
      'one.example',
      'unseen.example',
    ])
  })
})
