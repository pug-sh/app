import { type ComponentProps, useMemo } from 'react'
import { ActivityMapView } from '@/components/activity-map-view'
import { formatCountryName } from '@/lib/location'
import { COUNTRY_PROPERTY } from '@/lib/property-values'
import { usePartMenu } from './charts/part-menu'
import { countryPart } from './map'

// A map whose countries open a menu with where they lead, by a pointer alone. Beside it in a wide tile, MapKey does the
// same for the keyboard.
export const CountryMap = (props: Omit<ComponentProps<typeof ActivityMapView>, 'onCountrySelect' | 'selected'>) => {
  const { leads, open, shown, menu } = usePartMenu('country')
  const iso = shown?.values?.[COUNTRY_PROPERTY]
  // A new list has the map paint every country again.
  const selected = useMemo(() => (iso ? [iso] : undefined), [iso])
  // Their codes are all as long, so one leads somewhere if any does.
  const [first] = props.countries
  const openCountry = (iso: string, at: { x: number; y: number }) =>
    open(countryPart(iso), formatCountryName(iso), DOMRect.fromRect(at))
  return (
    <>
      <ActivityMapView
        {...props}
        onCountrySelect={first && leads(countryPart(first.iso)) ? openCountry : undefined}
        selected={selected}
      />
      {menu}
    </>
  )
}
