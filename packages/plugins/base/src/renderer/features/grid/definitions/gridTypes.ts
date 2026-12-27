import type {
  BaseChoiceDisplay,
  BaseColumnFormat,
  BaseColumnIngestSource,
  BaseColumnOption,
  BaseColumnRole,
  BaseColumnTypeId,
  BaseGenerationAvailability,
  BaseGenerationSettings,
  BaseRowQuery,
  BaseRowWindow,
  BaseRowWindowRequest,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
} from '@plugin/base/shared';
import type { BaseAgentLockReason } from '../../../../shared/features/agentAccess/columnAccess';
import type { ReferenceImageField } from '../../../../shared/features/generation/messages';
import type { BaseGridTaskPort } from './taskTypes';

export type BaseGridRowHeight = BaseView['rowHeight'];
export type BaseGridDateGroupUnit = NonNullable<NonNullable<BaseView['group']>['dateUnit']>;

export { BASE_ROW_HEIGHTS as BASE_GRID_ROW_HEIGHTS } from '@plugin/base/shared';
export const BASE_GRID_HEADER_HEIGHT = 32;

export interface BaseGridRelationCandidate {
  readonly kind: 'record' | 'document';
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly inTrash?: boolean;
}

export interface BaseGridRelationTargetTable {
  readonly id: string;
  readonly name: string;
}

export interface BaseGridAssigneeCandidate {
  readonly actor:
    | { readonly kind: 'user' | 'agent'; readonly id: string }
    | { readonly kind: 'external' };
  readonly label: string;
  readonly subtitle?: string;
}

export interface BaseGridImageAssetCandidate {
  readonly assetId: string;
  readonly label: string;
}

export interface BaseGridColumn {
  readonly id: string;
  readonly label: string;
  readonly type: BaseColumnTypeId;
  /** 实际显示的宽度：视图里存了就用存的，否则按类型和格式推导（`defaultColumnWidth`）。 */
  readonly width: number;
  /**
   * 视图里保存的宽度，只有用户拖过或自适应过的列才有。写回视图（拖宽、拖序、隐藏、恢复）只写这一项：
   * 把推导出的默认宽写进去，这一列以后就不再跟着类型和格式变了。
   */
  readonly storedWidth?: number;
  readonly readonly?: boolean;
  readonly settings?: BaseColumnFormat;
  readonly tagId?: string;
  readonly targetTagId?: string;
  readonly targetTableId?: string;
  readonly choiceDisplay?: BaseChoiceDisplay;
  readonly options?: readonly BaseColumnOption[];
  readonly generation?: {
    readonly revision: number;
    readonly settings: BaseGenerationSettings;
  };
  /** Agent 不能编辑这一列的原因（关掉了列权限，或它是验收列）；允许编辑时不带。 */
  readonly agentLock?: BaseAgentLockReason;
  /** 绑定了自动录入来源的只读投影状态；独立于 agentLock 与列只读状态。 */
  readonly ingestSource?: BaseColumnIngestSource;
  /** 开启了“不允许重复”；只有活动布局带这个标志。 */
  readonly unique?: true;
  /** 任务用途：按本表活动布局推导，与列名无关，每种用途一张表最多一列。 */
  readonly taskRole?: BaseColumnRole;
  /** 验收列的“通过”“未通过”两个选项 ID，名称和颜色可改，ID 不变。 */
  readonly acceptance?: { readonly passedId: string; readonly rejectedId: string };
  /** 任务状态列里标为待分诊的选项 ID；显示时用 toTaskOptions 换成待分诊类别。 */
  readonly unclaimableOptionIds?: readonly string[];
}

/**
 * 按给定查询读：容器、筛选、排序、查询时刻都照调用方传的用，不套当前视图。
 * 要读全表、读别的条件（例如详情里已被筛掉的记录、整列扫描）时只能用它；
 * 表格页的 `BaseGridTableSource.source` 是按当前视图读的，类型不同，传不进来。
 */
export interface BaseQueryRowReader {
  readonly reads: 'given-query';
  readWindow(request: BaseRowWindowRequest): Promise<BaseRowWindow>;
  count(query: BaseRowQuery): Promise<number>;
  locate(query: BaseRowQuery, rowId: string): Promise<number | null>;
}

export interface BaseGridTableSource {
  /**
   * 按当前视图读。表格页里筛选、排序、查询时刻和日期分组粒度一律取当前视图，调用方传的这几项会被替换，
   * 只有分组键、窗口和列按传入的用（网格、看板、画廊都按视图读，所以这样最省事）。
   * 要按别的条件读，用表格页另给的 `BaseQueryRowReader`。
   */
  readonly source: BaseRowWindowSource;
  readonly containerId: string;
  readonly columnIds: readonly string[];
  readonly hiddenColumns?: readonly BaseGridColumn[];
  readonly filter?: BaseView['filter'];
  readonly sorts?: readonly BaseSort[];
  readonly asOf?: number;
  readonly viewId?: string | null;
  /** 视图查询的身份，独立于布局写入所用的 source/layoutTarget 版本。 */
  readonly rowQueryKey?: string;
  readonly windowRevision?: number;
  readonly groupColumnId?: string;
  readonly groupDateUnit?: BaseGridDateGroupUnit;
  readonly statistics?: BaseView['statistics'];
  readonly invalidReferences?: BaseView['invalidReferences'];
  readonly searchRelationTargets?: (request: {
    readonly containerId: string;
    readonly columnId: string;
    readonly targetTableId?: string;
    readonly query: string;
    /** 正在编辑的记录，候选里不列它自己；筛选条件没有当前记录，不传。 */
    readonly rowId?: string;
  }) => Promise<readonly BaseGridRelationCandidate[]>;
  /** 给列 ID 时只列这一关系列能关联的表；不给时列本项目全部的表，供选关系列的目标。 */
  readonly listRelationTargetTables?: (
    containerId: string,
    columnId?: string
  ) => Promise<readonly BaseGridRelationTargetTable[]>;
  readonly listReferenceImageFields?: (
    containerId: string,
    columnId: string
  ) => Promise<readonly ReferenceImageField[]>;
  readonly suggestGenerationColumnName?: (
    containerId: string,
    candidates: readonly string[]
  ) => Promise<string | null>;
  readonly listAssigneeCandidates?: (
    containerId: string
  ) => Promise<readonly BaseGridAssigneeCandidate[]>;
  readonly resolveAssetUrl?: (assetId: string) => string | null;
  readonly pickImageAssets?: (request: {
    readonly containerId: string;
    readonly rowId: string;
    readonly columnId: string;
    readonly existingAssetIds: readonly string[];
  }) => Promise<readonly string[] | null>;
  /** 可选：把剪贴板粘贴或拖入格子的本地图片文件交给宿主校验并收编为文档资产，返回新增资产 ID。 */
  readonly uploadImageFiles?: (request: {
    readonly containerId: string;
    readonly rowId: string;
    readonly columnId: string;
    readonly files: readonly File[];
  }) => Promise<readonly string[] | null>;
  readonly listProjectImageAssets?: (request: {
    readonly containerId: string;
    readonly query: string;
  }) => Promise<readonly BaseGridImageAssetCandidate[]>;
  readonly generationAvailability?:
    | BaseGenerationAvailability
    | {
        readonly textModelUnavailableReason?: string | null;
        readonly imageModelUnavailableReason?: string | null;
        readonly image?: BaseGenerationAvailability['image'];
      };
  /** 可选：任务表协作投影与操作端口；未提供时网格不额外渲染任务列。 */
  readonly tasks?: BaseGridTaskPort;
  readonly openExternalUrl?: (url: string) => void;
}

export interface BaseGridVisibleRowRange {
  readonly first: number;
  readonly last: number;
}

export interface BaseGridScrollMetrics {
  readonly rowCount: number;
  readonly rowHeight: BaseGridRowHeight;
  readonly viewportHeight: number;
  readonly logicalScrollTop: number;
  readonly logicalMaxScrollTop: number;
  readonly physicalScrollTop: number;
  readonly physicalMaxScrollTop: number;
  readonly isScaled: boolean;
}

/** 行菜单的动作。 */
export type GridRowMenuActionId = 'openDetail' | 'duplicate' | 'insertBelow' | 'delete';
/** 针对一条记录本身的动作；网格行菜单与记录详情的“更多”菜单共用同一组与同一份执行逻辑。 */
export type GridRecordActionId = Exclude<GridRowMenuActionId, 'openDetail'>;
