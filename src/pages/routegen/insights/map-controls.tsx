import { t } from '@lingui/core/macro'
import { Ruler } from 'lucide-react'
import { useMemo } from 'react'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { OptionChip } from '@/components/option-chip'
import { aggregations, PROPERTY_AGGREGATIONS } from './constants'
import type { MapState } from './map'
import { filterNumericSchema } from './numeric-schema'
import { InsightPropertyChip } from './property-chip'

// The chip row configuring a map insight: just the measure, plus its property for numeric measures.
// There is no dimension chip, since a map is always by country, which is what separates it from a top-k over $country.
// There is no limit chip either, since every country is returned.
export const MapControls = ({
  map,
  onChange,
  schema,
  schemaError,
}: {
  map: MapState
  onChange: (next: MapState) => void
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
}) => {
  const numericSchema = useMemo(() => filterNumericSchema(schema), [schema])

  return (
    <>
      <OptionChip
        label={t`measure`}
        icon={Ruler}
        options={aggregations()}
        value={map.metric}
        onChange={metric => onChange({ ...map, metric })}
      />
      {PROPERTY_AGGREGATIONS.has(map.metric) && (
        <InsightPropertyChip
          label={t`property`}
          value={map.metricProperty}
          placeholder={t`Select numeric property`}
          schema={numericSchema}
          schemaError={schemaError}
          onSelect={metricProperty => onChange({ ...map, metricProperty })}
        />
      )}
    </>
  )
}
