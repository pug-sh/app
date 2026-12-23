// A dash reads as a window with nothing in it, so a figure still on its way takes this instead. Sized by its text.
const PendingFigure = () => (
  <>
    <span aria-hidden className="inline-block h-[0.75em] w-[2.5em] animate-pulse rounded-md bg-muted-foreground/15" />
    <span className="sr-only">Loading</span>
  </>
)

export default PendingFigure
