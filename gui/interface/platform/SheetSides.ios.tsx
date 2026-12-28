import { SheetSides as Sides } from '../../native/SheetSidesHost/SheetSides.swift'

// goes in every sheet, and in every page pushed inside one: below the closed Duo's clock they
// run to both edges, and pulled up they clear it.
export const SheetSides = () => <Sides style={ANCHOR} />

const ANCHOR = { position: 'absolute', top: 0, left: 0, width: 1, height: 1, pointerEvents: 'none' } as const
