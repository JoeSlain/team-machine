import { useAccountCommand } from '~/features/tm/useAccountCommand'
import { randomID } from '~/features/tm/encryption/random'
import { Alert } from '~/interface/platform/alert'
import { accountKey, accountLabel, providerTitle, resetClock, type Account } from './dashboardModel'

// why an account isn't being picked, in a sentence; nothing when it is fine
export function accountReason(account: Account, paused: boolean, now: number): string | undefined {
  if (paused) return `Agents skip it${account.api_key ? ', because its key bills per use' : ''}. You can still choose it yourself.`
  const reset = account.reset_at_ms ?? account.primary_reset_at_ms
  const until = reset && reset > now ? ` until ${resetClock(reset, now)}` : ' for now'
  switch (account.status) {
    case 'rate_limited': return `Rate limited${until}.`
    case 'quota_exceeded': return `Out of usage${until}.`
    case 'low': return 'Running low. Agents pick a fuller account first.'
    case 'credits': return 'Past its included usage and spending credits.'
    case 'unknown': return account.last_error ? `Couldn’t check it: ${account.last_error}` : 'Not checked yet.'
    default: return account.api_key ? 'Agents can pick it on their own, and its key bills each use.' : undefined
  }
}

export const signInPrompt = (account: Account) => account.api_key
  ? { title: 'Key refused', detail: 'Enter a new key to use it on all your Macs.', action: 'Replace key' }
  : { title: 'Signed out', detail: 'Sign in again to use it on all your Macs.', action: 'Sign in' }

// how the account signs in: the email, or that it runs on a key
export const accountIdentity = (account: Account) => account.api_key ? 'API key, bills per use' : account.identity?.email

// one id per account until its reset answers, so trying again never spends a second one
const resetAttempts = new Map<string, string>()

const RESET_OUTCOMES = {
  reset: undefined,
  nothing_to_reset: ['Nothing to reset', 'This account isn’t at a limit, so your reset wasn’t used.'],
  none_left: ['No resets left', 'This account has already used its resets.'],
} as const

export function resetsLine(account: Account, now: number): string | undefined {
  const count = account.available_usage_resets
  if (!count) return undefined
  const expires = account.usage_reset_expires_at_ms
  if (!expires || expires <= now) return `${count}`
  return `${count}, ${count === 1 ? '' : 'next '}expires ${resetClock(expires, now)}`
}

export function useAccountChanges() {
  const { command } = useAccountCommand()
  async function redeem(account: Account) {
    const key = accountKey(account.provider, account.account)
    const attempt = resetAttempts.get(key) ?? randomID()
    resetAttempts.set(key, attempt)
    try {
      const { outcome } = await command<{ outcome: keyof typeof RESET_OUTCOMES }>({
        action: 'use_reset', provider: account.provider, account: account.account, attempt,
      })
      resetAttempts.delete(key)
      const refused = RESET_OUTCOMES[outcome]
      if (refused) Alert.alert(refused[0], refused[1])
    } catch {
      Alert.alert('Couldn’t confirm the reset', 'Check your connection and try again. Trying again won’t use a second one.')
    }
  }
  async function update(action: 'make_default' | 'remove', account: Account, done?: () => void) {
    try {
      await command({ action, provider: account.provider, account: account.account })
      done?.()
    } catch {
      Alert.alert('Couldn’t update this account', 'Check your connection and try again.')
    }
  }
  return {
    isDefault: (account: Account) => account.active,
    makeDefault: (account: Account) => update('make_default', account),
    spendReset(account: Account, now: number) {
      Alert.alert(`Use a reset on ${accountLabel(account)}?`, `This refills its limits now and can’t be undone. Unused resets: ${resetsLine(account, now)}.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Use Reset', onPress: () => { void redeem(account) } },
      ])
    },
    remove(account: Account, done: () => void) {
      Alert.alert(`Remove ${accountLabel(account)}?`, 'Agents on all your Macs stop using it. Chats already open on it keep running.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => { void update('remove', account, done) } },
      ])
    },
  }
}

export const ACCOUNTS_HINT = 'Open an account to enable or disable it, make it the default or remove it.'
export const ENABLED_HINT = 'Agents can pick it on their own.'
export const AGENT_ACCESS = 'Turn off an agent to keep it from picking this account. You can still choose it yourself.'

export const defaultTitle = (account: Account) => `Default ${providerTitle(account.provider)} account`
