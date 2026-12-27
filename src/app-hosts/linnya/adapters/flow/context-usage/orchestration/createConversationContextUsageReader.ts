import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { isRetiredDeepResearchAgentId, type ConversationContextUsage } from '@app/schemas';
import type { agentTools } from '@linnlabs/linnkit/context-manager';
import type { RuntimeEvent } from '@linnlabs/linnkit/contracts';
import { graph, type ToolRuntimePort } from '@linnlabs/linnkit/runtime-kernel';
import { createDefaultGraphExecutorContextBuilder } from 'src/app-hosts/linnya/adapters/context-injection/defaultGraphExecutorContextBuilder';
import { defaultImageInputProcessingProfileRegistry } from 'src/app-hosts/linnya/adapters/llm-input-materialization';
import { defaultTokenizerPort } from 'src/app-hosts/linnya/adapters/runtime-assembly/defaultTokenizerPort';
import { modelCatalog } from 'src/domains/model-catalog';
import { AgentRequestAdmissionError } from 'src/app-hosts/linnya/agent-registry/agentRequestAdmissionError';
import { resolveAgentRequestAdmission } from 'src/app-hosts/linnya/agent-registry/resolveAgentRequestAdmission';
import type { AgentInvokeRequest } from 'src/app-hosts/linnya/context/agent/contracts';
import type { ConversationListItem } from '../../../persistence/event-store/event-store.interface';
import { HistoryBuilder } from '../../flow.history-builder.service';
import { findConversationAgentPromptKey } from '../../functions/admitConversationAgentChoice';
import type { ProjectMetadataReader } from '../../definitions/projectMetadataReader';
import { projectContextEstimate } from '../functions/projectContextEstimate';

interface ContextUsageReaderDependencies {
  readMetadata(conversationId: string): Promise<ConversationListItem | null>;
  readHistory(conversationId: string): Promise<RuntimeEvent[]>;
  readonly readProjectMetadata: ProjectMetadataReader;
  readonly toolRuntime: Pick<ToolRuntimePort, 'getToolSchemas'>;
  readonly toolManager?: agentTools.ToolManager;
}

/**
 * 下一次运行要先经过 Agent 自己的接纳规则（例如研究的开放范围）。估算与正式运行共用它，
 * 只是用户消息尚未写出；被接纳规则拒绝时没有可估算的请求，历史照常打开。
 */
function admitNextRequest(
  request: AgentInvokeRequest,
  history: readonly RuntimeEvent[],
): AgentInvokeRequest | null {
  try {
    return resolveAgentRequestAdmission(request, { history, contextEstimate: true });
  } catch (error) {
    if (error instanceof AgentRequestAdmissionError) return null;
    throw error;
  }
}

export function createConversationContextUsageReader(dependencies: ContextUsageReaderDependencies) {
  // 只复用本地上下文准备，不注册 run，不安装远端计数器，也不执行 Agent 请求增强器。
  const builder = createDefaultGraphExecutorContextBuilder({
    tokenizer: defaultTokenizerPort,
    // 上万条消息的历史逐条估算仍要十几毫秒，后台用量估算给其他请求让路。
    yieldDuringTokenization: () => yieldToEventLoop(),
    toolManager: dependencies.toolManager,
    imageInputEstimator: defaultImageInputProcessingProfileRegistry,
  });
  let latest: { key: string; usage: Promise<ConversationContextUsage | null> } | undefined;

  async function estimate(
    metadata: ConversationListItem,
    project: AgentInvokeRequest['project_metadata'],
    modelId: string,
    promptKey: string | undefined,
  ) {
    // 历史窗口读请求可以先处理，避免本地分词占住打开对话时的第一批 I/O。
    await yieldToEventLoop();
    const conversationId = metadata.conversation_id;
    const history = await dependencies.readHistory(conversationId);
    const request = admitNextRequest(
      {
        ...HistoryBuilder.buildForContextEstimate(conversationId, { model_id: modelId, promptKey }),
        project_metadata: project,
      },
      history,
    );
    if (!request) return null;
    // 读库校验和组装上下文都需要同步计算，分开执行，避免叠成一次长停顿。
    await yieldToEventLoop();
    const tools = request.enableTools === false ? [] : dependencies.toolRuntime.getToolSchemas({
      toolNames: request.availableTools,
      invocation: request,
    }).map(({ function: { name, description, parameters } }) => ({ name, description, parameters }));
    const localToolTokens = tools.length === 0 ? 0
      : defaultTokenizerPort.estimateText(JSON.stringify({ tools, tool_choice: 'auto' }), modelId);
    // 与正式运行读取同一份历史，用同一系数，打开对话看到的用量才接得上刚结束的那次回复。
    const calibrationCoefficient = graph.readPromptUsageCoefficient({ modelId, history });
    const context = await builder.build({
      request, history, modelId, calibrationCoefficient,
      toolDefinitionTokens: Math.ceil(localToolTokens * (calibrationCoefficient ?? 1)),
    });
    return projectContextEstimate(modelId, context);
  }

  return async (conversationId: string, modelId: string): Promise<ConversationContextUsage | null> => {
    const model = modelCatalog.getModel(modelId);
    if (!model?.inference_route) return null;
    const metadata = await dependencies.readMetadata(conversationId);
    if (!metadata) return null;
    // 退役 Agent 不再接收新运行，没有可估算的下一次请求；历史照常打开。
    if (metadata.selected_agent_id && isRetiredDeepResearchAgentId(metadata.selected_agent_id)) {
      return null;
    }
    // 选中的 Agent 未注册或所属插件已停用：发送会被拒绝，同样没有下一次请求。
    // 返回空值让用量环隐藏，输入框的“Agent 已不可用”提示照旧；不能报 500 让前端反复重试。
    const promptKey = metadata.selected_agent_id
      ? findConversationAgentPromptKey(metadata.selected_agent_id)
      : undefined;
    if (metadata.selected_agent_id && promptKey === undefined) return null;
    // 与正式运行读同一份项目信息；放进键里，改了项目名称或描述后重新估算。
    const project = metadata.project_id
      ? (await dependencies.readProjectMetadata(metadata.project_id)) ?? { id: metadata.project_id }
      : undefined;
    // 只保留最近一次估算。外部运行和截断改变持久化统计，历史翻页不会改变它们。
    const key = JSON.stringify([
      conversationId, metadata.created_at, metadata.last_event_at, metadata.total_events,
      project, metadata.selected_agent_id, modelId, model.inference_route,
    ]);
    if (latest?.key === key) return latest.usage;
    const entry = { key, usage: estimate(metadata, project, modelId, promptKey) };
    latest = entry;
    try {
      return await entry.usage;
    } catch (error) {
      if (latest === entry) latest = undefined;
      throw error;
    }
  };
}
