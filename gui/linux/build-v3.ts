import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    contrast: { type: 'string', default: process.env.ONE_V3_ROOT ?? join(homedir(), 'contrast') },
    out: { type: 'string' },
    'bundle-only': { type: 'boolean', default: false },
    fixture: { type: 'boolean', default: false },
  },
})

if (!values.out) {
  throw new Error('usage: bun linux/build-v3.ts --out <dir> [--contrast <path>] [--bundle-only] [--fixture]')
}

const contrast = resolve(values.contrast)
const out = resolve(values.out)
const configPath = join(import.meta.dirname, 'v3.config.ts')
const linuxCore = join(contrast, 'packages/peach-engine/core-abi/linux')

if (!existsSync(linuxCore)) {
  throw new Error(`Contrast Linux host not found at ${linuxCore}`)
}
await (await import(pathToFileURL(join(contrast, 'scripts/ops/one-v3-release/host-bun.ts')).href)).enterOneBun()

const buildEnv = {
  ...process.env,
  ONE_PLATFORM: 'linux',
  ONE_V3_ROOT: contrast,
  ...(values.fixture ? { VITE_TM_FIXTURE_ONLY: '1', ONE_PUBLIC_TM_DEMO: '1' } : {}),
}

const proc = Bun.spawnSync([
  process.execPath,
  join(linuxCore, 'build.ts'),
  '--config', configPath,
  '--routes', 'app',
  '--out', out,
  ...(values['bundle-only'] ? ['--bundle-only'] : []),
], { cwd: contrast, env: buildEnv, stdio: ['inherit', 'inherit', 'inherit'] })
process.exit(proc.exitCode ?? 1)
