import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { surgeNote } from '@/test/pug-notes'
import { shareOf, surgesOf } from './surges'

const sites = (notes: Parameters<typeof surgesOf>[0]) => surgesOf(notes).surges.map(({ site }) => site)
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
})
