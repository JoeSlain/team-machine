import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type { HarnessConversationFile, HarnessCredentialBlob, HarnessCredentialsResult, HarnessUsageResult } from 'team-machine'

export { writeAtomicPrivate } from './claude-home'

export const MAX_CREDENTIAL_BYTES = 1024 * 1024
const CONFIG_LOCK_STALE_MS = 10_000

/** Listing models is free, so it tells whether an API key works without spending on it. */
export async function checkApiKey(url: string, headers: Record<string, string>): Promise<HarnessUsageResult> {
  const source = 'api_key'
  try {
    const { status } = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(10_000) })
    if (status === 400 || status === 401) return { status: 'signed_out', lastError: 'The provider refused this key.', source }
    // a key limited to some endpoints may not list models, but the provider knows it
    if (status === 200 || status === 403) return { status: 'active', source }
    return { status: 'unknown', lastError: `The provider answered ${status}.`, source }
  } catch {
    return { status: 'unknown', lastError: `Could not reach ${new URL(url).host}.`, source }
  }
}

/** The files an API key becomes once its provider accepts it. */
export async function filesFromKey(
  contentBase64: string | undefined,
  check: (key: string) => Promise<HarnessUsageResult>,
  files: (key: string) => [string, string][],
): Promise<HarnessCredentialsResult> {
  const key = Buffer.from(contentBase64 ?? '', 'base64').toString('utf8').trim()
  if (!/^[\x21-\x7e]{16,512}$/.test(key)) return { error: 'That does not look like an API key.' }
  const { status, lastError } = await check(key)
  if (status !== 'active') return { error: lastError }
  const [primary, ...companions] = files(key).map(([path, text]) => ({ path, contentBase64: Buffer.from(text).toString('base64') }))
  return { primary, companions }
}

export function trustKey(cwd: string): string {
  try {
    return realpathSync(cwd)
  } catch {
    return cwd
  }
}

/** `replaceFile`: a plain file at the lock's path is a leftover, not a lock someone holds. */
export async function withConfigLock<T>(path: string, fn: () => T, replaceFile = false): Promise<T> {
  let target = path
  try {
    target = realpathSync(path)
  } catch {
    // file may not exist yet
  }
  const lockDir = `${target}.lock`
  let delay = 20
  let acquired = false
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      mkdirSync(lockDir)
      acquired = true
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new Error(`lock ${lockDir}: ${error instanceof Error ? error.message : String(error)}`)
      }
      try {
        const meta = lstatSync(lockDir)
        if (replaceFile && !meta.isDirectory()) {
          try {
            unlinkSync(lockDir)
          } catch {
            // raced another process
          }
          continue
        }
        const ageMs = Date.now() - meta.mtimeMs
        if (ageMs > CONFIG_LOCK_STALE_MS) {
          try {
            rmdirSync(lockDir)
          } catch {
            // raced another process
          }
          continue
        }
      } catch {
        continue
      }
      await new Promise((done) => setTimeout(done, delay))
      delay = Math.min(delay * 2, 500)
    }
  }
  if (!acquired) {
    throw new Error(`config lock ${lockDir} is held by another process`)
  }
  try {
    return fn()
  } finally {
    try {
      rmdirSync(lockDir)
    } catch {
      // best effort
    }
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeHome(home?: string): string | null {
  const trimmed = home?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : null
}

/**
 * Read a regular, non-symlink credential file confined within `home`.
 * Returns null when the file does not exist; throws on symlinks or oversize files.
 */
export function readRegularCredential(home: string, relPath: string): Buffer | null {
  const full = join(home, relPath)
  const rel = relative(resolve(home), resolve(full))
  if (rel.startsWith('..') || rel === '') {
    throw new Error(`credential path ${relPath} escapes account home`)
  }
  // Check every intermediate directory inside home for symlinks.
  const parts = relPath.split('/').filter(Boolean)
  let current = home
  for (let i = 0; i < parts.length - 1; i++) {
    current = join(current, parts[i]!)
    const meta = lstatSync(current, { throwIfNoEntry: false })
    if (!meta) return null
    if (meta.isSymbolicLink() || !meta.isDirectory()) {
      throw new Error(`${current} must be a real directory, not a symlink`)
    }
  }
  const meta = lstatSync(full, { throwIfNoEntry: false })
  if (!meta) return null
  if (meta.isSymbolicLink() || !meta.isFile()) {
    throw new Error(`${full} must be a regular file, not a symlink`)
  }
  if (meta.size === 0 || meta.size > MAX_CREDENTIAL_BYTES) {
    throw new Error(`${full} size must be between 1 byte and ${MAX_CREDENTIAL_BYTES} bytes`)
  }
  return readFileSync(full)
}

export function toBlob(path: string, bytes: Buffer): HarnessCredentialBlob {
  return { path, contentBase64: bytes.toString('base64') }
}

export function validateJsonObject(contentBase64?: string): HarnessCredentialsResult {
  const bytes = Buffer.from(contentBase64 ?? '', 'base64')
  if (bytes.length === 0 || bytes.length > MAX_CREDENTIAL_BYTES) {
    return { valid: false, error: `credential size must be between 1 and ${MAX_CREDENTIAL_BYTES} bytes` }
  }
  try {
    const parsed = JSON.parse(bytes.toString('utf8'))
    if (!isObject(parsed)) {
      return { valid: false, error: 'credential file must be a JSON object' }
    }
    return { valid: true }
  } catch {
    // never echo raw parser messages, which can quote secret bytes.
    return { valid: false, error: 'parse credential JSON: invalid JSON' }
  }
}

export function checkFileRestoreConflict(
  home: string | null,
  primaryFile: string,
  contentBase64?: string,
  force?: boolean,
): HarnessCredentialsResult {
  if (!home || force) return { hasKeychainItem: false }
  const target = join(home, primaryFile)
  const meta = lstatSync(target, { throwIfNoEntry: false })
  if (!meta) return { hasKeychainItem: false }
  if (!meta.isFile() || meta.isSymbolicLink()) {
    return {
      conflict: `${target} exists and is not a regular file; remove it or rerun with --force`,
      hasKeychainItem: false,
    }
  }
  const incoming = Buffer.from(contentBase64 ?? '', 'base64')
  const existing = statSync(target).size <= MAX_CREDENTIAL_BYTES ? readFileSync(target) : null
  if (!existing || !existing.equals(incoming)) {
    return {
      conflict: `${target} already contains a different credential; rerun with --force to replace it`,
      hasKeychainItem: false,
    }
  }
  return { hasKeychainItem: false }
}

export function validateConversationId(rawId: string): string {
  const id = rawId.trim()
  if (!id || id === '.' || id === '..' || id.includes('/') || id.includes('\\')) {
    throw new Error('session has no valid native conversation id')
  }
  return id
}

export function walkFiles(target: string): string[] {
  const meta = lstatSync(target, { throwIfNoEntry: false })
  if (!meta) return []
  if (meta.isFile()) return [target]
  if (!meta.isDirectory()) return []
  const entries = readdirSync(target).sort()
  const out: string[] = []
  for (const entry of entries) {
    out.push(...walkFiles(join(target, entry)))
  }
  return out
}

export function collectConversationFiles(options: {
  provider: string
  sessionId: string
  home: string
  source: boolean
  required: string[]
  optional?: string[]
  rekey?: (rel: string) => string
}): HarnessConversationFile[] {
  const files: string[] = []
  for (const req of options.required) {
    const entries = walkFiles(req)
    if (options.source && entries.length === 0) {
      throw new Error(`${options.provider} resume state for \`${options.sessionId}\` is missing at ${req}`)
    }
    files.push(...entries)
  }
  for (const opt of options.optional ?? []) {
    files.push(...walkFiles(opt))
  }
  const rekey = options.rekey ?? ((rel: string) => rel)
  return files.map((filePath) => {
    const rel = relative(options.home, filePath).replace(/\\/g, '/')
    return { path: filePath, relativePath: rekey(rel) }
  })
}
