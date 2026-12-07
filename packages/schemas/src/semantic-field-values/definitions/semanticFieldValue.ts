/** 第一版字段类型。关系字段随来龙去脉（关系表）一起做，公式与 AI 字段后置。 */
export const SEMANTIC_VALUE_TYPES = [
  'text', 'number', 'date', 'datetime', 'checkbox', 'select', 'multi_select', 'url',
] as const;
export type SemanticValueType = (typeof SEMANTIC_VALUE_TYPES)[number];

/** 插件按存储寻址。结构化存储随对应读写能力启用，基础改型入口只接纳已实现的类型。 */
export type SemanticFieldStorageType = SemanticValueType | 'object_refs' | 'asset_refs' | 'actor' | 'schedule';

/** 存储值：文本、网址、日期、日期时间、单选（选项 ID）为字符串；多选为选项 ID 列表。 */
export type SemanticValue = string | number | boolean | readonly string[];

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
  | 'invalid_definition'
  | 'invalid_query'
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
