// Chinese commas part only values with names, such as countries. Text of any kind, such as a page title, can hold them.
export const splitValues = (input: string, named: boolean) =>
  input
    .split(named ? /[,，、]/ : ',')
    .map(v => v.trim())
    .filter(Boolean)

export const mergeUniqueValues = (existing: string[], incoming: string[]) => {
  if (incoming.length === 0) return existing
  const seen = new Set(existing)
  const next = [...existing]
  for (const item of incoming) {
    if (!seen.has(item)) {
      seen.add(item)
      next.push(item)
    }
  }
  return next
}
