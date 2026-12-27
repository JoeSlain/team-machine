import { router, type Href } from 'one'
import { useContext, useState } from 'react'
import { useTeamMachineCommands } from '~/features/tm/store'
import { widgetPageHref, type WidgetRowAction, type WidgetRowData, type WidgetTarget } from '~/features/widgets/widgetModel'
import { Alert } from '~/interface/platform/alert'
import { openExternalUrl } from '~/interface/platform/siteActions'
import { openDockRoute } from '../mobile/next/DockSheet'
import { openMobileChat } from '../mobile/openMobileChat'
import { useWidgetInstance, WidgetPageOpen } from './widgetData'

// where a row or a widget's title leads: a chat, a task, a page, a web page,
// or one of the widget's declared actions
export function useWidgetOpen() {
  const instance = useWidgetInstance()
  const run = useWidgetAction()
  const openPage = useContext(WidgetPageOpen)
  const openRoute = (route: string) => {
    if (instance && openPage?.(route, instance.definition)) return
    if (!openDockRoute(route)) void router.push(route as Href)
  }
  return (target: WidgetTarget) => {
    if ('session' in target) {
      if (instance?.openSession) instance.openSession(target.session)
      else void openMobileChat(target.session)
    } else if ('task' in target) {
      openRoute(`/tasks/${encodeURIComponent(target.task)}`)
    } else if ('url' in target) {
      void openExternalUrl(target.url)
    } else if ('route' in target) {
      openRoute(target.route)
    } else if ('item' in target) {
      if (instance) openRoute(widgetPageHref(instance.definition, target.item))
    } else {
      const action = instance?.definition.actions?.[target.action]
      if (action) run.start({ ...action, id: target.action, args: target.args ?? {} })
    }
  }
}

// runs an action on the machine that published the widget, after its
// confirmation when it declares one. `started` marks the ones sent this mount,
// since the outcome arrives with the collector's next publish.
export function useWidgetAction() {
  const instance = useWidgetInstance()
  const { runWidgetAction } = useTeamMachineCommands()
  const [started, setStarted] = useState<ReadonlySet<string>>(new Set())
  const send = (action: WidgetRowAction) => {
    const key = actionKey(action)
    setStarted((current) => new Set(current).add(key))
    if (!instance?.publisher) return
    runWidgetAction(instance.publisher, {
      scope: instance.definition.scope,
      plugin: instance.definition.id,
      action: action.id,
      args: action.args,
    }).catch((error: unknown) => {
      setStarted((current) => {
        const next = new Set(current)
        next.delete(key)
        return next
      })
      Alert.alert(`Could not ${action.title.toLowerCase()}`, error instanceof Error ? error.message : String(error))
    })
  }
  return {
    started: (action: WidgetRowAction) => started.has(actionKey(action)),
    start(action: WidgetRowAction) {
      if (!action.confirm) return send(action)
      Alert.alert(action.confirm, undefined, [
        { text: 'Cancel', style: 'cancel' },
        { text: action.title, style: action.destructive ? 'destructive' : 'default', isPreferred: true, onPress: () => send(action) },
      ])
    },
  }
}

const actionKey = (action: WidgetRowAction) => `${action.id}:${JSON.stringify(action.args)}`

// a row named only by its session id takes the session's live slug once it loads
export const rowTitleText = (entry: WidgetRowData, slug: string | null | undefined) =>
  slug && entry.title === entry.session ? slug : entry.title

export const statusDetail = (entry: WidgetRowData) =>
  [entry.subtitle, entry.trailing].filter(Boolean).join(', ') || undefined
