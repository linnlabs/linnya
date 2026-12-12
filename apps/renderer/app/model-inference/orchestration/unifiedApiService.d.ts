import type { ConversationOptions } from '@app/schemas';

export interface GenerateTextRequestParams {
  prompt: string;
  prompt_key?: string;
  /** null 与未传都表示使用当前模型；实现会在请求体中省略空值。 */
  model_id?: string | null;
  context_before?: string | null;
  context_after?: string | null;
  current_block_content?: string | null;
  document_fragment?: string | null;
  conversationId?: string;
  turn_id?: string;
  fences?: Array<{
    kind: string;
    content: string;
    attrs?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
  }>;
  conversationHistory?: unknown[];
  mode?: 'chat' | 'agent';
  persist?: boolean;
  history_mode?: 'isolated';
  run_lane?: 'foreground' | 'auxiliary';
  event_visibility?: 'conversation' | 'none';
  review_run_id?: string;
  agent_id?: string;
  chunk_index?: number;
  total_chunks?: number;
  review_background?: string;
  review_goal?: string;
  enableTools?: boolean;
  availableTools?: string[];
  completion_length_hint?: string;
  recent_rejections?: ConversationOptions['recent_rejections'];
  behavior_summary?: ConversationOptions['behavior_summary'];
  intent_key?: ConversationOptions['intent_key'];
  intent_confidence?: number;
  intent_constraints?: string[];
  /** 思考努力程度（统一语义）；未传时从 modelsStore.primaryReasoningEffort 读取 */
  reasoning_effort?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
}

export interface GenerateTextResponse {
  generated_text: string;
}

export interface GenerateTextStreamCallbacks {
  onOpen?: () => void;
  onTextChunk?: (chunk: string) => void;
  /** 模型重试撤回了已发出的正文：丢掉此前收到的分片，之后的分片从头开始。 */
  onTextReset?: () => void;
  onThought?: (eventData: unknown) => void;
  onSummarizationStart?: (eventData: unknown) => void;
  onSummarizationEnd?: (eventData: unknown) => void;
  onError?: (error: Error) => void;
  onStreamEnd?: (eventData?: unknown) => void;
}

export function generateText(
  requestParams: GenerateTextRequestParams,
  signal?: AbortSignal | null,
): Promise<GenerateTextResponse>;

export function generateTextStream(
  requestParams: GenerateTextRequestParams,
  callbacks?: GenerateTextStreamCallbacks,
  signal?: AbortSignal | null,
): Promise<void>;
