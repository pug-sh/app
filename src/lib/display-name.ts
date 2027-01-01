import type { DescField } from '@bufbuild/protobuf'
import { maxLength } from './query-limits'

/** As much of a name as the server takes in this field. It counts characters, of which an emoji is one. */
export const cutName = (name: string, field: DescField) => [...name].slice(0, maxLength(field)).join('')

/** A name as the server cleans the ones it suggests: on one line, and cut. */
export const cleanName = (name: string, field: DescField) => {
  const line = name
    .replace(/(?!\s)\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  return cutName(line, field).trim()
}
