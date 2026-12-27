// src/renderer/main.js

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import './styles/index.css'
import './layout/styles/index.css'
import './pages/styles/index.css'
import './update/styles/index.css'
import './backend-health/styles/index.css'
import './notification/styles/GlobalNotificationBar.css'
// 对话代码块共用 highlight-github.css 的 --syntax-* 变量，仅保留这 738B 语法色 token 在首屏；
// 编辑器主体样式、浮动工具条样式与 KaTeX/mhchem 改为随各自异步 chunk 按需加载。
import '../domains/editor/styles/tokens/syntax-highlight.css'
import '../domains/settings/styles/index.css'
import '../domains/skills/styles/index.css'
import '../domains/conversation/styles/index.css'
import '../domains/workspace/styles/index.css'
import '../domains/plugin-store/styles/index.css'
import App from './App.vue'
// 导入注册自动高度指令的函数
import { registerAutoResizeDirective } from '../domains/editor/features/Annotation/utils/autoResize';
import {
  ensureEditorDocumentSettingsContributionRegistered,
  migrateLegacyEditorDocumentSettings,
} from '../domains/editor/features/DocumentSettings';
import { ensureCoreSettingsContributionsRegistered } from '../domains/settings/registry/registerCoreSettingsContributions';
import { onNextPaint } from '@linnya/renderer-ui'
import {
  applyThemeToDom,
  normalizeStoredTheme,
  resolveThemePreference,
  SYSTEM_DARK_COLOR_SCHEME_QUERY,
} from './layout/functions/themeClassManagement'
import { ensureLayoutLocalizationRegistered } from './layout/orchestration/ensureLayoutLocalizationRegistered'
import { initializeLocalization } from './localization'
import {
  ensureSharedComponentLocalizationRegistered,
  provideSharedComponentLocalization,
} from './localization/orchestration/provideSharedComponentLocalization'
import { ensureUpdateLocalizationRegistered } from './update/orchestration/ensureUpdateLocalizationRegistered'
import { ensureWindowCloseLocalizationRegistered } from './lifecycle/orchestration/ensureWindowCloseLocalizationRegistered'
import { ensureBackendHealthLocalizationRegistered, startBackendHealthLifecycle } from './backend-health'
import { resolveCurrentSystemMessage } from './system/functions/resolveCurrentSystemMessage'
import { ensureSystemLocalizationRegistered } from './system/orchestration/ensureSystemLocalizationRegistered'
import { ensurePluginStoreLocalizationRegistered } from '../domains/plugin-store/orchestration/ensurePluginStoreLocalizationRegistered'
import { ensureWorkspaceLocalizationRegistered } from '../domains/workspace/orchestration/ensureWorkspaceLocalizationRegistered'
import { ensureConversationLocalizationRegistered } from '../domains/conversation/registrations/ensureConversationLocalizationRegistered'
import { ensureConversationObservabilityRegistered } from '../domains/conversation/registrations/ensureConversationObservabilityRegistered'
import { ensureConversationWindowCollapseScopeRegistered } from '../domains/conversation/registrations/ensureConversationWindowCollapseScopeRegistered'
import { ensureEditorLocalizationRegistered } from '../domains/editor/orchestration/ensureEditorLocalizationRegistered'
import { installGenerationConfirmation } from './plugins/orchestration/confirmPluginGeneration'
import { ensurePluginContributionLocalizationRegistered } from './plugins/orchestration/ensurePluginContributionLocalizationRegistered'
import { ensureRendererPluginLoadLocalizationRegistered } from './plugins/orchestration/ensureRendererPluginLoadLocalizationRegistered'
import { ensureTableFillLocalizationRegistered } from './workflows/table-fill/orchestration/ensureTableFillLocalizationRegistered'
import { ensureDocumentPreviewLocalizationRegistered } from './workflows/document-preview/orchestration/ensureDocumentPreviewLocalizationRegistered'
import { provideHoverTooltipWindowFocus } from './orchestration/provideHoverTooltipWindowFocus'
import { startNotificationAutoDismissal, useNotificationStore } from './notification'
import { useUIStore } from '../../../apps/renderer/shared/stores/ui'
import {
  startModelCatalogLifecycle,
  startModelPickerLifecycle,
} from '../domains/model-configuration'
import { ensureModelInferenceLocalizationRegistered } from './model-inference'
import { syncScheduledDefaultModel } from './model-inference/orchestration/syncScheduledDefaultModel'
import { startScheduledNotificationNavigation } from './workflows/scheduled-tasks/orchestration/startScheduledNotificationNavigation'
import { startConversationAttentionNotifications } from './workflows/conversation-attention/orchestration/startConversationAttentionNotifications'
import { startScheduledConversationViewedReporting } from './workflows/scheduled-tasks/orchestration/startScheduledConversationViewedReporting'
import { startScheduledConversationHistorySync } from './workflows/scheduled-tasks/orchestration/startScheduledConversationHistorySync'
import { startInboxAppNotifications } from './workflows/inbox/orchestration/startInboxAppNotifications'
import { startConversationActivityLifecycle } from '../domains/conversation/features/conversation-activity'
import { ensureInboxLocalizationRegistered } from '../domains/inbox'
import { startConversationDelegationLinkLifecycle } from '../domains/conversation/features/conversation-delegation-links'
import { startScheduledTasksAppLifecycle } from '../domains/scheduled-tasks'
import { startWorkbenchAppLifecycle } from './workflows/workbench/orchestration/startWorkbenchAppLifecycle'
import { ensureCustomAgentsSettingsContributionRegistered, startCustomAgentsLifecycle } from '../domains/custom-agents'
import { useUpdateActions } from './update/runtime'
import {
  ensureHostPerfBudgetsRegistered,
  isPerfObservabilityEnabled,
  recordPerfSample,
} from '../shared/observability'

const conversationFixtureId = import.meta.env.DEV
  ? new window.URLSearchParams(window.location.search).get('fixture')
  : null
const isConversationFixture = conversationFixtureId === 'conversation-virtualizer-spike'
  || conversationFixtureId === 'conversation-visual-row'
  || conversationFixtureId === 'conversation-image-attachments'
  || conversationFixtureId === 'command-approval-dom'
  || conversationFixtureId === 'conversation-execution-notice'
  || conversationFixtureId === 'workbench-overview'
const conversationVirtualizerFixtures = conversationFixtureId === 'conversation-virtualizer-spike'
  || conversationFixtureId === 'conversation-visual-row'
  ? await import('../domains/conversation/features/virtualizer-spike')
  : null
const conversationImageAttachmentFixtures = conversationFixtureId === 'conversation-image-attachments'
  ? await import('../domains/conversation/features/image-attachments')
  : null
const commandApprovalDomFixture = conversationFixtureId === 'command-approval-dom'
  ? await import('./fixtures/command-approval-dom')
  : null
const executionNoticeFixture = conversationFixtureId === 'conversation-execution-notice'
  ? await import('./fixtures/conversation-execution-notice')
  : null
const workbenchOverviewFixture = conversationFixtureId === 'workbench-overview'
  ? await import('./fixtures/workbench-overview')
  : null
const rootComponent = conversationFixtureId === 'conversation-virtualizer-spike'
  ? conversationVirtualizerFixtures.ConversationVirtualizerSpikePage
  : conversationFixtureId === 'conversation-visual-row'
    ? conversationVirtualizerFixtures.ConversationVisualRowFixturePage
    : conversationFixtureId === 'conversation-image-attachments'
      ? conversationImageAttachmentFixtures.ConversationImageAttachmentFixturePage
      : conversationFixtureId === 'command-approval-dom'
        ? commandApprovalDomFixture.CommandApprovalDomFixturePage
        : conversationFixtureId === 'conversation-execution-notice'
          ? executionNoticeFixture.ConversationExecutionNoticeFixturePage
          : conversationFixtureId === 'workbench-overview'
            ? workbenchOverviewFixture.WorkbenchOverviewFixturePage
            : App

// 入口依赖求值和首次挂载连在一起会阻塞主线程。趁还没有应用状态和订阅时让出一次任务，
// 保持后面的装配、挂载和首帧握手连续执行。
await window.scheduler.yield()

const app = createApp(rootComponent)
const pinia = createPinia()
pinia.use(createPersistedState({ debug: import.meta.env.DEV }))

ensureCoreSettingsContributionsRegistered()
ensureEditorDocumentSettingsContributionRegistered()
ensureCustomAgentsSettingsContributionRegistered()
migrateLegacyEditorDocumentSettings()
ensureLayoutLocalizationRegistered()
ensureSharedComponentLocalizationRegistered()
ensureUpdateLocalizationRegistered()
ensureWindowCloseLocalizationRegistered()
ensureBackendHealthLocalizationRegistered()
ensureSystemLocalizationRegistered()
if (import.meta.env.DEV) {
  void import('./system/features/process-memory-observation').then(({ ensureProcessMemoryObservationRegistered }) => {
    ensureProcessMemoryObservationRegistered()
  })
}
ensurePluginStoreLocalizationRegistered()
ensureWorkspaceLocalizationRegistered()
ensureConversationLocalizationRegistered()
ensureEditorLocalizationRegistered()
ensurePluginContributionLocalizationRegistered()
ensureRendererPluginLoadLocalizationRegistered()
ensureTableFillLocalizationRegistered()
ensureDocumentPreviewLocalizationRegistered()
ensureModelInferenceLocalizationRegistered()
ensureInboxLocalizationRegistered()

app.use(pinia)
app.onUnmount(startNotificationAutoDismissal())
if (conversationFixtureId === 'conversation-visual-row') {
  const { installConversationVisualRowFixtureHost } = await import(
    './fixtures/orchestration/installConversationVisualRowFixtureHost'
  )
  installConversationVisualRowFixtureHost()
}
ensureConversationObservabilityRegistered()
ensureHostPerfBudgetsRegistered()
ensureConversationWindowCollapseScopeRegistered()
provideSharedComponentLocalization(app)
provideHoverTooltipWindowFocus(app)
initializeLocalization({ document })
// 注册自动高度指令
registerAutoResizeDirective(app);

// 提供全局引用
window.__APP_INSTANCE__ = app

// 确保 uiStore 被初始化，并在首帧挂载前按系统浅/深色解析 'system' 偏好，避免短暂写出无效主题属性。
const uiStore = useUIStore()
const initialThemePreference = normalizeStoredTheme(uiStore.theme)
const systemPrefersDark = window.matchMedia?.(SYSTEM_DARK_COLOR_SCHEME_QUERY).matches ?? false
applyThemeToDom(resolveThemePreference(initialThemePreference, systemPrefersDark), {
  root: document.documentElement,
  body: document.body,
})
if (initialThemePreference !== uiStore.theme) {
  uiStore.setTheme(initialThemePreference)
}
window.electronAPI?.syncWindowThemePreference?.(initialThemePreference)
performance.mark('linnya:startup:theme-applied')
app.config.globalProperties.$uiStore = uiStore

if (!isConversationFixture) {
  if (window.electronAPI) installGenerationConfirmation(window.electronAPI)
  // 在首帧握手前订阅，只有 Main 发起的恢复才提示，普通启动和刷新不提示。
  const stopRecoveryNotice = window.electronAPI?.onWindowRendererRecovered?.(() => {
    useNotificationStore().show(resolveCurrentSystemMessage('system.window.recovered'), 'info')
  })
  if (stopRecoveryNotice) app.onUnmount(stopRecoveryNotice)
  // 夹具不启动业务后台任务，避免模型请求、知识库请求和 SSE 干扰逐帧测量。
  startModelCatalogLifecycle().then(() => {
    app.onUnmount(syncScheduledDefaultModel())
  }).catch(error => {
    console.warn('[App] 预加载模型列表失败，将在需要时重试:', error)
  })
  startModelPickerLifecycle().catch(error => {
    console.error('[main] 模型选择器初始化失败:', error)
  })
  // 后台服务停止、重启或卡住：Main 唯一持有状态，这里只订阅快照。
  startBackendHealthLifecycle()
  // 侧栏运行状态：先订阅 App Server 的失效信号，再读一次全工作区状态。
  startConversationActivityLifecycle()
  // 派活关系：侧栏据此把被派对话折到派它的对话下面。
  startConversationDelegationLinkLifecycle()
  // 工作台：侧栏“需要你”的数字一直可见，所以随应用启动，不等打开页面。
  startWorkbenchAppLifecycle()
  // 定时任务：侧栏角标、整页视图共用一份任务快照；窗口在前台时的通知走应用内提示。
  startScheduledTasksAppLifecycle(({ text, type }) => {
    useNotificationStore().show(text, type)
  })
  // 用户 Agent 列表：对话里的名录和管理页共用同一份常驻快照。
  app.onUnmount(startCustomAgentsLifecycle())

}

/**
 * 应用更新状态由 Main 唯一持有：先挂好状态监听并读取当前快照，再发 renderer-ready。
 * 只有 Main 已验真的 official 发行身份会开始后台检查；source/community 仍需要
 * renderer-ready 完成其他 App 生命周期订阅，不能在 Renderer 自行猜发行身份。
 */
if (!isConversationFixture) {
  void useUpdateActions().connect()
}

app.mount('#app')

onNextPaint(() => {
  performance.mark('linnya:startup:first-paint-ready')
  try {
    const measureEntry = performance.measure(
      'linnya:startup:to-first-paint',
      'linnya:startup:theme-applied',
      'linnya:startup:first-paint-ready',
    )
    if (isPerfObservabilityEnabled() && measureEntry && Number.isFinite(measureEntry.duration)) {
      recordPerfSample({
        owner: 'startup',
        step: 'to-first-paint',
        durationMs: measureEntry.duration,
      })
    }
  } catch (error) {
    // 忽略清理 mark 后的测量异常
    void error
  }
  if (window.electronAPI && typeof window.electronAPI.markWindowFirstPaintReady === 'function') {
    window.electronAPI.markWindowFirstPaintReady()
  }
})

if (!isConversationFixture) {
  const dispose = startScheduledNotificationNavigation()
  if (dispose) app.onUnmount(dispose)
  // 对话停下等用户（批准命令、回答提问、待处理决策卡）：上报可见对话；前台看别处时发可点击应用内提示，点通知直达原处。
  const disposeAttention = startConversationAttentionNotifications(({ text, actionLabel, onOpen }) => {
    useNotificationStore().show(text, 'warning', {
      action: { label: actionLabel, onClick: onOpen },
    })
  })
  if (disposeAttention) app.onUnmount(disposeAttention)
  const disposeInbox = startInboxAppNotifications()
  if (disposeInbox) app.onUnmount(disposeInbox)
  app.onUnmount(startScheduledConversationViewedReporting())
  app.onUnmount(startScheduledConversationHistorySync())
}

// 更新状态监听已注册后通知主进程 ready；是否检查更新由 Main 的发行身份决定。
if (
  !isConversationFixture
  && window.electronAPI
  && typeof window.electronAPI.invoke === 'function'
) {
  window.electronAPI.invoke('renderer-ready')
}
