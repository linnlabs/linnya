import type { SemanticCreator, SemanticRecordNotification } from '@app/schemas/semantic-field-values';
export type { SemanticRecordNotification } from '@app/schemas/semantic-field-values';
import type { HostFileLocator } from '@app/schemas/file-locator';
import type { ScheduledTaskSchedule } from '@app/schemas/scheduled-tasks';
import type { HostNotificationSummary, RecordClaimRevocationOptions } from '@app/schemas';

/** 两种对象可以同 ID，关系和版本断言都必须保留种类。 */
export interface SemanticRecordObjectRef {
  readonly kind: 'record' | 'document';
  readonly id: string;
}

export type SemanticRecordValue =
  | string | number | boolean | readonly string[]
  | { readonly kind: 'relation'; readonly targets: readonly SemanticRecordObjectRef[] }
  | { readonly kind: 'files'; readonly locators: readonly HostFileLocator[] }
  | { readonly kind: 'assets'; readonly assetIds: readonly string[]; readonly selectedAssetId: string | null }
  | {
    readonly kind: 'actor';
    readonly actor: { readonly kind: 'user' | 'agent'; readonly id: string } | { readonly kind: 'external' | 'automation' | 'plugin' };
  }
  | { readonly kind: 'schedule'; readonly schedule: ScheduledTaskSchedule | null; readonly nextAt: number | null };

export interface SemanticRecord {
  readonly id: string;
  readonly containerId: string;
  readonly positionKey: string;
  readonly revision: number;
  readonly inTrash: boolean;
  /** 只有宿主可以从可信调用上下文更新这两个系统列。时刻单位为 Unix 毫秒。 */
  readonly claimedByConversationId: string | null;
  /** 显式领取或领取者写入时记录。浏览和订阅重读都保留已存时刻，以便判断行已闲置多久。 */
  readonly lastActivityAt: number | null;
  /** 键为稳定字段 ID。窗口只交付投影中有值的字段。 */
  readonly values: Readonly<Record<string, SemanticRecordValue>>;
}

import type { SemanticRecordQuery, SemanticRecordSelection, SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
export type { SemanticRecordCondition, SemanticRecordWhere, SemanticRecordQuery, SemanticRecordSelection, SemanticRecordGroupKey, SemanticRecordSortField } from '@app/schemas/semantic-field-values';

export interface SemanticRecordWindowVersion {
  readonly dataRevision: number;
  readonly definitionRevision: number;
  readonly orderRevision: number;
}

export interface SemanticRecordCursor {
  /** 宿主绑定项目、容器、条件和排序；投影和窗口大小可在翻页间改变。 */
  readonly queryKey: string;
  readonly version: SemanticRecordWindowVersion;
  /** 同一份查询快照内定位一行的不透明键。调用方只原样传回。 */
  readonly key: string;
}

export interface SemanticRecordWindowRequest {
  readonly query: SemanticRecordQuery;
  readonly fieldIds: readonly string[];
  readonly limit: number;
  /** 省略从头读；before 从锚点之前向前取，交付时仍按显示顺序。 */
  readonly start?:
    | { readonly kind: 'last' }
    | { readonly kind: 'before' | 'after' | 'at'; readonly cursor: SemanticRecordCursor };
}

export interface SemanticRecordPage {
  readonly kind: 'page';
  readonly rows: readonly SemanticRecord[];
  readonly version: SemanticRecordWindowVersion;
  readonly first: SemanticRecordCursor | null;
  readonly last: SemanticRecordCursor | null;
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
}

export type SemanticRecordWindowResult = SemanticRecordPage
  | { readonly kind: 'repaginate' }
  | { readonly kind: 'invalid_query' };

export type SemanticRecordLocation =
  | { readonly kind: 'located'; readonly cursor: SemanticRecordCursor | null; readonly version: SemanticRecordWindowVersion }
  | { readonly kind: 'invalid_query' };

export interface SemanticRecordGeneratedSource {
  readonly kind: 'generation';
  readonly batchId: string;
  readonly settingsRevision: number;
  readonly inputRevision: number;
  readonly modelId: string;
}
export interface SemanticRecordAutomationSource {
  readonly kind: 'automation';
  readonly sourceId: string;
  readonly sourceLabel?: string;
  readonly ruleId: string;
  readonly batchId: string;
}
/** 每次调用从 Host 的执行范围读取；agentId 是当前运行所用定义的稳定 ID。 */
export interface SemanticRecordCaller extends Pick<SemanticCreator, 'kind' | 'conversationId' | 'agentId'> {
  readonly runId: string | null;
}
/** 旧格子可能没有写入时刻；读回的 Unix 毫秒只由 Host 提供。 */
export type SemanticRecordCellSource = { readonly writtenAt?: number } & (
  | { readonly kind: 'user' }
  | { readonly kind: 'run'; readonly runId: string; readonly toolCallId?: string }
  | { readonly kind: 'external'; readonly runId?: string; readonly toolCallId?: string }
  | { readonly kind: 'plugin'; readonly pluginId: string }
  | SemanticRecordGeneratedSource
  | SemanticRecordAutomationSource);

export interface SemanticRecordCellWrite {
  /** null 清空值。值与来源同提交；只换来源时交回原值，不占内容版本。 */
  readonly value: SemanticRecordValue | null;
  /** 省略时由宿主绑定的用户或运行身份填入。来源的 UTF-8 JSON 上限为 4 KiB。 */
  readonly source?: SemanticRecordGeneratedSource | SemanticRecordAutomationSource;
}

type CellWrites = Readonly<Record<string, SemanticRecordCellWrite>>;
export interface SemanticRecordClaimRevocation extends Readonly<RecordClaimRevocationOptions> {
  /** 发送方按本次写入的记录快照提供，时间线随界面语言解析。 */
  readonly summary: HostNotificationSummary;
  readonly id: string;
  readonly expectedRevision: number;
  readonly cells: CellWrites;
}
export type SemanticRecordChange =
  | {
    readonly kind: 'create';
    readonly expectedRevision: 0;
    readonly containerId: string;
    readonly positionKey: string;
    readonly cells: CellWrites;
  }
  | { readonly kind: 'set'; readonly expectedRevision: number; readonly id: string; readonly cells: CellWrites }
  | { readonly kind: 'trash' | 'restore'; readonly expectedRevision: number; readonly id: string }
  | { readonly kind: 'claim'; readonly expectedRevision: number; readonly id: string }
  | { readonly kind: 'release'; readonly expectedRevision: number; readonly id: string }
  | { readonly kind: 'move'; readonly expectedRevision: number; readonly id: string; readonly positionKey: string };

export type SemanticRecordAssertion =
  | { readonly kind: 'object_revision'; readonly object: SemanticRecordObjectRef; readonly expectedRevision: number }
  | { readonly kind: 'query_count'; readonly query: SemanticRecordSelection; readonly expectedCount: number };

export interface SemanticRecordWriteOptions {
  readonly assertions?: readonly SemanticRecordAssertion[];
  /** 同一项目和可信执行上下文内重放原命令。换负载须换键。 */
  readonly idempotencyKey?: string;
}

export type SemanticRecordWriteFailure =
  | { readonly kind: 'unique_conflict'; readonly id: string; readonly fieldId: string; readonly conflictId: string }
  | { readonly kind: 'revision_conflict'; readonly id: string; readonly currentRevision: number }
  | { readonly kind: 'claimed_by_other'; readonly id: string; readonly currentRevision: number }
  | { readonly kind: 'not_claimed'; readonly id: string; readonly currentRevision: number }
  | { readonly kind: 'claim_revoked'; readonly id: string; readonly currentRevision: number }
  | { readonly kind: 'user_interface_required' }
  | { readonly kind: 'caller_unavailable' }
  | { readonly kind: 'assertion_failed'; readonly assertionIndex: number; readonly actual: number | null }
  | { readonly kind: 'idempotency_conflict' | 'invalid_batch_size' }
  | { readonly kind: 'record_unavailable'; readonly id: string }
  | { readonly kind: 'container_unavailable'; readonly containerId: string }
  | { readonly kind: 'target_unavailable'; readonly fieldId: string; readonly target: SemanticRecordObjectRef }
  | { readonly kind: 'invalid_cell' | 'readonly_system_field' | 'source_too_large'; readonly fieldId: string }
  | { readonly kind: 'invalid_position' };

export interface SemanticRecordWriteReceipt {
  readonly id: string;
  readonly revision: number;
}
export type SemanticRecordWriteResult =
  | { readonly kind: 'written'; readonly receipt: SemanticRecordWriteReceipt }
  | SemanticRecordWriteFailure;
export type SemanticRecordBatchResult =
  | { readonly kind: 'written'; readonly receipts: readonly SemanticRecordWriteReceipt[] }
  | { readonly kind: 'rejected'; readonly changeIndex: number | null; readonly failure: SemanticRecordWriteFailure };

export interface SemanticRecordRelationTarget {
  readonly target: SemanticRecordObjectRef;
  /** 目标之后失去可见性或标签时保留边，仅交付身份与状态。 */
  readonly state: 'active' | 'in_trash' | 'dangling' | 'hidden' | 'tag_mismatch';
}

/** 改动记录里的执行者，只给身份；显示名由读取方按 Agent 目录和对话标题取。 */
export interface SemanticRecordHistoryActor {
  readonly kind: 'user' | 'run' | 'subrun' | 'plugin' | 'external' | 'automation';
  readonly conversationId: string | null;
  readonly agentId: string | null;
  /** 子运行没有面向用户的名字，读取方用根运行的 Agent 说“XX 的子任务”。 */
  readonly rootAgentId: string | null;
  /** 外部调用方自报的名称（如 Codex），宿主核实不了，只用于显示。 */
  readonly externalExecutor: string | null;
  readonly pluginId: string | null;
}
export interface SemanticRecordHistoryChange {
  readonly fieldId: string;
  /** null 表示当时未设置。值按当时的字段定义存放，恢复时按当前定义校验。 */
  readonly before: SemanticRecordValue | null;
  readonly after: SemanticRecordValue | null;
}
export interface SemanticRecordHistoryEntry {
  /** 账本条目编号，翻页时作为 before 交回。 */
  readonly entryId: number;
  readonly at: number;
  readonly action: 'create' | 'set_props' | 'trash' | 'restore' | 'revoke_claim';
  readonly actor: SemanticRecordHistoryActor;
  readonly fieldIds: readonly string[];
  /** 改前或改后的版本快照已超出保留范围（每行最近 50 版）时为 null，只剩改了哪些字段。 */
  readonly changes: readonly SemanticRecordHistoryChange[] | null;
}
export interface SemanticRecordHistoryPage {
  readonly entries: readonly SemanticRecordHistoryEntry[];
  /** 还有更早的账目时给出下一页的游标，否则为 null。 */
  readonly nextBefore: number | null;
}

/** 由宿主绑定项目和执行者后交付。同步调用以便断言、改值、来源和回执共享一次事务。 */
export interface SemanticRecordPort {
  /** 在容器的活动记录中复制一个标签字段；定义、独立选项和新格来源一起提交，可加入调用方写事务。 */
  duplicateField(input: { containerId: string; tagId: string; fieldId: string; name: string; allowSimilar?: boolean }): string;
  /** 批量读取最后一次已提交写入的 Unix 毫秒。空容器为 null，不可见的身份省略。 */
  readLastWrittenAt(ids: readonly string[], by?: 'container' | 'owned_tag'): Readonly<Record<string,number|null>>;
  readCaller(): SemanticRecordCaller;
  /** null 订阅当前项目；容器订阅也接收工作区定义水位变化。每次提交至多通知一次。 */
  subscribe(containerId: string | null, listener: (event: SemanticRecordNotification) => void): () => void;
  /** 当前项目活动容器由 Host 分配的标签；普通文档和只声明自有标签读取器的容器返回 null。 */
  readOwnedTagId(containerId: string): string | null;
  /** 按稳定身份读当前版与所有可见值，不受筛选、排序或窗口影响。 */
  read(id: string): SemanticRecord | null;
  /** 指定容器中的活动行，保持传入身份的顺序。 */
  readRows(containerId: string, ids: readonly string[], fields: readonly string[]): readonly SemanticRecord[];
  readWindow(request: SemanticRecordWindowRequest): SemanticRecordWindowResult;
  count(query: Omit<SemanticRecordQuery, 'sort'>): { readonly total: number; readonly version: SemanticRecordWindowVersion };
  /** 从 0 开始，超出结果集返回空锚点；命中时以 at 取包含该行的一窗。 */
  locate(query: SemanticRecordQuery, index: number): SemanticRecordLocation;
  /** 按行身份定位同一查询的锚点。只在需要显示行号时计算名次。 */
  locateRow(query: SemanticRecordQuery, id: string, rank?: boolean):
    SemanticRecordLocation & { readonly index?: number };
  /** 只在所给身份中筛选并按当前视图排序，不投影单元格。 */
  orderRowIds(query: SemanticRecordQuery, ids: readonly string[]): readonly string[];
  readCellSources(containerId: string, recordIds: readonly string[], fieldIds: readonly string[]):
    ReadonlyMap<string, ReadonlyMap<string, SemanticRecordCellSource>>;
  /** 按标量、多选项或关系目标汇总。关系组可指定目标的显示文本字段；文字组键已折叠大小写，显示用 label 里的原文。组键可原样交回 selection.group。 */
  groups(query: Omit<SemanticRecordQuery, 'sort' | 'group'>, fieldId: string, displayFieldId?: string): {
    readonly groups: readonly { readonly key: SemanticRecordGroupKey; readonly count: number; readonly label?: string|null }[];
    readonly version: SemanticRecordWindowVersion;
  };
  /** 返回从零起算的显示序号。下一页使用上一页最后的序号加一；水位变化后重查。 */
  find(query: SemanticRecordQuery, search: { readonly fieldIds: readonly string[]; readonly text: string; readonly fromIndex: number; readonly limit: number }): {
    readonly indices: readonly number[]; readonly version: SemanticRecordWindowVersion;
  };
  readTargets(id: string, fieldId: string): readonly SemanticRecordRelationTarget[];
  readBacklinks(target: SemanticRecordObjectRef): readonly { readonly id: string; readonly fieldId: string }[];
  readCellSource(id: string, fieldId: string): SemanticRecordCellSource | null;
  /**
   * 一行的改动记录，新的在前，每页 1 至 200 条账目。只改手动行序的移动不算改值，不在结果里，但仍推进游标，
   * 所以一页可能少于 limit 条。行不可见时返回空页。
   */
  readHistory(id: string, page: { readonly limit: number; readonly before?: number }): SemanticRecordHistoryPage;
  /**
   * 各行最后一次改值（新建或改格子）的 Unix 毫秒，按账本取。移动、领取、回收和改列定义都不算，
   * 指定字段时只取该字段值真正发生变化的账目，写入同值只换来源不算。
   * lastActor 只筛最后一笔的执行者，不会向前寻找该执行者的其他账目。
   * 所以能拿来判断“这行在某张卡改过之后有没有再动”。不可见或没有账目的行省略。
   */
  readValuesChangedAt(ids: readonly string[], fieldId?: string, lastActor?: SemanticRecordHistoryActor['kind']): ReadonlyMap<string, number>;
  /** 仅接受本次界面操作的原始事件。清除领取和写入格子共用一个版本，可加入插件外层事务。 */
  revokeClaim(event: unknown, change: SemanticRecordClaimRevocation): SemanticRecordWriteResult;
  write(change: SemanticRecordChange, options?: SemanticRecordWriteOptions): SemanticRecordWriteResult;
  /** 1 至 500 项共用一份写前断言；按顺序应用，任一失败全部回滚。 */
  writeBatch(changes: readonly SemanticRecordChange[], options?: SemanticRecordWriteOptions): SemanticRecordBatchResult;
}

/** 按任一活动标签汇集项目中的原对象。不同种类允许同 ID，游标只适用于同一查询与快照。 */
export interface SemanticObjectWindowCursor {
  readonly version: string;
  readonly keys: readonly (string | number)[];
}
export interface SemanticObjectWindowRequest {
  readonly tagIds: readonly string[];
  readonly fieldIds: readonly string[];
  readonly where?: import('@app/schemas/semantic-field-values').SemanticRecordWhere;
  readonly sort?: readonly import('@app/schemas/semantic-field-values').SemanticRecordSortField[];
  readonly limit: number;
  readonly start?: {readonly kind:'before'|'after'; readonly cursor:SemanticObjectWindowCursor};
}
export interface ProjectSemanticObject {
  readonly object: SemanticRecordObjectRef;
  /** 记录的原容器；文档归自身。 */
  readonly documentId: string;
  readonly revision: number;
  readonly values: Readonly<Record<string,SemanticRecordValue>>;
}
export type SemanticObjectWindowResult = {readonly kind:'stale_cursor'} | {
  readonly kind:'page'; readonly rows: readonly ProjectSemanticObject[];
  readonly first: SemanticObjectWindowCursor | null; readonly last: SemanticObjectWindowCursor | null;
  readonly hasPrevious:boolean; readonly hasNext:boolean;
};
export declare function readProjectSemanticObjectWindow(
  database: import('./documentTypeBackendHook').DocumentTypeBackendReadDatabase,
  projectId:string, request:SemanticObjectWindowRequest,
): SemanticObjectWindowResult;

/** 数据库来自当前工作区，执行者取 Host 的调用上下文。 */
export declare function createSemanticRecordPort(
  database: import('./documentTypeBackendHook').DocumentTypeBackendReadDatabase,
  projectId: string,
): SemanticRecordPort;

/** 导入等允许部分完成的操作按顺序提交，失败时交还已提交的行数和失败批的回执。 */
export declare function writeSemanticRecordChunks(port: SemanticRecordPort, changes: readonly SemanticRecordChange[]):
  Promise<{ readonly committed: number; readonly rejection: Extract<SemanticRecordBatchResult, { kind: 'rejected' }> | null }>;
