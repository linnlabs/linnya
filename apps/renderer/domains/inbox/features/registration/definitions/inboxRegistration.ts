import type { DataEntryResult } from '@app/schemas/data-entry';
import type {
  InboxAutomationResponse,
  InboxField,
  InboxRule,
  InboxWork,
} from '@app/schemas/inbox';

/** 由页面装配层传入的最小项目选项，避免本特性直接依赖 workspace domain。 */
export interface InboxRegistrationProjectOption {
  readonly id: string;
  readonly name: string;
}

/** 徽标与提示条共用的语义色调，避免样式硬编码颜色。 */
export type InboxRegistrationTone = 'neutral' | 'accent' | 'progress' | 'success' | 'warning' | 'error' | 'muted';

/** 所有可映射到目标列的来件字段，与 `@app/schemas/inbox` 保持一致。 */
export const INBOX_REGISTRATION_FIELDS: readonly InboxField[] = [
  'title',
  'summary',
  'sender',
  'occurred_at',
  'url',
  'source',
  'external_id',
  'id',
];

/** 单条规则允许的字段映射数量上限，与后端 schema 保持一致。 */
export const INBOX_REGISTRATION_MAX_MAPPINGS = 24;

/** 文本类标识与列名的最大长度，与后端 schema 保持一致。 */
export const INBOX_REGISTRATION_MAX_ID_LENGTH = 256;

/** 选择样本原件时的单页读取条数。 */
export const INBOX_REGISTRATION_SAMPLE_PAGE_LIMIT = 50;

/** 表单中的单行字段到列映射草稿。 */
export interface InboxRegistrationMappingDraft {
  readonly key: number;
  readonly from: InboxField;
  readonly to: string;
}

/** 新建草稿表单的输入状态。source 与 account 必须由样本原件决定，不在此处手填。 */
export interface InboxRegistrationDraftForm {
  readonly name: string;
  readonly pluginId: string;
  readonly targetId: string;
  readonly ruleId: string;
  readonly mappings: readonly InboxRegistrationMappingDraft[];
}

/** 后端自动化接口的正式错误码。 */
export type InboxRegistrationErrorCode = Extract<InboxAutomationResponse, { readonly kind: 'error' }>['code'];

/**
 * 单次预览的不可变快照。
 * 启用时必须原样提交本次预览的 binding、样本 itemId 与规则版本；
 * 一旦切换项目、规则、版本或样本，快照立即作废。
 */
export interface InboxRegistrationPreviewSnapshot {
  readonly projectId: string;
  readonly subscriptionId: string;
  readonly version: number;
  readonly itemId: string;
  readonly binding: string | null;
  readonly alsoDelivers: boolean;
  readonly result: DataEntryResult;
}

/** 单条运行记录允许执行的动作集合。 */
export type InboxRegistrationWorkAction = 'check' | 'retry' | 'verify' | 'dismiss';

/** 控制器异步操作的结果反馈，用于弹窗或页面展示明确错误与冲突状态。 */
export interface InboxRegistrationActionOutcome {
  readonly ok: boolean;
  readonly error?: string;
  readonly conflict?: boolean;
  readonly rule?: InboxRule;
  readonly work?: InboxWork;
  readonly preview?: InboxRegistrationPreviewSnapshot;
}
