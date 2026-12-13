export interface ProjectOverviewExtensionTab {
  readonly id: `plugin:${string}`;
  readonly label: string;
  readonly count: number | null;
}
export type ProjectOverviewPage = 'files' | 'conversations' | ProjectOverviewExtensionTab['id'];

/** 页头的一个页签：固定的文件、对话两页加插件页；数量读不到时为 null（不显示）。 */
export interface ProjectOverviewPageTab {
  readonly id: ProjectOverviewPage;
  readonly label: string;
  readonly count: number | null;
}

export type ProjectConversationActivityRange = 'any' | 'today' | 'week' | 'month';
export type ProjectConversationDocumentsFilter = 'any' | 'changed' | 'unchanged';

export interface ProjectConversationFilters {
  readonly query: string;
  /** 回复过的 Agent（注册表 ID）；null 为全部 Agent，空字符串为默认 Agent。 */
  readonly agent: string | null;
  readonly activity: ProjectConversationActivityRange;
  readonly documents: ProjectConversationDocumentsFilter;
}

export const EMPTY_PROJECT_CONVERSATION_FILTERS: ProjectConversationFilters = Object.freeze({
  query: '',
  agent: null,
  activity: 'any',
  documents: 'any',
});

export const PROJECT_CONVERSATION_COLUMN_IDS = ['title', 'agent', 'turns', 'documents', 'activity', 'storage'] as const;
export type ProjectConversationColumnId = (typeof PROJECT_CONVERSATION_COLUMN_IDS)[number];

/** 对话表各列宽度（CSS 像素）。列顺序固定，只有宽度可调；本机偏好，所有项目共用。 */
export type ProjectConversationColumnWidths = Readonly<Record<ProjectConversationColumnId, number>>;

export interface ProjectConversationSort {
  readonly key: ProjectConversationColumnId;
  readonly direction: 'asc' | 'desc';
}

/** 默认按最近活动倒序；与 Shell CLI 的默认顺序相同。 */
export const DEFAULT_PROJECT_CONVERSATION_SORT: ProjectConversationSort = Object.freeze({ key: 'activity', direction: 'desc' });

/**
 * 对话的写操作属于对话领域（历史列表、删除生命周期、标题），由页面装配层接好传进来；
 * 项目概览只负责展示和发起。返回 false 表示用户取消或失败（失败提示由实现给出）。
 */
export interface ProjectConversationActions {
  readonly open: (conversationId: string) => void;
  readonly setPinned: (conversationId: string, pinned: boolean) => Promise<boolean>;
  readonly rename: (conversationId: string, title: string) => Promise<boolean>;
  readonly remove: (conversationId: string, title: string) => Promise<boolean>;
}
