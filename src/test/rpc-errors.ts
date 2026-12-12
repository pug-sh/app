import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire'

// A google.rpc.BadRequest detail, which isn't generated here: each field violation (1) names its field (1) and
// says why (2).
export const badRequest = (...fields: string[]) => {
  const writer = new BinaryWriter()
  for (const field of fields) {
    writer
      .tag(1, WireType.LengthDelimited)
      .fork()
      .tag(1, WireType.LengthDelimited)
      .string(field)
      .tag(2, WireType.LengthDelimited)
      .string('value is required')
      .join()
  }
  return writer.finish()
}
