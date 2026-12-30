import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  GetRecordingStatusResponseSchema,
  ListRecordingsResponseSchema,
  type RecordingSummarySchema,
  UnavailableReason,
} from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { refusedBecause } from '@/test/rpc-errors'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { listRecordings, getRecordingStatus } = vi.hoisted(() => ({
  listRecordings: vi.fn(),
  getRecordingStatus: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { recordingsRPCAtom: atom({ listRecordings, getRecordingStatus }) }
})

const Replays = (await import('./index.page')).default

const start = Date.UTC(2026, 8, 1, 10)
const replay = (sessionId: string, more: MessageInitShape<typeof RecordingSummarySchema> = {}) => ({
  sessionId,
  distinctId: 'ana@example.com',
  startTime: timestampFromMs(start),
  endTime: timestampFromMs(start + 95_000),
  pageCount: 3,
  firstPageUrl: `https://shop.example/${sessionId}?sort=price`,
  ...more,
})
const answer = (recordings: ReturnType<typeof replay>[], nextPageToken = '') =>
  create(ListRecordingsResponseSchema, { recordings, nextPageToken })

const setProject = (enabled: boolean) =>
  getDefaultStore().set(activeProjectAtom, create(ProjectSchema, { id: 'p1', recording: { enabled } }))
const open = () => act(async () => void render(<Replays />))
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  setProject(true)
  listRecordings.mockReset().mockResolvedValue(answer([]))
  getRecordingStatus.mockReset().mockResolvedValue(create(GetRecordingStatusResponseSchema, { available: true }))
})

describe('the list of replays', () => {
  it('leads from a visit to its replay and to its person', async () => {
    listRecordings.mockResolvedValueOnce(answer([replay('s1', { rageClickCount: 4 })]))
    await open()
    expect(screen.getByText('/s1?sort=price').closest('a')!.getAttribute('href')).toMatch(/\/replays\/s1$/)
    expect(screen.getByText('ana@example.com').getAttribute('href')).toMatch(/\/profiles\/ana%40example\.com$/)
    for (const text of ['1m 35s', '3', '4']) expect(screen.getByText(text)).toBeTruthy()
    expect(getRecordingStatus).not.toHaveBeenCalled()
  })

  // Anyone can send a recording, so its address is only ever text.
  it('never links to the address a recording gives', async () => {
    listRecordings.mockResolvedValueOnce(answer([replay('s1', { firstPageUrl: 'javascript:alert(1)' })]))
    await open()
    expect(screen.getByText('javascript:alert(1)')).toBeTruthy()
    for (const link of document.querySelectorAll('a')) expect(link.getAttribute('href')).toMatch(/^\//)
  })

  it('appends the next page, and starts over when the server refuses it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    listRecordings
      .mockResolvedValueOnce(answer([replay('s1')], 'T1'))
      .mockResolvedValueOnce(answer([replay('s2')], 'T2'))
    await open()
    await press('Load more replays')
    expect(listRecordings.mock.lastCall![0].pageToken).toBe('T1')
    expect(screen.getByText('/s1?sort=price')).toBeTruthy()
    expect(screen.getByText('/s2?sort=price')).toBeTruthy()

    listRecordings.mockRejectedValueOnce(refusedBecause('INVALID_PAGE_TOKEN'))
    await press('Load more replays')
    await press('Retry')
    expect(listRecordings.mock.lastCall![0].pageToken).toBe('')
  })

  it('asks again for the page that failed, and keeps the rows before it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    listRecordings.mockResolvedValueOnce(answer([replay('s1')], 'T1')).mockRejectedValueOnce(new Error('down'))
    await open()
    await press('Load more replays')
    await press('Retry')
    expect(listRecordings.mock.lastCall![0].pageToken).toBe('T1')
    expect(screen.getByText('/s1?sort=price')).toBeTruthy()
  })

  it.each([
    ['they fail to load', () => listRecordings.mockRejectedValueOnce(new Error('down'))],
    ["it can't tell why", () => getRecordingStatus.mockRejectedValueOnce(new Error('down'))],
  ])("doesn't say there are none when %s, and asks again", async (_, fail) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fail()
    await open()
    expect(screen.queryByText(/No replays yet/)).toBeNull()
    await press('Retry')
    expect(screen.getByText(/No replays yet/)).toBeTruthy()
  })

  it.each([
    [{ reason: UnavailableReason.NO_STORAGE }, true, 'Replays need file storage, and this server has none.'],
    [{ reason: UnavailableReason.ORG_NOT_ENABLED }, true, "Replays aren't turned on for this organization."],
    [{ available: true }, false, 'Replays are off for this project.'],
    [{ available: true }, true, "No replays yet. A visit shows up here a few minutes after it's recorded."],
  ])('says why there are none: %o, on %s', async (status, enabled, words) => {
    getRecordingStatus.mockResolvedValue(create(GetRecordingStatusResponseSchema, status))
    setProject(enabled)
    await open()
    expect(screen.getByText(words)).toBeTruthy()
  })

  it("doesn't say there are none before it has asked", () => {
    expect(renderToString(<Replays />)).not.toContain('No replays yet')
  })

  it("doesn't say there are none before it knows why", async () => {
    let land = (_: unknown) => {}
    getRecordingStatus.mockReturnValue(new Promise(resolve => (land = resolve)))
    await open()
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByText(/No replays yet/)).toBeNull()
    await act(async () => land(create(GetRecordingStatusResponseSchema, { reason: UnavailableReason.NO_STORAGE })))
    expect(screen.getByText(/this server has none/)).toBeTruthy()
  })

  it('has all its text marked', async () => {
    speakTestLanguage()
    listRecordings.mockResolvedValueOnce(answer([replay('s1')], 'T1'))
    await open()
    expect(screen.getByText(wide('Load more replays'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })
})
