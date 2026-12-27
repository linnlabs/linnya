import type { InboxSignal } from '@app/schemas/inbox';
import type { TranscriptionProgressPublisher } from '../../../../features/transcription/definitions/transcriptionProgressPublisher';
import type { WorkspaceMutationPublisher } from '../../../../features/workspace/definitions/workspaceMutationPublisher';
import type { RendererPluginPushEnvelope } from '@linnya/plugin-host-contract/backend/pluginRendererPush';
import type { PluginInstallProgressEvent } from '@app/schemas';

/**
 * Backend 只发布已有业务事实，不持有 BrowserWindow/WebContents。App Server adapter
 * 将这些调用编码为 reverse desktop capability，Electron adapter 再投影到现有 IPC。
 */
export interface BackendRendererIntegrationPort {
  readonly publishTranscriptionProgress: TranscriptionProgressPublisher;
  readonly publishWorkspaceMutation: WorkspaceMutationPublisher['publish'];
  publishPluginRendererPush(envelope: RendererPluginPushEnvelope): void;
  publishTodosChanged(projectId: string): void;
  publishPluginsChanged(uninstalledPluginId?: string): void;
  publishPluginDataChanged(pluginId: string): void;
  /** 远程安装进度；只是展示用的过程事实，安装结果仍以 installFromRemote 的返回为准。 */
  publishPluginInstallProgress(event: PluginInstallProgressEvent): void;
  publishModelsChanged(): void;
  /** 运行状态失效信号：不带内容，Renderer 收到后重读 GET /api/v1/conversation/activity。 */
  publishConversationActivityChanged(): void;
  publishInboxChanged(signal: InboxSignal): void;
  /** 跨项目工作台的失效信号。`stepOnly`：只是运行中的工具换了一步，没人在看时不必重读。 */
  publishWorkbenchChanged(stepOnly: boolean): void;
  /** 决策卡失效信号：不带内容，显示卡片的界面各自重读。 */
  publishConversationDecisionsChanged(): void;
  publishScheduledTasksChanged(): void;
  publishCustomAgentsChanged(): void;
}
