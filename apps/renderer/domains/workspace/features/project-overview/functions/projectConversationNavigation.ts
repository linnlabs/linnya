import {
  DEFAULT_PROJECT_CONVERSATION_SORT,
  EMPTY_PROJECT_CONVERSATION_FILTERS,
  type ProjectConversationFilters,
  type ProjectConversationSort,
} from '../definitions/projectConversations';
import {
  PROJECT_CONVERSATION_FILTER_FIELDS,
  type ProjectConversationFilterField,
} from '../definitions/projectOverviewToolbar';

/*
 * 对话页工具条与详情栏的规则：筛选条件计数与清除、默认排序是否点亮、
 * 详情栏的“第 n / N 个”与上一个 / 下一个（都按当前筛选与排序后的列表算），以及 K / J 快捷键。
 */

export function isProjectConversationFilterFieldSet(
  filters: ProjectConversationFilters,
  field: ProjectConversationFilterField,
): boolean {
  switch (field) {
    case 'agent': return filters.agent !== null;
    case 'activity': return filters.activity !== 'any';
    case 'documents': return filters.documents !== 'any';
  }
}

export function countProjectConversationFilterConditions(filters: ProjectConversationFilters): number {
  return PROJECT_CONVERSATION_FILTER_FIELDS.filter(field => isProjectConversationFilterFieldSet(filters, field)).length;
}

export function clearProjectConversationFilterField(
  filters: ProjectConversationFilters,
  field: ProjectConversationFilterField,
): ProjectConversationFilters {
  switch (field) {
    case 'agent': return { ...filters, agent: null };
    case 'activity': return { ...filters, activity: 'any' };
    case 'documents': return { ...filters, documents: 'any' };
  }
}

/** “清除全部条件”保留搜索词：搜索框就在旁边，清条件时不该连它一起清掉。 */
export function clearProjectConversationFilterConditions(filters: ProjectConversationFilters): ProjectConversationFilters {
  return { ...EMPTY_PROJECT_CONVERSATION_FILTERS, query: filters.query };
}

/** 默认排序（最近活动倒序）不点亮“排序”按钮，理由同文件页。 */
export function isDefaultProjectConversationSort(sort: ProjectConversationSort): boolean {
  return sort.key === DEFAULT_PROJECT_CONVERSATION_SORT.key && sort.direction === DEFAULT_PROJECT_CONVERSATION_SORT.direction;
}

export interface ProjectConversationPosition {
  /** 从 1 数起。 */
  readonly position: number;
  readonly total: number;
  readonly previousId: string | null;
  readonly nextId: string | null;
}

/**
 * 选中对话在当前列表（已按筛选与排序排好，也就是表格里看到的顺序）里的位置与前后两个。
 * 选中的对话不在列表里（还没选、被筛掉）时为 null。
 */
export function projectConversationPosition(
  rows: readonly { readonly conversation_id: string }[],
  selectedId: string | null,
): ProjectConversationPosition | null {
  if (selectedId === null) return null;
  const index = rows.findIndex(row => row.conversation_id === selectedId);
  if (index < 0) return null;
  return {
    position: index + 1,
    total: rows.length,
    previousId: rows[index - 1]?.conversation_id ?? null,
    nextId: rows[index + 1]?.conversation_id ?? null,
  };
}

/** 判断快捷键需要的那部分键盘事件；不直接依赖 DOM 类型，测试里可以照样构造。 */
export interface ProjectListShortcutEvent {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly defaultPrevented: boolean;
  readonly target: { readonly tagName?: string; readonly isContentEditable?: boolean } | null;
}

const TEXT_ENTRY_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * K 上一个、J 下一个（与邮件、代码评审工具同一习惯）。焦点在输入框、文本域或可编辑区里时不生效：
 * 那是在打字，例如搜索框里输入“jk”。带 Ctrl / ⌘ / Alt 的组合键留给别的快捷键；Shift 不影响（大写锁定时也能用）。
 */
export function resolveProjectListShortcut(event: ProjectListShortcutEvent): 'previous' | 'next' | null {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return null;
  const target = event.target;
  if (target && (target.isContentEditable === true || TEXT_ENTRY_TAGS.has((target.tagName ?? '').toUpperCase()))) return null;
  const key = event.key.toLowerCase();
  if (key === 'k') return 'previous';
  if (key === 'j') return 'next';
  return null;
}
