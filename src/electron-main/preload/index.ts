import { buildInboxPreloadApi } from './modules/inbox-preload';
/**
 * @file src/electron-main/preload/index.ts
 *
 * @brief Electron 预加载脚本（按 Feature 拆分后的聚合入口）
 */

import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { developmentRecording } from '../../shared/development-recording/definitions/recordingControl';
import { PERF_OBSERVABILITY_WINDOW_ARGUMENT } from '../../shared/app-lifecycle/definitions/perfObservabilityWindowArgument';
import { buildDevelopmentRecordingControl } from './modules/development-recording-preload';
import { VALID_CHANNELS } from './valid-channels';
import { buildCommonIpcApi } from './modules/common-ipc';
import { buildSystemPreloadApi } from './modules/system-preload';
import { buildModelsPreloadApi } from './modules/models-preload';
import { buildCommandPermissionSettingsPreloadApi } from './modules/command-permission-settings-preload';
import { buildCommandRuntimePreloadApi } from './modules/command-runtime-preload';
import { buildWorkspacePreloadApi } from './modules/workspace-preload';
import { buildTodoPreloadApi } from './modules/todo-preload';
import { buildBlockHistoryPreloadApi } from './modules/block-history-preload';
import { buildLocalFileLinksPreload } from './modules/local-file-links-preload';
import { buildPluginsPreloadApi } from './modules/plugins-preload';
import { buildMediaUrlPreloadApi } from './modules/media-url';
import { buildConversationFileLinkPreloadApi } from './modules/conversation-file-link-preload';
import { buildConversationRunDocumentChangesPreloadApi } from './modules/conversation-run-document-changes-preload';
import { buildScheduledTasksPreloadApi } from './modules/scheduled-tasks-preload';
import { buildCustomAgentsPreloadApi } from './modules/custom-agents-preload';
import { buildConversationAttentionPreloadApi } from './modules/conversation-attention-preload';
import { buildMarkdownRevisionSettingsPreloadApi } from './modules/markdown-revision-settings-preload';
import { buildAgentSkillSetupPreloadApi } from './modules/agent-skill-setup-preload';
import { buildProjectOverviewPreloadApi } from './modules/project-overview-preload';
import { buildWindowPastePreloadApi } from './modules/window-paste-preload';

// 向渲染进程暴露安全的 API（保持 window.electronAPI 的字段与行为不变）
contextBridge.exposeInMainWorld('electronAPI', {
  ...(process.argv.includes(developmentRecording.windowArgument)
    ? { developmentRecording: buildDevelopmentRecordingControl(ipcRenderer) }
    : {}),
  ...(process.argv.includes(PERF_OBSERVABILITY_WINDOW_ARGUMENT)
    ? { perfObservabilityEnabled: true as const }
    : {}),
  ...buildSystemPreloadApi(ipcRenderer),
  ...buildModelsPreloadApi(ipcRenderer),
  ...buildCommandPermissionSettingsPreloadApi(ipcRenderer),
  ...buildCommandRuntimePreloadApi(ipcRenderer),

  // 通用透传（带白名单 gate）
  ...buildCommonIpcApi(ipcRenderer, VALID_CHANNELS),

  // workspace / documents / tools / todo / block-history 等“强类型 IPC”
  ...buildWorkspacePreloadApi(ipcRenderer),
  ...buildTodoPreloadApi(ipcRenderer),
  ...buildBlockHistoryPreloadApi(ipcRenderer),
  ...buildPluginsPreloadApi(ipcRenderer),
  ...buildLocalFileLinksPreload(ipcRenderer, file => webUtils.getPathForFile(file)),
  ...buildConversationFileLinkPreloadApi(ipcRenderer),
  ...buildConversationRunDocumentChangesPreloadApi(ipcRenderer),
  ...buildProjectOverviewPreloadApi(ipcRenderer),
  ...buildWindowPastePreloadApi(ipcRenderer),
  inbox: buildInboxPreloadApi(ipcRenderer),
  scheduledTasks: buildScheduledTasksPreloadApi(ipcRenderer),
  customAgents: buildCustomAgentsPreloadApi(ipcRenderer),
  conversationAttention: buildConversationAttentionPreloadApi(ipcRenderer),
  markdownRevisionSettings: buildMarkdownRevisionSettingsPreloadApi(ipcRenderer),
  agentSkillSetup: buildAgentSkillSetupPreloadApi(ipcRenderer),
});

// 媒体资源 URL 只能由 preload 统一构造，避免渲染层手写 media:// 字符串重新暴露路径边界。
contextBridge.exposeInMainWorld('linnyaMedia', buildMediaUrlPreloadApi(ipcRenderer));

console.log('[Preload] Electron preload script loaded');
