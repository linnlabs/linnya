import type { SemanticFieldStorageType, SemanticGeneratedKind, SemanticNumberToText, SemanticPropertyDefinition, SemanticSelectOption } from '@app/schemas/semantic-field-values';
import type { SemanticRecordObjectRef } from './semanticRecords';
import type { PluginSqliteDatabaseLike } from './workspaceRuntime';

export type { SemanticFieldStorageType, SemanticGeneratedKind, SemanticNumberToText } from '@app/schemas/semantic-field-values';
export interface SemanticFieldDefinition extends Pick<SemanticPropertyDefinition, 'id' | 'name' | 'options' | 'ownerPluginId' | 'targetTagId' | 'generated' | 'createdBy' | 'optionCreators'> {
  readonly valueType: SemanticFieldStorageType;
}
export type SemanticFieldOptionInput = Omit<SemanticSelectOption, 'id'> & { readonly id?: string };
export interface SemanticFieldCreate {
  /** 新建系统列。值由宿主写，建列时已有记录（含回收站里的）一并补值。只能建在文档专属标签上。 */
  readonly generated?: SemanticGeneratedKind;
  readonly name: string;
  readonly valueType: SemanticFieldStorageType;
  readonly options?: readonly Omit<SemanticSelectOption, 'id'>[];
  readonly targetTagId?: string;
  readonly allowSimilar?: boolean;
}

export interface SemanticFieldConfirmation {
  readonly definitionRevision: number;
  /** 与字段、目标类型及预览时整列的值绑定。调用方原样交回。 */
  readonly impactKey: string;
}
export interface SemanticFieldTypePreview extends SemanticFieldConfirmation {
  /** 工作区内所有填写过这一字段的对象，包含回收站和其他项目。 */
  readonly affected: number;
  readonly cleared: number;
  /** 只交付当前项目中仍活动的对象。from/to 是显示文字，null 表示清空。 */
  readonly samples: readonly { readonly object: SemanticRecordObjectRef; readonly from: string; readonly to: string | null }[];
}
export interface SemanticFieldChange { readonly changeId: string }

/** 端口按标签成员的稳定 ID 操作。文档专属标签上新建的字段在标签内判重名与相近名。 */
export interface SemanticFieldPort {
  /** 每个命名空间独立替换，值只能指向当前标签的活动字段。 */
  bindings(namespace: string): Readonly<Record<string, string>>;
  setBindings(namespace: string, roles: Readonly<Record<string, string>>): void;
  list(): readonly SemanticFieldDefinition[];
  /** 按给定次序返回通过新建字段校验的第一个名称。只读取当前的命名范围。 */
  findAvailableCreateName(candidates: readonly string[]): string | null;
  create(input: SemanticFieldCreate): SemanticFieldDefinition;
  rename(fieldId: string, name: string, allowSimilar?: boolean): SemanticFieldChange;
  remove(fieldId: string): SemanticFieldChange;
  updateOptions(fieldId: string, options: readonly SemanticFieldOptionInput[]): SemanticFieldChange;
  /** 数字改文字时可提供纯格式函数，适用于工作区全部已填值和标签默认值。确认时须传同一规则。 */
  previewType(fieldId: string, toType: SemanticFieldStorageType, numberToText?: SemanticNumberToText): SemanticFieldTypePreview;
  /**
   * 改成 object_refs 时可给 targetTagId，与新建字段的同名参数同一校验：须是活动标签，别的目标类型给了就拒绝。
   * 省略时改出的关系字段不限目标。目标不改变值的转换结果，所以预览不需要它。
   */
  confirmType(fieldId: string, toType: SemanticFieldStorageType, confirmation: SemanticFieldConfirmation, numberToText?: SemanticNumberToText,
    targetTagId?: string):
    | { readonly kind: 'changed'; readonly changeId: string }
    | { readonly kind: 'preview_stale' };
  /** 先准备列值与快照，再在调用方的布局写事务内消费提交函数。targetTagId 同 confirmType。 */
  withTypeConfirmation<T>(fieldId: string, toType: SemanticFieldStorageType, confirmation: SemanticFieldConfirmation,
    run: (commit: () => ReturnType<SemanticFieldPort['confirmType']>) => T, numberToText?: SemanticNumberToText, targetTagId?: string): T;
  withUndo<T>(changeId: string, run: (commit: () => ReturnType<SemanticFieldPort['undo']>) => T): T;
  /** 同时撤回这批定义、受影响的值和仍可恢复的保存筛选。 */
  undo(changeId: string): { readonly savedFiltersSkipped: number };
}

export declare function createSemanticFieldPort(database: PluginSqliteDatabaseLike, projectId: string, tagId: string): SemanticFieldPort;

/** 当前插件的 dist/backend/field-work.cjs 在工作区字段线程中执行；payload 和结果由插件解码。 */
export declare function runRendererFieldWork(database: PluginSqliteDatabaseLike, event: unknown, payload: unknown): Promise<unknown>;
export type PluginFieldWorkerEntry = (database: import('./toolRuntime').PluginSqliteDatabasePort,
  payload: unknown, recordChange: import('./documentChange').BackendPluginDocumentChangeRecorder) => unknown;

/** 约束只作用于当前项目的指定容器，字段定义仍可由多个标签共享。 */
export interface SemanticRecordUniquePort {
  list(): readonly string[];
  /** 传 null 解除。返回是否有变更，已有冲突时整次撤回并抛出 duplicate_values。 */
  set(tagId: string, fieldId: string, rule: { ignoreCase: boolean } | null): boolean;
  /** 与输入同序。空值返回 null，非空交回实际比较键和可选的现有记录。 */
  lookup(fieldId: string, values: readonly unknown[]): readonly ({
    readonly key: string;
    readonly owner: { readonly id: string; readonly revision: number } | null;
  } | null)[];
}
export declare function createRecordUniquePort(database: PluginSqliteDatabaseLike, projectId: string, containerId: string): SemanticRecordUniquePort;
