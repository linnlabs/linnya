import type { AiCallLegacyRuleId } from './aiCallBoundaryRules';

/**
 * AI 调用边界门禁的存量名单（INFERENCE-28/29/30）。
 *
 * 每条按文件与规则记录当前命中次数，只允许减少：名单外新增会失败；
 * 文件删除、命中归零、命中减少但未收紧 count 或该文件不再命中，都会失败并提示
 * 更新或删除该条。规范见 docs/development/ai-calls.md 第 6 节。
 */
export interface AiCallLegacyAllowlistEntry {
  readonly file: string;
  readonly rule: AiCallLegacyRuleId;
  readonly count: number;
  /** 为什么迁移期间暂时保留。 */
  readonly reason: string;
  /** 后续去向，避免存量被当成新的合法入口。 */
  readonly destination: string;
}

export const AI_CALL_LEGACY_ALLOWLIST: readonly AiCallLegacyAllowlistEntry[] = [
  {
    file: 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerPluginInvokeRequest.ts',
    rule: 'INFERENCE-28',
    count: 2,
    reason: '插件生成装配仍直接取得 Host canonical port 与文字生成端口。',
    destination: '后续批次改走一次性执行器或由插件推理装配统一提供文字端口。',
  },
  {
    file: 'src/app-hosts/linnya/application/plugin-generation/orchestration/executePluginGeneration.ts',
    rule: 'INFERENCE-28',
    count: 1,
    reason: '插件生成确认流程仍直接调用注入的 TextGenerationPort。',
    destination: '后续批次改走一次性生成入口，复用用途登记、重试与用量记录。',
  },
  {
    file: 'packages/plugins/knowledge/src/backend/graph/application/graphExtractionService.ts',
    rule: 'INFERENCE-28',
    count: 1,
    reason: '知识图谱抽取仍直接调用注入的 TextGenerationPort。',
    destination: '后续批次接入一次性生成入口或由 Host 提供受管的抽取能力。',
  },
  {
    file: 'packages/plugins/knowledge/src/backend/runtime/orchestration/scopeKnowledgeInference.ts',
    rule: 'INFERENCE-28',
    count: 1,
    reason: '知识库推理作用域包装层仍在转发文字生成端口调用。',
    destination: '后续批次随知识库改走一次性入口或统一推理作用域时一并迁移。',
  },
  {
    file: 'src/features/parsers/imageParser.ts',
    rule: 'INFERENCE-28',
    count: 1,
    reason: '图片解析仍直接调用注入的 TextGenerationPort 生成图像描述。',
    destination: '后续批次改走一次性生成入口，统一用途、重试与用量记录。',
  },
  {
    file: 'src/features/parsers/pdfParser/strategies/VisionRecognitionStrategy.ts',
    rule: 'INFERENCE-28',
    count: 1,
    reason: 'PDF 视觉识别兜底路径仍直接调用注入的 TextGenerationPort。',
    destination: '后续批次改走一次性生成入口，统一用途、重试与用量记录。',
  },
  {
    file: 'apps/renderer/app/model-inference/orchestration/unifiedApiService.js',
    rule: 'INFERENCE-29',
    count: 1,
    reason: '编辑器既有生成入口仍通过 /api/v1/conversation/next 发起一次性生成请求。',
    destination: '后续批次改用 ONE_SHOT_GENERATION_PATH 向 /api/v1/ai/one-shot 发送。',
  },
  {
    file: 'src/electron-main/routes/ollamaRouter.ts',
    rule: 'INFERENCE-30',
    count: 1,
    reason: '设置页 Ollama 模型列表仍由 Main 路由直接代理请求供应商 /api/tags。',
    destination: '后续批次改走统一 provider model discovery 出口。',
  },
];
