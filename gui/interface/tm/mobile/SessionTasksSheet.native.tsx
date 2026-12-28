import { useIsFocused } from 'one'
import { iOS } from 'one/ios'
import { memo, useState, type ReactElement } from 'react'
import { BoardTasks } from './next/BoardTasks.native'
import { SheetSides } from '~/interface/platform/SheetSides'

const Swift = iOS

// chat surfaces without the board present the same Tasks view in a native sheet.
export const SessionTasksSheet = memo(function SessionTasksSheet({
  sessionId,
  renderTrigger,
}: {
  sessionId?: string
  renderTrigger: (open: () => void) => ReactElement
}) {
  const isFocused = useIsFocused()
  const [open, onOpenChange] = useState(false)
  const trigger = renderTrigger(() => onOpenChange(true))
  return (
    <>
      {trigger}
      <Swift.Sheet
        isPresented={open && isFocused}
        onIsPresentedChange={onOpenChange}
        presentationDetents={['medium', 'large']}
        presentationDragIndicator="visible"
      >
        <SheetSides />
        {open ? <BoardTasks sessionId={sessionId} /> : null}
      </Swift.Sheet>
    </>
  )
})
