import { iOS } from 'one/ios'
import type { SidePaneControls } from './sidePane'

const Swift = iOS

// what fills the half beside the chat is closed and made a card again from the chat's own
// bar, which an open iPhone Duo stands in its side column. only plain buttons go there: the
// system leaves a menu floating over the content.
export function sidePaneToolbarItems({ close, showAsCard, actions }: SidePaneControls) {
  const browser = actions?.browser
  return (
    <Swift.ToolbarItemGroup key="side-pane" placement="topBarTrailing">
      <Swift.Button label="Close" systemImage="xmark" onPress={close} />
      <Swift.Button label="Show as Card" systemImage="pip.enter" onPress={showAsCard} />
      {browser?.canGoBack ? <Swift.Button label="Back" systemImage="chevron.backward" onPress={browser.onBack} /> : null}
    </Swift.ToolbarItemGroup>
  )
}
