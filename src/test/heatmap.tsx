import type { ComponentProps } from 'react'
import type ActivityHeatmapMap from '@/components/activity-heatmap-map'

// Stands in for the map, which draws with WebGL: a button for each country a click could pick, pressed while the
// country has its outline.
export const Heatmap = ({ countries, onCountrySelect, selected }: ComponentProps<typeof ActivityHeatmapMap>) =>
  countries.map(({ iso }) =>
    onCountrySelect ? (
      <button
        key={iso}
        type="button"
        aria-pressed={selected?.includes(iso) ?? false}
        onClick={() => onCountrySelect(iso, { x: 10, y: 20 })}
      >
        {iso}
      </button>
    ) : (
      <span key={iso}>{iso}</span>
    ),
  )
