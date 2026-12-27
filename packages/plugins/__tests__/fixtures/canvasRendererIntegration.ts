import { vi } from 'vitest';
import type { BackendRendererIntegrationPort } from 'src/app-hosts/linnya/desktop-capabilities';

// 画布各条写入链只观察提交后的插件推送，共用同一份宿主通知合同以免各自漏掉新通道。
export function canvasRendererIntegration(
  publishPluginRendererPush: BackendRendererIntegrationPort['publishPluginRendererPush'] = vi.fn(),
): BackendRendererIntegrationPort {
  return {
    publishPluginRendererPush,
    publishTranscriptionProgress: vi.fn(),
    publishWorkspaceMutation: vi.fn(),
    publishTodosChanged: vi.fn(),
    publishModelsChanged: vi.fn(),
    publishConversationActivityChanged: vi.fn(),
    publishWorkbenchChanged: vi.fn(),
    publishConversationDecisionsChanged: vi.fn(),
    publishPluginsChanged: vi.fn(),
    publishPluginDataChanged: vi.fn(),
    publishPluginInstallProgress: vi.fn(),
    publishInboxChanged: vi.fn(),
    publishScheduledTasksChanged: vi.fn(),
  publishCustomAgentsChanged: vi.fn(),
  };
}
