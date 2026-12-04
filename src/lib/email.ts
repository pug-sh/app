// The rule the backend checks every address against: protovalidate's string.email, which is the HTML standard's,
// the one <input type="email"> applies. A form checks the same before sending, because zod's own check refuses
// addresses the server takes (bo&co@acme.com) and passes some it refuses (bo@acme-.com). One rule is the pattern's
// own: a dot after the @. The backend takes `you@gmail`, which is far more often a typo than an address.
// email.test.ts holds the pattern to the backend's generated rules.
export const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/
