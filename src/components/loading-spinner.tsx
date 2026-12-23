import { Loader2 } from 'lucide-react'

// Shown once a wait has lasted half a second, so a short one never flashes it.
const LoadingSpinner = () => (
  <div className="flex animate-in items-center justify-center py-24 delay-500 fade-in fill-mode-backwards">
    <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
  </div>
)

export default LoadingSpinner
