import { One, Stack, useIsRestored, usePathname, useSegments, useSystemScheme, useUnstableGlobalHref } from 'one'
import { BAR_FLOATS } from '~/interface/platform/pageBar'
import * as UI from 'one/ui'
import { memo, startTransition, useEffect, useState, type ReactNode } from 'react'
import { useAppSkinGround, useAppSkinId } from '~/interface/skins/skinPref'
import { RETRO_HEADER_OPTIONS } from '~/interface/tm/RetroTimelineChrome'
import { RETRO_SETTINGS_GROUND } from '~/interface/skins/skinTokens'
import { useRetroNavigationAppearance } from '~/interface/tm/useRetroUIKit'
import { FeedProvider } from '~/features/tm/feed/useFeed'
import { isAppInUse } from '~/features/tm/appInUse'
import { usePendingSessionLaunch } from '~/features/tm/pendingSessionLaunch'
import { TeamMachineProvider } from '~/features/tm/store'
import { VoiceModeHost } from '~/features/voice/VoiceModeHost'
import { loadModel } from '~/features/voice/fluidSpeech'
import { useSttEngine } from '~/interface/tm/sttEnginePref'
import { isOnDeviceSttEngine } from '~/interface/tm/sttTypes'
import { oneV3Diagnostics } from '~/features/tm/oneV3Diagnostics'
import { recordDiagnosticEvent } from '~/features/tm/diagnostics'
import { FloatingPipProvider } from '~/interface/tm/FloatingPip'
import { NativeConnectionLinkGate } from '~/interface/tm/mobile/NativeConnectionLinkGate'
import { SharedMobileComposerProvider } from '~/interface/tm/SharedMobileComposer'
import { ShareAutoPipBridge } from '~/interface/tm/ShareAutoPipBridge'
import { SiteCardProvider } from '~/interface/tm/SiteCard'
import { useSideInsets } from '~/interface/platform/SideSafeArea'
import { OVERVIEW_PANE_GROUND } from '~/interface/tm/mobile/overview/constants'
import { useMaterialSurfaces } from '~/interface/platform/useMaterialSurfaces'
import { useFeedHistoryLoad } from '~/interface/tm/mobile/feedHistoryPref'
import { hideLaunchSplash } from '~/features/tm/launchSplash'
import { useCoverDisplay } from '~/interface/tm/mobile/coverDisplay'
import { useRegularWidth } from '~/interface/tm/mobile/foldable'
import { ChatsStartup } from '~/interface/tm/mobile/next/ChatsStartup'
import { AccessProvider } from '~/features/tm/access/access'
import { PeopleSheetHost } from '~/interface/tm/access/PeopleSheet'
import { BotSettingsSheet } from '~/interface/tm/BotSettingsSheet'
import { DockSheet } from '~/interface/tm/mobile/next/DockSheet'
import { openChat, openFocusedChat } from '~/interface/tm/mobile/next/openFocusedChat'
import { MainChatReturnSelectionContext, mainChatReturnSelection } from '~/interface/tm/mobile/mainChatOrder'
import { useActiveSelectionId } from '~/interface/tm/selectionStore'
import { initialTaskBoardQueries } from '~/features/tasks/useTasks'
import { machineAccounts, machineTaskSlots } from '~/features/tm/data/machine/queries'
import { projectGitOverviews } from '~/features/tm/data/project/queries'
import { preloadLiveQueryView, useZeroLiveRuntime } from '~/features/tm/zeroClient'
import { DesktopAppRoutes, SETTINGS_PAGES } from './DesktopAppRoutes'
import { IS_MOBILE } from '~/features/tm/platform'

const phoneTabQueries = [
  [machineAccounts],
  [machineTaskSlots],
  [projectGitOverviews],
  ...initialTaskBoardQueries,
] as const

export function AppRoutes() {
  return IS_MOBILE ? <MobileAppRoutes /> : <DesktopAppRoutes />
}

function MobileAppRoutes() {
  const pathname = usePathname()
  const zero = useZeroLiveRuntime()
  const globalHref = useUnstableGlobalHref()
  const sessionOnTop =
    (globalHref.startsWith('/session/') || globalHref.startsWith('/duo-chat/'))
  const restoredByRouter = useIsRestored()
  const regularWidth = useRegularWidth()
  const coverDisplay = useCoverDisplay()
  const [savedChat, setSavedChat] = useState(() =>
    globalHref === '/' && !restoredByRouter &&
      (!regularWidth || coverDisplay) ? openChat.get() : '',
  )
  const [chatsStartup, setChatsStartup] = useState<ChatsStartupState>(
    () => sessionOnTop || savedChat ? 'deferred' : 'ready',
  )
  if (chatsStartup !== 'ready' && !sessionOnTop && !savedChat) setChatsStartup('ready')
  useEffect(() => {
    if (!savedChat) return
    const finish = () => setSavedChat('')
    void openFocusedChat(savedChat).then(finish, finish)
  }, [savedChat])
  useEffect(() => {
    if (chatsStartup !== 'deferred' || !sessionOnTop) return
    // let the restored chat paint before resuming its background route.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => startTransition(() => setChatsStartup('warming')))
    })
    return () => cancelAnimationFrame(frame)
  }, [chatsStartup, sessionOnTop])
  const tabsShown = chatsStartup === 'ready'
  useEffect(() => {
    if (!zero || !tabsShown) return
    // warm the tab views' persisted cache once the tabs show, never while a
    // restored chat is opening; each view is released as its result lands.
    const subscriptions = phoneTabQueries.flatMap(([query, params]) => {
      const entry = zero.getView(query, params)
      return entry ? [preloadLiveQueryView(entry)] : []
    })
    return () => subscriptions.forEach((unsubscribe) => unsubscribe())
  }, [tabsShown, zero])
  const historyLoad = useFeedHistoryLoad()
  useEffect(() => {
    oneV3Diagnostics?.setMetadata?.({
      chatsListRenderer: One.platform === 'ios' ? 'one-native' : 'standard',
      chatHistoryLoad: historyLoad,
    })
  }, [historyLoad])
  // chats reveal their own laid-out chrome on startup.
  useEffect(() => {
    if (pathname && pathname !== '/' && pathname !== '/connect' &&
        !(sessionOnTop && chatsStartup !== 'ready')) hideLaunchSplash()
  }, [chatsStartup, pathname, sessionOnTop])
  return <AppRouteStack chatsStartup={chatsStartup} />
}

type ChatsStartupState = 'deferred' | 'warming' | 'ready'

function SpeechModelWarmup() {
  const model = useSttEngine()
  useEffect(() => {
    if (!isOnDeviceSttEngine(model)) return
    let cause = 'launch'
    const warm = (state: ReturnType<typeof One.AppState.current>) => {
      if (!isAppInUse(state)) return
      const at = performance.now()
      const loadCause = cause
      cause = 'resume'
      // settings may arrive before the model is downloaded. recording retries with visible errors.
      void loadModel(model).then(() => {
        const loadMs = Math.round(performance.now() - at)
        if (loadMs > 50) recordDiagnosticEvent('voice.model_ready', { engine: model, cause: loadCause, loadMs })
      }, () => {})
    }
    warm(One.AppState.current())
    return One.AppState.subscribe(warm)
  }, [model])
  return null
}

const AppRouteStack = memo(function AppRouteStack({ chatsStartup }: { chatsStartup: ChatsStartupState }) {
  const routes = (
    <TeamMachineProvider deferInitialLoad>
      <AccessProvider>
      <FeedProvider>
        <NativeConnectionLinkGate>
          <SharedMobileComposerProvider>
            <FloatingPipProvider>
              <ShareAutoPipBridge />
              <SiteCardProvider>
                <RootRouteStack />
                <DockSheet />
                <PeopleSheetHost />
                <BotSettingsSheet />
              </SiteCardProvider>
            </FloatingPipProvider>
          </SharedMobileComposerProvider>
        </NativeConnectionLinkGate>
      </FeedProvider>
      </AccessProvider>
      <VoiceModeHost />
      {One.platform === 'ios' && chatsStartup !== 'deferred' && <SpeechModelWarmup />}
    </TeamMachineProvider>
  )
  return (
    <ChatsStartup.Provider value={chatsStartup}>
      <ChatReturnSelection>{routes}</ChatReturnSelection>
    </ChatsStartup.Provider>
  )
})

function RootRouteStack() {
  const sides = useSideInsets()
  const coverDisplay = useCoverDisplay()
  const scheme = useSystemScheme() === 'dark' ? 'dark' : 'light'
  const material = useMaterialSurfaces()
  const skinGround = useAppSkinGround(scheme)
  const retro = useAppSkinId() === 'retro'
  const retroNavigation = useRetroNavigationAppearance(retro)
  const chatGround =
    skinGround ?? material?.surface ?? (scheme === 'dark' ? OVERVIEW_PANE_GROUND.dark : '#ffffff')
  const chatOptions = {
    hidesBottomBarWhenPushed: true,
    contentStyle: { paddingLeft: sides.left, paddingRight: sides.right, backgroundColor: chatGround },
  }
  // on the cover display the chat keeps its text out of the side column itself and runs its composer under it
  const focusedChatOptions = { ...chatOptions, contentStyle: { ...chatOptions.contentStyle, paddingRight: coverDisplay ? 0 : sides.right } }
  const settingsStackGround = !IS_MOBILE
    ? chatGround
    : retro
      ? RETRO_SETTINGS_GROUND[scheme]
      : skinGround ?? material?.container ?? (scheme === 'dark' ? '#000000' : '#F2F2F7')
  const settingsOptions = {
    ...PUSHED_UTILITY,
    contentStyle: { paddingLeft: sides.left, paddingRight: sides.right, backgroundColor: settingsStackGround },
  }
  return (
    <Stack
      initialRouteName="(tabs)"
      screenOptions={IS_MOBILE ? { headerShown: false, contentStyle: chatOptions.contentStyle } : { headerShown: false }}
    >
      <Stack.Screen
        name="(tabs)"
        onNativeHandle={retroNavigation}
        options={IS_MOBILE ? {
          contentStyle: { padding: 0 },
          // each tab gates its own offscreen updates through WarmTabQueries and
          // useIsFocused(); keeping `(tabs)` mounted avoids tearing down all
          // tabs' Zero queries and re-hydrating ~2.3 MB on every chat push/pop.
          inactive: 'keep',
        } : undefined}
      />
      <Stack.Screen name="settings" options={IS_MOBILE ? settingsOptions : { title: 'Team Machine Settings' }} />
      <Stack.Screen name="help" options={IS_MOBILE ? settingsOptions : { title: 'Team Machine Help' }} />
      {IS_MOBILE && [
        <Stack.Screen key="session" name="session/[id]" options={retro ? {
          ...focusedChatOptions,
          headerShown: true,
          headerTitle: 'Conversation',
          headerTitleAlign: 'center',
          headerTransparent: true,
          ...RETRO_HEADER_OPTIONS,
        } : { ...focusedChatOptions, ...CHAT_BAR }} />,
        <Stack.Screen key="diff" name="session/[id]/diff" options={{ ...chatOptions, ...PUSHED_DETAIL }} />,
        <Stack.Screen key="terminal" name="session/[id]/terminal" options={chatOptions} />,
        <Stack.Screen key="sessionCommit" name="session/[id]/commit/[sha]" options={PUSHED_DETAIL} />,
        <Stack.Screen key="sessionMachine" name="session/[id]/machine/[machineId]" options={PUSHED_DETAIL} />,
      ]}
      {IS_MOBILE && [
        <Stack.Screen key="draft" name="draft/[id]" options={PUSHED_UTILITY} />,
        <Stack.Screen key="shareFolder" name="share/folder" />,
        <Stack.Screen key="shareFile" name="share/file-viewer" options={PUSHED_DETAIL} />,
        <Stack.Screen key="markdown" name="share/markdown-showcase" options={{ ...PUSHED_DETAIL, title: 'Markdown Showcase' }} />,
        <Stack.Screen
          key="inboxThread"
          name="inbox/[threadKey]"
          options={{
            ...PUSHED_DETAIL,
            headerBlurEffect: 'systemChromeMaterial',
            headerBackTitle: 'Inbox',
          }}
        />,
        ...SETTINGS_PAGES.map((name) => (
          <Stack.Screen key={name} name={`settings/${name}`} options={settingsOptions} />
        )),
      ]}
    </Stack>
  )
}

function ChatReturnSelection({ children }: { children: ReactNode }) {
  // subscribe above the route activity so covered chats can receive the next row key.
  const sessionId = useActiveSelectionId(mainChatReturnSelection)
  return <MainChatReturnSelectionContext value={sessionId}>{children}</MainChatReturnSelectionContext>
}

// a pushed detail keeps edge-swipe-back with a minimal button and no opaque
// plate: on the duo a title-less opaque bar collapses to a 24pt runt strip.
// the transparent bar takes the system's scroll edge effect, as an ios 26
// navigation bar does, instead of a material band over the list.
const PUSHED_UTILITY = {
  hidesBottomBarWhenPushed: true,
} as const

// the chat keeps its tab stack's bar, empty and clear, so popping back to a
// list with a bar does not rebuild it the way hiding and showing it does.
const CHAT_BAR = {
  headerShown: true,
  headerTransparent: true,
  headerShadowVisible: false,
  headerBackVisible: false,
  headerTitle: '',
  scrollEdgeEffects: { top: 'hidden', bottom: 'hidden' },
} as const

const PUSHED_DETAIL = {
  headerShown: true,
  headerBackButtonDisplayMode: 'minimal',
  headerTransparent: BAR_FLOATS,
  headerShadowVisible: false,
  scrollEdgeEffects: { top: 'soft', bottom: 'soft' },
} as const
