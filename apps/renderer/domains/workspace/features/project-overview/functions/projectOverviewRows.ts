import type { ProjectOverviewActor, ProjectOverviewDocument, ReadModelRootAgent } from '@app/schemas';
import type {
  ProjectOverviewFilters,
  ProjectOverviewModifiedRange,
  ProjectOverviewRootAgent,
  ProjectOverviewRow,
  ProjectOverviewSort,
} from '../definitions/projectOverview';

function toRootAgent(rootAgent: ReadModelRootAgent | null): ProjectOverviewRootAgent | null {
  return rootAgent === null ? null : { agentId: rootAgent.agent_id };
}

export function toProjectOverviewRow(document: ProjectOverviewDocument): ProjectOverviewRow {
  return {
    documentId: document.document_id,
    nodeType: document.node_type,
    title: document.title,
    parentId: document.parent_id,
    location: document.location,
    createdAt: document.created_at,
    creatorActor: document.creator?.actor ?? null,
    creatorPluginId: document.creator?.plugin_id ?? null,
    creatorAgentId: document.creator?.agent_id ?? null,
    creatorRootAgent: toRootAgent(document.creator?.root_agent ?? null),
    creatorExternalExecutor: document.creator?.external_executor ?? null,
    conversationId: document.creator?.conversation_id ?? null,
    conversationTitle: document.creator?.conversation_title ?? null,
    lastModifiedAt: document.last_modified_at,
    lastModifiedActor: document.last_modified_by?.actor ?? null,
    lastModifiedPluginId: document.last_modified_by?.plugin_id ?? null,
    lastModifiedAgentId: document.last_modified_by?.agent_id ?? null,
    lastModifiedRootAgent: toRootAgent(document.last_modified_by?.root_agent ?? null),
    lastModifiedExternalExecutor: document.last_modified_by?.external_executor ?? null,
    pendingRevisionCount: document.pending_revision_count,
    tags: document.tags,
    fieldRevision: document.properties.revision,
    fieldIds: document.properties.field_ids,
    fieldValues: document.properties.values,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 修改时间范围的起点（含）；“今天”按本地日历日算。 */
export function modifiedRangeStart(range: ProjectOverviewModifiedRange, now: Date): number | null {
  if (range === 'any') return null;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (range === 'today') return startOfToday;
  return startOfToday - (range === 'week' ? 6 : 29) * DAY_MS;
}

function isInLocation(row: ProjectOverviewRow, location: readonly string[]): boolean {
  if (location.length === 0) return row.location.length === 0;
  return location.length <= row.location.length && location.every((name, index) => row.location[index] === name);
}

/**
 * 搜索同时匹配文件名和正文：名称包含关键词（不分大小写），或正文搜索命中这份文档。
 * 其他条件与搜索一起取交集。
 */
export function filterProjectOverviewRows(
  rows: readonly ProjectOverviewRow[],
  filters: ProjectOverviewFilters,
  options: {
    readonly now: Date;
    readonly contentMatches: ReadonlySet<string> | null;
    /** 字段条件的求值结果；`filters.where` 为空时不看。 */
    readonly fieldMatches?: ReadonlySet<string> | null;
  },
): ProjectOverviewRow[] {
  const query = filters.query.trim().toLocaleLowerCase();
  const since = modifiedRangeStart(filters.modified, options.now);
  return rows.filter(row => {
    if (filters.nodeType !== null && row.nodeType !== filters.nodeType) return false;
    if (since !== null && row.lastModifiedAt < since) return false;
    if (filters.location !== null && !isInLocation(row, filters.location)) return false;
    if (!filters.tags.every(tagId => row.tags.some(tag => tag.id === tagId))) return false;
    if (filters.where.length > 0 && !options.fieldMatches?.has(row.documentId)) return false;
    if (query) {
      const nameMatches = row.title.toLocaleLowerCase().includes(query);
      if (!nameMatches && !options.contentMatches?.has(row.documentId)) return false;
    }
    return true;
  });
}

/** 项目文档上出现过的标签，按名称排好，供“标签”筛选。 */
export function listProjectOverviewTags(rows: readonly ProjectOverviewRow[]): { readonly id: string; readonly name: string }[] {
  const seen = new Map<string, { readonly id: string; readonly name: string }>();
  for (const row of rows) for (const tag of row.tags) seen.set(tag.id, tag);
  return [...seen.values()].sort((left, right) => collator.compare(left.name, right.name));
}

/** 项目里出现过文档的文件夹路径（含上级），按路径排好，供“位置”筛选。 */
export function listProjectOverviewLocations(rows: readonly ProjectOverviewRow[]): string[][] {
  const seen = new Map<string, string[]>();
  for (const row of rows) {
    for (let depth = 1; depth <= row.location.length; depth += 1) {
      const path = row.location.slice(0, depth);
      seen.set(path.join('\u0000'), path);
    }
  }
  return [...seen.values()].sort((left, right) => left.join('/').localeCompare(right.join('/'), 'zh-CN'));
}

const ACTOR_ORDER: Record<ProjectOverviewActor, number> = { run: 0, subrun: 1, external: 2, automation: 3, plugin: 4, user: 5 };

export interface ProjectOverviewSortLabels {
  readonly typeLabel: (nodeType: string) => string;
  /** “来源”列显示的文字；同一类来源（例如不同 Agent）之间按它排。 */
  readonly sourceLabel: (row: ProjectOverviewRow) => string;
}

function compareNullable<T>(left: T | null, right: T | null, compare: (a: T, b: T) => number): number {
  if (left === null && right === null) return 0;
  // 空值始终排在最后，与升降序无关，由调用方在翻转前处理。
  if (left === null) return 1;
  if (right === null) return -1;
  return compare(left, right);
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

/** 排序稳定；同值按名称，再按文档身份兜底。空值不论升降序都排在最后。 */
export function sortProjectOverviewRows(
  rows: readonly ProjectOverviewRow[],
  sort: ProjectOverviewSort,
  labels: ProjectOverviewSortLabels,
): ProjectOverviewRow[] {
  const direction = sort.direction === 'asc' ? 1 : -1;
  const keyed = (row: ProjectOverviewRow): { value: string | number | null; text: boolean; within?: string } => {
    switch (sort.key) {
      case 'name': return { value: row.title, text: true };
      case 'tags': return { value: row.tags.length ? row.tags.map(tag => tag.name).join('、') : null, text: true };
      case 'location': return { value: row.location.join('/'), text: true };
      case 'source': return row.creatorActor === null
        ? { value: null, text: false }
        : { value: ACTOR_ORDER[row.creatorActor], text: false, within: labels.sourceLabel(row) };
      case 'conversation': return { value: row.conversationTitle, text: true };
      case 'modified': return { value: row.lastModifiedAt, text: false };
      case 'pending': return { value: row.pendingRevisionCount, text: false };
      case 'type': return { value: labels.typeLabel(row.nodeType), text: true };
      case 'created': return { value: row.createdAt, text: false };
    }
  };
  return [...rows].sort((left, right) => {
    const a = keyed(left);
    const b = keyed(right);
    const nullOrder = compareNullable(a.value, b.value, () => 0);
    if (a.value === null || b.value === null) {
      if (nullOrder !== 0) return nullOrder;
    } else {
      const compared = (a.text
        ? collator.compare(String(a.value), String(b.value))
        : Number(a.value) - Number(b.value))
        || (a.within !== undefined && b.within !== undefined ? collator.compare(a.within, b.within) : 0);
      if (compared !== 0) return compared * direction;
    }
    return collator.compare(left.title, right.title) || left.documentId.localeCompare(right.documentId);
  });
}
