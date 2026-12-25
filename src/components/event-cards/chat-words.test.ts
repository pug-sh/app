import { expect, it } from 'vitest'
import { conversationTitle, messageTitle, whereLine } from './chat-words'

const MESSAGES = [
  [undefined, 'a message'],
  ['text', 'a text'],
  ['image', 'an image'],
  ['video', 'a video'],
  ['audio', 'an audio message'],
  ['file', 'a file'],
  ['system', 'a system message'],
  ['a poll', 'a poll'],
] as const

const PLACES = [
  ['dm', 'a DM'],
  ['group', 'a group'],
  ['channel', 'a channel'],
  ['broadcast', 'a broadcast'],
  ['a support room', 'a support room'],
] as const

it.each([
  ['sent', 'Sent'],
  ['received', 'Received'],
  ['failed', "Couldn't send"],
  ['read', 'Read'],
  ['deleted', 'Deleted'],
  ['edited', 'Edited'],
  ['pinned', 'Pinned'],
  ['unpinned', 'Unpinned'],
] as const)('says what was %s', (action, verb) => {
  expect(MESSAGES.map(([kind]) => messageTitle(action, kind))).toEqual(MESSAGES.map(([, noun]) => `${verb} ${noun}`))
})

it.each([
  ['created', 'Created'],
  ['joined', 'Joined'],
  ['left', 'Left'],
  ['deleted', 'Deleted'],
  ['archived', 'Archived'],
  ['unarchived', 'Unarchived'],
] as const)('says which conversation was %s', (action, verb) => {
  expect(PLACES.map(([place]) => conversationTitle(action, place))).toEqual(PLACES.map(([, noun]) => `${verb} ${noun}`))
  expect(conversationTitle(action)).toBe(`${verb} a conversation`)
})

it('says where a message went, and where it sat in its thread', () => {
  const places = PLACES.map(([place]) => place)
  const nouns = PLACES.map(([, noun]) => noun)
  expect(places.map(place => whereLine(place))).toEqual(nouns.map(noun => `In ${noun}`))
  expect(places.map(place => whereLine(place, 'start'))).toEqual(nouns.map(noun => `In ${noun}, starting a thread`))
  expect(places.map(place => whereLine(place, 'reply'))).toEqual(nouns.map(noun => `In ${noun}, replying in a thread`))
  expect(places.map(place => whereLine(place, 'in'))).toEqual(nouns.map(noun => `In a thread in ${noun}`))
  expect(([undefined, 'start', 'reply', 'in'] as const).map(thread => whereLine(undefined, thread))).toEqual([
    undefined,
    'Starting a thread',
    'Replying in a thread',
    'In a thread',
  ])
})
