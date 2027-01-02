import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Idea,
  StartTryResponseSchema,
  StopTryResponseSchema,
  type Try,
  TryResult,
  Verdict,
} from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { CALL, have, held, inAcme } from '@/test/goals'
import {
  at,
  attempt,
  chosen,
  EXPORTED,
  haveIdeas,
  haveSearches,
  INVITED,
  idea,
  ideasAnswer,
  large,
  lines,
  mount,
  namesIn,
  reaching,
  SHARES,
  search,
  settle,
  shown,
  test,
  WAITING,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { speak } from '@/test/speak'
import { loadIdeasAtom } from './ideas.atoms'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { ideasRPC } = await import('@/test/ideas-rpc')
  return { goalsRPCAtom: atom(goalsRPC), insightsRPCAtom: atom(insightsRPC), ideasRPCAtom: atom(ideasRPC) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: (await import('@/test/goals-rpc')).trackFeature,
}))

const TO_CALL = reaching(CALL.event as NonNullable<typeof CALL.event>)

// Far ahead, and less so.
const WISH = idea({
  id: 'w',
  event: { kind: 'wishlist_added' },
  test: test(Verdict.HOLDS_UP, { comparison: { ...SHARES, reachedShare: 0.6 } }),
})
const withTries = (each: Idea, ...tries: Try[]) => idea({ ...each, tries })
const NOW = attempt({ id: 'now', startTime: at('2026-09-21') })
const RUNS = attempt({ id: 'runs' })
const WORKS = attempt({
  id: 'runs',
  result: TryResult.WORKS,
  verdict: Verdict.HOLDS_UP,
  moreDoIt: true,
  comparison: SHARES,
})
const ended = (each: Try, day = '2026-09-21') => attempt({ ...each, endTime: at(day) })
const started = (each: Idea) => create(StartTryResponseSchema, { idea: each })
const ANOTHER_RUNS = refusedBecause('IDEA_TRY_RUNNING', Code.Aborted)
const DOWN = new ConnectError('down', Code.Unavailable)
const stopped = (each: Idea) => create(StopTryResponseSchema, { idea: each })

// What there is, on a server that can note tries.
const haveThese = (...ideas: Idea[]) =>
  ideasRPC.list.mockImplementation(async () => ideasAnswer(ideas, { supportsTries: true }))
// The server notes it, and the list has it from then on.
const begins = (next: Idea, ...rest: Idea[]) =>
  ideasRPC.startTry.mockImplementation(async () => {
    haveThese(next, ...rest)
    return started(next)
  })
const ends = (next: Idea, ...rest: Idea[]) =>
  ideasRPC.stopTry.mockImplementation(async () => {
    haveThese(next, ...rest)
    return stopped(next)
  })

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) =>
  act(async () => {
    button(name).focus()
    fireEvent.click(button(name))
  })
const LABELS = /^(See if it works|Try this (instead|again)[?]?|Stop trying this[?]?|Done, show me the next one)$/
const EXPLAINED = 'Just changed something so that more people do this? Pug compares before and after.'
// What can be pressed about trying it, or nothing.
const offered = () => screen.queryByRole('button', { name: LABELS })?.textContent
// What is said beside that.
const notes = () => [...document.querySelectorAll<HTMLElement>('p[role="status"]')]
const note = () => notes().find(({ textContent }) => textContent)?.textContent
const address = () => window.location.search

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(new Date('2026-09-21T12:00:00Z'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
})
afterEach(() => void vi.useRealTimers())

describe('See if it works', () => {
  it('begins with one press, and leaves the focus on what was pressed', async () => {
    haveThese(WISH, INVITED)
    await mount()
    const answer = held()
    ideasRPC.startTry.mockReturnValue(answer.call)
    const pressed = button('See if it works')
    ideasRPC.list.mockClear()
    await press('See if it works')
    expect(ideasRPC.startTry).toHaveBeenCalledExactlyOnceWith({ id: 'w' }, expect.anything())
    expect(ideasRPC.list).not.toHaveBeenCalled()
    const list = held()
    ideasRPC.list.mockReturnValueOnce(list.call)
    // Until the list says what runs.
    for (const next of [() => {}, () => answer.land(started(withTries(WISH, NOW)))]) {
      await next()
      expect(note()).toBe('This can take up to a minute.')
      expect(pressed.getAttribute('aria-disabled')).toBe('true')
      expect(lines()[0]).toBe('Try this next: get more new visitors to do this')
    }
    await list.land(ideasAnswer([withTries(WISH, NOW), INVITED], { supportsTries: true }))
    expect(lines().slice(0, 3)).toEqual([
      "From today on, you're trying to get more people to do this",
      'Save something to the wishlist',
      'Do more people do it? It looks like it so far: 7 of 100 new visitors, and 3 before.',
    ])
    expect(pressed.textContent).toBe('Stop trying this')
    expect(document.activeElement).toBe(pressed)
    expect(note()).toBeUndefined()
    expect(namesIn('Try next')).toEqual(['Friend invited'])
  })

  it('is there again where it has begun and only the list fails', async () => {
    haveThese(WISH, INVITED)
    await mount()
    ideasRPC.startTry.mockResolvedValue(started(withTries(WISH, NOW)))
    ideasRPC.list.mockRejectedValueOnce(DOWN)
    await press('See if it works')
    expect(screen.getByText("Couldn't load the ideas")).toBeTruthy()
    expect(offered()).toBe('See if it works')
    expect(button('See if it works').getAttribute('aria-disabled')).not.toBe('true')
    expect(note()).toBeUndefined()

    haveThese(withTries(WISH, NOW), INVITED)
    await press('Retry')
    expect(offered()).toBe('Stop trying this')
  })

  it('makes an idea of what Pug found, which keeps its place', async () => {
    haveThese()
    haveSearches(search({ finds: [WISH, INVITED] }))
    await mount()
    begins(withTries(WISH, NOW))
    await press('See if it works')
    expect(ideasRPC.startTry).toHaveBeenCalledExactlyOnceWith({ id: 'w' }, expect.anything())
    expect(large().textContent).toBe('Save something to the wishlist')
    expect(offered()).toBe('Stop trying this')
    expect(namesIn('Try next')).toEqual(['Friend invited'])
  })

  it('is there for what was tried before too, in other words', async () => {
    haveThese(withTries(WISH, ended(WORKS)))
    shown('w')
    await mount()
    expect(offered()).toBe('Try this again')
    begins(withTries(WISH, NOW, ended(WORKS)))
    await press('Try this again')
    expect(offered()).toBe('Stop trying this')
    expect(lines()[0]).toBe("From today on, you're trying to get more people to do this")
  })

  it.each<[string, () => unknown, OrgRole?]>([
    ['the server can not note it', () => haveIdeas(WISH)],
    [
      'Pug looks at nothing at night, so nobody would answer',
      () =>
        ideasRPC.list.mockImplementation(async () =>
          ideasAnswer([WISH], { supportsTries: true, nightlyTestTime: at('2026-09-10') }),
        ),
    ],
    ['somebody may only look', () => haveThese(WISH), OrgRole.VIEWER],
    ['it is not worth pushing', () => haveThese(idea({ ...EXPORTED, id: 'w' }))],
    ['nobody can say yet', () => haveThese(idea({ ...WAITING, id: 'w' }))],
  ])('is not there where %s', async (_, set, role = OrgRole.MEMBER) => {
    set()
    shown('w')
    await mount(inAcme(role))
    expect(large()).toBeTruthy()
    expect(offered()).toBeUndefined()
    expect(screen.queryByText(EXPLAINED)).toBeNull()
  })

  // Nobody can tell from its name that pug begins to count with it.
  it.each<[string, string, Idea[]]>([
    ['for the first time', 'See if it works', [WISH]],
    ['anew', 'Try this again', [withTries(WISH, ended(WORKS))]],
    ['in place of another one', 'Try this instead', [WISH, withTries(INVITED, RUNS)]],
  ])('says what it does where it begins %s, and no more once it has', async (_, action, ideas) => {
    haveThese(...ideas)
    shown('w')
    await mount()
    expect(offered()).toBe(action)
    expect(screen.getByText(EXPLAINED)).toBeTruthy()

    begins(withTries(WISH, NOW))
    await press(action)
    if (offered() === `${action}?`) await press(`${action}?`)
    expect(offered()).toBe('Stop trying this')
    expect(screen.queryByText(EXPLAINED)).toBeNull()
  })

  // Whichever came last would end the other.
  it('waits while another one begins', async () => {
    haveThese(WISH, INVITED)
    await mount()
    ideasRPC.startTry.mockReturnValue(held().call)
    await press('See if it works')
    await press('Friend invited')
    expect(button('See if it works').disabled).toBe(true)
    await press('See if it works')
    expect(ideasRPC.startTry).toHaveBeenCalledOnce()
    expect(note()).toBeUndefined()
  })

  // They don't end each other.
  it('does not wait for one that begins for something else', async () => {
    have(CALL)
    haveThese(WISH, idea({ ...INVITED, outcome: TO_CALL }))
    await mount()
    ideasRPC.startTry.mockReturnValue(held().call)
    await press('See if it works')
    await press('Call us')
    expect(large().textContent).toBe('Friend invited')
    await press('See if it works')
    expect(ideasRPC.startTry.mock.calls.map(([{ id }]) => id)).toEqual(['w', 'i1'])
  })

  // The list was asked for after the press, and came in before its answer. The next one fails.
  it.each<[string, () => Idea[], string, string[] | undefined]>([
    [
      'begun something else',
      () => [withTries(WISH, ended(NOW)), withTries(INVITED, attempt({ id: 'theirs', startTime: at('2026-09-21') }))],
      'Try this instead',
      ['Friend invited'],
    ],
    ['stopped it', () => [withTries(WISH, ended(NOW)), INVITED], 'See if it works', undefined],
  ])('leaves the page as it is where a colleague has %s since', async (_, since, action, now) => {
    haveThese(WISH, INVITED)
    const store = await mount()
    const answer = held()
    ideasRPC.startTry.mockReturnValue(answer.call)
    await press('See if it works')
    haveThese(...since())
    await act(async () => store.set(loadIdeasAtom))
    ideasRPC.list.mockRejectedValue(DOWN)
    await answer.land(started(withTries(WISH, NOW)))
    await settle()
    expect(offered()).toBe(action)
    expect(namesIn('Trying now')).toEqual(now)
  })

  describe('that fails', () => {
    const FAILED = "Couldn't start this. Try again in a while."

    it.each([
      [refusedBecause('QUERY_TOO_SLOW', Code.ResourceExhausted), "Couldn't start this. Try again in a while."],
      [refusedBecause('TOO_MANY_QUERIES', Code.ResourceExhausted), "Couldn't start this. Try again in a while."],
      [
        refusedBecause('IDEA_LIMIT_REACHED', Code.FailedPrecondition),
        'A project can have at most 50 ideas. Delete one to add another.',
      ],
      [new ConnectError('down', Code.Unavailable), "The server isn't available right now. Try again in a few minutes."],
    ])('says why beside the button, until the next press: %s', async (err, said) => {
      haveThese(WISH)
      await mount()
      ideasRPC.startTry.mockRejectedValueOnce(err)
      await press('See if it works')
      await settle()
      expect(note()).toBe(said)
      expect(offered()).toBe('See if it works')
      expect(document.activeElement).toBe(button('See if it works'))

      begins(withTries(WISH, NOW))
      await press('See if it works')
      expect(note()).toBeUndefined()
    })

    it('says so no more once another one was pressed, also where that fails', async () => {
      haveThese(WISH, INVITED)
      await mount()
      ideasRPC.startTry.mockRejectedValue(new ConnectError('?', Code.Internal))
      await press('See if it works')
      await settle()
      expect(note()).toBe(FAILED)
      await press('Friend invited')
      await press('See if it works')
      await settle()
      expect(note()).toBe(FAILED)
      await press('Save something to the wishlist')
      expect(offered()).toBe('See if it works')
      expect(note()).toBeUndefined()
    })

    // It would come back once nothing runs any more, days after the press.
    it('says so no more once a colleague has begun something and ended it', async () => {
      haveThese(WISH, INVITED)
      const store = await mount()
      ideasRPC.startTry.mockRejectedValue(new ConnectError('?', Code.Internal))
      await press('See if it works')
      await settle()
      expect(note()).toBe(FAILED)
      for (const theirs of [NOW, ended(NOW)]) {
        haveThese(WISH, withTries(INVITED, theirs))
        await act(async () => store.set(loadIdeasAtom))
        expect(note()).toBeUndefined()
      }
      expect(offered()).toBe('See if it works')
    })

    it('says above the page that it was deleted, and goes on to the next one', async () => {
      const said = vi.spyOn(toast, 'error').mockReturnValue('')
      haveThese(WISH, INVITED)
      await mount()
      ideasRPC.startTry.mockImplementation(async () => {
        haveThese(INVITED)
        throw refusedBecause('IDEA_NOT_FOUND', Code.NotFound)
      })
      await press('See if it works')
      await settle()
      expect(said.mock.calls.map(([text]) => text)).toEqual(['This idea was deleted.'])
      expect(large().textContent).toBe('Friend invited')
      expect(document.activeElement).toBe(large())
    })
  })
})

describe('Try this instead', () => {
  const open = async () => {
    haveThese(WISH, withTries(INVITED, RUNS))
    shown('w')
    return mount()
  }

  it('asks first, since it ends what is being tried', async () => {
    await open()
    expect(offered()).toBe('Try this instead')
    await press('Try this instead')
    expect(offered()).toBe('Try this instead?')
    expect(ideasRPC.startTry).not.toHaveBeenCalled()

    begins(withTries(WISH, NOW), withTries(INVITED, ended(RUNS)))
    await press('Try this instead?')
    // By its name, or a colleague's would end that has begun since.
    expect(ideasRPC.startTry).toHaveBeenCalledExactlyOnceWith({ id: 'w', replacedTryId: 'runs' }, expect.anything())
    expect(offered()).toBe('Stop trying this')
    // It had no answer yet, so it is as worth trying as before.
    expect(namesIn('Try next')).toEqual(['Friend invited'])
    expect(namesIn('Trying now')).toBeUndefined()
  })

  it('takes that back once something else is pressed', async () => {
    await open()
    await press('Try this instead')
    fireEvent.blur(button('Try this instead?'))
    expect(offered()).toBe('Try this instead')
  })

  // The question was about the other one.
  it('asks anew once a colleague tries something else', async () => {
    const store = await open()
    await press('Try this instead')
    haveThese(
      WISH,
      withTries(INVITED, ended(RUNS)),
      withTries(idea({ ...INVITED, id: 'c', event: { kind: 'tour_finished' } }), NOW),
    )
    await act(async () => store.set(loadIdeasAtom))
    expect(offered()).toBe('Try this instead')
    await press('Try this instead')
    expect(ideasRPC.startTry).not.toHaveBeenCalled()
  })

  // A tab from yesterday doesn't know of it, and the server begins nothing then.
  it('takes the place of the other button where somebody tries something else since', async () => {
    haveThese(WISH, INVITED)
    await mount()
    const list = held()
    ideasRPC.startTry.mockImplementation(async () => {
      ideasRPC.list.mockReturnValue(list.call)
      throw ANOTHER_RUNS
    })
    await press('See if it works')
    expect(button('See if it works').getAttribute('aria-disabled')).toBe('true')
    const theirs = withTries(INVITED, attempt({ startTime: at('2026-09-12') }))
    await list.land(ideasAnswer([WISH, theirs], { supportsTries: true }))
    expect(large().textContent).toBe('Save something to the wishlist')
    expect(offered()).toBe('Try this instead')
    expect(note()).toBe('Somebody has been trying “Friend invited” since Sep 12.')
    expect(notes()[0].querySelector('[translate="no"]')?.textContent).toBe('Friend invited')
    expect(namesIn('Trying now')).toEqual(['Friend invited'])
  })

  it.each([
    ['the list fails', () => ideasRPC.list.mockRejectedValue(DOWN)],
    ['that one has ended by then', () => haveThese(WISH, withTries(INVITED, ended(NOW)))],
  ])('only says that it did not start where %s', async (_, set) => {
    haveThese(WISH, INVITED)
    await mount()
    ideasRPC.startTry.mockImplementation(async () => {
      set()
      throw ANOTHER_RUNS
    })
    await press('See if it works')
    await settle()
    expect(note()).toBe("Couldn't start this. Try again in a while.")
    expect(offered()).toBe('See if it works')
  })
})

describe('Stop trying this', () => {
  it('asks first, and then it is as if nobody had tried it', async () => {
    // Something else is further ahead.
    haveThese(WISH, withTries(INVITED, RUNS))
    await mount()
    expect(large().textContent).toBe('Friend invited')
    await press('Stop trying this')
    expect(offered()).toBe('Stop trying this?')
    expect(ideasRPC.stopTry).not.toHaveBeenCalled()

    ends(withTries(INVITED, ended(RUNS)), WISH)
    await press('Stop trying this?')
    expect(ideasRPC.stopTry).toHaveBeenCalledExactlyOnceWith({ id: 'i1', tryId: 'runs' }, expect.anything())
    expect(large().textContent).toBe('Friend invited')
    expect(lines()[0]).toBe('Also worth trying: get more new visitors to do this')
    expect(offered()).toBe('See if it works')
    expect(document.activeElement).toBe(button('See if it works'))
    expect(namesIn('Tried before')).toBeUndefined()
    expect(address()).toBe('?idea=i1')
  })

  it('is there wherever one runs, also where nothing can begin', async () => {
    ideasRPC.list.mockImplementation(async () =>
      ideasAnswer([withTries(WISH, RUNS)], { supportsTries: true, nightlyTestTime: at('2026-09-10') }),
    )
    await mount()
    expect(offered()).toBe('Stop trying this')
  })

  it('leaves the focus on the name where there is nothing to press any more', async () => {
    const over = idea({ ...EXPORTED, tries: [RUNS] })
    haveThese(over)
    await mount()
    await press('Stop trying this')
    ends(withTries(EXPORTED, ended(RUNS)))
    await press('Stop trying this?')
    expect(offered()).toBeUndefined()
    expect(lines()[0]).toBe('Not worth pushing')
    expect(document.activeElement).toBe(large())
  })

  // React gives the focus back to what is still there, and would hide that the name had it in between. Who has it
  // nowhere, as with a mouse, would end up there.
  it('leaves the focus alone where somebody else has stopped it', async () => {
    haveThese(idea({ ...EXPORTED, tries: [RUNS] }))
    const store = await mount()
    button('How does Pug know?').focus()
    const hadFocus = vi.fn()
    large().addEventListener('focus', hadFocus)
    haveThese(withTries(EXPORTED, ended(RUNS)))
    shown('i2')
    await act(async () => store.set(loadIdeasAtom))
    expect(offered()).toBeUndefined()
    expect(hadFocus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button('How does Pug know?'))
  })

  it('says that it still runs where somebody has begun it anew', async () => {
    haveThese(withTries(WISH, RUNS))
    await mount()
    await press('Stop trying this')
    ends(withTries(WISH, attempt({ id: 'anew', startTime: at('2026-09-12') }), ended(RUNS, '2026-09-11')))
    await press('Stop trying this?')
    await settle()
    expect(note()).toBe("Somebody began this anew on Sep 12, so it's still running.")
    expect(offered()).toBe('Stop trying this')
    expect(lines()[0]).toBe("You've been trying to get more people to do this since Sep 12")
  })

  it('says that it could not stop it', async () => {
    haveThese(withTries(WISH, RUNS))
    await mount()
    await press('Stop trying this')
    ideasRPC.stopTry.mockRejectedValue(new ConnectError('?', Code.Internal))
    await press('Stop trying this?')
    await settle()
    expect(note()).toBe("Couldn't stop this. Try again.")
    // It asks again, or one more press would be enough.
    expect(offered()).toBe('Stop trying this')
  })

  // The question was about the one before it, and a second press would end this one.
  it('asks anew once a colleague has begun it anew', async () => {
    haveThese(withTries(WISH, RUNS))
    const store = await mount()
    await press('Stop trying this')
    haveThese(withTries(WISH, NOW, ended(RUNS)))
    await act(async () => store.set(loadIdeasAtom))
    expect(offered()).toBe('Stop trying this')
    await press('Stop trying this')
    expect(ideasRPC.stopTry).not.toHaveBeenCalled()
  })

  // It was about giving up on something without an answer.
  it('asks no more once there is an answer', async () => {
    haveThese(withTries(WISH, RUNS))
    const store = await mount()
    await press('Stop trying this')
    expect(button('Stop trying this?').className).toContain('text-negative')
    haveThese(withTries(WISH, WORKS))
    await act(async () => store.set(loadIdeasAtom))
    expect(button('Done, show me the next one').className).not.toContain('text-negative')
  })

  // That list was asked for after the press, and came in before its answer. The next one fails.
  it('leaves what a colleague has begun anew since', async () => {
    haveThese(withTries(WISH, RUNS))
    const store = await mount()
    const answer = held()
    ideasRPC.stopTry.mockReturnValue(answer.call)
    await press('Stop trying this')
    await press('Stop trying this?')
    haveThese(withTries(WISH, NOW, ended(RUNS)))
    await act(async () => store.set(loadIdeasAtom))
    ideasRPC.list.mockRejectedValue(DOWN)
    await answer.land(stopped(withTries(WISH, ended(RUNS))))
    await settle()
    expect(offered()).toBe('Stop trying this')
    expect(lines()[0]).toBe("From today on, you're trying to get more people to do this")
  })

  // The question was about something else.
  it('asks anew once it is about something else', async () => {
    haveThese(withTries(WISH, RUNS), INVITED)
    shown('w')
    const store = await mount()
    await press('Stop trying this')
    haveThese(withTries(WISH, ended(RUNS)), withTries(INVITED, NOW))
    await act(async () => store.set(loadIdeasAtom))
    expect(offered()).toBe('Try this instead')
  })

  it('asks on a page that a browser has translated', async () => {
    haveThese(withTries(WISH, RUNS))
    await mount()
    translatePage(document.body)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Stop/ })))
    expect(offered()).toBe('Stop trying this?')
  })
})

describe('Done, show me the next one', () => {
  it('goes on with one press, and keeps what came of it', async () => {
    haveThese(withTries(WISH, WORKS), INVITED)
    await mount()
    expect(offered()).toBe('Done, show me the next one')
    ends(withTries(WISH, ended(WORKS)), INVITED)
    await press('Done, show me the next one')
    expect(ideasRPC.stopTry).toHaveBeenCalledExactlyOnceWith({ id: 'w', tryId: 'runs' }, expect.anything())
    expect(lines().slice(0, 2)).toEqual(['Try this next: get more new visitors to do this', 'Friend invited'])
    expect(document.activeElement).toBe(large())
    expect(namesIn('Tried before')).toEqual(['Save something to the wishlistIt looks like this works'])
    expect(address()).toBe('')
  })

  it('stays with what somebody wants more of', async () => {
    have(CALL)
    const forCall = (each: Idea, ...tries: Try[]) => idea({ ...each, outcome: TO_CALL, tries })
    haveThese(forCall(WISH, WORKS), INVITED)
    shown('w')
    await mount()
    expect(chosen()).toBe('Call us')
    ends(forCall(WISH, ended(WORKS)), INVITED)
    await press('Done, show me the next one')
    expect(chosen()).toBe('Call us')
    expect(lines()).toEqual(['Nothing else stands out yet'])
    expect(document.activeElement).toBe(large())
  })

  it('leaves who has gone on to another idea by then where they are', async () => {
    haveThese(withTries(WISH, WORKS), INVITED, EXPORTED)
    await mount()
    const answer = held()
    ideasRPC.stopTry.mockReturnValue(answer.call)
    await press('Done, show me the next one')
    await press('Report exported')
    haveThese(withTries(WISH, ended(WORKS)), INVITED, EXPORTED)
    await answer.land(stopped(withTries(WISH, ended(WORKS))))
    await waitFor(() => expect(namesIn('Tried before')).toHaveLength(1))
    expect(large().textContent).toBe('Report exported')
    expect(address()).toBe('?idea=i2')
  })

  it('stays where somebody has begun it anew', async () => {
    haveThese(withTries(WISH, WORKS), INVITED)
    await mount()
    ends(withTries(WISH, attempt({ id: 'anew', startTime: at('2026-09-12') }), ended(WORKS, '2026-09-11')), INVITED)
    await press('Done, show me the next one')
    await settle()
    expect(large().textContent).toBe('Save something to the wishlist')
    expect(note()).toBe("Somebody began this anew on Sep 12, so it's still running.")
    // What runs would stand large again after going on, too.
    expect(document.activeElement).toBe(button('Stop trying this'))
    expect(address()).toBe('?idea=w')
  })

  // The answer is from before that, and says that it is over.
  it('stays too where the page knew that before the answer', async () => {
    const over = ended(WORKS, '2026-09-11')
    haveThese(withTries(WISH, WORKS), INVITED)
    const store = await mount()
    const answer = held()
    ideasRPC.stopTry.mockReturnValue(answer.call)
    await press('Done, show me the next one')
    haveThese(withTries(WISH, attempt({ id: 'anew', startTime: at('2026-09-12') }), over), INVITED)
    await act(async () => store.set(loadIdeasAtom))
    await answer.land(stopped(withTries(WISH, over)))
    await settle()
    expect(note()).toBe("Somebody began this anew on Sep 12, so it's still running.")
    expect(document.activeElement).toBe(button('Stop trying this'))
    expect(address()).toBe('?idea=w')
  })
})

// It says for itself what it is about, and a test wouldn't move it on.
it('offers no test beside it, and always says how Pug knows', async () => {
  const early = idea({ ...WISH, test: undefined, tries: [RUNS] })
  haveThese(early)
  await mount()
  expect(screen.queryByRole('button', { name: 'Test now' })).toBeNull()
  expect(button('How does Pug know?')).toBeTruthy()
})

// An abbreviated month ends in a full stop of its own there.
it.each([
  ['ru', '12 сент.', 'Узнать, работает ли это', 'Перестать это пробовать'],
  ['pt', '12 de set.', 'Ver se funciona', 'Parar de tentar isso'],
] as const)('ends no note with a date in %s', async (language, day, start, stop) => {
  speak(language)
  const anew = attempt({ id: 'anew', startTime: at('2026-09-12') })
  haveThese(WISH, INVITED)
  await mount()
  ideasRPC.startTry.mockImplementation(async () => {
    haveThese(WISH, withTries(INVITED, anew))
    throw ANOTHER_RUNS
  })
  await press(start)
  await settle()
  expect(note()).toContain(day)
  expect(note()).not.toContain('..')
  cleanup()

  haveThese(withTries(WISH, RUNS))
  await mount()
  await press(stop)
  ends(withTries(WISH, anew, ended(RUNS, '2026-09-11')))
  await press(`${stop}?`)
  await settle()
  expect(note()).toContain(day)
  expect(note()).not.toContain('..')
})
