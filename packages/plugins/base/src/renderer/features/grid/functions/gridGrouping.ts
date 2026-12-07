import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  formatGridSharedMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  formatDateTimeDisplay,
  resolveOptionColorTokens,
} from './cellValueParsing';

export type GridGroupOptionColorTokens = ReturnType<typeof resolveOptionColorTokens>;

export interface GridGroupBucket {
  readonly key: SemanticRecordGroupKey;
  readonly count: number;
  /** 关系组等由后端按可见性单独投影的标题；缺省时回退到前端按列类型格式化。 */
  readonly label?: string | null;
}

export interface GridGroupSection {
  readonly groupIndex: number;
  readonly key: SemanticRecordGroupKey;
  readonly keyId: string;
  readonly count: number;
  readonly label?: string | null;
  readonly collapsed: boolean;
  /** 组头行在扁平化虚拟行空间中的行号。 */
  readonly headerFlatIndex: number;
  /** 组内第一条数据行的扁平行号（即使折叠也等于 headerFlatIndex + 1）。 */
  readonly firstDataFlatIndex: number;
  /** 折叠时为 0，展开时等于 count。 */
  readonly visibleDataCount: number;
  /** 本组在扁平行空间中的最后一行（含组头）。 */
  readonly endFlatIndex: number;
}

export type ResolvedGroupedFlatRow =
  | { readonly kind: 'group-header'; readonly section: GridGroupSection }
  | {
      readonly kind: 'data';
      readonly section: GridGroupSection;
      readonly rowIndexInGroup: number;
    };

export interface GridGroupHeaderPresentation {
  readonly label: string;
  readonly isEmpty: boolean;
  readonly isUnavailable?: boolean;
  readonly statusCategory?: 'todo' | 'doing' | 'review' | 'done' | 'canceled';
  readonly optionTokens?: GridGroupOptionColorTokens;
}

/**
 * 稳定序列化分组键，区分 `null`、布尔、数字、字符串、关系目标对象与 `{ kind: 'unavailable' }`，
 * 确保“空值”与“目标不可用”永远作为两个独立分组并各自缓存窗口。
 */
export function serializeGroupKey(key: SemanticRecordGroupKey): string {
  if (key === null) return 'null';
  if (typeof key === 'boolean') return key ? 'b:1' : 'b:0';
  if (typeof key === 'number') return `n:${key}`;
  if (typeof key === 'object') {
    if (key.kind === 'unavailable') return 'rel:unavailable';
    return `rel:${key.kind}:${key.id}`;
  }
  return `s:${key}`;
}

/**
 * 将后端返回的各组计数与本地折叠状态扁平化为前缀区间表。
 * 组头与数据行共用统一行高，支持 10 万行分组视图复用 O(1) 算术窗口映射。
 */
export function buildGroupSections(
  buckets: readonly GridGroupBucket[],
  collapsedKeyIds: ReadonlySet<string>
): { readonly sections: readonly GridGroupSection[]; readonly totalFlatRows: number } {
  const sections: GridGroupSection[] = [];
  let cursor = 0;
  for (let i = 0; i < buckets.length; i += 1) {
    const bucket = buckets[i];
    const keyId = serializeGroupKey(bucket.key);
    const collapsed = collapsedKeyIds.has(keyId);
    const visibleDataCount = collapsed ? 0 : Math.max(0, bucket.count);
    const headerFlatIndex = cursor;
    const firstDataFlatIndex = headerFlatIndex + 1;
    const endFlatIndex = headerFlatIndex + visibleDataCount;
    sections.push({
      groupIndex: i,
      key: bucket.key,
      keyId,
      count: bucket.count,
      ...(bucket.label !== undefined ? { label: bucket.label } : {}),
      collapsed,
      headerFlatIndex,
      firstDataFlatIndex,
      visibleDataCount,
      endFlatIndex,
    });
    cursor = endFlatIndex + 1;
  }
  return { sections, totalFlatRows: cursor };
}

/** 二分定位扁平行号属于哪个组头或哪一组内的第几行，复杂度 O(log G)。 */
export function resolveGroupedFlatRow(
  sections: readonly GridGroupSection[],
  flatIndex: number
): ResolvedGroupedFlatRow | null {
  if (flatIndex < 0 || sections.length === 0) return null;
  let lo = 0;
  let hi = sections.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const sec = sections[mid];
    if (flatIndex < sec.headerFlatIndex) {
      hi = mid - 1;
    } else if (flatIndex > sec.endFlatIndex) {
      lo = mid + 1;
    } else if (flatIndex === sec.headerFlatIndex) {
      return { kind: 'group-header', section: sec };
    } else {
      return {
        kind: 'data',
        section: sec,
        rowIndexInGroup: flatIndex - sec.firstDataFlatIndex,
      };
    }
  }
  return null;
}

/** 计算与 `[rangeFirst, rangeLast]` 相交的展开分组及其组内需读取行范围。 */
export function intersectExpandedGroupRanges(
  sections: readonly GridGroupSection[],
  rangeFirst: number,
  rangeLast: number
): readonly {
  readonly section: GridGroupSection;
  readonly firstInGroup: number;
  readonly lastInGroup: number;
}[] {
  if (rangeLast < rangeFirst || sections.length === 0) return [];
  const hits: {
    readonly section: GridGroupSection;
    readonly firstInGroup: number;
    readonly lastInGroup: number;
  }[] = [];
  for (const section of sections) {
    if (section.endFlatIndex < rangeFirst) continue;
    if (section.headerFlatIndex > rangeLast) break;
    if (section.collapsed || section.visibleDataCount === 0) continue;
    const overlapStart = Math.max(rangeFirst, section.firstDataFlatIndex);
    const overlapEnd = Math.min(rangeLast, section.endFlatIndex);
    if (overlapStart <= overlapEnd) {
      hits.push({
        section,
        firstInGroup: overlapStart - section.firstDataFlatIndex,
        lastInGroup: overlapEnd - section.firstDataFlatIndex,
      });
    }
  }
  return hits;
}

/** 将组键与后端投影标题格式化为组头显示文本与可选的状态图标/选项色令牌。 */
export function formatGroupHeaderPresentation(
  key: SemanticRecordGroupKey,
  column: BaseGridColumn | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate,
  backendLabel?: string | null
): GridGroupHeaderPresentation {
  if (key === null || key === '') {
    return {
      label: formatGridMessage(translate, 'base.grid.group.emptyValue'),
      isEmpty: true,
    };
  }
  if (typeof key === 'object') {
    const trimmed = backendLabel?.trim();
    if (key.kind === 'unavailable') {
      return {
        label: trimmed || formatGridSharedMessage(translate, 'base.group.unavailable'),
        isEmpty: false,
        isUnavailable: true,
      };
    }
    return {
      label: trimmed || formatGridSharedMessage(translate, 'base.group.untitled'),
      isEmpty: false,
    };
  }
  if (column?.type === 'relation' && typeof key === 'string') {
    // 兼容上层将关系组键临时映射为展示名的桥接路径，优先保持已消歧标题。
    return { label: key, isEmpty: false };
  }
  if (column?.type === 'checkbox') {
    return {
      label: formatGridMessage(
        translate,
        key === true ? 'base.grid.checkbox.yes' : 'base.grid.checkbox.no'
      ),
      isEmpty: false,
    };
  }
  if (
    typeof key === 'string' &&
    (column?.type === 'select' || column?.type === 'multi_select' || column?.type === 'status')
  ) {
    const matched = column.options?.find(opt => opt.id === key);
    return {
      label: matched?.name ?? key,
      isEmpty: false,
      ...(column.type === 'status' ? { statusCategory: matched?.category ?? 'todo' } : {}),
      optionTokens: resolveOptionColorTokens(matched?.color),
    };
  }
  if (column?.type === 'datetime' && typeof key === 'string') {
    return { label: formatDateTimeDisplay(key), isEmpty: false };
  }
  return { label: backendLabel?.trim() || String(key), isEmpty: false };
}
