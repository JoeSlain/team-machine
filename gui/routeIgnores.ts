// one desktop route discovery falls back to .native files, which here target phones.
const desktopShared = [
  '*.native.tsx',
  '(tabs)/inbox.tsx',
  '(tabs)/projects/**',
  '(tabs)/share.tsx',
  '(tabs)/sites.tsx',
  '(tabs)/tasks/**',
  'inbox/**',
]

const macos = [...desktopShared, 'settings/passwords.tsx']
const linux = [...desktopShared]

export function workspaceRouteIgnores(platform: string | undefined) {
  if (platform === 'macos') return macos
  if (platform === 'linux') return linux
}
