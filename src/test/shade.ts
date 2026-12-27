import { getDefaultStore } from 'jotai'
import { heatShadesAtom } from '@/data/theme.atoms'

/** How strong the shade of a cell is, from 0 for the palest to 100 for the darkest. Undefined where it has none. */
export const shadeOfCell = ({ style }: HTMLElement) => {
  const shades = getDefaultStore().get(heatShadesAtom)
  const at = shades.findIndex(({ backgroundColor }) => backgroundColor === style.backgroundColor)
  return at < 0 ? undefined : at
}
