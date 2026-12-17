import { atom } from 'jotai'

// Goes up as the error screen goes away, by its Try again or by another page. An async atom keeps a failure for the
// whole session, so one whose failure can reach that screen reads this and asks again.
export const pageRetryAtom = atom(0)
