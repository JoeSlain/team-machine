import { style } from 'one'
import * as UI from 'one/ui'
import { ADDABLE_PROVIDERS, providerTitle } from '~/features/dashboard/dashboardModel'
import { KEY_HINT, KEY_PROVIDERS, type SignInFlow } from '~/features/dashboard/accountSignIn'
import { ChevronRight, KeyRound } from '~/interface/icons/lucide'
import { column, fill, row, textSize } from '~/interface/layout'
import { FlowSheet } from './FlowSheet'
import { HarnessLogo } from './modelLogos'
import { Segmented } from './shellParts'

const providerList = style(column, { gap: 2, marginInline: -10 })
const providerRow = style(row, {
  alignItems: 'center',
  gap: 10,
  height: 44,
  paddingInline: 10,
  borderRadius: 9,
  backgroundColor: {
    default: 'transparent',
    hover: 'light-dark(rgba(0, 0, 0, 0.045), rgba(255, 255, 255, 0.06))',
    active: 'light-dark(rgba(0, 0, 0, 0.08), rgba(255, 255, 255, 0.1))',
  },
})
const providerName = style(textSize[3], fill, { color: 'var(--color12)', textAlign: 'left' })

const keyForm = style(column, { gap: 12 })
const keyField = style(textSize[3], {
  height: 34,
  paddingInline: 10,
  borderWidth: 0,
  borderRadius: 8,
  color: 'var(--color12)',
  backgroundColor: 'light-dark(rgba(0, 0, 0, 0.045), rgba(255, 255, 255, 0.06))',
})
const keyHint = style(textSize[3], { color: 'var(--color10)' })
const keyError = style(textSize[3], { color: 'var(--red10)' })
const PLAIN = { autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } as const

export function AccountSignIn({ flow }: { flow: SignInFlow }) {
  const { form, submitKey } = flow
  if (form) {
    return (
      <FlowSheet open={flow.open} step={flow.step} provider={flow.provider} onClose={flow.close}
        title={form.replace ? `New key for ${form.account}` : 'Add an API key'} confirm={{ label: form.replace ? 'Replace' : 'Add', run: submitKey }}>
        <div {...keyForm} onKeyDown={(event) => { if (event.key === 'Enter') void submitKey?.() }}>
          {form.replace ? null : (
            <>
              <Segmented options={KEY_PROVIDERS.map((id) => ({ value: id, label: providerTitle(id) }))} value={form.provider}
                onChange={(provider) => flow.editKey({ provider })} accessibilityLabel="Provider" stretch />
              <input {...keyField} {...PLAIN} aria-label="Name" placeholder="Name, like employer" value={form.account}
                onChange={(event) => flow.editKey({ account: event.currentTarget.value })} />
            </>
          )}
          <input {...keyField} {...PLAIN} type="password" aria-label="API key" placeholder="API key" value={form.key}
            onChange={(event) => flow.editKey({ key: event.currentTarget.value })} />
          {form.error ? <span {...keyError} role="alert">{form.error}</span> : form.replace ? null : <span {...keyHint}>{KEY_HINT}</span>}
        </div>
      </FlowSheet>
    )
  }
  return (
    <FlowSheet open={flow.open} step={flow.step} provider={flow.provider} onClose={flow.close} title="Add account">
      <div {...providerList}>
        {ADDABLE_PROVIDERS.map((id) => (
          <UI.Button key={id} {...providerRow} data-testid={`sign-in-${id}`} onClick={() => flow.choose(id)}>
            <HarnessLogo harness={id} size={20} color="var(--color12)" />
            <span {...providerName}>{providerTitle(id)}</span>
            <ChevronRight size={14} color="color9" />
          </UI.Button>
        ))}
        <UI.Button {...providerRow} data-testid="use-api-key" onClick={() => flow.editKey()}>
          <KeyRound size={20} color="color12" />
          <span {...providerName}>Use an API key</span>
          <ChevronRight size={14} color="color9" />
        </UI.Button>
      </div>
    </FlowSheet>
  )
}
