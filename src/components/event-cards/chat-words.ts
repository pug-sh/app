import { select, t } from '@lingui/core/macro'
import type { CardHero } from './heroes'

// What a chat event's card says. Many languages change a noun with the verb or preposition before it, so each sentence
// is marked whole for every kind of message and place the schema documents. A customer's own kind falls to `other`, and
// brings its article: "a poll".

type MessageHero = Extract<CardHero, { type: 'message' }>
type ConversationHero = Extract<CardHero, { type: 'conversation' }>

export const messageTitle = (action: MessageHero['action'], what = 'none') => {
  switch (action) {
    case 'sent':
      return select(what, {
        none: 'Sent a message',
        text: 'Sent a text',
        image: 'Sent an image',
        video: 'Sent a video',
        audio: 'Sent an audio message',
        file: 'Sent a file',
        system: 'Sent a system message',
        other: `Sent ${what}`,
      })
    case 'received':
      return select(what, {
        none: 'Received a message',
        text: 'Received a text',
        image: 'Received an image',
        video: 'Received a video',
        audio: 'Received an audio message',
        file: 'Received a file',
        system: 'Received a system message',
        other: `Received ${what}`,
      })
    case 'failed':
      return select(what, {
        none: "Couldn't send a message",
        text: "Couldn't send a text",
        image: "Couldn't send an image",
        video: "Couldn't send a video",
        audio: "Couldn't send an audio message",
        file: "Couldn't send a file",
        system: "Couldn't send a system message",
        other: `Couldn't send ${what}`,
      })
    case 'read':
      return select(what, {
        none: 'Read a message',
        text: 'Read a text',
        image: 'Read an image',
        video: 'Read a video',
        audio: 'Read an audio message',
        file: 'Read a file',
        system: 'Read a system message',
        other: `Read ${what}`,
      })
    case 'deleted':
      return select(what, {
        none: 'Deleted a message',
        text: 'Deleted a text',
        image: 'Deleted an image',
        video: 'Deleted a video',
        audio: 'Deleted an audio message',
        file: 'Deleted a file',
        system: 'Deleted a system message',
        other: `Deleted ${what}`,
      })
    case 'edited':
      return select(what, {
        none: 'Edited a message',
        text: 'Edited a text',
        image: 'Edited an image',
        video: 'Edited a video',
        audio: 'Edited an audio message',
        file: 'Edited a file',
        system: 'Edited a system message',
        other: `Edited ${what}`,
      })
    case 'pinned':
      return select(what, {
        none: 'Pinned a message',
        text: 'Pinned a text',
        image: 'Pinned an image',
        video: 'Pinned a video',
        audio: 'Pinned an audio message',
        file: 'Pinned a file',
        system: 'Pinned a system message',
        other: `Pinned ${what}`,
      })
    case 'unpinned':
      return select(what, {
        none: 'Unpinned a message',
        text: 'Unpinned a text',
        image: 'Unpinned an image',
        video: 'Unpinned a video',
        audio: 'Unpinned an audio message',
        file: 'Unpinned a file',
        system: 'Unpinned a system message',
        other: `Unpinned ${what}`,
      })
  }
}

export const conversationTitle = (action: ConversationHero['action'], place = 'none') => {
  switch (action) {
    case 'created':
      return select(place, {
        none: 'Created a conversation',
        dm: 'Created a DM',
        group: 'Created a group',
        channel: 'Created a channel',
        broadcast: 'Created a broadcast',
        other: `Created ${place}`,
      })
    case 'joined':
      return select(place, {
        none: 'Joined a conversation',
        dm: 'Joined a DM',
        group: 'Joined a group',
        channel: 'Joined a channel',
        broadcast: 'Joined a broadcast',
        other: `Joined ${place}`,
      })
    case 'left':
      return select(place, {
        none: 'Left a conversation',
        dm: 'Left a DM',
        group: 'Left a group',
        channel: 'Left a channel',
        broadcast: 'Left a broadcast',
        other: `Left ${place}`,
      })
    case 'deleted':
      return select(place, {
        none: 'Deleted a conversation',
        dm: 'Deleted a DM',
        group: 'Deleted a group',
        channel: 'Deleted a channel',
        broadcast: 'Deleted a broadcast',
        other: `Deleted ${place}`,
      })
    case 'archived':
      return select(place, {
        none: 'Archived a conversation',
        dm: 'Archived a DM',
        group: 'Archived a group',
        channel: 'Archived a channel',
        broadcast: 'Archived a broadcast',
        other: `Archived ${place}`,
      })
    case 'unarchived':
      return select(place, {
        none: 'Unarchived a conversation',
        dm: 'Unarchived a DM',
        group: 'Unarchived a group',
        channel: 'Unarchived a channel',
        broadcast: 'Unarchived a broadcast',
        other: `Unarchived ${place}`,
      })
  }
}

/** Where a message went, and where it sat in its thread. */
export const whereLine = (place?: string, thread?: MessageHero['thread']) => {
  if (!place) {
    if (thread === 'start') return t`Starting a thread`
    if (thread === 'reply') return t`Replying in a thread`
    return thread && t`In a thread`
  }
  switch (thread) {
    case 'start':
      return select(place, {
        dm: 'In a DM, starting a thread',
        group: 'In a group, starting a thread',
        channel: 'In a channel, starting a thread',
        broadcast: 'In a broadcast, starting a thread',
        other: `In ${place}, starting a thread`,
      })
    case 'reply':
      return select(place, {
        dm: 'In a DM, replying in a thread',
        group: 'In a group, replying in a thread',
        channel: 'In a channel, replying in a thread',
        broadcast: 'In a broadcast, replying in a thread',
        other: `In ${place}, replying in a thread`,
      })
    case 'in':
      return select(place, {
        dm: 'In a thread in a DM',
        group: 'In a thread in a group',
        channel: 'In a thread in a channel',
        broadcast: 'In a thread in a broadcast',
        other: `In a thread in ${place}`,
      })
    default:
      return select(place, {
        dm: 'In a DM',
        group: 'In a group',
        channel: 'In a channel',
        broadcast: 'In a broadcast',
        other: `In ${place}`,
      })
  }
}
