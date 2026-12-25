import { describe, expect, it } from 'vitest'
import { contentNote, surgeNote } from '@/test/pug-notes'
import { launchesOf } from './launches'

const names = (...args: Parameters<typeof launchesOf>) => launchesOf(...args).launches.map(({ name }) => name)
const only = (note: Parameters<typeof launchesOf>[0][number]) => launchesOf([note]).launches[0]

// Every name, id and count here is made up.
describe('new content', () => {
  it('is what the notes of it tell, and nothing else', () => {
    expect(names([surgeNote('forum.example', 900), contentNote('Paper Moon', 1480)])).toEqual(['Paper Moon'])
  })

  it.each([
    ['its name', 'Paper Moon', '71288', 'Paper Moon'],
    ['its id without one', '', '71288', '71288'],
    ['neither where nobody can read the id', '', '7f9c24e1-5b0a-4c38-9d52-0a7be1c4f613', undefined],
  ])('goes by %s', (_what, displayName, contentId, name) => {
    expect(only(contentNote(displayName, 955, [], { details: { contentId } })).name).toBe(name)
  })

  it('comes by how many reached the goal, then by its visitors, and last what no goal was counted for', () => {
    const notes = [
      contentNote('Old Town', 2100),
      contentNote('Paper Moon', 1480, [
        { name: 'Played', did: 300 },
        { name: 'Signed up', did: 31 },
      ]),
      contentNote('Harbour Lights', 1200, [
        { name: 'Played', did: 1044 },
        { name: 'Signed up', did: 31 },
      ]),
    ]
    expect(names(notes)).toEqual(['Harbour Lights', 'Paper Moon', 'Old Town'])
    expect(names(notes, 'Signed up')).toEqual(['Paper Moon', 'Harbour Lights', 'Old Town'])
    expect(launchesOf(notes, 'Signed up').by).toBe('Signed up')
  })

  it('comes by its visitors in a project without goals', () => {
    const { by, goals } = launchesOf([contentNote('Harbour Lights', 1200)])
    expect(names([contentNote('Harbour Lights', 1200), contentNote('Paper Moon', 1480)])).toEqual([
      'Paper Moon',
      'Harbour Lights',
    ])
    expect({ by, goals }).toEqual({ by: undefined, goals: [] })
  })

  // Pug leaves the count out where nobody reached the goal and where it couldn't tell, so a 0 would say too much.
  it('has no count of a goal that the note has none for', () => {
    const { goals } = only(contentNote('Paper Moon', 1480, [{ name: 'Played', did: 1302 }, { name: 'Signed up' }]))
    expect(goals.map(({ did, counted }) => [did, counted])).toEqual([
      [1302, 1480],
      [undefined, 1480],
    ])
  })
})
