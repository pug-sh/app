import { Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'

// Whether pug wrote a note. Every origin but a person's is one of pug's passes, a newer one too: the server learns of a
// new kind of note before an open tab does, and only pug writes new kinds. A newer origin reads as UNSPECIFIED here,
// which the server never sends itself.
export const isPugOrigin = (origin: Origin) => origin !== Origin.PERSON

// What our own analytics calls a kind of note, such as "person" or "traffic_source".
export const noteKind = (origin: Origin) => Origin[origin]?.toLowerCase() ?? 'unspecified'
