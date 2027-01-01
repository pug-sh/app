/** Matches the element that reads as this whole sentence, when a name in it has an element of its own. */
export const sentence = (text: string | RegExp) => {
  const reads = ({ textContent }: Element) => (typeof text === 'string' ? textContent === text : text.test(textContent))
  return (_: string, element: Element | null) => !!element && reads(element) && ![...element.children].some(reads)
}

/** Matches an accessible name that reads as this. happy-dom puts a space on either side of each span in one. */
export const named = (text: string) => (name: string) => name.replace(/ (?=[,?”])|(?<=“) /g, '') === text
