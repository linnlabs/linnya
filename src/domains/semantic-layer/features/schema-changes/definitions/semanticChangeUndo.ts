import type { SemanticObjectKind, SemanticSelectOption, SemanticValue, SemanticValueType } from '../../../definitions/semanticLayer';

interface TaggedObject { readonly kind: SemanticObjectKind; readonly id: string; readonly createdAt: number }
export interface ValueBefore { readonly kind: SemanticObjectKind; readonly id: string; readonly before: SemanticValue }
/** 旧批次只保存 before；新批次保存实际写入值，避免撤回时依赖当时的时区或转换规则。 */
export interface ObjectValueChange extends ValueBefore { readonly after?: SemanticValue | null }
/** 标签字段默认值的改前、改后；`null` 表示没有默认值。撤回时只在当前仍是 after 时改回 before。 */
export interface DefaultChange { readonly tagId: string; readonly before: SemanticValue; readonly after: SemanticValue | null }
/** 撤回改类型、改选项时，不在差量里的值与默认值按回退后的定义整理掉的部分；旧值另在对象版本里。 */
export interface RevertAdjustments { readonly values: readonly ValueBefore[]; readonly defaults: readonly DefaultChange[] }

/** 撤回所需的差量，按种类各一种形状；仅语义层的结构改动存储读写。 */
export type UndoData =
  | { readonly kind: 'rename_tag'; readonly tagId: string; readonly from: string; readonly to: string }
  | {
    readonly kind: 'merge_tags'; readonly sourceId: string; readonly targetId: string;
    readonly objects: readonly (TaggedObject & { readonly hadTarget: boolean })[];
    readonly addedFields: readonly string[];
  }
  | { readonly kind: 'delete_tag'; readonly tagId: string; readonly objects: readonly TaggedObject[] }
  | { readonly kind: 'rename_property'; readonly propertyId: string; readonly from: string; readonly to: string }
  | { readonly kind: 'delete_property'; readonly propertyId: string }
  | {
    readonly kind: 'change_property_type'; readonly propertyId: string;
    readonly from: { readonly valueType: SemanticValueType; readonly options: readonly SemanticSelectOption[]; readonly targetTagId?: string };
    /** targetTagId 记改后实际写入的关系目标；旧记录没有这个字段。null 表示不限目标。 */
    readonly to: { readonly valueType: SemanticValueType; readonly options: readonly SemanticSelectOption[]; readonly targetTagId?: string | null };
    /** 新批次按对象保存差量，旧批次的 values 数组由 SQLite 在撤回时展开。 */
    readonly historyToken?: string;
    readonly values?: readonly ObjectValueChange[];
    /** 迁移前的改动没有这一项。 */
    readonly defaults?: readonly DefaultChange[];
    readonly reverted?: RevertAdjustments | { readonly historyToken: string; readonly defaults: readonly DefaultChange[] };
  }
  | {
    readonly kind: 'update_options'; readonly propertyId: string;
    readonly before: readonly SemanticSelectOption[]; readonly after: readonly SemanticSelectOption[];
    readonly values: readonly ObjectValueChange[];
    readonly defaults?: readonly DefaultChange[];
    readonly reverted?: RevertAdjustments;
  };
