import type {
  BaseChoiceDisplay,
  BaseColumnFormat,
  BaseColumnOption,
  BaseColumnTypeId,
  BaseGenerationAvailability,
  BaseGenerationSettings,
  BaseRowWindowSource,
  BaseSort,
  BaseView,
} from '@plugin/base/shared';
import type { ReferenceImageField } from '../../../../shared/features/generation/messages';
import type { BaseGridTaskPort } from './taskTypes';

export type BaseGridRowHeight = BaseView['rowHeight'];
export type BaseGridDateGroupUnit = NonNullable<NonNullable<BaseView['group']>['dateUnit']>;

export { BASE_ROW_HEIGHTS as BASE_GRID_ROW_HEIGHTS } from '@plugin/base/shared';
export const BASE_GRID_HEADER_HEIGHT = 32;
export const BASE_GRID_DEFAULT_COLUMN_WIDTH = 140;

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
  readonly width: number;
  readonly readonly?: boolean;
  readonly multiline?: boolean;
  readonly decimalPlaces?: number;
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
}

export interface BaseGridTableSource {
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
  }) => Promise<readonly BaseGridRelationCandidate[]>;
  readonly listRelationTargetTables?: (
    containerId: string,
    columnId: string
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
