// Whether some of the text in an element is selected. What opens on a click anywhere in it asks this first, or nobody
// could copy from it.
export const isSelectedIn = (element: Element) => {
  const selection = window.getSelection()
  return selection?.isCollapsed === false && selection.getRangeAt(0).intersectsNode(element)
}
