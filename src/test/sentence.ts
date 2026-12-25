/** Matches the element that reads as this whole sentence, when a name in it has an element of its own. */
export const sentence = (text: string) => (_: string, element: Element | null) =>
  element?.textContent === text && [...element.children].every(child => child.textContent !== text)
