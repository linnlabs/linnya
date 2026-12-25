/**
 * AI 调用边界规则的路径与符号定义。
 *
 * 规则本身由 scripts/guards/model-inference-boundary-guard.ts 执行；这里只保存
 * 合法 owner 与可判定的端点/符号特征，供纯函数分析和测试共用。
 */
export const AI_CALL_RULE_IDS = {
  sdkImport: 'INFERENCE-04',
  unmeteredPort: 'INFERENCE-28',
  uiGenerationRequest: 'INFERENCE-29',
  directProviderFetch: 'INFERENCE-30',
} as const;

export type AiCallBoundaryRuleId =
  | typeof AI_CALL_RULE_IDS.sdkImport
  | typeof AI_CALL_RULE_IDS.unmeteredPort
  | typeof AI_CALL_RULE_IDS.uiGenerationRequest
  | typeof AI_CALL_RULE_IDS.directProviderFetch;

export type AiCallLegacyRuleId =
  | typeof AI_CALL_RULE_IDS.unmeteredPort
  | typeof AI_CALL_RULE_IDS.uiGenerationRequest
  | typeof AI_CALL_RULE_IDS.directProviderFetch;

/** 原始文字端口只允许在统一执行器、推理适配器，以及 Agent 运行时的装配处创建。 */
const TEXT_GENERATION_PORT_OWNERS = [
  'src/app-hosts/linnya/application/one-shot-generation/',
  'src/app-hosts/linnya/adapters/inference/',
  // 多轮 Agent 的 LlmCaller 在这里取得推理端口，用量由 Agent 运行账本记录。
  'src/app-hosts/linnya/adapters/runtime-assembly/graphRuntimeFactory.ts',
] as const;

const RETRIEVAL_PORT_OWNERS = [
  'src/app-hosts/linnya/adapters/inference/',
  // 开发诊断命令只读被诊断的 Workspace，不能往它的用量表里写。它们不进产品构建。
  'packages/plugins/knowledge/dev/diagnostics/',
] as const;

/**
 * 自己不记用量的端口（工厂函数或类名）与允许创建它们的位置。
 * 业务代码只使用宿主交给它的受管端口，对应的 createMetered… 函数不受限制。
 */
export const UNMETERED_PORT_OWNERS: ReadonlyMap<string, readonly string[]> = new Map([
  ['createTextGenerationPort', TEXT_GENERATION_PORT_OWNERS],
  ['createDefaultHostInferencePort', TEXT_GENERATION_PORT_OWNERS],
  ['createEmbeddingPort', RETRIEVAL_PORT_OWNERS],
  ['createRerankingPort', RETRIEVAL_PORT_OWNERS],
  ['createImageGenerationPort', ['src/app-hosts/linnya/adapters/image-generation/']],
  ['createDocumentOcrPort', ['src/app-hosts/linnya/adapters/document-ocr/']],
  ['transcribeWithAiSdk', ['src/app-hosts/linnya/adapters/transcription/']],
]);

/** 界面端一次性生成接口只允许在 @app/model-inference 装配内发起。 */
export const UI_ONE_SHOT_REQUEST_OWNER_DIRECTORY = 'apps/renderer/app/model-inference/';
export const ONE_SHOT_GENERATION_ENDPOINT = '/api/v1/ai/one-shot';
export const ONE_SHOT_GENERATION_PATH_SYMBOL = 'ONE_SHOT_GENERATION_PATH';

/** 界面端 Agent 运行请求的两个正式入口：对话消息，以及不带对话的独立运行（文档审阅）。 */
export const UI_AGENT_RUN_REQUEST_OWNER_FILES: ReadonlySet<string> = new Set([
  'apps/renderer/domains/conversation/services/conversationService.ts',
  'apps/renderer/app/model-inference/orchestration/streamAgentConversation.ts',
]);
export const CONVERSATION_NEXT_ENDPOINT = '/conversation/next';

/** 直接请求供应商模型接口的合法出口实现目录。 */
export const PROVIDER_DIRECT_FETCH_OWNER_DIRECTORIES = [
  'packages/linnkit-provider-ai-sdk/',
  'src/app-hosts/linnya/adapters/inference/',
  'src/app-hosts/linnya/adapters/image-generation/',
  'src/app-hosts/linnya/adapters/document-ocr/',
  'src/app-hosts/linnya/adapters/token-accounting/',
  'src/app-hosts/linnya/adapters/provider-model-discovery/',
  'src/domains/model-catalog/features/model-discovery/',
] as const;

/**
 * 供应商模型接口路径特征。只匹配可唯一识别为模型接口的路径，避免把本地
 * Backend 的 /api/v1/models 等路由误判成供应商请求。
 */
export const PROVIDER_MODEL_ENDPOINT_PATTERN =
  /(?:^|\/)(?:chat\/completions|messages(?:\/|$|[?#:])|responses(?:\/|$|[?#:])|images\/(?:generations|edits)|embeddings(?:\/|$|[?#:])|rerank(?:\/|$|[?#:])|audio\/(?:transcriptions|translations)|multimodal-generation\/generation|tokenizer|api\/(?:tags|show))(?::countTokens)?|:countTokens\b/iu;

/** Provider SDK 只能由 Host AI SDK capability 与正式 adapter package 导入。 */
export const AI_SDK_IMPORT_OWNER_DIRECTORIES = [
  'src/app-hosts/linnya/adapters/inference/capabilities/ai-sdk/',
  'src/app-hosts/linnya/adapters/image-generation/capabilities/ai-sdk/',
  'src/app-hosts/linnya/adapters/transcription/capabilities/ai-sdk/',
  'packages/linnkit-provider-ai-sdk/',
] as const;
