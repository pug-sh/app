/** Matches the element that reads as this whole sentence, when a name in it has an element of its own. */
export const sentence = (text: string | RegExp) => {
  const reads = ({ textContent }: Element) => (typeof text === 'string' ? textContent === text : text.test(textContent))
  return (_: string, element: Element | null) => !!element && reads(element) && ![...element.children].some(reads)
}
