import { semanticInstantMillis, type JsonValue } from '@app/schemas';
import type { SemanticRecordGroupKey } from '@app/schemas/semantic-field-values';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  formatGridSharedMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn, BaseGridDateGroupUnit } from '../definitions/gridTypes';
import {
  formatCalendarDateFromDate,
  formatLocalIsoInstant,
  parseCalendarDateToLocalDate,
  parseInstantToLocalDate,
  resolveOptionColorTokens,
} from './cellValueParsing';
import {
  formatCalendarDayText,
  formatInstantText,
} from '../../../../shared/features/displayColumns/dateDisplay';
import { currentUiLocale } from '../../../shared/functions/uiLocale';
import { statusIconKind, type StatusIconKind } from './statusOptionGroups';

export type GridGroupOptionColorTokens = ReturnType<typeof resolveOptionColorTokens>;

export interface GridGroupSubBucket {
  readonly key: SemanticRecordGroupKey;
  readonly keyId: string;
  readonly count: number;
  readonly startInSection: number;
}

export interface GridGroupBucket {
  readonly key: SemanticRecordGroupKey;
  readonly count: number;
  /** 关系组等由后端按可见性单独投影的标题；缺省时回退到前端按列类型格式化。 */
  readonly label?: string | null;
  /** 前端按周/月聚合多个原值日期组时保留原始查询子桶，确保翻页查询仍符合严格后端合同。 */
  readonly subBuckets?: readonly GridGroupSubBucket[];
}

export interface GridGroupSection {
  readonly groupIndex: number;
  readonly key: SemanticRecordGroupKey;
  readonly keyId: string;
  readonly count: number;
  readonly label?: string | null;
  readonly subBuckets?: readonly GridGroupSubBucket[];
  readonly collapsed: boolean;
  /** 组头行在扁平化虚拟行空间中的行号。 */
  readonly headerFlatIndex: number;
  /** 本组第一条数据行在全视图连续数据序号中的起始偏移（从 0 起算，跨组连续编号）。 */
  readonly dataStartIndex: number;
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

/** 选中记录离开展示时，优先使用同位置后的第一条数据行，越过组头或折叠组。 */
export function nearestGroupedDataIndex(sections: readonly GridGroupSection[], index: number): number | null {
  let previous: number | null = null;
  for (const section of sections) {
    if (!section.visibleDataCount) continue;
    if (index <= section.endFlatIndex) return Math.max(index, section.firstDataFlatIndex);
    previous = section.endFlatIndex;
  }
  return previous;
}

export function locateAfterGroupCollapse(
  previous: readonly GridGroupSection[],
  next: readonly GridGroupSection[],
  index: number
): number | null {
  const from = resolveGroupedFlatRow(previous, index);
  if (from?.kind !== 'data') return null;
  const target = next[from.section.groupIndex];
  return target?.visibleDataCount ? target.firstDataFlatIndex + from.rowIndexInGroup : null;
}

export interface GridGroupHeaderPresentation {
  readonly label: string;
  readonly isEmpty: boolean;
  readonly isUnavailable?: boolean;
  readonly statusCategory?: StatusIconKind;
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
  let dataCursor = 0;
  for (let i = 0; i < buckets.length; i += 1) {
    const bucket = buckets[i];
    const keyId = serializeGroupKey(bucket.key);
    const collapsed = collapsedKeyIds.has(keyId);
    const rowCount = Math.max(0, bucket.count);
    const visibleDataCount = collapsed ? 0 : rowCount;
    const headerFlatIndex = cursor;
    const firstDataFlatIndex = headerFlatIndex + 1;
    const endFlatIndex = headerFlatIndex + visibleDataCount;
    sections.push({
      groupIndex: i,
      key: bucket.key,
      keyId,
      count: bucket.count,
      ...(bucket.label !== undefined ? { label: bucket.label } : {}),
      ...(bucket.subBuckets && bucket.subBuckets.length > 0
        ? { subBuckets: bucket.subBuckets }
        : {}),
      collapsed,
      headerFlatIndex,
      dataStartIndex: dataCursor,
      firstDataFlatIndex,
      visibleDataCount,
      endFlatIndex,
    });
    cursor = endFlatIndex + 1;
    dataCursor += rowCount;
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

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_WEEK_RE = /^(\d{4})-W(\d{2})$/;
const YEAR_MONTH_RE = /^(\d{4})-(\d{2})$/;

/** 会话级分组折叠记忆：按（表、视图、分组列、日期粒度）隔离，切换视图来回保留。 */
const collapsedGroupSessionStore = new Map<string, ReadonlySet<string>>();

export function makeGroupCollapseSessionKey(params: {
  readonly containerId: string;
  readonly viewId?: string | null;
  readonly groupColumnId: string;
  readonly dateUnit?: BaseGridDateGroupUnit;
}): string {
  return `${params.containerId}::${params.viewId ?? 'default'}::${params.groupColumnId}::${params.dateUnit ?? 'raw'}`;
}

export function readRememberedCollapsedGroupKeys(sessionKey: string): ReadonlySet<string> {
  const stored = collapsedGroupSessionStore.get(sessionKey);
  return stored ? new Set(stored) : new Set();
}

export function writeRememberedCollapsedGroupKeys(
  sessionKey: string,
  keys: ReadonlySet<string>
): void {
  if (keys.size === 0) {
    collapsedGroupSessionStore.delete(sessionKey);
    return;
  }
  collapsedGroupSessionStore.set(sessionKey, new Set(keys));
}

export function clearRememberedCollapsedGroupKeys(sessionKey?: string): void {
  if (sessionKey === undefined) {
    collapsedGroupSessionStore.clear();
  } else {
    collapsedGroupSessionStore.delete(sessionKey);
  }
}

export function extractLocalCalendarDate(raw: string): string | null {
  if (YMD_RE.test(raw)) return raw;
  const parsed = parseInstantToLocalDate(raw);
  if (!parsed) return null;
  return formatCalendarDateFromDate(parsed);
}

/** 计算给定本地自然日所属的 ISO 周键（周一起算，如 `2026-W50`）。 */
export function toIsoWeekKey(ymd: string): string | null {
  const date = parseCalendarDateToLocalDate(ymd);
  if (!date) return null;
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/** 计算 ISO 周键 `YYYY-Www` 对应的周一与周日自然日。 */
export function isoWeekRangeYmd(weekKey: string): {
  readonly year: number;
  readonly week: number;
  readonly monday: string;
  readonly sunday: string;
} | null {
  const match = ISO_WEEK_RE.exec(weekKey);
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(week) || week < 1 || week > 53) return null;
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const week1Monday = new Date(jan4.getTime() - (jan4Day - 1) * 86_400_000);
  const mondayDate = new Date(week1Monday.getTime() + (week - 1) * 7 * 86_400_000);
  const sundayDate = new Date(mondayDate.getTime() + 6 * 86_400_000);
  const fmt = (d: Date) =>
    `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  return { year, week, monday: fmt(mondayDate), sunday: fmt(sundayDate) };
}

/**
 * 将后端返回的日期/日期时间原值分组按所选粒度（天/周/月）归并；
 * 若后端已直接返回周键或月键则原样透传，不做重复包装。
 */
export function aggregateDateGroupBuckets(
  buckets: readonly GridGroupBucket[],
  column: BaseGridColumn | undefined,
  dateUnit: BaseGridDateGroupUnit | undefined
): readonly GridGroupBucket[] {
  if (!dateUnit || (column?.type !== 'date' && column?.type !== 'datetime')) {
    return buckets;
  }

  const order: string[] = [];
  const merged = new Map<
    string,
    {
      key: SemanticRecordGroupKey;
      label?: string | null;
      count: number;
      rawBuckets: { key: SemanticRecordGroupKey; keyId: string; count: number }[];
    }
  >();

  for (const bucket of buckets) {
    let targetKey: SemanticRecordGroupKey = bucket.key;
    if (typeof bucket.key === 'string' && bucket.key.length > 0) {
      if (dateUnit === 'week') {
        if (!ISO_WEEK_RE.test(bucket.key)) {
          const ymd = extractLocalCalendarDate(bucket.key);
          const wk = ymd ? toIsoWeekKey(ymd) : null;
          if (wk) targetKey = wk;
        }
      } else if (dateUnit === 'month') {
        if (!YEAR_MONTH_RE.test(bucket.key)) {
          const ymd = extractLocalCalendarDate(bucket.key);
          if (ymd) targetKey = ymd.slice(0, 7);
        }
      } else if (dateUnit === 'day') {
        const ymd = extractLocalCalendarDate(bucket.key);
        if (ymd) targetKey = ymd;
      }
    }

    const targetKeyId = serializeGroupKey(targetKey);
    const rawKeyId = serializeGroupKey(bucket.key);
    const existing = merged.get(targetKeyId);
    if (existing) {
      existing.count += bucket.count;
      existing.rawBuckets.push({ key: bucket.key, keyId: rawKeyId, count: bucket.count });
    } else {
      order.push(targetKeyId);
      merged.set(targetKeyId, {
        key: targetKey,
        ...(bucket.label !== undefined && targetKey === bucket.key ? { label: bucket.label } : {}),
        count: bucket.count,
        rawBuckets: [{ key: bucket.key, keyId: rawKeyId, count: bucket.count }],
      });
    }
  }

  return order.map(id => {
    const item = merged.get(id)!;
    const needsSubBuckets =
      item.rawBuckets.length > 1 ||
      (item.rawBuckets.length === 1 && item.rawBuckets[0].keyId !== id);
    if (!needsSubBuckets) {
      return {
        key: item.key,
        count: item.count,
        ...(item.label !== undefined ? { label: item.label } : {}),
      };
    }
    let offset = 0;
    const subBuckets: GridGroupSubBucket[] = item.rawBuckets.map(raw => {
      const sub: GridGroupSubBucket = {
        key: raw.key,
        keyId: raw.keyId,
        count: raw.count,
        startInSection: offset,
      };
      offset += raw.count;
      return sub;
    });
    return {
      key: item.key,
      count: item.count,
      subBuckets,
    };
  });
}

/**
 * 为分组头“+”新建行构造预填单元格值；目标不可用组或只读列返回 `null`（不提供带值新建）。
 */
export function buildGroupNewRowCells(
  groupColumn: BaseGridColumn | undefined,
  key: SemanticRecordGroupKey,
  dateUnit?: BaseGridDateGroupUnit,
  label?: string | null
): Readonly<Record<string, JsonValue>> | null {
  if (!groupColumn || groupColumn.readonly) return null;
  if (key === null) {
    return { [groupColumn.id]: null };
  }
  if (typeof key === 'object') {
    if (key.kind === 'unavailable') return null;
    if (groupColumn.type === 'relation') {
      return {
        [groupColumn.id]: {
          kind: 'relation',
          targets: [{ kind: key.kind, id: key.id }],
        },
      };
    }
    return null;
  }
  if (groupColumn.type === 'multi_select') {
    return typeof key === 'string' && key.length > 0 ? { [groupColumn.id]: [key] } : null;
  }
  if (groupColumn.type === 'date' && typeof key === 'string') {
    if (YMD_RE.test(key)) return { [groupColumn.id]: key };
    const week = isoWeekRangeYmd(key);
    if (week) return { [groupColumn.id]: week.monday };
    const month = YEAR_MONTH_RE.exec(key);
    if (month) return { [groupColumn.id]: `${month[1]}-${month[2]}-01` };
    const ymd = extractLocalCalendarDate(key);
    return ymd ? { [groupColumn.id]: ymd } : null;
  }
  if (groupColumn.type === 'datetime' && typeof key === 'string') {
    const toLocalMorningIso = (ymd: string): string | null => {
      const d = parseCalendarDateToLocalDate(ymd);
      if (!d) return null;
      d.setHours(9, 0, 0, 0);
      return formatLocalIsoInstant(d);
    };
    if (YMD_RE.test(key)) {
      const iso = toLocalMorningIso(key);
      return iso ? { [groupColumn.id]: iso } : null;
    }
    const week = isoWeekRangeYmd(key);
    if (week) {
      const iso = toLocalMorningIso(week.monday);
      return iso ? { [groupColumn.id]: iso } : null;
    }
    const month = YEAR_MONTH_RE.exec(key);
    if (month) {
      const iso = toLocalMorningIso(`${month[1]}-${month[2]}-01`);
      return iso ? { [groupColumn.id]: iso } : null;
    }
    if (dateUnit === 'week') {
      const ymd = extractLocalCalendarDate(key);
      const wk = ymd ? toIsoWeekKey(ymd) : null;
      const range = wk ? isoWeekRangeYmd(wk) : null;
      const iso = range ? toLocalMorningIso(range.monday) : null;
      return iso ? { [groupColumn.id]: iso } : null;
    }
    return { [groupColumn.id]: key };
  }
  if (groupColumn.type === 'text' || groupColumn.type === 'url') {
    // 文字组键已折叠大小写，写进新行的要用组名那份原文。
    return { [groupColumn.id]: label ?? key };
  }
  return { [groupColumn.id]: key };
}

/** 将组键与后端投影标题格式化为组头显示文本与可选的状态图标/选项色令牌。 */
export function formatGroupHeaderPresentation(
  key: SemanticRecordGroupKey,
  column: BaseGridColumn | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate,
  backendLabel?: string | null,
  dateUnit?: BaseGridDateGroupUnit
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
      ...(column.type === 'status' ? { statusCategory: statusIconKind(matched?.category) } : {}),
      optionTokens: resolveOptionColorTokens(matched?.color),
    };
  }
  if (typeof key === 'string' && (column?.type === 'date' || column?.type === 'datetime')) {
    const weekInfo =
      isoWeekRangeYmd(key) ??
      (dateUnit === 'week'
        ? (() => {
            const ymd = extractLocalCalendarDate(key);
            const wk = ymd ? toIsoWeekKey(ymd) : null;
            return wk ? isoWeekRangeYmd(wk) : null;
          })()
        : null);
    if (weekInfo) {
      return {
        label: formatGridMessage(translate, 'base.grid.group.weekLabel', {
          year: weekInfo.year,
          week: String(weekInfo.week).padStart(2, '0'),
          start: weekInfo.monday.slice(5),
          end: weekInfo.sunday.slice(5),
        }),
        isEmpty: false,
      };
    }
    const monthMatch =
      YEAR_MONTH_RE.exec(key) ??
      (dateUnit === 'month'
        ? (() => {
            const ymd = extractLocalCalendarDate(key);
            return ymd ? YEAR_MONTH_RE.exec(ymd.slice(0, 7)) : null;
          })()
        : null);
    if (monthMatch) {
      return {
        label: formatGridMessage(translate, 'base.grid.group.monthLabel', {
          year: monthMatch[1],
          month: Number(monthMatch[2]),
        }),
        isEmpty: false,
      };
    }
    // 按天分组和不分档的日期时间组，标题跟格子一样按本列的日期格式写；
    // 按周、按月的标题写的是一段范围（第 50 周 12-14 至 12-20、2026年12月），不套单日格式。
    const locale = currentUiLocale();
    if (YMD_RE.test(key)) {
      return {
        label: formatCalendarDayText(key, column.settings?.dateFormat, { locale }),
        isEmpty: false,
      };
    }
    if (column.type === 'datetime') {
      const millis = semanticInstantMillis(key);
      return {
        label: millis === null ? key : formatInstantText(millis, column.settings, { locale }),
        isEmpty: false,
      };
    }
  }
  return { label: backendLabel?.trim() || String(key), isEmpty: false };
}
