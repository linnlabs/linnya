/**
 * @file AutocompleteAiService.ts
 * @description AI 请求服务
 *
 * 职责：
 * - 收集上下文
 * - 通过 @app/model-inference 发起一次性自动补全请求
 * - 返回补全文本
 */

import type { Editor } from '@tiptap/vue-3';
import { PromptKeys, type OneShotInput } from '@app/schemas';
import { runOneShot } from '@app/model-inference';
import { getAutocompleteStructuredContext } from '../config/contextConfig';
import type { RejectionForApi } from '../types';
import type { IntentPrediction } from './IntentPredictor';

/**
 * 行为摘要（传递给后端的结构化数据）
 */
export interface BehaviorSummaryForApi {
  /** 总事件数 */
  totalEvents: number;
  /** 总插入字符数 */
  totalInsertedChars: number;
  /** 总删除字符数 */
  totalDeletedChars: number;
  /** 删除字符数（最近 60 秒） */
  recentDeletedChars?: number;
  /** 是否有大段删除 */
  hasLargeRecentDelete?: boolean;
  /** 打字速度（字符/秒） */
  typingSpeedCps?: number;
}

export interface AutocompleteRequestParams {
  /** 补全长度提示 */
  completionLengthHint: string;
  /** 拒绝反馈列表 */
  recentRejections: RejectionForApi[];
  /** 意图预测结果（可选） */
  intentPrediction?: IntentPrediction;
  /** 行为摘要（可选） */
  behaviorSummary?: BehaviorSummaryForApi;
}

export interface AutocompleteResponse {
  /** 生成的补全文本 */
  generatedText: string;
}

export class AutocompleteAiService {
  /**
   * 请求 AI 生成补全建议
   * @param editor Tiptap 编辑器实例
   * @param params 请求参数
   * @param signal AbortSignal 用于取消请求
   * @returns 生成的补全文本
   */
  static async requestSuggestion(
    editor: Editor,
    params: AutocompleteRequestParams,
    signal: AbortSignal,
  ): Promise<AutocompleteResponse> {
    // 1. 收集上下文
    const { context_before: contextBefore, context_after: contextAfter } =
      await getAutocompleteStructuredContext(editor);

    // 2. 组装一次性调用的结构化数据；模型与提示词由统一入口与后端用途定义负责。
    const input: OneShotInput<typeof PromptKeys.AUTOCOMPLETE> = {
      contextBefore: contextBefore ?? '',
      contextAfter: contextAfter ?? '',
      completionLengthHint: params.completionLengthHint,
      ...(params.recentRejections.length > 0
        ? {
            recentRejections: params.recentRejections.map(rejection => ({
              suggestionText: rejection.suggestionText,
              ...(rejection.userContinuedWith !== undefined
                ? { userContinuedWith: rejection.userContinuedWith }
                : {}),
            })),
          }
        : {}),
      ...(params.intentPrediction
        ? {
            intent: {
              key: params.intentPrediction.intent,
              confidence: params.intentPrediction.confidence,
              ...(params.intentPrediction.policy.constraints
                && params.intentPrediction.policy.constraints.length > 0
                ? { constraints: params.intentPrediction.policy.constraints }
                : {}),
            },
          }
        : {}),
      ...(params.behaviorSummary
        ? {
            behaviorSummary: {
              totalEvents: params.behaviorSummary.totalEvents,
              totalInsertedChars: params.behaviorSummary.totalInsertedChars,
              totalDeletedChars: params.behaviorSummary.totalDeletedChars,
              ...(params.behaviorSummary.recentDeletedChars !== undefined
                ? { recentDeletedChars: params.behaviorSummary.recentDeletedChars }
                : {}),
              ...(params.behaviorSummary.hasLargeRecentDelete !== undefined
                ? { hasLargeRecentDelete: params.behaviorSummary.hasLargeRecentDelete }
                : {}),
              ...(params.behaviorSummary.typingSpeedCps !== undefined
                ? { typingSpeedCps: params.behaviorSummary.typingSpeedCps }
                : {}),
            },
          }
        : {}),
    };

    // 3. 调用一次性 AI 入口
    const generatedText = await runOneShot(PromptKeys.AUTOCOMPLETE, input, { signal });

    // 4. 返回按用途整理后的结果
    return { generatedText };
  }

  /**
   * 验证上下文是否足够
   * @param editor Tiptap 编辑器实例
   * @param minLength 最小上下文长度
   * @returns 是否有效
   */
  static async validateContext(editor: Editor, minLength: number): Promise<boolean> {
    const { context_before: contextBefore } = await getAutocompleteStructuredContext(editor);
    return !!(contextBefore && contextBefore.trim().length >= minLength);
  }
}
