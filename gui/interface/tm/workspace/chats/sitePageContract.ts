import type { Ref } from 'react'
import type { PickedElement } from './pagePicker'

export type SitePageHandle = {
  goBack(): void
  goForward(): void
  reload(): void
}

export type SitePageProps = {
  ref: Ref<SitePageHandle>
  url: string
  // the next click picks an element instead of reaching the page
  picking: boolean
  onPick(element: PickedElement): void
  onNavigate(url: string): void
}
