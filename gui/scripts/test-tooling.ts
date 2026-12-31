import { Glob } from 'bun'
import { availableParallelism } from 'node:os'

// every test under gui, several at a time: name files to run only those. one's own runner takes
// `.one.test.ts`, and test-phone-chat.ts runs phoneChatRows against the phone's build
const named = process.argv.slice(2)
const found = [...new Glob('{app,features,interface,scripts,server,tests,theme,ui,config}/**/*.test.{ts,tsx,sh}').scanSync('.')]
  .filter((file) => !file.includes('/node_modules/') && !/\.one\.test\.ts$|\/phoneChatRows\.test\.ts$/.test(file))
const files = named.length ? named : found.sort()

const command = async (file: string) => {
  if (file.endsWith('.sh')) return ['bash', file]
  // a test written with bun's own functions needs its runner; the rest are plain scripts
  return /from 'bun:test'|^(test|describe)\(/m.test(await Bun.file(file).text()) ? ['bun', 'test', `./${file}`] : ['bun', file]
}

const started = performance.now()
const failed: string[] = []
const next = files.values()
await Promise.all(
  Array.from({ length: Math.min(6, availableParallelism()) }, async () => {
    for (const file of next) {
      const test = Bun.spawn(await command(file), { stdout: 'pipe', stderr: 'pipe', timeout: 60_000 })
      const [out, err, code] = await Promise.all([new Response(test.stdout).text(), new Response(test.stderr).text(), test.exited])
      if (code === 0) continue
      failed.push(file)
      console.error(`\n${file} failed (${test.signalCode ?? code})\n${out}${err}`)
    }
  }),
)
console.log(`${files.length - failed.length} of ${files.length} test files passed in ${((performance.now() - started) / 1000).toFixed(1)}s`)
if (failed.length) {
  console.error(`failed: ${failed.join(' ')}`)
  process.exit(1)
}
