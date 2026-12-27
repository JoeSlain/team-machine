import { markSingularQuery, zql } from '../queryBuilder'

// Catalog rows are ~119KB each and are rewritten on every config change, so
// nothing subscribes to the whole set: it would re-sync megabytes each time.
// The server always projects one machine-level (project_id null) row per
// machine ahead of its project rows, so the global row is the stable source
// for machine-wide config such as pinned agents.
export const machineConfigCatalogByMachineProject = (props: {
  machine_id: string
  project_id?: string
}) => {
  const byMachine = zql.machine_config_catalog.where('machine_id', props.machine_id)
  return (
    props.project_id === undefined
      ? byMachine.where('project_id', 'IS', null)
      : byMachine.where('project_id', props.project_id)
  ).one()
}
markSingularQuery(machineConfigCatalogByMachineProject)

// Machine-level rows only: the source of pinned agents and of every widget.
export const machineConfigCatalogGlobals = () =>
  zql.machine_config_catalog
    .where('project_id', 'IS', null)
    .orderBy('machine_id', 'asc')
    .limit(100)
