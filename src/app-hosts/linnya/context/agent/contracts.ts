import type { ModelPurposeSnapshot, ScheduledRunBinding } from '@app/schemas';
import type * as contextManager from '@linnlabs/linnkit/context-manager';
import type { AiMessage, ReasoningEffort } from '@linnlabs/linnkit/contracts';
import type { MentionedAgent, ResearchRunArgs, UserQuoteData } from '@app/schemas';

type AgentProfileRequest = contextManager.agentContracts.AgentProfileRequest;

export interface AgentProjectMetadata {
  id?: string;
  name?: string;
  description?: string;
  /** 只由后台按项目编号读出；客户端请求的合同里没有这一项。 */
  localFolder?: { path: string; available: boolean };
}

export interface AgentDocumentMetadata {
  id?: string;
  title?: string;
}

export type AgentUserQuote = UserQuoteData;

/** 用户创建的 Agent 可作为本次运行的帮忙候选；promptKey 是带版本的 helper 路由键。 */
export interface CallableAgent {
  readonly agentId: string;
  readonly name: string;
  readonly description: string;
  readonly promptKey: string;
}

export interface AgentInvokeRequest extends AgentProfileRequest {
  /** Host 首次接纳时从实际 AgentDefinition 冻结，供工具目录和执行授权使用。 */
  callerAgentId?: string;
  allowedSubagentTypes?: readonly string[];
  /** 首次接纳时冻结的帮忙候选；工具说明和执行都只认这份名单，子运行不继承。 */
  callableAgents?: readonly CallableAgent[];
  /** 工具侧 Skill 名单；按当前 Agent 定义冻结，子运行用自身定义，不继承父级。 */
  allowedSkills?: readonly string[];
  /** 工具已解析的原始交接，不从 description + prompt 的自然语言中反推。 */
  delegation?: { type: string; description: string; prompt: string };
  /** Host 首次接纳时物化的系统提示；续跑不得重新渲染动态时间或 Skill catalog。 */
  frozenSystemPrompt?: string;
  scheduledRun?: ScheduledRunBinding & { started_at: number };
  /** 首次接纳的研究范围；与原 query 分开保存，恢复沿用原 descriptor。 */
  researchScope?: ResearchRunArgs;
  model_id?: string;
  imageGenerationModelId?: string;
  modelPurposeSnapshot?: ModelPurposeSnapshot;
  context_before?: string;
  context_after?: string;
  currentBlockContent?: string;
  document_fragment?: string;
  current_paragraph?: string;
  document_title?: string;
  document_toc?: string;
  document_list?: string;
  knowledgeBaseId?: string;
  maxSteps?: number;
  enableTools?: boolean;
  conversationHistory?: AiMessage[];
  /** 用户选择的思考努力程度；null/undefined 表示走模型默认 */
  reasoning_effort?: ReasoningEffort | null;
  project_metadata?: AgentProjectMetadata;
  document_metadata?: AgentDocumentMetadata;
  user_quote?: AgentUserQuote;
  /** 用户在这条消息里点名的 Agent，名字是发送时的；随运行描述冻结。 */
  mentionedAgents?: readonly MentionedAgent[];
  /** 用户消息原文，不含 local_time / user_request 包装；只在有点名时填，交给被点名的 Agent。 */
  rawUserContent?: string;
  injected_context?: string;
  review_run_id?: string;
  agent_id?: string;
  chunk_index?: number;
  total_chunks?: number;
  review_background?: string;
  review_goal?: string;
  agent_name?: string;
  agent_system_prompt?: string;
  agent_knowledge?: string;
}
