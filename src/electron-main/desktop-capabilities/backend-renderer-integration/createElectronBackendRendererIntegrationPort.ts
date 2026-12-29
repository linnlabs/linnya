import { INBOX_CHANGED, INBOX_REGISTRATION_CHANGED, type InboxNotice } from '@app/schemas/inbox';
import { SCHEDULED_TASKS_CHANGED_CHANNEL } from '@app/schemas/scheduled-tasks';
import { CUSTOM_AGENTS_CHANGED_CHANNEL } from '@app/schemas/custom-agent-requests';
import { BrowserWindow } from 'electron';
import { WORKSPACE_MUTATION_CHANNEL } from '@app/schemas/workspace-mutation-events';
import type {
  BackendRendererIntegrationPort,
} from '../../../app-hosts/linnya/desktop-capabilities';

const PLUGIN_RENDERER_PUSH_CHANNEL = 'plugin:push';
const CONVERSATION_ACTIVITY_CHANGED_CHANNEL = 'conversation-activity-changed';
const WORKBENCH_CHANGED_CHANNEL = 'workbench-changed';
const CONVERSATION_DECISIONS_CHANGED_CHANNEL = 'conversation-decisions-changed';

function publishToRenderer(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || window.webContents.isDestroyed()) continue;
    window.webContents.send(channel, payload);
  }
}

function publishToPrimaryRenderer(channel: string, payload: unknown): void {
  const window = BrowserWindow.getAllWindows()[0];
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
  window.webContents.send(channel, payload);
}

export function createElectronBackendRendererIntegrationPort(onUninstalled?: (pluginId: string) => void, notifyInbox?: (notice: InboxNotice) => void): BackendRendererIntegrationPort {
  const port: BackendRendererIntegrationPort = {
    publishTranscriptionProgress(event) {
      // 保持既有单主窗口语义；多窗口 fanout 属于产品行为变化，不在本次迁移中引入。
      publishToPrimaryRenderer('transcription:progress', event);
    },
    publishWorkspaceMutation(event) {
      publishToRenderer(WORKSPACE_MUTATION_CHANNEL, event);
    },
    publishPluginRendererPush(envelope) {
      publishToRenderer(PLUGIN_RENDERER_PUSH_CHANNEL, envelope);
    },
    publishTodosChanged(projectId) {
      publishToPrimaryRenderer('todos-changed', { projectId });
    },
    publishModelsChanged() {
      // 只发送失效信号；Renderer 先订阅再读取 HTTP，开窗前完成也不会遗漏目录事实。
      publishToPrimaryRenderer('models-updated', undefined);
    },
    publishPluginsChanged(uninstalledPluginId) {
      if (uninstalledPluginId) onUninstalled?.(uninstalledPluginId);
      publishToPrimaryRenderer('plugins-changed', undefined);
    },
    publishPluginDataChanged(pluginId) {
      publishToRenderer('plugins-data-changed', pluginId);
    },
    publishPluginInstallProgress(event) {
      // 商店可能开在任一窗口，进度发给所有窗口；离开页面再回来也能接上。
      publishToRenderer('plugins-install-progress', event);
    },
    publishInboxChanged(signal) {
      // 登记进度不改变原件状态或待办总数，不让每一批回执都触发总览重读。
      publishToRenderer(signal.registration ? INBOX_REGISTRATION_CHANGED : INBOX_CHANGED, signal.project_id);
      if (signal.notice) notifyInbox?.(signal.notice);
    },
    publishScheduledTasksChanged() { publishToRenderer(SCHEDULED_TASKS_CHANGED_CHANNEL, undefined); },
    publishCustomAgentsChanged() { publishToRenderer(CUSTOM_AGENTS_CHANGED_CHANNEL, undefined); },
    publishConversationActivityChanged() {
      // 每个窗口都有侧栏，全部发送；只是失效信号，数据仍由各窗口读 HTTP。
      publishToRenderer(CONVERSATION_ACTIVITY_CHANGED_CHANNEL, undefined);
    },
    publishWorkbenchChanged(stepOnly) { publishToRenderer(WORKBENCH_CHANGED_CHANNEL, stepOnly); },
    publishConversationDecisionsChanged() {
      // 同一张卡可能同时显示在两个窗口，答过一处另一处也要变。
      publishToRenderer(CONVERSATION_DECISIONS_CHANGED_CHANNEL, undefined);
    },
  };
  return Object.freeze(port);
}
