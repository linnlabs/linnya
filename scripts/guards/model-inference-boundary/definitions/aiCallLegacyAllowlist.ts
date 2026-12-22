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
    file: 'src/electron-main/routes/ollamaRouter.ts',
    rule: 'INFERENCE-30',
    count: 1,
    reason: '设置页 Ollama 模型列表仍由 Main 路由直接代理请求供应商 /api/tags。',
    destination: '后续批次改走统一 provider model discovery 出口。',
  },
];
