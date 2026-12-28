const read = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/** A file as a data: URL, for a document that loads nothing by address. */
export const fetchDataUrl = async (src: string, timeoutMs = 10_000) => {
  const response = await fetch(src, { signal: AbortSignal.timeout(timeoutMs) })
  // oxlint-disable-next-line pug/no-bare-text -- an error only we see
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return read(await response.blob())
}
