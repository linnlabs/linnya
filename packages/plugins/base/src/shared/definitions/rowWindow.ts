import type { BaseAgentReviewPort } from '../features/agentReview/messages';
import type { BaseClaimEndOptions, BaseGridTaskRowState } from './tasks';
import type { BaseGenerationOperations } from './generation';
import type { BaseIngestOperations } from './ingest';
import type {
  SemanticRecordCellSource,
  SemanticRecordGroupKey,
  SemanticRecordObjectRef,
  SemanticRecordWindowVersion,
} from '@plugin/backend/semanticRecords';
import type { BaseColumnOperations } from './columnOperations';
export type * from './columnOperations';
import type { JsonValue } from '@app/schemas';
import type { SemanticSelectOption } from '@app/schemas/semantic-field-values';
import type { BaseCommandReceipt, BaseGroupOrder, BaseSort, BaseUniqueConflict, BaseView } from './view';

export interface BaseRowQuery {
  readonly containerId: string;
  /** 省略时读取整个容器。计数、定位和游标翻页共用同一组视图条件。 */
  readonly filter?: BaseView['filter'];
  /** 同一视图窗口与分组共用查询开始时刻，继续翻页沿用游标内的时刻。 */
  readonly asOf?: number;
  readonly groupDateUnit?: 'day' | 'week' | 'month';
  /** 只影响 groups 返回的先后，组内取行不看它。 */
  readonly groupOrder?: BaseGroupOrder;
  /** 分组键来自 groups；null 是空值组，省略 group 读取整个视图。 */
  readonly group?: { readonly columnId: string; readonly key: SemanticRecordGroupKey };
  /** 空数组按记录的手动顺序；显式排序值相同时按稳定记录身份排序。 */
  readonly sorts: readonly BaseSort[];
}

/** 已展开的分组按视图遍历顺序排列。空列表表示当前无展开的组。 */
export interface BaseVisibleRowGroups {
  readonly columnId: string;
  readonly keys: readonly SemanticRecordGroupKey[];
}

export interface BaseRelationItem extends SemanticRecordObjectRef {
  /** 格子里的完整标题。回收的目标保留删除前的标题并附状态说明；看不到或已彻底删除的只有身份和状态说明。 */
  readonly title: string;
  /** 回收和已删除的目标沿用同一标记，不从标题里的字眼推断。 */
  readonly inTrash?: boolean;
}

export interface BaseCellPresentation {
  readonly text: string;
  readonly sortKey: string | number | null;
  /** 关系列按目标顺序逐项交付。标题可以含顿号，text 只供纯文本出口使用。 */
  readonly relationItems?: readonly BaseRelationItem[];
}

export interface BaseWindowRow {
  /** 任务表按窗口投影协作状态，普通表省略。 */
  readonly task?: BaseGridTaskRowState;
  readonly rowId: string;
  readonly version: number;
  /** 未请求的列没有键，请求到的空值是 null。 */
  readonly cells: Readonly<Partial<Record<string, JsonValue>>>;
  /** 正式记录每个投影列都有键；null 表示没有可读来源。独立合成源可省略。 */
  readonly sources?: Readonly<Record<string, SemanticRecordCellSource | null>>;
  /** 活动窗口只返回 false，按 ID 读取可以取得回收行。 */
  readonly inTrash?: boolean;
  /** 结构化值保留原身份供写回；只读显示另取当前引用状态和宿主算出的时刻。 */
  readonly presentation?: Readonly<Record<string, BaseCellPresentation>>;
}

export interface BaseRowWindowRequest extends BaseRowQuery {
  readonly columnIds: readonly string[];
  readonly window:
    | { readonly kind: 'range'; readonly start: number; readonly limit: number }
    | { readonly kind: 'cursor'; readonly after: string; readonly limit: number };
}

export interface BaseRowWindow {
  readonly start: number;
  readonly rows: readonly BaseWindowRow[];
  /** 只对产生它的查询有效；数据变更后重取窗口。末页为 null。 */
  readonly nextCursor: string | null;
}

export interface BaseCellWrite {
  readonly containerId: string;
  readonly rowId: string;
  readonly columnId: string;
  readonly expectedVersion: number;
  readonly value: JsonValue;
}
export type BaseCellWriteReceipt =
  | {
      readonly ok: true;
      readonly result: { readonly rowId: string; readonly columnId: string; readonly version: number };
    }
  | {
      readonly ok: false;
      readonly code:
        | 'not_found'
        | 'version_conflict'
        | 'invalid_value'
        | 'unique_conflict'
        | 'source_column_locked';
      readonly message: string;
      /** unique_conflict 时占用这个值的记录，界面据此说明并打开它；无标题时 title 为 null。 */
      readonly conflict?: BaseUniqueConflict;
    };

export interface BaseRowChange {
  readonly containerId: string;
  readonly rowId: string;
  readonly version: number;
}

/** 一次已提交的窗口失效。空数组表示本表行未变，null 表示重新读取整窗。 */
export interface BaseTableChange {
  readonly rows: readonly BaseRowChange[] | null;
  readonly definitionChanged: boolean;
  readonly relationTargetsChanged: boolean;
}

export interface BaseViewLayoutTarget {
  readonly viewId: string | null;
  readonly expectedLayoutRevision: number;
}
export interface BaseGridRowTarget {
  readonly containerId: string;
  readonly rowId: string;
  readonly expectedVersion: number;
}
export type BaseRowEditReceipt = BaseCommandReceipt<{
  readonly rowId: string;
  readonly version: number;
}>;
export const MAX_BULK_EDIT_ROWS = 5000;
export type BaseGridCellInput = Omit<BaseCellWrite, 'containerId'> & {
  /**
   * 撤销/重做写回时给出这一格的值：撤销传写入后的值，重做传写入前的值。
   * 行版本变了但这一格仍是这个值时，说明这一格没被别人动过，后端按当前版本写回；
   * 只有撤销和重做会给。
   */
  readonly expectedValue?: JsonValue;
};
/** writeCellChunks 不接受期望值，批量粘贴不会按格判断是否被改过。 */
export type BaseGridCellChunkInput = Omit<BaseGridCellInput, 'expectedValue'>;
export type BaseGridCellAddress = Pick<BaseGridCellInput, 'rowId' | 'columnId'>;
/** 逐格回执与输入同序；同一行多个格子共用一次行版本更新。 */
export type BaseGridPasteReceipt =
  | {
      readonly ok: true;
      readonly result: readonly (BaseGridCellAddress & {
        readonly version: number;
        readonly value: JsonValue;
      })[];
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly conflict?: BaseUniqueConflict;
      readonly cells: readonly (BaseGridCellAddress & { readonly code: string })[];
    };

/** 显式允许部分完成时按输入中行的首次出现顺序分批；同一行的格始终一起提交。 */
export type BaseGridChunkReceipt =
  | { readonly ok: true; readonly result: { readonly committedRows: number } }
  | {
      readonly ok: false;
      readonly committedRows: number;
      readonly code: string;
      readonly message: string;
      readonly conflict?: BaseUniqueConflict;
      readonly rowId?: string;
      readonly columnId?: string;
      readonly conflicts?: readonly BaseGridCellAddress[];
    };

export interface BaseGridRowBatch {
  readonly containerId: string;
  readonly rows: readonly Omit<BaseGridRowTarget, 'containerId'>[];
}
export type BaseRowBatchReceipt = BaseCommandReceipt<
  readonly { readonly rowId: string; readonly version: number }[]
> & { readonly conflicts?: readonly BaseGridCellAddress[] };
export type BaseSetColumnRequest = BaseGridRowBatch & {
  readonly columnId: string;
  readonly value: JsonValue;
};
export type BaseSetColumnReceipt =
  | Extract<BaseRowBatchReceipt, { ok: true }>
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly conflict?: BaseUniqueConflict;
      readonly rowId?: string;
      readonly issues?: readonly { rowId: string; code: string }[];
    };
export interface BaseCreateLinkedRow extends BaseGridRowTarget {
  readonly columnId: string;
  readonly targetTableId: string;
  readonly title: string;
}
export type BaseLinkedRowReceipt = BaseCommandReceipt<{ readonly targetRowId: string; readonly version: number }>;
export interface BaseGridOperations {
  createLinkedRow?(request: BaseCreateLinkedRow): Promise<BaseLinkedRowReceipt>;
  saveViewStatistics?(
    request: BaseViewLayoutTarget & {
      readonly containerId: string;
      readonly statistics: NonNullable<BaseView['statistics']>;
    }
  ): Promise<BaseCommandReceipt<{ readonly viewId: string; readonly revision: number }>>;
  setColumnValues?(request: BaseSetColumnRequest): Promise<BaseSetColumnReceipt>;
  /** 手动排序下跨泳道落到指定卡位，分列值和位置须同时提交。 */
  moveBoardCard?(
    request: BaseCellWrite & {
      readonly afterRowId: string | null;
      /** 撤销/重做看板拖动时传当前列值的期望值，含义同 writeCells 的 expectedValue。 */
      readonly expectedValue?: JsonValue;
    }
  ): Promise<BaseRowEditReceipt>;
  /** 同表一至五百行全成或全退；移动后的块内顺序与请求一致。 */
  deleteRows?(request: BaseGridRowBatch): Promise<BaseRowBatchReceipt>;
  /** 批量撤销回收时共用一次版本核对，避免只有部分行回到表内。 */
  restoreRows?(request: BaseGridRowBatch): Promise<BaseRowBatchReceipt>;
  moveRows?(
    request: BaseGridRowBatch & { readonly afterRowId: string | null }
  ): Promise<BaseRowBatchReceipt>;
  /** afterRowId 是手动行序中的稳定身份；null 表示表头。 */
  addRow(request: {
    readonly containerId: string;
    readonly afterRowId: string | null;
    readonly cells?: Readonly<Record<string, JsonValue>>;
  }): Promise<BaseRowEditReceipt>;
  /** 追加到整张表末尾（工具条与底部「新建记录」），不受当前视图筛选和排序影响。 */
  appendRow?(request: {
    readonly containerId: string;
    readonly cells?: Readonly<Record<string, JsonValue>>;
  }): Promise<BaseRowEditReceipt>;
  /** 按看到的源行版本复制。手动位置无间隙时，副本追加到表尾。 */
  duplicateRow?(request: BaseGridRowTarget): Promise<BaseRowEditReceipt>;
  deleteRow(request: BaseGridRowTarget): Promise<BaseRowEditReceipt>;
  restoreRow?(request: BaseGridRowTarget): Promise<BaseRowEditReceipt>;
  moveRow(
    request: BaseGridRowTarget & { readonly afterRowId: string | null }
  ): Promise<BaseRowEditReceipt>;
  writeCells(request: {
    readonly containerId: string;
    readonly cells: readonly BaseGridCellInput[];
  }): Promise<BaseGridPasteReceipt>;
  /** 大批粘贴显式选用此入口；writeCells 仍是最多 500 行的原子操作。 */
  writeCellChunks?(request: {
    readonly containerId: string;
    readonly cells: readonly BaseGridCellChunkInput[];
  }): Promise<BaseGridChunkReceipt>;
  /** 提交活动列的可见子集与宽度，标题列固定在首位；没有保存视图时第一次调整会建立视图。 */
  saveViewColumns(
    request: BaseViewLayoutTarget & {
      readonly containerId: string;
      readonly visibleColumns: BaseView['visibleColumns'];
    }
  ): Promise<BaseCommandReceipt<{ readonly viewId: string; readonly revision: number }>>;
}

export interface BaseRowBacklink {
  readonly id: string;
  readonly fieldId: string;
  readonly fieldLabel?: string;
  /** 仅可打开的来源表携带定位目标；旧数据源仍可只给记录和字段身份。 */
  readonly source?: {
    readonly projectId: string;
    readonly containerId: string;
    readonly rowId: string;
    readonly tableName: string;
    readonly rowTitle: string;
    /** 行尾摘要：任务表是状态，其他表是标题后第一列；选项带颜色。空值时省略。 */
    readonly side?: { readonly text: string; readonly color: SemanticSelectOption['color'] };
    /**
     * 这张卡最后一次改值的时刻，且来源行在那之后没再改过值；否则为 null。
     * 只在按记录反查时比较；旧数据源可省略。
     */
    readonly staleSince?: number | null;
  };
}

/** 改动记录里的“谁”：Agent 带当前显示名和所在对话，插件带插件 ID，外部执行者带自报名称。 */
export interface BaseRowHistoryActor {
  readonly kind: 'user' | 'agent' | 'plugin' | 'external' | 'automation';
  readonly name: string | null;
  readonly conversationId: string | null;
}
/** 一列的改前改后。显示文字按列的当前定义算好；before 是可原样写回的旧值。 */
export interface BaseRowHistoryChange {
  readonly columnId: string;
  readonly label: string | null;
  readonly beforeText: string;
  readonly afterText: string;
  readonly before: JsonValue | null;
  /** 旧值已不符合当前列定义（选项被删、列改了类型）时不能恢复。 */
  readonly restorable: boolean;
}
export interface BaseRowHistoryEntry {
  readonly entryId: number;
  readonly at: number;
  readonly action: 'create' | 'set_props' | 'trash' | 'restore' | 'revoke_claim';
  readonly actor: BaseRowHistoryActor;
  readonly columnIds: readonly string[];
  /** 该版快照已被宿主清掉时为 null，只知道改了哪些列。 */
  readonly changes: readonly BaseRowHistoryChange[] | null;
}
export interface BaseRowHistory {
  /** 记录所在项目；“打开对话”按项目范围打开。 */
  readonly projectId: string;
  readonly entries: readonly BaseRowHistoryEntry[];
  /** 还有更早的账目没有列出。 */
  readonly truncated: boolean;
}

/** 行号从零起算。定位和窗口使用同一个排序；通知使已缓存的旧窗口失效。 */
export interface BaseColumnStatistics {
  readonly filled: number;
  readonly unfilled: number;
  readonly numeric?: {
    readonly sum: number;
    readonly average: number | null;
    readonly min: number | null;
    readonly max: number | null;
  };
}
export interface BaseRowWindowSource {
  readonly taskStatusId?: string;
  readonly agentReview?: BaseAgentReviewPort;
  statistics?(query: BaseRowQuery, columnIds?: readonly string[]): Promise<{
    readonly count: number;
    readonly columns: Readonly<Record<string, BaseColumnStatistics>>;
  }>;
  readonly generation?: BaseGenerationOperations;
  /** 自动录入来源、规则与批次管理端口，仅在正式表提供。 */
  readonly ingest?: BaseIngestOperations;
  /** 独立合成源可只实现窗口与单格编辑；正式表通过此端口交付结构操作。 */
  readonly columnOperations?: BaseColumnOperations;
  /** 省略行 ID 时查询表文档本身的被引用记录。 */
  readBacklinks?(containerId: string, rowId?: string): Promise<readonly BaseRowBacklink[]>;
  /** 一行最近的改动记录，倒序。 */
  readHistory?(containerId: string, rowId: string): Promise<BaseRowHistory>;
  readonly operations?: BaseGridOperations;
  readonly layoutTarget?: BaseViewLayoutTarget;
  groups?(
    query: BaseRowQuery,
    columnId: string
  ): Promise<{
    readonly groups: readonly {
      readonly key: SemanticRecordGroupKey;
      readonly count: number;
      /** 关系组以目标身份查询，标题按宿主当前可见性单独投影。 */
      readonly label?: string | null;
    }[];
    readonly version: SemanticRecordWindowVersion;
  }>;
  /** 返回当前视图（或组）中的行号，续页从最后命中行号加一开始，水位变更须从头查。 */
  find?(
    query: BaseRowQuery,
    search: {
      readonly columnIds: readonly string[];
      readonly text: string;
      readonly fromIndex: number;
      readonly limit: number;
    }
  ): Promise<{
    readonly indices: readonly number[];
    readonly version: SemanticRecordWindowVersion;
  }>;
  readWindow(request: BaseRowWindowRequest): Promise<BaseRowWindow>;
  count(query: BaseRowQuery): Promise<number>;
  locate(query: BaseRowQuery, rowId: string): Promise<number | null>;
  /** 正式窗口也接收字段和整窗失效；按行订阅供只消费单行版本的调用方使用。 */
  subscribeTable?(
    containerId: string,
    listener: (change: BaseTableChange) => void,
    onError: (error: unknown) => void
  ): () => void;
  subscribe(containerId: string, listener: (change: BaseRowChange) => void): () => void;
  /**
   * 写一格。改状态结束对话领取时，后端额外收到 Renderer 授权用的同一份结束选项（通知文案、是否停答），
   * 原样交给 Host；Renderer 端由传输层自己决定，调用方不传第二个参数。
   */
  writeCell(request: BaseCellWrite, claimEnd?: BaseClaimEndOptions): Promise<BaseCellWriteReceipt>;
  /**
   * 人直接改格子前的确认。任务表里对话正领着的行，状态改到进行中以外会结束领取，
   * 数据源在这里弹确认；返回 false 表示人选择不改。调用方须在计时写入之前等待它。
   */
  confirmCellWrite?(request: BaseCellWrite): Promise<boolean>;
}
