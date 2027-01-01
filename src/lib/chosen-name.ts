// `default` is what signup names both a new org and its first project. Pug's own name stands beside each name shown here.
const SKIPPED_NAMES = ['default', 'pug']

/** The name somebody gave their project or org, or nothing where nobody has. */
export const chosenName = (name: string | undefined) => {
  const trimmed = name?.trim()
  return trimmed && !SKIPPED_NAMES.includes(trimmed.toLowerCase()) ? trimmed : undefined
}
