import { useMemo } from "react";
import type { MachineRow, ProjectRow, SessionRow, TaskAssignmentRow, WorktreeRow } from "~/features/tm/zeroSchema";
import { partitionOverviewCards } from "./overviewGridNativeModel";
import { buildOverview, type OverviewAgentPresentations, type OverviewCard as OverviewCardModel } from "./overviewModel";

const EMPTY_OVERVIEW_CARDS: OverviewCardModel[] = [];
const PARKED = { isParked: true };

export function useControlRoomOverviewCards({
  active,
  sessionRows,
  parkedRows,
  projectRows,
  worktreeRows,
  machineRows,
  tasks,
  viewedAtBySession,
  agents,
}: {
  active: boolean;
  sessionRows: readonly SessionRow[];
  // closed agents that stay in place on the board
  parkedRows: readonly SessionRow[];
  projectRows: readonly ProjectRow[];
  worktreeRows: readonly WorktreeRow[];
  machineRows: readonly MachineRow[];
  tasks: readonly TaskAssignmentRow[];
  // device-local per-session view cursors (useSessionViewCursors). an absent
  // cursor means first sight, so `{}` keeps every card unbolded — the same
  // store mobile passes, resolved per platform (Keychain / localStorage).
  viewedAtBySession?: Readonly<Record<string, number>>;
  agents: OverviewAgentPresentations;
}) {
  const built = useMemo(
    () =>
      active
      ? buildOverview(
          sessionRows,
          projectRows,
          worktreeRows,
          machineRows,
          "created",
          tasks,
          viewedAtBySession ?? {},
          "all",
          agents,
        )
      : EMPTY_OVERVIEW_CARDS,
    [
      active,
      agents,
      machineRows,
      projectRows,
      sessionRows,
      tasks,
      viewedAtBySession,
      worktreeRows,
    ],
  );
  const parked = useMemo(
    () =>
      active && parkedRows.length
        ? buildOverview(parkedRows, projectRows, worktreeRows, machineRows, "created", tasks, viewedAtBySession ?? {}, "all", agents, PARKED)
        : EMPTY_OVERVIEW_CARDS,
    [active, agents, machineRows, parkedRows, projectRows, tasks, viewedAtBySession, worktreeRows],
  );
  return useMemo(() => {
    const { active: cards, recentlyClosed } = partitionOverviewCards(built);
    if (!parked.length) return { cards, recentlyClosedCards: recentlyClosed };
    const ids = new Set(parked.map((card) => card.sessionId));
    return { cards: [...cards, ...parked], recentlyClosedCards: recentlyClosed.filter((card) => !ids.has(card.sessionId)) };
  }, [built, parked]);
}
