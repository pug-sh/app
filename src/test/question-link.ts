import { create, type MessageInitShape, toBinary } from '@bufbuild/protobuf'
import { base64Encode } from '@bufbuild/protobuf/wire'
import { QueryRequestSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

/** What follows `/insights/open` in a link that carries these bytes, packed as pug's server packs a question. */
export const linkOf = (bytes: Uint8Array) => {
  let sum = 0x811c9dc5
  for (const byte of bytes) sum = Math.imul(sum ^ byte, 0x01000193) >>> 0
  const packed = new Uint8Array(bytes.length + 4)
  packed.set(bytes)
  new DataView(packed.buffer).setUint32(bytes.length, sum)
  return `#q=${base64Encode(packed, 'url')}`
}

export const questionBytes = (question: MessageInitShape<typeof QueryRequestSchema>) =>
  toBinary(QueryRequestSchema, create(QueryRequestSchema, question))

export const questionLink = (question: MessageInitShape<typeof QueryRequestSchema>) => linkOf(questionBytes(question))
