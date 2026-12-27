import { useState } from 'react'
import { useAccountKey } from '~/features/tm/useAccountKey'
import { useAccountSignIn, type AccountSignInState } from '~/features/tm/useAccountSignIn'
import { providerTitle } from './dashboardModel'
import type { FlowStep } from './flowStep'

// what each step of a sign-in says; choosing a provider is the only step without one
function signInStep({ phase, provider = '', email, refreshed, message }: AccountSignInState, run: { reopen(): void; again(): void; close(): void }): FlowStep | undefined {
  const name = providerTitle(provider)
  const retry = { label: 'Try again', run: run.again }
  switch (phase) {
    case 'idle': return undefined
    case 'starting': return { title: `Opening ${name}`, detail: 'Getting your sign-in page.', busy: true }
    case 'ready': return { title: `Sign in to ${name}`, detail: 'Finish in your browser. This updates when you’re done.', busy: true, action: { label: 'Open the page again', run: run.reopen } }
    case 'saving': return { title: 'Saving your account', detail: 'Sharing it with your Macs.', busy: true }
    case 'signedIn': return {
      title: refreshed ? 'Signed in again' : 'Account added',
      detail: [email, 'Ready to use on all your Macs.'].filter(Boolean).join('\n'),
      done: true,
      action: { label: 'Done', run: run.close },
    }
    case 'cancelled': return { title: 'Sign-in cancelled', detail: 'Nothing was changed.', action: retry }
    case 'expired': return { title: 'The sign-in page expired', detail: 'Try again to get a new one.', action: retry }
    case 'unavailable': return { title: 'No Mac is available', detail: message ?? 'Wake one of your Macs, then try again.', action: retry }
    case 'failed': return { title: `Couldn’t sign in to ${name}`, detail: message, action: retry }
  }
}

// the providers whose tools run on a key
export const KEY_PROVIDERS = ['claude', 'codex', 'agy'] as const
export const KEY_HINT = 'A key bills per use, so agents skip the account until you enable it. You can always choose it yourself.'

export type KeyForm = { provider: string; account: string; key: string; replace?: boolean; error?: string }

export function useSignInFlow() {
  const signIn = useAccountSignIn()
  const saveKey = useAccountKey()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<KeyForm>()
  const [keyStep, setKeyStep] = useState<FlowStep>()
  const { state } = signIn
  const useKey = (next?: KeyForm) => {
    setForm(next)
    setKeyStep(undefined)
  }
  const close = () => {
    if (state.phase === 'starting' || state.phase === 'ready') signIn.cancel()
    useKey()
    setOpen(false)
  }
  const submitKey = async () => {
    if (!form) return
    setKeyStep({ title: 'Checking your key', detail: 'Then sharing it with your Macs.', busy: true })
    const error = await saveKey(form)
    if (error) return useKey({ ...form, error })
    setForm(undefined)
    setKeyStep({
      title: form.replace ? 'Key replaced' : 'Account added',
      detail: form.replace ? 'Ready to use on all your Macs.' : 'Choose it when you start a chat, or enable it so agents pick it too.',
      done: true,
      action: { label: 'Done', run: close },
    })
  }
  const step = keyStep ?? signInStep(state, {
    reopen: signIn.reopen,
    again: () => { if (state.provider) signIn.start(state.provider, state.account) },
    close,
  })
  return {
    open,
    step,
    provider: form?.provider ?? state.provider,
    choose: (provider: string) => signIn.start(provider),
    form,
    editKey: (change: Partial<KeyForm> = {}) => setForm({ provider: 'claude', account: '', key: '', ...form, error: undefined, ...change }),
    submitKey: form?.account.trim() && form.key.trim() ? submitKey : undefined,
    // with an account, signs that one in again
    begin(provider?: string, account?: string, usesKey?: boolean) {
      signIn.reset()
      useKey(provider && account && usesKey ? { provider, account, key: '', replace: true } : undefined)
      setOpen(true)
      if (provider && !usesKey) signIn.start(provider, account)
    },
    close,
  }
}

export type SignInFlow = ReturnType<typeof useSignInFlow>
