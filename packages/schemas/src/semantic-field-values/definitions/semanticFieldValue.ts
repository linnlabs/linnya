import type { StructuredSemanticValue } from './structuredSemanticValue';

export const SEMANTIC_VALUE_TYPES = [
  'text', 'number', 'date', 'datetime', 'checkbox', 'select', 'multi_select', 'url', 'object_refs', 'asset_refs', 'file_links', 'actor', 'schedule',
] as const;
export type SemanticValueType = (typeof SEMANTIC_VALUE_TYPES)[number];

export type SemanticFieldStorageType = SemanticValueType;

/**
 * 只由宿主写值的记录字段（系统列）和它们各自的存储。人、Agent 和插件都不能写。
 * - `sequence`：新增记录时分配的编号，之后不变。
 * - `created_time`：新增记录的时刻，之后不变。
 * - `modified_time`、`modified_by`：这条记录最近一次有非系统字段的值改变的时刻和执行者。
 *   移动、领取、回收、恢复和结构改动（改名、改选项、改类型）都不算。
 */
export const SEMANTIC_GENERATED_STORAGE = {
  sequence: 'number',
  created_time: 'datetime',
  modified_time: 'datetime',
  modified_by: 'actor',
} as const satisfies Record<string, SemanticValueType>;
export type SemanticGeneratedKind = keyof typeof SEMANTIC_GENERATED_STORAGE;
export const SEMANTIC_GENERATED_KINDS = [
  'sequence', 'created_time', 'modified_time', 'modified_by',
] as const satisfies readonly SemanticGeneratedKind[];

export type SemanticValue = string | number | boolean | readonly string[] | StructuredSemanticValue;
/** 只在数字改成文字时使用。预览与确认必须按同一规则生成文字，不接收对象身份。 */
export type SemanticNumberToText = (value: number) => string;

export interface SemanticCreator {
  readonly kind: 'user' | 'run' | 'subrun' | 'plugin' | 'external' | 'automation';
  readonly conversationId: string | null;
  readonly agentId: string | null;
  readonly rootAgentId: string | null;
}

/** 选项只记类别和内容色相。类别的业务规则与色相的具体色值由各自 owner 解释。 */
export const SEMANTIC_OPTION_CATEGORIES = ['todo', 'doing', 'review', 'done', 'canceled'] as const;
export const SEMANTIC_OPTION_COLORS = [
  'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red', 'indigo', 'teal', 'mint', 'slate', 'lime', 'crimson',
] as const;
export interface SemanticOptionAppearance {
  readonly category?: (typeof SEMANTIC_OPTION_CATEGORIES)[number] | null;
  readonly color?: (typeof SEMANTIC_OPTION_COLORS)[number] | null;
}
export interface SemanticSelectOption extends SemanticOptionAppearance {
  readonly id: string;
  readonly name: string;
}

export interface SemanticPropertyDefinition {
  readonly id: string;
  readonly name: string;
  readonly valueType: SemanticValueType;
  readonly options: readonly SemanticSelectOption[];
  /** 有值时是系统列，见 {@link SEMANTIC_GENERATED_STORAGE}；显示格式由消费方决定。 */
  readonly generated?: SemanticGeneratedKind;
  readonly targetTagId?: string;
  readonly createdBy?: SemanticCreator;
  /** 以稳定选项 ID 查创建者，改名、排序和撤回沿用同一身份。 */
  readonly optionCreators?: Readonly<Record<string, SemanticCreator>>;
  /** 插件声明的字段带命名空间（如 `slides.pageCount`），只由该插件写入。 */
  readonly ownerPluginId: string | null;
  readonly createdAt: number;
}

export type SemanticLayerErrorCode =
  | 'invalid_name'
  | 'name_conflict'
  | 'similar_name'
  | 'reserved_name'
  | 'unknown_tag'
  | 'unknown_property'
  | 'field_not_available'
  | 'readonly_property'
  | 'invalid_value'
  | 'unique_conflict'
  | 'duplicate_values'
  | 'unique_unsupported'
  | 'invalid_definition'
  | 'invalid_query'
  | 'claim_revoked'
  | 'revision_conflict'
  | 'object_not_found'
  | 'outside_project'
  | 'unsupported_kind'
  | 'change_not_found'
  | 'undo_conflict'
  | 'already_undone';

export class SemanticLayerError extends Error {
  constructor(
    readonly code: SemanticLayerErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>
  ) {
    super(message);
    this.name = 'SemanticLayerError';
  }
}
