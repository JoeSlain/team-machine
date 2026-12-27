import { useState } from 'react'
import { IS_ANDROID } from '~/features/tm/platform'

// for a menu that builds its items only while open. android shows the items a menu holds
// at the moment it opens, so there the touch that leads to it builds them.
export function useMenuOpen() {
  const [open, setOpen] = useState(false)
  return {
    open,
    root: { onOpenChange: setOpen },
    trigger: IS_ANDROID ? { onPointerDown: () => setOpen(true) } : undefined,
  }
}
