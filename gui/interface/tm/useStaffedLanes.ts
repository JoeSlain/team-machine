import { useLaunchTasks } from '~/features/tasks/useTasks'
import type { SessionRow } from '~/features/tm/zeroSchema'
import { useHeldValue } from './mobile/useStableMenuActions'
import { allLaneSlots, type LaneSlots } from '~/features/tasks/taskSlots'
import { isFinishedTask } from '~/features/tasks/taskView'
import { useLiveSessionTopology, useTaskSlotPreviews } from './useTaskSlotPreviews'

const NO_LANES: readonly LaneSlots[] = []

export function useStaffedLanes(sessions: readonly SessionRow[], enabled: boolean) {
  const topology = useLiveSessionTopology(sessions)
  const { rows: tasks } = useLaunchTasks(true)
  const previews = useTaskSlotPreviews(topology, true)
  return useHeldValue<readonly LaneSlots[]>(
    (previous) => {
      if (!enabled) return previous ?? NO_LANES
      return [...allLaneSlots(tasks, topology, previews).values()]
        .filter(({ lane }) => !isFinishedTask(lane.status))
        .sort((a, b) => a.lane.title.localeCompare(b.lane.title) || a.lane.id.localeCompare(b.lane.id))
    },
    [enabled, previews, tasks, topology],
  )
}
