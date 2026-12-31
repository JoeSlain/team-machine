import { apiErrorDetail, TeamMachineHttpError } from './apiError'
import { encryptionRandomBytes } from './encryption/random'
import { sealSecret } from './secrets/sealSecret'
import { FIXTURE_ONLY } from './storeConfig'
import { useAccountCommand } from './useAccountCommand'

// saves an API key as an account, or says why it was refused. the key leaves
// this device sealed to the machine that stores it.
export function useAccountKey() {
  const { command } = useAccountCommand()
  return async ({ provider, account, key, replace }: { provider: string; account: string; key: string; replace?: boolean }) => {
    if (FIXTURE_ONLY) return 'This is the demo. Connect your computer to add an account.'
    const name = replace ? account : account.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-')
    try {
      const { public_key } = await command<{ public_key: string }>({ action: 'sealing_key' })
      const sealed = sealSecret(public_key, `${provider}/${name}`, key.trim(), encryptionRandomBytes)
      await command({ action: 'save_key', provider, account: name, replace, sealed })
    } catch (error) {
      return (error instanceof TeamMachineHttpError && error.status < 500 && apiErrorDetail(error.body)) || 'Could not save the key. Try again.'
    }
  }
}
