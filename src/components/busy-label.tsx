import { Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'

// A pressed button's label. The spinner covers it rather than sitting beside it, so the button keeps its width.
const BusyLabel = ({ busy, children }: { busy: boolean; children: ReactNode }) => (
  <span className="relative inline-flex items-center justify-center">
    <span className={busy ? 'opacity-0' : undefined}>{children}</span>
    {busy && <Loader2 className="absolute size-3.5 animate-spin" />}
  </span>
)

export default BusyLabel
