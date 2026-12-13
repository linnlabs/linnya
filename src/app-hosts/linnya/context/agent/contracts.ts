import type { ModelPurposeSnapshot, ScheduledRunBinding } from '@app/schemas';
import type * as contextManager from '@linnlabs/linnkit/context-manager';
import type { AiMessage, ReasoningEffort } from '@linnlabs/linnkit/contracts';
import type { ResearchRunArgs, UserQuoteData } from '@app/schemas';

type AgentProfileRequest = contextManager.agentContracts.AgentProfileRequest;

export const HOST_NOTIFICATION_KIND = 'host-notification';

export interface AgentProjectMetadata {
  id?: string;
  name?: string;
  description?: string;
}

export interface AgentDocumentMetadata {
  id?: string;
  title?: string;
}

export type AgentUserQuote = UserQuoteData;

export interface AgentRecentRejection {
  suggestionText: string;
  userContinuedWith?: string;
}

export type AgentAutocompleteIntentKey =
  | 'continue_paragraph'
  | 'list_next_item'
  | 'bridge_to_suffix_delimiter'
  | 'rewrite_after_large_delete'
  | 'structure_editing';

export interface AgentAutocompleteBehaviorSummary {
  totalEvents: number;
  totalInsertedChars: number;
  totalDeletedChars: number;
  recentDeletedChars?: number;
  hasLargeRecentDelete?: boolean;
  typingSpeedCps?: number;
}

export interface AgentInvokeRequest extends AgentProfileRequest {
  /** Host 首次接纳时从实际 AgentDefinition 冻结，供工具目录和执行授权使用。 */
  callerAgentId?: string;
  allowedSubagentTypes?: readonly string[];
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
  completionLengthHint?: string;
  recentRejections?: AgentRecentRejection[];
  intentKey?: AgentAutocompleteIntentKey;
  intentConfidence?: number;
  intentConstraints?: string[];
  behaviorSummary?: AgentAutocompleteBehaviorSummary;
}
