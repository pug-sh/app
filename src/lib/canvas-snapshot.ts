type Snapshot = (scale: number) => Promise<string>

const snapshots = new WeakMap<HTMLCanvasElement, Snapshot>()

// A canvas drawn at the screen's density reads blurry in an export drawn at a higher one, so its owner can redraw it.
export const registerCanvasSnapshot = (canvas: HTMLCanvasElement, snapshot: Snapshot) => {
  snapshots.set(canvas, snapshot)
  return () => {
    snapshots.delete(canvas)
  }
}

export const snapshotCanvas = (canvas: HTMLCanvasElement, scale: number) =>
  snapshots.get(canvas)?.(scale) ?? Promise.resolve(canvas.toDataURL())
