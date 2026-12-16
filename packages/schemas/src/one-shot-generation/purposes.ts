import * as z from 'zod';
import { PromptKeys } from '../agent-config/index';

/**
 * 一次性 AI 调用的用途清单。
 *
 * 一次性调用是一问一答：不带工具、不读对话历史、不登记对话运行。需要工具、多轮或继续执行的任务是 Agent，
 * 登记在 agent-registry，不进这份清单。用途键沿用既有 PromptKeys 的字符串，用户已保存的模型选择因此继续有效。
 */
export const ONE_SHOT_PURPOSES = [
  PromptKeys.AUTOCOMPLETE,
  PromptKeys.WRITING,
  PromptKeys.TRANSLATION,
  PromptKeys.AUDIO_SUMMARY,
  PromptKeys.CONVERSATION_TITLE,
] as const;

export type OneShotPurpose = (typeof ONE_SHOT_PURPOSES)[number];

/** 用户没有为用途单独选模型时怎么办：沿用对话主模型，或要求先为该用途选定模型。 */
export type OneShotModelDefault = 'primary_model' | 'dedicated_model';

/** 思考强度：沿用主模型当前档位，或取所选模型支持的最低档（短输出、不值得等待思考的用途）。 */
export type OneShotReasoningPolicy = 'follow_primary' | 'lowest_supported';

export interface OneShotModelSettings {
  readonly modelDefault: OneShotModelDefault;
  readonly reasoning: OneShotReasoningPolicy;
}

/** 每种用途的模型配置规则。用户选了哪个模型属于 model-configuration 的状态，不写在这里。 */
export const ONE_SHOT_MODEL_SETTINGS = {
  [PromptKeys.AUTOCOMPLETE]: { modelDefault: 'dedicated_model', reasoning: 'follow_primary' },
  [PromptKeys.WRITING]: { modelDefault: 'primary_model', reasoning: 'follow_primary' },
  [PromptKeys.TRANSLATION]: { modelDefault: 'dedicated_model', reasoning: 'follow_primary' },
  [PromptKeys.AUDIO_SUMMARY]: { modelDefault: 'primary_model', reasoning: 'follow_primary' },
  [PromptKeys.CONVERSATION_TITLE]: { modelDefault: 'primary_model', reasoning: 'lowest_supported' },
} as const satisfies Record<OneShotPurpose, OneShotModelSettings>;

/**
 * 各用途的输入只含数据，不含提示词：固定说明与标签拼装由 Host 的用途定义负责，调用方不能传系统提示词。
 * 写作的 instruction 是用户在输入条里写的要求，属于用户数据。
 */
export const ONE_SHOT_INPUT_SCHEMAS = {
  [PromptKeys.AUTOCOMPLETE]: z.strictObject({
    contextBefore: z.string(),
    contextAfter: z.string(),
    completionLengthHint: z.string().min(1),
    recentRejections: z.array(z.strictObject({
      suggestionText: z.string(),
      userContinuedWith: z.string().optional(),
    })).optional(),
    intent: z.strictObject({
      key: z.enum([
        'continue_paragraph',
        'list_next_item',
        'bridge_to_suffix_delimiter',
        'rewrite_after_large_delete',
        'structure_editing',
      ]),
      confidence: z.number(),
      constraints: z.array(z.string()).optional(),
    }).optional(),
    behaviorSummary: z.strictObject({
      totalEvents: z.number(),
      totalInsertedChars: z.number(),
      totalDeletedChars: z.number(),
      recentDeletedChars: z.number().optional(),
      hasLargeRecentDelete: z.boolean().optional(),
      typingSpeedCps: z.number().optional(),
    }).optional(),
  }),
  [PromptKeys.WRITING]: z.strictObject({
    instruction: z.string().trim().min(1),
    contextBefore: z.string(),
    contextAfter: z.string(),
  }),
  [PromptKeys.TRANSLATION]: z.strictObject({
    text: z.string().trim().min(1),
    targetLanguage: z.string().trim().min(1),
    /** 专有词表：原文 → 指定译法。 */
    glossary: z.record(z.string(), z.string()).optional(),
  }),
  [PromptKeys.AUDIO_SUMMARY]: z.strictObject({
    transcript: z.string().trim().min(1),
    userNotes: z.string().optional(),
  }),
  [PromptKeys.CONVERSATION_TITLE]: z.strictObject({
    userText: z.string().trim().min(1),
  }),
} as const satisfies Record<OneShotPurpose, z.ZodType>;

export type OneShotInput<P extends OneShotPurpose> = z.infer<(typeof ONE_SHOT_INPUT_SCHEMAS)[P]>;
