import { iOS } from 'one/ios'
import { ADDABLE_PROVIDERS, providerTitle } from '~/features/dashboard/dashboardModel'
import { KEY_HINT, KEY_PROVIDERS, type SignInFlow } from '~/features/dashboard/accountSignIn'
import { FlowSheet } from './FlowSheet'
import { FULL_ROW } from './mobile/next/RowButton.native'
import { HarnessLogo } from './modelLogos'

const Swift = iOS

const PLAIN_FIELD = { textInputAutocapitalization: 'never', autocorrectionDisabled: true } as const

export function AccountSignIn({ flow }: { flow: SignInFlow }) {
  const { form, submitKey } = flow
  if (form) {
    return (
      <FlowSheet open={flow.open} step={flow.step} provider={flow.provider} onClose={flow.close}
        title={form.replace ? `New Key for ${form.account}` : 'Add an API Key'} confirm={{ label: form.replace ? 'Replace' : 'Add', run: submitKey }}>
        <Swift.List listStyle="insetGrouped" style={{ flex: 1 }}>
          <Swift.Section footer={form.replace ? undefined : KEY_HINT}>
            {form.replace ? null : (
              <Swift.Picker label="Provider" selection={form.provider} onSelectionChange={(provider) => flow.editKey({ provider })}>
                {KEY_PROVIDERS.map((id) => <Swift.Text key={id} text={providerTitle(id)} swiftStyle={{ tag: id }} />)}
              </Swift.Picker>
            )}
            {form.replace ? null : (
              <Swift.TextField testID="key-name" text={form.account} onTextChange={(account) => flow.editKey({ account })}
                prompt="Name, like employer" swiftStyle={PLAIN_FIELD} />
            )}
            <Swift.SecureField testID="key-value" text={form.key} onTextChange={(key) => flow.editKey({ key })}
              onSubmit={() => void submitKey?.()} prompt="API key" />
            {form.error ? <Swift.Text text={form.error} swiftStyle={{ foregroundColor: 'red' }} /> : null}
          </Swift.Section>
        </Swift.List>
      </FlowSheet>
    )
  }
  return (
    <FlowSheet open={flow.open} step={flow.step} provider={flow.provider} onClose={flow.close} title="Add account">
      <Swift.List listStyle="insetGrouped" style={{ flex: 1 }}>
        <Swift.Section footer="You’ll sign in on the provider’s own page. The account then works on all your Macs.">
          {ADDABLE_PROVIDERS.map((id) => (
            <Swift.Button key={id} testID={`sign-in-${id}`} swiftStyle={{ buttonStyle: 'plain' }} onPress={() => flow.choose(id)}>
              <Swift.HStack spacing={12} swiftStyle={FULL_ROW}>
                <Swift.Slot width={24} height={24}>
                  <HarnessLogo harness={id} size={24} color="label" />
                </Swift.Slot>
                <Swift.Text text={providerTitle(id)} />
                <Swift.Spacer />
                <Swift.Image systemName="chevron.right" swiftStyle={{ font: 'footnote', foregroundColor: 'secondary' }} />
              </Swift.HStack>
            </Swift.Button>
          ))}
          <Swift.Button testID="use-api-key" swiftStyle={{ buttonStyle: 'plain' }} onPress={() => flow.editKey()}>
            <Swift.HStack spacing={12} swiftStyle={FULL_ROW}>
              <Swift.Slot width={24} height={24}>
                <Swift.Image systemName="key" />
              </Swift.Slot>
              <Swift.Text text="Use an API Key" />
              <Swift.Spacer />
              <Swift.Image systemName="chevron.right" swiftStyle={{ font: 'footnote', foregroundColor: 'secondary' }} />
            </Swift.HStack>
          </Swift.Button>
        </Swift.Section>
      </Swift.List>
    </FlowSheet>
  )
}
