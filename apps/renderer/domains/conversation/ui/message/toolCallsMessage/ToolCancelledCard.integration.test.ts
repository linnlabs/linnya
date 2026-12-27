// @vitest-environment jsdom

import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOOL_RUN_CANCELLED_ERROR_CODE, type ConversationToolMessageMetadata } from '@app/schemas';
import { clearRendererPluginRegistryForTest, registerRendererPlugin } from '@/app/plugins/registry';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { createToolCompactStepProjectionPort } from '@/app/plugins/orchestration/createToolCompactStepProjectionPort';
import { createToolPresentationProjectionPort } from '@/app/plugins/orchestration/createToolPresentationProjectionPort';
import { registerWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { CONVERSATION_RENDER_SCOPE_KEY } from '../../../definitions/conversationRenderScope';
import { registerToolCompactStepProjectionPort } from '../../../ports/toolCompactStepProjectionPort';
import { createTestToolMessage } from '../../../testing/functions/createConversationTestMessage';
import { commonToolConfigs } from '../../tools/configs/common';
import { linnyaCommandToolConfigs } from '../../tools/configs/linnyaCommand';
import { webToolConfigs } from '../../tools/configs/web';
import ToolCallsMessage from '../ToolCallsMessage.vue';

// 消息外壳会导入 Workspace gateway；本测试只通过导航 port，不启动 Electron。
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: {} }));

/** 运行内核结算被中止调用时写下的说明，用户不该看到它。 */
const KERNEL_NOTE = 'Tool call was cancelled during execution because the run was aborted.';
let app: App | undefined;
let pinia: Pinia;
let releaseCompactPort: () => void;

async function mount(
  toolName: string,
  args: NonNullable<ConversationToolMessageMetadata['args']>,
  errorCode?: string,
): Promise<HTMLElement> {
  const message = createTestToolMessage({
    content: KERNEL_NOTE,
    metadata: {
      tool_name: toolName, args, status: 'error', error: KERNEL_NOTE,
      ...(errorCode ? { error_code: errorCode } : {}),
    },
  });
  const toolPresentation = createToolPresentationProjectionPort().project({
    sourceToolName: toolName, toolCallId: message.metadata.tool_call_id,
    args, result: { error: KERNEL_NOTE }, status: 'error', phase: 'error',
  });
  const host = document.createElement('div');
  document.body.append(host);
  app = createApp(ToolCallsMessage, { message: { ...message, toolPresentation } });
  app.use(pinia);
  app.provide(CONVERSATION_RENDER_SCOPE_KEY, { conversationId: 'cancelled-tools' });
  app.mount(host);
  await nextTick();
  return host;
}

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  clearRendererPluginRegistryForTest();
  registerRendererPlugin({
    meta: { id: 'cancelled-tools', name: 'Cancelled tools', version: '1', description: 'Cancelled tool fixture', developer: 'Linnya', builtin: true, required: true },
    toolCards: { ...commonToolConfigs, ...webToolConfigs, ...linnyaCommandToolConfigs },
  });
  useEnabledPluginsStore().seedFromRegisteredRendererPlugins();
  releaseCompactPort = registerToolCompactStepProjectionPort(createToolCompactStepProjectionPort());
  registerWorkspaceNavigationPort({
    openWorkspace: async () => true, openEmptyProjectFiles: async () => true, openKnowledgeBase: async () => true,
    openPluginStore: async () => true, openProjectOverview: async () => true, openScheduledTasks: async () => true, openCustomAgents: async () => true, openWorkbench: async () => true, openDocumentTarget: async () => true, openDocumentByNodeType: async () => true,
    openConversation: async () => true, openDocument: async () => true, closeWorkspaceDocument: async () => {},
    toggleWorkspacePanePlacement: () => {}, toggleWorkspaceRightPaneVisibility: () => {},
    returnToWorkspace: async () => true, openDraftConversation: async () => true,
  });
});

afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = '';
  releaseCompactPort();
  clearRendererPluginRegistryForTest();
});

const batchArgs = {
  worker_prompt_key: 'general',
  subruns: ['第一行', '第二行'].map((description, index) => ({
    unit_id: `unit-${index}`, subrun_id: `subrun-${index}`, description, prompt: `填写${description}`,
  })),
};

describe('随运行一起被取消的工具调用', () => {
  it.each([
    ['并行子任务', 'subrun_batch', batchArgs, '并行子任务 · 2 个 · 已取消'],
    ['派出的子任务', 'subagent', { description: '核对来源', prompt: '核对来源' }, '子任务 · 核对来源 · 已取消'],
    ['终端命令', 'linnya_command', { argv: ['slides', 'render', 'deck.js'] }, '运行“linnya slides render deck.js” · 已取消'],
    ['图片搜索', 'image_search', { query: '潮汐' }, '搜索图片 · 已取消'],
    ['研究流程', 'research_run', {}, '研究流程 · 已取消'],
  ])('%s写“已取消”，不写失败，也不露出内核说明', async (_name, toolName, args, expected) => {
    const host = await mount(toolName, args, TOOL_RUN_CANCELLED_ERROR_CODE);
    expect(host.querySelector('.tool-card__name, .tool-inline-line__text')?.textContent?.trim()).toBe(expected);
    expect(host.textContent).not.toMatch(/失败|未完成/);
    expect(host.textContent).not.toContain(KERNEL_NOTE);
    expect(host.querySelector('.tool-error-wrapper, .tool-inline-line--error, .tool-error-card')).toBeNull();
  });

  it('没有取消码的失败仍写“执行失败”并给出原因', async () => {
    const host = await mount('subrun_batch', batchArgs);
    expect(host.querySelector('.tool-card__name')?.textContent).toContain('并行子任务 · 2 个 · 执行失败');
    expect(host.querySelector('.tool-error-card')?.textContent).toContain(KERNEL_NOTE);
  });
});
