import type { JsonObject } from '@bufbuild/protobuf'
import { AVATAR_KEYS } from '@/lib/avatar-traits'
import { holdsEmail } from '@/lib/email'
import { structFirst } from '@/lib/struct'

// No backend contract defines these: a customer picks whichever key they send on identify() or on
// an event. Shared so a profile header and the live feed name the same person the same way. A
// camelCase key comes before its snake_case spelling, so it wins where both arrive.
const NAME_KEYS = ['name', '$name', 'fullName', 'full_name', 'displayName', 'display_name']
const EMAIL_KEYS = ['email', '$email']
const FIRST_NAME_KEYS = ['firstName', 'first_name', '$first_name']
const LAST_NAME_KEYS = ['lastName', 'last_name', '$last_name']

// Compose a name from separate first/last traits (e.g. first_name + last_name).
const composeName = (props: JsonObject | undefined) => {
  const joined = [structFirst(props, FIRST_NAME_KEYS), structFirst(props, LAST_NAME_KEYS)].filter(Boolean).join(' ')
  return joined || undefined
}

export const resolveTraitName = (props: JsonObject | undefined) => structFirst(props, NAME_KEYS) ?? composeName(props)

export const resolveTraitEmail = (props: JsonObject | undefined) => structFirst(props, EMAIL_KEYS)

// A key's letters and digits alone: first_name, $first_name, FirstName and "First Name" are one key.
const plain = (key: string) => key.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()

const ONE_PERSONS = new Set(
  [...NAME_KEYS, ...FIRST_NAME_KEYS, ...LAST_NAME_KEYS, ...EMAIL_KEYS, ...AVATAR_KEYS].map(plain),
)
// The last words of a key that says it holds a name or a picture, or an address, a phone number or an ID.
const NAME_OR_PICTURE =
  /\b((first|last|full|middle|given|family|user|nick|sur) ?name|(avatar|picture|photo)( ?ur[il])?)$/
const CONTACT_OR_ID = /(email( address)?|(phone|mobile|whatsapp)( ?(number|no))?|\b(u?id|uuid|guid))$/

// A phone number, or a longer one: at least ten digits, and nothing else but what people write between them.
const LONG_NUMBER = /^\+?(?:[\s.()-]*\d){10,}[\s.()-]*$/
// A UUID, or at least 20 letters and digits in one piece, with both in it. It can have a prefix, as user_ or auth0|.
const LONG_ID =
  /^(?:[^\s/]*[_|:])?(?:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|(?=[a-z]*\d)(?=\d*[a-z])[a-z\d]{20,})$/i

/**
 * Whether a property belongs to one person: a name, a contact, a picture or an ID. It goes by the key and by what the
 * value looks like, so a name under a key that isn't known here can't be told from any other text.
 */
export const namesOnePerson = (key: string, value: string) => {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .toLowerCase()
  const byKey = ONE_PERSONS.has(plain(key)) || NAME_OR_PICTURE.test(words) || CONTACT_OR_ID.test(words)
  return byKey || holdsEmail(value) || LONG_NUMBER.test(value) || LONG_ID.test(value)
}
