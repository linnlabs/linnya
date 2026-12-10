import type { BaseGenerationSettings } from './generation';
import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';
import type { SemanticFieldTypePreview } from '@plugin/backend/semanticFields';
import type { BaseColumnTypeId } from './columnTypes';
import type { BaseCommandReceipt } from './view';

export type BaseColumnOption = Omit<SemanticSelectOption, 'id'> & { readonly id?: string };
export const BASE_CHOICE_DISPLAYS = ['symbol_text', 'tag'] as const;
export type BaseChoiceDisplay = (typeof BASE_CHOICE_DISPLAYS)[number];
export interface BaseColumnFormat {
  readonly multiline?: boolean;
  readonly decimalPlaces?: number;
  readonly useGrouping?: boolean;
  readonly prefix?: string;
  readonly suffix?: string;
}
export interface BaseColumnPlacement {
  readonly anchorColumnId: string;
  readonly side: 'left' | 'right';
}
export interface BaseColumnTarget {
  readonly containerId: string;
  readonly columnId: string;
  /** 旧绑定首次管理时指定真实所属标签；已登记的绑定可省略。 */
  readonly tagId?: string;
}
export type BaseColumnTypeTarget = BaseColumnTarget & { readonly type: BaseColumnTypeId };
export interface BaseColumnConfirmation {
  /** 确认沿用预览观察到的布局版本。 */
  readonly expectedLayoutRevision: number;
  readonly definitionRevision: number;
  readonly impactKey: string;
  /** select 和 status 共享存储，确认还须与预览时的呈现类型一致。 */
  readonly type: BaseColumnTypeId;
}
export type BaseColumnPreview = SemanticFieldTypePreview & BaseColumnConfirmation;
export type BaseColumnMutation = { readonly expectedLayoutRevision: number } & (
  | {
      readonly kind: 'create';
      readonly containerId: string;
      readonly tagId?: string;
      /** 关系列按目标表的标签核验引用。 */
      readonly targetTableId?: string;
      /** 不限目标：同一格可关联本项目的文档和任意表的记录（例如任务依据：章纲文档加人物卡记录），不要求目标带特定表的记录标签。 */
      readonly anyTarget?: true;
      readonly viewId: string | null;
      readonly placement?: BaseColumnPlacement;
      readonly type: BaseColumnTypeId;
      /** 界面可把生成设置和结果字段一次建好。 */
      readonly generation?: BaseGenerationSettings;
      readonly name: string;
      readonly options?: readonly Omit<SemanticSelectOption, 'id'>[];
      readonly allowSimilar?: boolean;
    }
  | (BaseColumnTarget & {
      readonly kind: 'rename';
      readonly name: string;
      readonly allowSimilar?: boolean;
    })
  | (BaseColumnTarget & { readonly kind: 'display'; readonly choiceDisplay: BaseChoiceDisplay })
  | (BaseColumnTarget & { readonly kind: 'format'; readonly settings: BaseColumnFormat })
  | (BaseColumnTarget & { readonly kind: 'duplicate'; readonly viewId: string; readonly allowSimilar?: boolean })
  | (BaseColumnTarget & { readonly kind: 'remove' })
  | (BaseColumnTarget & { readonly kind: 'options'; readonly options: readonly BaseColumnOption[] })
  | (BaseColumnTypeTarget & {
      readonly kind: 'confirm';
      readonly confirmation: BaseColumnConfirmation;
    })
  | { readonly kind: 'undo'; readonly containerId: string; readonly changeId: string }
);
export interface BaseColumnChangeResult {
  readonly columnId: string;
  readonly revision: number;
  /** 新建字段与已撤回的操作没有可撤回批次。 */
  readonly changeId: string | null;
  /** 编辑中的格子需要立即取得宿主分配的稳定选项 ID。 */
  readonly options?: readonly SemanticSelectOption[];
  readonly savedFiltersSkipped?: number;
  readonly removedBindings?: readonly { readonly role: string; readonly fieldId: string }[];
}
export const BASE_COLUMN_ROLES = [
  'status',
  'assignee',
  'due',
  'priority',
  'inputs',
  'outputs',
  'prerequisites',
  'instructions',
] as const;
export type BaseColumnRole = (typeof BASE_COLUMN_ROLES)[number];
export interface BaseRoleTarget {
  readonly containerId: string;
  readonly tagId?: string;
}
export interface BaseColumnOperations {
  readRoles(request: BaseRoleTarget): Promise<BaseCommandReceipt<Readonly<Record<string, string>>>>;
  /** 只改指定的角色；null 解除该绑定。 */
  setRoles(
    request: BaseRoleTarget & {
      readonly expectedLayoutRevision: number;
      readonly roles: Readonly<Partial<Record<BaseColumnRole, string | null>>>;
    }
  ): Promise<
    BaseCommandReceipt<{
      readonly revision: number;
      readonly roles: Readonly<Record<string, string>>;
    }>
  >;
  listTags(containerId: string): Promise<readonly { readonly id: string; readonly name: string }[]>;
  previewType(request: BaseColumnTypeTarget): Promise<BaseCommandReceipt<BaseColumnPreview>>;
  apply(request: BaseColumnMutation): Promise<BaseCommandReceipt<BaseColumnChangeResult>>;
}
