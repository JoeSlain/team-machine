import { useIsFocused, useParams } from 'one'
import { WidgetPageScreen } from '~/interface/tm/mobile/next/widgets/WidgetPageScreen.native'

export default function WidgetRoute() {
  const { id, item } = useParams<{ id: string; item?: string }>()
  return <WidgetPageScreen id={id ?? ''} item={item} active={useIsFocused()} />
}
