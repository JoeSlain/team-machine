import { defineScript } from 'team-machine'

export default defineScript({
  description: 'Run one schedule now on the machine that owns it',
  arguments: {
    type: 'object',
    additionalProperties: false,
    required: ['row'],
    properties: { row: { type: 'string' } },
  },
  hostCalls: ['shell'],
  async run(ctx, { args: { row }, sh }) {
    // <machine>/<schedule id>, as the Automations page names it. both go into a shell command
    const target = typeof row === 'string' && /^([A-Za-z0-9][A-Za-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._:/-]*)$/.exec(row)
    if (!target) throw Error('unknown schedule')
    const [, machine, id] = target
    const run = `tm schedules run ${id}`
    return sh(machine === ctx.machine.label ? run : `tm run --machine ${machine} --wait -- ${run}`)
  },
})
