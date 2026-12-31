import { useFoldable } from '~/interface/tm/mobile/coverDisplay'
import { SheetSides as Sides } from '../../native/SheetSidesHost/SheetSides.swift'

// goes in every sheet, and in every page pushed inside one: below the closed Duo's clock they
// run to both edges, and pulled up they clear it.
// only a Duo has the clock column, and before iOS 27.1 the view would watch every frame for one.
export const SheetSides = () => (useFoldable() ? <Sides style={ANCHOR} /> : null)

const ANCHOR = { position: 'absolute', top: 0, left: 0, width: 1, height: 1, pointerEvents: 'none' } as const
