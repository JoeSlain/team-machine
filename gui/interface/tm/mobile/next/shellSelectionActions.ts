export type ShellSelectionActions = {
  close: (ids: readonly string[]) => Promise<boolean>
  reparent: (ids: readonly string[]) => void
  moveToMachine: (ids: readonly string[], target: string) => Promise<boolean>
  voice: (ids: readonly string[]) => void
  machineTargets: (ids: readonly string[]) => { id: string; title: string }[]
}
