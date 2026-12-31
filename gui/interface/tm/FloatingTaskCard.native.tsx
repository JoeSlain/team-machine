import { memo, useCallback } from 'react'
import { style } from 'one'
import { useTask } from '~/features/tasks/useTasks'
import { column, fill, textSize } from '~/interface/layout'
import { FloatingPipCard } from './FloatingPipCard.native'
import type { FloatingPipStackProps } from './floatingPipStack'
import { TaskDetailView } from './mobile/next/BoardTasks.native'

const taskState = style(column, fill, { alignItems: 'center', justifyContent: 'center' })
const taskStateLabel = style(textSize[3], { color: 'var(--color10)' })

// a chat opened from the task takes the space beside it, so the task has nowhere to go
const stay = () => {}

export const FloatingTaskCard = memo(function FloatingTaskCard({
  taskId,
  cardId,
  onOpenTask,
  ...stack
}: {
  taskId: string
  cardId: string
  onOpenTask: (taskId: string, parentCardId: string) => void
} & FloatingPipStackProps) {
  const { task, result } = useTask(taskId)
  const pane = stack.beside === 'pane'
  const openRelated = useCallback((id: string) => onOpenTask(id, cardId), [cardId, onOpenTask])
  return (
    <FloatingPipCard
      closeLabel="Close task"
      archiveLabel="Close task"
      instanceKey={cardId}
      compactTitle={task?.title ?? 'Task'}
      {...stack}
      copyText={taskId}
    >
      {({ minimize }) => task ? (
        // a list carried to another width keeps text iOS has dropped, so each place draws its own
        <TaskDetailView key={pane ? 'beside' : 'card'} task={task} onOpenTask={openRelated} onLeaveCard={pane ? stay : minimize} titled={pane} />
      ) : (
        <div {...taskState}>
          <span {...taskStateLabel}>{result?.type === 'complete' ? 'Task unavailable' : 'Loading task…'}</span>
        </div>
      )}
    </FloatingPipCard>
  )
})
