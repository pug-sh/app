import type { Replayer } from '@rrweb/replay'
import type { ListRecordingChunksResponse, RecordingChunk } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'

export type ReplayEvent = Replayer['events'][number]

export const FULL_SNAPSHOT = 2

// One that can't be read is left out, as the server leaves out one it doesn't have.
const eventsIn = async ({ data, sequenceNumber }: RecordingChunk): Promise<ReplayEvent[]> => {
  try {
    const json = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
    const text = await new Response(json).text()
    // rrweb throws on a CDATA section (4), though it records each one empty. An empty text (3) will do.
    return JSON.parse(text.replaceAll('{"type":4,"textContent":"",', '{"type":3,"textContent":"",'))
  } catch (err) {
    console.error(`Unreadable replay chunk ${sequenceNumber}:`, err)
    return []
  }
}

// Every event of a stream, or none where the page they happened on is missing.
export const loadEvents = async (fetchPage: (pageToken: string) => Promise<ListRecordingChunksResponse>) => {
  const chunks: ReplayEvent[][] = []
  let pageToken = ''
  do {
    const page = await fetchPage(pageToken)
    chunks.push(...(await Promise.all(page.chunks.map(eventsIn))))
    pageToken = page.nextPageToken
  } while (pageToken)
  // Anyone can upload a recording, and rrweb throws on what is no event.
  const events = chunks.flat().filter(event => event?.data && Number.isFinite(event.timestamp))
  // The device's clock can be set back while it records.
  events.sort((a, b) => a.timestamp - b.timestamp)
  return events.length > 1 && events.some(event => event.type === FULL_SNAPSHOT) ? events : []
}
